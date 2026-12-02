import { and, desc, eq } from 'drizzle-orm';
import type {
  ActiveCashSessionSummary,
  CashMovement,
  CashMovementType,
  CashSession,
  CashSessionStateResponse,
  PaymentMethod,
} from '../types/pos.ts';
import { db } from './index.ts';
import { movimentiCassa, sessioniCassa } from './schema.ts';

export class CashSessionError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'CashSessionError';
    this.statusCode = statusCode;
  }
}

function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function toFixedMoney(value: number): string {
  return roundCurrency(value).toFixed(2);
}

function parseMoney(value: string | number | null | undefined): number {
  if (value === null || value === undefined) return 0;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? roundCurrency(n) : 0;
}

function mapSessionRow(
  row: typeof sessioniCassa.$inferSelect
): CashSession {
  return {
    id: String(row.id),
    aperturaOra: row.aperturaOra.toISOString(),
    chiusuraOra: row.chiusuraOra ? row.chiusuraOra.toISOString() : null,
    stato: row.stato === 'chiusa' ? 'chiusa' : 'aperta',
    fondoIniziale: parseMoney(row.fondoIniziale),
    totaleContantiAtteso: parseMoney(row.totaleContantiAtteso),
    totaleContantiContati:
      row.totaleContantiContati !== null
        ? parseMoney(row.totaleContantiContati)
        : null,
    totaleCarta: parseMoney(row.totaleCarta),
    differenza: row.differenza !== null ? parseMoney(row.differenza) : null,
    noteChiusura: row.noteChiusura ?? null,
  };
}

