import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Cable,
  Check,
  ChefHat,
  CreditCard,
  Download,
  Edit3,
  Percent,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Store,
  Trash2,
  Upload,
  Usb,
  X,
} from 'lucide-react';
import {
  CATEGORIES,
  DEFAULT_HARDWARE_CONNECTIONS,
  DEFAULT_STORE_SETTINGS,
} from '../data/initialProducts';
import {
  buildLocalP3lBridgeScript,
  connectSerialDevice,
  isSerialRoleConnected,
  isWebSerialSupported,
  sendComandaToPrinter,
  SerialDeviceRole,
  testCustomP3lLanConnection,
  testHardwareEndpoint,
} from '../services/hardwareBridge';
import {
  Category,
  ComandaPrinterProtocol,
  HardwareConnections,
  PosProtocol,
  Product,
  RtProtocol,
  SaleUnit,
  StoreSettings,
  VatMode,
  VatRate,
} from '../types/pos';
import { formatCurrency } from '../utils/posCalculations';

interface SettingsViewProps {
  products: Product[];
  availableCategories?: Category[];
  storeSettings: StoreSettings;
  onAddProduct: (product: Omit<Product, 'id'>) => void | Promise<unknown>;
  onUpdateProduct: (product: Product) => void | Promise<unknown>;
  onDeleteProduct: (productId: string) => void | Promise<unknown>;
  onRefreshCatalog: () => void | Promise<unknown>;
  onSeedDefaults?: () => void | Promise<unknown>;
  onUpdateStoreSettings: (settings: StoreSettings) => void;
  onImportBackup?: (data: { storeSettings?: StoreSettings }) => void;
}

interface ProductFormState {
  id?: string;
  name: string;
  category: Category;
  unit: SaleUnit;
  price: string;
  stock: string;
  vatRate: VatRate;
  active: boolean;
  barcode: string;
  image?: string;
}

const EMPTY_FORM: ProductFormState = {
  name: '',
  category: 'Pane e Lievitati',
  unit: 'pz',
  price: '',
  stock: '0',
  vatRate: 10,
  active: true,
  barcode: '',
  image: undefined,
};

