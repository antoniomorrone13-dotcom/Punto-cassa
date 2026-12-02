import {
  CartItem,
  ComandaPrinterConfig,
  PaymentMethod,
  PosTerminalConfig,
  Receipt,
  RtConfig,
  StoreSettings,
} from '../types/pos';
import {
  calculateLineTotal,
  formatCurrency,
  formatWeightOrQty,
  roundCurrency,
} from '../utils/posCalculations';

export type SerialDeviceRole = 'rt' | 'comandaPrinter' | 'posBancomat' | 'posCreditCard';

interface WebSerialPortLike {
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
}

interface WebSerialNavigator {
  serial?: {
    requestPort: () => Promise<WebSerialPortLike>;
    getPorts: () => Promise<WebSerialPortLike[]>;
  };
}

const serialPorts: Partial<Record<SerialDeviceRole, WebSerialPortLike>> = {};
const openBaudRates: Partial<Record<SerialDeviceRole, number>> = {};

export function isWebSerialSupported(): boolean {
  return typeof navigator !== 'undefined' && 'serial' in navigator;
}

export function isSerialRoleConnected(role: SerialDeviceRole): boolean {
  return Boolean(serialPorts[role]);
}

export async function connectSerialDevice(
  role: SerialDeviceRole,
  baudRate: number = 9600
): Promise<{ ok: boolean; message: string }> {
  if (!isWebSerialSupported()) {
    return {
      ok: false,
      message: 'Web Serial non supportato da questo browser. Usa Chrome o Edge su PC/Android.',
    };
  }
  try {
    const nav = navigator as unknown as WebSerialNavigator;
    const port = await nav.serial!.requestPort();
    if (!port.writable) {
      await port.open({ baudRate });
    }
    serialPorts[role] = port;
    openBaudRates[role] = baudRate;
    return { ok: true, message: `Porta seriale collegata (${baudRate} baud).` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Selezione porta annullata';
    return { ok: false, message: msg };
  }
}

async function writeSerialBytes(
  role: SerialDeviceRole,
  baudRate: number,
  bytes: Uint8Array
): Promise<void> {
  const port = serialPorts[role];
  if (!port) {
    throw new Error(
      'Porta seriale non collegata. Apri Impostazioni > Connessione Cassa e POS e collega la porta USB/Seriale.'
    );
  }
  if (!port.writable) {
    await port.open({ baudRate: openBaudRates[role] || baudRate });
  }
  if (!port.writable) {
    throw new Error('La porta seriale non risulta scrivibile.');
  }
  const writer = port.writable.getWriter();
  try {
    await writer.write(bytes);
  } finally {
    writer.releaseLock();
  }
}

function validateHttpUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('Indirizzo endpoint non configurato.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('URL endpoint non valido.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Sono supportati solo indirizzi HTTP o HTTPS.');
  }
  return parsed;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildEpsonEposXml(
  receipt: Receipt,
  storeSettings: StoreSettings,
  openCashDrawer: boolean
): string {
  const isVentilated = (receipt.vatMode ?? 'ventilata') === 'ventilata';
  const lines: string[] = [];

  lines.push(`<text align="center"/>`);
  lines.push(`<text smooth="true" dh="true" dw="true">${escapeXml(storeSettings.storeName)}&#10;</text>`);
  lines.push(`<text dh="false" dw="false">${escapeXml(storeSettings.address)}&#10;</text>`);
  lines.push(`<text>${escapeXml(storeSettings.vatNumber)}&#10;</text>`);
  if (storeSettings.phone) {
    lines.push(`<text>${escapeXml(storeSettings.phone)}&#10;</text>`);
  }
  lines.push(`<text>--------------------------------&#10;</text>`);
  lines.push(`<text align="left"/>`);

  for (const item of receipt.items) {
    const lineTotal = calculateLineTotal(item.unit, item.unitPrice, item.quantityOrGrams);
    const qtyLabel = formatWeightOrQty(item.unit, item.quantityOrGrams);
    const vatLabel = isVentilated ? 'VI' : `${item.vatRate}%`;
    lines.push(`<text>${escapeXml(item.name)}&#10;</text>`);
    lines.push(
      `<text>  ${escapeXml(qtyLabel)} x ${escapeXml(formatCurrency(item.unitPrice))} [${vatLabel}]  ${escapeXml(
        formatCurrency(lineTotal)
      )}&#10;</text>`
    );
  }

  if (receipt.discountAmount > 0) {
    lines.push(
      `<text>${escapeXml(receipt.discountLabel || 'Sconto')}: -${escapeXml(
        formatCurrency(receipt.discountAmount)
      )}&#10;</text>`
    );
  }

  lines.push(`<text>--------------------------------&#10;</text>`);
  lines.push(
    `<text em="true" dh="true">TOTALE: ${escapeXml(formatCurrency(receipt.totalGross))}&#10;</text>`
  );
  lines.push(`<text em="false" dh="false">Pagamento: ${escapeXml(receipt.paymentMethod)}&#10;</text>`);
  if (receipt.paymentMethod === 'Contanti' && typeof receipt.cashReceived === 'number') {
    lines.push(`<text>Contanti: ${escapeXml(formatCurrency(receipt.cashReceived))}&#10;</text>`);
  }
  if (receipt.paymentMethod === 'Contanti' && typeof receipt.changeGiven === 'number') {
    lines.push(`<text>Resto: ${escapeXml(formatCurrency(receipt.changeGiven))}&#10;</text>`);
  }
  if (storeSettings.receiptFooter) {
    lines.push(`<text align="center">&#10;${escapeXml(storeSettings.receiptFooter)}&#10;</text>`);
  }
  lines.push(`<feed line="3"/>`);
  lines.push(`<cut type="feed"/>`);
  if (openCashDrawer && receipt.paymentMethod === 'Contanti') {
    lines.push(`<pulse drawer="drawer_1" time="pulse_100"/>`);
  }

  return `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Body>
    <epos-print xmlns="http://www.epson-pos.com/schemas/2011/03/epos-print">
      ${lines.join('\n      ')}
    </epos-print>
  </s:Body>
</s:Envelope>`;
}

function buildEscPosReceiptBytes(
  receipt: Receipt,
  storeSettings: StoreSettings,
  openCashDrawer: boolean
): Uint8Array {
  const encoder = new TextEncoder();
  const isVentilated = (receipt.vatMode ?? 'ventilata') === 'ventilata';
  const chunks: number[] = [];

  const pushBytes = (...bytes: number[]) => chunks.push(...bytes);
  const pushText = (text: string) => {
    const encoded = encoder.encode(text);
    for (let i = 0; i < encoded.length; i += 1) {
      chunks.push(encoded[i]);
    }
  };

  // ESC @ (init)
  pushBytes(0x1b, 0x40);
  // Center align
  pushBytes(0x1b, 0x61, 0x01);
  // Bold on
  pushBytes(0x1b, 0x45, 0x01);
  pushText(`${storeSettings.storeName}\n`);
  // Bold off
  pushBytes(0x1b, 0x45, 0x00);
  pushText(`${storeSettings.address}\n`);
  pushText(`${storeSettings.vatNumber}\n`);
  if (storeSettings.phone) {
    pushText(`${storeSettings.phone}\n`);
  }
  pushText('--------------------------------\n');

  // Left align
  pushBytes(0x1b, 0x61, 0x00);
  pushText(`Scontrino #${String(receipt.progressiveNumber).padStart(3, '0')}\n`);

  for (const item of receipt.items) {
    const lineTotal = calculateLineTotal(item.unit, item.unitPrice, item.quantityOrGrams);
    const qtyLabel = formatWeightOrQty(item.unit, item.quantityOrGrams);
    const vatLabel = isVentilated ? 'VI' : `${item.vatRate}%`;
    pushText(`${item.name}\n`);
    pushText(
      `  ${qtyLabel} x ${formatCurrency(item.unitPrice)} [${vatLabel}] = ${formatCurrency(lineTotal)}\n`
    );
  }

  if (receipt.discountAmount > 0) {
    pushText(`${receipt.discountLabel || 'Sconto'}: -${formatCurrency(receipt.discountAmount)}\n`);
  }

  pushText('--------------------------------\n');
  pushBytes(0x1b, 0x45, 0x01);
  pushText(`TOTALE: ${formatCurrency(receipt.totalGross)}\n`);
  pushBytes(0x1b, 0x45, 0x00);
  pushText(`Pagamento: ${receipt.paymentMethod}\n`);
  if (receipt.paymentMethod === 'Contanti' && typeof receipt.cashReceived === 'number') {
    pushText(`Ricevuto: ${formatCurrency(receipt.cashReceived)}\n`);
  }
  if (receipt.paymentMethod === 'Contanti' && typeof receipt.changeGiven === 'number') {
    pushText(`Resto: ${formatCurrency(receipt.changeGiven)}\n`);
  }

  if (storeSettings.receiptFooter) {
    pushBytes(0x1b, 0x61, 0x01);
    pushText(`\n${storeSettings.receiptFooter}\n`);
  }

  pushText('\n\n\n');
  // GS V 66 0 (partial cut)
  pushBytes(0x1d, 0x56, 0x42, 0x00);

  // Open drawer pulse (ESC p 0 25 250) on cash
  if (openCashDrawer && receipt.paymentMethod === 'Contanti') {
    pushBytes(0x1b, 0x70, 0x00, 0x19, 0xfa);
  }

  return new Uint8Array(chunks);
}

function buildRtJsonPayload(
  receipt: Receipt,
  storeSettings: StoreSettings,
  openCashDrawer: boolean
) {
  const isVentilated = (receipt.vatMode ?? 'ventilata') === 'ventilata';
  return {
    type: 'FISCAL_RECEIPT',
    progressiveNumber: receipt.progressiveNumber,
    timestamp: receipt.timestamp,
    store: {
      name: storeSettings.storeName,
      address: storeSettings.address,
      vatNumber: storeSettings.vatNumber,
      phone: storeSettings.phone || '',
      footer: storeSettings.receiptFooter,
    },
    vatMode: receipt.vatMode,
    items: receipt.items.map((item) => ({
      name: item.name,
      category: item.category,
      unit: item.unit,
      quantityOrGrams: item.quantityOrGrams,
      quantity: item.unit === 'kg' ? roundCurrency(item.quantityOrGrams / 1000) : item.quantityOrGrams,
      unitPrice: item.unitPrice,
      lineTotal: calculateLineTotal(item.unit, item.unitPrice, item.quantityOrGrams),
      vatCode: isVentilated ? 'VI' : `${item.vatRate}%`,
      vatRate: isVentilated ? null : item.vatRate,
      notes: item.notes,
    })),
    subtotalGross: receipt.subtotalGross,
    discountAmount: receipt.discountAmount,
    discountLabel: receipt.discountLabel,
    totalGross: receipt.totalGross,
    payment: {
      method: receipt.paymentMethod,
      cashReceived: receipt.cashReceived ?? null,
      changeGiven: receipt.changeGiven ?? null,
    },
    openCashDrawer: openCashDrawer && receipt.paymentMethod === 'Contanti',
  };
}

export interface DispatchResult {
  ok: boolean;
  message: string;
  transactionRef?: string;
  needsLocalBridge?: boolean;
  rawBtIntentLaunched?: boolean;
}

function evaluatePosJsonResponse(
  data: Record<string, unknown>,
  terminalLabel: string
): DispatchResult {
  if (data.approved === false || data.ok === false || data.success === false) {
    return {
      ok: false,
      message:
        typeof data.message === 'string'
          ? data.message
          : 'Operazione POS non riuscita o annullata.',
    };
  }

  const rawStatus =
    typeof data.status === 'string' ? data.status.trim().toLowerCase() : null;
  const rawEsito =
    typeof data.esito === 'string' ? data.esito.trim().toLowerCase() : null;
  const rawCode =
    typeof data.resultCode === 'string'
      ? data.resultCode.trim()
      : typeof data.code === 'string'
      ? data.code.trim()
      : null;

  const approvedStatuses = new Set([
    'approved',
    'ok',
    'success',
    'completed',
    'paid',
    'accepted',
    'approvato',
  ]);
  const approvedCodes = new Set(['00', '0', 'OK', 'ok']);

  if (rawStatus !== null && !approvedStatuses.has(rawStatus)) {
    return {
      ok: false,
      message:
        typeof data.message === 'string'
          ? data.message
          : `Operazione POS non andata a buon fine (${data.status}).`,
    };
  }

  if (rawEsito !== null && !approvedStatuses.has(rawEsito) && rawEsito !== '00') {
    return {
      ok: false,
      message:
        typeof data.message === 'string'
          ? data.message
          : `Esito POS negativo (${data.esito}).`,
    };
  }

  if (rawCode !== null && !approvedCodes.has(rawCode)) {
    return {
      ok: false,
      message:
        typeof data.message === 'string'
          ? data.message
          : `Codice errore POS (${rawCode}).`,
    };
  }

  const hasExplicitPositive =
    data.approved === true ||
    data.ok === true ||
    data.success === true ||
    (rawStatus !== null && approvedStatuses.has(rawStatus)) ||
    (rawEsito !== null && (approvedStatuses.has(rawEsito) || rawEsito === '00')) ||
    (rawCode !== null && approvedCodes.has(rawCode));

  if (!hasExplicitPositive) {
    return {
      ok: false,
      message: 'Esito POS non confermato nella risposta: scontrino non inviato alla cassa.',
    };
  }

  return {
    ok: true,
    message:
      typeof data.message === 'string'
        ? data.message
        : `Pagamento approvato da ${terminalLabel}.`,
    transactionRef:
      typeof data.transactionId === 'string' ? data.transactionId : undefined,
  };
}

async function readSerialPosResponse(
  role: SerialDeviceRole,
  terminalLabel: string,
  timeoutMs: number = 45000
): Promise<DispatchResult> {
  const port = serialPorts[role];
  if (!port || !port.readable) {
    return {
      ok: false,
      message: 'Porta seriale POS non disponibile per leggere la conferma pagamento.',
    };
  }

  const reader = port.readable.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let timedOut = false;

  const timerId = window.setTimeout(() => {
    timedOut = true;
    void reader.cancel().catch(() => {});
  }, timeoutMs);

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) {
        buffer += decoder.decode(value, { stream: true });
        if (buffer.includes('\x03') || buffer.includes('\n')) {
          break;
        }
      }
    }
  } catch (err) {
    if (!timedOut) {
      return {
        ok: false,
        message:
          err instanceof Error
            ? `Errore lettura risposta POS: ${err.message}`
            : 'Errore lettura risposta POS.',
      };
    }
  } finally {
    window.clearTimeout(timerId);
    reader.releaseLock();
  }

  if (timedOut) {
    return {
      ok: false,
      message: 'Timeout attesa conferma dal POS: operazione non confermata.',
    };
  }

  const cleaned = buffer.replace(/[\x02\x03\r\n]/g, '').trim();
  if (!cleaned) {
    return {
      ok: false,
      message: 'Nessuna conferma ricevuta dal terminale POS.',
    };
  }

  if (cleaned.startsWith('{')) {
    try {
      const parsed = JSON.parse(cleaned) as Record<string, unknown>;
      return evaluatePosJsonResponse(parsed, terminalLabel);
    } catch {
      return {
        ok: false,
        message: 'Risposta seriale POS non interpretabile.',
      };
    }
  }

  const upper = cleaned.toUpperCase();
  if (upper.includes('APPROVED') || upper.includes('APPROVATO') || upper === 'OK' || upper === '00') {
    return {
      ok: true,
      message: `Pagamento confermato da ${terminalLabel}.`,
    };
  }

  return {
    ok: false,
    message: `Operazione POS non andata a buon fine (${cleaned.slice(0, 80)}).`,
  };
}

