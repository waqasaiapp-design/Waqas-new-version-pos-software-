import {
  CombinedInventoryAlertRow,
  Customer,
  CustomerLedgerEntry,
  ExpenseEntry,
  ExpiryAlertRow,
  InventoryAlertSettings,
  InventoryAlertSummaryTotals,
  LowStockAlertRow,
  Product,
  PurchaseTransaction,
  SaleTransaction,
  StockTransaction,
  Supplier,
} from '../types/pos';
import { getApiBaseUrl, safeFetchJson } from './apiClient';
import { syncService } from './syncService';

export interface ScaleEngineCapabilities {
  sqliteAvailable: boolean;
  engineName: string;
  nodeVersion: string;
  systemTotalRamMb: number;
  systemFreeRamMb: number;
  singleNodeRecommendedMaxRows: string;
  multiTenantCloudUpgradeNote: string;
}

export interface StoreScaleMeta {
  sqliteActive: boolean;
  engineName: string;
  isWindowed?: boolean;
  totalProducts: number;
  totalSales: number;
  totalPurchases: number;
  totalCustomers: number;
  totalStockMovements: number;
  totalExpenses: number;
  totalRecords: number;
  dbSizeBytes: number;
}

export interface ScaleMetricsResponse {
  success: boolean;
  shopId: string;
  meta: StoreScaleMeta;
  capabilities: ScaleEngineCapabilities;
  processMemoryMb: {
    rss: number;
    heapUsed: number;
    heapTotal: number;
  };
}

export interface PaginatedScaleResult<T> {
  items: T[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  queryTimeMs: number;
  exactBarcodeMatch?: Product | null;
}

export interface ShopDashboardSummary {
  shopId: string;
  generatedAt: string;
  queryTimeMs: number;
  fromCache: boolean;
  inventory: {
    totalProducts: number;
    lowStockCount: number;
    outOfStockCount: number;
    totalUnitsInStock: number;
    totalCostValue: number | null;
    totalRetailValue: number;
  };
  sales: {
    totalInvoices: number;
    grossSalesRevenue: number;
    totalProfit: number | null;
    cashSalesTotal: number;
    creditSalesTotal: number;
    cardSalesTotal: number;
    returnsCount: number;
    returnsTotal: number;
  };
  purchases: {
    totalInvoices: number;
    totalAmount: number;
    paidAmount: number;
    payableBalance: number;
  };
  accounts: {
    totalCustomers: number;
    totalCustomerUdhaar: number;
    totalSuppliers: number;
    totalSupplierPayable: number;
    totalExpenses: number;
    expensesCount: number;
  };
  dailyBreakdown: Array<{
    day: string;
    salesCount: number;
    revenue: number;
    profit: number | null;
  }>;
}

export interface BackgroundJobRecord {
  id: string;
  shopId: string;
  jobType:
    | 'import_products'
    | 'export_products'
    | 'export_sales'
    | 'export_purchases'
    | 'export_customers'
    | 'export_expenses';
  status: 'queued' | 'running' | 'completed' | 'failed';
  totalRows: number;
  processedRows: number;
  insertedRows: number;
  updatedRows: number;
  skippedDuplicates: number;
  errorCount: number;
  errors: Array<{ row: number; reason: string; identifier?: string }>;
  fileName?: string;
  downloadReady: boolean;
  message: string;
  createdAt: string;
  updatedAt: string;
  finishedAt?: string;
}

function toQueryString(params: Record<string, string | number | boolean | undefined | null>): string {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && String(v).length > 0) {
      sp.set(k, String(v));
    }
  }
  const s = sp.toString();
  return s ? `?${s}` : '';
}

export async function fetchScaleMetrics(): Promise<ScaleMetricsResponse | null> {
  const res = await safeFetchJson<ScaleMetricsResponse>('/api/scale/metrics');
  if (res.ok && res.data?.success) {
    return res.data;
  }
  return null;
}

