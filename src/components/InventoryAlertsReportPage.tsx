import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  Filter,
  Home,
  Layers,
  Package,
  PackageX,
  Printer,
  RefreshCw,
  Search,
  Settings,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  CombinedInventoryAlertRow,
  ExpiryAlertRow,
  InventoryAlertSettings,
  InventoryAlertSummaryTotals,
  LowStockAlertRow,
  Product,
  ProductBatch,
  PurchaseTransaction,
  StoreBranding,
  Supplier,
} from '../types/pos';
import { formatRs } from '../data/defaultProducts';
import { AppDatePicker } from './AppDatePicker';
import {
  computeInventoryAlertSummary,
  getLocalTodayIsoDate,
  normalizeInventoryAlertSettings,
  queryCombinedAlerts,
  queryExpiryAlerts,
  queryLowStockAlerts,
} from '../utils/inventoryAlerts';
import {
  fetchInventoryAlertSummaryRemote,
  queryCombinedAlertsRemote,
  queryExpiryAlertsRemote,
  queryLowStockAlertsRemote,
  StoreScaleMeta,
} from '../utils/scaleClient';
import {
  printCompleteInventoryAlertReport,
  printItemExpiryReport,
  printLowStockReport,
} from '../utils/printerService';
import { exportInventoryAlertDataset } from '../utils/inventoryAlertExport';

export type InventoryAlertTab = 'expiry' | 'low_stock' | 'combined';