export async function sendPosPaymentRequest(
  config: PosTerminalConfig,
  amountGross: number,
  paymentMethod: PaymentMethod,
  progressiveNumber: number
): Promise<DispatchResult> {
  if (!config.enabled) {
    return {
      ok: false,
      message: 'Mancato collegamento cassa: terminale POS non collegato.',
    };
  }

  const amountCents = Math.round(roundCurrency(amountGross) * 100);
  const role: SerialDeviceRole =
    paymentMethod === 'Carta di Credito' ? 'posCreditCard' : 'posBancomat';
  const terminalLabel = config.terminalId || paymentMethod;

  if (config.protocol === 'web-serial') {
    try {
      const payload = JSON.stringify({
        command: 'ECR_PAYMENT',
        terminalId: config.terminalId || 'POS-1',
        paymentMethod,
        amountCents,
        amountEur: roundCurrency(amountGross).toFixed(2),
        currency: 'EUR',
        receiptRef: progressiveNumber,
      });
      // STX + payload + ETX
      const payloadBytes = new TextEncoder().encode(payload);
      const packet = new Uint8Array(payloadBytes.length + 2);
      packet[0] = 0x02;
      packet.set(payloadBytes, 1);
      packet[packet.length - 1] = 0x03;

      await writeSerialBytes(role, config.serialBaudRate || 9600, packet);
      return await readSerialPosResponse(role, terminalLabel, 45000);
    } catch (err) {
      return {
        ok: false,
        message:
          err instanceof Error ? err.message : 'Errore invio seriale al terminale POS.',
      };
    }
  }

  // HTTP / LAN JSON Bridge
  let url: URL;
  try {
    url = validateHttpUrl(config.endpointUrl);
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'URL POS non valido.',
    };
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 45000);

  try {
    const response = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        action: 'SALE',
        terminalId: config.terminalId || 'POS-1',
        paymentMethod,
        amountCents,
        amountEur: roundCurrency(amountGross),
        currency: 'EUR',
        receiptReference: String(progressiveNumber),
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      return {
        ok: false,
        message: `Terminale POS HTTP ${response.status}${errText ? `: ${errText.slice(0, 120)}` : ''}`,
      };
    }

    const rawText = await response.text().catch(() => '');
    const trimmed = rawText.trim();
    if (!trimmed) {
      return {
        ok: false,
        message: 'Risposta vuota dal terminale POS: esito pagamento non confermato.',
      };
    }

    try {
      const data = JSON.parse(trimmed) as Record<string, unknown>;
      return evaluatePosJsonResponse(data, terminalLabel);
    } catch {
      const upper = trimmed.toUpperCase();
      if (upper === 'OK' || upper === 'APPROVED' || upper === 'APPROVATO' || upper === '00') {
        return {
          ok: true,
          message: `Pagamento approvato da ${terminalLabel}.`,
        };
      }
      return {
        ok: false,
        message: `Risposta POS non valida o non confermata (${trimmed.slice(0, 80)}).`,
      };
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        message: 'Timeout attesa risposta dal terminale POS (45s).',
      };
    }
    return {
      ok: false,
      message:
        err instanceof Error
          ? `Impossibile contattare il terminale POS (${err.message}).`
          : 'Impossibile contattare il terminale POS.',
    };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export async function sendReceiptToRt(
  config: RtConfig,
  receipt: Receipt,
  storeSettings: StoreSettings
): Promise<DispatchResult> {
  if (!config.enabled) {
    return {
      ok: false,
      message: 'Mancato collegamento cassa: registratore di cassa (RT) non collegato.',
    };
  }

  if (config.protocol === 'system-print') {
    window.setTimeout(() => {
      window.print();
    }, 150);
    return { ok: true, message: 'Finestra di stampa inviata al driver di sistema.' };
  }

  if (config.protocol === 'web-serial') {
    try {
      const bytes = buildEscPosReceiptBytes(
        receipt,
        storeSettings,
        config.autoOpenCashDrawer
      );
      await writeSerialBytes('rt', config.serialBaudRate || 9600, bytes);
      return { ok: true, message: 'Scontrino inviato al Registratore di Cassa via USB/Seriale.' };
    } catch (err) {
      return {
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : 'Errore comunicazione seriale con Registratore di Cassa.',
      };
    }
  }

  let url: URL;
  try {
    url = validateHttpUrl(config.endpointUrl);
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'URL Registratore di Cassa non valido.',
    };
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 12000);

  try {
    const isEpson = config.protocol === 'epson-epos-xml';
    const response = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': isEpson ? 'text/xml; charset=utf-8' : 'application/json',
      },
      body: isEpson
        ? buildEpsonEposXml(receipt, storeSettings, config.autoOpenCashDrawer)
        : JSON.stringify(buildRtJsonPayload(receipt, storeSettings, config.autoOpenCashDrawer)),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      return {
        ok: false,
        message: `Registratore RT HTTP ${response.status}${errText ? `: ${errText.slice(0, 120)}` : ''}`,
      };
    }

    return {
      ok: true,
      message: 'Scontrino inviato al Registratore di Cassa.',
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        message: 'Timeout invio al Registratore di Cassa (12s).',
      };
    }
    return {
      ok: false,
      message:
        err instanceof Error
          ? `Impossibile raggiungere il Registratore di Cassa (${err.message}).`
          : 'Impossibile raggiungere il Registratore di Cassa.',
    };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export async function testHardwareEndpoint(
  endpointUrl: string,
  label: string
): Promise<DispatchResult> {
  let url: URL;
  try {
    url = validateHttpUrl(endpointUrl);
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'URL non valido.',
    };
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(url.toString(), {
      method: 'OPTIONS',
      signal: controller.signal,
    }).catch(() =>
      fetch(url.toString(), {
        method: 'GET',
        signal: controller.signal,
      })
    );
    return {
      ok: true,
      message: `${label}: raggiungibile (HTTP ${res.status}).`,
    };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? `${label}: nessuna risposta (${err.message}). Verifica che il bridge locale o il dispositivo sia acceso e consenta CORS/HTTPS.`
          : `${label}: dispositivo non raggiungibile.`,
    };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

