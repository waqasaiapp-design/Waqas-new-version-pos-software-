export interface Product {
  id: string;
  barcode: string;
  sku?: string;
  name: string;
  urduName?: string;
  category: string;
  price: number; // Retail Price in Rs.
  costPrice: number; // Last Purchase Cost in Rs.
  wholesalePrice?: number; // Wholesale Price in Rs.
  stock: number;
  unit: string; // 'Pcs' | 'Pack' | 'Kg' | 'Liter' | 'Box' | 'Dozen'
  lowStockAlert?: number;
  expiryDate?: string;
  batchNumber?: string;
  lastPurchaseDate?: string;
  primarySupplierId?: string;
  primarySupplierName?: string;
  primarySupplierInvoiceNo?: string;
  imageUrl?: string;
}

export interface CartItem {
  id: string;
  product: Product;
  quantity: number;
  unitPrice: number; // In Rs. (actual sale price charged)
  discountAmount: number; // In Rs.
  lineTotal: number; // In Rs.
  discountPercent?: number; // In %
  taxPercent?: number; // In %
  taxAmount?: number; // In Rs.
  netAmount?: number; // In Rs.
  customPriceReason?: string;
}

export type PaymentMethod = 'cash' | 'card' | 'digital' | 'credit';

export type POSMode = 'sale' | 'purchase' | 'return';

export interface SaleReturnItem {
  productId: string;
  productName: string;
  barcode?: string;
  quantity: number;
  unitPrice: number;
  total: number;
  condition: 'resaleable' | 'damaged'; // 'resaleable' is returned to sellable stock; 'damaged' is not
  reason?: string;
}

export interface SaleReturn {
  id: string;
  returnNumber: string; // e.g. "RET-109283"
  originalInvoiceNumber: string;
  originalInvoiceId?: string;
  date: string; // DD/MM/YYYY
  dateTime: string;
  customerId?: string;
  customerName?: string;
  items: SaleReturnItem[];
  totalRefund: number;
  refundMethod: 'cash' | 'card' | 'credit';
  reason: string;
  cashierName: string;
  createdAt: string;
}

export interface SaleTransaction {
  invoiceNumber: string;
  dateTime: string;
  mode: POSMode;
  items: CartItem[];
  subtotal: number;
  discount: number;
  taxAmount: number;
  grandTotal: number;
  paymentMethod: PaymentMethod;
  cashTendered?: number;
  changeDue?: number;
  cardReference?: string;
  cardBank?: string;
  customerId?: string;
  customerName?: string;
  customerPhone?: string;
  cashierName: string;
  status: 'completed' | 'refunded' | 'void';
}

export interface HeldBill {
  id: string;
  holdNumber: string; // e.g. "HOLD-101"
  createdAt: string;
  mode: POSMode;
  items: CartItem[];
  subtotal: number;
  discount: number;
  taxAmount?: number;
  grandTotal: number;
  totalQty: number;
  customerName?: string;
  customerPhone?: string;
  note?: string;
  sourcePage?: 'New Sale' | 'Old Sale' | string;
}

export interface CategoryInfo {
  id: string;
  name: string;
  urduName?: string;
}

export interface Supplier {
  id: string;
  name: string;
  phone?: string;
  city?: string;
  address?: string;
  businessName?: string;
  trn?: string;
  remarks?: string;
  payableBalance: number; // In Rs.
  createdAt?: string;
}

export interface PurchaseItem {
  id: string;
  productId: string;
  productName: string;
  barcode: string;
  currentStock: number;
  quantity: number; // Positive (+1, +10) adds stock; Negative (-1, -5) deducts stock
  purchaseCost: number;
  salePrice?: number;
  discount: number;
  tax: number;
  lineTotal: number;
  netAmount?: number;
  vat?: number;
  wvat?: number;
  fPrice?: number;
  store?: string;
  location?: string;
  shelf?: string;
  wCost?: number;
  serialImei?: string;
  batchNumber?: string;
  expiryDate?: string;
  imageUrl?: string;
}

export interface PurchaseTransaction {
  id: string;
  purchaseInvoiceNo: string;
  purchaseDate: string;
  supplierId: string;
  supplierName: string;
  supplierInvoiceNo: string;
  items: PurchaseItem[];
  subtotal: number;
  totalDiscount: number;
  totalTax: number;
  grandTotal: number;
  amountPaid: number;
  remainingBalance: number;
  paymentMethod: string;
  notes?: string;
  refNo?: string;
  entryDate?: string;
  vatType?: 'Default VAT' | 'Out of Scope';
  store?: string;
  roundoff?: number;
  grossTotal?: number;
  outstanding?: number;
  totalQty?: number;
  trn?: string;
  supplierPhone?: string;
  supplierAddress?: string;
  expensesLabel?: string;
  expensesAmount?: number;
  userName?: string;
  editBy?: string;
  hasNegativeAdjustment?: boolean;
  createdAt: string;
  updatedAt?: string;
  status: 'saved' | 'edited' | 'cancelled';
}

export interface Customer {
  id: string;
  name: string;
  phone?: string;
  address?: string;
  photoUrl?: string;
  previousBalance: number; // Opening balance in Rs.
  createdAt: string;
}

export interface CustomerLedgerEntry {
  id: string;
  customerId: string;
  date: string; // DD/MM/YYYY or YYYY-MM-DD
  details: string; // e.g. "Invoice WM-398597" or "Cash Recovery via Counter"
  credit: number; // Udhar given / amount lent (+)
  debit: number; // Received back / payment (-)
  runningBalance: number; // Calculated running balance in Rs.
  invoiceNumber?: string;
  paymentMethod?: string;
  notes?: string;
  createdAt: string;
}

export interface DailyHisabRow {
  date: string; // DD/MM/YYYY
  dateIso: string; // YYYY-MM-DD
  openingCash: number; // First numeric column
  isOpeningCashManual?: boolean;
  dailySale: number;
  dailyPurchase: number;
  dailyExtra: number;
  dailyCredit: number;
  dailyRecovery: number;
  dailyKitchen: number;
  dailyExpenses: number;
  details: string;
  closingCash: number;
  isEditedByUser?: boolean;
}

export interface DailyHisabMonthRecord {
  monthKey: string; // e.g. "2026-10"
  initialOpeningCash: number;
  rows: Record<string, DailyHisabRow>; // dateIso -> row
}

export interface UserProfile {
  id: string; // UUID e.g. "USR-9a2f-483b-9c71"
  displayName: string;
  email?: string;
  phone?: string;
  role: 'Master Admin' | 'Store Manager' | 'Head Cashier' | 'Cashier' | 'Shop Owner' | UserRole;
  avatarUrl?: string;
  createdAt: string;
}

