import React, { useEffect, useState } from 'react';
import { Delete, Scale, X } from 'lucide-react';
import { Product, VatMode } from '../types/pos';
import { calculateLineTotal, formatCurrency } from '../utils/posCalculations';

interface WeightKeypadModalProps {
  product: Product | null;
  initialGrams?: number;
  isEditing?: boolean;
  vatMode?: VatMode;
  onConfirm: (grams: number) => void;
  onClose: () => void;
}

const PRESET_GRAMS = [100, 150, 200, 250, 350, 500, 750, 1000];

export const WeightKeypadModal: React.FC<WeightKeypadModalProps> = ({
  product,
  initialGrams,
  isEditing = false,
  vatMode = 'ventilata',
  onConfirm,
  onClose,
}) => {
  const [rawInput, setRawInput] = useState<string>('');

  useEffect(() => {
    if (product) {
      setRawInput(initialGrams && initialGrams > 0 ? String(initialGrams) : '');
    }
  }, [product, initialGrams]);

  if (!product) return null;

  const grams = parseInt(rawInput || '0', 10);
  const computedPrice = calculateLineTotal('kg', product.price, grams);

  const handleDigit = (digit: string) => {
    setRawInput((prev) => {
      if (prev.length >= 5) return prev;
      if (prev === '0') return digit;
      return prev + digit;
    });
  };

  const handleDoubleZero = () => {
    setRawInput((prev) => {
      if (!prev || prev === '0' || prev.length >= 4) return prev;
      return prev + '00';
    });
  };

  const handleBackspace = () => {
    setRawInput((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    setRawInput('');
  };

  const handlePreset = (preset: number) => {
    setRawInput(String(preset));
  };

  const handleConfirm = () => {
    if (grams > 0) {
      onConfirm(grams);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="weight-modal-title"
    >
      <div className="w-full max-w-lg bg-white rounded-2xl border border-stone-200 shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-stone-200 bg-stone-50">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-orange-100 text-orange-800 flex items-center justify-center shrink-0">
              <Scale className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 id="weight-modal-title" className="text-lg font-bold text-stone-900 truncate">
                {product.name}
              </h2>
              <p className="text-xs text-stone-500 font-mono-num">
                {formatCurrency(product.price)} / kg ·{' '}
                {vatMode === 'ventilata' ? 'IVA VI (Ventilata)' : `IVA ${product.vatRate}%`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi tastierino peso"
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 active:scale-95 transition-all"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Display readout */}
        <div className="px-6 py-4 bg-stone-900 text-white flex items-baseline justify-between gap-4">
          <div>
            <span className="block text-xs text-stone-400 mb-1">Peso inserito</span>
            <div className="font-mono-num text-4xl font-bold tracking-tight">
              {grams > 0 ? grams.toLocaleString('it-IT') : '0'}{' '}
              <span className="text-xl font-medium text-stone-400">g</span>
            </div>
          </div>
          <div className="text-right">
            <span className="block text-xs text-stone-400 mb-1">Importo riga</span>
            <div className="font-mono-num text-3xl font-bold text-orange-400">
              {formatCurrency(computedPrice)}
            </div>
          </div>
        </div>

        {/* Quick presets */}
        <div className="px-6 pt-4 pb-2">
          <div className="grid grid-cols-4 gap-2">
            {PRESET_GRAMS.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => handlePreset(preset)}
                className={`h-11 rounded-xl border text-sm font-semibold font-mono-num transition-all active:scale-[0.97] ${
                  grams === preset
                    ? 'bg-orange-700 border-orange-700 text-white'
                    : 'bg-stone-50 border-stone-200 text-stone-800 hover:bg-stone-100'
                }`}
              >
                {preset >= 1000 ? '1 kg' : `${preset} g`}
              </button>
            ))}
          </div>
        </div>

        {/* Numeric keypad */}
        <div className="p-6 pt-3">
          <div className="grid grid-cols-3 gap-2.5">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => handleDigit(digit)}
                className="h-14 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-900 text-2xl font-bold font-mono-num active:scale-[0.97] transition-all"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              onClick={handleClear}
              className="h-14 rounded-xl bg-stone-200/80 hover:bg-stone-300 text-stone-700 text-base font-bold active:scale-[0.97] transition-all"
            >
              Canc
            </button>
            <button
              type="button"
              onClick={() => handleDigit('0')}
              className="h-14 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-900 text-2xl font-bold font-mono-num active:scale-[0.97] transition-all"
            >
              0
            </button>
            <button
              type="button"
              onClick={handleDoubleZero}
              className="h-14 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-900 text-xl font-bold font-mono-num active:scale-[0.97] transition-all"
            >
              00
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2.5 mt-3">
            <button
              type="button"
              onClick={handleBackspace}
              className="h-14 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 font-semibold flex items-center justify-center gap-2 active:scale-[0.97] transition-all"
            >
              <Delete className="w-5 h-5" />
              <span>Indietro</span>
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              disabled={grams <= 0}
              className="col-span-2 h-14 rounded-xl bg-orange-700 hover:bg-orange-800 disabled:bg-stone-300 disabled:text-stone-500 text-white text-lg font-bold active:scale-[0.98] transition-all"
            >
              {isEditing ? 'Aggiorna Peso' : 'Aggiungi allo Scontrino'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