export async function lookupProductByBarcodeRemote(
  code: string,
  signal?: AbortSignal
): Promise<{ found: boolean; product: Product | null; queryTimeMs: number } | null> {
  if (!syncService.getOnlineStatus()) return null;
  const clean = String(code || '').trim();
  if (!clean) return null;
  const res = await safeFetchJson<{
    success: boolean;
    found: boolean;
    product: Product | null;
    queryTimeMs: number;
  }>(`/api/scale/products/barcode/${encodeURIComponent(clean)}`, { signal });
  if (res.ok && res.data?.success) {
    return {
      found: Boolean(res.data.found),
      product: res.data.product || null,
      queryTimeMs: Number(res.data.queryTimeMs || 0),
    };
  }
  return null;
}

export async function searchProductsRemote(
  params: {
    q?: string;
    barcode?: string;
    sku?: string;
    category?: string;
    supplierId?: string;
    stockFilter?: 'all' | 'low' | 'out' | 'in_stock' | 'negative';
    sort?: 'relevance' | 'name_asc' | 'stock_asc' | 'stock_desc' | 'price_asc' | 'price_desc';
    page?: number;
    pageSize?: number;
  },
  signal?: AbortSignal
): Promise<PaginatedScaleResult<Product> | null> {
  if (!syncService.getOnlineStatus()) return null;
  const qs = toQueryString(params);
  const res = await safeFetchJson<PaginatedScaleResult<Product> & { success: boolean }>(
    `/api/scale/products/search${qs}`,
    { signal }
  );
  if (res.ok && res.data?.success) {
    return res.data;
  }
  return null;
}

export async function listSalesRemote(
  params: {
    q?: string;
    mode?: string;
    paymentMethod?: string;
    customerId?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    pageSize?: number;
  },
  signal?: AbortSignal
): Promise<PaginatedScaleResult<SaleTransaction> | null> {
  const qs = toQueryString(params);
  const res = await safeFetchJson<PaginatedScaleResult<SaleTransaction> & { success: boolean }>(
    `/api/scale/sales${qs}`,
    { signal }
  );
  if (res.ok && res.data?.success) {
    return res.data;
  }
  return null;
}

export async function listPurchasesRemote(
  params: {
    q?: string;
    supplierId?: string;
    dateFrom?: string;
    dateTo?: string;
    page?: number;
    pageSize?: number;
  },
  signal?: AbortSignal
): Promise<PaginatedScaleResult<PurchaseTransaction> | null> {
  const qs = toQueryString(params);
  const res = await safeFetchJson<PaginatedScaleResult<PurchaseTransaction> & { success: boolean }>(
    `/api/scale/purchases${qs}`,
    { signal }
  );
  if (res.ok && res.data?.success) {
    return res.data;
  }
  return null;
}

export async function listCustomersRemote(
  params: {
    q?: string;
    udhaarOnly?: boolean;
    page?: number;
    pageSize?: number;
  },
  signal?: AbortSignal
): Promise<PaginatedScaleResult<Customer> | null> {
  const qs = toQueryString(params);
  const res = await safeFetchJson<PaginatedScaleResult<Customer> & { success: boolean }>(
    `/api/scale/customers${qs}`,
    { signal }
  );
  if (res.ok && res.data?.success) {
    return res.data;
  }
  return null;
}

export async function listCustomerLedgerRemote(
  customerId: string,
  params: { page?: number; pageSize?: number },
  signal?: AbortSignal
): Promise<PaginatedScaleResult<CustomerLedgerEntry> | null> {
  const qs = toQueryString(params);
  const res = await safeFetchJson<PaginatedScaleResult<CustomerLedgerEntry> & { success: boolean }>(
    `/api/scale/customers/${encodeURIComponent(customerId)}/ledger${qs}`,
    { signal }
  );
  if (res.ok && res.data?.success) {
    return res.data;
  }
  return null;
}