export interface DeviceInfo {
  deviceId: string; // UUID e.g. "DEV-8c14-22df-7701"
  sessionToken?: string;
  deviceName: string;
  deviceType: 'Android Mobile' | 'Windows PC' | 'Tablet / iPad' | 'Web Browser';
  browser: string;
  os: string;
  isCurrentDevice?: boolean;
  firstRegistered: string;
  lastActive: string;
  status: 'active' | 'pending' | 'revoked';
  shopId?: string;
  ipAddress?: string;
  connectionState?: 'online' | 'offline';
  pairedViaQr?: boolean;
  authPolicyVersion?: string;
}

export type NetworkStatus = 'online' | 'offline' | 'syncing' | 'error';

export interface StoreBranding {
  storeName: string;
  primaryName: string;
  accentName: string;
  subtitle: string;
  logoUrl?: string;
  bannerUrl?: string;
  sidebarPromoTitle?: string;
  sidebarPromoBadge?: string;
  sidebarPromoImage?: string;
  bottomBannerTitle?: string;
  bottomBannerSubtitle?: string;
  bottomBannerImage?: string;
  purchaseBannerTitle?: string;
  purchaseBannerSubtitle?: string;
  terminalDeviceId?: string;
  primaryColor?: string;
}

export interface SoftwareOwnerProfile {
  readonly martName: string;
  readonly softwareName: string;
  readonly tagline: string;
  readonly badge: string;
  readonly ownerName: string;
  readonly whatsappNumber: string;
  readonly mobileNumber: string;
  readonly photoUrl: string;
}

export const LOCKED_SOFTWARE_OWNER: SoftwareOwnerProfile = {
  martName: 'WAQAS MART',
  softwareName: 'WAQAS POS SOFTWARE',
  tagline: 'Better Shop Better Business',
  badge: 'SOFTWARE OWNER',
  ownerName: 'Muhammad Waqas',
  whatsappNumber: '03228570782',
  mobileNumber: '03429634133',
  photoUrl: '/5c454cea45cc8c39a24b57a83fbbc5cf_0.webp',
};

export interface MartOwnerProfile {
  martName: string;
  badge: string;
  ownerName: string;
  designation?: string;
  mobileNumber: string;
  whatsappNumber?: string;
  address?: string;
  photoUrl: string;
  softwareName?: string;
  tagline?: string;
}

export const DEFAULT_MART_OWNER: MartOwnerProfile = {
  martName: 'WAQAS MART',
  badge: 'MART OWNER',
  ownerName: 'Fatima Bibi',
  designation: 'Proprietor & Manager',
  mobileNumber: '03228570782',
  whatsappNumber: '03228570782',
  address: 'Commercial Market, Multan, Pakistan',
  photoUrl: '/assets/aistudio/female_owner_portrait.svg',
};

// Backward compatibility alias
export const DEFAULT_OWNER_PROFILE: MartOwnerProfile = {
  ...DEFAULT_MART_OWNER,
  softwareName: 'WAQAS POS SOFTWARE',
  tagline: 'Better Shop Better Business',
};

export interface CandidateDevice {
  deviceId: string;
  deviceName: string;
  deviceType: 'Android Mobile' | 'Windows PC' | 'Tablet / iPad' | 'Web Browser';
  browser: string;
  os: string;
}

export interface PairingSession {
  pairingToken: string;
  manualCode: string;
  shopId?: string;
  createdAt: number;
  expiresAt: number;
  status: 'pending_scan' | 'pending_approval' | 'approved' | 'rejected' | 'expired' | 'cancelled';
  candidateDevice?: CandidateDevice;
  approvedDeviceId?: string;
}

export type SyncEventType =
  | 'store:sync'
  | 'sale:completed'
  | 'purchase:added'
  | 'purchase:updated'
  | 'purchase:deleted'
  | 'return:processed'
  | 'purchase_return:processed'
  | 'stock:updated'
  | 'customer:ledger_updated'
  | 'supplier:ledger_updated'
  | 'expenses:updated'
  | 'staff:updated'
  | 'daily_hisab:updated'
  | 'categories:updated'
  | 'printer:updated'
  | 'receipt:updated'
  | 'device:updated'
  | 'device:revoked'
  | 'device:pairing_request'
  | 'device:approved'
  | 'auth:shop_restricted'
  | 'subscription:alert'
  | 'subscription:expired'
  | 'subscription:renewed'
  | 'subscription:updated'
  | 'alerts:updated'
  | 'ping';

export interface SyncEvent {
  type: SyncEventType;
  sourceDeviceId?: string;
  timestamp: number;
  payload?: any;
}

export interface QueuedMutation {
  opId: string;
  action: string;
  payload: any;
  timestamp: number;
  baseSyncVersion?: number;
  retryCount: number;
  lastError?: string;
}

export interface SyncConflict {
  id: string;
  action: string;
  message: string;
  timestamp: number;
  localPayload?: any;
  serverVersion?: number;
}

export interface SyncStatusSnapshot {
  networkStatus: NetworkStatus;
  isOnline: boolean;
  sseConnected: boolean;
  pendingCount: number;
  conflicts: SyncConflict[];
  lastSyncTime: string;
  syncVersion: number;
  isRevoked: boolean;
}

export interface StoreFullState {
  products: Product[];
  transactions: SaleTransaction[];
  purchases: PurchaseTransaction[];
  customers: Customer[];
  customerLedgers: CustomerLedgerEntry[];
  saleReturns: SaleReturn[];
  suppliers: Supplier[];
  heldBills: HeldBill[];
  branding: StoreBranding;
  stockHistory?: StockTransaction[];
  purchaseReturns?: PurchaseReturn[];
  supplierLedgers?: SupplierLedgerEntry[];
  expenses?: ExpenseEntry[];
  staffList?: StaffMember[];
  printerSettings?: PrinterSettings;
  categories?: CategoryInfo[];
  dailyHisab?: Record<string, Record<string, Partial<DailyHisabRow>>>;
  receiptSettings?: ReceiptSettings;
  cctvCameras?: CctvCamera[];
  dvrConfig?: DvrNvrConfig;
  cctvGroups?: string[];
  cctvMotionEvents?: CctvMotionEvent[];
  cctvSettings?: CctvSystemSettings;
  priceSearchHistory?: OnlinePriceSearchQueryRecord[];
  priceSearchFavourites?: OnlinePriceFavouriteItem[];
  priceSearchComparisons?: SavedPriceComparisonRecord[];
  productBatches?: ProductBatch[];
  inventoryAlertSettings?: InventoryAlertSettings;
  syncVersion?: number;
  lastUpdated?: string;
}

