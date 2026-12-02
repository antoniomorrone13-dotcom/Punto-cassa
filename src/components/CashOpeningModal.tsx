import React, { useState } from 'react';
import { Banknote, History, Loader2, LockOpen } from 'lucide-react';
import { formatCurrency } from '../utils/posCalculations';

interface CashOpeningModalProps {
  isOpen: boolean;
  isSubmitting: boolean;
  errorMessage: string | null;
  onOpenSession: (fondoIniziale: number) => Promise<void>;
  onGoToHistory?: () => void;
}

const PRESET_FUNDS = [0, 50, 100, 150, 200];

export const CashOpeningModal: React.FC<CashOpeningModalProps> = ({
  isOpen,
  isSubmitting,
  errorMessage,
  onOpenSession,
  onGoToHistory,
}) => {
  const [amountInput, setAmountInput] = useState<string>('100.00');
  const [localError, setLocalError] = useState<string | null>(null);

  if (!isOpen) return null;

  const parsedValue = Number(amountInput.replace(',', '.'));
  const isValid =
    amountInput.trim() !== '' && Number.isFinite(parsedValue) && parsedValue >= 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid) {
      setLocalError('Inserisci un importo valido (maggiore o uguale a 0).');
      return;
    }
    setLocalError(null);
    await onOpenSession(Math.round((parsedValue + Number.EPSILON) * 100) / 100);
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-stone-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cash-opening-title"
    >
      <div className="w-full max-w-md bg-white rounded-2xl border border-stone-200 shadow-2xl overflow-hidden">
        <div className="px-6 py-5 border-b border-stone-200 bg-stone-50 flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-xl bg-orange-100 text-orange-800 flex items-center justify-center shrink-0">
            <LockOpen className="w-5 h-5" />
          </div>
          <div>
            <h2
              id="cash-opening-title"
              className="text-lg font-extrabold text-stone-900"
            >
              Apertura Cassa Giornaliera
            </h2>
            <p className="text-xs text-stone-500 mt-0.5">
              Inserisci il fondo cassa iniziale prima di iniziare le vendite
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          <div>
            <label
              htmlFor="fondo-iniziale-input"
              className="block text-sm font-bold text-stone-800 mb-2"
            >
              Fondo Cassa Iniziale (€)
            </label>
            <div className="relative">
              <Banknote className="w-5 h-5 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="fondo-iniziale-input"
                type="text"
                inputMode="decimal"
                value={amountInput}
                onChange={(e) => {
                  setAmountInput(e.target.value);
                  setLocalError(null);
                }}
                placeholder="0,00"
                autoFocus
                className="w-full h-14 pl-11 pr-4 rounded-xl border border-stone-300 bg-stone-50 text-2xl font-extrabold font-mono-num text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600 focus:bg-white"
              />
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              {PRESET_FUNDS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => {
                    setAmountInput(preset.toFixed(2));
                    setLocalError(null);
                  }}
                  className="h-9 px-3 rounded-lg border border-stone-200 bg-stone-50 hover:bg-orange-50 hover:border-orange-300 text-xs font-bold font-mono-num text-stone-700 transition-colors"
                >
                  {formatCurrency(preset)}
                </button>
              ))}
            </div>
          </div>

          {(localError || errorMessage) && (
            <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-xs font-semibold text-red-700">
              {localError || errorMessage}
            </div>
          )}

          <div className="space-y-2.5 pt-1">
            <button
              type="submit"
              disabled={isSubmitting || !isValid}
              className="w-full h-13 px-4 rounded-xl bg-orange-700 hover:bg-orange-800 disabled:bg-stone-300 disabled:text-stone-500 text-white text-sm font-extrabold flex items-center justify-center gap-2 shadow-xs active:scale-[0.98] transition-all"
            >
              {isSubmitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <LockOpen className="w-4 h-4" />
              )}
              <span>
                {isSubmitting
                  ? 'Apertura in corso...'
                  : 'Apri Cassa e Inizia Vendite'}
              </span>
            </button>

            {onGoToHistory && (
              <button
                type="button"
                onClick={onGoToHistory}
                className="w-full h-11 px-4 rounded-xl border border-stone-200 bg-white hover:bg-stone-50 text-stone-700 text-xs font-bold flex items-center justify-center gap-2 transition-colors"
              >
                <History className="w-4 h-4" />
                <span>Visualizza Storico Chiusure Passate</span>
              </button>
            )}
          </div>
        </form>
      </div>
    </div>
  );
};