export async function listSuppliersRemote(
  params: { q?: string; page?: number; pageSize?: number },
  signal?: AbortSignal
): Promise<PaginatedScaleResult<Supplier> | null> {
  const qs = toQueryString(params);
  const res = await safeFetchJson<PaginatedScaleResult<Supplier> & { success: boolean }>(
    `/api/scale/suppliers${qs}`,
    { signal }
  );
  if (res.ok && res.data?.success) {
    return res.data;
  }
  return null;
}

export async function listStockMovementsRemote(
  params: { productId?: string; type?: string; q?: string; page?: number; pageSize?: number },
  signal?: AbortSignal
): Promise<PaginatedScaleResult<StockTransaction> | null> {
  const qs = toQueryString(params);
  const res = await safeFetchJson<PaginatedScaleResult<StockTransaction> & { success: boolean }>(
    `/api/scale/stock-movements${qs}`,
    { signal }
  );
  if (res.ok && res.data?.success) {
    return res.data;
  }
  return null;
}

export async function listExpensesRemote(
  params: { q?: string; category?: string; dateFrom?: string; dateTo?: string; page?: number; pageSize?: number },
  signal?: AbortSignal
): Promise<PaginatedScaleResult<ExpenseEntry> | null> {
  const qs = toQueryString(params);
  const res = await safeFetchJson<PaginatedScaleResult<ExpenseEntry> & { success: boolean }>(
    `/api/scale/expenses${qs}`,
    { signal }
  );
  if (res.ok && res.data?.success) {
    return res.data;
  }
  return null;
}

export async function fetchDashboardSummaryRemote(
  params?: { dateFrom?: string; dateTo?: string; refresh?: boolean },
  signal?: AbortSignal
): Promise<ShopDashboardSummary | null> {
  if (!syncService.getOnlineStatus()) return null;
  const qs = toQueryString({
    dateFrom: params?.dateFrom,
    dateTo: params?.dateTo,
    refresh: params?.refresh ? '1' : undefined,
  });
  const res = await safeFetchJson<{ success: boolean; summary: ShopDashboardSummary }>(
    `/api/scale/dashboard-summary${qs}`,
    { signal }
  );
  if (res.ok && res.data?.success && res.data.summary) {
    return res.data.summary;
  }
  return null;
}

export async function startBulkProductImportJob(input: {
  rows?: Array<Partial<Product>>;
  csvText?: string;
}): Promise<{ ok: boolean; job?: BackgroundJobRecord; message?: string }> {
  const res = await safeFetchJson<{ success: boolean; job?: BackgroundJobRecord; message?: string }>(
    '/api/scale/jobs/import-products',
    {
      method: 'POST',
      body: JSON.stringify(input),
    }
  );
  return {
    ok: Boolean(res.ok && res.data?.success),
    job: res.data?.job,
    message: res.data?.message || res.errorMessage,
  };
}

export async function startChunkedExportJob(
  entity: 'products' | 'sales' | 'purchases' | 'customers' | 'expenses'
): Promise<{ ok: boolean; job?: BackgroundJobRecord; message?: string }> {
  const res = await safeFetchJson<{ success: boolean; job?: BackgroundJobRecord; message?: string }>(
    '/api/scale/jobs/export',
    {
      method: 'POST',
      body: JSON.stringify({ entity }),
    }
  );
  return {
    ok: Boolean(res.ok && res.data?.success),
    job: res.data?.job,
    message: res.data?.message || res.errorMessage,
  };
}

export async function fetchBackgroundJobs(): Promise<BackgroundJobRecord[]> {
  const res = await safeFetchJson<{ success: boolean; jobs: BackgroundJobRecord[] }>('/api/scale/jobs');
  if (res.ok && res.data?.success && Array.isArray(res.data.jobs)) {
    return res.data.jobs;
  }
  return [];
}

export async function fetchBackgroundJobStatus(jobId: string): Promise<BackgroundJobRecord | null> {
  const res = await safeFetchJson<{ success: boolean; job: BackgroundJobRecord }>(
    `/api/scale/jobs/${encodeURIComponent(jobId)}`
  );
  if (res.ok && res.data?.success && res.data.job) {
    return res.data.job;
  }
  return null;
}

