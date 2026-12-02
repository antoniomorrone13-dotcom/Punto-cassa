import { INITIAL_PRODUCTS } from '../data/initialProducts';
import {
  formatSupabaseError,
  requireSupabaseClient,
} from '../lib/supabase';
import {
  CartItem,
  CashMovement,
  CashMovementType,
  CashSession,
  Category,
  LoadedComanda,
  PaymentMethod,
  Product,
  Receipt,
  SaleUnit,
  StoreSettings,
  SupabaseComandaItem,
  VatBreakdownRow,
  VatMode,
  VatRate,
} from '../types/pos';
import {
  calculateLineTotal,
  calculateReceiptTotals,
  getLocalDateKey,
  roundCurrency,
} from '../utils/posCalculations';

const PRODUCT_META_KEY = 'panificio_product_meta_v1';
const RECEIPT_META_KEY = 'panificio_receipt_meta_v1';
const KG_REMAINDER_KEY = 'panificio_kg_stock_remainder_v1';

interface ProductLocalMeta {
  unit?: SaleUnit;
  vatRate?: VatRate;
  active?: boolean;
  image?: string;
}

interface ReceiptLocalMeta {
  progressiveNumber?: number;
  discountAmount?: number;
  discountLabel?: string | null;
  cashReceived?: number;
  changeGiven?: number;
  vatMode?: VatMode;
  vatBreakdown?: VatBreakdownRow[];
  items?: CartItem[];
}

type CompactVatTuple = [VatRate, number, number, number, number?];
type CompactLineTuple = [
  'k' | 'p',
  VatRate,
  string,
  number,
  number,
  string[]?,
];

interface CompactReceiptMeta {
  p: number;
  vm: 'v' | 'a';
  da?: number;
  dl?: string | null;
  cr?: number;
  cg?: number;
  vb?: CompactVatTuple[];
  l?: CompactLineTuple[];
}

const attemptedBackfillIds = new Set<string>();

interface SupabaseProdottoRow {
  id: string | number;
  nome: string;
  prezzo: number | string;
  categoria: string | null;
  codice_barre: string | null;
  giacenza: number | string | null;
}

interface SupabaseMovimentoRow {
  id: string | number;
  tipo: string;
  totale: number | string;
  metodo_pagamento: string | null;
  note: string | null;
  data_ora: string;
  sessione_id?: string | number | null;
}

interface SupabaseDettaglioRow {
  id: string | number;
  movimento_id: string | number;
  prodotto_id: string | number | null;
  nome_prodotto: string;
  quantita: number | string;
  prezzo_unitario: number | string;
}

interface SupabaseSessioneRow {
  id: string | number;
  apertura_ora: string;
  chiusura_ora: string | null;
  stato: string;
  fondo_iniziale: number | string;
  totale_contanti_atteso: number | string | null;
  totale_contanti_contati: number | string | null;
  totale_carta: number | string | null;
  differenza: number | string | null;
  note_chiusura: string | null;
}

function loadMetaMap<T>(storageKey: string): Record<string, T> {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, T>)
      : {};
  } catch {
    return {};
  }
}

function saveMetaMap<T>(storageKey: string, map: Record<string, T>): void {
  try {
    localStorage.setItem(storageKey, JSON.stringify(map));
  } catch {
    // ignore storage errors
  }
}

function toDbId(id: string): string | number {
  return /^\d+$/.test(id) ? Number(id) : id;
}

function roundQuantity(value: number): number {
  return Math.round((value + Number.EPSILON) * 1000) / 1000;
}

function toDbInt(value: number): number {
  return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
}

function inferVatRate(category: Category): VatRate {
  const normalized = category.toLowerCase();
  if (normalized.includes('pane')) return 4;
  if (normalized.includes('bevand')) return 22;
  return 10;
}

// Supabase constraint movimenti_cassa_metodo_pagamento_check only accepts 'contanti' | 'carta'
function toSupabasePaymentMethod(method: PaymentMethod): 'contanti' | 'carta' {
  return method === 'Contanti' ? 'contanti' : 'carta';
}

// Supabase constraint movimenti_cassa_tipo_check accepts 'vendita' | 'entrata_extra' | 'uscita_spesa'
function toSupabaseMovementType(
  tipo: CashMovementType
): 'vendita' | 'entrata_extra' | 'uscita_spesa' {
  if (tipo === 'entrata') return 'entrata_extra';
  if (tipo === 'uscita') return 'uscita_spesa';
  return 'vendita';
}

function normalizeMovementType(raw: string | null | undefined): CashMovementType {
  if (raw === 'entrata' || raw === 'entrata_extra') return 'entrata';
  if (raw === 'uscita' || raw === 'uscita_spesa') return 'uscita';
  return 'vendita';
}

function resolvePaymentMethod(
  rawMetodo: string | null | undefined,
  rawNote: string | null | undefined
): PaymentMethod {
  const methodTagMatch = rawNote?.match(/\[METODO:([^\]]+)\]/);
  if (methodTagMatch?.[1] === 'Carta di Credito') return 'Carta di Credito';
  if (methodTagMatch?.[1] === 'Carta / POS') return 'Carta / POS';
  if (methodTagMatch?.[1] === 'Contanti') return 'Contanti';

  const normalized = (rawMetodo || '').trim().toLowerCase();
  if (normalized === 'carta di credito') return 'Carta di Credito';
  if (normalized === 'carta / pos' || normalized === 'carta') {
    return 'Carta / POS';
  }
  return 'Contanti';
}

function extractMetaTagSpan(
  note: string | null | undefined
): { start: number; end: number; jsonText: string } | null {
  if (!note) return null;
  const start = note.indexOf('[META:');
  if (start === -1) return null;
  const jsonStart = start + 6;
  if (note[jsonStart] !== '{') return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = jsonStart; i < note.length; i += 1) {
    const ch = note[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        if (note[i + 1] === ']') {
          return {
            start,
            end: i + 2,
            jsonText: note.slice(jsonStart, i + 1),
          };
        }
        return null;
      }
    }
  }
  return null;
}

function parseReceiptMetaFromNote(
  note: string | null | undefined
): CompactReceiptMeta | null {
  const span = extractMetaTagSpan(note);
  if (!span) return null;
  try {
    const parsed = JSON.parse(span.jsonText) as Partial<CompactReceiptMeta>;
    if (!parsed || typeof parsed !== 'object') return null;
    const p = Number(parsed.p);
    if (!Number.isFinite(p) || p <= 0) return null;
    return {
      p: Math.round(p),
      vm: parsed.vm === 'a' ? 'a' : 'v',
      da: typeof parsed.da === 'number' ? roundCurrency(parsed.da) : undefined,
      dl: typeof parsed.dl === 'string' ? parsed.dl : null,
      cr: typeof parsed.cr === 'number' ? roundCurrency(parsed.cr) : undefined,
      cg: typeof parsed.cg === 'number' ? roundCurrency(parsed.cg) : undefined,
      vb: Array.isArray(parsed.vb) ? parsed.vb : undefined,
      l: Array.isArray(parsed.l) ? parsed.l : undefined,
    };
  } catch {
    return null;
  }
}