export type ReceiptPaperSize = '58mm' | '80mm' | 'a4';
export type OwnerPhotoShape = 'circle' | 'rounded' | 'square';
export type OwnerPhotoSize = 'small' | 'medium' | 'large' | 'xlarge';
export type OwnerPhotoPosition = 'top_above_name' | 'below_name' | 'below_logo';

export interface ReceiptSettings {
  // Store & Owner Identity
  storeName: string;
  storeUrduName?: string;
  ownerName: string;
  ownerPhotoUrl?: string;
  ownerPhotoShape: OwnerPhotoShape;
  ownerPhotoSize: OwnerPhotoSize;
  ownerPhotoPosition: OwnerPhotoPosition;
  showOwnerPhoto: boolean;

  // Logo & Header
  logoUrl?: string;
  showLogo: boolean;
  logoSize: 'small' | 'medium' | 'large';
  tagline: string;
  phone: string;
  address: string;
  email?: string;
  website?: string;

  // Messages & Titles
  receiptTitle: string; // e.g. "OFFICIAL CASH RECEIPT / کیش میمو"
  welcomeMessage: string; // e.g. "Welcome to WAQAS MART"
  thankYouMessage: string; // e.g. "Thank you for shopping at Waqas Mart!"
  thankYouUrduMessage?: string; // "آپ کی آمد اور خریداری کا بہت شکریہ"
  footerPromo: string; // e.g. "Exchange within 3 days with original bill."
  softwareCredit: string; // e.g. "WAQAS MART POS System"

  // Design, Colors & Typography
  paperSize: ReceiptPaperSize; // '58mm' | '80mm' | 'a4'
  primaryColor: string; // Rich emerald e.g. "#00a859" or "#065f46"
  accentColor: string; // Tasteful Gold accent e.g. "#d97706"
  headerBgColor: string; // e.g. "#064e3b" or "#00a859" or "transparent"
  fontSize: 'small' | 'medium' | 'large';
  fontFamily: 'sans' | 'mono' | 'serif';
  headerAlignment: 'center' | 'left';
  borderStyle: 'dashed' | 'solid' | 'double' | 'gradient';

  // Section Visibility Toggles
  showBarcode: boolean;
  showQrCode: boolean;
  showCashierName: boolean;
  showCustomerDetails: boolean;
  showItemizedDiscount: boolean;
  showTax: boolean;
  showPaymentMethod: boolean;
  showChangeDue: boolean;
  showFooterNotes: boolean;
}

export const DEFAULT_RECEIPT_SETTINGS: ReceiptSettings = {
  storeName: 'WAQAS MART',
  storeUrduName: 'وقاص مارٹ سپر مارکیٹ',
  ownerName: 'Waqas Ahmad (وقاص احمد)',
  ownerPhotoUrl: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=300&auto=format&fit=crop&q=80',
  ownerPhotoShape: 'circle',
  ownerPhotoSize: 'large',
  ownerPhotoPosition: 'top_above_name',
  showOwnerPhoto: true,

  logoUrl: '',
  showLogo: true,
  logoSize: 'medium',
  tagline: 'Quality Products • Better Life',
  phone: '0300-1234567 / 0321-9876543',
  address: 'Main Commercial Market, Supermarket Road, Shop #12',
  email: 'waqasmart.pos@gmail.com',
  website: 'www.waqasmart.pk',

  receiptTitle: 'OFFICIAL CASH MEMO / سیل رسید',
  welcomeMessage: 'WELCOME TO WAQAS MART',
  thankYouMessage: 'Thank you for shopping with us! Please visit again.',
  thankYouUrduMessage: 'آپ کی تشریف آوری اور خریداری کا بہت شکریہ!',
  footerPromo: 'تبدیلی کے لیے ۳ دن کے اندر اصل بل لانا ضروری ہے۔',
  softwareCredit: 'WAQAS MART POS System • Verified Bill',

  paperSize: '80mm',
  primaryColor: '#00a859',
  accentColor: '#d97706',
  headerBgColor: '#064e3b',
  fontSize: 'medium',
  fontFamily: 'sans',
  headerAlignment: 'center',
  borderStyle: 'dashed',

  showBarcode: true,
  showQrCode: true,
  showCashierName: true,
  showCustomerDetails: true,
  showItemizedDiscount: true,
  showTax: false,
  showPaymentMethod: true,
  showChangeDue: true,
  showFooterNotes: true,
};

// 1. SUPPLIER LEDGERS
export interface SupplierLedgerEntry {
  id: string;
  supplierId: string;
  date: string; // DD/MM/YYYY
  description: string;
  invoiceNumber?: string;
  debit: number; // Payment made to supplier (-)
  credit: number; // Purchase made / bill amount (+)
  runningBalance: number; // Running payable balance in Rs.
  paymentMethod?: string;
  notes?: string;
  createdAt: string;
}

// 2. EXPENSES
export type ExpenseCategory =
  | 'Electricity'
  | 'Rent'
  | 'Salary'
  | 'Transport'
  | 'Maintenance'
  | 'Other';

export interface ExpenseEntry {
  id: string;
  date: string; // DD/MM/YYYY
  category: ExpenseCategory;
  amount: number; // In Rs.
  paymentMethod: 'cash' | 'bank' | 'card' | 'wallet';
  description: string;
  paidTo?: string;
  receiptNo?: string;
  recordedBy: string;
  createdAt: string;
}

// 3. PURCHASE RETURNS
export interface PurchaseReturnItem {
  productId: string;
  productName: string;
  barcode: string;
  quantity: number;
  purchasePrice: number;
  lineTotal: number;
  reason?: string;
}

export interface PurchaseReturn {
  id: string;
  returnNumber: string; // e.g. "PR-10023"
  originalInvoiceNumber: string;
  originalPurchaseId?: string;
  supplierId: string;
  supplierName: string;
  date: string; // DD/MM/YYYY
  items: PurchaseReturnItem[];
  totalRefund: number;
  refundType: 'reduce_payable' | 'cash_refund';
  notes?: string;
  createdAt: string;
}

// 4. SECURITY AUDIT SUMMARY (NO LOCAL PIN/FINGERPRINT LOCKS)

// 5. CCTV DVR / NVR & IP CAMERAS
export type CctvCameraType =
  | 'ip'
  | 'rtsp'
  | 'onvif'
  | 'dvr'
  | 'nvr'
  | 'hls'
  | 'webrtc'
  | 'mjpeg';

export type CctvErrorCode =
  | 'OK'
  | 'CAMERA_DISCONNECTED'
  | 'AUTH_FAILED'
  | 'INVALID_IP_OR_URL'
  | 'UNSUPPORTED_FORMAT'
  | 'GATEWAY_UNAVAILABLE'
  | 'NETWORK_FAILURE';

