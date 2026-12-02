import React, { useState } from 'react';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Loader2,
  X,
} from 'lucide-react';
import { CashMovementType, PaymentMethod } from '../types/pos';

interface CashMovementModalProps {
  isOpen: boolean;
  sessioneId: string | null;
  isSubmitting: boolean;
  errorMessage: string | null;
  onSubmit: (payload: {
    tipo: Extract<CashMovementType, 'entrata' | 'uscita'>;
    metodoPagamento: PaymentMethod;
    importo: number;
    descrizione: string;
  }) => Promise<void>;
  onClose: () => void;
}

const QUICK_DESCRIPTIONS: Record<'entrata' | 'uscita', string[]> = {
  entrata: ['Integrazione fondo cassa', 'Incasso extra banco', 'Resto versato'],
  uscita: ['Pagamento fornitore', 'Spese varie', 'Prelievo cassa'],
};

export const CashMovementModal: React.FC<CashMovementModalProps> = ({
  isOpen,
  sessioneId,
  isSubmitting,
  errorMessage,
  onSubmit,
  onClose,
}) => {
  const [tipo, setTipo] = useState<'entrata' | 'uscita'>('uscita');
  const [metodoPagamento, setMetodoPagamento] =
    useState<PaymentMethod>('Contanti');
  const [amountInput, setAmountInput] = useState<string>('');
  const [descrizione, setDescrizione] = useState<string>('');
  const [localError, setLocalError] = useState<string | null>(null);

  if (!isOpen || !sessioneId) return null;

  const parsedAmount = Number(amountInput.replace(',', '.'));
  const isValidAmount =
    amountInput.trim() !== '' &&
    Number.isFinite(parsedAmount) &&
    parsedAmount > 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidAmount) {
      setLocalError('Inserisci un importo valido maggiore di zero.');
      return;
    }
    const cleanDesc = descrizione.trim();
    if (!cleanDesc) {
      setLocalError('Inserisci una causale o descrizione.');
      return;
    }
    setLocalError(null);
    await onSubmit({
      tipo,
      metodoPagamento,
      importo: Math.round((parsedAmount + Number.EPSILON) * 100) / 100,
      descrizione: cleanDesc,
    });
    setAmountInput('');
    setDescrizione('');
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cash-movement-title"
    >
      <div className="w-full max-w-md bg-white rounded-2xl border border-stone-200 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-stone-200 bg-stone-50">
          <div>
            <h2
              id="cash-movement-title"
              className="text-lg font-extrabold text-stone-900"
            >
              Movimento Cassetto
            </h2>
            <p className="text-xs text-stone-500 font-mono-num">
              Sessione #{sessioneId.length > 10 ? sessioneId.slice(0, 8).toUpperCase() : sessioneId} · Registra entrata o uscita
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi finestra movimento"
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-stone-500 hover:bg-stone-200/70 hover:text-stone-900"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setTipo('entrata')}
              className={`h-12 px-3 rounded-xl border text-sm font-bold flex items-center justify-center gap-2 transition-all ${
                tipo === 'entrata'
                  ? 'border-emerald-600 bg-emerald-50 text-emerald-800'
                  : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
              }`}
            >
              <ArrowDownCircle className="w-4 h-4" />
              <span>Entrata (+)</span>
            </button>
            <button
              type="button"
              onClick={() => setTipo('uscita')}
              className={`h-12 px-3 rounded-xl border text-sm font-bold flex items-center justify-center gap-2 transition-all ${
                tipo === 'uscita'
                  ? 'border-red-600 bg-red-50 text-red-800'
                  : 'border-stone-200 bg-white text-stone-600 hover:bg-stone-50'
              }`}
            >
              <ArrowUpCircle className="w-4 h-4" />
              <span>Uscita (-)</span>
            </button>
          </div>

          <div>
            <label
              htmlFor="mov-importo"
              className="block text-xs font-bold text-stone-700 mb-1.5"
            >
              Importo (€)
            </label>
            <input
              id="mov-importo"
              type="text"
              inputMode="decimal"
              value={amountInput}
              onChange={(e) => {
                setAmountInput(e.target.value);
                setLocalError(null);
              }}
              placeholder="0,00"
              autoFocus
              className="w-full h-12 px-3.5 rounded-xl border border-stone-300 bg-stone-50 text-xl font-extrabold font-mono-num text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600 focus:bg-white"
            />
          </div>

          <div>
            <label
              htmlFor="mov-metodo"
              className="block text-xs font-bold text-stone-700 mb-1.5"
            >
              Metodo
            </label>
            <select
              id="mov-metodo"
              value={metodoPagamento}
              onChange={(e) =>
                setMetodoPagamento(e.target.value as PaymentMethod)
              }
              className="w-full h-11 px-3 rounded-xl border border-stone-300 bg-white text-sm font-semibold text-stone-800 focus:outline-none focus:ring-2 focus:ring-orange-600"
            >
              <option value="Contanti">Contanti (Cassetto)</option>
              <option value="Carta / POS">Carta / POS</option>
              <option value="Carta di Credito">Carta di Credito</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="mov-desc"
              className="block text-xs font-bold text-stone-700 mb-1.5"
            >
              Descrizione / Causale
            </label>
            <input
              id="mov-desc"
              type="text"
              value={descrizione}
              onChange={(e) => {
                setDescrizione(e.target.value);
                setLocalError(null);
              }}
              placeholder="Es. Pagamento fornitore farina..."
              maxLength={200}
              className="w-full h-11 px-3.5 rounded-xl border border-stone-300 bg-white text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              {QUICK_DESCRIPTIONS[tipo].map((chip) => (
                <button
                  key={chip}
                  type="button"
                  onClick={() => setDescrizione(chip)}
                  className="px-2.5 py-1 rounded-lg border border-stone-200 bg-stone-50 hover:bg-stone-100 text-xs font-semibold text-stone-700"
                >
                  {chip}
                </button>
              ))}
            </div>
          </div>

          {(localError || errorMessage) && (
            <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-xs font-semibold text-red-700">
              {localError || errorMessage}
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full h-12 px-4 rounded-xl bg-stone-900 hover:bg-stone-800 disabled:bg-stone-300 text-white text-sm font-extrabold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
          >
            {isSubmitting && <Loader2 className="w-4 h-4 animate-spin" />}
            <span>
              {tipo === 'entrata' ? 'Registra Entrata' : 'Registra Uscita'}
            </span>
          </button>
        </form>
      </div>
    </div>
  );
};
