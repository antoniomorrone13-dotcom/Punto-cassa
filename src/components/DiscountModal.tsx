import React, { useEffect, useState } from 'react';
import { Percent, Trash2, X } from 'lucide-react';
import { DiscountConfig } from '../types/pos';
import { formatCurrency } from '../utils/posCalculations';

interface DiscountModalProps {
  isOpen: boolean;
  subtotalGross: number;
  currentDiscount: DiscountConfig | null;
  onApply: (discount: DiscountConfig | null) => void;
  onClose: () => void;
}

const PERCENT_PRESETS = [5, 10, 15, 20];
const FIXED_PRESETS = [1, 2, 5, 10];

export const DiscountModal: React.FC<DiscountModalProps> = ({
  isOpen,
  subtotalGross,
  currentDiscount,
  onApply,
  onClose,
}) => {
  const [mode, setMode] = useState<'percent' | 'fixed'>('percent');
  const [valueInput, setValueInput] = useState<string>('');

  useEffect(() => {
    if (isOpen) {
      if (currentDiscount) {
        setMode(currentDiscount.type);
        setValueInput(String(currentDiscount.value));
      } else {
        setMode('percent');
        setValueInput('');
      }
    }
  }, [isOpen, currentDiscount]);

  if (!isOpen) return null;

  const parsedValue = parseFloat(valueInput.replace(',', '.')) || 0;
  const previewDiscountAmount =
    mode === 'percent'
      ? Math.min(subtotalGross, (subtotalGross * Math.min(100, parsedValue)) / 100)
      : Math.min(subtotalGross, parsedValue);

  const handleConfirm = () => {
    if (parsedValue <= 0) {
      onApply(null);
      return;
    }
    onApply({
      type: mode,
      value: mode === 'percent' ? Math.min(100, parsedValue) : parsedValue,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="discount-modal-title"
    >
      <div className="w-full max-w-md bg-white rounded-2xl border border-stone-200 shadow-2xl overflow-hidden">
        <div className="flex items-center justify-between px-6 py-4 border-b border-stone-200 bg-stone-50">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-orange-100 text-orange-800 flex items-center justify-center">
              <Percent className="w-5 h-5" />
            </div>
            <div>
              <h2 id="discount-modal-title" className="text-lg font-bold text-stone-900">
                Applica Sconto
              </h2>
              <p className="text-xs text-stone-500 font-mono-num">
                Subtotale: {formatCurrency(subtotalGross)}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi sconto"
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 active:scale-95 transition-all"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Mode segmented switch */}
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-stone-100 rounded-xl">
            <button
              type="button"
              onClick={() => {
                setMode('percent');
                setValueInput('');
              }}
              className={`h-11 rounded-lg text-sm font-bold transition-all ${
                mode === 'percent'
                  ? 'bg-white text-stone-900 shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              Percentuale (%)
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('fixed');
                setValueInput('');
              }}
              className={`h-11 rounded-lg text-sm font-bold transition-all ${
                mode === 'fixed'
                  ? 'bg-white text-stone-900 shadow-xs'
                  : 'text-stone-600 hover:text-stone-900'
              }`}
            >
              Importo Fisso (€)
            </button>
          </div>

          {/* Quick presets */}
          <div>
            <p className="text-xs font-semibold text-stone-500 mb-2">Tagli rapidi</p>
            <div className="grid grid-cols-4 gap-2">
              {(mode === 'percent' ? PERCENT_PRESETS : FIXED_PRESETS).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setValueInput(String(preset))}
                  className={`h-12 rounded-xl border text-base font-bold font-mono-num transition-all active:scale-[0.97] ${
                    parsedValue === preset
                      ? 'bg-orange-700 border-orange-700 text-white'
                      : 'bg-stone-50 border-stone-200 text-stone-800 hover:bg-stone-100'
                  }`}
                >
                  {mode === 'percent' ? `${preset}%` : `€ ${preset}`}
                </button>
              ))}
            </div>
          </div>

          {/* Custom value */}
          <div>
            <label
              htmlFor="discount-custom-input"
              className="block text-xs font-semibold text-stone-500 mb-2"
            >
              {mode === 'percent' ? 'Percentuale personalizzata (%)' : 'Importo personalizzato (€)'}
            </label>
            <input
              id="discount-custom-input"
              type="number"
              inputMode="decimal"
              min="0"
              step={mode === 'percent' ? '1' : '0.10'}
              value={valueInput}
              onChange={(e) => setValueInput(e.target.value)}
              placeholder={mode === 'percent' ? 'Es. 10' : 'Es. 2.50'}
              className="w-full h-12 px-4 rounded-xl border border-stone-300 text-lg font-bold font-mono-num text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
            />
          </div>

          {/* Preview */}
          <div className="flex items-center justify-between px-4 py-3 rounded-xl bg-stone-50 border border-stone-200">
            <span className="text-sm text-stone-600">Nuovo Totale</span>
            <span className="text-xl font-extrabold font-mono-num text-stone-900">
              {formatCurrency(Math.max(0, subtotalGross - previewDiscountAmount))}
            </span>
          </div>

          <div className="flex items-center gap-3">
            {currentDiscount && (
              <button
                type="button"
                onClick={() => onApply(null)}
                className="h-13 px-4 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 font-semibold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
              >
                <Trash2 className="w-4 h-4" />
                <span>Azzera</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleConfirm}
              className="flex-1 h-13 rounded-xl bg-orange-700 hover:bg-orange-800 text-white text-base font-bold active:scale-[0.98] transition-all"
            >
              Applica Sconto
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