export async function downloadExportJobFile(jobId: string, fallbackName = 'export.csv'): Promise<boolean> {
  try {
    const base = getApiBaseUrl();
    const dev = syncService.getDevice();
    let authToken: string | null = null;
    try {
      const saved = localStorage.getItem('waqas_pos_session_v1');
      if (saved) authToken = JSON.parse(saved)?.token || null;
    } catch {}

    const headers: Record<string, string> = {
      'x-device-id': dev.deviceId,
    };
    if (authToken) {
      headers['Authorization'] = `Bearer ${authToken}`;
      headers['x-session-token'] = authToken;
    }
    if (dev.sessionToken) {
      headers['x-device-token'] = dev.sessionToken;
    }

    const res = await fetch(`${base}/api/scale/jobs/${encodeURIComponent(jobId)}/download`, {
      method: 'GET',
      headers,
    });
    if (!res.ok) return false;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fallbackName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return true;
  } catch {
    return false;
  }
}

export interface ExpiryReportRemoteResponse extends PaginatedScaleResult<ExpiryAlertRow> {
  expiredCount: number;
  urgentCount: number;
  expiringSoonCount: number;
  safeCount: number;
  missingCount: number;
  totalUnits: number;
  totalStockValue: number | null;
  categories: string[];
  suppliers: Array<{ id: string; name: string }>;
}

export interface LowStockReportRemoteResponse extends PaginatedScaleResult<LowStockAlertRow> {
  outOfStockCount: number;
  lowStockCount: number;
  runningLowCount: number;
  unconfiguredCount: number;
  totalCurrentStock: number;
  totalShortageQty: number;
  totalStockValue: number | null;
  categories: string[];
  suppliers: Array<{ id: string; name: string }>;
}

export interface CombinedAlertReportRemoteResponse extends PaginatedScaleResult<CombinedInventoryAlertRow> {
  expiredCount: number;
  expiringSoonCount: number;
  lowStockCount: number;
  outOfStockCount: number;
  dualAlertCount: number;
  totalAffectedStockValue: number | null;
  categories: string[];
  suppliers: Array<{ id: string; name: string }>;
}

export async function fetchInventoryAlertSummaryRemote(
  asOfDate?: string,
  signal?: AbortSignal
): Promise<InventoryAlertSummaryTotals | null> {
  if (!syncService.getOnlineStatus()) return null;
  const qs = toQueryString({ asOfDate });
  const res = await safeFetchJson<{ success: boolean; summary: InventoryAlertSummaryTotals }>(
    `/api/scale/inventory-alerts/summary${qs}`,
    { signal }
  );
  if (res.ok && res.data?.success && res.data.summary) {
    return res.data.summary;
  }
  return null;
}

export async function queryExpiryAlertsRemote(
  params: {
    q?: string;
    category?: string;
    supplierId?: string;
    supplierName?: string;
    batchNumber?: string;
    expiryDate?: string;
    status?: string;
    sort?: string;
    page?: number;
    pageSize?: number;
    all?: boolean;
    asOfDate?: string;
  },
  signal?: AbortSignal
): Promise<ExpiryReportRemoteResponse | null> {
  if (!syncService.getOnlineStatus()) return null;
  const qs = toQueryString({ ...params, all: params.all ? '1' : undefined });
  const res = await safeFetchJson<ExpiryReportRemoteResponse & { success: boolean }>(
    `/api/scale/inventory-alerts/expiry${qs}`,
    { signal }
  );
  if (res.ok && res.data?.success) {
    return res.data;
  }
  return null;
}

export async function queryLowStockAlertsRemote(
  params: {
    q?: string;
    category?: string;
    supplierId?: string;
    supplierName?: string;
    batchNumber?: string;
    expiryDate?: string;
    status?: string;
    sort?: string;
    page?: number;
    pageSize?: number;
    all?: boolean;
  },
  signal?: AbortSignal
): Promise<LowStockReportRemoteResponse | null> {
  if (!syncService.getOnlineStatus()) return null;
  const qs = toQueryString({ ...params, all: params.all ? '1' : undefined });
  const res = await safeFetchJson<LowStockReportRemoteResponse & { success: boolean }>(
    `/api/scale/inventory-alerts/low-stock${qs}`,
    { signal }
  );
  if (res.ok && res.data?.success) {
    return res.data;
  }
  return null;
}