export type CctvPlaybackProtocol =
  | 'hls'
  | 'mjpeg'
  | 'mp4'
  | 'webrtc'
  | 'snapshot-poll'
  | 'none';

export interface CctvCapabilities {
  liveVideo: boolean;
  audio: boolean;
  snapshot: boolean;
  ptz: boolean;
  recording: boolean;
  playback: boolean;
  playbackProtocol: CctvPlaybackProtocol;
}

export type CctvRecordingMode = 'manual' | 'continuous' | 'motion' | 'scheduled';

export interface CctvRecordingSchedule {
  enabled: boolean;
  days: number[]; // 0 (Sun) .. 6 (Sat)
  startTime: string; // "HH:MM"
  endTime: string;   // "HH:MM"
}

export interface CctvCamera {
  id: string;
  name: string;
  model?: string;
  group?: string;
  channelNumber: number;
  cameraType: CctvCameraType;
  ipAddress?: string;
  port?: number;
  username?: string;
  hasPassword?: boolean;
  streamUrlMasked?: string; // Sanitized URL with credentials redacted (never exposes password)
  /** @deprecated Legacy local field; stripped on server responses */
  streamUrl?: string;
  onvifPath?: string;
  status: 'online' | 'offline' | 'connecting';
  errorCode?: CctvErrorCode;
  lastError?: string;
  latencyMs?: number;
  location: string;
  description?: string;
  resolution: string;
  codec?: string;
  supportsPtz?: boolean;
  supportsAudio?: boolean;
  supportsRecording?: boolean;
  capabilities?: CctvCapabilities;
  isRecording?: boolean;
  recordingMode?: CctvRecordingMode;
  schedule?: CctvRecordingSchedule;
  motionDetectionEnabled?: boolean;
  motionSensitivity?: number;
  lastPing?: string;
  lastCheckedAt?: string;
  lastConnectedAt?: string;
  updatedAt?: string;
}

export interface CctvCameraInput {
  id?: string;
  name: string;
  model?: string;
  group?: string;
  channelNumber: number;
  cameraType: CctvCameraType;
  ipAddress?: string;
  port?: number;
  username?: string;
  password?: string;
  keepExistingPassword?: boolean;
  streamUrl?: string;
  keepExistingStreamUrl?: boolean;
  onvifPath?: string;
  location: string;
  description?: string;
  resolution?: string;
  supportsPtz?: boolean;
  supportsAudio?: boolean;
  recordingMode?: CctvRecordingMode;
  schedule?: CctvRecordingSchedule;
  motionDetectionEnabled?: boolean;
  motionSensitivity?: number;
}

export interface CctvConnectionTestResult {
  ok: boolean;
  status: 'online' | 'offline';
  errorCode: CctvErrorCode;
  message: string;
  latencyMs?: number;
  resolution?: string;
  codec?: string;
  capabilities: CctvCapabilities;
}

export interface CctvRecordingEntry {
  id: string;
  cameraId: string;
  cameraName: string;
  startedAt: string;
  endedAt?: string;
  durationSec?: number;
  sizeBytes: number;
  trigger?: 'manual' | 'scheduled' | 'continuous' | 'motion';
  status: 'recording' | 'ready' | 'failed';
}

export interface CctvMotionEvent {
  id: string;
  cameraId: string;
  cameraName: string;
  timestamp: string;
  confidenceScore: number;
  source: 'ffmpeg-frame-diff' | 'onvif-event';
  recordingId?: string;
  notes?: string;
}

export interface CctvStorageSummary {
  usedBytes: number;
  availableBytes: number | null;
  totalDiskBytes: number | null;
  maxStorageMb: number;
  retentionDays: number;
  autoDeleteExpired: boolean;
  warningThresholdPercent: number;
  warningTriggered: boolean;
  usagePercent: number;
  recordingsCount: number;
  perCamera: Array<{
    cameraId: string;
    cameraName: string;
    usedBytes: number;
    recordingsCount: number;
  }>;
}

export interface CctvSystemSettings {
  defaultGridLayout: '1x1' | '2x2' | '3x3' | '4x4';
  defaultRecordingMode: CctvRecordingMode;
  schedule: CctvRecordingSchedule;
  motionDetection: {
    enabled: boolean;
    sensitivity: number; // 1..100
    recordOnMotion: boolean;
    notifyInApp: boolean;
    alertSound: boolean;
  };
  storage: {
    retentionDays: number;
    maxStorageMb: number;
    autoDeleteExpired: boolean;
    warningThresholdPercent: number;
  };
  security: {
    pinEnabled: boolean;
    staffViewOnly: boolean;
  };
}

export interface CctvGatewayStatus {
  ffmpegAvailable: boolean;
  ffprobeAvailable: boolean;
  activeStreamsCount: number;
  activeRecordingsCount?: number;
  cloudEnvironment: boolean;
}

export interface DvrNvrConfig {
  brand: 'Hikvision' | 'Dahua' | 'Uniview' | 'CP PLUS' | 'Generic ONVIF' | 'Custom RTSP/IP';
  dvrIp: string;
  port: number;
  username: string;
  hasPassword?: boolean;
  channelCount: number;
  connected: boolean;
  lastCheckedAt?: string;
  lastError?: string;
}

// 6. ALL STAFF MANAGEMENT
export interface StaffSalaryPayment {
  id: string;
  date: string;
  month: string;
  amount: number;
  paymentMethod: string;
  notes?: string;
}

export interface StaffAttendanceRecord {
  id: string;
  date: string;
  status: 'present' | 'absent' | 'leave' | 'half_day';
  checkIn?: string;
  checkOut?: string;
}

export interface StaffModulePermissions {
  newSale: boolean;
  oldSale: boolean;
  newPurchase: boolean;
  oldPurchase: boolean;
  stock: boolean;
  products: boolean;
  customers: boolean;
  suppliers: boolean;
  expenses: boolean;
  reports: boolean;
  printing: boolean;
  settings: boolean;
  // Granular action & sensitive visibility permissions
  canEditPrice: boolean;
  canGiveDiscount: boolean;
  canDeleteItems: boolean;
  canAccessReports: boolean;
  canAccessSettings: boolean;
  canAccessLedgers: boolean;
  canViewCostAndProfit: boolean;
  canViewCctv?: boolean;
  canManageCctv?: boolean;
}