function parseProgressiveFromNote(note: string | null | undefined): number | null {
  if (!note) return null;
  const match = note.match(/Scontrino\s+#(\d+)/i);
  if (!match?.[1]) return null;
  const parsed = parseInt(match[1], 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function stripSystemTagsFromNote(note: string | null | undefined): string {
  let cleaned = note || '';
  const metaSpan = extractMetaTagSpan(cleaned);
  if (metaSpan) {
    cleaned = `${cleaned.slice(0, metaSpan.start)} ${cleaned.slice(metaSpan.end)}`;
  }
  return cleaned
    .replace(/\s*\[VOID:[^\]]+\]/g, '')
    .replace(/\s*\[METODO:[^\]]+\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function appendMethodTag(noteText: string, method: PaymentMethod): string {
  if (method === 'Contanti') return noteText.slice(0, 240);
  const tag = `[METODO:${method}]`;
  const maxPrefixLen = 240 - tag.length - 1;
  const base = noteText.trim().slice(0, Math.max(0, maxPrefixLen));
  return base ? `${base} ${tag}` : tag;
}

const DEFAULT_META_BY_NAME = new Map<
  string,
  { unit: SaleUnit; vatRate: VatRate }
>(
  INITIAL_PRODUCTS.map((p) => [
    p.name.trim().toLowerCase(),
    { unit: p.unit, vatRate: p.vatRate },
  ])
);

function mapRowToProduct(
  row: SupabaseProdottoRow,
  metaMap: Record<string, ProductLocalMeta>
): Product {
  const id = String(row.id);
  const meta = metaMap[id] || {};
  const category = (row.categoria || 'Pane e Lievitati').trim() || 'Altro';
  const defaultMeta = DEFAULT_META_BY_NAME.get(row.nome.trim().toLowerCase());
  const parsedPrice = Number(row.prezzo);
  const parsedStock =
    row.giacenza !== null && row.giacenza !== undefined
      ? Number(row.giacenza)
      : 0;

  return {
    id,
    name: row.nome,
    category,
    unit: meta.unit || defaultMeta?.unit || 'pz',
    price: Number.isFinite(parsedPrice) ? roundCurrency(parsedPrice) : 0,
    vatRate: meta.vatRate ?? defaultMeta?.vatRate ?? inferVatRate(category),
    active: meta.active !== undefined ? meta.active : true,
    barcode: row.codice_barre || undefined,
    image: meta.image,
    stock: Number.isFinite(parsedStock) ? roundQuantity(parsedStock) : 0,
  };
}

function mapRowToCashSession(row: SupabaseSessioneRow): CashSession {
  const fondo = Number(row.fondo_iniziale);
  const atteso =
    row.totale_contanti_atteso !== null &&
    row.totale_contanti_atteso !== undefined
      ? Number(row.totale_contanti_atteso)
      : 0;
  const contati =
    row.totale_contanti_contati !== null &&
    row.totale_contanti_contati !== undefined
      ? Number(row.totale_contanti_contati)
      : null;
  const carta =
    row.totale_carta !== null && row.totale_carta !== undefined
      ? Number(row.totale_carta)
      : 0;
  const diff =
    row.differenza !== null && row.differenza !== undefined
      ? Number(row.differenza)
      : null;

  return {
    id: String(row.id),
    aperturaOra: row.apertura_ora,
    chiusuraOra: row.chiusura_ora,
    stato: row.stato === 'chiusa' ? 'chiusa' : 'aperta',
    fondoIniziale: Number.isFinite(fondo) ? roundCurrency(fondo) : 0,
    totaleContantiAtteso: Number.isFinite(atteso) ? roundCurrency(atteso) : 0,
    totaleContantiContati:
      contati !== null && Number.isFinite(contati)
        ? roundCurrency(contati)
        : null,
    totaleCarta: Number.isFinite(carta) ? roundCurrency(carta) : 0,
    differenza:
      diff !== null && Number.isFinite(diff) ? roundCurrency(diff) : null,
    noteChiusura: row.note_chiusura ?? null,
  };
}

export function saveProductLocalMeta(product: Product): void {
  const metaMap = loadMetaMap<ProductLocalMeta>(PRODUCT_META_KEY);
  metaMap[product.id] = {
    unit: product.unit,
    vatRate: product.vatRate,
    active: product.active,
    image: product.image,
  };
  saveMetaMap(PRODUCT_META_KEY, metaMap);
}

export async function fetchProductsFromSupabase(): Promise<Product[]> {
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from('prodotti')
    .select('id, nome, prezzo, categoria, codice_barre, giacenza')
    .order('nome', { ascending: true });

  if (error) {
    throw new Error(
      formatSupabaseError(error, 'Errore caricamento catalogo prodotti.')
    );
  }

  const metaMap = loadMetaMap<ProductLocalMeta>(PRODUCT_META_KEY);
  return ((data || []) as SupabaseProdottoRow[]).map((row) =>
    mapRowToProduct(row, metaMap)
  );
}

export async function seedDefaultProductsInSupabase(): Promise<Product[]> {
  const supabase = requireSupabaseClient();
  const { data: existingRows, error: fetchError } = await supabase
    .from('prodotti')
    .select('id, nome');

  if (fetchError) {
    throw new Error(
      formatSupabaseError(
        fetchError,
        'Errore verifica prodotti esistenti su Supabase.'
      )
    );
  }

  const existingNames = new Set(
    ((existingRows || []) as { nome: string }[]).map((r) =>
      r.nome.trim().toLowerCase()
    )
  );

  const missingDefaults = INITIAL_PRODUCTS.filter(
    (p) => !existingNames.has(p.name.trim().toLowerCase())
  );

  if (missingDefaults.length > 0) {
    const payloads = missingDefaults.map((p) => ({
      nome: p.name.trim(),
      prezzo: roundCurrency(p.price),
      categoria: p.category.trim() || 'Altro',
      codice_barre: p.barcode?.trim() || null,
      giacenza: toDbInt(p.stock ?? 50),
    }));

    const { data: inserted, error: insertError } = await supabase
      .from('prodotti')
      .insert(payloads)
      .select('id, nome');

    if (insertError) {
      throw new Error(
        formatSupabaseError(
          insertError,
          'Impossibile caricare i sottoprodotti predefiniti su Supabase.'
        )
      );
    }

    const metaMap = loadMetaMap<ProductLocalMeta>(PRODUCT_META_KEY);
    const byName = new Map(
      missingDefaults.map((p) => [p.name.trim().toLowerCase(), p])
    );
    for (const row of (inserted || []) as { id: string | number; nome: string }[]) {
      const def = byName.get(row.nome.trim().toLowerCase());
      if (def) {
        metaMap[String(row.id)] = {
          unit: def.unit,
          vatRate: def.vatRate,
          active: def.active,
          image: def.image,
        };
      }
    }
    saveMetaMap(PRODUCT_META_KEY, metaMap);
  }

  return await fetchProductsFromSupabase();
}

export async function createProductInSupabase(
  newProd: Omit<Product, 'id'>
): Promise<Product> {
  const supabase = requireSupabaseClient();
  const payload = {
    nome: newProd.name.trim(),
    prezzo: roundCurrency(newProd.price),
    categoria: newProd.category.trim() || 'Altro',
    codice_barre: newProd.barcode?.trim() || null,
    giacenza: toDbInt(newProd.stock ?? 0),
  };

  const { data, error } = await supabase
    .from('prodotti')
    .insert(payload)
    .select('id, nome, prezzo, categoria, codice_barre, giacenza')
    .single();

  if (error || !data) {
    throw new Error(
      formatSupabaseError(error, 'Impossibile creare il prodotto su Supabase.')
    );
  }

  const createdRow = data as SupabaseProdottoRow;
  const metaMap = loadMetaMap<ProductLocalMeta>(PRODUCT_META_KEY);
  metaMap[String(createdRow.id)] = {
    unit: newProd.unit,
    vatRate: newProd.vatRate,
    active: newProd.active,
    image: newProd.image,
  };
  saveMetaMap(PRODUCT_META_KEY, metaMap);

  return mapRowToProduct(createdRow, metaMap);
}

export async function updateProductInSupabase(
  updated: Product
): Promise<Product> {
  const supabase = requireSupabaseClient();
  const payload = {
    nome: updated.name.trim(),
    prezzo: roundCurrency(updated.price),
    categoria: updated.category.trim() || 'Altro',
    codice_barre: updated.barcode?.trim() || null,
    giacenza: toDbInt(updated.stock ?? 0),
  };

  const { data, error } = await supabase
    .from('prodotti')
    .update(payload)
    .eq('id', toDbId(updated.id))
    .select('id, nome, prezzo, categoria, codice_barre, giacenza')
    .single();

  if (error || !data) {
    throw new Error(
      formatSupabaseError(error, 'Impossibile aggiornare il prodotto su Supabase.')
    );
  }

  const metaMap = loadMetaMap<ProductLocalMeta>(PRODUCT_META_KEY);
  metaMap[updated.id] = {
    unit: updated.unit,
    vatRate: updated.vatRate,
    active: updated.active,
    image: updated.image,
  };
  saveMetaMap(PRODUCT_META_KEY, metaMap);

  return mapRowToProduct(data as SupabaseProdottoRow, metaMap);
}

export async function deleteProductInSupabase(productId: string): Promise<void> {
  const supabase = requireSupabaseClient();
  const { error } = await supabase
    .from('prodotti')
    .delete()
    .eq('id', toDbId(productId));

  if (error) {
    throw new Error(
      formatSupabaseError(error, 'Impossibile eliminare il prodotto su Supabase.')
    );
  }

  const metaMap = loadMetaMap<ProductLocalMeta>(PRODUCT_META_KEY);
  delete metaMap[productId];
  saveMetaMap(PRODUCT_META_KEY, metaMap);
}

export async function fetchCashSessionsFromSupabase(): Promise<{
  openSession: CashSession | null;
  closedSessions: CashSession[];
}> {
  const supabase = requireSupabaseClient();
  const { data, error } = await supabase
    .from('sessioni_cassa')
    .select(
      'id, apertura_ora, chiusura_ora, stato, fondo_iniziale, totale_contanti_atteso, totale_contanti_contati, totale_carta, differenza, note_chiusura'
    )
    .order('apertura_ora', { ascending: false })
    .limit(100);

  if (error) {
    throw new Error(
      formatSupabaseError(error, 'Errore caricamento sessioni_cassa da Supabase.')
    );
  }

  const sessions = ((data || []) as SupabaseSessioneRow[]).map(
    mapRowToCashSession
  );
  const openSession = sessions.find((s) => s.stato === 'aperta') || null;
  const closedSessions = sessions.filter((s) => s.stato === 'chiusa');

  return { openSession, closedSessions };
}

export async function openCashSessionInSupabase(
  fondoIniziale: number
): Promise<CashSession> {
  const supabase = requireSupabaseClient();

  // Check if an open session already exists on Supabase
  const { data: existingOpen, error: checkError } = await supabase
    .from('sessioni_cassa')
    .select(
      'id, apertura_ora, chiusura_ora, stato, fondo_iniziale, totale_contanti_atteso, totale_contanti_contati, totale_carta, differenza, note_chiusura'
    )
    .eq('stato', 'aperta')
    .order('apertura_ora', { ascending: false })
    .limit(1);

  if (checkError) {
    throw new Error(
      formatSupabaseError(
        checkError,
        'Impossibile verificare le sessioni aperte su Supabase.'
      )
    );
  }

  if (existingOpen && existingOpen.length > 0) {
    return mapRowToCashSession(existingOpen[0] as SupabaseSessioneRow);
  }

  const cleanFondo = roundCurrency(Math.max(0, fondoIniziale));
  const { data, error } = await supabase
    .from('sessioni_cassa')
    .insert({
      stato: 'aperta',
      fondo_iniziale: cleanFondo,
      totale_contanti_atteso: cleanFondo,
      totale_carta: 0,
    })
    .select(
      'id, apertura_ora, chiusura_ora, stato, fondo_iniziale, totale_contanti_atteso, totale_contanti_contati, totale_carta, differenza, note_chiusura'
    )
    .single();

  if (error || !data) {
    throw new Error(
      formatSupabaseError(error, 'Impossibile aprire la cassa su Supabase.')
    );
  }

  return mapRowToCashSession(data as SupabaseSessioneRow);
}

export async function closeCashSessionInSupabase(payload: {
  sessionId: string;
  totaleContantiAtteso: number;
  totaleContantiContati: number;
  totaleCarta: number;
  noteChiusura: string;
}): Promise<CashSession> {
  const supabase = requireSupabaseClient();
  const expected = roundCurrency(payload.totaleContantiAtteso);
  const counted = roundCurrency(payload.totaleContantiContati);
  const card = roundCurrency(payload.totaleCarta);
  const differenza = roundCurrency(counted - expected);

  const { data, error } = await supabase
    .from('sessioni_cassa')
    .update({
      stato: 'chiusa',
      chiusura_ora: new Date().toISOString(),
      totale_contanti_atteso: expected,
      totale_contanti_contati: counted,
      totale_carta: card,
      differenza,
      note_chiusura: payload.noteChiusura.trim().slice(0, 500) || null,
    })
    .eq('id', toDbId(payload.sessionId))
    .select(
      'id, apertura_ora, chiusura_ora, stato, fondo_iniziale, totale_contanti_atteso, totale_contanti_contati, totale_carta, differenza, note_chiusura'
    )
    .single();

  if (error || !data) {
    throw new Error(
      formatSupabaseError(error, 'Impossibile chiudere la sessione su Supabase.')
    );
  }

  return mapRowToCashSession(data as SupabaseSessioneRow);
}

function buildCompactReceiptMeta(
  receipt: Receipt,
  includeDetails: boolean = true
): CompactReceiptMeta {
  const meta: CompactReceiptMeta = {
    p: receipt.progressiveNumber,
    vm: receipt.vatMode === 'analitica' ? 'a' : 'v',
  };
  if (receipt.discountAmount > 0) {
    meta.da = roundCurrency(receipt.discountAmount);
    if (receipt.discountLabel) {
      meta.dl = receipt.discountLabel;
    }
  }
  if (typeof receipt.cashReceived === 'number') {
    meta.cr = roundCurrency(receipt.cashReceived);
  }
  if (typeof receipt.changeGiven === 'number') {
    meta.cg = roundCurrency(receipt.changeGiven);
  }
  if (includeDetails) {
    if (Array.isArray(receipt.vatBreakdown) && receipt.vatBreakdown.length > 0) {
      meta.vb = receipt.vatBreakdown.map((row) =>
        row.sharePercent !== undefined
          ? [row.rate, row.gross, row.net, row.vat, row.sharePercent]
          : [row.rate, row.gross, row.net, row.vat]
      );
    }
    if (receipt.items.length > 0) {
      meta.l = receipt.items.map((item) => {
        const tuple: CompactLineTuple = [
          item.unit === 'kg' ? 'k' : 'p',
          item.vatRate,
          item.category,
          roundCurrency(item.unitPrice),
          Math.max(1, Math.round(item.quantityOrGrams)),
        ];
        if (item.notes && item.notes.length > 0) {
          tuple.push(item.notes);
        }
        return tuple;
      });
    }
  }
  return meta;
}

function buildSaleNote(
  receipt: Receipt,
  includeDetails: boolean = true
): string {
  const num = `#${String(receipt.progressiveNumber).padStart(3, '0')}`;
  const itemSummary = receipt.items
    .slice(0, 3)
    .map((i) => i.name)
    .join(', ');
  const suffix = receipt.items.length > 3 ? ` (+${receipt.items.length - 3})` : '';
  const discountPart = receipt.discountLabel ? ` · ${receipt.discountLabel}` : '';
  const humanSummary = `Scontrino ${num}: ${itemSummary}${suffix}${discountPart}`
    .trim()
    .slice(0, 140);
  const methodTag =
    receipt.paymentMethod === 'Contanti'
      ? ''
      : ` [METODO:${receipt.paymentMethod}]`;
  const metaTag = ` [META:${JSON.stringify(
    buildCompactReceiptMeta(receipt, includeDetails)
  )}]`;
  return `${humanSummary}${methodTag}${metaTag}`;
}

function decodeVatBreakdownTuples(
  tuples: CompactVatTuple[] | undefined
): VatBreakdownRow[] | null {
  if (!tuples || tuples.length === 0) return null;
  const rows: VatBreakdownRow[] = [];
  for (const t of tuples) {
    const rate = t[0] === 4 || t[0] === 10 || t[0] === 22 ? t[0] : null;
    if (!rate) continue;
    rows.push({
      rate,
      gross: roundCurrency(Number(t[1]) || 0),
      net: roundCurrency(Number(t[2]) || 0),
      vat: roundCurrency(Number(t[3]) || 0),
      ...(typeof t[4] === 'number' ? { sharePercent: roundCurrency(t[4]) } : {}),
    });
  }
  return rows.length > 0 ? rows : null;
}

function backfillLegacyReceiptsInBackground(
  rowsToBackfill: { id: string | number; receipt: Receipt }[]
): void {
  if (rowsToBackfill.length === 0) return;
  const client = requireSupabaseClient();
  void (async () => {
    for (const entry of rowsToBackfill) {
      const idKey = String(entry.id);
      if (attemptedBackfillIds.has(idKey)) continue;
      attemptedBackfillIds.add(idKey);
      try {
        const noteWithMeta = buildSaleNote(entry.receipt, true);
        const { error } = await client
          .from('movimenti_cassa')
          .update({ note: noteWithMeta })
          .eq('id', entry.id);
        if (error && error.code === '22001') {
          await client
            .from('movimenti_cassa')
            .update({ note: buildSaleNote(entry.receipt, false) })
            .eq('id', entry.id);
        }
      } catch {
        // non-blocking backfill
      }
    }
  })();
}

export async function fetchMovementsAndReceiptsFromSupabase(
  products: Product[],
  storeSettings: StoreSettings
): Promise<{
  movements: CashMovement[];
  receipts: Receipt[];
}> {
  const supabase = requireSupabaseClient();
  const { data: movData, error: movError } = await supabase
    .from('movimenti_cassa')
    .select('id, tipo, totale, metodo_pagamento, note, data_ora, sessione_id')
    .order('data_ora', { ascending: false })
    .limit(1000);

  if (movError) {
    throw new Error(
      formatSupabaseError(
        movError,
        'Errore caricamento movimenti_cassa da Supabase.'
      )
    );
  }

  const movementRows = (movData || []) as SupabaseMovimentoRow[];
  const saleMovementIds = movementRows
    .filter((m) => normalizeMovementType(m.tipo) === 'vendita')
    .map((m) => m.id);

  let detailRows: SupabaseDettaglioRow[] = [];
  if (saleMovementIds.length > 0) {
    const CHUNK_SIZE = 80;
    for (let i = 0; i < saleMovementIds.length; i += CHUNK_SIZE) {
      const chunk = saleMovementIds.slice(i, i + CHUNK_SIZE);
      const { data: detData, error: detError } = await supabase
        .from('dettagli_vendita')
        .select(
          'id, movimento_id, prodotto_id, nome_prodotto, quantita, prezzo_unitario'
        )
        .in('movimento_id', chunk);

      if (detError) {
        throw new Error(
          formatSupabaseError(
            detError,
            'Errore caricamento dettagli_vendita da Supabase.'
          )
        );
      }
      if (detData && detData.length > 0) {
        detailRows.push(...(detData as SupabaseDettaglioRow[]));
      }
    }
  }

  const detailsByMovement = new Map<string, SupabaseDettaglioRow[]>();
  for (const row of detailRows) {
    const key = String(row.movimento_id);
    const list = detailsByMovement.get(key) || [];
    list.push(row);
    detailsByMovement.set(key, list);
  }

  const voidedByMovementId = new Map<string, string>();
  for (const row of movementRows) {
    if (normalizeMovementType(row.tipo) === 'uscita' && row.note) {
      const match = row.note.match(/\[VOID:([^\]]+)\]/);
      if (match?.[1]) {
        voidedByMovementId.set(match[1], row.data_ora);
      }
    }
  }

  const productsById = new Map<string, Product>();
  for (const p of products) {
    productsById.set(p.id, p);
  }

  const receiptMetaMap = loadMetaMap<ReceiptLocalMeta>(RECEIPT_META_KEY);

  // Assign deterministic progressive numbers per local day in chronological order
  const chronologicalSales = [...movementRows]
    .filter((m) => normalizeMovementType(m.tipo) === 'vendita')
    .sort(
      (a, b) => new Date(a.data_ora).getTime() - new Date(b.data_ora).getTime()
    );
  const dayCounters = new Map<string, number>();
  const computedProgressives = new Map<string, number>();
  for (const row of chronologicalSales) {
    const dayKey = getLocalDateKey(new Date(row.data_ora));
    const parsedFromNote =
      parseReceiptMetaFromNote(row.note)?.p ?? parseProgressiveFromNote(row.note);
    const next = parsedFromNote
      ? Math.max(parsedFromNote, (dayCounters.get(dayKey) || 0) + 1)
      : (dayCounters.get(dayKey) || 0) + 1;
    dayCounters.set(dayKey, next);
    computedProgressives.set(String(row.id), parsedFromNote ?? next);
  }

  const movements: CashMovement[] = movementRows.map((row) => {
    const tipo = normalizeMovementType(row.tipo);
    const metodoPagamento = resolvePaymentMethod(row.metodo_pagamento, row.note);
    const parsedTotale = Number(row.totale);
    const cleanNote = stripSystemTagsFromNote(row.note);

    return {
      id: String(row.id),
      sessioneId:
        row.sessione_id !== null && row.sessione_id !== undefined
          ? String(row.sessione_id)
          : null,
      tipo,
      metodoPagamento,
      importo: Number.isFinite(parsedTotale) ? roundCurrency(parsedTotale) : 0,
      descrizione:
        cleanNote ||
        (tipo === 'vendita'
          ? `Vendita #${computedProgressives.get(String(row.id)) || row.id}`
          : tipo === 'entrata'
          ? 'Entrata cassa'
          : 'Uscita cassa'),
      riferimentoScontrino: tipo === 'vendita' ? String(row.id) : null,
      createdAt: row.data_ora,
    };
  });

  const rowsToBackfill: { id: string | number; receipt: Receipt }[] = [];

  const receipts: Receipt[] = movementRows
    .filter((row) => normalizeMovementType(row.tipo) === 'vendita')
    .map((row) => {
      const id = String(row.id);
      const supabaseMeta = parseReceiptMetaFromNote(row.note);
      const localMeta = receiptMetaMap[id];
      const rawDetails = detailsByMovement.get(id) || [];

      const items: CartItem[] =
        supabaseMeta?.l &&
        supabaseMeta.l.length > 0 &&
        supabaseMeta.l.length === rawDetails.length
          ? rawDetails.map((d, idx) => {
              const lineMeta = supabaseMeta.l![idx];
              const prodId =
                d.prodotto_id !== null ? String(d.prodotto_id) : 'custom';
              const product = productsById.get(prodId);
              const unit: SaleUnit = lineMeta[0] === 'k' ? 'kg' : 'pz';
              const vatRate: VatRate =
                lineMeta[1] === 4 || lineMeta[1] === 10 || lineMeta[1] === 22
                  ? lineMeta[1]
                  : product?.vatRate || 10;
              const category =
                (typeof lineMeta[2] === 'string' && lineMeta[2].trim()) ||
                product?.category ||
                'Altro';
              const gramMatch = d.nome_prodotto.match(/^(.*?)\s*\((\d+)\s*g\)$/);
              const cleanName =
                unit === 'kg' && gramMatch
                  ? gramMatch[1].trim() || d.nome_prodotto
                  : d.nome_prodotto;
              const unitPrice = roundCurrency(
                Number(lineMeta[3]) || Number(d.prezzo_unitario) || 0
              );
              const quantityOrGrams = Math.max(
                1,
                Math.round(Number(lineMeta[4]) || Number(d.quantita) || 1)
              );
              const notes = Array.isArray(lineMeta[5]) ? lineMeta[5] : [];

              return {
                lineId: `det-${d.id}`,
                productId: prodId,
                name: cleanName,
                category,
                unit,
                unitPrice,
                vatRate,
                quantityOrGrams,
                notes,
              };
            })
          : localMeta?.items && localMeta.items.length > 0
          ? localMeta.items
          : rawDetails.map((d) => {
              const prodId = d.prodotto_id !== null ? String(d.prodotto_id) : 'custom';
              const product = productsById.get(prodId);
              const gramMatch = d.nome_prodotto.match(/^(.*?)\s*\((\d+)\s*g\)$/);
              const qtyNum = Number(d.quantita);
              const rawPrice = roundCurrency(Number(d.prezzo_unitario) || 0);

              if (gramMatch) {
                const cleanName = gramMatch[1].trim() || d.nome_prodotto;
                const grams = Math.max(1, parseInt(gramMatch[2], 10));
                const lineTotal = roundCurrency(
                  rawPrice * Math.max(1, Number.isFinite(qtyNum) ? qtyNum : 1)
                );
                const inferredPrice = roundCurrency((lineTotal * 1000) / grams);
                const reconstructedPrice =
                  product &&
                  Math.abs(
                    calculateLineTotal('kg', product.price, grams) - lineTotal
                  ) <= 0.01
                    ? product.price
                    : inferredPrice;
                return {
                  lineId: `det-${d.id}`,
                  productId: prodId,
                  name: cleanName,
                  category: product?.category || 'Altro',
                  unit: 'kg' as SaleUnit,
                  unitPrice: reconstructedPrice,
                  vatRate: product?.vatRate || 10,
                  quantityOrGrams: grams,
                  notes: [],
                };
              }

              const unit: SaleUnit = product?.unit || 'pz';
              const quantityOrGrams =
                unit === 'kg'
                  ? Math.max(1, Math.round((Number.isFinite(qtyNum) ? qtyNum : 1) * 1000))
                  : Math.max(1, Math.round(Number.isFinite(qtyNum) ? qtyNum : 1));

              return {
                lineId: `det-${d.id}`,
                productId: prodId,
                name: d.nome_prodotto,
                category: product?.category || 'Altro',
                unit,
                unitPrice: rawPrice,
                vatRate: product?.vatRate || 10,
                quantityOrGrams,
                notes: [],
              };
            });

      const totalGross = roundCurrency(Number(row.totale) || 0);
      const vatMode: VatMode = supabaseMeta
        ? supabaseMeta.vm === 'a'
          ? 'analitica'
          : 'ventilata'
        : localMeta?.vatMode || storeSettings.vatMode;

      const preliminarilyCalculated = calculateReceiptTotals(
        items,
        null,
        vatMode,
        storeSettings.ventilationPurchases
      );
      const subtotalGross =
        items.length > 0 ? preliminarilyCalculated.subtotalGross : totalGross;
      const rawDiff = roundCurrency(subtotalGross - totalGross);
      const discountAmount =
        supabaseMeta?.da !== undefined
          ? supabaseMeta.da
          : localMeta?.discountAmount !== undefined
          ? localMeta.discountAmount
          : rawDiff > 0.025
          ? rawDiff
          : 0;
      const discountLabel =
        supabaseMeta?.dl ?? localMeta?.discountLabel ?? null;

      const calc = calculateReceiptTotals(
        items,
        discountAmount > 0 ? { type: 'fixed', value: discountAmount } : null,
        vatMode,
        storeSettings.ventilationPurchases
      );
      const vatBreakdown =
        decodeVatBreakdownTuples(supabaseMeta?.vb) ||
        (!supabaseMeta && localMeta?.vatBreakdown?.length
          ? localMeta.vatBreakdown
          : calc.vatBreakdown);

      const voidedAt = voidedByMovementId.get(id);
      const progressiveNumber =
        supabaseMeta?.p ||
        parseProgressiveFromNote(row.note) ||
        localMeta?.progressiveNumber ||
        computedProgressives.get(id) ||
        1;

      const builtReceipt: Receipt = {
        id,
        progressiveNumber,
        timestamp: row.data_ora,
        items,
        subtotalGross,
        discountAmount,
        discountLabel,
        totalGross,
        vatMode,
        vatBreakdown,
        paymentMethod: resolvePaymentMethod(row.metodo_pagamento, row.note),
        cashReceived: supabaseMeta?.cr ?? localMeta?.cashReceived,
        changeGiven: supabaseMeta?.cg ?? localMeta?.changeGiven,
        status: voidedAt ? 'voided' : 'completed',
        voidedAt,
      };

      if (!supabaseMeta && localMeta && !attemptedBackfillIds.has(id)) {
        rowsToBackfill.push({ id: row.id, receipt: builtReceipt });
      }

      return builtReceipt;
    });

  backfillLegacyReceiptsInBackground(rowsToBackfill);

  return { movements, receipts };
}

async function fetchAuthoritativeNextProgressive(
  timestampIso: string,
  fallbackNumber: number
): Promise<number> {
  const supabase = requireSupabaseClient();
  const refDate = new Date(timestampIso);
  const startOfDay = new Date(
    refDate.getFullYear(),
    refDate.getMonth(),
    refDate.getDate(),
    0,
    0,
    0,
    0
  );
  const endOfDay = new Date(
    refDate.getFullYear(),
    refDate.getMonth(),
    refDate.getDate(),
    23,
    59,
    59,
    999
  );

  try {
    const { data, error } = await supabase
      .from('movimenti_cassa')
      .select('id, note')
      .eq('tipo', 'vendita')
      .gte('data_ora', startOfDay.toISOString())
      .lte('data_ora', endOfDay.toISOString());

    if (error || !data) {
      return fallbackNumber;
    }

    let maxNum = 0;
    for (const row of data as { id: string | number; note: string | null }[]) {
      const n =
        parseReceiptMetaFromNote(row.note)?.p ??
        parseProgressiveFromNote(row.note) ??
        0;
      if (n > maxNum) {
        maxNum = n;
      }
    }
    return Math.max(maxNum, data.length) + 1;
  } catch {
    return fallbackNumber;
  }
}

export async function completeSaleInSupabase(
  receiptDraft: Receipt,
  knownProductIds: Set<string>,
  sessioneId?: string | null
): Promise<{
  savedReceipt: Receipt;
}> {
  const supabase = requireSupabaseClient();

  const authoritativeProgressive = await fetchAuthoritativeNextProgressive(
    receiptDraft.timestamp,
    receiptDraft.progressiveNumber
  );
  const alignedDraft: Receipt = {
    ...receiptDraft,
    progressiveNumber: authoritativeProgressive,
  };

  // 1. Create header record in movimenti_cassa (with shared [META:...] payload)
  const insertPayload = {
    tipo: 'vendita',
    totale: roundCurrency(alignedDraft.totalGross),
    metodo_pagamento: toSupabasePaymentMethod(alignedDraft.paymentMethod),
    note: buildSaleNote(alignedDraft, true),
    data_ora: alignedDraft.timestamp,
    sessione_id: sessioneId ? toDbId(sessioneId) : null,
  };

  let { data: insertedMov, error: movError } = await supabase
    .from('movimenti_cassa')
    .insert(insertPayload)
    .select('id, tipo, totale, metodo_pagamento, note, data_ora, sessione_id')
    .single();

  if (movError && movError.code === '22001') {
    const retryRes = await supabase
      .from('movimenti_cassa')
      .insert({
        ...insertPayload,
        note: buildSaleNote(alignedDraft, false),
      })
      .select('id, tipo, totale, metodo_pagamento, note, data_ora, sessione_id')
      .single();
    insertedMov = retryRes.data;
    movError = retryRes.error;
  }

  if (movError || !insertedMov) {
    throw new Error(
      formatSupabaseError(
        movError,
        'Impossibile registrare la vendita su movimenti_cassa.'
      )
    );
  }

  const movementRow = insertedMov as SupabaseMovimentoRow;
  const savedMovementId = String(movementRow.id);

  // 2. Insert every receipt line into dettagli_vendita (quantita is integer in DB)
  if (receiptDraft.items.length > 0) {
    const detailPayloads = receiptDraft.items.map((item) => {
      const isKnownProduct = knownProductIds.has(item.productId);
      if (item.unit === 'kg') {
        const grams = Math.max(1, Math.round(item.quantityOrGrams));
        if (grams % 1000 === 0) {
          return {
            movimento_id: movementRow.id,
            prodotto_id: isKnownProduct ? toDbId(item.productId) : null,
            nome_prodotto: item.name,
            quantita: Math.max(1, grams / 1000),
            prezzo_unitario: roundCurrency(item.unitPrice),
          };
        }
        return {
          movimento_id: movementRow.id,
          prodotto_id: isKnownProduct ? toDbId(item.productId) : null,
          nome_prodotto: `${item.name} (${grams} g)`,
          quantita: 1,
          prezzo_unitario: calculateLineTotal('kg', item.unitPrice, grams),
        };
      }

      return {
        movimento_id: movementRow.id,
        prodotto_id: isKnownProduct ? toDbId(item.productId) : null,
        nome_prodotto: item.name,
        quantita: Math.max(1, Math.round(item.quantityOrGrams)),
        prezzo_unitario: roundCurrency(item.unitPrice),
      };
    });

    const { error: detError } = await supabase
      .from('dettagli_vendita')
      .insert(detailPayloads);

    if (detError) {
      // Rollback orphan movement header so partial sales aren't left behind
      await supabase.from('movimenti_cassa').delete().eq('id', movementRow.id);
      throw new Error(
        formatSupabaseError(
          detError,
          'Impossibile salvare i dettagli della vendita su dettagli_vendita.'
        )
      );
    }
  }

  // 3. Decrement integer stock (giacenza) on prodotti for every sold product
  const pzSoldByProductId = new Map<string, number>();
  const gramsSoldByProductId = new Map<string, number>();
  for (const item of receiptDraft.items) {
    if (!knownProductIds.has(item.productId)) continue;
    if (item.unit === 'kg') {
      gramsSoldByProductId.set(
        item.productId,
        (gramsSoldByProductId.get(item.productId) || 0) +
          Math.max(1, Math.round(item.quantityOrGrams))
      );
    } else {
      pzSoldByProductId.set(
        item.productId,
        (pzSoldByProductId.get(item.productId) || 0) +
          Math.max(1, Math.round(item.quantityOrGrams))
      );
    }
  }

  const allSoldIds = Array.from(
    new Set([...pzSoldByProductId.keys(), ...gramsSoldByProductId.keys()])
  );

  if (allSoldIds.length > 0) {
    const dbIds = allSoldIds.map(toDbId);
    const { data: currentRows, error: fetchStockError } = await supabase
      .from('prodotti')
      .select('id, giacenza')
      .in('id', dbIds);

    if (fetchStockError) {
      throw new Error(
        formatSupabaseError(
          fetchStockError,
          'Vendita salvata, ma lettura giacenza prodotti non riuscita.'
        )
      );
    }

    const remainderMap = loadMetaMap<number>(KG_REMAINDER_KEY);

    for (const row of (currentRows || []) as { id: string | number; giacenza: number | string | null }[]) {
      const key = String(row.id);
      const currentStock = toDbInt(Number(row.giacenza ?? 0));
      let wholeUnitsToDeduct = pzSoldByProductId.get(key) || 0;

      const soldGrams = gramsSoldByProductId.get(key) || 0;
      if (soldGrams > 0) {
        const accumulatedGrams = (remainderMap[key] || 0) + soldGrams;
        wholeUnitsToDeduct += Math.floor(accumulatedGrams / 1000);
        remainderMap[key] = accumulatedGrams % 1000;
      }

      if (wholeUnitsToDeduct <= 0) continue;

      const nextStock = Math.max(0, currentStock - wholeUnitsToDeduct);

      const { error: updateStockError } = await supabase
        .from('prodotti')
        .update({ giacenza: nextStock })
        .eq('id', row.id);

      if (updateStockError) {
        throw new Error(
          formatSupabaseError(
            updateStockError,
            'Vendita salvata, ma aggiornamento giacenza non riuscito.'
          )
        );
      }
    }

    saveMetaMap(KG_REMAINDER_KEY, remainderMap);
  }

  const receiptMetaMap = loadMetaMap<ReceiptLocalMeta>(RECEIPT_META_KEY);
  receiptMetaMap[savedMovementId] = {
    progressiveNumber: alignedDraft.progressiveNumber,
    discountAmount: alignedDraft.discountAmount,
    discountLabel: alignedDraft.discountLabel,
    cashReceived: alignedDraft.cashReceived,
    changeGiven: alignedDraft.changeGiven,
    vatMode: alignedDraft.vatMode,
    vatBreakdown: alignedDraft.vatBreakdown,
    items: alignedDraft.items,
  };
  saveMetaMap(RECEIPT_META_KEY, receiptMetaMap);

  return {
    savedReceipt: {
      ...alignedDraft,
      id: savedMovementId,
    },
  };
}

export async function recordDrawerMovementInSupabase(payload: {
  tipo: Extract<CashMovementType, 'entrata' | 'uscita'>;
  metodoPagamento: PaymentMethod;
  importo: number;
  descrizione: string;
  sessioneId?: string | null;
}): Promise<void> {
  const supabase = requireSupabaseClient();
  const { error } = await supabase.from('movimenti_cassa').insert({
    tipo: toSupabaseMovementType(payload.tipo),
    totale: roundCurrency(payload.importo),
    metodo_pagamento: toSupabasePaymentMethod(payload.metodoPagamento),
    note: appendMethodTag(payload.descrizione.trim(), payload.metodoPagamento),
    data_ora: new Date().toISOString(),
    sessione_id: payload.sessioneId ? toDbId(payload.sessioneId) : null,
  });

  if (error) {
    throw new Error(
      formatSupabaseError(
        error,
        'Impossibile salvare il movimento su movimenti_cassa.'
      )
    );
  }
}

export async function voidSaleInSupabase(
  receipt: Receipt,
  knownProductIds: Set<string>,
  sessioneId?: string | null
): Promise<void> {
  const supabase = requireSupabaseClient();

  const noteText = appendMethodTag(
    `Annullo Scontrino #${String(receipt.progressiveNumber).padStart(
      3,
      '0'
    )} [VOID:${receipt.id}]`,
    receipt.paymentMethod
  );

  const { error: movError } = await supabase.from('movimenti_cassa').insert({
    tipo: toSupabaseMovementType('uscita'),
    totale: roundCurrency(receipt.totalGross),
    metodo_pagamento: toSupabasePaymentMethod(receipt.paymentMethod),
    note: noteText,
    data_ora: new Date().toISOString(),
    sessione_id: sessioneId ? toDbId(sessioneId) : null,
  });

  if (movError) {
    throw new Error(
      formatSupabaseError(
        movError,
        'Impossibile registrare lo storno su movimenti_cassa.'
      )
    );
  }

  // Restore integer product stock on void
  const pzRestoreByProductId = new Map<string, number>();
  const gramsRestoreByProductId = new Map<string, number>();
  for (const item of receipt.items) {
    if (!knownProductIds.has(item.productId)) continue;
    if (item.unit === 'kg') {
      gramsRestoreByProductId.set(
        item.productId,
        (gramsRestoreByProductId.get(item.productId) || 0) +
          Math.max(1, Math.round(item.quantityOrGrams))
      );
    } else {
      pzRestoreByProductId.set(
        item.productId,
        (pzRestoreByProductId.get(item.productId) || 0) +
          Math.max(1, Math.round(item.quantityOrGrams))
      );
    }
  }

  const allRestoreIds = Array.from(
    new Set([...pzRestoreByProductId.keys(), ...gramsRestoreByProductId.keys()])
  );

  if (allRestoreIds.length > 0) {
    const dbIds = allRestoreIds.map(toDbId);
    const { data: currentRows } = await supabase
      .from('prodotti')
      .select('id, giacenza')
      .in('id', dbIds);

    const remainderMap = loadMetaMap<number>(KG_REMAINDER_KEY);

    for (const row of (currentRows || []) as { id: string | number; giacenza: number | string | null }[]) {
      const key = String(row.id);
      const currentStock = toDbInt(Number(row.giacenza ?? 0));
      let wholeUnitsToRestore = pzRestoreByProductId.get(key) || 0;

      const restoreGrams = gramsRestoreByProductId.get(key) || 0;
      if (restoreGrams > 0) {
        let rem = (remainderMap[key] || 0) - restoreGrams;
        while (rem < 0) {
          wholeUnitsToRestore += 1;
          rem += 1000;
        }
        remainderMap[key] = rem;
      }

      if (wholeUnitsToRestore <= 0) continue;

      await supabase
        .from('prodotti')
        .update({ giacenza: currentStock + wholeUnitsToRestore })
        .eq('id', row.id);
    }

    saveMetaMap(KG_REMAINDER_KEY, remainderMap);
  }
}

interface SupabaseOrderRow {
  id: string;
  created_at: string;
  data: SupabaseOrderPayload | null;
}

interface SupabaseOrderExtra {
  id?: string;
  name?: string;
  price?: number | string;
}

interface SupabaseOrderDough {
  id?: string;
  name?: string;
  priceDelta?: number | string;
}

interface SupabaseOrderMenuItem {
  id?: string;
  name?: string;
  price?: number | string;
  category?: string;
  priceUnit?: string;
}

interface SupabaseOrderItemPayload {
  menuItem?: SupabaseOrderMenuItem;
  name?: string;
  quantity?: number | string;
  unitPrice?: number | string;
  variantLabel?: string;
  dough?: SupabaseOrderDough;
  extras?: SupabaseOrderExtra[];
  removedIngredients?: string[];
}

interface SupabaseOrderPayload {
  __recordType?: string;
  id?: string;
  orderNumber?: string | number;
  status?: string;
  total?: number | string;
  subtotal?: number | string;
  deliveryFee?: number | string;
  tableNumber?: number | string;
  customerName?: string;
  deliveryMode?: string;
  pickupDate?: string;
  pickupTime?: string;
  kitchenNotes?: string;
  barcode?: string;
  codice_barre?: string;
  codiceBarre?: string;
  codice?: string;
  items?: SupabaseOrderItemPayload[];
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COMPACT_UUID_REGEX = /^[0-9a-f]{32}$/i;

function normalizeUuidCandidate(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^(?:cmd|comanda|ord|ordine)[:\-_\s]+/i, '');
  if (UUID_REGEX.test(cleaned)) {
    return cleaned.toLowerCase();
  }
  if (COMPACT_UUID_REGEX.test(cleaned)) {
    const h = cleaned.toLowerCase();
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(
      16,
      20
    )}-${h.slice(20)}`;
  }
  return null;
}

function isValidEan13CheckDigit(code: string): boolean {
  if (!/^\d{13}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i += 1) {
    const digit = Number(code[i]);
    sum += i % 2 === 0 ? digit : digit * 3;
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === Number(code[12]);
}

function isValidEan8CheckDigit(code: string): boolean {
  if (!/^\d{8}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 7; i += 1) {
    const digit = Number(code[i]);
    sum += i % 2 === 0 ? digit * 3 : digit;
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === Number(code[7]);
}

function extractComandaBarcodeCandidates(rawBarcode: string): {
  rawCodes: string[];
  uuids: string[];
  orderNumbers: string[];
  expectedTotalCents?: number;
} {
  const trimmed = rawBarcode.trim();
  const rawCodes = new Set<string>();
  const uuids = new Set<string>();
  const orderNumbers = new Set<string>();
  let expectedTotalCents: number | undefined;

  const addOrderNumberToken = (val: string) => {
    const clean = val.trim().replace(/^#/, '');
    if (!clean) return;
    orderNumbers.add(clean);
    if (/^\d+$/.test(clean)) {
      const noLeadingZeros = clean.replace(/^0+(?=\d)/, '');
      if (noLeadingZeros) {
        orderNumbers.add(noLeadingZeros);
      }
    }
  };

  const pushToken = (token: string | number | null | undefined) => {
    if (token === null || token === undefined) return;
    const str = String(token).trim();
    if (!str) return;
    rawCodes.add(str);

    const uuid = normalizeUuidCandidate(str);
    if (uuid) {
      uuids.add(uuid);
    }

    // Match compound comanda barcodes like CMD-7750-850, ORD_7750_850, COMANDA-7750-850
    const compoundMatch = str.match(
      /^(?:comanda|ordine|cmd|ord)[:\-_\s]+([a-z0-9]+)[:\-_\s]+(\d+)(?:[:\-_\s].*)?$/i
    );
    if (compoundMatch?.[1]) {
      addOrderNumberToken(compoundMatch[1]);
      if (compoundMatch[2] && /^\d+$/.test(compoundMatch[2])) {
        const cents = parseInt(compoundMatch[2], 10);
        if (Number.isFinite(cents) && cents >= 0) {
          expectedTotalCents = cents;
        }
      }
    }

    // Direct or prefixed order number (e.g. "7750", "#7750", "CMD-7750", "ORD-7750", "007750")
    addOrderNumberToken(str);
    const strippedPrefix = str
      .replace(/^(?:comanda|ordine|cmd|ord|n\.?|nr\.?|n°|#)[:\-_\s]*/i, '')
      .trim();
    if (strippedPrefix && strippedPrefix !== str) {
      addOrderNumberToken(strippedPrefix);
      const maybeUuid = normalizeUuidCandidate(strippedPrefix);
      if (maybeUuid) uuids.add(maybeUuid);
    }

    // Handle multi-part tokens after stripping prefix (e.g. "7750-850" -> "7750" + expected cents 850)
    const parts = strippedPrefix.split(/[\-_:\/\s]+/).filter(Boolean);
    if (parts.length >= 2) {
      addOrderNumberToken(parts[0]);
      if (expectedTotalCents === undefined && /^\d+$/.test(parts[1])) {
        const cents = parseInt(parts[1], 10);
        if (Number.isFinite(cents) && cents >= 0) {
          expectedTotalCents = cents;
        }
      }
    }

    // Internal comanda EAN-13 (e.g. 2000000077505 / 9900000077509 / 000000007750X)
    if (/^\d{13}$/.test(str) && isValidEan13CheckDigit(str)) {
      const eanMatch = str.match(/^(?:00|20|21|29|99)0{4,}(\d{1,6})\d$/);
      if (eanMatch?.[1]) {
        addOrderNumberToken(eanMatch[1]);
      }
    }

    // Internal comanda EAN-8
    if (/^\d{8}$/.test(str) && isValidEan8CheckDigit(str)) {
      const ean8Match = str.match(/^(?:0|2|9)0+(\d{3,6})\d$/);
      if (ean8Match?.[1]) {
        addOrderNumberToken(ean8Match[1]);
      }
    }
  };

  pushToken(trimmed);

  // JSON QR payload support
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      for (const key of [
        'id',
        'orderId',
        'order_id',
        'orderNumber',
        'order_number',
        'numero',
        'comanda',
        'barcode',
        'codice_barre',
        'codiceBarre',
        'codice',
      ]) {
        const val = parsed[key];
        if (typeof val === 'string' || typeof val === 'number') {
          pushToken(val);
        }
      }
    } catch {
      // ignore non-JSON payloads
    }
  }

  // URL QR payload support
  if (
    /^https?:\/\//i.test(trimmed) ||
    trimmed.includes('orderId=') ||
    trimmed.includes('orderNumber=') ||
    trimmed.includes('comanda=')
  ) {
    try {
      const urlObj = new URL(
        /^https?:\/\//i.test(trimmed) ? trimmed : `https://local/?${trimmed}`
      );
      for (const param of [
        'id',
        'orderId',
        'order_id',
        'orderNumber',
        'order_number',
        'comanda',
        'order',
        'code',
      ]) {
        pushToken(urlObj.searchParams.get(param));
      }
      const segments = urlObj.pathname.split('/').filter(Boolean);
      for (const seg of segments) {
        const segUuid = normalizeUuidCandidate(seg);
        if (segUuid) uuids.add(segUuid);
      }
    } catch {
      // ignore malformed URLs
    }
  }

  return {
    rawCodes: Array.from(rawCodes),
    uuids: Array.from(uuids),
    orderNumbers: Array.from(orderNumbers),
    expectedTotalCents,
  };
}