function buildEpsonComandaXml(
  items: CartItem[],
  progressiveNumber: number,
  storeSettings: StoreSettings,
  printerName: string,
  autoCut: boolean
): string {
  const nowStr = new Date().toLocaleString('it-IT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const lines: string[] = [];

  lines.push(`<text align="center"/>`);
  lines.push(`<text>${escapeXml(storeSettings.storeName)}&#10;</text>`);
  lines.push(
    `<text em="true" dh="true" dw="true">COMANDA LABORATORIO&#10;</text>`
  );
  lines.push(
    `<text em="false" dh="false" dw="false">Ordine #${String(progressiveNumber).padStart(
      3,
      '0'
    )} - ${escapeXml(nowStr)}&#10;</text>`
  );
  if (printerName) {
    lines.push(`<text>${escapeXml(printerName)}&#10;</text>`);
  }
  lines.push(`<text>--------------------------------&#10;</text>`);
  lines.push(`<text align="left"/>`);

  for (const item of items) {
    const qtyLabel = formatWeightOrQty(item.unit, item.quantityOrGrams);
    lines.push(
      `<text em="true" dh="true">${escapeXml(qtyLabel)}  ${escapeXml(
        item.name
      )}&#10;</text>`
    );
    lines.push(
      `<text em="false" dh="false">  [${escapeXml(item.category)}]&#10;</text>`
    );
    if (item.notes.length > 0) {
      lines.push(
        `<text em="true">  NOTA: ${escapeXml(item.notes.join(' / '))}&#10;</text>`
      );
      lines.push(`<text em="false"/>`);
    }
  }

  lines.push(`<text>--------------------------------&#10;</text>`);
  lines.push(`<text>Totale righe: ${items.length}&#10;</text>`);
  lines.push(`<feed line="3"/>`);
  if (autoCut) {
    lines.push(`<cut type="feed"/>`);
  }

  return `<?xml version="1.0" encoding="utf-8"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/">
  <s:Body>
    <epos-print xmlns="http://www.epson-pos.com/schemas/2011/03/epos-print">
      ${lines.join('\n      ')}
    </epos-print>
  </s:Body>
</s:Envelope>`;
}

const CP858_CHAR_MAP: Record<string, number> = {
  à: 0x85,
  á: 0xa0,
  â: 0x83,
  ä: 0x84,
  è: 0x8a,
  é: 0x82,
  ê: 0x88,
  ë: 0x89,
  ì: 0x8d,
  í: 0xa1,
  î: 0x8c,
  ï: 0x8b,
  ò: 0x95,
  ó: 0xa2,
  ô: 0x93,
  ö: 0x94,
  ù: 0x97,
  ú: 0xa3,
  û: 0x96,
  ü: 0x81,
  À: 0xb7,
  È: 0xd4,
  É: 0x90,
  Ì: 0xde,
  Ò: 0xe3,
  Ù: 0xeb,
  '°': 0xf8,
  '€': 0xd5,
  '£': 0x9c,
  '§': 0xf5,
  '–': 0x2d,
  '—': 0x2d,
  '·': 0xfa,
  '×': 0x78,
};

function encodeCp858(text: string): number[] {
  const bytes: number[] = [];
  for (const ch of text) {
    const code = ch.charCodeAt(0);
    if (code >= 0x0a && code <= 0x7f) {
      bytes.push(code);
      continue;
    }
    if (CP858_CHAR_MAP[ch] !== undefined) {
      bytes.push(CP858_CHAR_MAP[ch]);
      continue;
    }
    const asciiFallback = ch.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    if (asciiFallback) {
      for (const fallbackCh of asciiFallback) {
        const fbCode = fallbackCh.charCodeAt(0);
        bytes.push(fbCode >= 0x20 && fbCode <= 0x7f ? fbCode : 0x3f);
      }
    } else {
      bytes.push(0x3f);
    }
  }
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function buildEscPosComandaBytes(
  items: CartItem[],
  progressiveNumber: number,
  storeSettings: StoreSettings,
  printerName: string,
  autoCut: boolean,
  isCustomP3l: boolean = false
): Uint8Array {
  const chunks: number[] = [];
  const pushBytes = (...bytes: number[]) => chunks.push(...bytes);
  const pushText = (text: string) => {
    const encoded = encodeCp858(text);
    for (let i = 0; i < encoded.length; i += 1) {
      chunks.push(encoded[i]);
    }
  };
  const nowStr = new Date().toLocaleString('it-IT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const separator = isCustomP3l
    ? '------------------------------------------\n'
    : '--------------------------------\n';

  // ESC @ (init) + ESC t 19 (PC858 Euro codepage supported by Custom P3L & ESC/POS)
  pushBytes(0x1b, 0x40);
  pushBytes(0x1b, 0x74, 0x13);

  // Center header
  pushBytes(0x1b, 0x61, 0x01);
  pushText(`${storeSettings.storeName}\n`);
  // Bold + Double height (GS ! 0x01)
  pushBytes(0x1b, 0x45, 0x01, 0x1d, 0x21, 0x01);
  pushText('COMANDA LABORATORIO\n');
  pushBytes(0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00);
  pushText(`Ordine #${String(progressiveNumber).padStart(3, '0')} - ${nowStr}\n`);
  if (printerName) {
    pushText(`${printerName}\n`);
  }
  pushText(separator);

  // Left align items
  pushBytes(0x1b, 0x61, 0x00);
  for (const item of items) {
    const qtyLabel = formatWeightOrQty(item.unit, item.quantityOrGrams);
    // Double height + bold for kitchen/lab readability
    pushBytes(0x1b, 0x45, 0x01, 0x1d, 0x21, 0x01);
    pushText(`${qtyLabel}  ${item.name}\n`);
    pushBytes(0x1d, 0x21, 0x00, 0x1b, 0x45, 0x00);
    pushText(`  [${item.category}]\n`);
    if (item.notes.length > 0) {
      pushBytes(0x1b, 0x45, 0x01);
      pushText(`  NOTA: ${item.notes.join(' / ')}\n`);
      pushBytes(0x1b, 0x45, 0x00);
    }
  }

  pushText(separator);
  pushBytes(0x1b, 0x45, 0x01);
  pushText(`Totale righe: ${items.length}\n\n\n\n`);
  pushBytes(0x1b, 0x45, 0x00);

  if (autoCut) {
    // GS V 66 0 (partial cut standard on Custom P3L)
    pushBytes(0x1d, 0x56, 0x42, 0x00);
  }

  return new Uint8Array(chunks);
}

function buildCustomP3lJsonBody(
  config: ComandaPrinterConfig,
  payload: {
    items: CartItem[];
    progressiveNumber: number;
    storeSettings: StoreSettings;
  },
  escPosBase64: string,
  ipAddress: string,
  port: number
): string {
  return JSON.stringify({
    type: 'COMANDA_LABORATORIO',
    protocol: 'custom-p3l-lan',
    ipAddress,
    port,
    printerName: config.printerName || 'Custom P3L Laboratorio',
    progressiveNumber: payload.progressiveNumber,
    timestamp: new Date().toISOString(),
    storeName: payload.storeSettings.storeName,
    autoCut: config.autoCut,
    escPosBase64,
    items: payload.items.map((item) => ({
      name: item.name,
      category: item.category,
      unit: item.unit,
      quantityOrGrams: item.quantityOrGrams,
      quantityLabel: formatWeightOrQty(item.unit, item.quantityOrGrams),
      notes: item.notes,
    })),
  });
}

async function postToLocalP3lBridge(
  bridgeUrl: string,
  body: string,
  timeoutMs: number = 4500
): Promise<DispatchResult> {
  const url = validateHttpUrl(bridgeUrl);
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body,
      signal: controller.signal,
    });
    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      return {
        ok: false,
        message: `Bridge locale P3L HTTP ${response.status}${
          errText ? `: ${errText.slice(0, 120)}` : ''
        }`,
      };
    }
    return { ok: true, message: 'Comanda inviata tramite Bridge Locale.' };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error ? err.message : 'Bridge locale non raggiungibile.',
    };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export function isLocalNetworkRuntime(): boolean {
  if (typeof window === 'undefined') return true;
  const host = window.location.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host.endsWith('.local')
  ) {
    return true;
  }
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!ipv4) return false;
  const [a, b] = ipv4.slice(1).map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