export const DEFAULT_STAFF_PERMISSIONS: StaffModulePermissions = {
  newSale: true,
  oldSale: true,
  newPurchase: false,
  oldPurchase: false,
  stock: true,
  products: false,
  customers: true,
  suppliers: false,
  expenses: false,
  reports: false,
  printing: true,
  settings: false,
  canEditPrice: false,
  canGiveDiscount: false,
  canDeleteItems: false,
  canAccessReports: false,
  canAccessSettings: false,
  canAccessLedgers: false,
  canViewCostAndProfit: false,
  canViewCctv: false,
  canManageCctv: false,
};

export interface StaffMember {
  id: string;
  employeeId: string; // e.g. "WM-EMP-001"
  name: string;
  photoUrl?: string;
  phone: string;
  address: string;
  role: 'Manager' | 'Cashier' | 'Sales Staff' | 'Stock Keeper' | 'Security' | 'Cleaner';
  department: 'Sales' | 'Inventory' | 'Accounts' | 'General Operations';
  joiningDate: string;
  salary: number; // Monthly base salary in Rs.
  username: string;
  passwordHash?: string;
  accountStatus: 'active' | 'suspended' | 'resigned';
  shift: 'Morning' | 'Evening' | 'Full Day' | 'Night';
  notes?: string;
  permissions: StaffModulePermissions;
  salaryPayments?: StaffSalaryPayment[];
  attendance?: StaffAttendanceRecord[];
  createdAt: string;
}

// ==============================================================
// 7. SUPER ADMIN, MULTI-SHOP SUBSCRIPTIONS & PAYMENT MANAGEMENT
// ==============================================================
export type SubscriptionPlanType =
  | 'hourly'
  | '1_day'
  | '7_days'
  | '1_month'
  | '3_months'
  | '6_months'
  | '8_months'
  | '12_months'
  | 'lifetime'
  | 'custom';
export type AccountStatus = 'active' | 'inactive' | 'expiring_soon' | 'expired' | 'terminated' | 'suspended' | 'blocked';
export type PaymentMethodType = 'Cash' | 'Easypaisa' | 'JazzCash' | 'Bank Transfer' | 'Other';
export type PaymentStatusType = 'Paid' | 'Partially Paid' | 'Unpaid' | 'Pending Verification';
export type SubscriptionDiscountType = 'fixed' | 'percent';
export type SubscriptionAlertMilestone = '7_days' | '3_days' | '1_day' | '12_hours' | '1_hour' | 'expired';

export interface SubscriptionPackageConfig {
  id: string;
  planKey: SubscriptionPlanType;
  name: string;
  description: string;
  enabled: boolean;
  durationType: 'hours' | 'days' | 'months' | 'lifetime';
  durationValue: number; // e.g., 1 for 1_month, 8 for 8_months, 24 or 1 for hourly, 0 for lifetime
  defaultPrice: number; // PKR
  sortOrder: number;
  updatedAt: string;
  updatedBy?: string;
}

export interface ShopCustomPricing {
  oneDay?: number;
  sevenDays?: number;
  hourlyRate?: number;
  lifetime?: number;
  oneMonth: number;
  threeMonths: number;
  sixMonths: number;
  eightMonths?: number;
  twelveMonths: number;
  customPricePerMonth: number;
  lastUpdated: string;
}

export interface ShopAccount {
  id: string; // Permanent Mart ID e.g. "SHOP-101"
  userId?: string; // Permanent Owner User ID e.g. "usr-shop101"
  shopName: string;
  ownerName: string;
  ownerUsername?: string;
  hasOwnerLogin?: boolean;
  email: string;
  phone: string;
  whatsapp: string;
  address: string;
  status: AccountStatus;
  plan: SubscriptionPlanType;
  startDate: string; // ISO date "YYYY-MM-DD"
  expiryDate: string; // ISO date "YYYY-MM-DD" or "LIFETIME"
  activationAt?: string; // Exact ISO-8601 activation timestamp
  expiryAt?: string | null; // Exact ISO-8601 expiry timestamp, null when isLifetime is true
  isLifetime?: boolean;
  hoursCount?: number;
  hourlyRateApplied?: number;
  agreedPrice?: number;
  discountType?: SubscriptionDiscountType;
  discountValue?: number;
  discount?: number;
  finalPrice?: number;
  paymentStatus?: PaymentStatusType;
  lastPaymentDate?: string;
  pricing: ShopCustomPricing;
  customPackagePrices?: Partial<Record<SubscriptionPlanType, number>>;
  initialPayment: number;
  remainingBalance: number;
  totalPaid: number;
  totalIncome: number;
  renewalsCount: number;
  terminatedAt?: string | null;
  terminationReason?: string;
  terminatedBy?: string;
  mustChangePasswordOnFirstLogin?: boolean;
  createdAt: string;
}

export interface SubscriptionPaymentRecord {
  id: string;
  receiptNumber: string; // e.g. "RCP-9821"
  shopId: string;
  shopName: string;
  ownerName: string;
  ownerEmail: string;
  plan: SubscriptionPlanType;
  durationLabel: string;
  hoursCount?: number;
  hourlyRateApplied?: number;
  paymentMode?: 'subscription_charge' | 'balance_settlement' | 'renewal';
  totalAmount: number;
  discount: number;
  finalAmount: number;
  amountPaid: number;
  remainingBalance: number;
  paymentMethod: PaymentMethodType;
  paymentDate: string;
  transactionReference?: string;
  confirmedBy: string; // "Muhammad Waqas"
  notes?: string;
  status: PaymentStatusType;
  createdAt: string;
  updatedAt?: string;
  updatedBy?: string;
}

export interface SubscriptionRenewalRecord {
  id: string;
  shopId: string;
  shopName: string;
  plan: SubscriptionPlanType;
  previousPlan?: SubscriptionPlanType;
  durationDays: number;
  durationLabel?: string;
  hoursCount?: number;
  hourlyRateApplied?: number;
  isLifetime?: boolean;
  previousExpiry: string;
  newExpiry: string;
  previousExpiryAt?: string | null;
  newExpiryAt?: string | null;
  paymentReceiptNumber: string;
  agreedPrice?: number;
  discount?: number;
  finalAmount?: number;
  amountPaid?: number;
  remainingBalance?: number;
  amount: number;
  notes?: string;
  renewedAt: string;
  confirmedBy: string;
}

export interface SubscriptionPriceHistoryEntry {
  id: string;
  planKey:
    | 'oneDay'
    | 'sevenDays'
    | 'hourlyRate'
    | 'lifetime'
    | 'oneMonth'
    | 'threeMonths'
    | 'sixMonths'
    | 'eightMonths'
    | 'twelveMonths'
    | 'customMartPrice';
  planLabel: string;
  shopId?: string;
  shopName?: string;
  previousPrice: number;
  newPrice: number;
  changedBy: string;
  changedAt: string;
  notes?: string;
}