export async function queryCombinedAlertsRemote(
  params: {
    q?: string;
    category?: string;
    supplierId?: string;
    supplierName?: string;
    batchNumber?: string;
    expiryDate?: string;
    alertType?: string;
    sort?: string;
    page?: number;
    pageSize?: number;
    all?: boolean;
    asOfDate?: string;
  },
  signal?: AbortSignal
): Promise<CombinedAlertReportRemoteResponse | null> {
  if (!syncService.getOnlineStatus()) return null;
  const qs = toQueryString({ ...params, all: params.all ? '1' : undefined });
  const res = await safeFetchJson<CombinedAlertReportRemoteResponse & { success: boolean }>(
    `/api/scale/inventory-alerts/combined${qs}`,
    { signal }
  );
  if (res.ok && res.data?.success) {
    return res.data;
  }
  return null;
}

export async function saveInventoryAlertSettingsRemote(
  settings: InventoryAlertSettings
): Promise<{ ok: boolean; settings?: InventoryAlertSettings; message?: string }> {
  const res = await safeFetchJson<{ success: boolean; settings?: InventoryAlertSettings; message?: string }>(
    '/api/scale/inventory-alerts/settings',
    {
      method: 'PUT',
      body: JSON.stringify(settings),
    }
  );
  return {
    ok: Boolean(res.ok && res.data?.success),
    settings: res.data?.settings,
    message: res.data?.message || res.errorMessage,
  };
}

export async function updateProductMinStockRemote(
  productId: string,
  lowStockAlert: number | null | undefined
): Promise<{ ok: boolean; product?: Product; message?: string }> {
  const res = await safeFetchJson<{ success: boolean; product?: Product; message?: string }>(
    `/api/scale/products/${encodeURIComponent(productId)}/min-stock`,
    {
      method: 'PATCH',
      body: JSON.stringify({ lowStockAlert: lowStockAlert ?? null }),
    }
  );
  return {
    ok: Boolean(res.ok && res.data?.success),
    product: res.data?.product,
    message: res.data?.message || res.errorMessage,
  };
}

export async function downloadInventoryAlertExportRemote(params: {
  reportType: 'expiry' | 'low_stock' | 'combined';
  format: 'xls' | 'csv';
  q?: string;
  category?: string;
  supplierId?: string;
  supplierName?: string;
  batchNumber?: string;
  expiryDate?: string;
  status?: string;
  alertType?: string;
  sort?: string;
  asOfDate?: string;
}): Promise<boolean> {
  try {
    const base = getApiBaseUrl();
    const dev = syncService.getDevice();
    let authToken: string | null = null;
    try {
      const saved = localStorage.getItem('waqas_pos_session_v1');
      if (saved) authToken = JSON.parse(saved)?.token || null;
    } catch {}
    const headers: Record<string, string> = {
      'x-device-id': dev.deviceId,
    };
    if (authToken) {
      headers['Authorization'] = `Bearer ${authToken}`;
      headers['x-session-token'] = authToken;
    }
    if (dev.sessionToken) {
      headers['x-device-token'] = dev.sessionToken;
    }
    const qs = toQueryString(params);
    const res = await fetch(`${base}/api/scale/inventory-alerts/export${qs}`, {
      method: 'GET',
      headers,
    });
    if (!res.ok) return false;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const filePrefix =
      params.reportType === 'expiry'
        ? 'item-expiry-report'
        : params.reportType === 'low_stock'
        ? 'low-stock-report'
        : 'complete-inventory-alert-report';
    a.download = `${filePrefix}-${new Date().toISOString().slice(0, 10)}.${params.format}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    return true;
  } catch {
    return false;
  }
}