export async function probeLocalP3lBridge(bridgeUrl?: string): Promise<boolean> {
  const target = (bridgeUrl || '').trim() || 'http://127.0.0.1:8081/comanda';
  try {
    const url = validateHttpUrl(target);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 850);
    try {
      const response = await fetch(url.toString(), {
        method: 'GET',
        signal: controller.signal,
      });
      return response.ok;
    } finally {
      window.clearTimeout(timeoutId);
    }
  } catch {
    return false;
  }
}

export async function testCustomP3lLanConnection(
  ipAddress: string,
  port: number = 9100,
  bridgeUrl?: string
): Promise<DispatchResult> {
  const cleanIp = ipAddress.trim() || '192.168.16.95';
  const cleanPort = Number.isInteger(port) && port > 0 ? port : 9100;
  const targetBridge =
    bridgeUrl && bridgeUrl.trim() ? bridgeUrl.trim() : 'http://127.0.0.1:8081/comanda';

  try {
    const url = validateHttpUrl(targetBridge);
    const testRes = await postToLocalP3lBridge(
      url.toString(),
      JSON.stringify({
        action: 'TEST_CONNECTION',
        ipAddress: cleanIp,
        port: cleanPort,
      }),
      1800
    );
    if (testRes.ok) {
      return {
        ok: true,
        message: `Custom P3L (${cleanIp}:${cleanPort}) raggiungibile tramite bridge locale.`,
      };
    }
  } catch {
    // fall through
  }

  if (!isLocalNetworkRuntime()) {
    return {
      ok: false,
      needsLocalBridge: true,
      message: `Sei sull'anteprima Cloud HTTPS: dal server remoto non è raggiungibile l'IP locale ${cleanIp}:${cleanPort}. Su Android usa "Custom P3L — App Android RawBT" oppure Stampa Sistema; su PC avvia Bridge PC (.mjs).`,
    };
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 5500);
  try {
    const response = await fetch('/api/stampanti/test-lan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ipAddress: cleanIp, port: cleanPort }),
      signal: controller.signal,
    });
    const contentType = response.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) {
      return {
        ok: false,
        needsLocalBridge: true,
        message: `Sei collegato dal cloud HTTPS: il server remoto non può raggiungere l'IP locale ${cleanIp}:${cleanPort}. Su Android imposta "Custom P3L — App Android RawBT", oppure su PC avvia il Bridge Locale (.mjs).`,
      };
    }
    const data = (await response.json().catch(() => ({}))) as {
      ok?: boolean;
      latencyMs?: number;
      error?: string;
    };
    if (response.ok && data.ok) {
      return {
        ok: true,
        message: `Stampante Custom P3L (${cleanIp}:${cleanPort}) collegata (${data.latencyMs ?? 0} ms).`,
      };
    }
    return {
      ok: false,
      needsLocalBridge:
        response.status === 502 || response.status === 504 || response.status === 404,
      message:
        data.error ||
        `Stampante Custom P3L (${cleanIp}:${cleanPort}) non raggiungibile dal server. Su Android usa "Custom P3L — App Android RawBT" o avvia il Bridge Locale P3L su PC.`,
    };
  } catch (err) {
    return {
      ok: false,
      needsLocalBridge: true,
      message:
        err instanceof Error
          ? `Verifica LAN non riuscita (${err.message}).`
          : `Verifica LAN su ${cleanIp}:${cleanPort} non riuscita.`,
    };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

export function buildLocalP3lBridgeScript(
  defaultIp: string = '192.168.16.95',
  defaultPort: number = 9100
): string {
  const safeIp = defaultIp.trim() || '192.168.16.95';
  const safePort = Number.isInteger(defaultPort) && defaultPort > 0 ? defaultPort : 9100;
  return `// Bridge Locale TCP -> Custom P3L (${safeIp}:${safePort})
// Avvio su PC in negozio: node custom-p3l-bridge.mjs
import http from 'node:http';
import net from 'node:net';

const LISTEN_PORT = 8081;
const DEFAULT_IP = ${JSON.stringify(safeIp)};
const DEFAULT_PORT = ${safePort};

function sendTcp(host, port, buffer) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host, port });
    let settled = false;
    socket.setTimeout(5000);
    socket.once('connect', () => {
      if (!buffer || buffer.length === 0) {
        if (!settled) {
          settled = true;
          socket.end();
          resolve(0);
        }
        return;
      }
      socket.write(buffer, (err) => {
        if (settled) return;
        if (err) {
          settled = true;
          socket.destroy();
          reject(err);
          return;
        }
        socket.end(() => {
          if (!settled) {
            settled = true;
            resolve(buffer.length);
          }
        });
      });
    });
    socket.once('timeout', () => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new Error('Timeout connessione a ' + host + ':' + port));
    });
    socket.once('error', (err) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(err);
    });
  });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS, GET');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  res.setHeader('Access-Control-Allow-Private-Network', 'true');

  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, target: DEFAULT_IP + ':' + DEFAULT_PORT }));
    return;
  }

  if (req.method !== 'POST') {
    res.writeHead(405);
    res.end();
    return;
  }

  let body = '';
  for await (const chunk of req) body += chunk;

  try {
    const data = JSON.parse(body || '{}');
    const host = String(data.ipAddress || DEFAULT_IP).trim();
    const port = Number(data.port || DEFAULT_PORT);

    if (data.action === 'TEST_CONNECTION') {
      await sendTcp(host, port, Buffer.alloc(0));
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, host, port }));
      return;
    }

    const escPosBase64 = String(data.escPosBase64 || '').trim();
    if (!escPosBase64) {
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, error: 'escPosBase64 mancante' }));
      return;
    }

    const bytesSent = await sendTcp(host, port, Buffer.from(escPosBase64, 'base64'));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, host, port, bytesSent }));
  } catch (err) {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, error: err?.message || 'Errore stampa P3L' }));
  }
});

server.listen(LISTEN_PORT, '0.0.0.0', () => {
  console.log('Bridge Custom P3L attivo su http://127.0.0.1:' + LISTEN_PORT + '/comanda -> ' + DEFAULT_IP + ':' + DEFAULT_PORT);
});
`;
}

export function buildComandaEscPosPayload(
  config: ComandaPrinterConfig,
  payload: {
    items: CartItem[];
    progressiveNumber: number;
    storeSettings: StoreSettings;
  }
): { bytes: Uint8Array; base64: string } {
  const bytes = buildEscPosComandaBytes(
    payload.items,
    payload.progressiveNumber,
    payload.storeSettings,
    config.printerName || 'Custom P3L Laboratorio',
    config.autoCut,
    true
  );
  return {
    bytes,
    base64: bytesToBase64(bytes),
  };
}

export function isAndroidDevice(): boolean {
  return typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
}

export function verifyRawBtSwitch(timeoutMs: number = 700): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.resolve(false);
  }
  return new Promise((resolve) => {
    let switched = false;
    const finish = (result: boolean) => {
      window.removeEventListener('blur', onSwitch);
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearTimeout(timerId);
      resolve(result);
    };
    const onSwitch = () => {
      if (switched) return;
      switched = true;
      finish(true);
    };
    const onVisibility = () => {
      if (document.hidden) onSwitch();
    };
    window.addEventListener('blur', onSwitch, { once: true });
    document.addEventListener('visibilitychange', onVisibility);
    const timerId = window.setTimeout(() => {
      if (!switched) finish(false);
    }, timeoutMs);
  });
}