function isRealOrderRow(row: SupabaseOrderRow): boolean {
  return Boolean(
    row &&
      row.data &&
      typeof row.data === 'object' &&
      row.data.__recordType !== 'menu_config' &&
      Array.isArray(row.data.items)
  );
}

function mapOrderRowToLoadedComanda(
  row: SupabaseOrderRow,
  products: Product[]
): LoadedComanda {
  const data = row.data || {};
  const productsById = new Map<string, Product>();
  const productsByName = new Map<string, Product>();
  for (const p of products) {
    productsById.set(p.id, p);
    productsByName.set(p.name.trim().toLowerCase(), p);
  }

  const rawItems = Array.isArray(data.items) ? data.items : [];
  const mappedItems: SupabaseComandaItem[] = rawItems.map((orderItem, idx) => {
    const baseName = String(
      orderItem?.menuItem?.name || orderItem?.name || 'Articolo Comanda'
    ).trim();
    const variantLabel =
      typeof orderItem?.variantLabel === 'string'
        ? orderItem.variantLabel.trim()
        : '';
    const displayName =
      variantLabel &&
      !baseName.toLowerCase().includes(variantLabel.toLowerCase())
        ? `${baseName} (${variantLabel})`
        : baseName;

    const menuId = orderItem?.menuItem?.id
      ? String(orderItem.menuItem.id)
      : '';
    const matchedProduct =
      (menuId ? productsById.get(menuId) : undefined) ||
      productsByName.get(displayName.toLowerCase()) ||
      productsByName.get(baseName.toLowerCase());

    const category =
      (typeof orderItem?.menuItem?.category === 'string' &&
        orderItem.menuItem.category.trim()) ||
      matchedProduct?.category ||
      'Pizzeria';

    const unit: SaleUnit =
      orderItem?.menuItem?.priceUnit === 'kg' || matchedProduct?.unit === 'kg'
        ? 'kg'
        : 'pz';

    const vatRate: VatRate = matchedProduct?.vatRate ?? inferVatRate(category);

    const rawPrice = Number(
      orderItem?.unitPrice ?? orderItem?.menuItem?.price ?? matchedProduct?.price ?? 0
    );
    const unitPrice = Number.isFinite(rawPrice) ? roundCurrency(rawPrice) : 0;

    const rawQty = Number(orderItem?.quantity ?? 1);
    const quantityOrGrams =
      unit === 'kg'
        ? Number.isFinite(rawQty) && rawQty > 0
          ? rawQty < 20
            ? Math.max(1, Math.round(rawQty * 1000))
            : Math.max(1, Math.round(rawQty))
          : 1000
        : Math.max(1, Math.round(Number.isFinite(rawQty) && rawQty > 0 ? rawQty : 1));

    const notes: string[] = [];
    if (
      orderItem?.dough?.name &&
      orderItem.dough.id !== 'none' &&
      String(orderItem.dough.name).trim()
    ) {
      notes.push(String(orderItem.dough.name).trim());
    }
    if (Array.isArray(orderItem?.extras) && orderItem.extras.length > 0) {
      const extraNames = orderItem.extras
        .map((e) => (e?.name ? String(e.name).trim() : ''))
        .filter(Boolean);
      if (extraNames.length > 0) {
        notes.push(`+ ${extraNames.join(', ')}`);
      }
    }
    if (
      Array.isArray(orderItem?.removedIngredients) &&
      orderItem.removedIngredients.length > 0
    ) {
      const removed = orderItem.removedIngredients
        .map((s) => String(s).trim())
        .filter(Boolean);
      if (removed.length > 0) {
        notes.push(`Senza: ${removed.join(', ')}`);
      }
    }

    return {
      id: matchedProduct
        ? matchedProduct.id
        : `comanda-${row.id}-${menuId || idx}`,
      name: displayName,
      category,
      unit,
      unitPrice,
      vatRate,
      quantityOrGrams,
      notes,
    };
  });

  if (
    typeof data.kitchenNotes === 'string' &&
    data.kitchenNotes.trim() &&
    mappedItems.length > 0
  ) {
    mappedItems[0].notes.push(`Nota comanda: ${data.kitchenNotes.trim()}`);
  }

  const deliveryFee = Number(data.deliveryFee ?? 0);
  if (Number.isFinite(deliveryFee) && deliveryFee > 0) {
    mappedItems.push({
      id: `comanda-${row.id}-delivery`,
      name: 'Consegna a domicilio',
      category: 'Altro',
      unit: 'pz',
      unitPrice: roundCurrency(deliveryFee),
      vatRate: 10,
      quantityOrGrams: 1,
      notes: [],
    });
  }

  const orderNumber =
    data.orderNumber !== undefined && data.orderNumber !== null
      ? String(data.orderNumber).trim()
      : row.id.slice(0, 6).toUpperCase();

  const parsedTable =
    data.tableNumber !== undefined && data.tableNumber !== null
      ? Number(data.tableNumber)
      : undefined;

  const parsedTotal = Number(data.total ?? data.subtotal ?? 0);

  return {
    orderId: row.id,
    orderNumber,
    status: typeof data.status === 'string' ? data.status : 'nuova',
    customerName:
      typeof data.customerName === 'string' ? data.customerName.trim() : undefined,
    tableNumber:
      parsedTable !== undefined && Number.isFinite(parsedTable)
        ? parsedTable
        : undefined,
    deliveryMode:
      typeof data.deliveryMode === 'string' ? data.deliveryMode.trim() : undefined,
    pickupDate:
      typeof data.pickupDate === 'string' ? data.pickupDate.trim() : undefined,
    pickupTime:
      typeof data.pickupTime === 'string' ? data.pickupTime.trim() : undefined,
    total: Number.isFinite(parsedTotal) ? roundCurrency(parsedTotal) : 0,
    items: mappedItems,
  };
}

