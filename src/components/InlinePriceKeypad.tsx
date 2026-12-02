import React, { useEffect, useState } from 'react';
import { Calculator, Delete, Minus, PackageSearch, Plus, X } from 'lucide-react';
import { CATEGORIES } from '../data/initialProducts';
import { Category, VatMode, VatRate } from '../types/pos';
import { formatCurrency, roundCurrency } from '../utils/posCalculations';

interface InlinePriceKeypadProps {
  activeCategory: Category | null;
  vatMode: VatMode;
  pendingMultiplier: number | null;
  onMultiplierChange: (multiplier: number | null) => void;
  onOpenMultiplyProduct: (multiplier: number) => void;
  onAddCustomItem: (payload: {
    name: string;
    category: Category;
    price: number;
    vatRate: VatRate;
    quantity: number;
  }) => void;
}

const DEFAULT_VAT_BY_CATEGORY: Record<Category, VatRate> = {
  'Pane e Lievitati': 4,
  Pizzeria: 10,
  Gastronomia: 10,
  Dolci: 10,
  Bevande: 22,
};

export const InlinePriceKeypad: React.FC<InlinePriceKeypadProps> = ({
  activeCategory,
  vatMode,
  pendingMultiplier,
  onMultiplierChange,
  onOpenMultiplyProduct,
  onAddCustomItem,
}) => {
  const [priceStr, setPriceStr] = useState<string>('');
  const [customName, setCustomName] = useState<string>('');
  const [category, setCategory] = useState<Category>(activeCategory || 'Gastronomia');
  const [vatRate, setVatRate] = useState<VatRate>(
    DEFAULT_VAT_BY_CATEGORY[activeCategory || 'Gastronomia'] || 10
  );
  const [quantity, setQuantity] = useState<number>(1);

  // Sync keypad department when the user selects a folder tab
  useEffect(() => {
    if (activeCategory) {
      setCategory(activeCategory);
      setVatRate(DEFAULT_VAT_BY_CATEGORY[activeCategory] || 10);
    }
  }, [activeCategory]);

  // Sync quantity if external multiplier was cleared (e.g. after picking a product in catalog)
  useEffect(() => {
    if (pendingMultiplier === null) {
      setQuantity(1);
    }
  }, [pendingMultiplier]);

  const normalized = priceStr.replace(',', '.');
  const enteredValue = normalized ? parseFloat(normalized) || 0 : 0;
  const effectiveMultiplier = pendingMultiplier ?? quantity;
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
    onMultiplierChange(null);
  };

  const handleMultiply = () => {
    if (enteredValue > 0) {
      onMultiplierChange(enteredValue);
      setQuantity(Math.max(1, Math.round(enteredValue)));
      setPriceStr('');
    } else if (pendingMultiplier === null) {
      onMultiplierChange(quantity);
    }
  };

  const handleSubmit = () => {
    if (unitPrice <= 0) return;
    const trimmed = customName.trim();
    const mult = pendingMultiplier ?? quantity;
    const isIntegerMult = Number.isInteger(mult) && mult >= 1;

    if (isIntegerMult) {
      onAddCustomItem({
        name: trimmed || `Reparto ${category} (Libero)`,
        category,
        price: unitPrice,
        vatRate,
        quantity: mult,
      });
    } else {
      onAddCustomItem({
        name:
          trimmed ||
          `Reparto ${category} (${mult.toLocaleString('it-IT')} × ${formatCurrency(
            unitPrice
          )})`,
        category,
        price: roundCurrency(unitPrice * mult),
        vatRate,
        quantity: 1,
      });
    }

    setPriceStr('');
    setCustomName('');
    setQuantity(1);
    onMultiplierChange(null);
  };

  const multiplierForCatalog =
    pendingMultiplier ?? (enteredValue > 0 ? enteredValue : quantity);

  const handlePickStoredArticle = () => {
    const mult = multiplierForCatalog > 0 ? multiplierForCatalog : 1;
    setPriceStr('');
    onMultiplierChange(null);
    onOpenMultiplyProduct(mult);
  };

  return (
    <div className="flex flex-col h-full bg-white border-stone-200">
      {/* Header */}
      <div className="px-3 lg:px-4 py-2.5 lg:py-3 border-b border-stone-200 bg-orange-50/70 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 lg:gap-2.5 min-w-0">
          <div className="w-7 h-7 lg:w-8 lg:h-8 rounded-lg bg-orange-700 text-white flex items-center justify-center shrink-0">
            <Calculator className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xs lg:text-sm font-extrabold text-stone-900 truncate">
              Tastiera Prezzo e Q.tà
            </h2>
            <p className="text-[11px] text-stone-500 truncate">
              {vatMode === 'ventilata'
                ? 'IVA VI · Prezzo o moltiplicatore'
                : `IVA ${vatRate}% · Prezzo o moltiplicatore`}
            </p>
          </div>
        </div>
      </div>

      {/* Price & Multiplier LCD Display */}
      <div className="px-3 lg:px-4 py-2.5 lg:py-3 bg-stone-900 text-white shrink-0">
        {pendingMultiplier !== null && (
          <div className="mb-1.5 px-2.5 py-1 rounded-lg bg-orange-700/90 flex items-center justify-between gap-2">
            <span className="font-mono-num text-xs font-extrabold text-white">
              {pendingMultiplier.toLocaleString('it-IT')} × attivo
            </span>
            <button
              type="button"
              onClick={() => onMultiplierChange(null)}
              aria-label="Annulla moltiplicatore"
              className="text-orange-100 hover:text-white flex items-center gap-1 text-[11px] font-bold"
            >
              <span>Annulla</span>
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="flex items-baseline justify-between gap-2">
          <span className="text-[11px] text-stone-400">
            {pendingMultiplier !== null ? 'Prezzo unitario (€)' : 'Numero / Importo'}
          </span>
          {effectiveMultiplier !== 1 && enteredValue > 0 && (
            <span className="text-[11px] font-mono-num text-orange-300 font-bold">
              Tot. {formatCurrency(lineTotal)}
            </span>
          )}
        </div>

        <div className="mt-0.5 flex items-center justify-between gap-1.5 lg:gap-2">
          <div className="font-mono-num text-2xl lg:text-3xl font-extrabold tracking-tight text-white truncate">
            {priceStr
              ? pendingMultiplier !== null
                ? `€ ${priceStr}`
                : priceStr
              : pendingMultiplier !== null
              ? '€ 0,00'
              : formatCurrency(0)}
          </div>

          {/* Compact qty adjuster */}
          <div className="inline-flex items-center rounded-lg bg-stone-800 border border-stone-700 p-0.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                onMultiplierChange(null);
                setQuantity((q) => Math.max(1, q - 1));
              }}
              aria-label="Diminuisci quantità"
              className="w-7 h-7 lg:w-8 lg:h-8 rounded-md flex items-center justify-center text-stone-200 hover:bg-stone-700 active:scale-95"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <span className="w-6 lg:w-7 text-center font-mono-num text-xs font-bold text-white">
              {pendingMultiplier !== null
                ? pendingMultiplier.toLocaleString('it-IT')
                : quantity}
            </span>
            <button
              type="button"
              onClick={() => {
                onMultiplierChange(null);
                setQuantity((q) => q + 1);
              }}
              aria-label="Aumenta quantità"
              className="w-7 h-7 lg:w-8 lg:h-8 rounded-md flex items-center justify-center text-stone-200 hover:bg-stone-700 active:scale-95"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {pendingMultiplier !== null && (
          <p className="text-[11px] text-stone-400 mt-1 truncate">
            Digita il prezzo oppure tocca un articolo nel listino
          </p>
        )}
      </div>

      {/* Controls & Keypad */}
      <div className="flex-1 overflow-y-auto pos-scroll p-2.5 lg:p-3.5 flex flex-col justify-between gap-2 lg:gap-2.5">
        <div className="space-y-2">
          {/* Optional description */}
          <input
            type="text"
            value={customName}
            onChange={(e) => setCustomName(e.target.value)}
            placeholder="Descrizione (opzionale)..."
            aria-label="Descrizione articolo fuori listino"
            className="w-full h-10 px-3 rounded-xl border border-stone-200 bg-stone-50 text-xs text-stone-900 placeholder:text-stone-400 focus:bg-white focus:outline-none focus:ring-2 focus:ring-orange-600"
          />

          {/* Reparto selector */}
          <div>
            <span className="block text-[11px] font-semibold text-stone-500 mb-1">
              Reparto
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setCategory(cat);
                    setVatRate(DEFAULT_VAT_BY_CATEGORY[cat]);
                  }}
                  className={`h-8 px-2 rounded-lg border text-[11px] font-bold truncate transition-all active:scale-[0.97] ${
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

          {/* Analytical VAT rate selector only when not in IVA Ventilata */}
          {vatMode === 'analitica' && (
            <div className="grid grid-cols-3 gap-1.5">
              {([4, 10, 22] as VatRate[]).map((rate) => (
                <button
                  key={rate}
                  type="button"
                  onClick={() => setVatRate(rate)}
                  className={`h-8 rounded-lg border text-xs font-bold font-mono-num transition-all ${
                    vatRate === rate
                      ? 'bg-orange-700 border-orange-700 text-white'
                      : 'bg-stone-50 border-stone-200 text-stone-700 hover:bg-stone-100'
                  }`}
                >
                  IVA {rate}%
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Numeric Keypad with × Multiply */}
        <div className="space-y-1.5 lg:space-y-2">
          <div className="grid grid-cols-4 gap-1 lg:gap-1.5">
            {['1', '2', '3'].map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => handleKey(digit)}
                className="h-10 lg:h-12 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-900 text-lg lg:text-xl font-bold font-mono-num active:scale-[0.96] transition-all"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              onClick={handleBackspace}
              aria-label="Cancella ultima cifra"
              className="h-10 lg:h-12 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 font-semibold flex items-center justify-center active:scale-[0.96] transition-all"
            >
              <Delete className="w-4 h-4 lg:w-5 lg:h-5" />
            </button>

            {['4', '5', '6'].map((digit) => (
              <button
                key={digit}
                type="button"
                onClick={() => handleKey(digit)}
                className="h-10 lg:h-12 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-900 text-lg lg:text-xl font-bold font-mono-num active:scale-[0.96] transition-all"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              onClick={handleMultiply}
              title="Moltiplica numero per prezzo o articolo"
              aria-label="Moltiplica"
              className={`h-10 lg:h-12 rounded-xl border text-lg lg:text-xl font-extrabold font-mono-num active:scale-[0.96] transition-all ${
                pendingMultiplier !== null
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
                className="h-10 lg:h-12 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-900 text-lg lg:text-xl font-bold font-mono-num active:scale-[0.96] transition-all"
              >
                {digit}
              </button>
            ))}
            <button
              type="button"
              onClick={handleClear}
              className="h-10 lg:h-12 rounded-xl bg-stone-200/80 hover:bg-stone-300 text-stone-700 text-[11px] lg:text-xs font-bold active:scale-[0.96] transition-all"
            >
              Canc
            </button>

            <button
              type="button"
              onClick={() => handleKey('0')}
              className="h-10 lg:h-12 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-900 text-lg lg:text-xl font-bold font-mono-num active:scale-[0.96] transition-all"
            >
              0
            </button>
            <button
              type="button"
              onClick={() => handleKey(',')}
              className="h-10 lg:h-12 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-900 text-lg lg:text-xl font-bold font-mono-num active:scale-[0.96] transition-all"
            >
              ,
            </button>
            <button
              type="button"
              onClick={handleSubmit}
              disabled={unitPrice <= 0}
              className="col-span-2 h-10 lg:h-12 rounded-xl bg-orange-700 hover:bg-orange-800 disabled:bg-stone-300 disabled:text-stone-500 text-white text-[11px] lg:text-xs font-extrabold active:scale-[0.98] transition-all px-1.5 lg:px-2 truncate"
            >
              + {unitPrice > 0 ? formatCurrency(lineTotal) : 'Aggiungi'}
            </button>
          </div>

          <button
            type="button"
            onClick={handlePickStoredArticle}
            className="w-full h-10 px-3 rounded-xl border border-stone-300 bg-stone-50 hover:bg-stone-100 text-stone-900 text-xs font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
          >
            <PackageSearch className="w-4 h-4 text-orange-700 shrink-0" />
            <span className="truncate">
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