export function triggerRawBtComandaPrint(
  escPosBase64: string,
  targetLabel: string = 'Custom P3L',
  reasonPrefix?: string
): DispatchResult {
  if (typeof document === 'undefined') {
    return {
      ok: false,
      message: 'RawBT disponibile solo dal browser Android.',
    };
  }
  try {
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    const isAndroid = /Android/i.test(ua);
    const isFirefox = /Firefox/i.test(ua);
    const href =
      isAndroid && !isFirefox
        ? `intent:base64,${escPosBase64}#Intent;scheme=rawbt;package=ru.a402d.rawbtprinter;end;`
        : `rawbt:base64,${escPosBase64}`;

    const link = document.createElement('a');
    link.href = href;
    link.rel = 'noopener';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    window.setTimeout(() => {
      link.remove();
    }, 1500);
    return {
      ok: true,
      rawBtIntentLaunched: true,
      message: reasonPrefix
        ? `${reasonPrefix} Invio via RawBT verso ${targetLabel}...`
        : `Avvio RawBT per stampa su ${targetLabel}...`,
    };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof Error
          ? `Impossibile avviare RawBT (${err.message}).`
          : 'Impossibile avviare RawBT su questo dispositivo.',
    };
  }
}

async function sendViaRawBtWebSocket(
  escPosBytes: Uint8Array,
  timeoutMs: number = 900
): Promise<boolean> {
  if (typeof WebSocket === 'undefined') return false;
  return new Promise((resolve) => {
    let settled = false;
    let ws: WebSocket | null = null;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timerId);
      resolve(ok);
    };
    const timerId = window.setTimeout(() => {
      try {
        ws?.close();
      } catch {
        // ignore
      }
      finish(false);
    }, timeoutMs);

    try {
      ws = new WebSocket('ws://127.0.0.1:40213/');
      ws.binaryType = 'arraybuffer';
      ws.onopen = () => {
        try {
          ws?.send(new Uint8Array(escPosBytes));
          window.setTimeout(() => {
            try {
              ws?.close(1000, 'done');
            } catch {
              // ignore
            }
            finish(true);
          }, 120);
        } catch {
          finish(false);
        }
      };
      ws.onerror = () => finish(false);
      ws.onclose = (ev) => {
        if (!ev.wasClean) finish(false);
      };
    } catch {
      finish(false);
    }
  });
}

