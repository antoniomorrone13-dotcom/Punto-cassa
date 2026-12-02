import {
  ActiveCashSessionSummary,
  CashMovement,
  CashSession,
} from '../types/pos';
import { roundCurrency } from '../utils/posCalculations';

export function computeActiveCashSessionSummary(
  openSession: CashSession | null,
  allMovements: CashMovement[]
): ActiveCashSessionSummary | null {
  if (!openSession) return null;

  const openTimeMs = new Date(openSession.aperturaOra).getTime();
  const sessionMovements = allMovements.filter((m) => {
    if (m.sessioneId) {
      return m.sessioneId === openSession.id;
    }
    return new Date(m.createdAt).getTime() >= openTimeMs;
  });

  let venditeContanti = 0;
  let entrateContanti = 0;
  let usciteContanti = 0;
  let totalePos = 0;
  let totaleCartaCredito = 0;

  for (const mov of sessionMovements) {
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
    openSession.fondoIniziale + venditeContanti + entrateContanti - usciteContanti
  );
  const totaleCarta = roundCurrency(totalePos + totaleCartaCredito);

  return {
    session: {
      ...openSession,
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
    movimenti: sessionMovements,
  };
}
