import {
  type CombinedInventoryAlertRow,
  DEFAULT_INVENTORY_ALERT_SETTINGS,
  type ExpiryAlertRow,
  type ExpiryAlertStatus,
  type InventoryAlertSettings,
  type InventoryAlertSummaryTotals,
  type LowStockAlertRow,
  type Product,
  type ProductBatch,
  type PurchaseReturn,
  type PurchaseTransaction,
  type SaleReturn,
  type SaleTransaction,
  type StockAlertStatus,
} from '../types/pos.ts';
import { roundStockQty } from './stockValidation.ts';

function roundMoney(v: number): number {
  return Math.round((Number(v) || 0) * 100) / 100;
}

export function normalizeInventoryAlertSettings(
  raw?: Partial<InventoryAlertSettings> | null
): InventoryAlertSettings {
  const urgentDaysRaw = Number(raw?.urgentDays);
  const soonDaysRaw = Number(raw?.expiringSoonDays);
  const extraUnitsRaw = Number(raw?.runningLowExtraUnits);

  const urgentDays =
    Number.isFinite(urgentDaysRaw) && urgentDaysRaw >= 1
      ? Math.min(365, Math.floor(urgentDaysRaw))
      : DEFAULT_INVENTORY_ALERT_SETTINGS.urgentDays;
  const expiringSoonDays =
    Number.isFinite(soonDaysRaw) && soonDaysRaw >= urgentDays
      ? Math.min(730, Math.floor(soonDaysRaw))
      : Math.max(urgentDays, DEFAULT_INVENTORY_ALERT_SETTINGS.expiringSoonDays);
  const runningLowExtraUnits =
    Number.isFinite(extraUnitsRaw) && extraUnitsRaw >= 0
      ? Math.min(10000, Math.round(extraUnitsRaw * 100) / 100)
      : DEFAULT_INVENTORY_ALERT_SETTINGS.runningLowExtraUnits;

  return {
    urgentDays,
    expiringSoonDays,
    runningLowExtraUnits,
    updatedAt: raw?.updatedAt,
    updatedBy: raw?.updatedBy,
  };
}

/**
 * Returns local calendar date formatted as YYYY-MM-DD.
 */
export function getLocalTodayIsoDate(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Normalizes any supported date string (YYYY-MM-DD, YYYY-MM-DDTHH:mm..., DD/MM/YYYY, DD-MM-YYYY)
 * into a strict calendar YYYY-MM-DD ISO string, or empty string if invalid/absent.
 */
export function parseExpiryDateIso(raw?: string | null): string {
  const str = String(raw || '').trim();
  if (!str) return '';

  // Match YYYY-MM-DD or YYYY-MM-DDTHH...
  const isoMatch = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s].*)?$/.exec(str);
  if (isoMatch) {
    const y = Number(isoMatch[1]);
    const m = Number(isoMatch[2]);
    const d = Number(isoMatch[3]);
    if (isValidYmd(y, m, d)) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return '';
  }

  // Match DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = /^(\d{1,2})[/\-](\d{1,2})[/\-](\d{4})$/.exec(str);
  if (dmyMatch) {
    const d = Number(dmyMatch[1]);
    const m = Number(dmyMatch[2]);
    const y = Number(dmyMatch[3]);
    if (isValidYmd(y, m, d)) {
      return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
    return '';
  }

  return '';
}