export interface SubscriptionLifecycleEvent {
  id: string;
  shopId: string;
  shopName: string;
  eventType:
    | 'CREATED'
    | 'PACKAGE_SELECTED'
    | 'PACKAGE_CHANGED'
    | 'PRICE_CHANGED'
    | 'RENEWED'
    | 'EXTENDED'
    | 'PAYMENT'
    | 'PAYMENT_RECEIVED'
    | 'PAYMENT_UPDATED'
    | 'DISCOUNT_APPLIED'
    | 'ACTIVATED'
    | 'SUSPENDED'
    | 'REACTIVATED'
    | 'EXPIRED'
    | 'TERMINATED'
    | 'PLAN_CHANGED'
    | 'RENEWAL_REQUESTED'
    | 'RENEWAL_APPROVED'
    | 'RENEWAL_REJECTED';
  userId?: string;
  plan?: SubscriptionPlanType;
  previousPlan?: SubscriptionPlanType;
  newPlan?: SubscriptionPlanType;
  durationLabel?: string;
  agreedPrice?: number;
  discountType?: SubscriptionDiscountType;
  discountValue?: number;
  discount?: number;
  finalAmount?: number;
  amountPaid?: number;
  remainingBalance?: number;
  previousValue?: string;
  newValue?: string;
  expiryAt?: string | null;
  previousExpiryAt?: string | null;
  newExpiryAt?: string | null;
  activationAt?: string | null;
  terminatedAt?: string | null;
  terminationReason?: string;
  receiptNumber?: string;
  notes?: string;
  actor: string;
  timestamp: string;
}

export interface MartRenewalRequest {
  id: string;
  shopId: string;
  shopName: string;
  userId?: string;
  ownerName: string;
  ownerUsername?: string;
  currentPlan: SubscriptionPlanType;
  currentExpiryAt?: string | null;
  requestedPlan: SubscriptionPlanType;
  requestedHours?: number;
  packageName?: string;
  originalPrice: number;
  discountType: SubscriptionDiscountType;
  discountValue: number;
  discountAmount: number;
  finalAmount: number;
  amountPaid: number;
  remainingBalance: number;
  paymentMethod: PaymentMethodType;
  transactionReference?: string;
  paymentDate?: string;
  notes?: string;
  status: 'pending' | 'approved' | 'rejected';
  requestedAt: string;
  requestedBy: string;
  reviewedAt?: string;
  reviewedBy?: string;
  reviewNotes?: string;
  receiptNumber?: string;
}

export interface SubscriptionExpiryAlertRecord {
  id: string;
  shopId: string;
  shopName: string;
  milestone: SubscriptionAlertMilestone;
  title: string;
  message: string;
  expiryAt: string;
  remainingLabel: string;
  createdAt: string;
  readByShopAt?: string | null;
  channels: ('in_app' | 'sse')[];
}

// ==============================================================
// 8. MULTI-TENANT AUTHENTICATION, SUPER ADMIN, ROLES & AUDIT LOGS
// ==============================================================
export type UserRole = 'SUPER_ADMIN' | 'SHOP_OWNER' | 'STAFF';

export interface SuperAdminAccount {
  id: string;
  gmail: string;
  googleSub?: string;
  mobile?: string;
  fullName: string;
  status: 'active';
  verifiedGmail: boolean;
  verifiedMobile?: boolean;
  createdAt: string;
  lastLoginAt?: string;
}

export interface BootstrapAuthStatus {
  superAdminConfigured: boolean;
  superAdminSetupLocked?: boolean;
  registrationDisabled?: boolean;
  googleOAuthEnabled?: boolean;
}

export interface AuthUser {
  id: string;
  email?: string;
  gmail?: string;
  username?: string;
  fullName: string;
  phone?: string;
  mobile?: string;
  whatsapp?: string;
  role: UserRole;
  shopId?: string;
  shopName?: string;
  staffId?: string;
  permissions?: StaffModulePermissions;
  verifiedGmail?: boolean;
  verifiedMobile?: boolean;
  mustChangePasswordOnFirstLogin?: boolean;
  createdAt: string;
}

export interface AuthSession {
  token: string;
  user: AuthUser;
  shop?: ShopAccount;
  expiresAt?: string;
  policyVersion?: string;
  serverNowMs?: number;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  action: string;
  actorEmail: string;
  actorRole: UserRole;
  ipAddress?: string;
  shopId?: string;
  details: string;
}

export interface DefaultSubscriptionPricing {
  oneDay: number;
  sevenDays: number;
  hourlyRate: number;
  lifetime: number;
  oneMonth: number;
  threeMonths: number;
  sixMonths: number;
  eightMonths: number;
  twelveMonths: number;
  previousPrices?: Partial<
    Record<
      | 'oneDay'
      | 'sevenDays'
      | 'hourlyRate'
      | 'lifetime'
      | 'oneMonth'
      | 'threeMonths'
      | 'sixMonths'
      | 'eightMonths'
      | 'twelveMonths',
      number
    >
  >;
  lastUpdated?: string;
  updatedBy?: string;
}

// ==============================================================
// 9. STOCK TRANSACTION HISTORY & PROTECTION
// ==============================================================
export type StockTransactionType =
  | 'Purchase'
  | 'Purchase Edit'
  | 'Purchase Cancel'
  | 'Stock Adjustment'
  | 'Sale'
  | 'Sale Return'
  | 'Purchase Return'
  | 'Opening Stock';

export interface StockTransaction {
  id: string;
  productId: string;
  productName: string;
  barcode?: string;
  previousStock: number;
  quantityChange: number; // + for restock, - for deduction
  newStock: number;
  transactionType: StockTransactionType;
  invoiceNumber: string;
  dateTime: string;
  userName?: string;
  notes?: string;
}

// ==============================================================
// 10. COMPLETE PRINTER SYSTEM SETTINGS
// ==============================================================
export type PrinterConnectionType = 'system' | 'bluetooth' | 'usb' | 'network';
export type PrinterPaperSize = '58mm' | '80mm' | 'a4';

export interface PrinterSettings {
  connectionType: PrinterConnectionType;
  printerName: string;
  defaultReceiptSize: PrinterPaperSize; // For thermal bills & receipts (58mm / 80mm / a4)
  defaultReportSize: 'a4' | '80mm'; // For reports & ledgers (default a4)
  autoCut: boolean;
  openCashDrawer: boolean;
  networkPrinterHost?: string;
  networkPrinterPort?: number;
  bluetoothDeviceName?: string;
  usbDeviceName?: string;
  copies: number;
}

