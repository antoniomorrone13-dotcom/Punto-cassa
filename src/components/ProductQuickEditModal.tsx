import React, { useEffect, useRef, useState } from 'react';
import { Camera, Edit3, ImagePlus, Trash2, X } from 'lucide-react';
import { Product } from '../types/pos';
import { roundCurrency } from '../utils/posCalculations';

interface ProductQuickEditModalProps {
  product: Product | null;
  onSave: (updated: Product) => void;
  onClose: () => void;
}

function resizeImageToDataUrl(file: File, maxSize = 360): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Errore lettura file'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Immagine non valida'));
      img.onload = () => {
        const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
        const targetW = Math.max(1, Math.round(img.width * scale));
        const targetH = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas non disponibile'));
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

export const ProductQuickEditModal: React.FC<ProductQuickEditModalProps> = ({
  product,
  onSave,
  onClose,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);

  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [stock, setStock] = useState('0');
  const [image, setImage] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [processingImage, setProcessingImage] = useState(false);

  useEffect(() => {
    if (product) {
      setName(product.name);
      setPrice(product.price.toFixed(2).replace('.', ','));
      setStock(String(product.stock ?? 0));
      setImage(product.image);
      setError(null);
      setProcessingImage(false);
    }
  }, [product]);

  if (!product) return null;

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setProcessingImage(true);
    setError(null);
    try {
      const dataUrl = await resizeImageToDataUrl(file);
      setImage(dataUrl);
    } catch {
      setError('Impossibile caricare la foto selezionata.');
    } finally {
      setProcessingImage(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    const parsedPrice = parseFloat(price.replace(',', '.'));
    const parsedStock = parseFloat(stock.replace(',', '.'));

    if (!trimmedName) {
      setError('Inserisci il nome dell’articolo.');
      return;
    }
    if (Number.isNaN(parsedPrice) || parsedPrice <= 0) {
      setError('Inserisci un prezzo valido maggiore di zero.');
      return;
    }
    if (Number.isNaN(parsedStock) || parsedStock < 0) {
      setError('Inserisci una giacenza valida (maggiore o uguale a zero).');
      return;
    }

    onSave({
      ...product,
      name: trimmedName,
      price: roundCurrency(parsedPrice),
      stock: Math.round((parsedStock + Number.EPSILON) * 1000) / 1000,
      image,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/60 backdrop-blur-xs p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-edit-product-title"
    >
      <div className="w-full max-w-md bg-white rounded-2xl border border-stone-200 shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="flex items-center justify-between px-6 py-4 border-b border-stone-200 bg-stone-50 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-orange-100 text-orange-800 flex items-center justify-center shrink-0">
              <Edit3 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="quick-edit-product-title"
                className="text-lg font-bold text-stone-900 truncate"
              >
                Modifica Articolo
              </h2>
              <p className="text-xs text-stone-500 truncate">
                {product.category} · {product.unit === 'kg' ? 'Al kg' : 'A pezzo'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi modifica articolo"
            className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-stone-500 hover:bg-stone-200/70 hover:text-stone-900 active:scale-95 transition-all"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto pos-scroll p-6 space-y-5">
          {error && (
            <div className="px-4 py-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
              {error}
            </div>
          )}

          {/* Photo replacement */}
          <div>
            <span className="block text-xs font-semibold text-stone-600 mb-2">
              Foto Articolo
            </span>

            {image ? (
              <div className="relative rounded-2xl overflow-hidden border border-stone-200 bg-stone-100 h-40 mb-2.5">
                <img
                  src={image}
                  alt={name || product.name}
                  className="w-full h-full object-cover"
                />
                <button
                  type="button"
                  onClick={() => setImage(undefined)}
                  className="absolute top-2.5 right-2.5 h-9 px-3 rounded-xl bg-stone-900/80 hover:bg-red-700 text-white text-xs font-bold flex items-center gap-1.5 backdrop-blur-xs transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Rimuovi foto</span>
                </button>
              </div>
            ) : (
              <div className="rounded-2xl border border-dashed border-stone-300 bg-stone-50 h-28 mb-2.5 flex flex-col items-center justify-center text-stone-400">
                <ImagePlus className="w-6 h-6 mb-1" />
                <span className="text-xs font-medium">Nessuna foto impostata</span>
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="hidden"
            />
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFileChange}
              className="hidden"
            />

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={processingImage}
                onClick={() => fileInputRef.current?.click()}
                className="h-11 px-3 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-800 text-xs font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
              >
                <ImagePlus className="w-4 h-4 text-orange-700" />
                <span>{processingImage ? 'Caricamento...' : 'Scegli Foto'}</span>
              </button>

              <button
                type="button"
                disabled={processingImage}
                onClick={() => cameraInputRef.current?.click()}
                className="h-11 px-3 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-800 text-xs font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
              >
                <Camera className="w-4 h-4 text-stone-700" />
                <span>Scatta Foto</span>
              </button>
            </div>
          </div>

          {/* Name input */}
          <div>
            <label
              htmlFor="quick-edit-name"
              className="block text-xs font-semibold text-stone-600 mb-1.5"
            >
              Nome Articolo
            </label>
            <input
              id="quick-edit-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full h-12 px-4 rounded-xl border border-stone-300 text-sm font-semibold text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
            />
          </div>

          {/* Price & Giacenza inputs */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="quick-edit-price"
                className="block text-xs font-semibold text-stone-600 mb-1.5"
              >
                Prezzo (€ / {product.unit})
              </label>
              <input
                id="quick-edit-price"
                type="text"
                inputMode="decimal"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                className="w-full h-12 px-4 rounded-xl border border-stone-300 font-mono-num text-xl font-extrabold text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
              />
            </div>

            <div>
              <label
                htmlFor="quick-edit-stock"
                className="block text-xs font-semibold text-stone-600 mb-1.5"
              >
                Giacenza ({product.unit})
              </label>
              <input
                id="quick-edit-stock"
                type="text"
                inputMode="decimal"
                value={stock}
                onChange={(e) => setStock(e.target.value)}
                className="w-full h-12 px-4 rounded-xl border border-stone-300 font-mono-num text-xl font-extrabold text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
              />
            </div>
          </div>

          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-12 px-5 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 font-semibold active:scale-[0.98] transition-all"
            >
              Annulla
            </button>
            <button
              type="submit"
              disabled={processingImage}
              className="flex-1 h-12 rounded-xl bg-orange-700 hover:bg-orange-800 disabled:bg-stone-300 text-white font-bold active:scale-[0.98] transition-all"
            >
              Salva Modifiche
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
