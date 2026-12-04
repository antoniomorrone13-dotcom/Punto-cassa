import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowUpDown,
  Banknote,
  Calculator,
  Check,
  ChefHat,
  CreditCard,
  ExternalLink,
  Folder,
  FolderOpen,
  Loader2,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  Minus,
  Percent,
  Plus,
  Scale,
  Search,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import {
  AutoBarcodeScanner,
  BarcodeResolveOutcome,
} from './components/AutoBarcodeScanner';
import { BarcodeRegisterModal } from './components/BarcodeRegisterModal';
import { CashMovementModal } from './components/CashMovementModal';
import { CashOpeningModal } from './components/CashOpeningModal';
import { CashPaymentModal } from './components/CashPaymentModal';
import { ComandaModal } from './components/ComandaModal';
import { CustomPriceKeypadModal } from './components/CustomPriceKeypadModal';
import { DiscountModal } from './components/DiscountModal';
import { HistoryClosureView } from './components/HistoryClosureView';
import { InlinePriceKeypad } from './components/InlinePriceKeypad';
import { MultiplyProductModal } from './components/MultiplyProductModal';
import { NoteModal } from './components/NoteModal';
import {
  PaymentDispatchModal,
  PendingDispatchJob,
} from './components/PaymentDispatchModal';
import { ProductQuickEditModal } from './components/ProductQuickEditModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ReceiptDetailModal } from './components/ReceiptDetailModal';
import { SettingsView } from './components/SettingsView';
import { WeightKeypadModal } from './components/WeightKeypadModal';
import {
  CATEGORIES,
  DEFAULT_HARDWARE_CONNECTIONS,
  DEFAULT_STORE_SETTINGS,
} from './data/initialProducts';
import { formatSupabaseError, supabase } from './lib/supabase';
import { computeActiveCashSessionSummary } from './services/cashSessionStorage';
import { sendComandaToPrinter, verifyRawBtSwitch } from './services/hardwareBridge';
import {
  closeCashSessionInSupabase,
  completeSaleInSupabase,
  createProductInSupabase,
  deleteProductInSupabase,
  fetchCashSessionsFromSupabase,
  fetchMovementsAndReceiptsFromSupabase,
  fetchProductsFromSupabase,
  findComandaByBarcodeInSupabase,
  openCashSessionInSupabase,
  recordDrawerMovementInSupabase,
  seedDefaultProductsInSupabase,
  updateProductInSupabase,
  voidSaleInSupabase,
} from './services/supabasePosService';
import {
  CartItem,
  CashMovement,
  CashMovementType,
  CashSession,
  Category,
  DiscountConfig,
  LoadedComanda,
  PaymentMethod,
  Product,
  Receipt,
  StoreSettings,
  VatRate,
} from './types/pos';
import {
  calculateLineTotal,
  calculateReceiptTotals,
  formatCurrency,
  formatWeightOrQty,
  getLocalDateKey,
  isSameLocalDate,
  roundCurrency,
} from './utils/posCalculations';

const STORAGE_KEYS = {
  cart: 'fornobanco_cart_v1',
  discount: 'fornobanco_discount_v1',
  settings: 'fornobanco_settings_v1',
};

function loadArrayFromStorage<T>(key: string, fallback: T[]): T[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : fallback;
  } catch {
    return fallback;
  }
}

function loadObjectFromStorage<T extends object>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as T)
      : fallback;
  } catch {
    return fallback;
  }
}

function safeSaveToStorage(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota or restricted iframe errors
  }
}