export async function sendComandaToPrinter(
  config: ComandaPrinterConfig,
  payload: {
    items: CartItem[];
    progressiveNumber: number;
    storeSettings: StoreSettings;
  }
): Promise<DispatchResult> {
  if (!config.enabled) {
    return {
      ok: false,
      message: 'Stampante comande non attiva nelle impostazioni.',
    };
  }

  if (config.protocol === 'system-print') {
    window.setTimeout(() => {
      window.print();
    }, 100);
    return {
      ok: true,
      message: `Comanda inviata al driver di stampa (${config.printerName || 'Sistema'}).`,
    };
  }

  if (config.protocol === 'custom-p3l-rawbt') {
    const ipAddress = (config.ipAddress || '192.168.16.95').trim();
    const port =
      typeof config.port === 'number' && Number.isInteger(config.port) && config.port > 0
        ? config.port
        : 9100;
    const { base64 } = buildComandaEscPosPayload(config, payload);
    return triggerRawBtComandaPrint(base64, `${ipAddress}:${port}`);
  }

  if (config.protocol === 'custom-p3l-lan') {
    const ipAddress = (config.ipAddress || '192.168.16.95').trim();
    const port =
      typeof config.port === 'number' && Number.isInteger(config.port) && config.port > 0
        ? config.port
        : 9100;
    const allowRawBtFallback = config.fallbackToRawBt !== false;

    const { bytes: escPosBytes, base64: escPosBase64 } = buildComandaEscPosPayload(
      config,
      payload
    );
    const bridgeBody = buildCustomP3lJsonBody(
      config,
      payload,
      escPosBase64,
      ipAddress,
      port
    );

    const configuredBridge = config.endpointUrl?.trim();
    if (configuredBridge) {
      const bridgeRes = await postToLocalP3lBridge(configuredBridge, bridgeBody, 6000);
      if (bridgeRes.ok) {
        return {
          ok: true,
          message: `Comanda stampata su Custom P3L (${ipAddress}:${port}) via Bridge Locale.`,
        };
      }
    }

    if (isLocalNetworkRuntime()) {
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 7000);
      let backendError = '';

      try {
        const response = await fetch('/api/stampanti/comanda-lan', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            ipAddress,
            port,
            printerName: config.printerName || 'Custom P3L',
            escPosBase64,
          }),
          signal: controller.signal,
        });

        const contentType = response.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          backendError = `Server locale non disponibile su questo host per ${ipAddress}:${port}.`;
        } else {
          const data = (await response.json().catch(() => ({}))) as {
            ok?: boolean;
            error?: string;
          };
          if (response.ok && data.ok) {
            return {
              ok: true,
              message: `Comanda stampata direttamente su Custom P3L (${ipAddress}:${port}).`,
            };
          }
          backendError =
            data.error ||
            `Stampante ${ipAddress}:${port} non raggiungibile dal server (HTTP ${response.status}).`;
        }
      } catch (err) {
        backendError =
          err instanceof Error
            ? err.message
            : 'Errore chiamata stampa LAN.';
      } finally {
        window.clearTimeout(timeoutId);
      }

      if (!configuredBridge) {
        const [fallbackBridge, rawBtWsOk] = await Promise.all([
          postToLocalP3lBridge('http://127.0.0.1:8081/comanda', bridgeBody, 700),
          allowRawBtFallback ? sendViaRawBtWebSocket(escPosBytes, 450) : Promise.resolve(false),
        ]);
        if (fallbackBridge.ok) {
          return {
            ok: true,
            message: `Comanda stampata su Custom P3L (${ipAddress}:${port}) via Bridge Locale.`,
          };
        }
        if (rawBtWsOk) {
          return {
            ok: true,
            message: `Comanda stampata su Custom P3L (${ipAddress}:${port}) via RawBT.`,
          };
        }
      }

      if (allowRawBtFallback && isAndroidDevice()) {
        return triggerRawBtComandaPrint(
          escPosBase64,
          `${ipAddress}:${port}`,
          `LAN diretta (${ipAddress}:${port}) non raggiungibile:`
        );
      }

      return {
        ok: false,
        needsLocalBridge: true,
        message: `${backendError} Verifica che la stampante ${ipAddress}:${port} sia accesa in LAN, oppure attiva il fallback RawBT nelle Impostazioni.`,
      };
    }

    if (!configuredBridge) {
      const [fallbackBridge, rawBtWsOk] = await Promise.all([
        postToLocalP3lBridge('http://127.0.0.1:8081/comanda', bridgeBody, 450),
        allowRawBtFallback ? sendViaRawBtWebSocket(escPosBytes, 450) : Promise.resolve(false),
      ]);
      if (fallbackBridge.ok) {
        return {
          ok: true,
          message: `Comanda stampata su Custom P3L (${ipAddress}:${port}) via Bridge Locale.`,
        };
      }
      if (rawBtWsOk) {
        return {
          ok: true,
          message: `Comanda stampata direttamente su Custom P3L (${ipAddress}:${port}) via RawBT.`,
        };
      }
    }

    if (allowRawBtFallback && isAndroidDevice()) {
      return triggerRawBtComandaPrint(
        escPosBase64,
        `${ipAddress}:${port}`,
        `LAN diretta non raggiungibile dal browser cloud:`
      );
    }

    return {
      ok: false,
      needsLocalBridge: true,
      message: allowRawBtFallback
        ? `Il browser da sito HTTPS (bakerpos.ai.studio) non può aprire direttamente la porta TCP ${ipAddress}:${port} senza un servizio locale. Su Android usa "Invia via RawBT" o "Stampa Sistema", oppure avvia il server/Bridge PC in negozio.`
        : `Modalità Solo LAN attiva (${ipAddress}:${port}), ma dal browser cloud HTTPS non è possibile aprire direttamente la porta TCP locale. Avvia l'app dal server locale in negozio o il Bridge PC (.mjs), oppure attiva RawBT nelle Impostazioni.`,
    };
  }

  if (config.protocol === 'web-serial') {
    try {
      const bytes = buildEscPosComandaBytes(
        payload.items,
        payload.progressiveNumber,
        payload.storeSettings,
        config.printerName,
        config.autoCut,
        false
      );
      await writeSerialBytes('comandaPrinter', config.serialBaudRate || 9600, bytes);
      return {
        ok: true,
        message: `Comanda inviata via USB/Seriale a ${
          config.printerName || 'Stampante Comande'
        }.`,
      };
    } catch (err) {
      return {
        ok: false,
        message:
          err instanceof Error
            ? err.message
            : 'Errore comunicazione seriale con stampante comande.',
      };
    }
  }

  let url: URL;
  try {
    url = validateHttpUrl(config.endpointUrl);
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'URL stampante comande non valido.',
    };
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 10000);

  try {
    const isEpson = config.protocol === 'epson-epos-xml';
    const response = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': isEpson ? 'text/xml; charset=utf-8' : 'application/json',
      },
      body: isEpson
        ? buildEpsonComandaXml(
            payload.items,
            payload.progressiveNumber,
            payload.storeSettings,
            config.printerName,
            config.autoCut
          )
        : JSON.stringify({
            type: 'COMANDA_LABORATORIO',
            printerName: config.printerName || 'Stampante Comande',
            progressiveNumber: payload.progressiveNumber,
            timestamp: new Date().toISOString(),
            storeName: payload.storeSettings.storeName,
            autoCut: config.autoCut,
            items: payload.items.map((item) => ({
              name: item.name,
              category: item.category,
              unit: item.unit,
              quantityOrGrams: item.quantityOrGrams,
              quantityLabel: formatWeightOrQty(item.unit, item.quantityOrGrams),
              notes: item.notes,
            })),
          }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errText = await response.text().catch(() => '');
      return {
        ok: false,
        message: `Stampante Comande HTTP ${response.status}${
          errText ? `: ${errText.slice(0, 120)}` : ''
        }`,
      };
    }

    return {
      ok: true,
      message: `Comanda inviata a ${config.printerName || 'Stampante Comande'}.`,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return {
        ok: false,
        message: 'Timeout invio alla stampante comande (10s).',
      };
    }
    return {
      ok: false,
      message:
        err instanceof Error
          ? `Impossibile raggiungere la stampante comande (${err.message}).`
          : 'Impossibile raggiungere la stampante comande.',
    };
  } finally {
    window.clearTimeout(timeoutId);
  }
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