function isValidYmd(y: number, m: number, d: number): boolean {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return false;
  if (y < 1900 || y > 2200 || m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function isoDateToUtcMs(iso: string): number | null {
  const clean = parseExpiryDateIso(iso);
  if (!clean) return null;
  const [y, m, d] = clean.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

/**
 * Computes exact whole calendar days remaining from `asOfDateIso` to `expiryIso`.
 * - Negative means already passed (-1 = yesterday).
 * - 0 means expires today.
 * - Positive means future days remaining (+1 = tomorrow, +7 = 7 days left).
 */
export function computeDaysRemaining(
  expiryIso?: string | null,
  asOfDateIso: string = getLocalTodayIsoDate()
): number | null {
  const expMs = isoDateToUtcMs(expiryIso || '');
  const asOfMs = isoDateToUtcMs(asOfDateIso) ?? isoDateToUtcMs(getLocalTodayIsoDate());
  if (expMs === null || asOfMs === null) return null;
  return Math.round((expMs - asOfMs) / 86400000);
}

export function classifyExpiryStatus(
  expiryDate?: string | null,
  settingsInput?: Partial<InventoryAlertSettings> | null,
  asOfDateIso: string = getLocalTodayIsoDate()
): {
  status: ExpiryAlertStatus;
  label: string;
  daysRemaining: number | null;
  normalizedExpiryDate: string;
} {
  const normalizedExpiryDate = parseExpiryDateIso(expiryDate);
  if (!normalizedExpiryDate) {
    return {
      status: 'missing',
      label: 'Expiry Date Not Entered',
      daysRemaining: null,
      normalizedExpiryDate: '',
    };
  }

  const settings = normalizeInventoryAlertSettings(settingsInput);
  const days = computeDaysRemaining(normalizedExpiryDate, asOfDateIso);
  if (days === null) {
    return {
      status: 'missing',
      label: 'Expiry Date Not Entered',
      daysRemaining: null,
      normalizedExpiryDate: '',
    };
  }

  if (days < 0) {
    return {
      status: 'expired',
      label: 'EXPIRED',
      daysRemaining: days,
      normalizedExpiryDate,
    };
  }

  if (days === 0) {
    return {
      status: 'expired',
      label: 'EXPIRED TODAY',
      daysRemaining: 0,
      normalizedExpiryDate,
    };
  }

  if (days <= settings.urgentDays) {
    return {
      status: 'urgent',
      label: 'URGENT',
      daysRemaining: days,
      normalizedExpiryDate,
    };
  }

  if (days <= settings.expiringSoonDays) {
    return {
      status: 'expiring_soon',
      label: 'EXPIRING SOON',
      daysRemaining: days,
      normalizedExpiryDate,
    };
  }

  return {
    status: 'safe',
    label: 'SAFE',
    daysRemaining: days,
    normalizedExpiryDate,
  };
}

export function hasConfiguredMinStock(lowStockAlert?: number | null): boolean {
  if (lowStockAlert === undefined || lowStockAlert === null) return false;
  const num = Number(lowStockAlert);
  return Number.isFinite(num) && num >= 0;
}

export function classifyStockStatus(
  stockValue: number,
  lowStockAlert?: number | null,
  settingsInput?: Partial<InventoryAlertSettings> | null
): {
  status: StockAlertStatus;
  label: string;
  minStockLevel: number | null;
  warningLevel: number | null;
  shortageQty: number;
} {
  const stock = roundStockQty(Number(stockValue) || 0);
  const settings = normalizeInventoryAlertSettings(settingsInput);
  const configured = hasConfiguredMinStock(lowStockAlert);
  const minStockLevel = configured ? roundStockQty(Number(lowStockAlert)) : null;
  const warningLevel =
    minStockLevel !== null ? roundStockQty(minStockLevel + settings.runningLowExtraUnits) : null;

  if (stock <= 0) {
    return {
      status: 'out_of_stock',
      label: 'OUT OF STOCK',
      minStockLevel,
      warningLevel,
      shortageQty: minStockLevel !== null ? roundStockQty(Math.max(0, minStockLevel - Math.max(0, stock))) : 0,
    };
  }

  if (minStockLevel === null) {
    return {
      status: 'unconfigured',
      label: 'Min Stock Not Configured',
      minStockLevel: null,
      warningLevel: null,
      shortageQty: 0,
    };
  }

  if (stock <= minStockLevel) {
    return {
      status: 'low_stock',
      label: 'LOW STOCK',
      minStockLevel,
      warningLevel,
      shortageQty: roundStockQty(Math.max(0, minStockLevel - stock)),
    };
  }

  if (warningLevel !== null && stock <= warningLevel) {
    return {
      status: 'running_low',
      label: 'STOCK RUNNING LOW',
      minStockLevel,
      warningLevel,
      shortageQty: 0,
    };
  }

  return {
    status: 'adequate',
    label: 'IN STOCK',
    minStockLevel,
    warningLevel,
    shortageQty: 0,
  };
}

export function makeDefaultBatchNumber(purchaseInvoiceNo?: string, index = 0): string {
  const cleanInv = String(purchaseInvoiceNo || '')
    .replace(/[^A-Za-z0-9-]/g, '')
    .toUpperCase();
  if (cleanInv) {
    return index > 0 ? `${cleanInv}-B${index + 1}` : `${cleanInv}-B1`;
  }
  return `BATCH-${Date.now().toString(36).toUpperCase()}-${index + 1}`;
}

/**
 * Reconciles explicit productBatches when saving or editing a PurchaseTransaction.
 * - Positive purchase items create or update batch entries keyed by purchaseId + line index/productId/batchNumber.
 * - Negative purchase adjustment items deduct from batches using FEFO (nearest expiry first) without ever dropping remainingQty below 0.
 */
export function applyPurchaseToBatches(params: {
  batches: ProductBatch[];
  purchase: PurchaseTransaction;
  products: Product[];
  isEdit: boolean;
  existingPurchase?: PurchaseTransaction | null;
}): ProductBatch[] {
  const { batches, purchase, products, isEdit, existingPurchase } = params;
  const nowIso = new Date().toISOString();
  const productById = new Map<string, Product>();
  for (const p of products) productById.set(p.id, p);

  // If editing, first remove/reverse batches tied to this purchaseId cleanly
  let working = (batches || []).map((b) => ({ ...b }));
  if (isEdit && existingPurchase) {
    const oldProdAgg = new Map<string, number>();
    for (const item of existingPurchase.items || []) {
      const q = Number(item.quantity) || 0;
      if (q < 0) {
        oldProdAgg.set(item.productId, roundStockQty((oldProdAgg.get(item.productId) || 0) + Math.abs(q)));
      }
    }
    // Restore any negative deductions that old purchase caused before removing positive batches from old purchase
    for (const [productId, restoreQty] of oldProdAgg.entries()) {
      working = restockBatchesSimple(working, productId, restoreQty, nowIso);
    }
    working = working.filter(
      (b) => b.purchaseId !== existingPurchase.id && b.purchaseId !== purchase.id
    );
  }

  const purchaseDateIso = parseExpiryDateIso(purchase.purchaseDate) || getLocalTodayIsoDate();

  (purchase.items || []).forEach((item, idx) => {
    const qty = roundStockQty(Number(item.quantity) || 0);
    if (!item.productId || qty === 0) return;

    const prod = productById.get(item.productId);
    if (qty > 0) {
      const cleanExpiry = parseExpiryDateIso(item.expiryDate);
      const batchNo =
        String(item.batchNumber || '').trim() ||
        makeDefaultBatchNumber(purchase.purchaseInvoiceNo, idx);
      const batchId = `bat-${purchase.id}-${item.productId}-${idx}`;
      const newBatch: ProductBatch = {
        id: batchId,
        productId: item.productId,
        productName: item.productName || prod?.name || 'Product',
        barcode: item.barcode || prod?.barcode || '',
        sku: prod?.sku || '',
        category: prod?.category || '',
        imageUrl: prod?.imageUrl || item.imageUrl || '',
        batchNumber: batchNo,
        purchaseId: purchase.id,
        purchaseDate: purchaseDateIso,
        expiryDate: cleanExpiry || '',
        initialQty: qty,
        remainingQty: qty,
        purchasePrice: roundMoney(Number(item.purchaseCost) || prod?.costPrice || 0),
        supplierId: purchase.supplierId || '',
        supplierName: purchase.supplierName || '',
        supplierInvoiceNo: purchase.supplierInvoiceNo || purchase.purchaseInvoiceNo || '',
        createdAt: purchase.createdAt || nowIso,
        updatedAt: nowIso,
      };
      working.unshift(newBatch);
    } else if (qty < 0) {
      working = deductBatchesFEFOSingle(working, item.productId, Math.abs(qty), nowIso);
    }
  });

  return working;
}

export function reversePurchaseFromBatches(params: {
  batches: ProductBatch[];
  deletedPurchase: PurchaseTransaction;
}): ProductBatch[] {
  const { batches, deletedPurchase } = params;
  const nowIso = new Date().toISOString();
  let working = (batches || []).map((b) => ({ ...b }));

  const negRestoreByProd = new Map<string, number>();
  for (const item of deletedPurchase.items || []) {
    const q = Number(item.quantity) || 0;
    if (q < 0 && item.productId) {
      negRestoreByProd.set(
        item.productId,
        roundStockQty((negRestoreByProd.get(item.productId) || 0) + Math.abs(q))
      );
    }
  }
  for (const [productId, restoreQty] of negRestoreByProd.entries()) {
    working = restockBatchesSimple(working, productId, restoreQty, nowIso);
  }

  working = working.filter((b) => b.purchaseId !== deletedPurchase.id);
  return working;
}

function deductBatchesFEFOSingle(
  batches: ProductBatch[],
  productId: string,
  qtyToDeduct: number,
  nowIso: string
): ProductBatch[] {
  let remaining = roundStockQty(Math.max(0, qtyToDeduct));
  if (remaining <= 0) return batches;

  const candidateIndices = batches
    .map((b, i) => ({ b, i }))
    .filter(({ b }) => b.productId === productId && roundStockQty(b.remainingQty) > 0)
    .sort((a, b) => {
      const aExp = isoDateToUtcMs(a.b.expiryDate || '');
      const bExp = isoDateToUtcMs(b.b.expiryDate || '');
      if (aExp !== null && bExp !== null) {
        if (aExp !== bExp) return aExp - bExp;
      } else if (aExp !== null) {
        return -1;
      } else if (bExp !== null) {
        return 1;
      }
      return String(a.b.createdAt || '').localeCompare(String(b.b.createdAt || ''));
    });

  const next = batches.map((b) => ({ ...b }));
  for (const { i } of candidateIndices) {
    if (remaining <= 0) break;
    const avail = roundStockQty(Math.max(0, next[i].remainingQty));
    const take = roundStockQty(Math.min(avail, remaining));
    next[i].remainingQty = roundStockQty(Math.max(0, avail - take));
    next[i].updatedAt = nowIso;
    remaining = roundStockQty(remaining - take);
  }
  return next;
}

export function deductBatchesFEFO(params: {
  batches: ProductBatch[];
  deductions: Array<{ productId: string; quantity: number }>;
}): ProductBatch[] {
  const nowIso = new Date().toISOString();
  let working = (params.batches || []).map((b) => ({ ...b }));
  for (const d of params.deductions || []) {
    const qty = roundStockQty(Number(d.quantity) || 0);
    if (!d.productId || qty <= 0) continue;
    working = deductBatchesFEFOSingle(working, d.productId, qty, nowIso);
  }
  return working;
}

function restockBatchesSimple(
  batches: ProductBatch[],
  productId: string,
  qtyToRestore: number,
  nowIso: string
): ProductBatch[] {
  let remaining = roundStockQty(Math.max(0, qtyToRestore));
  if (remaining <= 0) return batches;

  const candidateIndices = batches
    .map((b, i) => ({ b, i }))
    .filter(({ b }) => b.productId === productId && b.remainingQty < b.initialQty)
    .sort((a, b) => String(b.b.createdAt || '').localeCompare(String(a.b.createdAt || '')));

  const next = batches.map((b) => ({ ...b }));
  for (const { i } of candidateIndices) {
    if (remaining <= 0) break;
    const headroom = roundStockQty(Math.max(0, next[i].initialQty - next[i].remainingQty));
    const add = roundStockQty(Math.min(headroom, remaining));
    next[i].remainingQty = roundStockQty(next[i].remainingQty + add);
    next[i].updatedAt = nowIso;
    remaining = roundStockQty(remaining - add);
  }
  return next;
}

export function restockBatchesFromReturn(params: {
  batches: ProductBatch[];
  saleReturn: SaleReturn;
}): ProductBatch[] {
  const nowIso = new Date().toISOString();
  let working = (params.batches || []).map((b) => ({ ...b }));
  for (const item of params.saleReturn.items || []) {
    if (item.condition && item.condition !== 'resaleable') continue;
    const qty = roundStockQty(Number(item.quantity) || 0);
    if (!item.productId || qty <= 0) continue;
    working = restockBatchesSimple(working, item.productId, qty, nowIso);
  }
  return working;
}

export function deductBatchesOnPurchaseReturn(params: {
  batches: ProductBatch[];
  purchaseReturn: PurchaseReturn;
}): ProductBatch[] {
  return deductBatchesFEFO({
    batches: params.batches,
    deductions: (params.purchaseReturn.items || []).map((i) => ({
      productId: i.productId,
      quantity: Number(i.quantity) || 0,
    })),
  });
}

export function applySaleToBatches(params: {
  batches: ProductBatch[];
  sale: SaleTransaction;
}): ProductBatch[] {
  return deductBatchesFEFO({
    batches: params.batches,
    deductions: (params.sale.items || []).map((i) => ({
      productId: i.product?.id,
      quantity: Number(i.quantity) || 0,
    })),
  });
}

/**
 * Builds effective active batches combining explicit `productBatches` with legacy products
 * that carry an expiryDate or stock without batch rows yet (never invents missing expiry dates).
 */
export function deriveEffectiveBatches(params: {
  products: Product[];
  productBatches?: ProductBatch[];
  purchases?: PurchaseTransaction[];
}): ProductBatch[] {
  const { products, productBatches = [], purchases = [] } = params;
  const prodMap = new Map<string, Product>();
  for (const p of products || []) prodMap.set(p.id, p);

  const lastPurchaseByProduct = new Map<
    string,
    { purchaseDate: string; supplierId: string; supplierName: string; supplierInvoiceNo: string }
  >();
  for (const pur of purchases || []) {
    const pDate = parseExpiryDateIso(pur.purchaseDate) || String(pur.purchaseDate || '');
    for (const item of pur.items || []) {
      if (!item.productId || (Number(item.quantity) || 0) <= 0) continue;
      if (!lastPurchaseByProduct.has(item.productId)) {
        lastPurchaseByProduct.set(item.productId, {
          purchaseDate: pDate,
          supplierId: pur.supplierId || '',
          supplierName: pur.supplierName || '',
          supplierInvoiceNo: pur.supplierInvoiceNo || pur.purchaseInvoiceNo || '',
        });
      }
    }
  }

  const explicitActiveByProd = new Set<string>();
  const enrichedExplicit: ProductBatch[] = [];

  for (const b of productBatches || []) {
    const qty = roundStockQty(Number(b.remainingQty) || 0);
    if (qty <= 0) continue;
    const prod = prodMap.get(b.productId);
    if (!prod) continue;
    explicitActiveByProd.add(b.productId);
    const purMeta = lastPurchaseByProduct.get(b.productId);
    enrichedExplicit.push({
      ...b,
      productName: prod.name || b.productName,
      barcode: prod.barcode || b.barcode || '',
      sku: prod.sku || b.sku || '',
      category: prod.category || b.category || '',
      imageUrl: prod.imageUrl || b.imageUrl || '',
      purchasePrice: Number.isFinite(Number(b.purchasePrice)) ? Number(b.purchasePrice) : Number(prod.costPrice) || 0,
      supplierId: b.supplierId || prod.primarySupplierId || purMeta?.supplierId || '',
      supplierName: b.supplierName || prod.primarySupplierName || purMeta?.supplierName || '',
      supplierInvoiceNo:
        b.supplierInvoiceNo || prod.primarySupplierInvoiceNo || purMeta?.supplierInvoiceNo || '',
      purchaseDate: b.purchaseDate || prod.lastPurchaseDate || purMeta?.purchaseDate || '',
    });
  }

  // Synthesize read-only batch representation for legacy products with stock > 0 that have no active batch rows
  const legacyBatches: ProductBatch[] = [];
  for (const prod of products || []) {
    if (explicitActiveByProd.has(prod.id)) continue;
    const stock = roundStockQty(Number(prod.stock) || 0);
    if (stock <= 0) continue;
    const purMeta = lastPurchaseByProduct.get(prod.id);
    legacyBatches.push({
      id: `legacy-batch-${prod.id}`,
      productId: prod.id,
      productName: prod.name,
      barcode: prod.barcode || '',
      sku: prod.sku || '',
      category: prod.category || 'General',
      imageUrl: prod.imageUrl || '',
      batchNumber: prod.batchNumber || 'DEFAULT-BATCH',
      purchaseDate: prod.lastPurchaseDate || purMeta?.purchaseDate || '',
      expiryDate: parseExpiryDateIso(prod.expiryDate) || '',
      initialQty: stock,
      remainingQty: stock,
      purchasePrice: Number(prod.costPrice) || 0,
      supplierId: prod.primarySupplierId || purMeta?.supplierId || '',
      supplierName: prod.primarySupplierName || purMeta?.supplierName || '',
      supplierInvoiceNo: prod.primarySupplierInvoiceNo || purMeta?.supplierInvoiceNo || '',
      createdAt: '',
      isDerivedLegacy: true,
    });
  }

  return [...enrichedExplicit, ...legacyBatches];
}

export interface ExpiryAlertFilterOptions {
  q?: string;
  category?: string;
  supplierId?: string;
  supplierName?: string;
  batchNumber?: string;
  expiryDate?: string;
  statusFilter?: 'all_alerts' | 'expired' | 'urgent' | 'expiring_soon' | 'soon_and_urgent' | 'missing' | 'safe' | 'all';
  sort?: 'nearest_expiry' | 'lowest_stock' | 'highest_stock' | 'name_asc';
  asOfDateIso?: string;
  canViewCostAndProfit?: boolean;
  page?: number;
  pageSize?: number;
}

export function queryExpiryAlerts(params: {
  products: Product[];
  productBatches?: ProductBatch[];
  purchases?: PurchaseTransaction[];
  settings?: Partial<InventoryAlertSettings> | null;
  filters?: ExpiryAlertFilterOptions;
}): {
  rows: ExpiryAlertRow[];
  totalCount: number;
  totalAffectedQty: number;
  totalAffectedPurchaseValue: number | null;
  expiredCount: number;
  urgentCount: number;
  expiringSoonCount: number;
  missingCount: number;
  categories: string[];
  suppliers: Array<{ id: string; name: string }>;
} {
  const { products, productBatches, purchases, settings: settingsIn, filters = {} } = params;
  const settings = normalizeInventoryAlertSettings(settingsIn);
  const asOfDateIso = filters.asOfDateIso || getLocalTodayIsoDate();
  const canViewCost = filters.canViewCostAndProfit !== false;
  const effectiveBatches = deriveEffectiveBatches({ products, productBatches, purchases });
  const prodMap = new Map<string, Product>();
  for (const p of products || []) prodMap.set(p.id, p);

  const catSet = new Set<string>();
  const supMap = new Map<string, string>();

  const allMapped: ExpiryAlertRow[] = effectiveBatches.map((b) => {
    const prod = prodMap.get(b.productId);
    const exp = classifyExpiryStatus(b.expiryDate, settings, asOfDateIso);
    const qty = roundStockQty(Number(b.remainingQty) || 0);
    const cost = roundMoney(Number(b.purchasePrice ?? prod?.costPrice ?? 0));
    const cat = b.category || prod?.category || 'General';
    if (cat) catSet.add(cat);
    if (b.supplierName) supMap.set(b.supplierId || b.supplierName, b.supplierName);

    return {
      batchId: b.id,
      productId: b.productId,
      productName: b.productName || prod?.name || 'Product',
      imageUrl: b.imageUrl || prod?.imageUrl || '',
      barcode: b.barcode || prod?.barcode || '',
      sku: b.sku || prod?.sku || '',
      category: cat,
      unit: prod?.unit || 'Pcs',
      batchNumber: b.batchNumber || 'DEFAULT-BATCH',
      availableQty: qty,
      purchaseDate: b.purchaseDate || '',
      expiryDate: exp.normalizedExpiryDate,
      daysRemaining: exp.daysRemaining,
      purchasePrice: canViewCost ? cost : null,
      totalStockValue: canViewCost ? roundMoney(qty * cost) : null,
      supplierId: b.supplierId || '',
      supplierName: b.supplierName || '',
      supplierInvoiceNo: b.supplierInvoiceNo || '',
      expiryStatus: exp.status,
      expiryStatusLabel: exp.label,
      isDerivedLegacy: Boolean(b.isDerivedLegacy),
    };
  });

  const qLower = String(filters.q || '').trim().toLowerCase();
  const catFilter = String(filters.category || '').trim().toLowerCase();
  const supIdFilter = String(filters.supplierId || '').trim().toLowerCase();
  const supNameFilter = String(filters.supplierName || '').trim().toLowerCase();
  const batchFilter = String(filters.batchNumber || '').trim().toLowerCase();
  const exactExpiryFilter = parseExpiryDateIso(filters.expiryDate);
  const statusFilter = filters.statusFilter || 'all_alerts';

  let expiredCount = 0;
  let urgentCount = 0;
  let expiringSoonCount = 0;
  let missingCount = 0;

  const baseFiltered = allMapped.filter((r) => {
    if (qLower) {
      const hay = `${r.productName} ${r.barcode} ${r.sku} ${r.batchNumber}`.toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    if (catFilter && catFilter !== 'all' && r.category.toLowerCase() !== catFilter) return false;
    if (supIdFilter && supIdFilter !== 'all' && r.supplierId.toLowerCase() !== supIdFilter && r.supplierName.toLowerCase() !== supIdFilter) return false;
    if (supNameFilter && supNameFilter !== 'all' && !r.supplierName.toLowerCase().includes(supNameFilter)) return false;
    if (batchFilter && !r.batchNumber.toLowerCase().includes(batchFilter)) return false;
    if (exactExpiryFilter && r.expiryDate !== exactExpiryFilter) return false;

    if (r.expiryStatus === 'expired') expiredCount++;
    else if (r.expiryStatus === 'urgent') urgentCount++;
    else if (r.expiryStatus === 'expiring_soon') expiringSoonCount++;
    else if (r.expiryStatus === 'missing') missingCount++;
    return true;
  });

  const filtered = baseFiltered.filter((r) => {
    if (statusFilter === 'all') return true;
    if (statusFilter === 'all_alerts') {
      return r.expiryStatus === 'expired' || r.expiryStatus === 'urgent' || r.expiryStatus === 'expiring_soon';
    }
    if (statusFilter === 'soon_and_urgent') {
      return r.expiryStatus === 'urgent' || r.expiryStatus === 'expiring_soon';
    }
    return r.expiryStatus === statusFilter;
  });

  const sortBy = filters.sort || 'nearest_expiry';
  filtered.sort((a, b) => {
    if (sortBy === 'lowest_stock') {
      return a.availableQty - b.availableQty || a.productName.localeCompare(b.productName);
    }
    if (sortBy === 'highest_stock') {
      return b.availableQty - a.availableQty || a.productName.localeCompare(b.productName);
    }
    if (sortBy === 'name_asc') {
      return a.productName.localeCompare(b.productName);
    }
    // nearest_expiry: expired & smallest daysRemaining first; missing at bottom
    const da = a.daysRemaining === null ? Number.MAX_SAFE_INTEGER : a.daysRemaining;
    const db = b.daysRemaining === null ? Number.MAX_SAFE_INTEGER : b.daysRemaining;
    return da - db || a.productName.localeCompare(b.productName);
  });

  let totalAffectedQty = 0;
  let totalAffectedPurchaseValue = 0;
  for (const r of filtered) {
    totalAffectedQty = roundStockQty(totalAffectedQty + r.availableQty);
    if (canViewCost && r.totalStockValue !== null) {
      totalAffectedPurchaseValue = roundMoney(totalAffectedPurchaseValue + r.totalStockValue);
    }
  }

  const page = filters.page && filters.page > 0 ? Math.floor(filters.page) : 1;
  const pageSize = filters.pageSize && filters.pageSize > 0 ? Math.floor(filters.pageSize) : filtered.length || 50;
  const paged = filters.pageSize ? filtered.slice((page - 1) * pageSize, page * pageSize) : filtered;

  return {
    rows: paged,
    totalCount: filtered.length,
    totalAffectedQty,
    totalAffectedPurchaseValue: canViewCost ? totalAffectedPurchaseValue : null,
    expiredCount,
    urgentCount,
    expiringSoonCount,
    missingCount,
    categories: Array.from(catSet).sort(),
    suppliers: Array.from(supMap.entries()).map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export interface LowStockAlertFilterOptions {
  q?: string;
  category?: string;
  supplierId?: string;
  supplierName?: string;
  statusFilter?: 'all_alerts' | 'out_of_stock' | 'low_stock' | 'running_low' | 'unconfigured' | 'adequate' | 'all';
  sort?: 'lowest_stock' | 'highest_stock' | 'highest_shortage' | 'name_asc';
  canViewCostAndProfit?: boolean;
  page?: number;
  pageSize?: number;
}

export function queryLowStockAlerts(params: {
  products: Product[];
  purchases?: PurchaseTransaction[];
  settings?: Partial<InventoryAlertSettings> | null;
  filters?: LowStockAlertFilterOptions;
}): {
  rows: LowStockAlertRow[];
  totalCount: number;
  totalCurrentStock: number;
  totalShortageQty: number;
  totalStockValue: number | null;
  outOfStockCount: number;
  lowStockCount: number;
  runningLowCount: number;
  unconfiguredCount: number;
  categories: string[];
  suppliers: Array<{ id: string; name: string }>;
} {
  const { products, purchases = [], settings: settingsIn, filters = {} } = params;
  const settings = normalizeInventoryAlertSettings(settingsIn);
  const canViewCost = filters.canViewCostAndProfit !== false;

  const lastPurchaseByProd = new Map<
    string,
    { lastPurchaseDate: string; supplierId: string; supplierName: string }
  >();
  for (const pur of purchases || []) {
    const pDate = parseExpiryDateIso(pur.purchaseDate) || String(pur.purchaseDate || '');
    for (const item of pur.items || []) {
      if (!item.productId || (Number(item.quantity) || 0) <= 0) continue;
      if (!lastPurchaseByProd.has(item.productId)) {
        lastPurchaseByProd.set(item.productId, {
          lastPurchaseDate: pDate,
          supplierId: pur.supplierId || '',
          supplierName: pur.supplierName || '',
        });
      }
    }
  }

  const catSet = new Set<string>();
  const supMap = new Map<string, string>();

  const allMapped: LowStockAlertRow[] = (products || []).map((prod) => {
    const st = classifyStockStatus(prod.stock, prod.lowStockAlert, settings);
    const purMeta = lastPurchaseByProd.get(prod.id);
    const supplierId = prod.primarySupplierId || purMeta?.supplierId || '';
    const supplierName = prod.primarySupplierName || purMeta?.supplierName || '';
    const lastPurchaseDate = prod.lastPurchaseDate || purMeta?.lastPurchaseDate || '';
    const cat = prod.category || 'General';
    if (cat) catSet.add(cat);
    if (supplierName) supMap.set(supplierId || supplierName, supplierName);
    const currentStock = roundStockQty(Number(prod.stock) || 0);
    const cost = roundMoney(Number(prod.costPrice) || 0);

    return {
      productId: prod.id,
      productName: prod.name,
      imageUrl: prod.imageUrl || '',
      barcode: prod.barcode || '',
      sku: prod.sku || '',
      category: cat,
      unit: prod.unit || 'Pcs',
      currentStock,
      minStockLevel: st.minStockLevel,
      warningLevel: st.warningLevel,
      shortageQty: st.shortageQty,
      purchasePrice: canViewCost ? cost : null,
      salePrice: roundMoney(Number(prod.price) || 0),
      totalStockValue: canViewCost ? roundMoney(Math.max(0, currentStock) * cost) : null,
      supplierId,
      supplierName,
      lastPurchaseDate,
      stockStatus: st.status,
      stockStatusLabel: st.label,
    };
  });

  const qLower = String(filters.q || '').trim().toLowerCase();
  const catFilter = String(filters.category || '').trim().toLowerCase();
  const supIdFilter = String(filters.supplierId || '').trim().toLowerCase();
  const supNameFilter = String(filters.supplierName || '').trim().toLowerCase();
  const statusFilter = filters.statusFilter || 'all_alerts';

  let outOfStockCount = 0;
  let lowStockCount = 0;
  let runningLowCount = 0;
  let unconfiguredCount = 0;

  const baseFiltered = allMapped.filter((r) => {
    if (qLower) {
      const hay = `${r.productName} ${r.barcode} ${r.sku}`.toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    if (catFilter && catFilter !== 'all' && r.category.toLowerCase() !== catFilter) return false;
    if (supIdFilter && supIdFilter !== 'all' && r.supplierId.toLowerCase() !== supIdFilter && r.supplierName.toLowerCase() !== supIdFilter) return false;
    if (supNameFilter && supNameFilter !== 'all' && !r.supplierName.toLowerCase().includes(supNameFilter)) return false;

    if (r.stockStatus === 'out_of_stock') outOfStockCount++;
    else if (r.stockStatus === 'low_stock') lowStockCount++;
    else if (r.stockStatus === 'running_low') runningLowCount++;
    else if (r.stockStatus === 'unconfigured') unconfiguredCount++;
    return true;
  });

  const filtered = baseFiltered.filter((r) => {
    if (statusFilter === 'all') return true;
    if (statusFilter === 'all_alerts') {
      return (
        r.stockStatus === 'out_of_stock' ||
        r.stockStatus === 'low_stock' ||
        r.stockStatus === 'running_low'
      );
    }
    return r.stockStatus === statusFilter;
  });

  const sortBy = filters.sort || 'lowest_stock';
  filtered.sort((a, b) => {
    if (sortBy === 'highest_stock') {
      return b.currentStock - a.currentStock || a.productName.localeCompare(b.productName);
    }
    if (sortBy === 'highest_shortage') {
      return b.shortageQty - a.shortageQty || a.currentStock - b.currentStock;
    }
    if (sortBy === 'name_asc') {
      return a.productName.localeCompare(b.productName);
    }
    return a.currentStock - b.currentStock || b.shortageQty - a.shortageQty || a.productName.localeCompare(b.productName);
  });

  let totalCurrentStock = 0;
  let totalShortageQty = 0;
  let totalStockValue = 0;
  for (const r of filtered) {
    totalCurrentStock = roundStockQty(totalCurrentStock + r.currentStock);
    totalShortageQty = roundStockQty(totalShortageQty + r.shortageQty);
    if (canViewCost && r.totalStockValue !== null) {
      totalStockValue = roundMoney(totalStockValue + r.totalStockValue);
    }
  }

  const page = filters.page && filters.page > 0 ? Math.floor(filters.page) : 1;
  const pageSize = filters.pageSize && filters.pageSize > 0 ? Math.floor(filters.pageSize) : filtered.length || 50;
  const paged = filters.pageSize ? filtered.slice((page - 1) * pageSize, page * pageSize) : filtered;

  return {
    rows: paged,
    totalCount: filtered.length,
    totalCurrentStock,
    totalShortageQty,
    totalStockValue: canViewCost ? totalStockValue : null,
    outOfStockCount,
    lowStockCount,
    runningLowCount,
    unconfiguredCount,
    categories: Array.from(catSet).sort(),
    suppliers: Array.from(supMap.entries()).map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export interface CombinedAlertFilterOptions {
  q?: string;
  category?: string;
  supplierId?: string;
  supplierName?: string;
  batchNumber?: string;
  expiryDate?: string;
  alertType?:
    | 'all_alerts'
    | 'expired'
    | 'expiring_soon'
    | 'urgent'
    | 'low_stock'
    | 'running_low'
    | 'out_of_stock'
    | 'dual_alert'
    | 'missing_expiry'
    | 'unconfigured_min_stock';
  sort?: 'nearest_expiry' | 'lowest_stock' | 'highest_stock' | 'name_asc';
  asOfDateIso?: string;
  canViewCostAndProfit?: boolean;
  page?: number;
  pageSize?: number;
}

export function queryCombinedAlerts(params: {
  products: Product[];
  productBatches?: ProductBatch[];
  purchases?: PurchaseTransaction[];
  settings?: Partial<InventoryAlertSettings> | null;
  filters?: CombinedAlertFilterOptions;
}): {
  rows: CombinedInventoryAlertRow[];
  totalCount: number;
  expiredCount: number;
  expiringSoonCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  dualAlertCount: number;
  totalAffectedStockValue: number | null;
  categories: string[];
  suppliers: Array<{ id: string; name: string }>;
} {
  const { products, productBatches, purchases, settings: settingsIn, filters = {} } = params;
  const settings = normalizeInventoryAlertSettings(settingsIn);
  const asOfDateIso = filters.asOfDateIso || getLocalTodayIsoDate();
  const canViewCost = filters.canViewCostAndProfit !== false;

  const expiryAll = queryExpiryAlerts({
    products,
    productBatches,
    purchases,
    settings,
    filters: { statusFilter: 'all', asOfDateIso, canViewCostAndProfit: canViewCost },
  });
  const lowStockAll = queryLowStockAlerts({
    products,
    purchases,
    settings,
    filters: { statusFilter: 'all', canViewCostAndProfit: canViewCost },
  });

  const stockRowByProduct = new Map<string, LowStockAlertRow>();
  for (const s of lowStockAll.rows) stockRowByProduct.set(s.productId, s);

  const batchesByProduct = new Map<string, ExpiryAlertRow[]>();
  for (const b of expiryAll.rows) {
    const arr = batchesByProduct.get(b.productId) || [];
    arr.push(b);
    batchesByProduct.set(b.productId, arr);
  }

  const combinedRows: CombinedInventoryAlertRow[] = [];
  const catSet = new Set<string>();
  const supMap = new Map<string, string>();

  for (const prod of products || []) {
    const st = stockRowByProduct.get(prod.id);
    if (!st) continue;
    if (st.category) catSet.add(st.category);
    if (st.supplierName) supMap.set(st.supplierId || st.supplierName, st.supplierName);

    const hasStockAlert =
      st.stockStatus === 'out_of_stock' ||
      st.stockStatus === 'low_stock' ||
      st.stockStatus === 'running_low';

    const prodBatches = batchesByProduct.get(prod.id) || [];
    const alertBatches = prodBatches.filter(
      (b) => b.expiryStatus === 'expired' || b.expiryStatus === 'urgent' || b.expiryStatus === 'expiring_soon'
    );
    const missingBatches = prodBatches.filter((b) => b.expiryStatus === 'missing');

    if (
      prodBatches.length > 0 &&
      (alertBatches.length > 0 || missingBatches.length > 0 || hasStockAlert || st.stockStatus === 'unconfigured')
    ) {
      const targetBatches =
        alertBatches.length > 0
          ? alertBatches
          : missingBatches.length > 0
          ? missingBatches
          : [prodBatches[0]];
      for (const b of targetBatches) {
        const hasExpAlert =
          b.expiryStatus === 'expired' || b.expiryStatus === 'urgent' || b.expiryStatus === 'expiring_soon';
        const hasDualAlert = hasExpAlert && hasStockAlert;
        const badges: string[] = [];
        if (hasExpAlert) badges.push(b.expiryStatusLabel);
        else if (b.expiryStatus === 'missing') badges.push('Expiry Date Not Entered');
        if (hasStockAlert) badges.push(st.stockStatusLabel);
        else if (st.stockStatus === 'unconfigured') badges.push('Min Stock Not Configured');

        combinedRows.push({
          rowKey: `comb-${prod.id}-${b.batchId}`,
          productId: prod.id,
          batchId: b.batchId,
          productName: st.productName,
          imageUrl: st.imageUrl || b.imageUrl,
          barcode: st.barcode,
          sku: st.sku,
          category: st.category,
          unit: st.unit,
          batchNumber: b.batchNumber,
          currentStock: st.currentStock,
          batchQty: b.availableQty,
          minStockLevel: st.minStockLevel,
          warningLevel: st.warningLevel,
          shortageQty: st.shortageQty,
          purchaseDate: b.purchaseDate || st.lastPurchaseDate,
          expiryDate: b.expiryDate,
          daysRemaining: b.daysRemaining,
          purchasePrice: b.purchasePrice ?? st.purchasePrice,
          salePrice: st.salePrice,
          totalStockValue: b.totalStockValue ?? st.totalStockValue,
          supplierId: b.supplierId || st.supplierId,
          supplierName: b.supplierName || st.supplierName,
          supplierInvoiceNo: b.supplierInvoiceNo || '',
          expiryStatus: b.expiryStatus,
          expiryStatusLabel: b.expiryStatusLabel,
          stockStatus: st.stockStatus,
          stockStatusLabel: st.stockStatusLabel,
          hasExpiryAlert: hasExpAlert,
          hasStockAlert,
          hasDualAlert,
          alertBadges: badges,
        });
      }
    } else if (hasStockAlert || st.stockStatus === 'unconfigured' || (prod.stock <= 0 && prod.expiryDate)) {
      // Out of stock product (or no active batch with remainingQty > 0) — check product-level expiryDate too if present
      const prodExp = classifyExpiryStatus(prod.expiryDate, settings, asOfDateIso);
      const hasExpAlert =
        prodExp.status === 'expired' || prodExp.status === 'urgent' || prodExp.status === 'expiring_soon';
      const hasDualAlert = hasExpAlert && hasStockAlert;
      const badges: string[] = [];
      if (hasExpAlert) badges.push(prodExp.label);
      else if (prodExp.status === 'missing') badges.push('Expiry Date Not Entered');
      if (hasStockAlert) badges.push(st.stockStatusLabel);
      else if (st.stockStatus === 'unconfigured') badges.push('Min Stock Not Configured');

      combinedRows.push({
        rowKey: `comb-${prod.id}-prod`,
        productId: prod.id,
        productName: st.productName,
        imageUrl: st.imageUrl,
        barcode: st.barcode,
        sku: st.sku,
        category: st.category,
        unit: st.unit,
        batchNumber: prod.batchNumber || '-',
        currentStock: st.currentStock,
        batchQty: null,
        minStockLevel: st.minStockLevel,
        warningLevel: st.warningLevel,
        shortageQty: st.shortageQty,
        purchaseDate: st.lastPurchaseDate,
        expiryDate: prodExp.normalizedExpiryDate,
        daysRemaining: prodExp.daysRemaining,
        purchasePrice: st.purchasePrice,
        salePrice: st.salePrice,
        totalStockValue: st.totalStockValue,
        supplierId: st.supplierId,
        supplierName: st.supplierName,
        supplierInvoiceNo: prod.primarySupplierInvoiceNo || '',
        expiryStatus: prodExp.status,
        expiryStatusLabel: prodExp.label,
        stockStatus: st.stockStatus,
        stockStatusLabel: st.stockStatusLabel,
        hasExpiryAlert: hasExpAlert,
        hasStockAlert,
        hasDualAlert,
        alertBadges: badges,
      });
    }
  }

  const qLower = String(filters.q || '').trim().toLowerCase();
  const catFilter = String(filters.category || '').trim().toLowerCase();
  const supIdFilter = String(filters.supplierId || '').trim().toLowerCase();
  const supNameFilter = String(filters.supplierName || '').trim().toLowerCase();
  const batchFilter = String(filters.batchNumber || '').trim().toLowerCase();
  const exactExpiryFilter = parseExpiryDateIso(filters.expiryDate);
  const alertType = filters.alertType || 'all_alerts';

  let expiredCount = 0;
  let expiringSoonCount = 0;
  let lowStockCount = 0;
  let outOfStockCount = 0;
  let dualAlertCount = 0;

  const baseFiltered = combinedRows.filter((r) => {
    if (qLower) {
      const hay = `${r.productName} ${r.barcode} ${r.sku} ${r.batchNumber}`.toLowerCase();
      if (!hay.includes(qLower)) return false;
    }
    if (catFilter && catFilter !== 'all' && r.category.toLowerCase() !== catFilter) return false;
    if (supIdFilter && supIdFilter !== 'all' && r.supplierId.toLowerCase() !== supIdFilter && r.supplierName.toLowerCase() !== supIdFilter) return false;
    if (supNameFilter && supNameFilter !== 'all' && !r.supplierName.toLowerCase().includes(supNameFilter)) return false;
    if (batchFilter && !r.batchNumber.toLowerCase().includes(batchFilter)) return false;
    if (exactExpiryFilter && r.expiryDate !== exactExpiryFilter) return false;

    if (r.expiryStatus === 'expired') expiredCount++;
    if (r.expiryStatus === 'urgent' || r.expiryStatus === 'expiring_soon') expiringSoonCount++;
    if (r.stockStatus === 'low_stock' || r.stockStatus === 'running_low') lowStockCount++;
    if (r.stockStatus === 'out_of_stock') outOfStockCount++;
    if (r.hasDualAlert) dualAlertCount++;
    return true;
  });

  const filtered = baseFiltered.filter((r) => {
    switch (alertType) {
      case 'expired':
        return r.expiryStatus === 'expired';
      case 'urgent':
        return r.expiryStatus === 'urgent';
      case 'expiring_soon':
        return r.expiryStatus === 'urgent' || r.expiryStatus === 'expiring_soon';
      case 'low_stock':
        return r.stockStatus === 'low_stock' || r.stockStatus === 'running_low';
      case 'running_low':
        return r.stockStatus === 'running_low';
      case 'out_of_stock':
        return r.stockStatus === 'out_of_stock';
      case 'dual_alert':
        return r.hasDualAlert;
      case 'missing_expiry':
        return r.expiryStatus === 'missing';
      case 'unconfigured_min_stock':
        return r.stockStatus === 'unconfigured';
      case 'all_alerts':
      default:
        return r.hasExpiryAlert || r.hasStockAlert;
    }
  });

  const sortBy = filters.sort || 'nearest_expiry';
  filtered.sort((a, b) => {
    if (sortBy === 'lowest_stock') {
      return a.currentStock - b.currentStock || a.productName.localeCompare(b.productName);
    }
    if (sortBy === 'highest_stock') {
      return b.currentStock - a.currentStock || a.productName.localeCompare(b.productName);
    }
    if (sortBy === 'name_asc') {
      return a.productName.localeCompare(b.productName);
    }
    // nearest_expiry (prioritize urgent/expired, then low stock)
    const da = a.daysRemaining === null ? Number.MAX_SAFE_INTEGER : a.daysRemaining;
    const db = b.daysRemaining === null ? Number.MAX_SAFE_INTEGER : b.daysRemaining;
    if (da !== db) return da - db;
    return a.currentStock - b.currentStock || a.productName.localeCompare(b.productName);
  });

  let totalAffectedStockValue = 0;
  for (const r of filtered) {
    if (canViewCost && r.totalStockValue !== null) {
      totalAffectedStockValue = roundMoney(totalAffectedStockValue + r.totalStockValue);
    }
  }

  const page = filters.page && filters.page > 0 ? Math.floor(filters.page) : 1;
  const pageSize = filters.pageSize && filters.pageSize > 0 ? Math.floor(filters.pageSize) : filtered.length || 50;
  const paged = filters.pageSize ? filtered.slice((page - 1) * pageSize, page * pageSize) : filtered;

  return {
    rows: paged,
    totalCount: filtered.length,
    expiredCount,
    expiringSoonCount,
    lowStockCount,
    outOfStockCount,
    dualAlertCount,
    totalAffectedStockValue: canViewCost ? totalAffectedStockValue : null,
    categories: Array.from(catSet).sort(),
    suppliers: Array.from(supMap.entries()).map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
  };
}

export function computeInventoryAlertSummary(params: {
  products: Product[];
  productBatches?: ProductBatch[];
  purchases?: PurchaseTransaction[];
  settings?: Partial<InventoryAlertSettings> | null;
  asOfDateIso?: string;
  canViewCostAndProfit?: boolean;
}): InventoryAlertSummaryTotals {
  const { products, productBatches, purchases, settings: settingsIn, asOfDateIso = getLocalTodayIsoDate(), canViewCostAndProfit = true } = params;
  const settings = normalizeInventoryAlertSettings(settingsIn);

  const exp = queryExpiryAlerts({
    products,
    productBatches,
    purchases,
    settings,
    filters: { statusFilter: 'all', asOfDateIso, canViewCostAndProfit },
  });
  const low = queryLowStockAlerts({
    products,
    purchases,
    settings,
    filters: { statusFilter: 'all', canViewCostAndProfit },
  });

  let expiredUnitsTotal = 0;
  let expiringSoonUnitsTotal = 0;
  let expiredStockValue = 0;
  let expiringSoonStockValue = 0;
  const prodHasExpiryAlert = new Set<string>();

  for (const r of exp.rows) {
    if (r.expiryStatus === 'expired') {
      expiredUnitsTotal = roundStockQty(expiredUnitsTotal + r.availableQty);
      if (canViewCostAndProfit && r.totalStockValue !== null) {
        expiredStockValue = roundMoney(expiredStockValue + r.totalStockValue);
      }
      prodHasExpiryAlert.add(r.productId);
    } else if (r.expiryStatus === 'urgent' || r.expiryStatus === 'expiring_soon') {
      expiringSoonUnitsTotal = roundStockQty(expiringSoonUnitsTotal + r.availableQty);
      if (canViewCostAndProfit && r.totalStockValue !== null) {
        expiringSoonStockValue = roundMoney(expiringSoonStockValue + r.totalStockValue);
      }
      prodHasExpiryAlert.add(r.productId);
    }
  }

  let dualAlertProductsCount = 0;
  for (const r of low.rows) {
    const hasStockAlert =
      r.stockStatus === 'out_of_stock' || r.stockStatus === 'low_stock' || r.stockStatus === 'running_low';
    if (hasStockAlert && prodHasExpiryAlert.has(r.productId)) {
      dualAlertProductsCount++;
    }
  }

  const totalExpiringSoonWithUrgentCount = exp.urgentCount + exp.expiringSoonCount;
  const totalLowAndRunningLowCount = low.lowStockCount + low.runningLowCount;
  const totalInventoryAlerts =
    exp.expiredCount +
    totalExpiringSoonWithUrgentCount +
    totalLowAndRunningLowCount +
    low.outOfStockCount;

  return {
    asOfDate: asOfDateIso,
    settings,
    expiredBatchesCount: exp.expiredCount,
    urgentBatchesCount: exp.urgentCount,
    expiringSoonBatchesCount: exp.expiringSoonCount,
    totalExpiringSoonWithUrgentCount,
    missingExpiryBatchesCount: exp.missingCount,
    outOfStockCount: low.outOfStockCount,
    lowStockOnlyCount: low.lowStockCount,
    runningLowCount: low.runningLowCount,
    totalLowAndRunningLowCount,
    unconfiguredMinStockCount: low.unconfiguredCount,
    dualAlertProductsCount,
    totalInventoryAlerts,
    expiredUnitsTotal,
    expiringSoonUnitsTotal,
    expiredStockValue: canViewCostAndProfit ? expiredStockValue : null,
    expiringSoonStockValue: canViewCostAndProfit ? expiringSoonStockValue : null,
    lowStockShortageUnitsTotal: low.totalShortageQty,
  };
}