type ActiveTab = 'cassa' | 'storico' | 'impostazioni';

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('cassa');

  // Cash register opening/closing session state backed by live Supabase sessioni_cassa + movimenti_cassa
  const [openSession, setOpenSession] = useState<CashSession | null>(null);
  const [closedSessions, setClosedSessions] = useState<CashSession[]>([]);
  const [supabaseMovements, setSupabaseMovements] = useState<CashMovement[]>([]);
  const [dataLoading, setDataLoading] = useState<boolean>(true);
  const [sessionActionPending, setSessionActionPending] =
    useState<boolean>(false);
  const [supabaseError, setSupabaseError] = useState<string | null>(null);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [isOpeningModalRequested, setIsOpeningModalRequested] =
    useState<boolean>(false);
  const [isMovementModalOpen, setIsMovementModalOpen] =
    useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  useEffect(() => {
    const syncFullscreen = () => {
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
      };
      setIsFullscreen(Boolean(doc.fullscreenElement || doc.webkitFullscreenElement));
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    document.addEventListener('webkitfullscreenchange', syncFullscreen);
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
      document.removeEventListener('webkitfullscreenchange', syncFullscreen);
    };
  }, []);

  const handleToggleFullscreen = async () => {
    try {
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
        webkitExitFullscreen?: () => Promise<void>;
      };
      const el = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void>;
      };
      if (doc.fullscreenElement || doc.webkitFullscreenElement) {
        if (doc.exitFullscreen) {
          await doc.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      } else if (el.requestFullscreen) {
        await el.requestFullscreen();
      } else if (el.webkitRequestFullscreen) {
        await el.webkitRequestFullscreen();
      }
    } catch {
      // ignore if blocked by embedded preview iframe
    }
  };

  // Live Supabase states
  const [products, setProducts] = useState<Product[]>([]);
  const [receipts, setReceipts] = useState<Receipt[]>([]);

  const [cart, setCart] = useState<CartItem[]>(() =>
    loadArrayFromStorage<CartItem>(STORAGE_KEYS.cart, []).map((item) => ({
      ...item,
      notes: Array.isArray(item.notes) ? item.notes : [],
    }))
  );
  const [discount, setDiscount] = useState<DiscountConfig | null>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.discount);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (
        parsed !== null &&
        typeof parsed === 'object' &&
        (parsed.type === 'percent' || parsed.type === 'fixed') &&
        typeof parsed.value === 'number'
      ) {
        return parsed as DiscountConfig;
      }
      return null;
    } catch {
      return null;
    }
  });
  const [storeSettings, setStoreSettings] = useState<StoreSettings>(() => {
    const saved = loadObjectFromStorage<Partial<StoreSettings>>(
      STORAGE_KEYS.settings,
      DEFAULT_STORE_SETTINGS
    );
    const storeName =
      !saved.storeName || saved.storeName === 'Forno & Banco'
        ? DEFAULT_STORE_SETTINGS.storeName
        : saved.storeName;
    const address =
      !saved.address || saved.address === 'Via Roma 42, 20121 Milano'
        ? DEFAULT_STORE_SETTINGS.address
        : saved.address;
    const vatNumber =
      !saved.vatNumber || saved.vatNumber === 'P.IVA 08452910964'
        ? DEFAULT_STORE_SETTINGS.vatNumber
        : saved.vatNumber;
    const phone =
      !saved.phone || saved.phone === '☎️ 3287212060'
        ? DEFAULT_STORE_SETTINGS.phone
        : saved.phone;

    return {
      ...DEFAULT_STORE_SETTINGS,
      ...saved,
      storeName,
      address,
      vatNumber,
      phone,
      vatMode: saved.vatMode || DEFAULT_STORE_SETTINGS.vatMode,
      ventilationPurchases: {
        ...DEFAULT_STORE_SETTINGS.ventilationPurchases,
        ...(saved.ventilationPurchases || {}),
      },
      connections: {
        rt: {
          ...DEFAULT_HARDWARE_CONNECTIONS.rt,
          ...(saved.connections?.rt || {}),
        },
        comandaPrinter: (() => {
          const savedCmd = saved.connections?.comandaPrinter;
          const migrationKey = 'panificio_p3l_lan_only_v1';
          let needsLanOnlyMigration = false;
          try {
            if (localStorage.getItem(migrationKey) !== '1') {
              localStorage.setItem(migrationKey, '1');
              needsLanOnlyMigration = true;
            }
          } catch {
            needsLanOnlyMigration = false;
          }
          if (needsLanOnlyMigration || !savedCmd) {
            return {
              ...DEFAULT_HARDWARE_CONNECTIONS.comandaPrinter!,
              enabled: true,
              protocol: 'custom-p3l-lan',
              ipAddress: '192.168.16.95',
              port: 9100,
              fallbackToRawBt: false,
            };
          }
          return {
            ...DEFAULT_HARDWARE_CONNECTIONS.comandaPrinter!,
            ...savedCmd,
            ipAddress: savedCmd.ipAddress || '192.168.16.95',
            port: savedCmd.port || 9100,
          };
        })(),
        posBancomat: {
          ...DEFAULT_HARDWARE_CONNECTIONS.posBancomat,
          ...(saved.connections?.posBancomat || {}),
        },
        posCreditCard: {
          ...DEFAULT_HARDWARE_CONNECTIONS.posCreditCard,
          ...(saved.connections?.posCreditCard || {}),
        },
      },
    };
  });

  useEffect(() => {
    safeSaveToStorage(STORAGE_KEYS.cart, cart);
  }, [cart]);

  useEffect(() => {
    safeSaveToStorage(STORAGE_KEYS.discount, discount);
  }, [discount]);

  useEffect(() => {
    safeSaveToStorage(STORAGE_KEYS.settings, storeSettings);
  }, [storeSettings]);

  // Catalog filters (null = vista Cartelle, Category = sottocartella aperta)
  const [selectedCategory, setSelectedCategory] = useState<Category | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [mobileCartOpen, setMobileCartOpen] = useState<boolean>(false);

  // Modals state
  const [weighingProduct, setWeighingProduct] = useState<Product | null>(null);
  const [editingWeightLineId, setEditingWeightLineId] = useState<string | null>(null);
  const [noteEditingItem, setNoteEditingItem] = useState<CartItem | null>(null);
  const [isDiscountOpen, setIsDiscountOpen] = useState<boolean>(false);
  const [isCashOpen, setIsCashOpen] = useState<boolean>(false);
  const [isComandaOpen, setIsComandaOpen] = useState<boolean>(false);
  const [comandaPrinting, setComandaPrinting] = useState<boolean>(false);
  const [comandaToast, setComandaToast] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);
  const [comandaModalInitialFeedback, setComandaModalInitialFeedback] = useState<{
    ok: boolean;
    text: string;
    showFallbacks?: boolean;
  } | null>(null);
  const [isCustomPriceOpen, setIsCustomPriceOpen] = useState<boolean>(false);
  const [pendingRegisterBarcode, setPendingRegisterBarcode] = useState<string | null>(
    null
  );
  const [quickEditingProduct, setQuickEditingProduct] = useState<Product | null>(null);
  const [pendingMultiplier, setPendingMultiplier] = useState<number | null>(null);
  const [multiplyModalMultiplier, setMultiplyModalMultiplier] = useState<number | null>(
    null
  );
  const [pendingDispatchJob, setPendingDispatchJob] =
    useState<PendingDispatchJob | null>(null);
  const [activeReceiptModal, setActiveReceiptModal] = useState<{
    receipt: Receipt;
    justCompleted: boolean;
  } | null>(null);
  const [loadedComandeMeta, setLoadedComandeMeta] = useState<
    Record<
      string,
      Pick<
        LoadedComanda,
        'orderId' | 'orderNumber' | 'tableNumber' | 'deliveryMode' | 'customerName'
      >
    >
  >({});

  const cartRef = useRef<CartItem[]>(cart);
  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);

  // Long-press gesture refs for quick product editing
  const longPressTimerRef = useRef<number | null>(null);
  const longPressTriggeredRef = useRef<boolean>(false);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current !== null) {
        window.clearTimeout(longPressTimerRef.current);
      }
    };
  }, []);

  const isRefreshingRef = useRef(false);

  const refreshSupabaseData = useCallback(
    async (silent = false) => {
      if (isRefreshingRef.current && silent) {
        return;
      }
      isRefreshingRef.current = true;
      if (!silent) {
        setDataLoading(true);
      }
      try {
        const [initialProducts, sessionsState] = await Promise.all([
          fetchProductsFromSupabase(),
          fetchCashSessionsFromSupabase(),
        ]);
        let loadedProducts = initialProducts;
        if (loadedProducts.length === 0) {
          let alreadySeeded = false;
          try {
            alreadySeeded =
              localStorage.getItem('panificio_seeded_prodotti_v1') === '1';
          } catch {
            alreadySeeded = false;
          }
          if (!alreadySeeded) {
            try {
              localStorage.setItem('panificio_seeded_prodotti_v1', '1');
            } catch {
              // ignore storage errors
            }
            loadedProducts = await seedDefaultProductsInSupabase();
          }
        }
        setProducts(loadedProducts);
        setOpenSession(sessionsState.openSession);
        setClosedSessions(sessionsState.closedSessions);
        const { movements, receipts: loadedReceipts } =
          await fetchMovementsAndReceiptsFromSupabase(
            loadedProducts,
            storeSettings
          );
        setSupabaseMovements(movements);
        setReceipts(loadedReceipts);
        setSupabaseError(null);
      } catch (error) {
        setSupabaseError(
          formatSupabaseError(
            error,
            'Impossibile sincronizzare i dati con Supabase.'
          )
        );
      } finally {
        isRefreshingRef.current = false;
        if (!silent) {
          setDataLoading(false);
        }
      }
    },
    [storeSettings]
  );

  useEffect(() => {
    void refreshSupabaseData(false);
  }, [refreshSupabaseData]);

  // Real-time Supabase subscriptions + focus/visibility/periodic sync to align receipts across all apps
  useEffect(() => {
    const client = supabase;
    if (!client) return;
    let debounceTimer: number | null = null;
    const scheduleRefresh = () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        void refreshSupabaseData(true);
      }, 150);
    };

    const channel = client
      .channel('pos-realtime-sync')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'prodotti' },
        scheduleRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'movimenti_cassa' },
        scheduleRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'dettagli_vendita' },
        scheduleRefresh
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'sessioni_cassa' },
        scheduleRefresh
      )
      .subscribe();

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        void refreshSupabaseData(true);
      }
    };
    const handleOnline = () => {
      void refreshSupabaseData(true);
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    window.addEventListener('online', handleOnline);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshSupabaseData(true);
      }
    }, 10000);

    return () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      window.clearInterval(intervalId);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      window.removeEventListener('online', handleOnline);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      void client.removeChannel(channel);
    };
  }, [refreshSupabaseData]);

  useEffect(() => {
    if (activeTab === 'storico' || activeTab === 'cassa') {
      void refreshSupabaseData(true);
    }
  }, [activeTab, refreshSupabaseData]);

  const activeCashSession = useMemo(
    () => computeActiveCashSessionSummary(openSession, supabaseMovements),
    [openSession, supabaseMovements]
  );

  const shouldForceOpenModal =
    !dataLoading &&
    !activeCashSession &&
    (activeTab === 'cassa' || isOpeningModalRequested);

  const isAnyModalOpen = Boolean(
    weighingProduct ||
      noteEditingItem ||
      isDiscountOpen ||
      isCashOpen ||
      isComandaOpen ||
      isCustomPriceOpen ||
      pendingRegisterBarcode ||
      quickEditingProduct ||
      multiplyModalMultiplier !== null ||
      pendingDispatchJob ||
      activeReceiptModal ||
      shouldForceOpenModal ||
      isMovementModalOpen
  );

  const todayKey = getLocalDateKey();

  const todayReceipts = useMemo(
    () => receipts.filter((r) => isSameLocalDate(r.timestamp, todayKey)),
    [receipts, todayKey]
  );

  const todayValidTotal = useMemo(
    () =>
      roundCurrency(
        todayReceipts
          .filter((r) => r.status === 'completed')
          .reduce((acc, r) => acc + r.totalGross, 0)
      ),
    [todayReceipts]
  );

  const nextProgressiveNumber = useMemo(() => {
    if (todayReceipts.length === 0) return 1;
    return Math.max(...todayReceipts.map((r) => r.progressiveNumber)) + 1;
  }, [todayReceipts]);

  const catalogCategories = useMemo(() => {
    const dynamic = Array.from(
      new Set(
        products
          .filter((p) => p.active)
          .map((p) => p.category)
          .filter(Boolean)
      )
    );
    return dynamic.length > 0 ? dynamic : CATEGORIES;
  }, [products]);

  const folderSummaries = useMemo(() => {
    return catalogCategories.map((cat) => {
      const items = products.filter((p) => p.active && p.category === cat);
      return {
        category: cat,
        count: items.length,
        preview: items
          .slice(0, 3)
          .map((i) => i.name)
          .join(', '),
      };
    });
  }, [catalogCategories, products]);

  const isSearching = searchQuery.trim().length > 0;

  const visibleProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      if (!p.active) return false;
      if (q) {
        return (
          p.name.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          (p.barcode && p.barcode.toLowerCase().includes(q))
        );
      }
      return selectedCategory !== null && p.category === selectedCategory;
    });
  }, [products, selectedCategory, searchQuery]);

  const isVentilated = storeSettings.vatMode === 'ventilata';

  const totals = useMemo(
    () =>
      calculateReceiptTotals(
        cart,
        discount,
        storeSettings.vatMode,
        storeSettings.ventilationPurchases
      ),
    [cart, discount, storeSettings.vatMode, storeSettings.ventilationPurchases]
  );

  const addPieceLineToCart = (
    productId: string,
    name: string,
    category: Category,
    unitPrice: number,
    vatRate: VatRate,
    qtyToAdd: number
  ) => {
    setCart((prev) => {
      const existingIndex = prev.findIndex(
        (item) =>
          item.unit === 'pz' &&
          item.productId === productId &&
          item.name === name &&
          item.unitPrice === unitPrice
      );
      if (existingIndex !== -1) {
        const updated = [...prev];
        updated[existingIndex] = {
          ...updated[existingIndex],
          quantityOrGrams: updated[existingIndex].quantityOrGrams + qtyToAdd,
        };
        return updated;
      }
      return [
        ...prev,
        {
          lineId: `${productId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          productId,
          name,
          category,
          unit: 'pz',
          unitPrice,
          vatRate,
          quantityOrGrams: qtyToAdd,
          notes: [],
        },
      ];
    });
  };

  // Multiply a stored product by a user-entered number from keypad
  const handleMultiplyStoredProduct = (product: Product, multiplier: number) => {
    const safeMultiplier = multiplier > 0 ? multiplier : 1;

    if (product.unit === 'kg') {
      const grams = Math.max(1, Math.round(safeMultiplier * 1000));
      setCart((prev) => [
        ...prev,
        {
          lineId: `${product.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          productId: product.id,
          name: product.name,
          category: product.category,
          unit: 'kg',
          unitPrice: product.price,
          vatRate: product.vatRate,
          quantityOrGrams: grams,
          notes: [],
        },
      ]);
      return;
    }

    if (Number.isInteger(safeMultiplier) && safeMultiplier >= 1) {
      addPieceLineToCart(
        product.id,
        product.name,
        product.category,
        product.price,
        product.vatRate,
        safeMultiplier
      );
    } else {
      const label = `${product.name} (${safeMultiplier.toLocaleString('it-IT')} ×)`;
      const totalUnit = roundCurrency(product.price * safeMultiplier);
      addPieceLineToCart(
        `${product.id}-mult`,
        label,
        product.category,
        totalUnit,
        product.vatRate,
        1
      );
    }
  };

  // Add product click handler
  const handleProductClick = (product: Product) => {
    if (!activeCashSession) {
      setIsOpeningModalRequested(true);
      return;
    }

    if (pendingMultiplier !== null) {
      handleMultiplyStoredProduct(product, pendingMultiplier);
      setPendingMultiplier(null);
      return;
    }

    if (product.unit === 'kg') {
      setEditingWeightLineId(null);
      setWeighingProduct(product);
      return;
    }

    // Unit === 'pz': sum pieces of the same article on the same row
    addPieceLineToCart(
      product.id,
      product.name,
      product.category,
      product.price,
      product.vatRate,
      1
    );
  };

  // Long-press handlers for editing product name, photo, and price
  const clearLongPressTimer = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pointerStartRef.current = null;
  };

  const handleProductPointerDown = (
    e: React.PointerEvent<HTMLButtonElement>,
    product: Product
  ) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    clearLongPressTimer();
    longPressTriggeredRef.current = false;
    pointerStartRef.current = { x: e.clientX, y: e.clientY };

    longPressTimerRef.current = window.setTimeout(() => {
      longPressTriggeredRef.current = true;
      longPressTimerRef.current = null;
      pointerStartRef.current = null;
      setQuickEditingProduct(product);
    }, 550);
  };

  const handleProductPointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!pointerStartRef.current) return;
    const dx = e.clientX - pointerStartRef.current.x;
    const dy = e.clientY - pointerStartRef.current.y;
    if (Math.hypot(dx, dy) > 10) {
      clearLongPressTimer();
    }
  };

  // Confirm weight from keypad modal
  const handleConfirmWeight = (grams: number) => {
    if (!weighingProduct) return;

    if (editingWeightLineId) {
      setCart((prev) =>
        prev.map((item) =>
          item.lineId === editingWeightLineId
            ? { ...item, quantityOrGrams: grams }
            : item
        )
      );
    } else {
      setCart((prev) => [
        ...prev,
        {
          lineId: `${weighingProduct.id}-${Date.now()}-${Math.random()
            .toString(36)
            .slice(2, 6)}`,
          productId: weighingProduct.id,
          name: weighingProduct.name,
          category: weighingProduct.category,
          unit: 'kg',
          unitPrice: weighingProduct.price,
          vatRate: weighingProduct.vatRate,
          quantityOrGrams: grams,
          notes: [],
        },
      ]);
    }

    setWeighingProduct(null);
    setEditingWeightLineId(null);
  };

  const handleEditCartLineWeight = (item: CartItem) => {
    const product = products.find((p) => p.id === item.productId) || {
      id: item.productId,
      name: item.name,
      category: item.category,
      unit: item.unit,
      price: item.unitPrice,
      vatRate: item.vatRate,
      active: true,
    };
    setEditingWeightLineId(item.lineId);
    setWeighingProduct(product);
  };

  const handleAdjustPieceQty = (lineId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((item) =>
          item.lineId === lineId
            ? { ...item, quantityOrGrams: item.quantityOrGrams + delta }
            : item
        )
        .filter((item) => item.quantityOrGrams > 0)
    );
  };

  const handleRemoveLine = (lineId: string) => {
    setCart((prev) => prev.filter((item) => item.lineId !== lineId));
  };

  const handleSaveNotes = (lineId: string, notes: string[]) => {
    setCart((prev) =>
      prev.map((item) => (item.lineId === lineId ? { ...item, notes } : item))
    );
    setNoteEditingItem(null);
  };

  const handleClearCart = () => {
    setCart([]);
    setDiscount(null);
    setLoadedComandeMeta({});
  };

  const handleAddCustomPriceItem = (payload: {
    name: string;
    category: Category;
    price: number;
    vatRate: VatRate;
    quantity: number;
  }) => {
    if (!activeCashSession) {
      setIsCustomPriceOpen(false);
      setIsOpeningModalRequested(true);
      return;
    }
    const customProductId = `custom-${payload.category}-${payload.vatRate}`;
    setCart((prev) => {
      const existingIndex = prev.findIndex(
        (item) =>
          item.unit === 'pz' &&
          item.productId === customProductId &&
          item.name === payload.name &&
          item.unitPrice === payload.price
      );
      if (existingIndex !== -1) {
        const updated = [...prev];
        updated[existingIndex] = {
          ...updated[existingIndex],
          quantityOrGrams:
            updated[existingIndex].quantityOrGrams + payload.quantity,
        };
        return updated;
      }
      return [
        ...prev,
        {
          lineId: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          productId: customProductId,
          name: payload.name,
          category: payload.category,
          unit: 'pz',
          unitPrice: payload.price,
          vatRate: payload.vatRate,
          quantityOrGrams: payload.quantity,
          notes: [],
        },
      ];
    });
    setIsCustomPriceOpen(false);
  };

  const activeConnections = storeSettings.connections || DEFAULT_HARDWARE_CONNECTIONS;

  useEffect(() => {
    if (!comandaToast?.ok) return;
    const timer = window.setTimeout(() => {
      setComandaToast(null);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [comandaToast]);

  const handleDirectComandaPrint = async () => {
    if (cart.length === 0 || comandaPrinting) return;
    const printer = activeConnections.comandaPrinter;

    // If printer is not configured or uses OS print dialog, open the slip modal directly.
    if (!printer?.enabled || printer.protocol === 'system-print') {
      setComandaModalInitialFeedback(null);
      setIsComandaOpen(true);
      return;
    }

    setComandaPrinting(true);
    setComandaToast(null);
    const res = await sendComandaToPrinter(printer, {
      items: cart,
      progressiveNumber: nextProgressiveNumber,
      storeSettings,
    });
    setComandaPrinting(false);

    if (res.ok) {
      if (res.rawBtIntentLaunched) {
        const switched = await verifyRawBtSwitch(700);
        if (!switched) {
          const target = `${printer.ipAddress || '192.168.16.95'}:${printer.port || 9100}`;
          setComandaModalInitialFeedback({
            ok: false,
            text: `LAN diretta non raggiungibile e app RawBT non avviata automaticamente su questo dispositivo. Installa RawBT (impostato su ${target}) oppure usa "Stampa Sistema" qui sotto.`,
            showFallbacks: true,
          });
          setIsComandaOpen(true);
          return;
        }
      }
      setComandaToast({ ok: true, text: res.message });
      return;
    }

    const isLanOnly =
      printer.protocol === 'custom-p3l-lan' && printer.fallbackToRawBt !== true;
    setComandaModalInitialFeedback({
      ok: false,
      text: res.message,
      showFallbacks: !isLanOnly && Boolean(res.needsLocalBridge),
    });
    setIsComandaOpen(true);
  };

  const handleOpenCashSession = async (fondoIniziale: number) => {
    setSessionActionPending(true);
    setSupabaseError(null);
    try {
      const opened = await openCashSessionInSupabase(fondoIniziale);
      setOpenSession(opened);
      setIsOpeningModalRequested(false);
      await refreshSupabaseData(true);
    } catch (error) {
      setSupabaseError(
        formatSupabaseError(error, 'Errore apertura cassa su Supabase.')
      );
    } finally {
      setSessionActionPending(false);
    }
  };

  const handleRecordDrawerMovement = async (payload: {
    tipo: Extract<CashMovementType, 'entrata' | 'uscita'>;
    metodoPagamento: PaymentMethod;
    importo: number;
    descrizione: string;
  }) => {
    if (!activeCashSession) return;
    setSessionActionPending(true);
    setSupabaseError(null);
    try {
      await recordDrawerMovementInSupabase({
        ...payload,
        sessioneId: activeCashSession.session.id,
      });
      await refreshSupabaseData(true);
      setIsMovementModalOpen(false);
    } catch (error) {
      setSupabaseError(
        formatSupabaseError(error, 'Errore nella registrazione del movimento.')
      );
      throw error;
    } finally {
      setSessionActionPending(false);
    }
  };

  const handleCloseCashSession = async (
    sessionId: string,
    totaleContantiContati: number,
    noteChiusura: string
  ) => {
    if (!activeCashSession || activeCashSession.session.id !== sessionId) {
      return;
    }
    setSessionActionPending(true);
    setSupabaseError(null);
    try {
      const closedRecord = await closeCashSessionInSupabase({
        sessionId,
        totaleContantiAtteso: activeCashSession.totaleContantiAtteso,
        totaleContantiContati,
        totaleCarta: activeCashSession.totaleCarta,
        noteChiusura,
      });
      setOpenSession(null);
      setClosedSessions((prev) => [closedRecord, ...prev]);
      await refreshSupabaseData(true);
    } catch (error) {
      setSupabaseError(
        formatSupabaseError(error, 'Impossibile chiudere la cassa su Supabase.')
      );
      throw error;
    } finally {
      setSessionActionPending(false);
    }
  };

  const knownProductIds = useMemo(
    () => new Set(products.map((p) => p.id)),
    [products]
  );

  const commitCompletedReceipt = async (completedReceipt: Receipt) => {
    setSessionActionPending(true);
    setSupabaseError(null);
    setCheckoutError(null);
    try {
      const { savedReceipt } = await completeSaleInSupabase(
        completedReceipt,
        knownProductIds,
        activeCashSession?.session.id ?? null
      );
      setCart([]);
      setDiscount(null);
      setLoadedComandeMeta({});
      setIsCashOpen(false);
      setMobileCartOpen(false);
      setPendingDispatchJob(null);
      setActiveReceiptModal({ receipt: savedReceipt, justCompleted: true });
      await refreshSupabaseData(true);
    } catch (error) {
      setPendingDispatchJob(null);
      setIsCashOpen(false);
      setSupabaseError(
        formatSupabaseError(
          error,
          'Impossibile salvare la vendita su Supabase. Lo scontrino è rimasto aperto.'
        )
      );
    } finally {
      setSessionActionPending(false);
    }
  };

  // Finalize checkout (requires open cash session and ALWAYS verifies POS & RT connections before closing receipt)
  const finalizeReceipt = (
    paymentMethod: PaymentMethod,
    cashReceived?: number,
    changeGiven?: number
  ) => {
    if (cart.length === 0) return;

    if (!activeCashSession) {
      setIsCashOpen(false);
      setIsOpeningModalRequested(true);
      return;
    }

    setCheckoutError(null);

    const newReceipt: Receipt = {
      id: `rec-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      progressiveNumber: nextProgressiveNumber,
      timestamp: new Date().toISOString(),
      items: cart,
      subtotalGross: totals.subtotalGross,
      discountAmount: totals.discountAmount,
      discountLabel: totals.discountLabel,
      totalGross: totals.totalGross,
      vatMode: storeSettings.vatMode,
      vatBreakdown: totals.vatBreakdown,
      paymentMethod,
      cashReceived,
      changeGiven,
      status: 'completed',
    };

    setIsCashOpen(false);
    setPendingDispatchJob({
      paymentMethod,
      receiptDraft: newReceipt,
    });
  };

  // Void receipt from history (inserts compensating uscita and restores giacenza on Supabase)
  const handleVoidReceipt = async (receiptId: string) => {
    const target = receipts.find((r) => r.id === receiptId);
    if (!target || target.status === 'voided') return;
    setSupabaseError(null);
    try {
      await voidSaleInSupabase(
        target,
        knownProductIds,
        activeCashSession?.session.id ?? null
      );
      await refreshSupabaseData(true);
    } catch (error) {
      setSupabaseError(
        formatSupabaseError(
          error,
          "Impossibile registrare l'annullo su Supabase."
        )
      );
    }
  };

  // Product CRUD synced with Supabase tabella prodotti
  const handleAddProduct = async (
    newProd: Omit<Product, 'id'>
  ): Promise<Product | null> => {
    setSupabaseError(null);
    try {
      const created = await createProductInSupabase(newProd);
      setProducts((prev) =>
        [...prev, created].sort((a, b) => a.name.localeCompare(b.name))
      );
      return created;
    } catch (error) {
      setSupabaseError(
        formatSupabaseError(error, 'Impossibile aggiungere il prodotto su Supabase.')
      );
      return null;
    }
  };

  const handleSaveScannedProduct = async (
    newProd: Omit<Product, 'id'>,
    addToCartAfterSave: boolean
  ) => {
    const created = await handleAddProduct(newProd);
    setPendingRegisterBarcode(null);
    if (created && addToCartAfterSave) {
      handleProductClick(created);
    }
  };

  const handleUpdateProduct = async (updated: Product) => {
    setSupabaseError(null);
    try {
      const saved = await updateProductInSupabase(updated);
      setProducts((prev) => prev.map((p) => (p.id === saved.id ? saved : p)));
    } catch (error) {
      setSupabaseError(
        formatSupabaseError(error, 'Impossibile aggiornare il prodotto su Supabase.')
      );
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    setSupabaseError(null);
    try {
      await deleteProductInSupabase(productId);
      setProducts((prev) => prev.filter((p) => p.id !== productId));
    } catch (error) {
      setSupabaseError(
        formatSupabaseError(error, 'Impossibile eliminare il prodotto su Supabase.')
      );
    }
  };

  const handleSeedDefaultProducts = async () => {
    setSupabaseError(null);
    setDataLoading(true);
    try {
      const seeded = await seedDefaultProductsInSupabase();
      try {
        localStorage.setItem('panificio_seeded_prodotti_v1', '1');
      } catch {
        // ignore storage errors
      }
      setProducts(seeded);
    } catch (error) {
      setSupabaseError(
        formatSupabaseError(
          error,
          'Impossibile caricare il listino predefinito su Supabase.'
        )
      );
    } finally {
      setDataLoading(false);
    }
  };

  const editingInitialGrams = editingWeightLineId
    ? cart.find((i) => i.lineId === editingWeightLineId)?.quantityOrGrams
    : undefined;

  const handleResolveUnknownBarcode = useCallback(
    async (code: string): Promise<BarcodeResolveOutcome> => {
      if (!activeCashSession) {
        setIsOpeningModalRequested(true);
        return {
          handled: true,
          feedbackType: 'unknown',
          title: 'Cassa chiusa',
          subtitle: 'Apri la cassa prima di caricare la comanda',
          openRegisterModal: false,
        };
      }

      try {
        const comanda = await findComandaByBarcodeInSupabase(code, products);
        if (!comanda) {
          return { handled: false, openRegisterModal: true };
        }

        const normalizedStatus = comanda.status.toLowerCase();
        if (
          normalizedStatus.includes('annullat') ||
          normalizedStatus.includes('cancellat')
        ) {
          return {
            handled: true,
            feedbackType: 'unknown',
            title: `Comanda #${comanda.orderNumber}`,
            subtitle: 'Comanda annullata su Supabase',
            openRegisterModal: false,
          };
        }

        if (comanda.items.length === 0) {
          return {
            handled: true,
            feedbackType: 'unknown',
            title: `Comanda #${comanda.orderNumber}`,
            subtitle: 'La comanda non contiene articoli',
            openRegisterModal: false,
          };
        }

        const alreadyInCart = cartRef.current.some((item) =>
          item.lineId.startsWith(`cmd-${comanda.orderId}-`)
        );
        if (alreadyInCart) {
          return {
            handled: true,
            feedbackType: 'found',
            title: `Comanda #${comanda.orderNumber}`,
            subtitle: 'Già caricata sullo scontrino attivo',
            openRegisterModal: false,
          };
        }

        const stamp = Date.now();
        const newLines: CartItem[] = comanda.items.map((ci, idx) => ({
          lineId: `cmd-${comanda.orderId}-${idx}-${stamp}`,
          productId: ci.id,
          name: ci.name,
          category: ci.category,
          unit: ci.unit,
          unitPrice: ci.unitPrice,
          vatRate: ci.vatRate,
          quantityOrGrams: ci.quantityOrGrams,
          notes: ci.notes,
        }));

        setCart((prev) => [...prev, ...newLines]);
        setLoadedComandeMeta((prev) => ({
          ...prev,
          [comanda.orderId]: {
            orderId: comanda.orderId,
            orderNumber: comanda.orderNumber,
            tableNumber: comanda.tableNumber,
            deliveryMode: comanda.deliveryMode,
            customerName: comanda.customerName,
          },
        }));

        const linesTotal = roundCurrency(
          newLines.reduce(
            (sum, line) =>
              sum +
              calculateLineTotal(
                line.unit,
                line.unitPrice,
                line.quantityOrGrams
              ),
            0
          )
        );

        return {
          handled: true,
          feedbackType: 'found',
          title: `Comanda #${comanda.orderNumber} caricata`,
          subtitle: `${newLines.length} ${
            newLines.length === 1 ? 'riga' : 'righe'
          } sullo scontrino · ${formatCurrency(linesTotal)}`,
          openRegisterModal: false,
        };
      } catch (error) {
        return {
          handled: true,
          feedbackType: 'unknown',
          title: `Codice ${code}`,
          subtitle: formatSupabaseError(
            error,
            'Errore verifica comanda su Supabase.'
          ),
          openRegisterModal: false,
        };
      }
    },
    [activeCashSession, products]
  );

  const activeLoadedComande = useMemo(() => {
    const entries = Object.values(loadedComandeMeta) as Array<
      Pick<
        LoadedComanda,
        'orderId' | 'orderNumber' | 'tableNumber' | 'deliveryMode' | 'customerName'
      >
    >;
    return entries.filter((meta) =>
      cart.some((item) => item.lineId.startsWith(`cmd-${meta.orderId}-`))
    );
  }, [loadedComandeMeta, cart]);

  // Shared Receipt Column JSX
  const renderReceiptPanel = (isDrawer: boolean = false) => (
    <div className="flex flex-col h-full bg-white">
      {/* Receipt Header */}
      <div className="px-3.5 lg:px-5 py-3 lg:py-3.5 border-b border-stone-200 flex items-center justify-between gap-2 lg:gap-3 shrink-0">
        <div>
          <h2 className="text-base font-extrabold text-stone-900">Scontrino Attivo</h2>
          <p className="text-xs text-stone-500 font-mono-num">
            {cart.length === 0
              ? 'Nessun articolo inserito'
              : `${cart.length} ${cart.length === 1 ? 'riga' : 'righe'} · Ordine #${String(
                  nextProgressiveNumber
                ).padStart(3, '0')}`}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {cart.length > 0 && (
            <button
              type="button"
              onClick={handleClearCart}
              className="h-9 px-3 rounded-lg border border-stone-200 hover:bg-red-50 hover:border-red-200 text-stone-600 hover:text-red-700 text-xs font-bold transition-colors whitespace-nowrap shrink-0"
            >
              Svuota
            </button>
          )}
          {isDrawer && (
            <button
              type="button"
              onClick={() => setMobileCartOpen(false)}
              aria-label="Chiudi scontrino"
              className="min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center text-stone-500 hover:bg-stone-100"
            >
              <X className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {activeLoadedComande.length > 0 && (
        <div className="px-4 py-2 border-b border-amber-200 bg-amber-50/90 flex items-center gap-2 text-xs text-amber-950 shrink-0">
          <ChefHat className="w-4 h-4 text-amber-700 shrink-0" />
          <span className="font-bold truncate">
            {activeLoadedComande
              .map((cmd) => {
                const details: string[] = [`Comanda #${cmd.orderNumber}`];
                if (cmd.tableNumber !== undefined) {
                  details.push(`Tavolo ${cmd.tableNumber}`);
                } else if (cmd.deliveryMode) {
                  details.push(cmd.deliveryMode);
                }
                return details.join(' · ');
              })
              .join(' | ')}
          </span>
        </div>
      )}

      {/* Receipt Items List */}
      <div className="flex-1 overflow-y-auto pos-scroll divide-y divide-stone-100">
        {cart.length === 0 ? (
          <div className="h-full min-h-[220px] flex flex-col items-center justify-center p-8 text-center">
            <div className="w-14 h-14 rounded-2xl bg-stone-100 text-stone-400 flex items-center justify-center mb-3">
              <ShoppingBag className="w-7 h-7" />
            </div>
            <p className="text-sm font-bold text-stone-800">Scontrino vuoto</p>
            <p className="text-xs text-stone-500 mt-1 max-w-[240px]">
              Seleziona i prodotti dal catalogo a sinistra per iniziare la vendita.
            </p>
          </div>
        ) : (
          cart.map((item) => {
            const lineTotal = calculateLineTotal(
              item.unit,
              item.unitPrice,
              item.quantityOrGrams
            );

            return (
              <div key={item.lineId} className="px-3.5 lg:px-5 py-3 lg:py-3.5 hover:bg-stone-50/60 transition-colors">
                <div className="flex items-start justify-between gap-2 lg:gap-3">
                  <div className="min-w-0">
                    <p className="text-xs lg:text-sm font-bold text-stone-900 leading-snug">
                      {item.name}
                    </p>
                    <p className="text-[11px] lg:text-xs text-stone-500 font-mono-num mt-0.5">
                      {formatCurrency(item.unitPrice)}/{item.unit} ·{' '}
                      {isVentilated ? 'IVA VI' : `IVA ${item.vatRate}%`}
                    </p>
                  </div>
                  <span className="font-mono-num text-sm lg:text-base font-extrabold text-stone-900 shrink-0">
                    {formatCurrency(lineTotal)}
                  </span>
                </div>

                {item.notes.length > 0 && (
                  <div className="mt-2 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200/80 text-xs font-semibold text-amber-900">
                    Nota: {item.notes.join(' · ')}
                  </div>
                )}

                <div className="mt-2 lg:mt-2.5 flex items-center justify-between gap-1.5 lg:gap-2">
                  {/* Quantity or Weight adjuster */}
                  {item.unit === 'pz' ? (
                    <div className="inline-flex items-center rounded-xl border border-stone-200 bg-stone-50 p-0.5">
                      <button
                        type="button"
                        onClick={() => handleAdjustPieceQty(item.lineId, -1)}
                        aria-label={`Diminuisci ${item.name}`}
                        className="w-8 h-8 lg:w-9 lg:h-9 rounded-lg flex items-center justify-center text-stone-700 hover:bg-white active:scale-95 transition-all"
                      >
                        <Minus className="w-3.5 h-3.5 lg:w-4 lg:h-4" />
                      </button>
                      <span className="w-7 lg:w-10 text-center font-mono-num text-xs lg:text-sm font-extrabold text-stone-900">
                        {item.quantityOrGrams}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleAdjustPieceQty(item.lineId, 1)}
                        aria-label={`Aumenta ${item.name}`}
                        className="w-8 h-8 lg:w-9 lg:h-9 rounded-lg flex items-center justify-center text-stone-700 hover:bg-white active:scale-95 transition-all"
                      >
                        <Plus className="w-3.5 h-3.5 lg:w-4 lg:h-4" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => handleEditCartLineWeight(item)}
                      className="h-8 lg:h-9 px-2.5 lg:px-3 rounded-xl border border-stone-200 bg-stone-50 hover:bg-stone-100 text-stone-800 text-xs font-bold font-mono-num flex items-center gap-1.5 active:scale-[0.97] transition-all"
                    >
                      <Scale className="w-3.5 h-3.5 text-orange-700" />
                      <span>{formatWeightOrQty('kg', item.quantityOrGrams)}</span>
                    </button>
                  )}

                  <div className="flex items-center gap-1 lg:gap-1.5">
                    <button
                      type="button"
                      onClick={() => setNoteEditingItem(item)}
                      className={`h-8 lg:h-9 px-2 lg:px-3 rounded-xl border text-xs font-bold flex items-center gap-1 active:scale-[0.97] transition-all ${
                        item.notes.length > 0
                          ? 'border-amber-300 bg-amber-50 text-amber-900'
                          : 'border-stone-200 bg-white hover:bg-stone-100 text-stone-700'
                      }`}
                    >
                      <MessageSquarePlus className="w-3.5 h-3.5" />
                      <span>Nota</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveLine(item.lineId)}
                      aria-label={`Rimuovi ${item.name}`}
                      className="w-8 h-8 lg:w-9 lg:h-9 rounded-xl border border-stone-200 bg-white hover:bg-red-50 hover:border-red-200 text-stone-400 hover:text-red-700 flex items-center justify-center active:scale-[0.97] transition-all"
                    >
                      <Trash2 className="w-3.5 h-3.5 lg:w-4 lg:h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Bottom Checkout & VAT Summary */}
      <div className="border-t border-stone-200 bg-stone-50/90 p-3 lg:p-4 space-y-2.5 lg:space-y-3 shrink-0">
        {/* Regime IVA / Scorporo */}
        {isVentilated ? (
          <div className="bg-white border border-stone-200 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div>
              <span className="block text-xs font-bold text-stone-900">
                Regime: IVA Ventilata (VI)
              </span>
              <span className="block text-[11px] text-stone-500">
                Corrispettivo lordo · Ripartizione a cura del commercialista
              </span>
            </div>
            <span className="font-mono-num text-xs font-bold text-stone-700 shrink-0">
              VI
            </span>
          </div>
        ) : (
          <div className="bg-white border border-stone-200 rounded-xl px-3.5 py-2.5">
            <div className="flex items-center justify-between text-[11px] font-bold text-stone-500 pb-1 border-b border-stone-100">
              <span>Scorporo IVA</span>
              <span className="font-mono-num">Imponibile / IVA / Lordo</span>
            </div>
            {totals.vatBreakdown.length === 0 ? (
              <p className="text-[11px] text-stone-400 pt-1.5 font-mono-num">
                4% · 10% · 22% — € 0,00
              </p>
            ) : (
              <div className="space-y-1 pt-1.5">
                {totals.vatBreakdown.map((row) => (
                  <div
                    key={row.rate}
                    className="flex items-center justify-between text-xs font-mono-num text-stone-700"
                  >
                    <span className="font-bold text-stone-900">IVA {row.rate}%</span>
                    <span>
                      {formatCurrency(row.net)} + {formatCurrency(row.vat)} ={' '}
                      <strong className="text-stone-900">{formatCurrency(row.gross)}</strong>
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Discount & Comanda Actions */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={cart.length === 0}
            onClick={() => setIsDiscountOpen(true)}
            className={`h-10 lg:h-11 px-2 lg:px-3 rounded-xl border text-[11px] lg:text-xs font-bold flex items-center justify-center gap-1 lg:gap-1.5 active:scale-[0.98] transition-all disabled:opacity-45 disabled:pointer-events-none ${
              totals.discountAmount > 0
                ? 'border-orange-300 bg-orange-50 text-orange-800'
                : 'border-stone-300 bg-white hover:bg-stone-100 text-stone-800'
            }`}
          >
            <Percent className="w-3.5 h-3.5 lg:w-4 lg:h-4 shrink-0" />
            <span className="truncate">
              {totals.discountAmount > 0
                ? `${totals.discountLabel} (-${formatCurrency(totals.discountAmount)})`
                : 'Sconto Veloce'}
            </span>
          </button>

          <button
            type="button"
            disabled={cart.length === 0 || comandaPrinting}
            onClick={() => void handleDirectComandaPrint()}
            className="h-10 lg:h-11 px-2 lg:px-3 rounded-xl border border-stone-300 bg-white hover:bg-stone-100 disabled:opacity-45 disabled:pointer-events-none text-stone-800 text-[11px] lg:text-xs font-bold flex items-center justify-center gap-1 lg:gap-1.5 active:scale-[0.98] transition-all cursor-pointer touch-manipulation"
          >
            {comandaPrinting ? (
              <Loader2 className="w-3.5 h-3.5 lg:w-4 lg:h-4 animate-spin text-amber-700 shrink-0" />
            ) : (
              <ChefHat className="w-3.5 h-3.5 lg:w-4 lg:h-4 text-amber-700 shrink-0" />
            )}
            <span className="truncate">
              {comandaPrinting ? 'Invio...' : 'Stampa Comanda'}
            </span>
          </button>
        </div>

        {comandaToast && (
          <div
            role="status"
            className="px-3 py-2 rounded-xl border border-emerald-200 bg-emerald-50 text-xs font-semibold text-emerald-800 flex items-center justify-between gap-2"
          >
            <div className="flex items-center gap-1.5 min-w-0">
              <Check className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
              <span className="truncate">{comandaToast.text}</span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  setComandaModalInitialFeedback(null);
                  setIsComandaOpen(true);
                }}
                className="px-2 py-0.5 rounded-md bg-white border border-emerald-200 text-emerald-800 hover:bg-emerald-100 text-[11px] font-bold"
              >
                Anteprima
              </button>
              <button
                type="button"
                onClick={() => setComandaToast(null)}
                aria-label="Chiudi avviso comanda"
                className="p-0.5 rounded text-emerald-700 hover:bg-emerald-100"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Grand Total (with automatic 5-cent rounding) */}
        <div className="flex items-baseline justify-between gap-2 pt-0.5 lg:pt-1">
          <div className="min-w-0">
            <span className="text-xs lg:text-sm font-bold text-stone-600">Totale da Pagare</span>
            {(totals.discountAmount > 0 || totals.roundingAdjustment !== 0) && (
              <span className="block text-[11px] text-stone-500 font-mono-num truncate">
                {totals.discountAmount > 0 && (
                  <span className="line-through text-stone-400 mr-1.5">
                    {formatCurrency(totals.subtotalGross)}
                  </span>
                )}
                {totals.roundingAdjustment !== 0 && (
                  <span>
                    Arrot. 5 cent: {totals.roundingAdjustment > 0 ? '+' : ''}
                    {formatCurrency(totals.roundingAdjustment)}
                  </span>
                )}
              </span>
            )}
          </div>
          <span className="font-mono-num text-2xl lg:text-3xl font-extrabold text-stone-900 tracking-tight shrink-0">
            {formatCurrency(totals.totalGross)}
          </span>
        </div>

        {(checkoutError || supabaseError) && (
          <div
            role="alert"
            className="p-2.5 rounded-xl border border-red-200 bg-red-50 text-xs font-semibold text-red-800 flex items-start gap-2"
          >
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <span className="break-words">{checkoutError || supabaseError}</span>
          </div>
        )}

        {/* Large Payment Buttons */}
        <div className="space-y-2 lg:space-y-2.5">
          <button
            type="button"
            disabled={cart.length === 0 || sessionActionPending}
            onClick={() => setIsCashOpen(true)}
            className="w-full h-12 lg:h-14 rounded-xl bg-emerald-700 hover:bg-emerald-800 disabled:bg-stone-300 disabled:text-stone-500 text-white text-sm lg:text-base font-extrabold flex items-center justify-center gap-2 shadow-xs active:scale-[0.98] transition-all"
          >
            {sessionActionPending ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <Banknote className="w-5 h-5" />
            )}
            <span>{sessionActionPending ? 'Salvataggio...' : 'Contanti'}</span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={cart.length === 0 || sessionActionPending}
              onClick={() => finalizeReceipt('Carta / POS')}
              className="h-12 lg:h-14 px-2 rounded-xl bg-stone-900 hover:bg-stone-800 disabled:bg-stone-300 disabled:text-stone-500 text-white text-xs lg:text-sm font-extrabold flex items-center justify-center gap-1 lg:gap-1.5 shadow-xs active:scale-[0.98] transition-all"
            >
              <CreditCard className="w-4 h-4 shrink-0" />
              <span className="truncate">Carta / POS</span>
            </button>

            <button
              type="button"
              disabled={cart.length === 0 || sessionActionPending}
              onClick={() => finalizeReceipt('Carta di Credito')}
              className="h-12 lg:h-14 px-2 rounded-xl bg-orange-700 hover:bg-orange-800 disabled:bg-stone-300 disabled:text-stone-500 text-white text-xs lg:text-sm font-extrabold flex items-center justify-center gap-1 lg:gap-1.5 shadow-xs active:scale-[0.98] transition-all"
            >
              <CreditCard className="w-4 h-4 shrink-0" />
              <span className="truncate">Carta di Credito</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="h-screen supports-[height:100dvh]:h-dvh flex flex-col bg-[#F6F5F1] text-stone-900 overflow-hidden">
      {/* Top Bar: 3 clean zones */}
      <header className="h-16 px-2.5 sm:px-4 lg:px-6 bg-white border-b border-stone-200 flex items-center justify-between gap-2 sm:gap-4 lg:gap-6 shrink-0 overflow-hidden">
        {/* Zone 1: Top-left external Listino button + Brand Wordmark */}
        <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
          <a
            href="https://listino-pizzeria-morrone-cosimo.ai.studio/"
            target="_blank"
            rel="noopener noreferrer"
            className="h-10 px-2.5 sm:px-3.5 rounded-xl bg-stone-900 hover:bg-stone-800 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-[0.98] transition-all"
          >
            <ExternalLink className="w-4 h-4 text-orange-400" />
            <span>Listino Pizzeria</span>
          </a>

          <button
            type="button"
            onClick={() => setActiveTab('cassa')}
            className="hidden xl:block text-base font-extrabold tracking-tight text-stone-900 whitespace-nowrap shrink-0 hover:text-orange-700 transition-colors"
          >
            Punto Vendita Panificio Morrone
          </button>
        </div>

        {/* Zone 2: Navigation Tabs */}
        <nav
          aria-label="Navigazione principale"
          className="flex items-center gap-1 sm:gap-1.5 lg:gap-2 min-w-0 overflow-x-auto"
        >
          <button
            type="button"
            onClick={() => setActiveTab('cassa')}
            className={`h-10 px-2.5 sm:px-3.5 lg:px-4 rounded-xl text-xs sm:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
              activeTab === 'cassa'
                ? 'bg-orange-700 text-white'
                : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
            }`}
          >
            Cassa
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('storico')}
            className={`h-10 px-2.5 sm:px-3.5 lg:px-4 rounded-xl text-xs sm:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
              activeTab === 'storico'
                ? 'bg-orange-700 text-white'
                : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
            }`}
          >
            Storico e Chiusura
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('impostazioni')}
            className={`h-10 px-2.5 sm:px-3.5 lg:px-4 rounded-xl text-xs sm:text-sm font-bold transition-all whitespace-nowrap shrink-0 ${
              activeTab === 'impostazioni'
                ? 'bg-orange-700 text-white'
                : 'text-stone-600 hover:bg-stone-100 hover:text-stone-900'
            }`}
          >
            Impostazioni
          </button>
        </nav>

        {/* Zone 3: Drawer Movement + Today's Total + Fullscreen / PWA Install */}
        <div className="flex items-center gap-2 shrink-0">
          <PWAInstallButton />
          {activeCashSession && (
            <button
              type="button"
              onClick={() => setIsMovementModalOpen(true)}
              className="hidden sm:inline-flex h-10 px-3 rounded-xl border border-stone-200 bg-white hover:bg-stone-100 text-xs font-bold text-stone-800 items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-orange-700" />
              <span>Entrata / Uscita</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setActiveTab('storico')}
            className="hidden sm:inline-flex items-center h-10 px-3.5 rounded-xl border border-stone-200 bg-stone-50 hover:bg-stone-100 text-xs font-bold text-stone-800 font-mono-num whitespace-nowrap shrink-0 transition-colors"
          >
            Oggi: {formatCurrency(todayValidTotal)}
          </button>
          <button
            type="button"
            onClick={() => void handleToggleFullscreen()}
            title={isFullscreen ? 'Esci da schermo intero' : 'Schermo intero'}
            aria-label={isFullscreen ? 'Esci da schermo intero' : 'Schermo intero'}
            className="h-10 px-2.5 sm:px-3 rounded-xl border border-stone-200 bg-white hover:bg-stone-100 text-xs font-bold text-stone-700 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active:scale-[0.98] transition-all cursor-pointer touch-manipulation"
          >
            {isFullscreen ? (
              <Minimize2 className="w-4 h-4 text-orange-700" />
            ) : (
              <Maximize2 className="w-4 h-4 text-stone-700" />
            )}
            <span className="hidden lg:inline">
              {isFullscreen ? 'Riduci' : 'Schermo Intero'}
            </span>
          </button>
        </div>
      </header>

      {(checkoutError || supabaseError) && (
        <div
          role="alert"
          className="px-4 lg:px-6 py-2.5 bg-red-50 border-b border-red-200 flex items-center justify-between gap-3 text-xs font-semibold text-red-800 shrink-0"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertTriangle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            <span className="break-words">{checkoutError || supabaseError}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {supabaseError && (
              <button
                type="button"
                onClick={() => void refreshSupabaseData(false)}
                className="px-2.5 py-1 rounded-lg bg-white border border-red-200 hover:bg-red-100 text-red-800 font-bold"
              >
                Riprova
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setCheckoutError(null);
                setSupabaseError(null);
              }}
              aria-label="Chiudi avviso"
              className="p-1 rounded-lg hover:bg-red-100 text-red-700"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      {activeTab === 'cassa' && (
        <main className="flex-1 flex overflow-hidden relative">
          {/* LEFT COLUMN: Cartelle Reparti & Sottoprodotti */}
          <section
            aria-label="Cartelle e Prodotti"
            className="flex-1 flex flex-col min-w-0 md:min-w-[220px] overflow-hidden"
          >
            {/* Category Folder Tabs & Search */}
            <div className="px-3.5 lg:px-5 pt-3.5 lg:pt-4 pb-3 bg-[#F6F5F1] border-b border-stone-200/80 space-y-2.5 lg:space-y-3 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-stone-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cerca pane, pizza, gastronomia, bevande..."
                    className="w-full h-11 pl-10 pr-9 rounded-xl border border-stone-200 bg-white text-sm text-stone-900 placeholder:text-stone-400 focus:outline-none focus:ring-2 focus:ring-orange-600"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery('')}
                      aria-label="Pulisci ricerca"
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg flex items-center justify-center text-stone-400 hover:text-stone-700"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* Mobile-only modal trigger (on md+ the keypad is permanently docked in view) */}
                <button
                  type="button"
                  onClick={() => setIsCustomPriceOpen(true)}
                  className="md:hidden h-11 px-3.5 rounded-xl bg-orange-700 hover:bg-orange-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 active:scale-[0.98] transition-all"
                >
                  <Calculator className="w-4 h-4" />
                  <span>Tastiera</span>
                </button>
              </div>

              {/* Automatic Live Barcode Scanner (Camera + USB) */}
              <AutoBarcodeScanner
                active={activeTab === 'cassa' && !isAnyModalOpen && !mobileCartOpen}
                products={products}
                onProductFound={handleProductClick}
                onResolveUnknownBarcode={handleResolveUnknownBarcode}
                onUnknownBarcode={(code) => setPendingRegisterBarcode(code)}
              />

              {/* Folder Tabs Bar */}
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 pos-scroll">
                <button
                  type="button"
                  onClick={() => {
                    setSelectedCategory(null);
                    setSearchQuery('');
                  }}
                  className={`h-11 px-3.5 rounded-xl text-sm font-bold inline-flex items-center gap-2 transition-all whitespace-nowrap shrink-0 active:scale-[0.98] ${
                    selectedCategory === null && !isSearching
                      ? 'bg-stone-900 text-white shadow-xs'
                      : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-50 hover:text-stone-900'
                  }`}
                >
                  <Folder className="w-4 h-4" />
                  <span>Cartelle</span>
                </button>

                {catalogCategories.map((cat) => {
                  const isActive = selectedCategory === cat && !isSearching;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        setSelectedCategory(cat);
                        setSearchQuery('');
                      }}
                      className={`h-11 px-3.5 rounded-xl text-sm font-bold inline-flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 active:scale-[0.98] ${
                        isActive
                          ? 'bg-orange-700 text-white shadow-xs'
                          : 'bg-white border border-stone-200 text-stone-700 hover:bg-stone-50 hover:text-stone-900'
                      }`}
                    >
                      {isActive && <FolderOpen className="w-4 h-4" />}
                      <span>{cat}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Folders Grid OR Selected Folder's Sub-Products */}
            <div className="flex-1 overflow-y-auto pos-scroll p-3.5 lg:p-5 pb-24 md:pb-5">
              {dataLoading && products.length === 0 ? (
                <div className="py-20 flex flex-col items-center justify-center gap-3 text-stone-600">
                  <Loader2 className="w-7 h-7 text-orange-700 animate-spin" />
                  <p className="text-sm font-bold">
                    Caricamento listino prodotti da Supabase...
                  </p>
                </div>
              ) : selectedCategory === null && !isSearching ? (
                <div className="space-y-3.5 lg:space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-xs lg:text-sm font-bold text-stone-600 truncate">
                      Seleziona una cartella per aprire i sottoprodotti
                    </h2>
                    <span className="text-xs font-mono-num text-stone-500 shrink-0">
                      {catalogCategories.length} reparti
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 lg:gap-3.5">
                    {folderSummaries.map((folder) => (
                      <button
                        key={folder.category}
                        type="button"
                        onClick={() => setSelectedCategory(folder.category)}
                        className="group min-h-[116px] lg:min-h-[132px] p-4 lg:p-5 rounded-2xl border border-stone-200 bg-white hover:border-orange-400 hover:bg-orange-50/40 text-left flex flex-col justify-between transition-all duration-150 active:scale-[0.98]"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="w-11 h-11 rounded-xl bg-amber-100 text-amber-800 group-hover:bg-orange-700 group-hover:text-white flex items-center justify-center transition-colors shrink-0">
                            <Folder className="w-5 h-5" />
                          </div>
                          <span className="font-mono-num text-xs font-bold text-stone-500">
                            {folder.count} {folder.count === 1 ? 'prodotto' : 'prodotti'}
                          </span>
                        </div>

                        <div className="mt-3">
                          <h3 className="text-base font-extrabold text-stone-900">
                            {folder.category}
                          </h3>
                          <p className="text-xs text-stone-500 mt-1 line-clamp-1">
                            {folder.preview || 'Nessun prodotto attivo'}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-4">
                  {/* Active folder breadcrumb header */}
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCategory(null);
                          setSearchQuery('');
                        }}
                        className="h-10 px-3 rounded-xl border border-stone-300 bg-white hover:bg-stone-100 text-stone-800 text-xs font-bold inline-flex items-center gap-1.5 active:scale-[0.97] transition-all shrink-0"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        <span>Cartelle</span>
                      </button>
                      <div className="min-w-0">
                        <h2 className="text-base font-extrabold text-stone-900 truncate">
                          {isSearching
                            ? `Risultati per "${searchQuery.trim()}"`
                            : selectedCategory}
                        </h2>
                      </div>
                    </div>
                    <span className="text-xs font-mono-num font-semibold text-stone-500 shrink-0">
                      {visibleProducts.length}{' '}
                      {visibleProducts.length === 1 ? 'articolo' : 'articoli'}
                    </span>
                  </div>

                  {visibleProducts.length === 0 ? (
                    <div className="py-14 px-6 text-center bg-white rounded-2xl border border-stone-200 space-y-3">
                      <p className="text-base font-bold text-stone-700">
                        Nessun sottoprodotto trovato
                      </p>
                      <p className="text-sm text-stone-500">
                        {products.length === 0
                          ? 'La tabella prodotti su Supabase è vuota.'
                          : 'Usa la tastiera Prezzo Libero a fianco o cambia ricerca.'}
                      </p>
                      {!isSearching && products.length === 0 && (
                        <button
                          type="button"
                          onClick={() => void handleSeedDefaultProducts()}
                          className="h-11 px-5 rounded-xl bg-orange-700 hover:bg-orange-800 text-white text-sm font-bold inline-flex items-center gap-2 active:scale-[0.98] transition-all"
                        >
                          <Plus className="w-4 h-4" />
                          <span>Carica Sottoprodotti Predefiniti</span>
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                      {visibleProducts.map((product) => {
                        const isKg = product.unit === 'kg';
                        const inCartCount = cart
                          .filter((i) => i.productId === product.id)
                          .reduce((sum, i) => sum + (isKg ? 1 : i.quantityOrGrams), 0);

                        return (
                          <button
                            key={product.id}
                            type="button"
                            onPointerDown={(e) => handleProductPointerDown(e, product)}
                            onPointerMove={handleProductPointerMove}
                            onPointerUp={clearLongPressTimer}
                            onPointerLeave={clearLongPressTimer}
                            onPointerCancel={clearLongPressTimer}
                            onContextMenu={(e) => e.preventDefault()}
                            onClick={() => {
                              if (longPressTriggeredRef.current) {
                                longPressTriggeredRef.current = false;
                                return;
                              }
                              handleProductClick(product);
                            }}
                            className={`group relative min-h-[120px] p-4 rounded-2xl border text-left flex flex-col justify-between select-none transition-all duration-150 active:scale-[0.97] ${
                              pendingMultiplier !== null
                                ? 'bg-amber-50/70 border-amber-300 hover:border-orange-500'
                                : inCartCount > 0
                                ? 'bg-orange-50/60 border-orange-300 hover:border-orange-400'
                                : 'bg-white border-stone-200 hover:border-stone-300 hover:bg-stone-50/40'
                            }`}
                          >
                            <div>
                              {product.image && (
                                <div className="mb-2.5 rounded-xl overflow-hidden border border-stone-100 bg-stone-100 h-24 w-full">
                                  <img
                                    src={product.image}
                                    alt={product.name}
                                    draggable={false}
                                    className="w-full h-full object-cover select-none"
                                  />
                                </div>
                              )}
                              <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-stone-500">
                                <span className="truncate">{product.category}</span>
                                <span className="font-mono-num shrink-0">
                                  {isVentilated ? 'IVA VI' : `IVA ${product.vatRate}%`}
                                </span>
                              </div>
                              <h3 className="mt-1.5 text-[15px] font-bold text-stone-900 leading-snug line-clamp-2">
                                {product.name}
                              </h3>
                            </div>

                            <div className="mt-3 pt-2.5 border-t border-stone-100 flex items-end justify-between gap-2">
                              <div className="font-mono-num">
                                <span className="text-lg font-extrabold text-stone-900">
                                  {formatCurrency(product.price)}
                                </span>
                                <span className="text-xs font-semibold text-stone-500">
                                  /{product.unit}
                                </span>
                                {product.stock !== undefined && (
                                  <span
                                    className={`block text-[10px] font-bold mt-0.5 ${
                                      product.stock <= 0
                                        ? 'text-red-700'
                                        : product.stock <= 5
                                        ? 'text-amber-700'
                                        : 'text-stone-400'
                                    }`}
                                  >
                                    Disp: {product.stock} {product.unit}
                                  </span>
                                )}
                              </div>

                              <span
                                className={`text-xs font-bold whitespace-nowrap shrink-0 ${
                                  pendingMultiplier !== null || isKg
                                    ? 'text-orange-700'
                                    : 'text-stone-600'
                                }`}
                              >
                                {pendingMultiplier !== null
                                  ? `${pendingMultiplier.toLocaleString('it-IT')} ×`
                                  : isKg
                                  ? 'Al kg'
                                  : inCartCount > 0
                                  ? `${inCartCount} pz`
                                  : '+1 pz'}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* CENTER DOCKED PANEL: Tastiera Prezzo Libero Sempre in Evidenza (md+) */}
          <aside
            aria-label="Tastiera prezzo libero"
            className="hidden md:flex md:w-[220px] lg:w-[265px] xl:w-[300px] shrink-0 border-l border-stone-200 bg-white flex-col overflow-hidden"
          >
            <InlinePriceKeypad
              activeCategory={selectedCategory}
              vatMode={storeSettings.vatMode}
              pendingMultiplier={pendingMultiplier}
              onMultiplierChange={setPendingMultiplier}
              onOpenMultiplyProduct={(mult) => setMultiplyModalMultiplier(mult)}
              onAddCustomItem={handleAddCustomPriceItem}
            />
          </aside>

          {/* RIGHT COLUMN: Scontrino Attivo (Landscape / Tablet md+) */}
          <aside
            aria-label="Scontrino attivo"
            className="hidden md:flex md:w-[265px] lg:w-[355px] xl:w-[400px] shrink-0 border-l border-stone-200 bg-white flex-col overflow-hidden"
          >
            {renderReceiptPanel(false)}
          </aside>

          {/* Mobile Sticky Bottom Bar (< md) */}
          <div className="md:hidden fixed bottom-0 left-0 right-0 z-30 p-3 bg-white/95 backdrop-blur-md border-t border-stone-200 flex items-center justify-between gap-3">
            <div>
              <span className="block text-xs text-stone-500 font-medium">
                Scontrino ({cart.length} {cart.length === 1 ? 'riga' : 'righe'})
              </span>
              <span className="font-mono-num text-xl font-extrabold text-stone-900">
                {formatCurrency(totals.totalGross)}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setMobileCartOpen(true)}
              className="h-12 px-5 rounded-xl bg-orange-700 hover:bg-orange-800 text-white text-sm font-bold flex items-center gap-2 active:scale-[0.98] transition-all"
            >
              <ShoppingBag className="w-4 h-4" />
              <span>Apri Scontrino</span>
            </button>
          </div>

          {/* Mobile Slide-Over Receipt Drawer (< md) */}
          {mobileCartOpen && (
            <div className="md:hidden fixed inset-0 z-50 flex justify-end bg-stone-950/50 backdrop-blur-xs">
              <div className="w-full max-w-md h-full bg-white shadow-2xl flex flex-col overflow-hidden">
                {renderReceiptPanel(true)}
              </div>
            </div>
          )}
        </main>
      )}

      {activeTab === 'storico' && (
        <HistoryClosureView
          receipts={receipts}
          storeSettings={storeSettings}
          activeSession={activeCashSession}
          closedSessions={closedSessions}
          isClosingSession={sessionActionPending}
          sessionError={supabaseError}
          onOpenCashModal={() => setIsOpeningModalRequested(true)}
          onOpenMovementModal={() => setIsMovementModalOpen(true)}
          onCloseCashSession={handleCloseCashSession}
          onVoidReceipt={(id) => void handleVoidReceipt(id)}
          onInspectReceipt={(receipt) =>
            setActiveReceiptModal({ receipt, justCompleted: false })
          }
          onRefreshData={() => void refreshSupabaseData(false)}
          isRefreshing={dataLoading}
        />
      )}

      {activeTab === 'impostazioni' && (
        <SettingsView
          products={products}
          availableCategories={catalogCategories}
          storeSettings={storeSettings}
          onAddProduct={handleAddProduct}
          onUpdateProduct={handleUpdateProduct}
          onDeleteProduct={handleDeleteProduct}
          onRefreshCatalog={() => refreshSupabaseData(false)}
          onSeedDefaults={handleSeedDefaultProducts}
          onUpdateStoreSettings={setStoreSettings}
          onImportBackup={(data) => {
            if (data.storeSettings) {
              setStoreSettings({
                ...DEFAULT_STORE_SETTINGS,
                ...data.storeSettings,
                phone: data.storeSettings.phone ?? DEFAULT_STORE_SETTINGS.phone,
                vatMode: data.storeSettings.vatMode || DEFAULT_STORE_SETTINGS.vatMode,
                ventilationPurchases: {
                  ...DEFAULT_STORE_SETTINGS.ventilationPurchases,
                  ...(data.storeSettings.ventilationPurchases || {}),
                },
              });
            }
          }}
        />
      )}

      {/* Modals */}
      <WeightKeypadModal
        product={weighingProduct}
        initialGrams={editingInitialGrams}
        isEditing={Boolean(editingWeightLineId)}
        vatMode={storeSettings.vatMode}
        onConfirm={handleConfirmWeight}
        onClose={() => {
          setWeighingProduct(null);
          setEditingWeightLineId(null);
        }}
      />

      <NoteModal
        item={noteEditingItem}
        onSave={handleSaveNotes}
        onClose={() => setNoteEditingItem(null)}
      />

      <DiscountModal
        isOpen={isDiscountOpen}
        subtotalGross={totals.subtotalGross}
        currentDiscount={discount}
        onApply={(newDiscount) => {
          setDiscount(newDiscount);
          setIsDiscountOpen(false);
        }}
        onClose={() => setIsDiscountOpen(false)}
      />

      <CashPaymentModal
        isOpen={isCashOpen}
        totalGross={totals.totalGross}
        onConfirm={(cashReceived, changeGiven) =>
          finalizeReceipt('Contanti', cashReceived, changeGiven)
        }
        onClose={() => setIsCashOpen(false)}
      />

      <ComandaModal
        isOpen={isComandaOpen}
        items={cart}
        nextProgressiveNumber={nextProgressiveNumber}
        storeSettings={storeSettings}
        comandaPrinter={activeConnections.comandaPrinter}
        initialFeedback={comandaModalInitialFeedback}
        onClose={() => {
          setIsComandaOpen(false);
          setComandaModalInitialFeedback(null);
        }}
      />

      <ReceiptDetailModal
        receipt={activeReceiptModal?.receipt || null}
        storeSettings={storeSettings}
        justCompleted={activeReceiptModal?.justCompleted}
        onClose={() => setActiveReceiptModal(null)}
      />

      <CustomPriceKeypadModal
        isOpen={isCustomPriceOpen}
        vatMode={storeSettings.vatMode}
        onOpenMultiplyProduct={(mult) => setMultiplyModalMultiplier(mult)}
        onConfirm={handleAddCustomPriceItem}
        onClose={() => setIsCustomPriceOpen(false)}
      />

      <BarcodeRegisterModal
        barcode={pendingRegisterBarcode}
        defaultCategory={selectedCategory}
        availableCategories={catalogCategories}
        vatMode={storeSettings.vatMode}
        onSaveNewProduct={(newProd, addToCartAfterSave) =>
          void handleSaveScannedProduct(newProd, addToCartAfterSave)
        }
        onClose={() => setPendingRegisterBarcode(null)}
      />

      <ProductQuickEditModal
        product={quickEditingProduct}
        onSave={(updated) => {
          void handleUpdateProduct(updated);
          setQuickEditingProduct(null);
        }}
        onClose={() => setQuickEditingProduct(null)}
      />

      <MultiplyProductModal
        isOpen={multiplyModalMultiplier !== null}
        multiplier={multiplyModalMultiplier ?? 1}
        products={products}
        onSelectProduct={handleMultiplyStoredProduct}
        onClose={() => setMultiplyModalMultiplier(null)}
      />

      <PaymentDispatchModal
        job={pendingDispatchJob}
        storeSettings={storeSettings}
        connections={activeConnections}
        onCompleted={(receipt) => void commitCompletedReceipt(receipt)}
        onCancel={(hadConnectionError) => {
          setPendingDispatchJob(null);
          if (hadConnectionError) {
            setCheckoutError(
              'Mancato collegamento cassa. Lo scontrino non è stato chiuso.'
            );
          }
        }}
        onOpenSettings={() => {
          setPendingDispatchJob(null);
          setMobileCartOpen(false);
          setActiveTab('impostazioni');
        }}
      />

      <CashOpeningModal
        isOpen={shouldForceOpenModal}
        isSubmitting={sessionActionPending}
        errorMessage={supabaseError}
        onOpenSession={handleOpenCashSession}
        onGoToHistory={
          activeTab === 'cassa'
            ? () => {
                setIsOpeningModalRequested(false);
                setActiveTab('storico');
              }
            : undefined
        }
      />

      <CashMovementModal
        isOpen={isMovementModalOpen}
        sessioneId={activeCashSession?.session.id ?? null}
        isSubmitting={sessionActionPending}
        errorMessage={supabaseError}
        onSubmit={handleRecordDrawerMovement}
        onClose={() => setIsMovementModalOpen(false)}
      />
    </div>
  );
}