function mapMovementRow(
  row: typeof movimentiCassa.$inferSelect
): CashMovement {
  const tipo: CashMovementType =
    row.tipo === 'entrata'
      ? 'entrata'
      : row.tipo === 'uscita'
      ? 'uscita'
      : 'vendita';

  const metodoPagamento: PaymentMethod =
    row.metodoPagamento === 'Carta di Credito'
      ? 'Carta di Credito'
      : row.metodoPagamento === 'Carta / POS'
      ? 'Carta / POS'
      : 'Contanti';

  return {
    id: String(row.id),
    sessioneId: row.sessioneId !== null ? String(row.sessioneId) : null,
    tipo,
    metodoPagamento,
    importo: parseMoney(row.importo),
    descrizione: row.descrizione,
    riferimentoScontrino: row.riferimentoScontrino ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

function computeSummaryFromRows(
  sessionRow: typeof sessioniCassa.$inferSelect,
  movementRows: (typeof movimentiCassa.$inferSelect)[]
): ActiveCashSessionSummary {
  const session = mapSessionRow(sessionRow);
  const movimenti = movementRows.map(mapMovementRow);

  let venditeContanti = 0;
  let entrateContanti = 0;
  let usciteContanti = 0;
  let totalePos = 0;
  let totaleCartaCredito = 0;

  for (const mov of movimenti) {
    if (mov.metodoPagamento === 'Contanti') {
      if (mov.tipo === 'vendita') {
        venditeContanti = roundCurrency(venditeContanti + mov.importo);
      } else if (mov.tipo === 'entrata') {
        entrateContanti = roundCurrency(entrateContanti + mov.importo);
      } else if (mov.tipo === 'uscita') {
        usciteContanti = roundCurrency(usciteContanti + mov.importo);
      }
    } else if (mov.metodoPagamento === 'Carta / POS') {
      if (mov.tipo === 'uscita') {
        totalePos = roundCurrency(totalePos - mov.importo);
      } else {
        totalePos = roundCurrency(totalePos + mov.importo);
      }
    } else if (mov.metodoPagamento === 'Carta di Credito') {
      if (mov.tipo === 'uscita') {
        totaleCartaCredito = roundCurrency(totaleCartaCredito - mov.importo);
      } else {
        totaleCartaCredito = roundCurrency(totaleCartaCredito + mov.importo);
      }
    }
  }

  const totaleContantiAtteso = roundCurrency(
    session.fondoIniziale + venditeContanti + entrateContanti - usciteContanti
  );
  const totaleCarta = roundCurrency(totalePos + totaleCartaCredito);

  return {
    session: {
      ...session,
      totaleContantiAtteso,
      totaleCarta,
    },
    venditeContanti,
    entrateContanti,
    usciteContanti,
    totaleContantiAtteso,
    totalePos,
    totaleCartaCredito,
    totaleCarta,
    movimenti,
  };
}

export async function getCashSessionState(
  userUid: string
): Promise<CashSessionStateResponse> {
  try {
    const [openRows, closedRows] = await Promise.all([
      db
        .select()
        .from(sessioniCassa)
        .where(
          and(
            eq(sessioniCassa.userUid, userUid),
            eq(sessioniCassa.stato, 'aperta')
          )
        )
        .orderBy(desc(sessioniCassa.aperturaOra))
        .limit(1),
      db
        .select()
        .from(sessioniCassa)
        .where(
          and(
            eq(sessioniCassa.userUid, userUid),
            eq(sessioniCassa.stato, 'chiusa')
          )
        )
        .orderBy(desc(sessioniCassa.chiusuraOra))
        .limit(60),
    ]);

    let activeSession: ActiveCashSessionSummary | null = null;
    if (openRows[0]) {
      const movements = await db
        .select()
        .from(movimentiCassa)
        .where(
          and(
            eq(movimentiCassa.sessioneId, openRows[0].id),
            eq(movimentiCassa.userUid, userUid)
          )
        )
        .orderBy(desc(movimentiCassa.createdAt), desc(movimentiCassa.id));

      activeSession = computeSummaryFromRows(openRows[0], movements);
    }

    return {
      activeSession,
      closedSessions: closedRows.map(mapSessionRow),
    };
  } catch (error) {
    if (error instanceof CashSessionError) throw error;
    console.error('Database query failed in getCashSessionState:', error);
    throw new Error('Impossibile recuperare lo stato della cassa.', {
      cause: error,
    });
  }
}

export async function openCashSession(
  userUid: string,
  fondoIniziale: number
): Promise<CashSessionStateResponse> {
  if (!Number.isFinite(fondoIniziale) || fondoIniziale < 0) {
    throw new CashSessionError(
      'Il fondo iniziale deve essere un importo valido maggiore o uguale a zero.',
      400
    );
  }

  try {
    await db.transaction(async (tx) => {
      const existingOpen = await tx
        .select({ id: sessioniCassa.id })
        .from(sessioniCassa)
        .where(
          and(
            eq(sessioniCassa.userUid, userUid),
            eq(sessioniCassa.stato, 'aperta')
          )
        )
        .limit(1);

      if (existingOpen.length > 0) {
        throw new CashSessionError(
          'Esiste già una sessione di cassa aperta. Chiudi prima la sessione attiva.',
          409
        );
      }

      const initialStr = toFixedMoney(fondoIniziale);
      await tx.insert(sessioniCassa).values({
        userUid,
        stato: 'aperta',
        fondoIniziale: initialStr,
        totaleContantiAtteso: initialStr,
        totaleCarta: '0.00',
      });
    });

    return await getCashSessionState(userUid);
  } catch (error) {
    if (error instanceof CashSessionError) throw error;
    console.error('Database error in openCashSession:', error);
    throw new Error('Impossibile aprire la sessione di cassa.', {
      cause: error,
    });
  }
}

export interface RecordMovementInput {
  sessioneId?: string;
  tipo: CashMovementType;
  metodoPagamento: PaymentMethod;
  importo: number;
  descrizione: string;
  riferimentoScontrino?: string | null;
}

export async function recordCashMovement(
  userUid: string,
  input: RecordMovementInput
): Promise<CashSessionStateResponse> {
  if (!Number.isFinite(input.importo) || input.importo <= 0) {
    throw new CashSessionError(
      "L'importo del movimento deve essere maggiore di zero.",
      400
    );
  }

  const cleanDesc = input.descrizione.trim();
  if (!cleanDesc) {
    throw new CashSessionError(
      'Inserisci una descrizione valida per il movimento.',
      400
    );
  }

  try {
    await db.transaction(async (tx) => {
      const openRows = await tx
        .select()
        .from(sessioniCassa)
        .where(
          and(
            eq(sessioniCassa.userUid, userUid),
            eq(sessioniCassa.stato, 'aperta')
          )
        )
        .orderBy(desc(sessioniCassa.aperturaOra))
        .limit(1);

      const targetSession = openRows[0];
      if (!targetSession) {
        throw new CashSessionError(
          'Nessuna sessione di cassa aperta. Apri la cassa inserendo il fondo iniziale.',
          409
        );
      }

      if (
        input.sessioneId !== undefined &&
        String(input.sessioneId) !== String(targetSession.id)
      ) {
        throw new CashSessionError(
          'La sessione indicata non corrisponde alla sessione aperta corrente.',
          409
        );
      }

      // Prevent duplicate recording for the same sale receipt reference
      if (input.tipo === 'vendita' && input.riferimentoScontrino) {
        const existingSale = await tx
          .select({ id: movimentiCassa.id })
          .from(movimentiCassa)
          .where(
            and(
              eq(movimentiCassa.sessioneId, targetSession.id),
              eq(movimentiCassa.userUid, userUid),
              eq(movimentiCassa.tipo, 'vendita'),
              eq(
                movimentiCassa.riferimentoScontrino,
                input.riferimentoScontrino
              )
            )
          )
          .limit(1);

        if (existingSale.length > 0) {
          return;
        }
      }

      await tx.insert(movimentiCassa).values({
        sessioneId: targetSession.id,
        userUid,
        tipo: input.tipo,
        metodoPagamento: input.metodoPagamento,
        importo: toFixedMoney(input.importo),
        descrizione: cleanDesc.slice(0, 240),
        riferimentoScontrino: input.riferimentoScontrino || null,
      });

      const allMovements = await tx
        .select()
        .from(movimentiCassa)
        .where(
          and(
            eq(movimentiCassa.sessioneId, targetSession.id),
            eq(movimentiCassa.userUid, userUid)
          )
        );

      const summary = computeSummaryFromRows(targetSession, allMovements);
      await tx
        .update(sessioniCassa)
        .set({
          totaleContantiAtteso: toFixedMoney(summary.totaleContantiAtteso),
          totaleCarta: toFixedMoney(summary.totaleCarta),
        })
        .where(eq(sessioniCassa.id, targetSession.id));
    });

    return await getCashSessionState(userUid);
  } catch (error) {
    if (error instanceof CashSessionError) throw error;
    console.error('Database error in recordCashMovement:', error);
    throw new Error('Impossibile registrare il movimento di cassa.', {
      cause: error,
    });
  }
}

export async function voidReceiptMovement(
  userUid: string,
  receiptId: string
): Promise<CashSessionStateResponse> {
  try {
    await db.transaction(async (tx) => {
      const openRows = await tx
        .select()
        .from(sessioniCassa)
        .where(
          and(
            eq(sessioniCassa.userUid, userUid),
            eq(sessioniCassa.stato, 'aperta')
          )
        )
        .orderBy(desc(sessioniCassa.aperturaOra))
        .limit(1);

      const active = openRows[0];
      if (!active) return;

      const relatedMovements = await tx
        .select()
        .from(movimentiCassa)
        .where(
          and(
            eq(movimentiCassa.sessioneId, active.id),
            eq(movimentiCassa.userUid, userUid),
            eq(movimentiCassa.riferimentoScontrino, receiptId)
          )
        );

      const originalSale = relatedMovements.find((m) => m.tipo === 'vendita');
      const alreadyVoided = relatedMovements.some((m) => m.tipo === 'uscita');

      if (!originalSale || alreadyVoided) {
        return;
      }

      await tx.insert(movimentiCassa).values({
        sessioneId: active.id,
        userUid,
        tipo: 'uscita',
        metodoPagamento: originalSale.metodoPagamento,
        importo: originalSale.importo,
        descrizione: `Annullo ${originalSale.descrizione}`.slice(0, 240),
        riferimentoScontrino: receiptId,
      });

      const allMovements = await tx
        .select()
        .from(movimentiCassa)
        .where(
          and(
            eq(movimentiCassa.sessioneId, active.id),
            eq(movimentiCassa.userUid, userUid)
          )
        );

      const summary = computeSummaryFromRows(active, allMovements);
      await tx
        .update(sessioniCassa)
        .set({
          totaleContantiAtteso: toFixedMoney(summary.totaleContantiAtteso),
          totaleCarta: toFixedMoney(summary.totaleCarta),
        })
        .where(eq(sessioniCassa.id, active.id));
    });

    return await getCashSessionState(userUid);
  } catch (error) {
    if (error instanceof CashSessionError) throw error;
    console.error('Database error in voidReceiptMovement:', error);
    throw new Error("Impossibile registrare l'annullo nella sessione di cassa.", {
      cause: error,
    });
  }
}

export async function closeCashSession(
  userUid: string,
  sessionId: string | number,
  totaleContantiContati: number,
  noteChiusura?: string | null
): Promise<{
  closedSession: CashSession;
  state: CashSessionStateResponse;
}> {
  const numericSessionId = Number(sessionId);
  if (!Number.isInteger(numericSessionId) || numericSessionId <= 0) {
    throw new CashSessionError('ID sessione non valido.', 400);
  }
  if (!Number.isFinite(totaleContantiContati) || totaleContantiContati < 0) {
    throw new CashSessionError(
      'I contanti contati devono essere un importo valido maggiore o uguale a zero.',
      400
    );
  }

  try {
    const closedRow = await db.transaction(async (tx) => {
      const rows = await tx
        .select()
        .from(sessioniCassa)
        .where(
          and(
            eq(sessioniCassa.id, numericSessionId),
            eq(sessioniCassa.userUid, userUid)
          )
        )
        .limit(1);

      const sessionRow = rows[0];
      if (!sessionRow) {
        throw new CashSessionError('Sessione di cassa non trovata.', 404);
      }
      if (sessionRow.stato !== 'aperta') {
        throw new CashSessionError(
          'Questa sessione di cassa risulta già chiusa.',
          409
        );
      }

      const movements = await tx
        .select()
        .from(movimentiCassa)
        .where(
          and(
            eq(movimentiCassa.sessioneId, sessionRow.id),
            eq(movimentiCassa.userUid, userUid)
          )
        );

      const summary = computeSummaryFromRows(sessionRow, movements);
      const differenza = roundCurrency(
        totaleContantiContati - summary.totaleContantiAtteso
      );
      const cleanNotes = noteChiusura?.trim()
        ? noteChiusura.trim().slice(0, 500)
        : null;

      const updated = await tx
        .update(sessioniCassa)
        .set({
          stato: 'chiusa',
          chiusuraOra: new Date(),
          totaleContantiAtteso: toFixedMoney(summary.totaleContantiAtteso),
          totaleContantiContati: toFixedMoney(totaleContantiContati),
          totaleCarta: toFixedMoney(summary.totaleCarta),
          differenza: toFixedMoney(differenza),
          noteChiusura: cleanNotes,
        })
        .where(eq(sessioniCassa.id, sessionRow.id))
        .returning();

      return updated[0];
    });

    const state = await getCashSessionState(userUid);
    return {
      closedSession: mapSessionRow(closedRow),
      state,
    };
  } catch (error) {
    if (error instanceof CashSessionError) throw error;
    console.error('Database error in closeCashSession:', error);
    throw new Error('Impossibile chiudere la sessione di cassa.', {
      cause: error,
    });
  }
}
