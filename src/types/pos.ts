export type Category = string;

export type VatRate = 4 | 10 | 22;

export type VatMode = 'ventilata' | 'analitica';

export interface VentilationPurchases {
  4: number;
  10: number;
  22: number;
}

export type SaleUnit = 'kg' | 'pz';

export type PaymentMethod = 'Contanti' | 'Carta / POS' | 'Carta di Credito';

export interface Product {
  id: string;
  name: string;
  category: Category;
  unit: SaleUnit;
  price: number; // Prezzo IVA inclusa (€/kg se unit === 'kg', €/pz se unit === 'pz')
  vatRate: VatRate;
  active: boolean;
  barcode?: string;
  image?: string;
  stock?: number; // Giacenza in magazzino (tabella prodotti.giacenza)
}

export interface CartItem {
  lineId: string;
  productId: string;
  name: string;
  category: Category;
  unit: SaleUnit;
  unitPrice: number;
  vatRate: VatRate;
  quantityOrGrams: number; // grammi se unit === 'kg', pezzi se unit === 'pz'
  notes: string[];
}

export interface DiscountConfig {
  type: 'percent' | 'fixed';
  value: number;
}

export interface VatBreakdownRow {
  rate: VatRate;
  sharePercent?: number;
  gross: number;
  net: number;
  vat: number;
}

export interface Receipt {
  id: string;
  progressiveNumber: number;
  timestamp: string;
  items: CartItem[];
  subtotalGross: number;
  discountAmount: number;
  discountLabel: string | null;
  totalGross: number;
  vatMode: VatMode;
  vatBreakdown: VatBreakdownRow[];
  paymentMethod: PaymentMethod;
  cashReceived?: number;
  changeGiven?: number;
  status: 'completed' | 'voided';
  voidedAt?: string;
}

export type RtProtocol = 'json-http' | 'epson-epos-xml' | 'web-serial' | 'system-print';
export type ComandaPrinterProtocol =
  | 'custom-p3l-lan'
  | 'custom-p3l-rawbt'
  | 'json-http'
  | 'epson-epos-xml'
  | 'web-serial'
  | 'system-print';
export type PosProtocol = 'json-http' | 'web-serial';

export interface PosTerminalConfig {
  enabled: boolean;
  protocol: PosProtocol;
  endpointUrl: string;
  terminalId: string;
  serialBaudRate: number;
}

export interface RtConfig {
  enabled: boolean;
  protocol: RtProtocol;
  endpointUrl: string;
  serialBaudRate: number;
  autoOpenCashDrawer: boolean;
}

export interface ComandaPrinterConfig {
  enabled: boolean;
  printerName: string;
  protocol: ComandaPrinterProtocol;
  ipAddress?: string;
  port?: number;
  endpointUrl: string;
  serialBaudRate: number;
  autoCut: boolean;
  fallbackToRawBt?: boolean;
}

export interface HardwareConnections {
  rt: RtConfig;
  comandaPrinter?: ComandaPrinterConfig;
  posBancomat: PosTerminalConfig;
  posCreditCard: PosTerminalConfig;
}

export interface StoreSettings {
  storeName: string;
  address: string;
  phone?: string;
  vatNumber: string;
  receiptFooter: string;
  vatMode: VatMode;
  ventilationPurchases: VentilationPurchases;
  connections?: HardwareConnections;
}

export type CashSessionStatus = 'aperta' | 'chiusa';
export type CashMovementType = 'vendita' | 'entrata' | 'uscita';

export interface CashMovement {
  id: string;
  sessioneId?: string | null;
  tipo: CashMovementType;
  metodoPagamento: PaymentMethod;
  importo: number;
  descrizione: string;
  riferimentoScontrino: string | null;
  createdAt: string;
}

export interface CashSession {
  id: string;
  aperturaOra: string;
  chiusuraOra: string | null;
  stato: CashSessionStatus;
  fondoIniziale: number;
  totaleContantiAtteso: number;
  totaleContantiContati: number | null;
  totaleCarta: number;
  differenza: number | null;
  noteChiusura: string | null;
}

export interface ActiveCashSessionSummary {
  session: CashSession;
  venditeContanti: number;
  entrateContanti: number;
  usciteContanti: number;
  totaleContantiAtteso: number;
  totalePos: number;
  totaleCartaCredito: number;
  totaleCarta: number;
  movimenti: CashMovement[];
}

export interface CashSessionStateResponse {
  activeSession: ActiveCashSessionSummary | null;
  closedSessions: CashSession[];
}

export interface SupabaseComandaItem {
  id: string;
  name: string;
  category: Category;
  unit: SaleUnit;
  unitPrice: number;
  vatRate: VatRate;
  quantityOrGrams: number;
  notes: string[];
}

export interface LoadedComanda {
  orderId: string;
  orderNumber: string;
  status: string;
  customerName?: string;
  tableNumber?: number;
  deliveryMode?: string;
  pickupDate?: string;
  pickupTime?: string;
  total: number;
  items: SupabaseComandaItem[];
}
