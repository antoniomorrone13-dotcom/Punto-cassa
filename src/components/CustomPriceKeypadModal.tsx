import React, { useEffect, useState } from 'react';
import { Calculator, Delete, Minus, PackageSearch, Plus, X } from 'lucide-react';
import { CATEGORIES } from '../data/initialProducts';
import { Category, VatMode, VatRate } from '../types/pos';
import { formatCurrency, roundCurrency } from '../utils/posCalculations';

interface CustomPriceKeypadModalProps {
  isOpen: boolean;
  vatMode?: VatMode;
  onOpenMultiplyProduct: (multiplier: number) => void;
  onConfirm: (payload: {
    name: string;
    category: Category;
    price: number;
    vatRate: VatRate;
    quantity: number;
  }) => void;
  onClose: () => void;
}

const DEFAULT_VAT_BY_CATEGORY: Record<Category, VatRate> = {
  'Pane e Lievitati': 4,
  Pizzeria: 10,
  Gastronomia: 10,
  Dolci: 10,
  Bevande: 22,
};

export const CustomPriceKeypadModal: React.FC<CustomPriceKeypadModalProps> = ({
  isOpen,
  vatMode = 'ventilata',
  onOpenMultiplyProduct,
  onConfirm,
  onClose,
}) => {
  const [priceStr, setPriceStr] = useState<string>('');
  const [customName, setCustomName] = useState<string>('');
  const [category, setCategory] = useState<Category>('Gastronomia');
  const [vatRate, setVatRate] = useState<VatRate>(10);
  const [quantity, setQuantity] = useState<number>(1);
  const [multiplier, setMultiplier] = useState<number | null>(null);

  useEffect(() => {
    if (isOpen) {
      setPriceStr('');
      setCustomName('');
      setCategory('Gastronomia');
      setVatRate(10);
      setQuantity(1);
      setMultiplier(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const normalized = priceStr.replace(',', '.');
  const enteredValue = normalized ? parseFloat(normalized) || 0 : 0;
  const effectiveMultiplier = multiplier ?? quantity;
  const unitPrice = roundCurrency(enteredValue);
  const lineTotal = roundCurrency(enteredValue * effectiveMultiplier);

  const handleKey = (char: string) => {
    setPriceStr((prev) => {
      if (char === ',') {
        if (prev.includes(',')) return prev;
        return prev === '' ? '0,' : prev + ',';
      }
      if (prev.includes(',')) {
        const [, dec] = prev.split(',');
        if (dec && dec.length >= 2) return prev;
      }
      if (prev.length >= 7) return prev;
      if (prev === '0') return char;
      return prev + char;
    });
  };

  const handleBackspace = () => {
    setPriceStr((prev) => prev.slice(0, -1));
  };

  const handleClear = () => {
    setPriceStr('');
    setQuantity(1);
    setMultiplier(null);
  };

  const handleMultiply = () => {
    if (enteredValue > 0) {
      setMultiplier(enteredValue);
      setQuantity(Math.max(1, Math.round(enteredValue)));
      setPriceStr('');
    } else if (multiplier === null) {
      setMultiplier(quantity);
    }
  };

  const handleSelectCategory = (cat: Category) => {
    setCategory(cat);
    setVatRate(DEFAULT_VAT_BY_CATEGORY[cat]);
  };

  const handleSubmit = () => {
    if (unitPrice <= 0) return;
    const trimmedName = customName.trim();
    const mult = multiplier ?? quantity;
    const isIntegerMult = Number.isInteger(mult) && mult >= 1;

    if (isIntegerMult) {
      onConfirm({
        name: trimmedName || `Reparto ${category} (Libero)`,
        category,
        price: unitPrice,
        vatRate,
        quantity: mult,
      });
    } else {
      onConfirm({
        name:
          trimmedName ||
          `Reparto ${category} (${mult.toLocaleString('it-IT')} × ${formatCurrency(
            unitPrice
          )})`,
        category,
        price: roundCurrency(unitPrice * mult),
        vatRate,
        quantity: 1,
      });
    }
  };

  const multiplierForCatalog =
    multiplier ?? (enteredValue > 0 ? enteredValue : quantity);

  const handlePickStoredArticle = () => {
    const mult = multiplierForCatalog > 0 ? multiplierForCatalog : 1;
    onClose();
    onOpenMultiplyProduct(mult);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="custom-price-modal-title"
    >
      <div className="w-full max-w-lg bg-white rounded-2xl border border-stone-200 shadow-2xl overflow-hidden flex flex-col max-h-[94vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-stone-200 bg-stone-50 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-orange-100 text-orange-800 flex items-center justify-center shrink-0">
              <Calculator className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="custom-price-modal-title"
                className="text-lg font-bold text-stone-900 truncate"
              >
                Tastiera Prezzo e Q.tà
              </h2>
              <p className="text-xs text-stone-500">
                {vatMode === 'ventilata'
                  ? 'Moltiplica per prezzo o articolo · IVA Ventilata (VI)'
                  : 'Moltiplica per prezzo o articolo memorizzato'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi tastiera"
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 active:scale-95 transition-all"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Display Banner */}
        <div className="px-6 py-4 bg-stone-900 text-white shrink-0">
          {multiplier !== null && (
            <div className="mb-2 px-3 py-1 rounded-lg bg-orange-700/90 flex items-center justify-between gap-2">
              <span className="font-mono-num text-xs font-extrabold text-white">
                Moltiplicatore: {multiplier.toLocaleString('it-IT')} ×
              </span>
              <button
                type="button"
                onClick={() => setMultiplier(null)}
                className="text-orange-100 hover:text-white text-xs font-bold"
              >
                Annulla ×
              </button>
            </div>
          )}

          <div className="flex items-baseline justify-between gap-4">
            <div>
              <span className="block text-xs text-stone-400 mb-0.5">
                {multiplier !== null ? 'Prezzo unitario' : 'Numero / Prezzo'}
              </span>
              <div className="font-mono-num text-4xl font-bold tracking-tight">
                {priceStr
                  ? multiplier !== null
                    ? `€ ${priceStr}`
                    : priceStr
                  : multiplier !== null
                  ? '€ 0,00'
                  : formatCurrency(0)}
              </div>
            </div>
            <div className="text-right">
              <span className="block text-xs text-stone-400 mb-0.5">
                {effectiveMultiplier !== 1
                  ? `Totale (${effectiveMultiplier.toLocaleString('it-IT')} ×)`
                  : 'Importo riga'}
              </span>
              <div className="font-mono-num text-2xl font-extrabold text-orange-400">
                {formatCurrency(lineTotal)}
              </div>
            </div>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="overflow-y-auto pos-scroll p-6 pt-4 space-y-4">
          {/* Optional name + Qty */}
          <div className="flex items-end gap-2.5">
            <div className="flex-1 min-w-0">
              <label
                htmlFor="custom-item-name"
                className="block text-xs font-semibold text-stone-600 mb-1.5"
              >
                Descrizione (opzionale)
              </label>
              <input
                id="custom-item-name"
                type="text"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                placeholder={`Es. Teglia speciale / Reparto ${category}`}
                className="w-full h-11 px-3.5 rounded-xl border border-stone-300 bg-white text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-orange-600"
              />
            </div>

            <div className="shrink-0">
              <span className="block text-xs font-semibold text-stone-600 mb-1.5">
                Quantità
              </span>
              <div className="inline-flex items-center h-11 rounded-xl border border-stone-300 bg-stone-50 px-1">
                <button
                  type="button"
                  onClick={() => {
                    setMultiplier(null);
                    setQuantity((q) => Math.max(1, q - 1));
                  }}
                  aria-label="Diminuisci quantità"
                  className="w-9 h-9 rounded-lg flex items-center justify-center text-stone-700 hover:bg-white active:scale-95"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <span className="w-8 text-center font-mono-num text-sm font-extrabold text-stone-900">
                  {multiplier !== null ? multiplier.toLocaleString('it-IT') : quantity}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setMultiplier(null);
                    setQuantity((q) => q + 1);
                  }}
                  aria-label="Aumenta quantità"
                  className="w-9 h-9 rounded-lg flex items-center justify-center text-stone-700 hover:bg-white active:scale-95"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>

          {/* Reparto selector */}
          <div>
            <span className="block text-xs font-semibold text-stone-600 mb-1.5">
              Reparto di riferimento
            </span>
            <div className="flex flex-wrap gap-1.5">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => handleSelectCategory(cat)}
                  className={`h-9 px-3 rounded-lg border text-xs font-bold transition-all active:scale-[0.97] whitespace-nowrap shrink-0 ${
                    category === cat
                      ? 'bg-stone-900 border-stone-900 text-white'
                      : 'bg-stone-50 border-stone-200 text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* VAT selector or Ventilata notice */}
          {vatMode === 'ventilata' ? (
            <div className="px-3.5 py-2.5 rounded-xl bg-stone-50 border border-stone-200 flex items-center justify-between gap-2 text-xs">
              <span className="font-bold text-stone-800">
                Aliquota: IVA Ventilata (VI)
              </span>
              <span className="text-stone-500">
                Ripartizione a cura del commercialista
              </span>
            </div>
          ) : (
            <div>
              <span className="block text-xs font-semibold text-stone-600 mb-1.5">
                Aliquota IVA
              </span>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { rate: 4 as VatRate, hint: 'Pane' },
                    { rate: 10 as VatRate, hint: 'Pizza / Gastro' },
                    { rate: 22 as VatRate, hint: 'Bibite / Altro' },
                  ] as const
                ).map(({ rate, hint }) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => setVatRate(rate)}
                    className={`h-11 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all active:scale-[0.97] ${
                      vatRate === rate
                        ? 'bg-orange-700 border-orange-700 text-white'
                        : 'bg-stone-50 border-stone-200 text-stone-800 hover:bg-stone-100'
                    }`}
                  >
                    <span className="font-mono-num text-sm">{rate}%</span>
                    <span
                      className={`text-[11px] font-medium ${
                        vatRate === rate ? 'text-orange-100' : 'text-stone-500'
                      }`}
                    >
                      · {hint}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Numeric Keypad with × */}
          <div className="grid grid-cols-4 gap-2 pt-1">
            {['1', '2', '3'].map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => handleKey(digit)}
                className="h-14 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-900 text-2xl font-bold font-mono-num active:scale-[0.97] transition-all"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              onClick={handleBackspace}
              aria-label="Indietro"
              className="h-14 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 font-semibold flex items-center justify-center active:scale-[0.97] transition-all"
            >
              <Delete className="w-5 h-5" />
            </button>

            {['4', '5', '6'].map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => handleKey(digit)}
                className="h-14 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-900 text-2xl font-bold font-mono-num active:scale-[0.97] transition-all"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              onClick={handleMultiply}
              aria-label="Moltiplica"
              className={`h-14 rounded-xl border text-2xl font-extrabold font-mono-num active:scale-[0.97] transition-all ${
                multiplier !== null
                  ? 'bg-orange-700 border-orange-700 text-white'
                  : 'bg-amber-100 hover:bg-amber-200 border-amber-300 text-amber-900'
              }`}
            >
              ×
            </button>

            {['7', '8', '9'].map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => handleKey(digit)}
                className="h-14 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-900 text-2xl font-bold font-mono-num active:scale-[0.97] transition-all"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              onClick={handleClear}
              className="h-14 rounded-xl bg-stone-200/80 hover:bg-stone-300 text-stone-700 text-sm font-bold active:scale-[0.97] transition-all"
            >
              Canc
            </button>

            <button
              type="button"
              onClick={() => handleKey('0')}
              className="h-14 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-900 text-2xl font-bold font-mono-num active:scale-[0.97] transition-all"
            >
              0
            </button>
            <button
              type="button"
              onClick={() => handleKey(',')}
              className="h-14 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-900 text-2xl font-bold font-mono-num active:scale-[0.97] transition-all"
            >
              ,
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={unitPrice <= 0}
              className="col-span-2 h-14 rounded-xl bg-orange-700 hover:bg-orange-800 disabled:bg-stone-300 disabled:text-stone-500 text-white text-base font-bold active:scale-[0.98] transition-all"
            >
              + {unitPrice > 0 ? formatCurrency(lineTotal) : 'Aggiungi'}
            </button>
          </div>

          <button
            type="button"
            onClick={handlePickStoredArticle}
            className="w-full h-12 px-4 rounded-xl border border-stone-300 bg-stone-50 hover:bg-stone-100 text-stone-900 text-sm font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
          >
            <PackageSearch className="w-4 h-4 text-orange-700 shrink-0" />
            <span>
              {multiplierForCatalog > 0
                ? `Moltiplica ${multiplierForCatalog.toLocaleString('it-IT')} × Articolo Memorizzato`
                : 'Moltiplica per Articolo Memorizzato'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