export async function renderComandaThermalPng(payload: {
  items: CartItem[];
  progressiveNumber: number;
  storeSettings: StoreSettings;
}): Promise<{ blob: Blob; dataUrl: string; fileName: string }> {
  const width = 576;
  const padX = 28;
  const contentWidth = width - padX * 2;
  const nowStr = new Date().toLocaleString('it-IT', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
  const orderLabel = String(payload.progressiveNumber).padStart(3, '0');
  const fileName = `comanda-${orderLabel}.png`;

  const measureCanvas = document.createElement('canvas');
  measureCanvas.width = width;
  measureCanvas.height = 100;
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) {
    throw new Error('Canvas 2D non disponibile.');
  }

  interface DrawOp {
    kind: 'text' | 'dash' | 'note';
    text?: string;
    rightText?: string;
    font?: string;
    align?: 'left' | 'center';
    y: number;
    lineHeight: number;
  }

  const ops: DrawOp[] = [];
  let y = 38;

  const storeFont = '600 20px sans-serif';
  mCtx.font = storeFont;
  for (const line of wrapCanvasText(mCtx, payload.storeSettings.storeName.toUpperCase(), contentWidth)) {
    ops.push({ kind: 'text', text: line, font: storeFont, align: 'center', y, lineHeight: 26 });
    y += 26;
  }

  y += 6;
  const titleFont = '800 32px sans-serif';
  ops.push({
    kind: 'text',
    text: 'COMANDA LABORATORIO',
    font: titleFont,
    align: 'center',
    y,
    lineHeight: 38,
  });
  y += 38;

  const metaFont = '500 20px monospace';
  ops.push({
    kind: 'text',
    text: `Ordine #${orderLabel} · ${nowStr}`,
    font: metaFont,
    align: 'center',
    y,
    lineHeight: 28,
  });
  y += 34;

  ops.push({ kind: 'dash', y, lineHeight: 22 });
  y += 26;

  const itemFont = '700 25px sans-serif';
  const catFont = '500 18px sans-serif';
  const noteFont = '700 21px sans-serif';

  for (const item of payload.items) {
    const qtyLabel = formatWeightOrQty(item.unit, item.quantityOrGrams);
    mCtx.font = itemFont;
    const qtyWidth = mCtx.measureText(qtyLabel).width + 20;
    const nameLines = wrapCanvasText(mCtx, item.name, contentWidth - qtyWidth);

    nameLines.forEach((line, idx) => {
      ops.push({
        kind: 'text',
        text: line,
        rightText: idx === 0 ? qtyLabel : undefined,
        font: itemFont,
        align: 'left',
        y,
        lineHeight: 32,
      });
      y += 32;
    });

    ops.push({
      kind: 'text',
      text: item.category,
      font: catFont,
      align: 'left',
      y,
      lineHeight: 24,
    });
    y += 26;

    if (item.notes.length > 0) {
      mCtx.font = noteFont;
      const noteText = `NOTA: ${item.notes.join(' · ')}`;
      for (const nLine of wrapCanvasText(mCtx, noteText, contentWidth - 16)) {
        ops.push({
          kind: 'note',
          text: nLine,
          font: noteFont,
          align: 'left',
          y,
          lineHeight: 28,
        });
        y += 28;
      }
      y += 6;
    }

    y += 10;
  }

  ops.push({ kind: 'dash', y, lineHeight: 22 });
  y += 26;

  ops.push({
    kind: 'text',
    text: 'Totale righe preparazione',
    rightText: String(payload.items.length),
    font: '700 22px monospace',
    align: 'left',
    y,
    lineHeight: 30,
  });
  y += 56;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = y;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Impossibile generare immagine comanda.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, y);
  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'top';

  for (const op of ops) {
    if (op.kind === 'dash') {
      ctx.save();
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.beginPath();
      ctx.moveTo(padX, op.y + 8);
      ctx.lineTo(width - padX, op.y + 8);
      ctx.stroke();
      ctx.restore();
      continue;
    }

    if (op.kind === 'note' && op.text && op.font) {
      ctx.save();
      ctx.fillStyle = '#f5f5f4';
      ctx.fillRect(padX, op.y - 2, contentWidth, op.lineHeight);
      ctx.fillStyle = '#000000';
      ctx.font = op.font;
      ctx.textAlign = 'left';
      ctx.fillText(op.text, padX + 8, op.y + 2);
      ctx.restore();
      continue;
    }

    if (op.font && op.text) {
      ctx.font = op.font;
      if (op.align === 'center') {
        ctx.textAlign = 'center';
        ctx.fillText(op.text, width / 2, op.y);
      } else {
        ctx.textAlign = 'left';
        ctx.fillText(op.text, padX, op.y);
        if (op.rightText) {
          ctx.textAlign = 'right';
          ctx.fillText(op.rightText, width - padX, op.y);
        }
      }
    }
  }

  const dataUrl = canvas.toDataURL('image/png');
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Esportazione PNG comanda non riuscita.'));
      },
      'image/png'
    );
  });

  return { blob, dataUrl, fileName };
}