export interface InventoryAlertsReportPageProps {
  initialTab?: InventoryAlertTab;
  initialStatusFilter?: string;
  products: Product[];
  productBatches: ProductBatch[];
  purchases: PurchaseTransaction[];
  suppliers: Supplier[];
  alertSettings: InventoryAlertSettings;
  asOfDayIso?: string;
  branding: StoreBranding;
  canViewCostAndProfit: boolean;
  canConfigureMinStock: boolean;
  canManageSettings: boolean;
  scaleMeta?: StoreScaleMeta | null;
  onUpdateProductMinStock: (
    productId: string,
    minStock: number | undefined
  ) => Promise<boolean> | boolean;
  onOpenAlertSettings?: () => void;
  onBack: () => void;
  onBackToHome: () => void;
  onShowToast?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

function getStatusBadgeClasses(status: string): string {
  switch (status) {
    case 'expired':
    case 'out_of_stock':
      return 'bg-red-50 text-red-700 border-red-200';
    case 'urgent':
    case 'low_stock':
      return 'bg-orange-50 text-orange-700 border-orange-200';
    case 'expiring_soon':
    case 'running_low':
      return 'bg-amber-50 text-amber-800 border-amber-200';
    case 'safe':
    case 'adequate':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    default:
      return 'bg-slate-100 text-slate-600 border-slate-200';
  }
}

const ProductThumb: React.FC<{ imageUrl?: string; productName: string }> = ({
  imageUrl,
  productName,
}) => {
  const [broken, setBroken] = useState(false);
  if (!imageUrl || broken) {
    return (
      <div className="w-10 h-10 rounded-lg bg-slate-100 border border-slate-200 flex items-center justify-center shrink-0 text-slate-400">
        <Package className="w-5 h-5" />
      </div>
    );
  }
  return (
    <img
      src={imageUrl}
      alt={productName}
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
      className="w-10 h-10 rounded-lg object-cover border border-slate-200 bg-white shrink-0"
    />
  );
};

export const InventoryAlertsReportPage: React.FC<InventoryAlertsReportPageProps> = ({
  initialTab = 'expiry',
  initialStatusFilter,
  products,
  productBatches,
  purchases,
  suppliers,
  alertSettings,
  asOfDayIso,
  branding,
  canViewCostAndProfit,
  canConfigureMinStock,
  canManageSettings,
  scaleMeta,
  onUpdateProductMinStock,
  onOpenAlertSettings,
  onBack,
  onBackToHome,
  onShowToast,
}) => {
  const normalizedSettings = useMemo(
    () => normalizeInventoryAlertSettings(alertSettings),
    [alertSettings]
  );
  const effectiveAsOfIso = asOfDayIso || getLocalTodayIsoDate();
  const isRemote = Boolean(scaleMeta?.sqliteActive || scaleMeta?.isWindowed);

  const [activeTab, setActiveTab] = useState<InventoryAlertTab>(initialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [supplierFilter, setSupplierFilter] = useState('all');
  const [batchFilter, setBatchFilter] = useState('');
  const [expiryDateFilter, setExpiryDateFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>(initialStatusFilter || 'all_alerts');
  const [sortBy, setSortBy] = useState<string>(
    initialTab === 'low_stock' ? 'lowest_stock' : 'nearest_expiry'
  );
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(50);
  const [showAllRows, setShowAllRows] = useState(false);

  // Sync external initialTab / initialStatusFilter changes when navigated from dashboard cards
  useEffect(() => {
    setActiveTab(initialTab);
    setStatusFilter(initialStatusFilter || 'all_alerts');
    setSortBy(initialTab === 'low_stock' ? 'lowest_stock' : 'nearest_expiry');
    setPage(1);
  }, [initialTab, initialStatusFilter]);

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedQuery(searchQuery);
      setPage(1);
    }, 180);
    return () => window.clearTimeout(t);
  }, [searchQuery]);

  // Remote query state
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [remoteSummary, setRemoteSummary] = useState<InventoryAlertSummaryTotals | null>(null);
  const [remoteExpiryData, setRemoteExpiryData] = useState<{
    rows: ExpiryAlertRow[];
    totalCount: number;
    totalUnits: number;
    totalStockValue: number | null;
    expiredCount: number;
    urgentCount: number;
    expiringSoonCount: number;
    missingCount: number;
    categories: string[];
    suppliers: Array<{ id: string; name: string }>;
  } | null>(null);
  const [remoteLowStockData, setRemoteLowStockData] = useState<{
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
  } | null>(null);
  const [remoteCombinedData, setRemoteCombinedData] = useState<{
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
  } | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);
  const [exportBusy, setExportBusy] = useState(false);

  // Inline Set Min Stock Modal State
  const [minStockModalProduct, setMinStockModalProduct] = useState<{
    productId: string;
    productName: string;
    currentStock: number;
    unit: string;
    currentMin: number | null;
  } | null>(null);
  const [minStockInput, setMinStockInput] = useState<string>('');
  const [minStockSaving, setMinStockSaving] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  const loadRemoteData = useCallback(async () => {
    if (!isRemote) return;
    if (abortRef.current) {
      abortRef.current.abort();
    }
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setRemoteLoading(true);
    try {
      const effectivePageSize = showAllRows ? 50000 : pageSize;
      const summaryPromise = fetchInventoryAlertSummaryRemote(effectiveAsOfIso, ctrl.signal);

      if (activeTab === 'expiry') {
        const res = await queryExpiryAlertsRemote(
          {
            q: debouncedQuery || undefined,
            category: categoryFilter !== 'all' ? categoryFilter : undefined,
            supplierId: supplierFilter !== 'all' ? supplierFilter : undefined,
            batchNumber: batchFilter || undefined,
            expiryDate: expiryDateFilter || undefined,
            status: statusFilter,
            sort: sortBy,
            page: showAllRows ? 1 : page,
            pageSize: effectivePageSize,
            all: showAllRows,
            asOfDate: effectiveAsOfIso,
          },
          ctrl.signal
        );
        const sum = await summaryPromise;
        if (!ctrl.signal.aborted) {
          if (sum) setRemoteSummary(sum);
          if (res) {
            setRemoteExpiryData({
              rows: res.items,
              totalCount: res.totalCount,
              totalUnits: res.totalUnits,
              totalStockValue: res.totalStockValue,
              expiredCount: res.expiredCount,
              urgentCount: res.urgentCount,
              expiringSoonCount: res.expiringSoonCount,
              missingCount: res.missingCount,
              categories: res.categories || [],
              suppliers: res.suppliers || [],
            });
          } else {
            setRemoteExpiryData(null);
          }
        }
      } else if (activeTab === 'low_stock') {
        const res = await queryLowStockAlertsRemote(
          {
            q: debouncedQuery || undefined,
            category: categoryFilter !== 'all' ? categoryFilter : undefined,
            supplierId: supplierFilter !== 'all' ? supplierFilter : undefined,
            status: statusFilter,
            sort: sortBy,
            page: showAllRows ? 1 : page,
            pageSize: effectivePageSize,
            all: showAllRows,
          },
          ctrl.signal
        );
        const sum = await summaryPromise;
        if (!ctrl.signal.aborted) {
          if (sum) setRemoteSummary(sum);
          if (res) {
            setRemoteLowStockData({
              rows: res.items,
              totalCount: res.totalCount,
              totalCurrentStock: res.totalCurrentStock,
              totalShortageQty: res.totalShortageQty,
              totalStockValue: res.totalStockValue,
              outOfStockCount: res.outOfStockCount,
              lowStockCount: res.lowStockCount,
              runningLowCount: res.runningLowCount,
              unconfiguredCount: res.unconfiguredCount,
              categories: res.categories || [],
              suppliers: res.suppliers || [],
            });
          } else {
            setRemoteLowStockData(null);
          }
        }
      } else {
        const res = await queryCombinedAlertsRemote(
          {
            q: debouncedQuery || undefined,
            category: categoryFilter !== 'all' ? categoryFilter : undefined,
            supplierId: supplierFilter !== 'all' ? supplierFilter : undefined,
            batchNumber: batchFilter || undefined,
            expiryDate: expiryDateFilter || undefined,
            alertType: statusFilter,
            sort: sortBy,
            page: showAllRows ? 1 : page,
            pageSize: effectivePageSize,
            all: showAllRows,
            asOfDate: effectiveAsOfIso,
          },
          ctrl.signal
        );
        const sum = await summaryPromise;
        if (!ctrl.signal.aborted) {
          if (sum) setRemoteSummary(sum);
          if (res) {
            setRemoteCombinedData({
              rows: res.items,
              totalCount: res.totalCount,
              expiredCount: res.expiredCount,
              expiringSoonCount: res.expiringSoonCount,
              lowStockCount: res.lowStockCount,
              outOfStockCount: res.outOfStockCount,
              dualAlertCount: res.dualAlertCount,
              totalAffectedStockValue: res.totalAffectedStockValue,
              categories: res.categories || [],
              suppliers: res.suppliers || [],
            });
          } else {
            setRemoteCombinedData(null);
          }
        }
      }
    } finally {
      if (!ctrl.signal.aborted) {
        setRemoteLoading(false);
      }
    }
  }, [
    isRemote,
    activeTab,
    debouncedQuery,
    categoryFilter,
    supplierFilter,
    batchFilter,
    expiryDateFilter,
    statusFilter,
    sortBy,
    page,
    pageSize,
    showAllRows,
    effectiveAsOfIso,
    refreshTick,
  ]);

  useEffect(() => {
    void loadRemoteData();
  }, [loadRemoteData]);

  // Local client calculations (used cleanly offline or when remote isn't active)
  const localSummary = useMemo(
    () =>
      computeInventoryAlertSummary({
        products,
        productBatches,
        purchases,
        settings: normalizedSettings,
        asOfDateIso: effectiveAsOfIso,
        canViewCostAndProfit,
      }),
    [products, productBatches, purchases, normalizedSettings, effectiveAsOfIso, canViewCostAndProfit]
  );

  const summary = isRemote && remoteSummary ? remoteSummary : localSummary;

  const localExpiry = useMemo(() => {
    if (activeTab !== 'expiry') return null;
    return queryExpiryAlerts({
      products,
      productBatches,
      purchases,
      settings: normalizedSettings,
      filters: {
        q: debouncedQuery,
        category: categoryFilter,
        supplierId: supplierFilter,
        batchNumber: batchFilter,
        expiryDate: expiryDateFilter,
        statusFilter: statusFilter as any,
        sort: sortBy as any,
        asOfDateIso: effectiveAsOfIso,
        canViewCostAndProfit,
        page: showAllRows ? 1 : page,
        pageSize: showAllRows ? undefined : pageSize,
      },
    });
  }, [
    activeTab,
    products,
    productBatches,
    purchases,
    normalizedSettings,
    debouncedQuery,
    categoryFilter,
    supplierFilter,
    batchFilter,
    expiryDateFilter,
    statusFilter,
    sortBy,
    effectiveAsOfIso,
    canViewCostAndProfit,
    page,
    pageSize,
    showAllRows,
  ]);

  const localLowStock = useMemo(() => {
    if (activeTab !== 'low_stock') return null;
    return queryLowStockAlerts({
      products,
      purchases,
      settings: normalizedSettings,
      filters: {
        q: debouncedQuery,
        category: categoryFilter,
        supplierId: supplierFilter,
        statusFilter: statusFilter as any,
        sort: sortBy as any,
        canViewCostAndProfit,
        page: showAllRows ? 1 : page,
        pageSize: showAllRows ? undefined : pageSize,
      },
    });
  }, [
    activeTab,
    products,
    purchases,
    normalizedSettings,
    debouncedQuery,
    categoryFilter,
    supplierFilter,
    statusFilter,
    sortBy,
    canViewCostAndProfit,
    page,
    pageSize,
    showAllRows,
  ]);

  const localCombined = useMemo(() => {
    if (activeTab !== 'combined') return null;
    return queryCombinedAlerts({
      products,
      productBatches,
      purchases,
      settings: normalizedSettings,
      filters: {
        q: debouncedQuery,
        category: categoryFilter,
        supplierId: supplierFilter,
        batchNumber: batchFilter,
        expiryDate: expiryDateFilter,
        alertType: statusFilter as any,
        sort: sortBy as any,
        asOfDateIso: effectiveAsOfIso,
        canViewCostAndProfit,
        page: showAllRows ? 1 : page,
        pageSize: showAllRows ? undefined : pageSize,
      },
    });
  }, [
    activeTab,
    products,
    productBatches,
    purchases,
    normalizedSettings,
    debouncedQuery,
    categoryFilter,
    supplierFilter,
    batchFilter,
    expiryDateFilter,
    statusFilter,
    sortBy,
    effectiveAsOfIso,
    canViewCostAndProfit,
    page,
    pageSize,
    showAllRows,
  ]);

  const activeExpiry = isRemote && remoteExpiryData ? {
    rows: remoteExpiryData.rows,
    totalCount: remoteExpiryData.totalCount,
    totalAffectedQty: remoteExpiryData.totalUnits,
    totalAffectedPurchaseValue: remoteExpiryData.totalStockValue,
    expiredCount: remoteExpiryData.expiredCount,
    urgentCount: remoteExpiryData.urgentCount,
    expiringSoonCount: remoteExpiryData.expiringSoonCount,
    missingCount: remoteExpiryData.missingCount,
    categories: remoteExpiryData.categories,
    suppliers: remoteExpiryData.suppliers,
  } : localExpiry;

  const activeLowStock = isRemote && remoteLowStockData ? {
    rows: remoteLowStockData.rows,
    totalCount: remoteLowStockData.totalCount,
    totalCurrentStock: remoteLowStockData.totalCurrentStock,
    totalShortageQty: remoteLowStockData.totalShortageQty,
    totalStockValue: remoteLowStockData.totalStockValue,
    outOfStockCount: remoteLowStockData.outOfStockCount,
    lowStockCount: remoteLowStockData.lowStockCount,
    runningLowCount: remoteLowStockData.runningLowCount,
    unconfiguredCount: remoteLowStockData.unconfiguredCount,
    categories: remoteLowStockData.categories,
    suppliers: remoteLowStockData.suppliers,
  } : localLowStock;

  const activeCombined = isRemote && remoteCombinedData ? remoteCombinedData : localCombined;

  const totalCount =
    activeTab === 'expiry'
      ? activeExpiry?.totalCount || 0
      : activeTab === 'low_stock'
      ? activeLowStock?.totalCount || 0
      : activeCombined?.totalCount || 0;

  const effectivePageSize = showAllRows ? Math.max(totalCount, 1) : pageSize;
  const totalPages = Math.max(1, Math.ceil(totalCount / effectivePageSize));

  // Filter dropdown options
  const categoryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) {
      if (p.category) set.add(p.category);
    }
    const remoteCats =
      activeTab === 'expiry'
        ? activeExpiry?.categories
        : activeTab === 'low_stock'
        ? activeLowStock?.categories
        : activeCombined?.categories;
    for (const c of remoteCats || []) set.add(c);
    return Array.from(set).sort();
  }, [products, activeTab, activeExpiry, activeLowStock, activeCombined]);

  const supplierOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of suppliers) {
      if (s.id && s.name) map.set(s.id, s.name);
    }
    const remoteSups =
      activeTab === 'expiry'
        ? activeExpiry?.suppliers
        : activeTab === 'low_stock'
        ? activeLowStock?.suppliers
        : activeCombined?.suppliers;
    for (const s of remoteSups || []) {
      if (s.name) map.set(s.id || s.name, s.name);
    }
    return Array.from(map.entries())
      .map(([id, name]) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [suppliers, activeTab, activeExpiry, activeLowStock, activeCombined]);

  const handleSwitchTab = (nextTab: InventoryAlertTab) => {
    setActiveTab(nextTab);
    setStatusFilter('all_alerts');
    setSortBy(nextTab === 'low_stock' ? 'lowest_stock' : 'nearest_expiry');
    setPage(1);
    setShowAllRows(false);
  };

  const resetFilters = () => {
    setSearchQuery('');
    setDebouncedQuery('');
    setCategoryFilter('all');
    setSupplierFilter('all');
    setBatchFilter('');
    setExpiryDateFilter('');
    setStatusFilter('all_alerts');
    setSortBy(activeTab === 'low_stock' ? 'lowest_stock' : 'nearest_expiry');
    setPage(1);
  };

  // Full dataset helper for Print & Export (NEVER truncated to pageSize)
  const fetchFullRowsForPrintOrExport = async (overrideStatus?: string) => {
    const targetStatus = overrideStatus || statusFilter;
    if (activeTab === 'expiry') {
      if (isRemote) {
        const res = await queryExpiryAlertsRemote({
          q: debouncedQuery || undefined,
          category: categoryFilter !== 'all' ? categoryFilter : undefined,
          supplierId: supplierFilter !== 'all' ? supplierFilter : undefined,
          batchNumber: batchFilter || undefined,
          expiryDate: expiryDateFilter || undefined,
          status: targetStatus,
          sort: sortBy,
          all: true,
          asOfDate: effectiveAsOfIso,
        });
        if (res) return { expiryRows: res.items };
      }
      const loc = queryExpiryAlerts({
        products,
        productBatches,
        purchases,
        settings: normalizedSettings,
        filters: {
          q: debouncedQuery,
          category: categoryFilter,
          supplierId: supplierFilter,
          batchNumber: batchFilter,
          expiryDate: expiryDateFilter,
          statusFilter: targetStatus as any,
          sort: sortBy as any,
          asOfDateIso: effectiveAsOfIso,
          canViewCostAndProfit,
        },
      });
      return { expiryRows: loc.rows };
    }

    if (activeTab === 'low_stock') {
      if (isRemote) {
        const res = await queryLowStockAlertsRemote({
          q: debouncedQuery || undefined,
          category: categoryFilter !== 'all' ? categoryFilter : undefined,
          supplierId: supplierFilter !== 'all' ? supplierFilter : undefined,
          status: targetStatus,
          sort: sortBy,
          all: true,
        });
        if (res) return { lowStockRows: res.items };
      }
      const loc = queryLowStockAlerts({
        products,
        purchases,
        settings: normalizedSettings,
        filters: {
          q: debouncedQuery,
          category: categoryFilter,
          supplierId: supplierFilter,
          statusFilter: targetStatus as any,
          sort: sortBy as any,
          canViewCostAndProfit,
        },
      });
      return { lowStockRows: loc.rows };
    }

    if (isRemote) {
      const res = await queryCombinedAlertsRemote({
        q: debouncedQuery || undefined,
        category: categoryFilter !== 'all' ? categoryFilter : undefined,
        supplierId: supplierFilter !== 'all' ? supplierFilter : undefined,
        batchNumber: batchFilter || undefined,
        expiryDate: expiryDateFilter || undefined,
        alertType: targetStatus,
        sort: sortBy,
        all: true,
        asOfDate: effectiveAsOfIso,
      });
      if (res) return { combinedRows: res.items };
    }
    const loc = queryCombinedAlerts({
      products,
      productBatches,
      purchases,
      settings: normalizedSettings,
      filters: {
        q: debouncedQuery,
        category: categoryFilter,
        supplierId: supplierFilter,
        batchNumber: batchFilter,
        expiryDate: expiryDateFilter,
        alertType: targetStatus as any,
        sort: sortBy as any,
        asOfDateIso: effectiveAsOfIso,
        canViewCostAndProfit,
      },
    });
    return { combinedRows: loc.rows };
  };

  const handlePrint = async (overrideOutOfStockOnly = false) => {
    setExportBusy(true);
    try {
      const targetStatus = overrideOutOfStockOnly ? 'out_of_stock' : statusFilter;
      const data = await fetchFullRowsForPrintOrExport(targetStatus);
      if (activeTab === 'expiry' && !overrideOutOfStockOnly) {
        const res = await printItemExpiryReport({
          rows: data.expiryRows || [],
          branding,
          asOfDate: effectiveAsOfIso,
          filterLabel: `Status: ${targetStatus}`,
          canViewCost: canViewCostAndProfit,
        });
        if (!res.ok) onShowToast?.(res.message, 'error');
      } else if (activeTab === 'low_stock' || overrideOutOfStockOnly) {
        const rowsToPrint = overrideOutOfStockOnly
          ? (
              await (async () => {
                if (isRemote) {
                  const r = await queryLowStockAlertsRemote({
                    q: debouncedQuery || undefined,
                    category: categoryFilter !== 'all' ? categoryFilter : undefined,
                    supplierId: supplierFilter !== 'all' ? supplierFilter : undefined,
                    status: 'out_of_stock',
                    sort: sortBy,
                    all: true,
                  });
                  if (r) return r.items;
                }
                return queryLowStockAlerts({
                  products,
                  purchases,
                  settings: normalizedSettings,
                  filters: {
                    q: debouncedQuery,
                    category: categoryFilter,
                    supplierId: supplierFilter,
                    statusFilter: 'out_of_stock',
                    sort: sortBy as any,
                    canViewCostAndProfit,
                  },
                }).rows;
              })()
            )
          : data.lowStockRows || [];

        const res = await printLowStockReport({
          rows: rowsToPrint,
          branding,
          filterLabel: overrideOutOfStockOnly ? 'Out of Stock Only' : `Status: ${targetStatus}`,
          reportTitle: overrideOutOfStockOnly
            ? 'OUT OF STOCK REPORT'
            : 'LOW STOCK & OUT OF STOCK REPORT',
          canViewCost: canViewCostAndProfit,
        });
        if (!res.ok) onShowToast?.(res.message, 'error');
      } else {
        const res = await printCompleteInventoryAlertReport({
          rows: data.combinedRows || [],
          branding,
          asOfDate: effectiveAsOfIso,
          filterLabel: `Alert Type: ${targetStatus}`,
          canViewCost: canViewCostAndProfit,
        });
        if (!res.ok) onShowToast?.(res.message, 'error');
      }
    } finally {
      setExportBusy(false);
    }
  };

  const handleExport = async (format: 'xls' | 'csv') => {
    setExportBusy(true);
    try {
      const full = await fetchFullRowsForPrintOrExport();
      await exportInventoryAlertDataset({
        reportType: activeTab,
        format,
        isRemote,
        remoteParams: {
          q: debouncedQuery || undefined,
          category: categoryFilter !== 'all' ? categoryFilter : undefined,
          supplierId: supplierFilter !== 'all' ? supplierFilter : undefined,
          batchNumber: batchFilter || undefined,
          expiryDate: expiryDateFilter || undefined,
          status: activeTab !== 'combined' ? statusFilter : undefined,
          alertType: activeTab === 'combined' ? statusFilter : undefined,
          sort: sortBy,
          asOfDate: effectiveAsOfIso,
        },
        expiryRows: full.expiryRows,
        lowStockRows: full.lowStockRows,
        combinedRows: full.combinedRows,
        canViewCost: canViewCostAndProfit,
      });
      onShowToast?.(
        `Exported ${activeTab.replace('_', ' ')} report as ${format.toUpperCase()}.`,
        'success'
      );
    } catch {
      onShowToast?.('Failed to export report.', 'error');
    } finally {
      setExportBusy(false);
    }
  };

  const openSetMinStockModal = (row: {
    productId: string;
    productName: string;
    currentStock?: number;
    availableQty?: number;
    unit: string;
    minStockLevel?: number | null;
  }) => {
    if (!canConfigureMinStock) {
      onShowToast?.('You do not have permission to edit minimum stock alerts.', 'info');
      return;
    }
    const existingProd = products.find((p) => p.id === row.productId);
    const minVal =
      row.minStockLevel !== undefined
        ? row.minStockLevel
        : existingProd?.lowStockAlert ?? null;
    setMinStockModalProduct({
      productId: row.productId,
      productName: row.productName,
      currentStock: row.currentStock ?? existingProd?.stock ?? row.availableQty ?? 0,
      unit: row.unit || existingProd?.unit || 'Pcs',
      currentMin: minVal,
    });
    setMinStockInput(minVal !== null && minVal !== undefined ? String(minVal) : '');
  };

  const handleSaveMinStock = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!minStockModalProduct) return;
    const trimmed = minStockInput.trim();
    let parsed: number | undefined;
    if (trimmed === '') {
      parsed = undefined;
    } else {
      const n = Number(trimmed);
      if (!Number.isFinite(n) || n < 0) {
        onShowToast?.('Minimum stock alert must be 0 or greater.', 'error');
        return;
      }
      parsed = Math.round(n * 1000) / 1000;
    }
    setMinStockSaving(true);
    try {
      const ok = await onUpdateProductMinStock(minStockModalProduct.productId, parsed);
      if (ok !== false) {
        onShowToast?.(
          parsed === undefined
            ? `Cleared minimum stock alert for ${minStockModalProduct.productName}.`
            : `Updated minimum stock alert for ${minStockModalProduct.productName} to ${parsed}.`,
          'success'
        );
        setMinStockModalProduct(null);
        setRefreshTick((t) => t + 1);
      }
    } finally {
      setMinStockSaving(false);
    }
  };

  const pageTitle =
    activeTab === 'expiry'
      ? 'ITEM EXPIRY REPORT'
      : activeTab === 'low_stock'
      ? 'LOW STOCK & OUT OF STOCK REPORT'
      : 'COMPLETE INVENTORY ALERT REPORT';

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 flex flex-col">
      {/* Top Bar */}
      <header className="bg-white border-b border-slate-200 px-4 sm:px-6 py-3.5 sticky top-0 z-20">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onBack}
              className="px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Back
            </button>
            <button
              type="button"
              onClick={onBackToHome}
              className="px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              title="Home Dashboard"
            >
              <Home className="w-4 h-4" />
              Home
            </button>
            <div className="min-w-0">
              <h1 className="text-lg sm:text-xl font-bold text-slate-900 truncate">
                {pageTitle}
              </h1>
              <p className="text-xs text-slate-500 truncate">
                {branding.storeName || 'WAQAS POS SOFTWARE'} · As of {effectiveAsOfIso} · Urgent ≤ {normalizedSettings.urgentDays}d · Soon ≤ {normalizedSettings.expiringSoonDays}d · Running Low +{normalizedSettings.runningLowExtraUnits}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canManageSettings && onOpenAlertSettings && (
              <button
                type="button"
                onClick={onOpenAlertSettings}
                className="px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Settings className="w-4 h-4" />
                Alert Settings
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleExport('xls')}
              disabled={exportBusy}
              className="px-3 py-2 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <FileSpreadsheet className="w-4 h-4" />
              Export Excel
            </button>
            <button
              type="button"
              onClick={() => void handleExport('csv')}
              disabled={exportBusy}
              className="px-3 py-2 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              Export CSV
            </button>
            {activeTab === 'low_stock' && (
              <button
                type="button"
                onClick={() => void handlePrint(true)}
                disabled={exportBusy}
                className="px-3 py-2 rounded-lg border border-red-200 bg-red-50 hover:bg-red-100 text-red-700 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <PackageX className="w-4 h-4" />
                Print Out of Stock
              </button>
            )}
            <button
              type="button"
              onClick={() => void handlePrint(false)}
              disabled={exportBusy}
              className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <Printer className="w-4 h-4" />
              Print / Save PDF
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5 space-y-5 flex-1">
        {/* Segmented Report Switcher + Live Summary Row */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg border border-slate-200 self-start">
            <button
              type="button"
              onClick={() => handleSwitchTab('expiry')}
              className={`px-3.5 py-2 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors flex items-center gap-1.5 ${
                activeTab === 'expiry'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <CalendarClock className="w-4 h-4 text-amber-600" />
              Item Expiry Report
              <span className="font-mono tabular-nums text-[11px] text-slate-500">
                ({summary.expiredBatchesCount + summary.totalExpiringSoonWithUrgentCount})
              </span>
            </button>
            <button
              type="button"
              onClick={() => handleSwitchTab('low_stock')}
              className={`px-3.5 py-2 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors flex items-center gap-1.5 ${
                activeTab === 'low_stock'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <PackageX className="w-4 h-4 text-red-600" />
              Low Stock & Out of Stock
              <span className="font-mono tabular-nums text-[11px] text-slate-500">
                ({summary.totalLowAndRunningLowCount + summary.outOfStockCount})
              </span>
            </button>
            <button
              type="button"
              onClick={() => handleSwitchTab('combined')}
              className={`px-3.5 py-2 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 transition-colors flex items-center gap-1.5 ${
                activeTab === 'combined'
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="w-4 h-4 text-emerald-700" />
              Complete Inventory Alert Report
              <span className="font-mono tabular-nums text-[11px] text-slate-500">
                ({summary.totalInventoryAlerts})
              </span>
            </button>
          </div>

          <div className="flex items-center gap-3 text-xs text-slate-600">
            <span>
              Missing Expiry:{' '}
              <button
                type="button"
                onClick={() => {
                  if (activeTab === 'low_stock') handleSwitchTab('expiry');
                  setStatusFilter(activeTab === 'combined' ? 'missing_expiry' : 'missing');
                  setPage(1);
                }}
                className="font-mono tabular-nums font-semibold text-slate-800 underline hover:text-emerald-700"
              >
                {summary.missingExpiryBatchesCount}
              </button>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Min Stock Not Configured:{' '}
              <button
                type="button"
                onClick={() => {
                  if (activeTab === 'expiry') handleSwitchTab('low_stock');
                  setStatusFilter(
                    activeTab === 'combined' ? 'unconfigured_min_stock' : 'unconfigured'
                  );
                  setPage(1);
                }}
                className="font-mono tabular-nums font-semibold text-slate-800 underline hover:text-emerald-700"
              >
                {summary.unconfiguredMinStockCount}
              </button>
            </span>
            <span aria-hidden="true">·</span>
            <span>
              Dual Alerts:{' '}
              <button
                type="button"
                onClick={() => {
                  handleSwitchTab('combined');
                  setStatusFilter('dual_alert');
                  setPage(1);
                }}
                className="font-mono tabular-nums font-semibold text-orange-700 underline hover:text-orange-900"
              >
                {summary.dualAlertProductsCount}
              </button>
            </span>
          </div>
        </div>

        {/* Summary KPI Strip (Single-Elevation) */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <button
            type="button"
            onClick={() => {
              if (activeTab === 'low_stock') handleSwitchTab('expiry');
              setStatusFilter('expired');
              setPage(1);
            }}
            className="text-left bg-white border border-slate-200 hover:border-red-300 rounded-xl p-4 transition-colors"
          >
            <div className="text-xs font-medium text-slate-500">Expired Batches</div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="text-2xl font-bold font-mono tabular-nums text-red-700">
                {summary.expiredBatchesCount}
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {summary.expiredUnitsTotal} units
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              if (activeTab === 'low_stock') handleSwitchTab('expiry');
              setStatusFilter(activeTab === 'expiry' ? 'soon_and_urgent' : 'expiring_soon');
              setPage(1);
            }}
            className="text-left bg-white border border-slate-200 hover:border-amber-300 rounded-xl p-4 transition-colors"
          >
            <div className="text-xs font-medium text-slate-500">
              Expiring Soon ({summary.urgentBatchesCount} Urgent)
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="text-2xl font-bold font-mono tabular-nums text-amber-700">
                {summary.totalExpiringSoonWithUrgentCount}
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                {summary.expiringSoonUnitsTotal} units
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              if (activeTab === 'expiry') handleSwitchTab('low_stock');
              setStatusFilter('low_stock');
              setPage(1);
            }}
            className="text-left bg-white border border-slate-200 hover:border-orange-300 rounded-xl p-4 transition-colors"
          >
            <div className="text-xs font-medium text-slate-500">
              Low Stock (+{summary.runningLowCount} Running Low)
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="text-2xl font-bold font-mono tabular-nums text-orange-700">
                {summary.totalLowAndRunningLowCount}
              </span>
              <span className="text-xs font-mono tabular-nums text-slate-500">
                Shortage {summary.lowStockShortageUnitsTotal}
              </span>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              if (activeTab === 'expiry') handleSwitchTab('low_stock');
              setStatusFilter('out_of_stock');
              setPage(1);
            }}
            className="text-left bg-white border border-slate-200 hover:border-red-300 rounded-xl p-4 transition-colors"
          >
            <div className="text-xs font-medium text-slate-500">Out of Stock</div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="text-2xl font-bold font-mono tabular-nums text-red-700">
                {summary.outOfStockCount}
              </span>
              <span className="text-xs text-slate-500">0 stock items</span>
            </div>
          </button>

          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <div className="text-xs font-medium text-slate-500">
              {activeTab === 'expiry'
                ? 'Filtered Expiry Value'
                : activeTab === 'low_stock'
                ? 'Filtered Stock Value'
                : 'Total Inventory Alerts'}
            </div>
            <div className="mt-1 flex items-baseline justify-between gap-2">
              <span className="text-2xl font-bold font-mono tabular-nums text-slate-900">
                {activeTab === 'expiry'
                  ? canViewCostAndProfit && activeExpiry?.totalAffectedPurchaseValue !== null
                    ? formatRs(activeExpiry?.totalAffectedPurchaseValue || 0)
                    : 'Restricted'
                  : activeTab === 'low_stock'
                  ? canViewCostAndProfit && activeLowStock?.totalStockValue !== null
                    ? formatRs(activeLowStock?.totalStockValue || 0)
                    : 'Restricted'
                  : summary.totalInventoryAlerts}
              </span>
            </div>
          </div>
        </div>

        {/* Filters Panel */}
        <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <Filter className="w-4 h-4 text-slate-500" />
              Search & Filters
              <span className="text-slate-400 font-normal">
                · Showing{' '}
                <strong className="font-mono tabular-nums text-slate-800">{totalCount}</strong>{' '}
                matching records
              </span>
            </div>
            <div className="flex items-center gap-2">
              {isRemote && (
                <button
                  type="button"
                  onClick={() => setRefreshTick((t) => t + 1)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 flex items-center gap-1"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${remoteLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              )}
              <button
                type="button"
                onClick={resetFilters}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                Reset Filters
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <div className="lg:col-span-2 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search product, barcode, SKU, batch..."
                className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <select
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Status Filter"
              className="px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
            >
              {activeTab === 'expiry' && (
                <>
                  <option value="all_alerts">All Expiry Alerts (Expired + Urgent + Soon)</option>
                  <option value="expired">Expired Only</option>
                  <option value="urgent">Urgent Only (1-{normalizedSettings.urgentDays}d)</option>
                  <option value="expiring_soon">Expiring Soon Only</option>
                  <option value="soon_and_urgent">Urgent + Expiring Soon</option>
                  <option value="missing">Expiry Date Not Entered</option>
                  <option value="safe">Safe (Above Warning Period)</option>
                  <option value="all">All Active Batches</option>
                </>
              )}
              {activeTab === 'low_stock' && (
                <>
                  <option value="all_alerts">All Stock Alerts (Out + Low + Running Low)</option>
                  <option value="out_of_stock">Out of Stock Only</option>
                  <option value="low_stock">Low Stock Only</option>
                  <option value="running_low">Stock Running Low Only</option>
                  <option value="unconfigured">Min Stock Not Configured</option>
                  <option value="adequate">Adequate Stock</option>
                  <option value="all">All Products</option>
                </>
              )}
              {activeTab === 'combined' && (
                <>
                  <option value="all_alerts">All Inventory Alerts</option>
                  <option value="dual_alert">Dual Alerts (Expiry + Stock Alert)</option>
                  <option value="expired">Expired Items</option>
                  <option value="urgent">Urgent Expiry</option>
                  <option value="expiring_soon">Expiring Soon</option>
                  <option value="out_of_stock">Out of Stock</option>
                  <option value="low_stock">Low Stock / Running Low</option>
                  <option value="running_low">Stock Running Low</option>
                  <option value="missing_expiry">Expiry Date Not Entered</option>
                  <option value="unconfigured_min_stock">Min Stock Not Configured</option>
                </>
              )}
            </select>

            <select
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Category Filter"
              className="px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
            >
              <option value="all">All Categories</option>
              {categoryOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>

            <select
              value={supplierFilter}
              onChange={(e) => {
                setSupplierFilter(e.target.value);
                setPage(1);
              }}
              aria-label="Supplier Filter"
              className="px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
            >
              <option value="all">All Suppliers</option>
              {supplierOptions.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>

            <select
              value={sortBy}
              onChange={(e) => {
                setSortBy(e.target.value);
                setPage(1);
              }}
              aria-label="Sort Order"
              className="px-3 py-2 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
            >
              {activeTab !== 'low_stock' && (
                <option value="nearest_expiry">Sort: Nearest Expiry First</option>
              )}
              <option value="lowest_stock">Sort: Lowest Stock First</option>
              <option value="highest_stock">Sort: Highest Stock First</option>
              {activeTab === 'low_stock' && (
                <option value="highest_shortage">Sort: Highest Shortage First</option>
              )}
              <option value="name_asc">Sort: Product Name A-Z</option>
            </select>
          </div>

          {activeTab !== 'low_stock' && (
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Batch Number Filter
                </label>
                <input
                  type="text"
                  value={batchFilter}
                  onChange={(e) => {
                    setBatchFilter(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Exact or partial batch #..."
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-500 mb-1">
                  Specific Expiry Date Filter
                </label>
                <AppDatePicker
                  value={expiryDateFilter}
                  onChange={(nextVal) => {
                    setExpiryDateFilter(nextVal);
                    setPage(1);
                  }}
                  allowClear
                  compact
                  placeholder="Filter by exact expiry date"
                />
              </div>
            </div>
          )}
        </section>

        {/* Data Table Section */}
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {remoteLoading && totalCount === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">
              Loading inventory alert records...
            </div>
          ) : totalCount === 0 ? (
            <div className="p-12 text-center space-y-2">
              <CheckCircle2 className="w-10 h-10 text-emerald-600 mx-auto" />
              <h3 className="text-base font-semibold text-slate-800">
                No matching alert items found
              </h3>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                No batches or products match your active filters. Adjust filters or configure minimum stock thresholds to monitor inventory automatically.
              </p>
              <button
                type="button"
                onClick={resetFilters}
                className="mt-2 px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Show Default Alerts
              </button>
            </div>
          ) : activeTab === 'expiry' && activeExpiry ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Product</th>
                    <th className="py-2.5 px-3">Barcode / SKU</th>
                    <th className="py-2.5 px-3">Batch #</th>
                    <th className="py-2.5 px-3 text-right">Avail Qty</th>
                    <th className="py-2.5 px-3">Purchase Date</th>
                    <th className="py-2.5 px-3">Expiry Date</th>
                    <th className="py-2.5 px-3 text-right">Days Left</th>
                    <th className="py-2.5 px-3 text-right">Cost / Value</th>
                    <th className="py-2.5 px-3">Supplier</th>
                    <th className="py-2.5 px-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {activeExpiry.rows.map((r) => (
                    <tr key={r.batchId} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2.5 min-w-[200px]">
                          <ProductThumb imageUrl={r.imageUrl} productName={r.productName} />
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate max-w-[220px]">
                              {r.productName}
                            </div>
                            <div className="text-[11px] text-slate-500">{r.category}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-[11px] text-slate-700">
                        <div>{r.barcode || '-'}</div>
                        {r.sku && <div className="text-slate-400">SKU: {r.sku}</div>}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums font-semibold text-slate-800">
                        {r.batchNumber}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {r.availableQty} {r.unit}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-slate-600">
                        {r.purchaseDate || '-'}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums font-medium text-slate-900">
                        {r.expiryDate || 'Not Entered'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">
                        {r.daysRemaining === null ? (
                          <span className="text-slate-400">-</span>
                        ) : r.daysRemaining < 0 ? (
                          <span className="text-red-700">{r.daysRemaining}d</span>
                        ) : r.daysRemaining <= normalizedSettings.urgentDays ? (
                          <span className="text-orange-700">{r.daysRemaining}d</span>
                        ) : (
                          <span className="text-amber-700">{r.daysRemaining}d</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {canViewCostAndProfit && r.purchasePrice !== null ? (
                          <div>
                            <div className="text-slate-700">{formatRs(r.purchasePrice)}</div>
                            <div className="text-[11px] font-semibold text-slate-900">
                              Val: {formatRs(r.totalStockValue || 0)}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400 text-[11px]">Restricted</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700">
                        <div>{r.supplierName || '-'}</div>
                        {r.supplierInvoiceNo && (
                          <div className="text-[11px] text-slate-400 font-mono">
                            {r.supplierInvoiceNo}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${getStatusBadgeClasses(
                            r.expiryStatus
                          )}`}
                        >
                          {r.expiryStatusLabel}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : activeTab === 'low_stock' && activeLowStock ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Product</th>
                    <th className="py-2.5 px-3">Barcode / SKU</th>
                    <th className="py-2.5 px-3 text-right">Current Stock</th>
                    <th className="py-2.5 px-3 text-right">Min Alert</th>
                    <th className="py-2.5 px-3 text-right">Shortage</th>
                    <th className="py-2.5 px-3 text-right">Cost / Sale Price</th>
                    <th className="py-2.5 px-3 text-right">Stock Value</th>
                    <th className="py-2.5 px-3">Supplier / Last Purchase</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {activeLowStock.rows.map((r) => (
                    <tr key={r.productId} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2.5 min-w-[200px]">
                          <ProductThumb imageUrl={r.imageUrl} productName={r.productName} />
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate max-w-[220px]">
                              {r.productName}
                            </div>
                            <div className="text-[11px] text-slate-500">{r.category}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-[11px] text-slate-700">
                        <div>{r.barcode || '-'}</div>
                        {r.sku && <div className="text-slate-400">SKU: {r.sku}</div>}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900">
                        {r.currentStock} {r.unit}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                        {r.minStockLevel === null ? (
                          <span className="text-slate-400">Not Set</span>
                        ) : (
                          r.minStockLevel
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-red-700">
                        {r.shortageQty > 0 ? r.shortageQty : '-'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <div className="text-slate-500">
                          {canViewCostAndProfit && r.purchasePrice !== null
                            ? formatRs(r.purchasePrice)
                            : 'Restricted'}
                        </div>
                        <div className="text-slate-900 font-semibold">{formatRs(r.salePrice)}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900">
                        {canViewCostAndProfit && r.totalStockValue !== null
                          ? formatRs(r.totalStockValue)
                          : 'Restricted'}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700">
                        <div>{r.supplierName || '-'}</div>
                        {r.lastPurchaseDate && (
                          <div className="text-[11px] text-slate-400 font-mono">
                            {r.lastPurchaseDate}
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${getStatusBadgeClasses(
                            r.stockStatus
                          )}`}
                        >
                          {r.stockStatusLabel}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        {canConfigureMinStock && (
                          <button
                            type="button"
                            onClick={() => openSetMinStockModal(r)}
                            className="px-2.5 py-1 rounded-md border border-slate-200 hover:border-emerald-500 hover:text-emerald-700 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1"
                          >
                            <SlidersHorizontal className="w-3 h-3" />
                            Set Min Stock
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : activeCombined ? (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-semibold text-slate-600">
                    <th className="py-2.5 px-3">Product</th>
                    <th className="py-2.5 px-3">Batch # / Barcode</th>
                    <th className="py-2.5 px-3 text-right">Stock / Batch Qty</th>
                    <th className="py-2.5 px-3 text-right">Min Alert</th>
                    <th className="py-2.5 px-3">Expiry / Days Left</th>
                    <th className="py-2.5 px-3 text-right">Cost / Value</th>
                    <th className="py-2.5 px-3">Supplier</th>
                    <th className="py-2.5 px-3">Combined Alert Status</th>
                    <th className="py-2.5 px-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {activeCombined.rows.map((r) => (
                    <tr key={r.rowKey} className="hover:bg-slate-50/80 transition-colors">
                      <td className="py-2.5 px-3">
                        <div className="flex items-center gap-2.5 min-w-[200px]">
                          <ProductThumb imageUrl={r.imageUrl} productName={r.productName} />
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 truncate max-w-[220px]">
                              {r.productName}
                            </div>
                            <div className="text-[11px] text-slate-500">{r.category}</div>
                          </div>
                        </div>
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-[11px]">
                        <div className="font-semibold text-slate-800">{r.batchNumber || '-'}</div>
                        <div className="text-slate-500">{r.barcode || '-'}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        <div className="font-bold text-slate-900">
                          {r.currentStock} {r.unit}
                        </div>
                        {r.batchQty !== null && (
                          <div className="text-[11px] text-slate-500">Batch: {r.batchQty}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                        {r.minStockLevel === null ? 'Not Set' : r.minStockLevel}
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums">
                        <div className="text-slate-900">{r.expiryDate || 'Not Entered'}</div>
                        {r.daysRemaining !== null && (
                          <div className="text-[11px] font-semibold text-slate-600">
                            {r.daysRemaining}d remaining
                          </div>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {canViewCostAndProfit && r.purchasePrice !== null ? (
                          <div>
                            <div className="text-slate-600">{formatRs(r.purchasePrice)}</div>
                            <div className="font-semibold text-slate-900">
                              {formatRs(r.totalStockValue || 0)}
                            </div>
                          </div>
                        ) : (
                          <span className="text-slate-400 text-[11px]">Restricted</span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700">{r.supplierName || '-'}</td>
                      <td className="py-2.5 px-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {(r.hasExpiryAlert || r.expiryStatus === 'missing') && (
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${getStatusBadgeClasses(
                                r.expiryStatus
                              )}`}
                            >
                              {r.expiryStatusLabel}
                            </span>
                          )}
                          {(r.hasStockAlert || r.stockStatus === 'unconfigured') && (
                            <span
                              className={`inline-flex items-center px-2 py-0.5 rounded-md border text-[11px] font-semibold ${getStatusBadgeClasses(
                                r.stockStatus
                              )}`}
                            >
                              {r.stockStatusLabel}
                            </span>
                          )}
                          {r.hasDualAlert && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-purple-200 bg-purple-50 text-purple-800 text-[10px] font-bold">
                              <AlertTriangle className="w-3 h-3" />
                              DUAL ALERT
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right whitespace-nowrap">
                        {canConfigureMinStock && (
                          <button
                            type="button"
                            onClick={() => openSetMinStockModal(r)}
                            className="px-2.5 py-1 rounded-md border border-slate-200 hover:border-emerald-500 hover:text-emerald-700 text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1"
                          >
                            <SlidersHorizontal className="w-3 h-3" />
                            Set Min Stock
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {/* Pagination Footer */}
          {totalCount > 0 && (
            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-3 text-slate-600">
                <span>
                  Page <strong className="font-mono tabular-nums">{page}</strong> of{' '}
                  <strong className="font-mono tabular-nums">{totalPages}</strong> · Total{' '}
                  <strong className="font-mono tabular-nums">{totalCount}</strong> records
                </span>
                <select
                  value={showAllRows ? 'all' : String(pageSize)}
                  onChange={(e) => {
                    if (e.target.value === 'all') {
                      setShowAllRows(true);
                      setPage(1);
                    } else {
                      setShowAllRows(false);
                      setPageSize(Number(e.target.value));
                      setPage(1);
                    }
                  }}
                  aria-label="Rows per page"
                  className="px-2 py-1 rounded border border-slate-200 bg-white text-xs font-mono tabular-nums"
                >
                  <option value="25">25 / page</option>
                  <option value="50">50 / page</option>
                  <option value="100">100 / page</option>
                  <option value="200">200 / page</option>
                  <option value="all">Show All Matching ({totalCount})</option>
                </select>
              </div>

              {!showAllRows && totalPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 flex items-center gap-1 font-medium"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Prev
                  </button>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 flex items-center gap-1 font-medium"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      </main>

      {/* Inline Set Min Stock Modal */}
      {minStockModalProduct && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-xl border border-slate-200 shadow-xl w-full max-w-md overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">Set Minimum Stock Alert</h2>
              <button
                type="button"
                onClick={() => setMinStockModalProduct(null)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveMinStock} className="p-5 space-y-4">
              <div>
                <div className="text-sm font-semibold text-slate-900">
                  {minStockModalProduct.productName}
                </div>
                <div className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                  Current Stock: {minStockModalProduct.currentStock} {minStockModalProduct.unit} · Running Low Extra: +{normalizedSettings.runningLowExtraUnits}
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Minimum Stock Alert Level (leave blank to unconfigure)
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  value={minStockInput}
                  onChange={(e) => setMinStockInput(e.target.value)}
                  placeholder="e.g., 10"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-600 font-mono tabular-nums"
                  autoFocus
                />
                <p className="text-[11px] text-slate-500 mt-1.5">
                  Updates only the alert threshold. Product stock quantity and accounting entries are never modified.
                </p>
              </div>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setMinStockModalProduct(null)}
                  className="px-4 py-2 rounded-lg border border-slate-200 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={minStockSaving}
                  className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold disabled:opacity-50"
                >
                  {minStockSaving ? 'Saving...' : 'Save Threshold'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default InventoryAlertsReportPage;