function pickBestMatchingOrderRow(
  rows: SupabaseOrderRow[],
  expectedTotalCents?: number
): SupabaseOrderRow | undefined {
  const realRows = rows.filter(isRealOrderRow);
  if (realRows.length === 0) return undefined;
  if (expectedTotalCents !== undefined) {
    const exactTotalMatch = realRows.find((row) => {
      const totalNum = Number(row.data?.total ?? row.data?.subtotal ?? NaN);
      return (
        Number.isFinite(totalNum) &&
        Math.round(totalNum * 100) === expectedTotalCents
      );
    });
    if (exactTotalMatch) return exactTotalMatch;
  }
  return realRows[0];
}

export async function findComandaByBarcodeInSupabase(
  rawBarcode: string,
  products: Product[]
): Promise<LoadedComanda | null> {
  const supabase = requireSupabaseClient();
  const candidates = extractComandaBarcodeCandidates(rawBarcode);
  if (
    candidates.uuids.length === 0 &&
    candidates.orderNumbers.length === 0 &&
    candidates.rawCodes.length === 0
  ) {
    return null;
  }

  // 1. Direct UUID lookup
  for (const uuid of candidates.uuids) {
    const { data, error } = await supabase
      .from('orders')
      .select('id, created_at, data')
      .eq('id', uuid)
      .maybeSingle();

    if (error) {
      throw new Error(
        formatSupabaseError(error, 'Errore ricerca comanda su Supabase.')
      );
    }

    if (data && isRealOrderRow(data as SupabaseOrderRow)) {
      return mapOrderRowToLoadedComanda(data as SupabaseOrderRow, products);
    }
  }

  // 2. JSONB orderNumber lookup (prefers exact total match if encoded in barcode, else most recent)
  if (candidates.orderNumbers.length > 0) {
    const { data, error } = await supabase
      .from('orders')
      .select('id, created_at, data')
      .in('data->>orderNumber', candidates.orderNumbers)
      .order('created_at', { ascending: false })
      .limit(10);

    if (error) {
      throw new Error(
        formatSupabaseError(error, 'Errore ricerca comanda per numero su Supabase.')
      );
    }

    const match = pickBestMatchingOrderRow(
      (data || []) as SupabaseOrderRow[],
      candidates.expectedTotalCents
    );
    if (match) {
      return mapOrderRowToLoadedComanda(match, products);
    }
  }

  // 3. Fallback scan of recent orders for custom barcode fields (barcode, codice_barre, codice) or case-insensitive match
  const rawSet = new Set(candidates.rawCodes.map((c) => c.toLowerCase()));
  const numSet = new Set(candidates.orderNumbers.map((c) => c.toLowerCase()));

  const { data: recentRows, error: recentError } = await supabase
    .from('orders')
    .select('id, created_at, data')
    .order('created_at', { ascending: false })
    .limit(200);

  if (recentError) {
    throw new Error(
      formatSupabaseError(recentError, 'Errore lettura comande recenti su Supabase.')
    );
  }

  const matchedRecent: SupabaseOrderRow[] = [];
  for (const row of (recentRows || []) as SupabaseOrderRow[]) {
    if (!isRealOrderRow(row) || !row.data) continue;
    const d = row.data;
    const orderIdLower = row.id.toLowerCase();
    const orderNumLower =
      d.orderNumber !== undefined && d.orderNumber !== null
        ? String(d.orderNumber).trim().toLowerCase()
        : '';
    const customFields = [d.barcode, d.codice_barre, d.codiceBarre, d.codice]
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map((v) => v.trim().toLowerCase());

    if (
      rawSet.has(orderIdLower) ||
      (orderNumLower && numSet.has(orderNumLower)) ||
      customFields.some((cf) => rawSet.has(cf))
    ) {
      matchedRecent.push(row);
    }
  }

  const bestRecent = pickBestMatchingOrderRow(
    matchedRecent,
    candidates.expectedTotalCents
  );
  if (bestRecent) {
    return mapOrderRowToLoadedComanda(bestRecent, products);
  }

  return null;
}


