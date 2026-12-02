import React, { useMemo, useState } from 'react';
import { Search, X } from 'lucide-react';
import { CATEGORIES } from '../data/initialProducts';
import { Category, Product } from '../types/pos';
import { formatCurrency, roundCurrency } from '../utils/posCalculations';

interface MultiplyProductModalProps {
  isOpen: boolean;
  multiplier: number;
  products: Product[];
  onSelectProduct: (product: Product, multiplier: number) => void;
  onClose: () => void;
}

export const MultiplyProductModal: React.FC<MultiplyProductModalProps> = ({
  isOpen,
  multiplier,
  products,
  onSelectProduct,
  onClose,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<Category | 'Tutti'>('Tutti');

  const categoryOptions = useMemo(() => {
    return Array.from(
      new Set([...CATEGORIES, ...products.map((p) => p.category).filter(Boolean)])
    );
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (!p.active) return false;
      const matchesCat =
        selectedCategory === 'Tutti' || p.category === selectedCategory;
      const matchesSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q);
      return matchesCat && matchesSearch;
    });
  }, [products, searchQuery, selectedCategory]);

  if (!isOpen) return null;

  const effectiveMultiplier = multiplier > 0 ? multiplier : 1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="multiply-product-title"
    >
      <div className="w-full max-w-2xl bg-white rounded-2xl border border-stone-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-stone-200 bg-stone-50 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="px-3 h-10 rounded-xl bg-orange-700 text-white font-mono-num text-lg font-extrabold flex items-center justify-center shrink-0">
              {effectiveMultiplier} ×
            </div>
            <div className="min-w-0">
              <h2
                id="multiply-product-title"
                className="text-lg font-bold text-stone-900 truncate"
              >
                Moltiplica per Articolo Memorizzato
              </h2>
              <p className="text-xs text-stone-500 truncate">
                Seleziona un prodotto per aggiungere {effectiveMultiplier}× allo scontrino
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi selezione articolo"
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 active:scale-95 transition-all"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search & category filter */}
        <div className="p-4 border-b border-stone-200 bg-stone-50/50 space-y-3 shrink-0">
          <div className="relative">
            <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cerca articolo memorizzato..."
              className="w-full h-11 pl-10 pr-4 rounded-xl border border-stone-300 bg-white text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 pos-scroll">
            {(['Tutti', ...categoryOptions] as const).map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`h-9 px-3 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-all ${
                  selectedCategory === cat
                    ? 'bg-stone-900 text-white'
                    : 'bg-white border border-stone-200 text-stone-600 hover:bg-stone-100'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Product grid */}
        <div className="flex-1 overflow-y-auto pos-scroll p-4">
          {filteredProducts.length === 0 ? (
            <div className="py-12 text-center text-sm text-stone-500">
              Nessun articolo trovato.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {filteredProducts.map((product) => {
                const lineTotal = roundCurrency(product.price * effectiveMultiplier);
                return (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => {
                      onSelectProduct(product, effectiveMultiplier);
                      onClose();
                    }}
                    className="p-3.5 rounded-xl border border-stone-200 bg-white hover:border-orange-400 hover:bg-orange-50/40 text-left flex items-center justify-between gap-3 active:scale-[0.98] transition-all"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {product.image && (
                        <img
                          src={product.image}
                          alt={product.name}
                          className="w-11 h-11 rounded-lg object-cover shrink-0 border border-stone-200"
                        />
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-stone-900 truncate">
                          {product.name}
                        </p>
                        <p className="text-xs text-stone-500 font-mono-num">
                          {formatCurrency(product.price)}/{product.unit} · {product.category}
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0 font-mono-num">
                      <span className="block text-[11px] font-bold text-orange-700">
                        {effectiveMultiplier} × {product.unit}
                      </span>
                      <span className="text-sm font-extrabold text-stone-900">
                        {formatCurrency(lineTotal)}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
