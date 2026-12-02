import React, { useEffect, useMemo, useState } from 'react';
import { FolderPlus, ScanBarcode, X } from 'lucide-react';
import { CATEGORIES } from '../data/initialProducts';
import { Category, Product, SaleUnit, VatMode, VatRate } from '../types/pos';

interface BarcodeRegisterModalProps {
  barcode: string | null;
  defaultCategory: Category | null;
  availableCategories?: Category[];
  vatMode: VatMode;
  onSaveNewProduct: (
    newProduct: Omit<Product, 'id'>,
    addToCartAfterSave: boolean
  ) => void;
  onClose: () => void;
}

const DEFAULT_VAT_BY_CATEGORY: Record<Category, VatRate> = {
  'Pane e Lievitati': 4,
  Pizzeria: 10,
  Gastronomia: 10,
  Dolci: 10,
  Bevande: 22,
};

export const BarcodeRegisterModal: React.FC<BarcodeRegisterModalProps> = ({
  barcode,
  defaultCategory,
  availableCategories,
  vatMode,
  onSaveNewProduct,
  onClose,
}) => {
  const categoryOptions = useMemo(() => {
    const merged = Array.from(
      new Set([...(availableCategories || []), ...CATEGORIES])
    ).filter(Boolean);
    return merged.length > 0 ? merged : CATEGORIES;
  }, [availableCategories]);

  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('10');
  const [unit, setUnit] = useState<SaleUnit>('pz');
  const [category, setCategory] = useState<Category>(defaultCategory || 'Bevande');
  const [vatRate, setVatRate] = useState<VatRate>(
    DEFAULT_VAT_BY_CATEGORY[defaultCategory || 'Bevande'] || 10
  );
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (barcode) {
      const fallbackCat = defaultCategory || categoryOptions[0] || 'Bevande';
      setName('');
      setPrice('');
      setStock('10');
      setUnit('pz');
      setCategory(fallbackCat);
      setVatRate(DEFAULT_VAT_BY_CATEGORY[fallbackCat] || 10);
      setFormError(null);
    }
  }, [barcode, defaultCategory, categoryOptions]);

  if (!barcode) return null;

  const handleSave = (addToCartAfterSave: boolean) => {
    const trimmedName = name.trim();
    const parsedPrice = parseFloat(price.replace(',', '.'));
    const parsedStock = parseFloat(stock.replace(',', '.'));

    if (!trimmedName) {
      setFormError('Inserisci il nome del prodotto.');
      return;
    }
    if (Number.isNaN(parsedPrice) || parsedPrice <= 0) {
      setFormError('Inserisci un prezzo valido maggiore di zero.');
      return;
    }
    if (Number.isNaN(parsedStock) || parsedStock < 0) {
      setFormError('Inserisci una giacenza valida (>= 0).');
      return;
    }

    onSaveNewProduct(
      {
        name: trimmedName,
        category,
        unit,
        price: Math.round(parsedPrice * 100) / 100,
        vatRate,
        active: true,
        barcode,
        stock: Math.round((parsedStock + Number.EPSILON) * 1000) / 1000,
      },
      addToCartAfterSave
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="barcode-register-title"
    >
      <div className="w-full max-w-lg bg-white rounded-2xl border border-stone-200 shadow-2xl overflow-hidden flex flex-col max-h-[94vh]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-stone-200 bg-stone-50 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-orange-100 text-orange-800 flex items-center justify-center shrink-0">
              <ScanBarcode className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="barcode-register-title"
                className="text-lg font-bold text-stone-900 truncate"
              >
                Memorizza Nuovo Articolo
              </h2>
              <p className="text-xs text-stone-500 truncate">
                Codice {barcode} non in listino — assegna nome, prezzo e cartella
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi registrazione codice a barre"
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 active:scale-95 transition-all"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto pos-scroll p-6 space-y-4">
          <div className="px-4 py-3 rounded-xl bg-stone-900 text-white flex items-center justify-between gap-3">
            <span className="text-xs text-stone-400">Codice Rilevato</span>
            <span className="font-mono-num text-base font-bold text-orange-400">
              {barcode}
            </span>
          </div>

          {formError && (
            <div className="px-4 py-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
              {formError}
            </div>
          )}

          <div>
            <label
              htmlFor="barcode-reg-name"
              className="block text-xs font-semibold text-stone-600 mb-1.5"
            >
              Nome Prodotto
            </label>
            <input
              id="barcode-reg-name"
              type="text"
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Es. Bibita Chinotto 33cl / Taralli artigianali"
              className="w-full h-12 px-4 rounded-xl border border-stone-300 text-sm font-medium text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="barcode-reg-price"
                className="block text-xs font-semibold text-stone-600 mb-1.5"
              >
                Prezzo (€ / {unit})
              </label>
              <input
                id="barcode-reg-price"
                type="number"
                inputMode="decimal"
                step="0.05"
                min="0"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="0,00"
                className="w-full h-12 px-4 rounded-xl border border-stone-300 font-mono-num text-lg font-bold text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
              />
            </div>

            <div>
              <span className="block text-xs font-semibold text-stone-600 mb-1.5">
                Unità
              </span>
              <div className="grid grid-cols-2 gap-1 p-1 bg-stone-100 rounded-xl h-12">
                <button
                  type="button"
                  onClick={() => setUnit('pz')}
                  className={`rounded-lg text-xs font-bold transition-all ${
                    unit === 'pz' ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-600'
                  }`}
                >
                  A pezzo
                </button>
                <button
                  type="button"
                  onClick={() => setUnit('kg')}
                  className={`rounded-lg text-xs font-bold transition-all ${
                    unit === 'kg' ? 'bg-white text-stone-900 shadow-xs' : 'text-stone-600'
                  }`}
                >
                  Al kg
                </button>
              </div>
            </div>
          </div>

          <div>
            <label
              htmlFor="barcode-reg-stock"
              className="block text-xs font-semibold text-stone-600 mb-1.5"
            >
              Giacenza Iniziale ({unit})
            </label>
            <input
              id="barcode-reg-stock"
              type="text"
              inputMode="decimal"
              value={stock}
              onChange={(e) => setStock(e.target.value)}
              placeholder="0"
              className="w-full h-11 px-4 rounded-xl border border-stone-300 font-mono-num text-base font-bold text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
            />
          </div>

          <div>
            <span className="block text-xs font-semibold text-stone-600 mb-1.5">
              Cartella Articolo
            </span>
            <div className="grid grid-cols-2 gap-2">
              {categoryOptions.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setCategory(cat);
                    setVatRate(DEFAULT_VAT_BY_CATEGORY[cat] || 10);
                  }}
                  className={`h-11 px-3 rounded-xl border text-xs font-bold text-left truncate transition-all active:scale-[0.98] ${
                    category === cat
                      ? 'bg-stone-900 border-stone-900 text-white'
                      : 'bg-stone-50 border-stone-200 text-stone-800 hover:bg-stone-100'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {vatMode === 'ventilata' ? (
            <div className="px-3.5 py-2.5 rounded-xl bg-stone-50 border border-stone-200 text-xs text-stone-600">
              Aliquota fiscale: <strong className="text-stone-900">IVA Ventilata (VI)</strong>
            </div>
          ) : (
            <div>
              <span className="block text-xs font-semibold text-stone-600 mb-1.5">
                Aliquota IVA
              </span>
              <div className="grid grid-cols-3 gap-2">
                {([4, 10, 22] as VatRate[]).map((rate) => (
                  <button
                    key={rate}
                    type="button"
                    onClick={() => setVatRate(rate)}
                    className={`h-11 rounded-xl border text-sm font-bold font-mono-num transition-all ${
                      vatRate === rate
                        ? 'bg-orange-700 border-orange-700 text-white'
                        : 'bg-stone-50 border-stone-200 text-stone-800 hover:bg-stone-100'
                    }`}
                  >
                    {rate}%
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2.5 pt-2">
            <button
              type="button"
              onClick={() => handleSave(true)}
              className="w-full h-13 rounded-xl bg-orange-700 hover:bg-orange-800 text-white text-sm font-extrabold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
            >
              <FolderPlus className="w-4 h-4" />
              <span>Memorizza in Cartella e Aggiungi allo Scontrino</span>
            </button>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => handleSave(false)}
                className="h-11 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-800 text-xs font-bold active:scale-[0.98] transition-all"
              >
                Solo Memorizza
              </button>
              <button
                type="button"
                onClick={onClose}
                className="h-11 rounded-xl border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-600 text-xs font-semibold"
              >
                Annulla
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