export const DEFAULT_PRINTER_SETTINGS: PrinterSettings = {
  connectionType: 'system',
  printerName: 'System / Wi-Fi / Android Default Printer',
  defaultReceiptSize: '80mm',
  defaultReportSize: 'a4',
  autoCut: true,
  openCashDrawer: false,
  networkPrinterHost: '',
  networkPrinterPort: 9100,
  copies: 1,
};

// ==============================================================
// 11. APP LOCK, BIOMETRIC WEBAUTHN & EXIT SECURITY
// ==============================================================
export type AppLockTimeoutOption = 'immediate' | '30s' | '1m' | '5m' | '10m' | '15m';
export type AppLockUnlockMethod = 'fingerprint' | 'pin' | 'password';

export interface WebAuthnCredentialRecord {
  id: string;
  rawIdBase64Url: string;
  publicKeySpkiBase64?: string;
  alg?: number;
  counter: number;
  deviceLabel: string;
  authenticatorType: string;
  transports?: string[];
  createdAt: string;
  lastUsedAt?: string;
}

export interface AppLockStoredConfig {
  enabled: boolean;
  pinSalt?: string;
  pinHash?: string;
  pinLength?: number;
  passwordSalt?: string;
  passwordHash?: string;
  defaultUnlockMethod: AppLockUnlockMethod;
  autoLockTimeout: AppLockTimeoutOption;
  requireAuthOnExit: boolean;
  requireAuthOnReopen: boolean;
  webauthnCredentials: WebAuthnCredentialRecord[];
  failedAttempts: number;
  lastFailedAt?: string;
  lockedOutUntil?: string;
  updatedAt?: string;
}

export interface AppLockPublicCredential {
  id: string;
  rawIdBase64Url: string;
  deviceLabel: string;
  authenticatorType: string;
  transports?: string[];
  createdAt: string;
  lastUsedAt?: string;
}

export interface AppLockPublicConfig {
  enabled: boolean;
  hasPin: boolean;
  pinLength: number;
  hasPassword: boolean;
  defaultUnlockMethod: AppLockUnlockMethod;
  autoLockTimeout: AppLockTimeoutOption;
  requireAuthOnExit: boolean;
  requireAuthOnReopen: boolean;
  webauthnCredentials: AppLockPublicCredential[];
  failedAttempts: number;
  lastFailedAt?: string;
  lockedOutUntil?: string;
  updatedAt?: string;
}

export const DEFAULT_APP_LOCK_PUBLIC_CONFIG: AppLockPublicConfig = {
  enabled: false,
  hasPin: false,
  pinLength: 4,
  hasPassword: false,
  defaultUnlockMethod: 'pin',
  autoLockTimeout: '1m',
  requireAuthOnExit: true,
  requireAuthOnReopen: true,
  webauthnCredentials: [],
  failedAttempts: 0,
};

// ==============================================================
// 12. GOOGLE ONLINE PRODUCT PRICE SEARCH SYSTEM
// ==============================================================
export type OnlinePriceSearchMode = 'name' | 'barcode' | 'item_code' | 'google_live' | 'online_price';
export type OnlinePriceRegionFilter = 'all' | 'pakistan' | 'international';
export type OnlinePriceMatchQuality = 'exact' | 'possible' | 'mismatch';
export type OnlinePriceAvailability = 'in_stock' | 'out_of_stock' | 'limited' | 'unverified';
export type OnlinePriceBarcodeStatus = 'found' | 'not_found' | 'error' | 'not_applicable';
export type OnlinePriceProviderSource =
  | 'google_cse_offer'
  | 'google_cse_web'
  | 'serpapi_shopping'
  | 'openfoodfacts';

export interface OnlinePriceResultItem {
  id: string;
  title: string;
  brand?: string;
  model?: string;
  category?: string;
  barcode?: string;
  packSize?: string;
  websiteName: string;
  websiteDomain: string;
  websiteUrl: string;
  imageUrl?: string;
  price: number | null;
  currency: string | null;
  priceDisplay: string;
  hasVerifiedPrice: boolean;
  availability: OnlinePriceAvailability;
  availabilityLabel: string;
  region: 'pakistan' | 'international';
  sourceType: OnlinePriceProviderSource;
  sourceLabel: string;
  matchQuality: OnlinePriceMatchQuality;
  matchScore: number;
  matchReason: string;
  mismatchWarning?: string;
  snippet?: string;
  lastCheckedAt: string;
  cached: boolean;
}

export interface OnlinePriceCurrencyComparison {
  currency: string;
  comparableCount: number;
  websiteCount: number;
  lowestPrice: number;
  lowestItemId: string;
  lowestWebsite: string;
  highestPrice: number;
  highestItemId: string;
  highestWebsite: string;
  averagePrice: number | null;
}

export interface OnlinePriceComparisonSummary {
  totalResults: number;
  verifiedPricedCount: number;
  exactMatchCount: number;
  pakistaniCount: number;
  internationalCount: number;
  hasExactMatch: boolean;
  currencyComparisons: OnlinePriceCurrencyComparison[];
  primaryPkrComparison: OnlinePriceCurrencyComparison | null;
}

export interface OnlinePriceResolvedProductMeta {
  productName?: string;
  brand?: string;
  model?: string;
  category?: string;
  barcode?: string;
  packSize?: string;
  imageUrl?: string;
  countries?: string;
  stores?: string;
  source?: string;
}

export interface OnlinePriceLocalShopMatch {
  id: string;
  name: string;
  barcode?: string;
  sku?: string;
  category?: string;
  salePrice: number;
  purchasePrice?: number | null;
  stock: number;
  unit: string;
  canViewPurchasePrice: boolean;
}

export interface OnlinePriceSearchQueryRecord {
  id: string;
  query: string;
  searchMode: OnlinePriceSearchMode;
  barcode?: string;
  itemCode?: string;
  brand?: string;
  model?: string;
  category?: string;
  region: OnlinePriceRegionFilter;
  searchedAt: string;
  resultCount: number;
  verifiedPricedCount: number;
  lowestPkrPrice?: number | null;
  lowestWebsite?: string;
  localProductId?: string;
  localProductName?: string;
  cached: boolean;
}

export interface OnlinePriceFavouriteItem {
  id: string;
  title: string;
  query: string;
  searchMode: OnlinePriceSearchMode;
  barcode?: string;
  itemCode?: string;
  brand?: string;
  model?: string;
  category?: string;
  websiteName?: string;
  websiteUrl?: string;
  imageUrl?: string;
  price?: number | null;
  currency?: string | null;
  localProductId?: string;
  savedAt: string;
}