export const SettingsView: React.FC<SettingsViewProps> = ({
  products,
  availableCategories,
  storeSettings,
  onAddProduct,
  onUpdateProduct,
  onDeleteProduct,
  onRefreshCatalog,
  onSeedDefaults,
  onUpdateStoreSettings,
  onImportBackup,
}) => {
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<Category | 'Tutti'>('Tutti');
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [formState, setFormState] = useState<ProductFormState>(EMPTY_FORM);
  const [formError, setFormError] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [backupMessage, setBackupMessage] = useState<string | null>(null);

  const [storeDraft, setStoreDraft] = useState<StoreSettings>(storeSettings);
  const [storeSavedFeedback, setStoreSavedFeedback] = useState(false);

  useEffect(() => {
    setStoreDraft(storeSettings);
  }, [storeSettings]);

  const categoryList = useMemo(() => {
    const merged = Array.from(
      new Set([
        ...(availableCategories || []),
        ...products.map((p) => p.category).filter(Boolean),
        ...CATEGORIES,
      ])
    );
    return merged;
  }, [availableCategories, products]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      const matchesCat = categoryFilter === 'Tutti' || p.category === categoryFilter;
      const matchesSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q));
      return matchesCat && matchesSearch;
    });
  }, [products, searchQuery, categoryFilter]);

  const openCreateModal = () => {
    setFormState({
      ...EMPTY_FORM,
      category: categoryList[0] || 'Pane e Lievitati',
    });
    setFormError(null);
    setIsFormOpen(true);
  };

  const openEditModal = (product: Product) => {
    setFormState({
      id: product.id,
      name: product.name,
      category: product.category,
      unit: product.unit,
      price: String(product.price),
      stock: String(product.stock ?? 0),
      vatRate: product.vatRate,
      active: product.active,
      barcode: product.barcode || '',
      image: product.image,
    });
    setFormError(null);
    setIsFormOpen(true);
  };

  const handleSaveProduct = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = formState.name.trim();
    const trimmedCategory = formState.category.trim() || 'Altro';
    const parsedPrice = parseFloat(formState.price.replace(',', '.'));
    const parsedStock = parseFloat(formState.stock.replace(',', '.'));
    const trimmedBarcode = formState.barcode.trim();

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

    const roundedStock = Math.round((parsedStock + Number.EPSILON) * 1000) / 1000;

    if (formState.id) {
      void onUpdateProduct({
        id: formState.id,
        name: trimmedName,
        category: trimmedCategory,
        unit: formState.unit,
        price: Math.round(parsedPrice * 100) / 100,
        stock: roundedStock,
        vatRate: formState.vatRate,
        active: formState.active,
        barcode: trimmedBarcode || undefined,
        image: formState.image,
      });
    } else {
      void onAddProduct({
        name: trimmedName,
        category: trimmedCategory,
        unit: formState.unit,
        price: Math.round(parsedPrice * 100) / 100,
        stock: roundedStock,
        vatRate: formState.vatRate,
        active: formState.active,
        barcode: trimmedBarcode || undefined,
        image: formState.image,
      });
    }
    setIsFormOpen(false);
  };

  const [ventSavedFeedback, setVentSavedFeedback] = useState(false);
  const [connSavedFeedback, setConnSavedFeedback] = useState(false);
  const [connTestFeedback, setConnTestFeedback] = useState<string | null>(null);
  const [serialConnectedTick, setSerialConnectedTick] = useState(0);

  const connectionsDraft: HardwareConnections = {
    rt: {
      ...DEFAULT_HARDWARE_CONNECTIONS.rt,
      ...(storeDraft.connections?.rt || {}),
    },
    comandaPrinter: {
      ...DEFAULT_HARDWARE_CONNECTIONS.comandaPrinter!,
      ...(storeDraft.connections?.comandaPrinter || {}),
    },
    posBancomat: {
      ...DEFAULT_HARDWARE_CONNECTIONS.posBancomat,
      ...(storeDraft.connections?.posBancomat || {}),
    },
    posCreditCard: {
      ...DEFAULT_HARDWARE_CONNECTIONS.posCreditCard,
      ...(storeDraft.connections?.posCreditCard || {}),
    },
  };

  const updateConnections = (updater: (prev: HardwareConnections) => HardwareConnections) => {
    setStoreDraft((prev) => ({
      ...prev,
      connections: updater({
        rt: {
          ...DEFAULT_HARDWARE_CONNECTIONS.rt,
          ...(prev.connections?.rt || {}),
        },
        comandaPrinter: {
          ...DEFAULT_HARDWARE_CONNECTIONS.comandaPrinter!,
          ...(prev.connections?.comandaPrinter || {}),
        },
        posBancomat: {
          ...DEFAULT_HARDWARE_CONNECTIONS.posBancomat,
          ...(prev.connections?.posBancomat || {}),
        },
        posCreditCard: {
          ...DEFAULT_HARDWARE_CONNECTIONS.posCreditCard,
          ...(prev.connections?.posCreditCard || {}),
        },
      }),
    }));
  };

  const handleSaveConnections = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateStoreSettings({
      ...storeSettings,
      connections: connectionsDraft,
    });
    setConnSavedFeedback(true);
    setTimeout(() => setConnSavedFeedback(false), 2000);
  };

  const handleConnectSerial = async (role: SerialDeviceRole, baudRate: number) => {
    const res = await connectSerialDevice(role, baudRate);
    setConnTestFeedback(res.message);
    setSerialConnectedTick((n) => n + 1);
  };

  const handleTestEndpoint = async (url: string, label: string) => {
    setConnTestFeedback(`Verifica ${label} in corso...`);
    const res = await testHardwareEndpoint(url, label);
    setConnTestFeedback(res.message);
  };

  const handleTestCustomP3l = async () => {
    const printer = connectionsDraft.comandaPrinter;
    const ip = printer?.ipAddress?.trim() || '192.168.16.95';
    const port = printer?.port || 9100;
    setConnTestFeedback(`Verifica Custom P3L (${ip}:${port}) in corso...`);
    const res = await testCustomP3lLanConnection(
      ip,
      port,
      printer?.endpointUrl
    );
    setConnTestFeedback(res.message);
  };

  const handleSendCustomP3lTestPrint = async () => {
    const printer = connectionsDraft.comandaPrinter;
    if (!printer) return;
    const ip = printer.ipAddress?.trim() || '192.168.16.95';
    const port = printer.port || 9100;
    const activeProtocol =
      printer.protocol === 'custom-p3l-rawbt' ? 'custom-p3l-rawbt' : 'custom-p3l-lan';
    setConnTestFeedback(`Invio stampa test Custom P3L (${ip}:${port})...`);
    const res = await sendComandaToPrinter(
      { ...printer, enabled: true, protocol: activeProtocol, ipAddress: ip, port },
      {
        progressiveNumber: 0,
        storeSettings,
        items: [
          {
            lineId: 'test-p3l',
            productId: 'test-p3l',
            name: 'Test Stampante Custom P3L',
            category: 'Laboratorio',
            unit: 'pz',
            unitPrice: 0,
            vatRate: 10,
            quantityOrGrams: 1,
            notes: [`IP ${ip}:${port}`],
          },
        ],
      }
    );
    setConnTestFeedback(res.message);
  };

  const handleDownloadP3lBridge = () => {
    const printer = connectionsDraft.comandaPrinter;
    const ip = printer?.ipAddress?.trim() || '192.168.16.95';
    const port = printer?.port || 9100;
    const script = buildLocalP3lBridgeScript(ip, port);
    const blob = new Blob([script], { type: 'text/javascript' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'custom-p3l-bridge.mjs';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setConnTestFeedback(
      `Script custom-p3l-bridge.mjs scaricato (${ip}:${port}). Avvialo sul PC del banco con: node custom-p3l-bridge.mjs`
    );
  };

  const handleSaveStore = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateStoreSettings({
      ...storeDraft,
      storeName: storeDraft.storeName.trim() || DEFAULT_STORE_SETTINGS.storeName,
      address: storeDraft.address.trim(),
      phone: (storeDraft.phone ?? '').trim(),
      vatNumber: storeDraft.vatNumber.trim(),
      receiptFooter: storeDraft.receiptFooter.trim(),
    });
    setStoreSavedFeedback(true);
    setTimeout(() => setStoreSavedFeedback(false), 2000);
  };

  const handleSaveVentilation = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateStoreSettings({
      ...storeSettings,
      vatMode: storeDraft.vatMode,
    });
    setVentSavedFeedback(true);
    setTimeout(() => setVentSavedFeedback(false), 2000);
  };

  const handleVatModeChange = (mode: VatMode) => {
    setStoreDraft((prev) => ({ ...prev, vatMode: mode }));
  };

  const handleExportBackup = () => {
    try {
      const payload = {
        version: 1,
        exportedAt: new Date().toISOString(),
        storeSettings,
        products,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `pos-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setBackupMessage('Backup esportato.');
      setTimeout(() => setBackupMessage(null), 2500);
    } catch {
      setBackupMessage('Errore durante esportazione.');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onImportBackup) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object') {
        onImportBackup({
          storeSettings:
            parsed.storeSettings && typeof parsed.storeSettings === 'object'
              ? parsed.storeSettings
              : undefined,
        });
        setBackupMessage('Impostazioni punto vendita importate.');
        setTimeout(() => setBackupMessage(null), 3000);
      }
    } catch {
      setBackupMessage('File di backup non valido.');
      setTimeout(() => setBackupMessage(null), 3000);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto pos-scroll p-4 lg:p-6 max-w-[1440px] w-full mx-auto space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-stone-900 tracking-tight">
            Impostazioni e Listino Prodotti
          </h1>
          <p className="text-sm text-stone-500 mt-0.5">
            Gestisci articoli, prezzi al kg o al pezzo, aliquote IVA e intestazione ricevute
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {backupMessage && (
            <span className="text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-xl">
              {backupMessage}
            </span>
          )}
          <input
            ref={backupInputRef}
            type="file"
            accept="application/json"
            onChange={handleImportFile}
            className="hidden"
          />
          <button
            type="button"
            onClick={handleExportBackup}
            className="h-12 px-3.5 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 text-xs font-bold flex items-center gap-1.5 active:scale-[0.98] transition-all whitespace-nowrap shrink-0"
          >
            <Download className="w-4 h-4" />
            <span>Esporta Dati</span>
          </button>
          {onImportBackup && (
            <button
              type="button"
              onClick={() => backupInputRef.current?.click()}
              className="h-12 px-3.5 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 text-xs font-bold flex items-center gap-1.5 active:scale-[0.98] transition-all whitespace-nowrap shrink-0"
            >
              <Upload className="w-4 h-4" />
              <span>Importa Dati</span>
            </button>
          )}
          <button
            type="button"
            onClick={openCreateModal}
            className="h-12 px-5 rounded-xl bg-orange-700 hover:bg-orange-800 text-white text-sm font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all whitespace-nowrap shrink-0"
          >
            <Plus className="w-5 h-5" />
            <span>Nuovo Prodotto</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Product Management List */}
        <div className="lg:col-span-8 bg-white rounded-2xl border border-stone-200 overflow-hidden">
          <div className="p-4 border-b border-stone-200 space-y-3">
            <div className="flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Cerca prodotto nel listino..."
                  className="w-full h-11 pl-10 pr-4 rounded-xl border border-stone-300 bg-white text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-orange-600"
                />
              </div>
              <button
                type="button"
                onClick={() => void onRefreshCatalog()}
                className="h-11 px-4 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 text-xs font-semibold flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Aggiorna Listino</span>
              </button>
              {onSeedDefaults && (
                <button
                  type="button"
                  onClick={() => void onSeedDefaults()}
                  className="h-11 px-4 rounded-xl border border-orange-200 bg-orange-50 hover:bg-orange-100 text-orange-800 text-xs font-bold flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>Carica Listino Base</span>
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
              {(['Tutti', ...categoryList] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`h-9 px-3.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap shrink-0 ${
                    categoryFilter === cat
                      ? 'bg-stone-900 text-white'
                      : 'bg-stone-100 text-stone-600 hover:bg-stone-200 hover:text-stone-900'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-stone-100">
            {filteredProducts.length === 0 ? (
              <div className="py-12 px-6 text-center text-sm text-stone-500">
                Nessun prodotto presente nel listino. Aggiungi un nuovo prodotto con il pulsante in alto.
              </div>
            ) : (
              filteredProducts.map((product) => {
                const isConfirmDelete = confirmDeleteId === product.id;
                const stockVal = product.stock ?? 0;
                return (
                  <div
                    key={product.id}
                    className={`px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                      product.active ? '' : 'bg-stone-50/70 opacity-70'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-sm text-stone-900 truncate">
                          {product.name}
                        </span>
                        <span
                          className={`text-[11px] font-mono-num font-bold px-2 py-0.5 rounded-md ${
                            stockVal <= 0
                              ? 'bg-red-50 text-red-700'
                              : stockVal <= 5
                              ? 'bg-amber-50 text-amber-800'
                              : 'bg-emerald-50 text-emerald-800'
                          }`}
                        >
                          Giacenza: {stockVal} {product.unit}
                        </span>
                        {!product.active && (
                          <span className="text-xs font-semibold text-stone-500">
                            · Nascosto
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-stone-500 mt-0.5">
                        {product.category} · {product.unit === 'kg' ? 'Al kg' : 'A pezzo'} ·{' '}
                        {storeSettings.vatMode === 'ventilata'
                          ? 'IVA VI'
                          : `IVA ${product.vatRate}%`}
                        {product.barcode ? ` · EAN ${product.barcode}` : ''}
                      </p>
                    </div>

                    <div className="flex items-center justify-between sm:justify-end gap-2 shrink-0">
                      <span className="font-mono-num text-base font-extrabold text-stone-900 mr-2">
                        {formatCurrency(product.price)}/{product.unit}
                      </span>

                      <button
                        type="button"
                        onClick={() =>
                          onUpdateProduct({ ...product, active: !product.active })
                        }
                        className={`h-10 px-3 rounded-xl border text-xs font-bold transition-all ${
                          product.active
                            ? 'border-stone-200 bg-white hover:bg-stone-100 text-stone-700'
                            : 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        }`}
                      >
                        {product.active ? 'Nascondi' : 'Attiva'}
                      </button>

                      <button
                        type="button"
                        onClick={() => openEditModal(product)}
                        aria-label={`Modifica ${product.name}`}
                        className="h-10 px-3 rounded-xl border border-stone-200 bg-white hover:bg-stone-100 text-stone-700 text-xs font-bold flex items-center gap-1.5"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        <span>Modifica</span>
                      </button>

                      {isConfirmDelete ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              onDeleteProduct(product.id);
                              setConfirmDeleteId(null);
                            }}
                            className="h-10 px-3 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold"
                          >
                            Elimina
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="h-10 px-2.5 rounded-xl border border-stone-300 text-xs font-semibold text-stone-600"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(product.id)}
                          aria-label={`Elimina ${product.name}`}
                          className="min-w-[40px] h-10 px-2.5 rounded-xl border border-stone-200 bg-white hover:bg-red-50 hover:border-red-200 text-stone-500 hover:text-red-700 flex items-center justify-center transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Right Column: Regime IVA Ventilata + Store Settings */}
        <div className="lg:col-span-4 space-y-6">
          {/* Ventilazione IVA Card */}
          <div className="bg-white rounded-2xl border border-stone-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-stone-200 flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center">
                <Percent className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-stone-900">Regime IVA</h2>
                <p className="text-xs text-stone-500">
                  Gestione corrispettivi in cassa e chiusura
                </p>
              </div>
            </div>

            <form onSubmit={handleSaveVentilation} className="p-5 space-y-4">
              <div>
                <span className="block text-xs font-semibold text-stone-600 mb-1.5">
                  Modalità Fiscale
                </span>
                <div className="grid grid-cols-2 gap-1.5 p-1 bg-stone-100 rounded-xl">
                  <button
                    type="button"
                    onClick={() => handleVatModeChange('ventilata')}
                    className={`h-10 rounded-lg text-xs font-bold transition-all ${
                      storeDraft.vatMode === 'ventilata'
                        ? 'bg-orange-700 text-white shadow-xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    IVA Ventilata (VI)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleVatModeChange('analitica')}
                    className={`h-10 rounded-lg text-xs font-bold transition-all ${
                      storeDraft.vatMode === 'analitica'
                        ? 'bg-white text-stone-900 shadow-xs'
                        : 'text-stone-600 hover:text-stone-900'
                    }`}
                  >
                    IVA Analitica
                  </button>
                </div>
              </div>

              <div className="px-3.5 py-2.5 rounded-xl bg-stone-50 border border-stone-200 text-xs text-stone-600 leading-relaxed">
                {storeDraft.vatMode === 'ventilata'
                  ? 'Tutti i corrispettivi vengono registrati al lordo (codice VI) senza ripartizione per aliquota: la liquidazione resta a cura del commercialista.'
                  : 'Ogni articolo espone e scorpora analiticamente la propria aliquota IVA (4%, 10%, 22%) su scontrino e chiusura.'}
              </div>

              <button
                type="submit"
                className="w-full h-11 rounded-xl bg-orange-700 hover:bg-orange-800 text-white text-sm font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
              >
                {ventSavedFeedback ? (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Regime IVA Salvato</span>
                  </>
                ) : (
                  <span>Salva Regime IVA</span>
                )}
              </button>
            </form>
          </div>

          {/* Store Settings Card */}
          <div className="bg-white rounded-2xl border border-stone-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-stone-200 flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-orange-100 text-orange-800 flex items-center justify-center">
                <Store className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-stone-900">Dati Punto Vendita</h2>
                <p className="text-xs text-stone-500">Intestazione stampe e comande</p>
              </div>
            </div>

            <form onSubmit={handleSaveStore} className="p-5 space-y-4">
              <div>
                <label
                  htmlFor="store-name-input"
                  className="block text-xs font-semibold text-stone-600 mb-1.5"
                >
                  Nome Attività
                </label>
                <input
                  id="store-name-input"
                  type="text"
                  value={storeDraft.storeName}
                  onChange={(e) =>
                    setStoreDraft((prev) => ({ ...prev, storeName: e.target.value }))
                  }
                  className="w-full h-11 px-3.5 rounded-xl border border-stone-300 text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
                />
              </div>

              <div>
                <label
                  htmlFor="store-address-input"
                  className="block text-xs font-semibold text-stone-600 mb-1.5"
                >
                  Indirizzo
                </label>
                <textarea
                  id="store-address-input"
                  rows={2}
                  value={storeDraft.address}
                  onChange={(e) =>
                    setStoreDraft((prev) => ({ ...prev, address: e.target.value }))
                  }
                  className="w-full py-2.5 px-3.5 rounded-xl border border-stone-300 text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600 resize-none"
                />
              </div>

              <div>
                <label
                  htmlFor="store-vat-input"
                  className="block text-xs font-semibold text-stone-600 mb-1.5"
                >
                  Partita IVA / Codice Fiscale
                </label>
                <input
                  id="store-vat-input"
                  type="text"
                  value={storeDraft.vatNumber}
                  onChange={(e) =>
                    setStoreDraft((prev) => ({ ...prev, vatNumber: e.target.value }))
                  }
                  className="w-full h-11 px-3.5 rounded-xl border border-stone-300 text-sm font-mono-num text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
                />
              </div>

              <div>
                <label
                  htmlFor="store-phone-input"
                  className="block text-xs font-semibold text-stone-600 mb-1.5"
                >
                  Telefono / WhatsApp
                </label>
                <input
                  id="store-phone-input"
                  type="text"
                  value={storeDraft.phone ?? ''}
                  onChange={(e) =>
                    setStoreDraft((prev) => ({ ...prev, phone: e.target.value }))
                  }
                  placeholder="Tel e Whatsapp 3287212060"
                  className="w-full h-11 px-3.5 rounded-xl border border-stone-300 text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
                />
              </div>

              <div>
                <label
                  htmlFor="store-footer-input"
                  className="block text-xs font-semibold text-stone-600 mb-1.5"
                >
                  Messaggio Scontrino
                </label>
                <input
                  id="store-footer-input"
                  type="text"
                  value={storeDraft.receiptFooter}
                  onChange={(e) =>
                    setStoreDraft((prev) => ({ ...prev, receiptFooter: e.target.value }))
                  }
                  className="w-full h-11 px-3.5 rounded-xl border border-stone-300 text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
                />
              </div>

              <div className="rounded-xl border border-dashed border-stone-300 bg-stone-50 px-3.5 py-2.5 text-center">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-stone-400 mb-1">
                  Anteprima Intestazione Scontrino
                </span>
                <p className="text-xs font-extrabold text-stone-900">
                  {storeDraft.storeName || DEFAULT_STORE_SETTINGS.storeName}
                </p>
                {storeDraft.address && (
                  <p className="text-[11px] text-stone-600 whitespace-pre-line">
                    {storeDraft.address}
                  </p>
                )}
                {storeDraft.vatNumber && (
                  <p className="text-[11px] font-mono-num text-stone-500">
                    {storeDraft.vatNumber}
                  </p>
                )}
                {storeDraft.phone && (
                  <p className="text-[11px] text-stone-600">{storeDraft.phone}</p>
                )}
              </div>

              <button
                type="submit"
                className="w-full h-12 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-sm font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
              >
                {storeSavedFeedback ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-400" />
                    <span>Impostazioni Salvate</span>
                  </>
                ) : (
                  <span>Salva Dati Negozio</span>
                )}
              </button>
            </form>
          </div>

          {/* Hardware Connections Card: Registratore di Cassa RT + POS Terminali */}
          <div className="bg-white rounded-2xl border border-stone-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-stone-200 flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-stone-900 text-white flex items-center justify-center">
                <Cable className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-stone-900">
                  Collegamento Cassa, Stampanti e POS
                </h2>
                <p className="text-xs text-stone-500">
                  Cassa RT, Stampante Comande dedicata e terminali POS
                </p>
              </div>
            </div>

            <form onSubmit={handleSaveConnections} className="p-5 space-y-5">
              {connTestFeedback && (
                <div
                  key={serialConnectedTick}
                  className="px-3.5 py-2.5 rounded-xl bg-stone-100 border border-stone-200 text-xs font-semibold text-stone-800"
                >
                  {connTestFeedback}
                </div>
              )}

              {/* Registratore di Cassa (RT) */}
              <div className="rounded-xl border border-stone-200 p-4 space-y-3 bg-stone-50/60">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Printer className="w-4 h-4 text-orange-700" />
                    <span className="text-sm font-bold text-stone-900">
                      Registratore di Cassa (RT)
                    </span>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={connectionsDraft.rt.enabled}
                      onChange={(e) =>
                        updateConnections((prev) => ({
                          ...prev,
                          rt: { ...prev.rt, enabled: e.target.checked },
                        }))
                      }
                      className="w-4 h-4 accent-orange-700"
                    />
                    <span className="text-xs font-bold text-stone-700">Attivo</span>
                  </label>
                </div>

                <div>
                  <label
                    htmlFor="rt-protocol-select"
                    className="block text-[11px] font-semibold text-stone-600 mb-1"
                  >
                    Modalità Invio Scontrino
                  </label>
                  <select
                    id="rt-protocol-select"
                    value={connectionsDraft.rt.protocol}
                    onChange={(e) =>
                      updateConnections((prev) => ({
                        ...prev,
                        rt: { ...prev.rt, protocol: e.target.value as RtProtocol },
                      }))
                    }
                    className="w-full h-10 px-3 rounded-lg border border-stone-300 bg-white text-xs font-semibold text-stone-900"
                  >
                    <option value="json-http">Bridge Locale HTTP / LAN (JSON)</option>
                    <option value="epson-epos-xml">Epson RT / ePOS-Print (XML LAN)</option>
                    <option value="web-serial">Porta USB / Seriale (Web Serial ESC/POS)</option>
                    <option value="system-print">Stampa Driver Sistema (USB/Stampante)</option>
                  </select>
                </div>

                {(connectionsDraft.rt.protocol === 'json-http' ||
                  connectionsDraft.rt.protocol === 'epson-epos-xml') && (
                  <div className="space-y-2">
                    <input
                      type="text"
                      value={connectionsDraft.rt.endpointUrl}
                      onChange={(e) =>
                        updateConnections((prev) => ({
                          ...prev,
                          rt: { ...prev.rt, endpointUrl: e.target.value },
                        }))
                      }
                      placeholder="http://127.0.0.1:8080/rt/scontrino"
                      className="w-full h-10 px-3 rounded-lg border border-stone-300 bg-white font-mono-num text-xs text-stone-900"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void handleTestEndpoint(
                          connectionsDraft.rt.endpointUrl,
                          'Registratore di Cassa'
                        )
                      }
                      className="h-9 px-3 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 text-xs font-bold text-stone-700"
                    >
                      Verifica Connessione RT
                    </button>
                  </div>
                )}

                {connectionsDraft.rt.protocol === 'web-serial' && (
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={!isWebSerialSupported()}
                      onClick={() =>
                        void handleConnectSerial('rt', connectionsDraft.rt.serialBaudRate)
                      }
                      className="h-9 px-3 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 disabled:opacity-50 text-xs font-bold text-stone-800 inline-flex items-center gap-1.5"
                    >
                      <Usb className="w-3.5 h-3.5" />
                      <span>
                        {isSerialRoleConnected('rt')
                          ? 'Porta RT Collegata'
                          : 'Collega Porta USB/Seriale RT'}
                      </span>
                    </button>
                    <select
                      value={connectionsDraft.rt.serialBaudRate}
                      onChange={(e) =>
                        updateConnections((prev) => ({
                          ...prev,
                          rt: { ...prev.rt, serialBaudRate: Number(e.target.value) },
                        }))
                      }
                      aria-label="Baud rate RT"
                      className="h-9 px-2 rounded-lg border border-stone-300 bg-white font-mono-num text-xs"
                    >
                      <option value={9600}>9600</option>
                      <option value={19200}>19200</option>
                      <option value={38400}>38400</option>
                      <option value={115200}>115200</option>
                    </select>
                  </div>
                )}

                <label className="flex items-center gap-2 cursor-pointer select-none pt-1">
                  <input
                    type="checkbox"
                    checked={connectionsDraft.rt.autoOpenCashDrawer}
                    onChange={(e) =>
                      updateConnections((prev) => ({
                        ...prev,
                        rt: { ...prev.rt, autoOpenCashDrawer: e.target.checked },
                      }))
                    }
                    className="w-4 h-4 accent-orange-700"
                  />
                  <span className="text-xs text-stone-700 font-medium">
                    Apri cassetto rendiresto su pagamento Contanti
                  </span>
                </label>
              </div>

              {/* Stampante Comande (Laboratorio / Cucina) */}
              <div className="rounded-xl border border-amber-200 p-4 space-y-3 bg-amber-50/40">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ChefHat className="w-4 h-4 text-amber-800" />
                    <span className="text-sm font-bold text-stone-900">
                      Stampante Comande (Laboratorio)
                    </span>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={connectionsDraft.comandaPrinter?.enabled ?? false}
                      onChange={(e) =>
                        updateConnections((prev) => ({
                          ...prev,
                          comandaPrinter: {
                            ...DEFAULT_HARDWARE_CONNECTIONS.comandaPrinter!,
                            ...(prev.comandaPrinter || {}),
                            enabled: e.target.checked,
                          },
                        }))
                      }
                      className="w-4 h-4 accent-orange-700"
                    />
                    <span className="text-xs font-bold text-stone-700">Attiva</span>
                  </label>
                </div>

                <div>
                  <label
                    htmlFor="comanda-printer-name"
                    className="block text-[11px] font-semibold text-stone-600 mb-1"
                  >
                    Nome Stampante / Reparto
                  </label>
                  <input
                    id="comanda-printer-name"
                    type="text"
                    value={connectionsDraft.comandaPrinter?.printerName ?? ''}
                    onChange={(e) =>
                      updateConnections((prev) => ({
                        ...prev,
                        comandaPrinter: {
                          ...DEFAULT_HARDWARE_CONNECTIONS.comandaPrinter!,
                          ...(prev.comandaPrinter || {}),
                          printerName: e.target.value,
                        },
                      }))
                    }
                    placeholder="Stampante Comande Laboratorio"
                    className="w-full h-10 px-3 rounded-lg border border-stone-300 bg-white text-xs font-semibold text-stone-900"
                  />
                </div>

                <div>
                  <label
                    htmlFor="comanda-protocol-select"
                    className="block text-[11px] font-semibold text-stone-600 mb-1"
                  >
                    Modalità Invio Comanda
                  </label>
                  <select
                    id="comanda-protocol-select"
                    value={connectionsDraft.comandaPrinter?.protocol ?? 'custom-p3l-lan'}
                    onChange={(e) =>
                      updateConnections((prev) => ({
                        ...prev,
                        comandaPrinter: {
                          ...DEFAULT_HARDWARE_CONNECTIONS.comandaPrinter!,
                          ...(prev.comandaPrinter || {}),
                          protocol: e.target.value as ComandaPrinterProtocol,
                        },
                      }))
                    }
                    className="w-full h-10 px-3 rounded-lg border border-stone-300 bg-white text-xs font-semibold text-stone-900"
                  >
                    <option value="custom-p3l-lan">
                      Custom P3L — LAN Diretta (IP 192.168.16.95:9100)
                    </option>
                    <option value="custom-p3l-rawbt">
                      Custom P3L — App Android RawBT (Wi-Fi 192.168.16.95:9100)
                    </option>
                    <option value="epson-epos-xml">Epson / ePOS-Print (XML LAN)</option>
                    <option value="json-http">Bridge Locale HTTP / LAN (JSON)</option>
                    <option value="web-serial">Porta USB / Seriale (Web Serial ESC/POS)</option>
                    <option value="system-print">Stampa Driver Sistema (USB/Stampante)</option>
                  </select>
                </div>

                {(connectionsDraft.comandaPrinter?.protocol === 'custom-p3l-lan' ||
                  connectionsDraft.comandaPrinter?.protocol === 'custom-p3l-rawbt') && (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-3 gap-2">
                      <div className="col-span-2">
                        <label
                          htmlFor="comanda-ip-input"
                          className="block text-[11px] font-semibold text-stone-600 mb-1"
                        >
                          Indirizzo IP Stampante
                        </label>
                        <input
                          id="comanda-ip-input"
                          type="text"
                          value={connectionsDraft.comandaPrinter?.ipAddress ?? '192.168.16.95'}
                          onChange={(e) =>
                            updateConnections((prev) => ({
                              ...prev,
                              comandaPrinter: {
                                ...DEFAULT_HARDWARE_CONNECTIONS.comandaPrinter!,
                                ...(prev.comandaPrinter || {}),
                                ipAddress: e.target.value,
                              },
                            }))
                          }
                          placeholder="192.168.16.95"
                          className="w-full h-10 px-3 rounded-lg border border-stone-300 bg-white font-mono-num text-xs text-stone-900"
                        />
                      </div>
                      <div>
                        <label
                          htmlFor="comanda-port-input"
                          className="block text-[11px] font-semibold text-stone-600 mb-1"
                        >
                          Porta TCP
                        </label>
                        <input
                          id="comanda-port-input"
                          type="number"
                          min={1}
                          max={65535}
                          value={connectionsDraft.comandaPrinter?.port ?? 9100}
                          onChange={(e) =>
                            updateConnections((prev) => ({
                              ...prev,
                              comandaPrinter: {
                                ...DEFAULT_HARDWARE_CONNECTIONS.comandaPrinter!,
                                ...(prev.comandaPrinter || {}),
                                port: Number(e.target.value) || 9100,
                              },
                            }))
                          }
                          placeholder="9100"
                          className="w-full h-10 px-3 rounded-lg border border-stone-300 bg-white font-mono-num text-xs text-stone-900"
                        />
                      </div>
                    </div>

                    {connectionsDraft.comandaPrinter?.protocol === 'custom-p3l-rawbt' ? (
                      <div className="space-y-2">
                        <p className="text-[11px] leading-relaxed text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2">
                          Su Android installa l&apos;app <strong>RawBT</strong>, imposta la stampante su{' '}
                          <strong>Rete/TCP IP {connectionsDraft.comandaPrinter?.ipAddress || '192.168.16.95'}</strong> porta{' '}
                          <strong>{connectionsDraft.comandaPrinter?.port || 9100}</strong>: funziona direttamente dal telefono su Wi-Fi locale.
                        </p>
                        <button
                          type="button"
                          onClick={() => void handleSendCustomP3lTestPrint()}
                          className="h-9 px-3 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 text-xs font-bold text-amber-900 inline-flex items-center gap-1.5"
                        >
                          <Printer className="w-3.5 h-3.5" />
                          <span>Stampa Test RawBT</span>
                        </button>
                      </div>
                    ) : (
                      <>
                        <div>
                          <label
                            htmlFor="comanda-bridge-url"
                            className="block text-[11px] font-semibold text-stone-600 mb-1"
                          >
                            Bridge Locale HTTP (opzionale, per browser in cloud HTTPS)
                          </label>
                          <input
                            id="comanda-bridge-url"
                            type="text"
                            value={connectionsDraft.comandaPrinter?.endpointUrl ?? ''}
                            onChange={(e) =>
                              updateConnections((prev) => ({
                                ...prev,
                                comandaPrinter: {
                                  ...DEFAULT_HARDWARE_CONNECTIONS.comandaPrinter!,
                                  ...(prev.comandaPrinter || {}),
                                  endpointUrl: e.target.value,
                                },
                              }))
                            }
                            placeholder="http://127.0.0.1:8081/comanda (lascia vuoto su server locale)"
                            className="w-full h-10 px-3 rounded-lg border border-stone-300 bg-white font-mono-num text-xs text-stone-900"
                          />
                        </div>

                        <label className="flex items-start gap-2 cursor-pointer select-none rounded-lg border border-amber-200 bg-white px-2.5 py-2">
                          <input
                            type="checkbox"
                            checked={connectionsDraft.comandaPrinter?.fallbackToRawBt ?? false}
                            onChange={(e) =>
                              updateConnections((prev) => ({
                                ...prev,
                                comandaPrinter: {
                                  ...DEFAULT_HARDWARE_CONNECTIONS.comandaPrinter!,
                                  ...(prev.comandaPrinter || {}),
                                  fallbackToRawBt: e.target.checked,
                                },
                              }))
                            }
                            className="w-4 h-4 mt-0.5 accent-orange-700 shrink-0"
                          />
                          <span className="text-[11px] leading-snug text-stone-700">
                            <strong className="text-stone-900">
                              Usa RawBT automaticamente se la LAN diretta non è raggiungibile
                            </strong>
                            <span className="block text-stone-500 mt-0.5">
                              Disattivato di default: stampa esclusivamente via LAN su IP {connectionsDraft.comandaPrinter?.ipAddress || '192.168.16.95'}:{connectionsDraft.comandaPrinter?.port || 9100}.
                            </span>
                          </span>
                        </label>

                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => void handleTestCustomP3l()}
                            className="h-9 px-3 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 text-xs font-bold text-stone-700"
                          >
                            Verifica Custom P3L
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleSendCustomP3lTestPrint()}
                            className="h-9 px-3 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 text-xs font-bold text-amber-900 inline-flex items-center gap-1.5"
                          >
                            <Printer className="w-3.5 h-3.5" />
                            <span>Stampa Test</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleDownloadP3lBridge}
                            className="h-9 px-3 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 text-xs font-bold text-stone-700 inline-flex items-center gap-1.5"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Bridge PC (.mjs)</span>
                          </button>
                        </div>
                      </>
                    )}
                  </div>
                )}

                {(connectionsDraft.comandaPrinter?.protocol === 'json-http' ||
                  connectionsDraft.comandaPrinter?.protocol === 'epson-epos-xml') && (
                  <div className="space-y-2">
                    <input
                      type="text"
                      value={connectionsDraft.comandaPrinter?.endpointUrl ?? ''}
                      onChange={(e) =>
                        updateConnections((prev) => ({
                          ...prev,
                          comandaPrinter: {
                            ...DEFAULT_HARDWARE_CONNECTIONS.comandaPrinter!,
                            ...(prev.comandaPrinter || {}),
                            endpointUrl: e.target.value,
                          },
                        }))
                      }
                      placeholder="http://127.0.0.1:8081/comanda"
                      className="w-full h-10 px-3 rounded-lg border border-stone-300 bg-white font-mono-num text-xs text-stone-900"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void handleTestEndpoint(
                          connectionsDraft.comandaPrinter?.endpointUrl || '',
                          'Stampante Comande'
                        )
                      }
                      className="h-9 px-3 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 text-xs font-bold text-stone-700"
                    >
                      Verifica Stampante Comande
                    </button>
                  </div>
                )}

                {connectionsDraft.comandaPrinter?.protocol === 'web-serial' && (
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      disabled={!isWebSerialSupported()}
                      onClick={() =>
                        void handleConnectSerial(
                          'comandaPrinter',
                          connectionsDraft.comandaPrinter?.serialBaudRate || 9600
                        )
                      }
                      className="h-9 px-3 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 disabled:opacity-50 text-xs font-bold text-stone-800 inline-flex items-center gap-1.5"
                    >
                      <Usb className="w-3.5 h-3.5" />
                      <span>
                        {isSerialRoleConnected('comandaPrinter')
                          ? 'Porta Comande Collegata'
                          : 'Collega Porta USB/Seriale Comande'}
                      </span>
                    </button>
                    <select
                      value={connectionsDraft.comandaPrinter?.serialBaudRate ?? 9600}
                      onChange={(e) =>
                        updateConnections((prev) => ({
                          ...prev,
                          comandaPrinter: {
                            ...DEFAULT_HARDWARE_CONNECTIONS.comandaPrinter!,
                            ...(prev.comandaPrinter || {}),
                            serialBaudRate: Number(e.target.value),
                          },
                        }))
                      }
                      aria-label="Baud rate Stampante Comande"
                      className="h-9 px-2 rounded-lg border border-stone-300 bg-white font-mono-num text-xs"
                    >
                      <option value={9600}>9600</option>
                      <option value={19200}>19200</option>
                      <option value={38400}>38400</option>
                      <option value={115200}>115200</option>
                    </select>
                  </div>
                )}

                <label className="flex items-center gap-2 cursor-pointer select-none pt-1">
                  <input
                    type="checkbox"
                    checked={connectionsDraft.comandaPrinter?.autoCut ?? true}
                    onChange={(e) =>
                      updateConnections((prev) => ({
                        ...prev,
                        comandaPrinter: {
                          ...DEFAULT_HARDWARE_CONNECTIONS.comandaPrinter!,
                          ...(prev.comandaPrinter || {}),
                          autoCut: e.target.checked,
                        },
                      }))
                    }
                    className="w-4 h-4 accent-orange-700"
                  />
                  <span className="text-xs text-stone-700 font-medium">
                    Taglio carta automatico a fine comanda
                  </span>
                </label>
              </div>

              {/* POS 1: Carta / POS */}
              <div className="rounded-xl border border-stone-200 p-4 space-y-3 bg-stone-50/60">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-stone-800" />
                    <span className="text-sm font-bold text-stone-900">
                      POS 1 — Tasto &ldquo;Carta / POS&rdquo;
                    </span>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={connectionsDraft.posBancomat.enabled}
                      onChange={(e) =>
                        updateConnections((prev) => ({
                          ...prev,
                          posBancomat: {
                            ...prev.posBancomat,
                            enabled: e.target.checked,
                          },
                        }))
                      }
                      className="w-4 h-4 accent-orange-700"
                    />
                    <span className="text-xs font-bold text-stone-700">Attivo</span>
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={connectionsDraft.posBancomat.protocol}
                    onChange={(e) =>
                      updateConnections((prev) => ({
                        ...prev,
                        posBancomat: {
                          ...prev.posBancomat,
                          protocol: e.target.value as PosProtocol,
                        },
                      }))
                    }
                    aria-label="Protocollo POS 1"
                    className="h-10 px-2.5 rounded-lg border border-stone-300 bg-white text-xs font-semibold text-stone-900"
                  >
                    <option value="json-http">HTTP / LAN (Bridge ECR)</option>
                    <option value="web-serial">USB / Seriale (ECR17)</option>
                  </select>
                  <input
                    type="text"
                    value={connectionsDraft.posBancomat.terminalId}
                    onChange={(e) =>
                      updateConnections((prev) => ({
                        ...prev,
                        posBancomat: {
                          ...prev.posBancomat,
                          terminalId: e.target.value,
                        },
                      }))
                    }
                    placeholder="ID Terminale (es. POS-1)"
                    className="h-10 px-2.5 rounded-lg border border-stone-300 bg-white font-mono-num text-xs text-stone-900"
                  />
                </div>

                {connectionsDraft.posBancomat.protocol === 'json-http' ? (
                  <div className="space-y-2">
                    <input
                      type="text"
                      value={connectionsDraft.posBancomat.endpointUrl}
                      onChange={(e) =>
                        updateConnections((prev) => ({
                          ...prev,
                          posBancomat: {
                            ...prev.posBancomat,
                            endpointUrl: e.target.value,
                          },
                        }))
                      }
                      placeholder="http://127.0.0.1:9101/pos/pagamento"
                      className="w-full h-10 px-3 rounded-lg border border-stone-300 bg-white font-mono-num text-xs text-stone-900"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void handleTestEndpoint(
                          connectionsDraft.posBancomat.endpointUrl,
                          'POS 1 (Carta / POS)'
                        )
                      }
                      className="h-9 px-3 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 text-xs font-bold text-stone-700"
                    >
                      Verifica POS 1
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={!isWebSerialSupported()}
                    onClick={() =>
                      void handleConnectSerial(
                        'posBancomat',
                        connectionsDraft.posBancomat.serialBaudRate
                      )
                    }
                    className="h-9 px-3 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 disabled:opacity-50 text-xs font-bold text-stone-800 inline-flex items-center gap-1.5"
                  >
                    <Usb className="w-3.5 h-3.5" />
                    <span>
                      {isSerialRoleConnected('posBancomat')
                        ? 'Porta POS 1 Collegata'
                        : 'Collega Porta Seriale POS 1'}
                    </span>
                  </button>
                )}
              </div>

              {/* POS 2: Carta di Credito */}
              <div className="rounded-xl border border-stone-200 p-4 space-y-3 bg-stone-50/60">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-orange-700" />
                    <span className="text-sm font-bold text-stone-900">
                      POS 2 — Tasto &ldquo;Carta di Credito&rdquo;
                    </span>
                  </div>
                  <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={connectionsDraft.posCreditCard.enabled}
                      onChange={(e) =>
                        updateConnections((prev) => ({
                          ...prev,
                          posCreditCard: {
                            ...prev.posCreditCard,
                            enabled: e.target.checked,
                          },
                        }))
                      }
                      className="w-4 h-4 accent-orange-700"
                    />
                    <span className="text-xs font-bold text-stone-700">Attivo</span>
                  </label>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={connectionsDraft.posCreditCard.protocol}
                    onChange={(e) =>
                      updateConnections((prev) => ({
                        ...prev,
                        posCreditCard: {
                          ...prev.posCreditCard,
                          protocol: e.target.value as PosProtocol,
                        },
                      }))
                    }
                    aria-label="Protocollo POS 2"
                    className="h-10 px-2.5 rounded-lg border border-stone-300 bg-white text-xs font-semibold text-stone-900"
                  >
                    <option value="json-http">HTTP / LAN (Bridge ECR)</option>
                    <option value="web-serial">USB / Seriale (ECR17)</option>
                  </select>
                  <input
                    type="text"
                    value={connectionsDraft.posCreditCard.terminalId}
                    onChange={(e) =>
                      updateConnections((prev) => ({
                        ...prev,
                        posCreditCard: {
                          ...prev.posCreditCard,
                          terminalId: e.target.value,
                        },
                      }))
                    }
                    placeholder="ID Terminale (es. POS-2)"
                    className="h-10 px-2.5 rounded-lg border border-stone-300 bg-white font-mono-num text-xs text-stone-900"
                  />
                </div>

                {connectionsDraft.posCreditCard.protocol === 'json-http' ? (
                  <div className="space-y-2">
                    <input
                      type="text"
                      value={connectionsDraft.posCreditCard.endpointUrl}
                      onChange={(e) =>
                        updateConnections((prev) => ({
                          ...prev,
                          posCreditCard: {
                            ...prev.posCreditCard,
                            endpointUrl: e.target.value,
                          },
                        }))
                      }
                      placeholder="http://127.0.0.1:9102/pos/pagamento"
                      className="w-full h-10 px-3 rounded-lg border border-stone-300 bg-white font-mono-num text-xs text-stone-900"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        void handleTestEndpoint(
                          connectionsDraft.posCreditCard.endpointUrl,
                          'POS 2 (Carta di Credito)'
                        )
                      }
                      className="h-9 px-3 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 text-xs font-bold text-stone-700"
                    >
                      Verifica POS 2
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={!isWebSerialSupported()}
                    onClick={() =>
                      void handleConnectSerial(
                        'posCreditCard',
                        connectionsDraft.posCreditCard.serialBaudRate
                      )
                    }
                    className="h-9 px-3 rounded-lg border border-stone-300 bg-white hover:bg-stone-100 disabled:opacity-50 text-xs font-bold text-stone-800 inline-flex items-center gap-1.5"
                  >
                    <Usb className="w-3.5 h-3.5" />
                    <span>
                      {isSerialRoleConnected('posCreditCard')
                        ? 'Porta POS 2 Collegata'
                        : 'Collega Porta Seriale POS 2'}
                    </span>
                  </button>
                )}
              </div>

              <button
                type="submit"
                className="w-full h-12 rounded-xl bg-orange-700 hover:bg-orange-800 text-white text-sm font-bold flex items-center justify-center gap-2 active:scale-[0.98] transition-all"
              >
                {connSavedFeedback ? (
                  <>
                    <Check className="w-4 h-4" />
                    <span>Connessioni e Stampanti Salvate</span>
                  </>
                ) : (
                  <span>Salva Connessioni e Stampanti</span>
                )}
              </button>
            </form>
          </div>
        </div>
      </div>

      {/* Add / Edit Product Modal */}
      {isFormOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-stone-950/55 backdrop-blur-xs p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="product-form-title"
        >
          <div className="w-full max-w-md bg-white rounded-2xl border border-stone-200 shadow-2xl overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4 border-b border-stone-200 bg-stone-50">
              <h2 id="product-form-title" className="text-lg font-bold text-stone-900">
                {formState.id ? 'Modifica Prodotto' : 'Nuovo Prodotto'}
              </h2>
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                aria-label="Chiudi modulo prodotto"
                className="min-w-[44px] min-h-[44px] rounded-xl flex items-center justify-center text-stone-500 hover:bg-stone-200/70"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveProduct} className="p-6 space-y-4">
              {formError && (
                <div className="px-4 py-2.5 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-700">
                  {formError}
                </div>
              )}

              <div>
                <label
                  htmlFor="prod-name-input"
                  className="block text-xs font-semibold text-stone-600 mb-1.5"
                >
                  Nome Prodotto
                </label>
                <input
                  id="prod-name-input"
                  type="text"
                  value={formState.name}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, name: e.target.value }))
                  }
                  placeholder="Es. Focaccia Olive e Rosmarino"
                  className="w-full h-12 px-4 rounded-xl border border-stone-300 text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
                />
              </div>

              <div>
                <label
                  htmlFor="prod-barcode-input"
                  className="block text-xs font-semibold text-stone-600 mb-1.5"
                >
                  Codice a Barre / EAN (opzionale)
                </label>
                <input
                  id="prod-barcode-input"
                  type="text"
                  value={formState.barcode}
                  onChange={(e) =>
                    setFormState((prev) => ({ ...prev, barcode: e.target.value }))
                  }
                  placeholder="Es. 8000500310427"
                  className="w-full h-11 px-4 rounded-xl border border-stone-300 font-mono-num text-sm text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
                />
              </div>

              <div>
                <label
                  htmlFor="prod-category-input"
                  className="block text-xs font-semibold text-stone-600 mb-1.5"
                >
                  Categoria / Cartella Articolo
                </label>
                <input
                  id="prod-category-input"
                  list="prod-categories-list"
                  type="text"
                  value={formState.category}
                  onChange={(e) =>
                    setFormState((prev) => ({
                      ...prev,
                      category: e.target.value,
                    }))
                  }
                  placeholder="Es. Pane e Lievitati"
                  className="w-full h-12 px-3.5 rounded-xl border border-stone-300 bg-white text-sm font-medium text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
                />
                <datalist id="prod-categories-list">
                  {categoryList.map((cat) => (
                    <option key={cat} value={cat} />
                  ))}
                </datalist>
              </div>

              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <span className="block text-xs font-semibold text-stone-600 mb-1.5">
                    Unità
                  </span>
                  <div className="grid grid-cols-2 gap-1 p-1 bg-stone-100 rounded-xl">
                    <button
                      type="button"
                      onClick={() => setFormState((prev) => ({ ...prev, unit: 'kg' }))}
                      className={`h-10 rounded-lg text-xs font-bold transition-all ${
                        formState.unit === 'kg'
                          ? 'bg-white text-stone-900 shadow-xs'
                          : 'text-stone-600'
                      }`}
                    >
                      kg
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormState((prev) => ({ ...prev, unit: 'pz' }))}
                      className={`h-10 rounded-lg text-xs font-bold transition-all ${
                        formState.unit === 'pz'
                          ? 'bg-white text-stone-900 shadow-xs'
                          : 'text-stone-600'
                      }`}
                    >
                      pz
                    </button>
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="prod-price-input"
                    className="block text-xs font-semibold text-stone-600 mb-1.5"
                  >
                    Prezzo (€)
                  </label>
                  <input
                    id="prod-price-input"
                    type="text"
                    inputMode="decimal"
                    value={formState.price}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, price: e.target.value }))
                    }
                    placeholder="0.00"
                    className="w-full h-12 px-3 rounded-xl border border-stone-300 font-mono-num text-base font-bold text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
                  />
                </div>

                <div>
                  <label
                    htmlFor="prod-stock-input"
                    className="block text-xs font-semibold text-stone-600 mb-1.5"
                  >
                    Giacenza
                  </label>
                  <input
                    id="prod-stock-input"
                    type="text"
                    inputMode="decimal"
                    value={formState.stock}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, stock: e.target.value }))
                    }
                    placeholder="0"
                    className="w-full h-12 px-3 rounded-xl border border-stone-300 font-mono-num text-base font-bold text-stone-900 focus:outline-none focus:ring-2 focus:ring-orange-600"
                  />
                </div>
              </div>

              {storeSettings.vatMode === 'ventilata' ? (
                <div className="px-3.5 py-2.5 rounded-xl bg-stone-50 border border-stone-200 text-xs text-stone-600">
                  Aliquota: <strong className="text-stone-900">IVA Ventilata (VI)</strong>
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
                        onClick={() => setFormState((prev) => ({ ...prev, vatRate: rate }))}
                        className={`h-12 rounded-xl border text-sm font-bold font-mono-num transition-all ${
                          formState.vatRate === rate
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

              <div className="flex items-center justify-between pt-2">
                <label className="flex items-center gap-2.5 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={formState.active}
                    onChange={(e) =>
                      setFormState((prev) => ({ ...prev, active: e.target.checked }))
                    }
                    className="w-5 h-5 rounded accent-orange-700"
                  />
                  <span className="text-sm font-semibold text-stone-700">
                    Visibile in Cassa
                  </span>
                </label>
              </div>

              <div className="flex items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsFormOpen(false)}
                  className="h-12 px-5 rounded-xl border border-stone-300 bg-white hover:bg-stone-50 text-stone-700 font-semibold"
                >
                  Annulla
                </button>
                <button
                  type="submit"
                  className="flex-1 h-12 rounded-xl bg-orange-700 hover:bg-orange-800 text-white font-bold active:scale-[0.98] transition-all"
                >
                  {formState.id ? 'Salva Modifiche' : 'Aggiungi Prodotto'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