export interface SavedPriceComparisonRecord {
  id: string;
  query: string;
  searchedAt: string;
  savedAt: string;
  localProductId?: string;
  localProductName?: string;
  localSalePrice?: number;
  lowestPkrPrice?: number | null;
  averagePkrPrice?: number | null;
  highestPkrPrice?: number | null;
  websiteCount: number;
  results: OnlinePriceResultItem[];
}

export interface OnlinePriceProviderStatus {
  googleCseConfigured: boolean;
  googleCseApiKeySet?: boolean;
  googleCseCxSet?: boolean;
  serpApiConfigured: boolean;
  openFoodFactsEnabled: boolean;
  hasLiveShoppingOrSearchProvider: boolean;
  missingKeys?: Array<'GOOGLE_CSE_API_KEY' | 'GOOGLE_CSE_CX' | 'SERPAPI_API_KEY'>;
  requiredMissingKeys?: Array<'GOOGLE_CSE_API_KEY' | 'GOOGLE_CSE_CX'>;
  optionalMissingKeys?: Array<'SERPAPI_API_KEY'>;
  missingConfigSummary: string;
  setupInstructions: string[];
}

export interface OnlinePriceProviderError {
  provider: 'google_cse' | 'serpapi' | 'openfoodfacts';
  code: 'INVALID_API_KEY' | 'INVALID_CX' | 'API_NOT_ENABLED' | 'QUOTA_EXCEEDED' | 'NETWORK_ERROR' | 'UPSTREAM_ERROR';
  message: string;
}

export interface OnlinePriceSearchResponse {
  success: boolean;
  query: string;
  normalizedQuery: string;
  searchMode: OnlinePriceSearchMode;
  region: OnlinePriceRegionFilter;
  searchedAt: string;
  cached: boolean;
  cacheExpiresAt?: string;
  providerStatus: OnlinePriceProviderStatus;
  barcodeStatus?: OnlinePriceBarcodeStatus;
  barcodeMessage?: string;
  resolvedMeta?: OnlinePriceResolvedProductMeta;
  localProductMatch?: OnlinePriceLocalShopMatch | null;
  results: OnlinePriceResultItem[];
  comparison: OnlinePriceComparisonSummary;
  providerErrors?: OnlinePriceProviderError[];
  warnings: string[];
  notices: string[];
}

// ==============================================================
// 13. COMPLETE EXPIRY & LOW STOCK ALERT AND REPORT SYSTEM
// ==============================================================
export type ExpiryAlertStatus = 'expired' | 'urgent' | 'expiring_soon' | 'safe' | 'missing';
export type StockAlertStatus = 'out_of_stock' | 'low_stock' | 'running_low' | 'adequate' | 'unconfigured';

export interface InventoryAlertSettings {
  urgentDays: number; // Default 7 (1-7 days remaining)
  expiringSoonDays: number; // Default 30 (8-30 days remaining)
  runningLowExtraUnits: number; // Default 5 (minStock < stock <= minStock + extra)
  updatedAt?: string;
  updatedBy?: string;
}

export const DEFAULT_INVENTORY_ALERT_SETTINGS: InventoryAlertSettings = {
  urgentDays: 7,
  expiringSoonDays: 30,
  runningLowExtraUnits: 5,
};

export interface ProductBatch {
  id: string;
  productId: string;
  productName: string;
  barcode?: string;
  sku?: string;
  category?: string;
  imageUrl?: string;
  batchNumber: string;
  purchaseId?: string;
  purchaseDate?: string; // YYYY-MM-DD or DD/MM/YYYY
  expiryDate?: string; // YYYY-MM-DD (empty if missing)
  initialQty: number;
  remainingQty: number;
  purchasePrice: number;
  supplierId?: string;
  supplierName?: string;
  supplierInvoiceNo?: string;
  createdAt: string;
  updatedAt?: string;
  isDerivedLegacy?: boolean;
}

export interface ExpiryAlertRow {
  batchId: string;
  productId: string;
  productName: string;
  imageUrl?: string;
  barcode: string;
  sku: string;
  category: string;
  unit: string;
  batchNumber: string;
  availableQty: number;
  purchaseDate: string;
  expiryDate: string;
  daysRemaining: number | null;
  purchasePrice: number | null;
  totalStockValue: number | null;
  supplierId: string;
  supplierName: string;
  supplierInvoiceNo: string;
  expiryStatus: ExpiryAlertStatus;
  expiryStatusLabel: string;
  isDerivedLegacy?: boolean;
}

export interface LowStockAlertRow {
  productId: string;
  productName: string;
  imageUrl?: string;
  barcode: string;
  sku: string;
  category: string;
  unit: string;
  currentStock: number;
  minStockLevel: number | null;
  warningLevel: number | null;
  shortageQty: number;
  purchasePrice: number | null;
  salePrice: number;
  totalStockValue: number | null;
  supplierId: string;
  supplierName: string;
  lastPurchaseDate: string;
  stockStatus: StockAlertStatus;
  stockStatusLabel: string;
}

export interface CombinedInventoryAlertRow {
  rowKey: string;
  productId: string;
  batchId?: string;
  productName: string;
  imageUrl?: string;
  barcode: string;
  sku: string;
  category: string;
  unit: string;
  batchNumber: string;
  currentStock: number;
  batchQty: number | null;
  minStockLevel: number | null;
  warningLevel: number | null;
  shortageQty: number;
  purchaseDate: string;
  expiryDate: string;
  daysRemaining: number | null;
  purchasePrice: number | null;
  salePrice: number;
  totalStockValue: number | null;
  supplierId: string;
  supplierName: string;
  supplierInvoiceNo: string;
  expiryStatus: ExpiryAlertStatus;
  expiryStatusLabel: string;
  stockStatus: StockAlertStatus;
  stockStatusLabel: string;
  hasExpiryAlert: boolean;
  hasStockAlert: boolean;
  hasDualAlert: boolean;
  alertBadges: string[];
}

export interface InventoryAlertSummaryTotals {
  asOfDate: string;
  settings: InventoryAlertSettings;
  expiredBatchesCount: number;
  urgentBatchesCount: number;
  expiringSoonBatchesCount: number;
  totalExpiringSoonWithUrgentCount: number;
  missingExpiryBatchesCount: number;
  outOfStockCount: number;
  lowStockOnlyCount: number;
  runningLowCount: number;
  totalLowAndRunningLowCount: number;
  unconfiguredMinStockCount: number;
  dualAlertProductsCount: number;
  totalInventoryAlerts: number;
  expiredUnitsTotal: number;
  expiringSoonUnitsTotal: number;
  expiredStockValue: number | null;
  expiringSoonStockValue: number | null;
  lowStockShortageUnitsTotal: number;
}

