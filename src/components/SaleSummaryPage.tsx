import React, { useState, useMemo, useEffect } from 'react';
import {
  Calendar,
  Search,
  RefreshCw,
  Printer,
  FileSpreadsheet,
  FileText,
  ShoppingCart,
  Percent,
  TrendingUp,
  Banknote,
  CreditCard,
  BookOpen,
  DollarSign,
  Users,
  ChevronDown,
  User,
  ArrowRight,
  Filter,
  LayoutGrid,
  List,
  ChevronUp,
  Clock,
  Receipt,
  CheckCircle2,
  RotateCcw,
  Package,
  AlertTriangle,
  BarChart3,
  PieChart,
  Eye,
  X,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import {
  SaleTransaction,
  SaleReturn,
  Product,
  PurchaseTransaction,
  ExpenseEntry,
  StoreBranding,
} from '../types/pos';
import { formatRs } from '../data/defaultProducts';
import { WaqasBrandingCard } from './WaqasBrandingCard';
import { FullScreenPageHeader } from './FullScreenPageHeader';
import { AppDatePicker } from './AppDatePicker';
import { printSalesProfitReport, printStockReport } from '../utils/printerService';
import {
  computeSaleSummaryMetrics,
  parseDateToIso,
  toLocalIsoDate,
} from '../utils/saleSummaryHelpers';
import {
  StoreScaleMeta,
  ShopDashboardSummary,
  listSalesRemote,
  listPurchasesRemote,
  fetchDashboardSummaryRemote,
} from '../utils/scaleClient';

interface SaleSummaryPageProps {
  transactions: SaleTransaction[];
  saleReturns?: SaleReturn[];
  products?: Product[];
  purchases?: PurchaseTransaction[];
  expenses?: ExpenseEntry[];
  initialTab?: 'sales' | 'purchase' | 'profit' | 'stock';
  branding?: StoreBranding;
  scaleMeta?: StoreScaleMeta | null;
  onSelectInvoiceToPrint: (transaction: SaleTransaction) => void;
  onNavigate: (page: string) => void;
  activeNav?: string;
  onBack?: () => void;
  onBackToHome?: () => void;
  canViewCostAndProfit?: boolean;
  canAccessNewSale?: boolean;
  canAccessOldSale?: boolean;
}

type QuickDateFilter =
  | 'Today'
  | 'Yesterday'
  | 'Day Before'
  | 'This Week'
  | 'This Month'
  | 'Prev Month'
  | 'This Year'
  | 'Prev Year'
  | 'Custom';

export const SaleSummaryPage: React.FC<SaleSummaryPageProps> = ({
  transactions,
  saleReturns = [],
  products = [],
  purchases = [],
  expenses = [],
  initialTab = 'sales',
  branding,
  scaleMeta = null,
  onSelectInvoiceToPrint,
  onNavigate,
  activeNav = 'Daily Hisab',
  onBack,
  onBackToHome,
  canViewCostAndProfit = true,
  canAccessNewSale = true,
  canAccessOldSale = true,
}) => {
  // Format local YYYY-MM-DD
  const todayStr = useMemo(() => toLocalIsoDate(new Date()), []);

  // Report Tab: Sales Reports | Purchase Reports | Profit & Loss Reports | Stock Reports
  const safeInitialTab = !canViewCostAndProfit && initialTab === 'profit' ? 'sales' : initialTab;
  const [activeReportTab, setActiveReportTab] = useState<'sales' | 'purchase' | 'profit' | 'stock'>(safeInitialTab);
  const [negativeStockOnlyFilter, setNegativeStockOnlyFilter] = useState<boolean>(false);

  useEffect(() => {
    setActiveReportTab(!canViewCostAndProfit && initialTab === 'profit' ? 'sales' : initialTab);
  }, [initialTab, canViewCostAndProfit]);

  // Date Filters
  const [fromDate, setFromDate] = useState<string>(todayStr);
  const [toDate, setToDate] = useState<string>(todayStr);
  const [activeQuickFilter, setActiveQuickFilter] = useState<QuickDateFilter>('Today');

  // Search, Payment Method Filters & Pagination
  const [searchQuery, setSearchQuery] = useState('');
  const [paymentFilter, setPaymentFilter] = useState<'All' | 'Cash' | 'Card' | 'Digital' | 'Credit'>('All');
  const [salesPage, setSalesPage] = useState<number>(1);
  const [salesPageSize, setSalesPageSize] = useState<number>(25);
  const [purchasePage, setPurchasePage] = useState<number>(1);
  const purchasePageSize = 25;
  const [stockPage, setStockPage] = useState<number>(1);
  const stockPageSize = 50;

  const isRemoteSales =
    Boolean(scaleMeta?.isWindowed) ||
    (scaleMeta?.totalSales ?? 0) > transactions.length ||
    transactions.length >= 250;
  const isRemotePurchases =
    Boolean(scaleMeta?.isWindowed) ||
    (scaleMeta?.totalPurchases ?? 0) > purchases.length ||
    purchases.length >= 250;

  const [remoteDashboardSummary, setRemoteDashboardSummary] = useState<ShopDashboardSummary | null>(null);
  const [remoteSalesState, setRemoteSalesState] = useState<{
    items: SaleTransaction[];
    totalCount: number;
    totalPages: number;
  } | null>(null);
  const [remotePurchasesState, setRemotePurchasesState] = useState<{
    items: PurchaseTransaction[];
    totalCount: number;
    totalPages: number;
  } | null>(null);

  useEffect(() => {
    setSalesPage(1);
    setPurchasePage(1);
    setStockPage(1);
  }, [fromDate, toDate, paymentFilter, searchQuery, negativeStockOnlyFilter]);

  useEffect(() => {
    if (!isRemoteSales && !isRemotePurchases) {
      setRemoteDashboardSummary(null);
      return;
    }
    const ac = new AbortController();
    fetchDashboardSummaryRemote({ dateFrom: fromDate, dateTo: toDate }, ac.signal)
      .then((res) => {
        if (!ac.signal.aborted && res) setRemoteDashboardSummary(res);
      })
      .catch(() => {});
    return () => ac.abort();
  }, [isRemoteSales, isRemotePurchases, fromDate, toDate]);

  useEffect(() => {
    if (!isRemoteSales || activeReportTab !== 'sales') {
      if (!isRemoteSales) setRemoteSalesState(null);
      return;
    }
    const ac = new AbortController();
    const timer = setTimeout(() => {
      listSalesRemote(
        {
          q: searchQuery.trim() || undefined,
          paymentMethod: paymentFilter === 'All' ? undefined : paymentFilter.toLowerCase(),
          dateFrom: fromDate,
          dateTo: toDate,
          page: salesPage,
          pageSize: salesPageSize,
        },
        ac.signal
      )
        .then((res) => {
          if (!ac.signal.aborted && res) {
            setRemoteSalesState({
              items: res.items,
              totalCount: res.totalCount,
              totalPages: res.totalPages,
            });
          }
        })
        .catch(() => {});
    }, searchQuery.trim() ? 220 : 40);
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [isRemoteSales, activeReportTab, searchQuery, paymentFilter, fromDate, toDate, salesPage, salesPageSize, transactions.length]);

  useEffect(() => {
    if (!isRemotePurchases || activeReportTab !== 'purchase') {
      if (!isRemotePurchases) setRemotePurchasesState(null);
      return;
    }
    const ac = new AbortController();
    const timer = setTimeout(() => {
      listPurchasesRemote(
        {
          q: searchQuery.trim() || undefined,
          dateFrom: fromDate,
          dateTo: toDate,
          page: purchasePage,
          pageSize: purchasePageSize,
        },
        ac.signal
      )
        .then((res) => {
          if (!ac.signal.aborted && res) {
            setRemotePurchasesState({
              items: res.items,
              totalCount: res.totalCount,
              totalPages: res.totalPages,
            });
          }
        })
        .catch(() => {});
    }, searchQuery.trim() ? 220 : 40);
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [isRemotePurchases, activeReportTab, searchQuery, fromDate, toDate, purchasePage, purchases.length]);

  const [inlineNotice, setInlineNotice] = useState<string | null>(null);
  const [isPrinting, setIsPrinting] = useState(false);
  const [printFeedback, setPrintFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [chartPeriod, setChartPeriod] = useState<'daily' | 'weekly' | 'monthly'>('daily');

  // Selected row & Detailed Invoice Inspection Modal
  const [selectedInvoiceId, setSelectedInvoiceId] = useState<string | null>(null);
  const [inspectedInvoice, setInspectedInvoice] = useState<SaleTransaction | null>(null);

  // View mode: 'cards' or 'table' - defaults to 'cards' on mobile screens
  const [viewMode, setViewMode] = useState<'cards' | 'table'>(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      return 'cards';
    }
    return 'table';
  });

  // Expandable invoice items breakdown in cards
  const [expandedInvoiceId, setExpandedInvoiceId] = useState<string | null>(null);

  // Inventory & Negative Stock Report Calculation — O(T + P + M) using Maps
  const stockReportItems = useMemo(() => {
    const soldByKey = new Map<string, number>();
    const purByKey = new Map<string, number>();

    const addMap = (m: Map<string, number>, key: string | undefined, qty: number) => {
      if (!key || !qty) return;
      m.set(key, (m.get(key) || 0) + qty);
    };

    for (const tx of transactions) {
      for (const it of tx.items || []) {
        const qty = Number(it.quantity) || 0;
        addMap(soldByKey, it.product?.id, qty);
        if (it.product?.barcode) addMap(soldByKey, `bc:${it.product.barcode}`, qty);
      }
    }

    for (const pur of purchases) {
      for (const it of pur.items || []) {
        const qty = Number(it.quantity) || 0;
        addMap(purByKey, it.productId, qty);
        if (it.barcode) addMap(purByKey, `bc:${it.barcode}`, qty);
      }
    }

    return products.map((prod) => {
      const totalSoldQty =
        soldByKey.get(prod.id) ?? (prod.barcode ? soldByKey.get(`bc:${prod.barcode}`) || 0 : 0);
      const totalPurchasedQty =
        purByKey.get(prod.id) ?? (prod.barcode ? purByKey.get(`bc:${prod.barcode}`) || 0 : 0);
      const currentStock = prod.stock;
      return {
        product: prod,
        totalSoldQty,
        totalPurchasedQty,
        currentStock,
        isNegative: currentStock < 0,
      };
    });
  }, [products, transactions, purchases]);

  const stockAggregateTotals = useMemo(() => {
    let negativeCount = 0;
    let totalSoldUnits = 0;
    let totalPurchasedUnits = 0;
    for (const item of stockReportItems) {
      if (item.isNegative) negativeCount++;
      totalSoldUnits += item.totalSoldQty;
      totalPurchasedUnits += item.totalPurchasedQty;
    }
    return { negativeCount, totalSoldUnits, totalPurchasedUnits };
  }, [stockReportItems]);

  const filteredStockReportItems = useMemo(() => {
    return stockReportItems.filter((item) => {
      if (negativeStockOnlyFilter && !item.isNegative) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const n = (item.product.name || '').toLowerCase();
        const b = (item.product.barcode || '').toLowerCase();
        const c = (item.product.category || '').toLowerCase();
        return n.includes(q) || b.includes(q) || c.includes(q);
      }
      return true;
    });
  }, [stockReportItems, negativeStockOnlyFilter, searchQuery]);

  const stockTotalPages = Math.max(1, Math.ceil(filteredStockReportItems.length / stockPageSize));
  const safeStockPage = Math.min(stockPage, stockTotalPages);
  const paginatedStockReportItems = filteredStockReportItems.slice(
    (safeStockPage - 1) * stockPageSize,
    safeStockPage * stockPageSize
  );

  // Quick Date Filter Handler (uses local timezone consistently)
  const handleQuickFilter = (filter: QuickDateFilter) => {
    setActiveQuickFilter(filter);
    const now = new Date();

    if (filter === 'Today') {
      const d = toLocalIsoDate(now);
      setFromDate(d);
      setToDate(d);
    } else if (filter === 'Yesterday') {
      const y = new Date(now);
      y.setDate(now.getDate() - 1);
      const d = toLocalIsoDate(y);
      setFromDate(d);
      setToDate(d);
    } else if (filter === 'Day Before') {
      const db = new Date(now);
      db.setDate(now.getDate() - 2);
      const d = toLocalIsoDate(db);
      setFromDate(d);
      setToDate(d);
    } else if (filter === 'This Week') {
      const start = new Date(now);
      const day = start.getDay() || 7;
      start.setDate(start.getDate() - day + 1);
      setFromDate(toLocalIsoDate(start));
      setToDate(toLocalIsoDate(now));
    } else if (filter === 'This Month') {
      const start = new Date(now.getFullYear(), now.getMonth(), 1);
      setFromDate(toLocalIsoDate(start));
      setToDate(toLocalIsoDate(now));
    } else if (filter === 'Prev Month') {
      const start = new Date(now.getFullYear(), now.getMonth() - 1, 1);
      const end = new Date(now.getFullYear(), now.getMonth(), 0);
      setFromDate(toLocalIsoDate(start));
      setToDate(toLocalIsoDate(end));
    } else if (filter === 'This Year') {
      const start = new Date(now.getFullYear(), 0, 1);
      setFromDate(toLocalIsoDate(start));
      setToDate(toLocalIsoDate(now));
    } else if (filter === 'Prev Year') {
      const start = new Date(now.getFullYear() - 1, 0, 1);
      const end = new Date(now.getFullYear() - 1, 11, 31);
      setFromDate(toLocalIsoDate(start));
      setToDate(toLocalIsoDate(end));
    }
  };

  // Real-time deduplicated Sales Metrics, 10 KPIs & Analytics Charts
  const metrics = useMemo(
    () =>
      computeSaleSummaryMetrics({
        transactions,
        saleReturns,
        products,
        fromDate,
        toDate,
        paymentFilter,
        searchQuery,
      }),
    [transactions, saleReturns, products, fromDate, toDate, paymentFilter, searchQuery]
  );

  const filteredTransactions = metrics.filteredTransactions;

  const displayedSalesList =
    isRemoteSales && remoteSalesState ? remoteSalesState.items : filteredTransactions;
  const totalSalesCount =
    isRemoteSales && remoteSalesState ? remoteSalesState.totalCount : filteredTransactions.length;
  const totalSalesPages =
    isRemoteSales && remoteSalesState
      ? Math.max(1, remoteSalesState.totalPages)
      : Math.max(1, Math.ceil(filteredTransactions.length / salesPageSize));
  const safeSalesPage = Math.min(salesPage, totalSalesPages);
  const paginatedSalesTransactions =
    isRemoteSales && remoteSalesState
      ? displayedSalesList
      : filteredTransactions.slice((safeSalesPage - 1) * salesPageSize, safeSalesPage * salesPageSize);

  const visibleSalesPages = useMemo(() => {
    if (totalSalesPages <= 7) return Array.from({ length: totalSalesPages }, (_, i) => i + 1);
    const out: (number | 'ellipsis')[] = [1];
    const start = Math.max(2, safeSalesPage - 1);
    const end = Math.min(totalSalesPages - 1, safeSalesPage + 1);
    if (start > 2) out.push('ellipsis');
    for (let p = start; p <= end; p++) out.push(p);
    if (end < totalSalesPages - 1) out.push('ellipsis');
    out.push(totalSalesPages);
    return out;
  }, [safeSalesPage, totalSalesPages]);

  const useServerKpis =
    Boolean(scaleMeta?.isWindowed && remoteDashboardSummary) &&
    paymentFilter === 'All' &&
    !searchQuery.trim();

  const summaryCalculations = useMemo(
    () => ({
      grossSales: useServerKpis && remoteDashboardSummary ? remoteDashboardSummary.sales.grossSalesRevenue : metrics.kpis.grossSales,
      totalSales: useServerKpis && remoteDashboardSummary ? remoteDashboardSummary.sales.grossSalesRevenue : metrics.kpis.totalSales,
      discounts: metrics.kpis.totalDiscounts,
      totalReturns: useServerKpis && remoteDashboardSummary ? remoteDashboardSummary.sales.returnsTotal : metrics.kpis.salesReturns,
      netSales: useServerKpis && remoteDashboardSummary
        ? Math.max(0, remoteDashboardSummary.sales.grossSalesRevenue - remoteDashboardSummary.sales.returnsTotal)
        : metrics.kpis.netSales,
      cashSales: useServerKpis && remoteDashboardSummary ? remoteDashboardSummary.sales.cashSalesTotal : metrics.kpis.cashSales,
      netCash: metrics.kpis.netCash,
      cashRefunds: metrics.kpis.cashRefunds,
      cardSales: useServerKpis && remoteDashboardSummary ? remoteDashboardSummary.sales.cardSalesTotal : metrics.kpis.digitalSales,
      netCard: metrics.kpis.netDigital,
      cardRefunds: metrics.kpis.digitalRefunds,
      creditSales: useServerKpis && remoteDashboardSummary ? remoteDashboardSummary.sales.creditSalesTotal : metrics.kpis.creditSales,
      netCredit: metrics.kpis.netCredit,
      creditRefunds: metrics.kpis.creditRefunds,
      outstandingReceivables: metrics.kpis.outstandingCreditDue,
      numberOfInvoices: useServerKpis && remoteDashboardSummary ? remoteDashboardSummary.sales.totalInvoices : metrics.kpis.totalInvoices,
      totalItemsSold: metrics.kpis.totalItemsSold,
      actualGrossProfit:
        useServerKpis && remoteDashboardSummary && remoteDashboardSummary.sales.totalProfit !== null
          ? remoteDashboardSummary.sales.totalProfit
          : metrics.kpis.actualGrossProfit,
      totalCogs: metrics.kpis.totalCogs,
      hasCompleteCostData: metrics.kpis.hasCompleteCostData,
    }),
    [metrics, useServerKpis, remoteDashboardSummary]
  );

  // Table Column Totals
  const tableTotals = useMemo(() => {
    let totalGross = 0;
    let totalDiscount = 0;
    let totalTax = 0;
    let totalGrand = 0;
    let totalPaid = 0;
    let totalBalance = 0;
    let totalProfit = 0;
    let totalItems = 0;
    const uniqueCustomers = new Set<string>();

    filteredTransactions.forEach((tx) => {
      const invMeta = metrics.perInvoice[tx.invoiceNumber];
      totalGross += invMeta ? invMeta.grossTotal : tx.subtotal || tx.grandTotal;
      totalDiscount += invMeta ? invMeta.discount : tx.discount || 0;
      totalTax += invMeta ? invMeta.tax : tx.taxAmount || 0;
      totalGrand += invMeta ? invMeta.grandTotal : tx.grandTotal;
      totalPaid += invMeta ? invMeta.paidAmount : tx.paymentMethod === 'credit' ? tx.cashTendered || 0 : tx.grandTotal;
      totalBalance += invMeta ? invMeta.remainingCredit : 0;
      totalProfit += invMeta ? invMeta.profit : 0;
      totalItems += invMeta ? invMeta.itemCount : 0;

      if (tx.customerName) {
        uniqueCustomers.add(tx.customerName.toLowerCase().trim());
      } else {
        uniqueCustomers.add('pos cash sales');
      }
    });

    return {
      totalGross,
      totalDiscount,
      totalTax,
      totalGrand,
      totalPaid,
      totalBalance,
      totalProfit,
      totalItems,
      customerCount: uniqueCustomers.size,
    };
  }, [filteredTransactions, metrics.perInvoice]);

  // Export to Excel / CSV
  const handleExportExcel = () => {
    if (filteredTransactions.length === 0) {
      setInlineNotice('No sales records to export for this date range.');
      setTimeout(() => setInlineNotice(null), 3000);
      return;
    }

    const headers = [
      'Date',
      'Invoice No',
      'Customer Name',
      'Items',
      'Total',
      'Discount',
      'VAT/Tax',
      'Grand Total',
      'Paid',
      'Credit Due',
      ...(canViewCostAndProfit ? ['Est. Profit'] : []),
      'Payment Method',
      'Status',
    ];

    const rows = filteredTransactions.map((tx) => {
      const invMeta = metrics.perInvoice[tx.invoiceNumber];
      const paid = invMeta ? invMeta.paidAmount : tx.paymentMethod === 'credit' ? tx.cashTendered || 0 : tx.grandTotal;
      const balance = invMeta ? invMeta.remainingCredit : Math.max(0, tx.grandTotal - paid);
      const itemCount = invMeta ? invMeta.itemCount : tx.items?.reduce((s, it) => s + (it.quantity || 1), 0) || 0;
      const status = balance === 0 ? 'Paid' : paid > 0 ? 'Partial' : 'Unpaid';
      const cols = [
        `"${String(tx.dateTime || '').replace(/"/g, '""')}"`,
        tx.invoiceNumber,
        `"${(tx.customerName || 'POS Cash Sales').replace(/"/g, '""')}"`,
        String(itemCount),
        (tx.subtotal || tx.grandTotal).toFixed(2),
        (tx.discount || 0).toFixed(2),
        (tx.taxAmount || 0).toFixed(2),
        tx.grandTotal.toFixed(2),
        paid.toFixed(2),
        balance.toFixed(2),
      ];
      if (canViewCostAndProfit) {
        cols.push((invMeta?.profit || 0).toFixed(2));
      }
      cols.push(tx.paymentMethod.toUpperCase(), status);
      return cols.join(',');
    });

    const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `Waqas_Mart_Sale_Summary_${fromDate}_to_${toDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  // Date-filtered Purchases & Expenses for Purchase and Profit & Loss Reports
  const filteredPurchases = useMemo(() => {
    if (isRemotePurchases && remotePurchasesState) {
      return remotePurchasesState.items;
    }
    return purchases.filter((p) => {
      const raw = p.purchaseDate || '';
      const iso = raw.includes('/')
        ? (() => {
            const pts = raw.split('/');
            return pts.length === 3 ? `${pts[2]}-${pts[1].padStart(2, '0')}-${pts[0].padStart(2, '0')}` : raw;
          })()
        : raw.split('T')[0];
      if (iso) {
        if (fromDate && iso < fromDate) return false;
        if (toDate && iso > toDate) return false;
      }
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchInv = (p.purchaseInvoiceNo || '').toLowerCase().includes(q);
        const matchSup = (p.supplierName || '').toLowerCase().includes(q);
        const matchSupInv = (p.supplierInvoiceNo || '').toLowerCase().includes(q);
        return matchInv || matchSup || matchSupInv;
      }
      return true;
    });
  }, [isRemotePurchases, remotePurchasesState, purchases, fromDate, toDate, searchQuery]);

  const totalPurchasesCount =
    isRemotePurchases && remotePurchasesState ? remotePurchasesState.totalCount : filteredPurchases.length;
  const totalPurchasePages =
    isRemotePurchases && remotePurchasesState
      ? Math.max(1, remotePurchasesState.totalPages)
      : Math.max(1, Math.ceil(filteredPurchases.length / purchasePageSize));
  const safePurchasePage = Math.min(purchasePage, totalPurchasePages);
  const paginatedPurchases =
    isRemotePurchases && remotePurchasesState
      ? filteredPurchases
      : filteredPurchases.slice((safePurchasePage - 1) * purchasePageSize, safePurchasePage * purchasePageSize);

  const filteredExpenses = useMemo(() => {
    return expenses.filter((e) => {
      const raw = e.date || '';
      const iso = raw.includes('/')
        ? (() => {
            const pts = raw.split('/');
            return pts.length === 3 ? `${pts[2]}-${pts[1].padStart(2, '0')}-${pts[0].padStart(2, '0')}` : raw;
          })()
        : raw.split('T')[0];
      if (iso) {
        if (fromDate && iso < fromDate) return false;
        if (toDate && iso > toDate) return false;
      }
      return true;
    });
  }, [expenses, fromDate, toDate]);

  const profitLossSummary = useMemo(() => {
    let totalCogs = 0;
    filteredTransactions.forEach((tx) => {
      tx.items?.forEach((it) => {
        const unitCost = Number(it.product?.costPrice) || 0;
        totalCogs += unitCost * (Number(it.quantity) || 0);
      });
    });

    const totalPurchaseSpend = filteredPurchases.reduce((s, p) => s + (Number(p.grandTotal) || 0), 0);
    const totalPurchasePaid = filteredPurchases.reduce((s, p) => s + (Number(p.amountPaid) || 0), 0);
    const totalPurchaseDue = Math.max(0, totalPurchaseSpend - totalPurchasePaid);
    const totalExpensesAmount = filteredExpenses.reduce((s, e) => s + (Number(e.amount) || 0), 0);

    const grossProfit = summaryCalculations.netSales - totalCogs;
    const netProfit = grossProfit - totalExpensesAmount;
    const marginPct = summaryCalculations.netSales > 0
      ? (netProfit / summaryCalculations.netSales) * 100
      : 0;

    return {
      totalCogs,
      totalPurchaseSpend,
      totalPurchasePaid,
      totalPurchaseDue,
      totalExpensesAmount,
      grossProfit,
      netProfit,
      marginPct,
    };
  }, [filteredTransactions, filteredPurchases, filteredExpenses, summaryCalculations]);

  // Print Report Handler (Sales / Purchase / Profit & Loss / Stock Report)
  const handlePrintReport = async () => {
    setIsPrinting(true);
    setPrintFeedback(null);

    if (activeReportTab === 'stock') {
      const targetProducts = filteredStockReportItems.map((item) => item.product);
      const label = negativeStockOnlyFilter ? 'Negative Stock Only' : 'Inventory & Stock Report';
      const res = await printStockReport(targetProducts, label, branding);
      setPrintFeedback({ ok: res.ok, text: res.message });
      setIsPrinting(false);
      return;
    }

    const titleMap: Record<'sales' | 'purchase' | 'profit', string> = {
      sales: `Sales Report (${activeQuickFilter})`,
      purchase: `Purchase Report (${activeQuickFilter})`,
      profit: `Profit & Loss Report (${activeQuickFilter})`,
    };

    const res = await printSalesProfitReport(
      {
        reportTitle: titleMap[activeReportTab],
        dateLabel: `${fromDate} to ${toDate}`,
        totalRevenue: summaryCalculations.netSales,
        totalCogs: canViewCostAndProfit ? profitLossSummary.totalCogs : 0,
        grossProfit: canViewCostAndProfit ? profitLossSummary.grossProfit : 0,
        netProfit: canViewCostAndProfit ? profitLossSummary.netProfit : 0,
        totalRefunds: summaryCalculations.totalReturns,
        totalPurchaseSpend: canViewCostAndProfit ? profitLossSummary.totalPurchaseSpend : 0,
        transactions: filteredTransactions,
        purchases: canViewCostAndProfit ? filteredPurchases : [],
      },
      branding
    );

    setPrintFeedback({ ok: res.ok, text: res.message });
    setIsPrinting(false);
  };

  // Print Specific Invoice
  const handlePrintSelectedInvoice = () => {
    if (!selectedInvoiceId) {
      if (filteredTransactions.length > 0) {
        onSelectInvoiceToPrint(filteredTransactions[0]);
      } else {
        setInlineNotice('Please select an invoice from the table to print.');
        setTimeout(() => setInlineNotice(null), 3000);
      }
      return;
    }
    const match = filteredTransactions.find((tx) => tx.invoiceNumber === selectedInvoiceId);
    if (match) {
      onSelectInvoiceToPrint(match);
    }
  };

  return (
    <div className="flex-1 min-h-full w-full bg-[#f8fafc] text-slate-800 flex flex-col font-sans">
      <FullScreenPageHeader
        title="Sale Summary & Analytics"
        subtitle="فروخت کی روزانہ، ماہانہ اور سالانہ رپورٹس اور منافع کا ریکارڈ"
        icon={<TrendingUp className="w-5 h-5 text-emerald-600" />}
        onBack={onBack}
        onBackToHome={onBackToHome}
        accentColor="emerald"
        actions={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handlePrintReport}
              disabled={isPrinting}
              className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-60 text-slate-700 font-bold text-xs rounded-xl flex items-center gap-1.5 transition-colors cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>{isPrinting ? 'Printing...' : 'Print Report'}</span>
            </button>
            <button
              onClick={handleExportExcel}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold text-xs rounded-xl flex items-center gap-1.5 shadow-sm transition-all cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>
          </div>
        }
      />

      {/* Sales Section Navigation Bar: 1. Sale Summary -> 2. New Sale -> 3. Old Sale */}
      <div
        data-testid="sales-section-flow-bar"
        className="w-full bg-white border-b border-slate-200 px-3 sm:px-6 py-2 flex flex-wrap items-center justify-between gap-2 shrink-0"
      >
        <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto max-w-full">
          <button
            type="button"
            onClick={() => setActiveReportTab('sales')}
            data-testid="sales-flow-summary-tab"
            className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-black text-xs flex items-center gap-1.5 shadow-xs whitespace-nowrap cursor-pointer"
          >
            <TrendingUp className="w-3.5 h-3.5" />
            <span>1. Sale Summary</span>
          </button>
          <span className="text-slate-300 font-bold text-xs">→</span>
          {canAccessNewSale && (
            <>
              <button
                type="button"
                onClick={() => onNavigate('New Sale POS')}
                data-testid="sales-flow-new-sale-btn"
                className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white border border-blue-200 font-bold text-xs flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
              >
                <ShoppingCart className="w-3.5 h-3.5" />
                <span>2. New Sale</span>
              </button>
              <span className="text-slate-300 font-bold text-xs">→</span>
            </>
          )}
          {canAccessOldSale && (
            <button
              type="button"
              onClick={() => onNavigate('Sale POS')}
              data-testid="sales-flow-old-sale-btn"
              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-800 text-slate-700 hover:text-white border border-slate-200 font-bold text-xs flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Clock className="w-3.5 h-3.5" />
              <span>3. Old Sale</span>
            </button>
          )}
        </div>
        <span className="hidden md:inline text-[11px] font-semibold text-slate-500">
          Sales Flow: Sale Summary → New Sale → Old Sale
        </span>
      </div>

      <div className="flex-1 min-h-0 flex flex-col p-3 sm:p-5 lg:p-6 w-full space-y-4 overflow-y-auto">
        {printFeedback && (
          <div
            className={`px-4 py-2.5 rounded-xl border text-xs font-bold flex items-center justify-between gap-2 ${
              printFeedback.ok
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : 'bg-red-50 border-red-200 text-red-700'
            }`}
          >
            <span>{printFeedback.text}</span>
            <button type="button" onClick={() => setPrintFeedback(null)} className="font-black cursor-pointer">×</button>
          </div>
        )}

        {inlineNotice && (
          <div className="px-4 py-2.5 bg-amber-50 border border-amber-200 text-amber-800 rounded-xl text-xs font-bold flex items-center justify-between shadow-xs">
            <span>{inlineNotice}</span>
            <button type="button" onClick={() => setInlineNotice(null)} className="text-amber-700 hover:text-amber-900 font-black ml-3 cursor-pointer">×</button>
          </div>
        )}
      {/* ============================================================== */}
      {/* 1. TOP HEADER WITH REAL-TIME TITLE & ADMIN PROFILE             */}
      {/* ============================================================== */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-2 border-b border-slate-200">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-md shadow-emerald-600/20">
            <TrendingUp className="w-6 h-6 stroke-[2.2]" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-black text-slate-900 tracking-tight">
              Sale Summary
            </h1>
            <p className="text-xs text-slate-500 font-medium">
              View your daily, monthly and yearly sales report
            </p>
          </div>
        </div>

        {/* Right Admin Widget */}
        <div className="flex items-center gap-4 text-xs">
          <div className="hidden md:flex items-center gap-2 bg-white px-3 py-1.5 rounded-xl border border-slate-200 text-slate-700 shadow-xs">
            <Calendar className="w-4 h-4 text-slate-400" />
            <div>
              <span className="font-bold block leading-none">
                {new Date().toLocaleDateString('en-GB')}
              </span>
              <span className="text-[10px] text-slate-400 leading-none">
                {new Date().toLocaleDateString('en-PK', { weekday: 'long' })}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2.5 bg-white px-3 py-1.5 rounded-xl border border-slate-200 shadow-xs">
            <div className="w-8 h-8 rounded-full bg-[#0284c7] text-white flex items-center justify-center font-bold">
              <User className="w-4 h-4" />
            </div>
            <div className="text-left">
              <span className="font-bold text-slate-900 block leading-tight">Admin</span>
              <span className="text-[10px] text-slate-400 block leading-tight">Administrator</span>
            </div>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
          </div>
        </div>
      </div>

      {/* WAQAS MART Dual Profile Cards (Software Owner & Mart Owner) */}
      <WaqasBrandingCard variant="banner" />

      {/* Report Switcher Tabs: Sales | Purchase | Profit & Loss | Stock */}
      <div className="grid grid-cols-2 sm:grid-cols-4 bg-slate-100 p-1.5 rounded-2xl border border-slate-200 shadow-xs gap-1.5">
        <button
          type="button"
          onClick={() => setActiveReportTab('sales')}
          className={`py-2.5 px-3 rounded-xl font-black text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            activeReportTab === 'sales'
              ? 'bg-[#005bb5] text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 bg-white/60'
          }`}
        >
          <TrendingUp className="w-4 h-4" />
          <span>Sales Reports</span>
        </button>
        <button
          type="button"
          onClick={() => setActiveReportTab('purchase')}
          className={`py-2.5 px-3 rounded-xl font-black text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            activeReportTab === 'purchase'
              ? 'bg-[#005bb5] text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 bg-white/60'
          }`}
        >
          <ShoppingCart className="w-4 h-4" />
          <span>Purchase Reports</span>
        </button>
        {canViewCostAndProfit && (
          <button
            type="button"
            onClick={() => setActiveReportTab('profit')}
            className={`py-2.5 px-3 rounded-xl font-black text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              activeReportTab === 'profit'
                ? 'bg-[#005bb5] text-white shadow-xs'
                : 'text-slate-600 hover:text-slate-900 bg-white/60'
            }`}
          >
            <DollarSign className="w-4 h-4" />
            <span>Profit & Loss</span>
          </button>
        )}
        <button
          type="button"
          onClick={() => setActiveReportTab('stock')}
          className={`py-2.5 px-3 rounded-xl font-black text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
            activeReportTab === 'stock'
              ? 'bg-[#005bb5] text-white shadow-xs'
              : 'text-slate-600 hover:text-slate-900 bg-white/60'
          }`}
        >
          <Package className="w-4 h-4" />
          <span>Stock Reports ({stockAggregateTotals.negativeCount})</span>
        </button>
      </div>

      {activeReportTab !== 'stock' && (
        <>
          {/* Shared Date Filters for Sales, Purchase & Profit Reports */}
          {/* ============================================================== */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200/90 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          {/* From Date */}
          <div className="flex-1 min-w-[140px] max-w-[200px]">
            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
              From Date
            </label>
            <AppDatePicker
              value={fromDate}
              onChange={(next) => {
                if (!next) return;
                setFromDate(next);
                setActiveQuickFilter('Custom');
              }}
              ariaLabel="From Date"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 hover:border-emerald-500"
            />
          </div>

          {/* To Date */}
          <div className="flex-1 min-w-[140px] max-w-[200px]">
            <label className="block text-[11px] font-bold text-slate-500 uppercase mb-1">
              To Date
            </label>
            <AppDatePicker
              value={toDate}
              onChange={(next) => {
                if (!next) return;
                setToDate(next);
                setActiveQuickFilter('Custom');
              }}
              ariaLabel="To Date"
              className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-800 hover:border-emerald-500"
            />
          </div>

          {/* Quick Date Buttons matching Screenshot 1 */}
          <div className="flex-1 flex flex-wrap items-center gap-1.5 pt-4">
            {(
              [
                'Today',
                'Yesterday',
                'Day Before',
                'This Week',
                'This Month',
                'Prev Month',
                'This Year',
                'Prev Year',
                'Custom',
              ] as QuickDateFilter[]
            ).map((filterName) => (
              <button
                key={filterName}
                type="button"
                onClick={() => handleQuickFilter(filterName)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  activeQuickFilter === filterName
                    ? 'bg-[#16a34a] text-white shadow-xs'
                    : 'bg-white hover:bg-slate-100 text-slate-600 border border-slate-200'
                }`}
              >
                {filterName}
              </button>
            ))}
          </div>
        </div>

        {/* Row 2: Search, Payment Method & Action Buttons */}
        <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 pt-2 border-t border-slate-100">
          {/* Search Bar */}
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              placeholder="Search Invoice No, Customer Name..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500"
            />
          </div>

          {/* Payment Method Selector */}
          <div className="w-48">
            <label className="block text-[10px] font-bold text-slate-400 uppercase mb-0.5">
              Payment Method
            </label>
            <select
              value={paymentFilter}
              onChange={(e) => setPaymentFilter(e.target.value as 'All' | 'Cash' | 'Card' | 'Digital' | 'Credit')}
              className="w-full px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 focus:outline-none focus:ring-2 focus:ring-emerald-500 cursor-pointer"
            >
              <option value="All">All</option>
              <option value="Cash">Cash (نقد)</option>
              <option value="Card">Card / POS</option>
              <option value="Digital">Digital Wallet</option>
              <option value="Credit">Credit / Udhaar</option>
            </select>
          </div>

          {/* 4 Action Buttons matching Screenshot 1 */}
          <div className="flex flex-wrap items-center gap-2 pt-2 lg:pt-0">
            {/* Refresh */}
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                handleQuickFilter(activeQuickFilter);
              }}
              className="px-3.5 py-2 bg-[#16a34a] hover:bg-[#15803d] text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center gap-1.5 cursor-pointer active:scale-95"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Refresh</span>
            </button>

            {/* Print */}
            <button
              type="button"
              onClick={handlePrintReport}
              className="px-3.5 py-2 bg-[#0284c7] hover:bg-[#0369a1] text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center gap-1.5 cursor-pointer active:scale-95"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print</span>
            </button>

            {/* Export Excel */}
            <button
              type="button"
              onClick={handleExportExcel}
              className="px-3.5 py-2 bg-[#059669] hover:bg-[#047857] text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center gap-1.5 cursor-pointer active:scale-95"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>Export Excel</span>
            </button>

            {/* Print Invoice */}
            <button
              type="button"
              onClick={handlePrintSelectedInvoice}
              className="px-3.5 py-2 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 font-bold text-xs rounded-xl shadow-xs transition-all flex items-center gap-1.5 cursor-pointer active:scale-95"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Print Invoice</span>
            </button>
          </div>
        </div>
      </div>

      {activeReportTab === 'purchase' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs">
              <span className="text-[11px] font-bold text-slate-500 uppercase block">Purchase Invoices</span>
              <span className="text-xl font-black text-slate-900">
                {(useServerKpis && remoteDashboardSummary
                  ? remoteDashboardSummary.purchases.totalInvoices
                  : totalPurchasesCount
                ).toLocaleString('en-PK')}
              </span>
            </div>
            <div className="bg-blue-50 p-3.5 rounded-2xl border border-blue-200 shadow-xs">
              <span className="text-[11px] font-bold text-blue-700 uppercase block">Total Purchase Spend</span>
              <span className="text-xl font-black text-blue-900">
                {formatRs(useServerKpis && remoteDashboardSummary ? remoteDashboardSummary.purchases.totalAmount : profitLossSummary.totalPurchaseSpend)}
              </span>
            </div>
            <div className="bg-emerald-50 p-3.5 rounded-2xl border border-emerald-200 shadow-xs">
              <span className="text-[11px] font-bold text-emerald-700 uppercase block">Total Paid to Suppliers</span>
              <span className="text-xl font-black text-emerald-800">
                {formatRs(useServerKpis && remoteDashboardSummary ? remoteDashboardSummary.purchases.paidAmount : profitLossSummary.totalPurchasePaid)}
              </span>
            </div>
            <div className="bg-red-50 p-3.5 rounded-2xl border border-red-200 shadow-xs">
              <span className="text-[11px] font-bold text-red-700 uppercase block">Purchase Balance Due</span>
              <span className="text-xl font-black text-red-700">
                {formatRs(useServerKpis && remoteDashboardSummary ? remoteDashboardSummary.purchases.payableBalance : profitLossSummary.totalPurchaseDue)}
              </span>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="overflow-x-auto max-h-[520px]">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-[#005bb5] text-white font-bold uppercase text-[11px] sticky top-0">
                  <tr>
                    <th className="py-3 px-3">Date</th>
                    <th className="py-3 px-3">Purchase Invoice #</th>
                    <th className="py-3 px-3">Supplier</th>
                    <th className="py-3 px-3 text-center">Items</th>
                    <th className="py-3 px-3 text-right">Grand Total</th>
                    <th className="py-3 px-3 text-right">Paid</th>
                    <th className="py-3 px-3 text-right">Due</th>
                    <th className="py-3 px-3 text-center">Method</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedPurchases.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-slate-400">
                        No purchase bills recorded for {fromDate} to {toDate}.
                      </td>
                    </tr>
                  ) : (
                    paginatedPurchases.map((pur) => {
                      const due = Math.max(0, (Number(pur.grandTotal) || 0) - (Number(pur.amountPaid) || 0));
                      return (
                        <tr key={pur.id || pur.purchaseInvoiceNo} className="hover:bg-slate-50">
                          <td className="py-2.5 px-3 font-mono text-slate-600">{pur.purchaseDate}</td>
                          <td className="py-2.5 px-3 font-mono font-bold text-blue-700">{pur.purchaseInvoiceNo}</td>
                          <td className="py-2.5 px-3 font-bold text-slate-900">{pur.supplierName || 'General Supplier'}</td>
                          <td className="py-2.5 px-3 text-center">{pur.items?.length || 0}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-black text-slate-900">{formatRs(pur.grandTotal || 0)}</td>
                          <td className="py-2.5 px-3 text-right font-mono text-emerald-700 font-bold">{formatRs(pur.amountPaid || 0)}</td>
                          <td className="py-2.5 px-3 text-right font-mono text-red-600 font-bold">{formatRs(due)}</td>
                          <td className="py-2.5 px-3 text-center uppercase text-[10px] font-bold">{pur.paymentMethod}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            {totalPurchasePages > 1 && (
              <div className="p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                <span className="font-semibold">
                  Page {safePurchasePage} of {totalPurchasePages} ({totalPurchasesCount.toLocaleString('en-PK')} bills)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePurchasePage <= 1}
                    onClick={() => setPurchasePage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer flex items-center gap-1 font-bold"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Prev</span>
                  </button>
                  <button
                    type="button"
                    disabled={safePurchasePage >= totalPurchasePages}
                    onClick={() => setPurchasePage((p) => Math.min(totalPurchasePages, p + 1))}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer flex items-center gap-1 font-bold"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {canViewCostAndProfit && activeReportTab === 'profit' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <div className="bg-blue-50 border border-blue-200 rounded-2xl p-4 shadow-xs">
              <span className="text-[11px] font-bold text-blue-800 uppercase block">Net Sales Revenue</span>
              <span className="text-xl font-black text-blue-950">{formatRs(summaryCalculations.netSales)}</span>
            </div>
            <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 shadow-xs">
              <span className="text-[11px] font-bold text-slate-600 uppercase block">Cost of Goods Sold (COGS)</span>
              <span className="text-xl font-black text-slate-900">{formatRs(profitLossSummary.totalCogs)}</span>
            </div>
            <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 shadow-xs">
              <span className="text-[11px] font-bold text-emerald-800 uppercase block">Gross Profit</span>
              <span className="text-xl font-black text-emerald-800">{formatRs(profitLossSummary.grossProfit)}</span>
            </div>
            <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 shadow-xs">
              <span className="text-[11px] font-bold text-rose-800 uppercase block">Operating Expenses</span>
              <span className="text-xl font-black text-rose-700">{formatRs(profitLossSummary.totalExpensesAmount)}</span>
            </div>
            <div className={`rounded-2xl p-4 shadow-sm border ${profitLossSummary.netProfit >= 0 ? 'bg-emerald-700 text-white border-emerald-800' : 'bg-red-700 text-white border-red-800'}`}>
              <span className="text-[11px] font-bold uppercase block opacity-90">
                Net {profitLossSummary.netProfit >= 0 ? 'Profit' : 'Loss'} ({profitLossSummary.marginPct.toFixed(1)}%)
              </span>
              <span className="text-xl font-black">{formatRs(profitLossSummary.netProfit)}</span>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 space-y-2.5 text-xs">
            <h3 className="font-black text-sm text-slate-900">Income Statement Summary ({fromDate} to {toDate})</h3>
            <div className="flex justify-between py-1.5 border-b border-slate-100">
              <span className="text-slate-600 font-semibold">Gross Sales ({summaryCalculations.numberOfInvoices} invoices)</span>
              <span className="font-mono font-bold text-slate-900">{formatRs(summaryCalculations.grossSales)}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-100">
              <span className="text-slate-600 font-semibold">Less: Discounts & Sale Returns</span>
              <span className="font-mono font-bold text-amber-700">- {formatRs(summaryCalculations.discounts + summaryCalculations.totalReturns)}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-100">
              <span className="text-slate-600 font-semibold">Less: Cost of Goods Sold (Purchase Cost Basis)</span>
              <span className="font-mono font-bold text-slate-800">- {formatRs(profitLossSummary.totalCogs)}</span>
            </div>
            <div className="flex justify-between py-1.5 border-b border-slate-100">
              <span className="text-slate-600 font-semibold">Less: Operating Expenses ({filteredExpenses.length} entries)</span>
              <span className="font-mono font-bold text-rose-700">- {formatRs(profitLossSummary.totalExpensesAmount)}</span>
            </div>
            <div className="flex justify-between pt-2 font-black text-sm">
              <span className="text-slate-900">Net Profit / Loss</span>
              <span className={profitLossSummary.netProfit >= 0 ? 'text-emerald-700 font-mono' : 'text-red-700 font-mono'}>
                {formatRs(profitLossSummary.netProfit)}
              </span>
            </div>
          </div>
        </div>
      )}

      {activeReportTab === 'sales' && (
        <>
          {/* ============================================================== */}
          {/* 3. 10 CLICKABLE SUMMARY KPI CARDS                              */}
          {/* ============================================================== */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
            {/* 1. Total Sales (Gross) */}
            <button
              type="button"
              onClick={() => setPaymentFilter('All')}
              className={`text-left bg-white border rounded-xl p-3.5 flex items-center gap-3 shadow-xs transition-all cursor-pointer ${
                paymentFilter === 'All'
                  ? 'border-emerald-400 ring-2 ring-emerald-500/15'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <ShoppingCart className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-bold text-slate-500 uppercase block truncate">
                  Total Sales (Gross)
                </span>
                <span className="text-base sm:text-lg font-black text-slate-900 tabular-nums whitespace-nowrap">
                  {formatRs(summaryCalculations.grossSales)}
                </span>
              </div>
            </button>

            {/* 2. Cash Sales */}
            <button
              type="button"
              onClick={() => setPaymentFilter((p) => (p === 'Cash' ? 'All' : 'Cash'))}
              className={`text-left bg-white border rounded-xl p-3.5 flex items-center gap-3 shadow-xs transition-all cursor-pointer ${
                paymentFilter === 'Cash'
                  ? 'border-teal-500 ring-2 ring-teal-500/15'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="w-10 h-10 rounded-xl bg-teal-600 text-white flex items-center justify-center shrink-0">
                <Banknote className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-bold text-slate-500 uppercase block truncate">
                  Cash Sales (نقد)
                </span>
                <span className="text-base sm:text-lg font-black text-slate-900 tabular-nums whitespace-nowrap">
                  {formatRs(summaryCalculations.cashSales)}
                </span>
              </div>
            </button>

            {/* 3. Digital Sales */}
            <button
              type="button"
              onClick={() => setPaymentFilter((p) => (p === 'Digital' ? 'All' : 'Digital'))}
              className={`text-left bg-white border rounded-xl p-3.5 flex items-center gap-3 shadow-xs transition-all cursor-pointer ${
                paymentFilter === 'Digital' || paymentFilter === 'Card'
                  ? 'border-purple-500 ring-2 ring-purple-500/15'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="w-10 h-10 rounded-xl bg-purple-600 text-white flex items-center justify-center shrink-0">
                <CreditCard className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-bold text-slate-500 uppercase block truncate">
                  Digital / Card Sales
                </span>
                <span className="text-base sm:text-lg font-black text-slate-900 tabular-nums whitespace-nowrap">
                  {formatRs(summaryCalculations.cardSales)}
                </span>
              </div>
            </button>

            {/* 4. Credit Sales */}
            <button
              type="button"
              onClick={() => setPaymentFilter((p) => (p === 'Credit' ? 'All' : 'Credit'))}
              className={`text-left bg-white border rounded-xl p-3.5 flex items-center gap-3 shadow-xs transition-all cursor-pointer ${
                paymentFilter === 'Credit'
                  ? 'border-orange-500 ring-2 ring-orange-500/15'
                  : 'border-slate-200 hover:border-slate-300'
              }`}
            >
              <div className="w-10 h-10 rounded-xl bg-orange-500 text-white flex items-center justify-center shrink-0">
                <BookOpen className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-bold text-slate-500 uppercase block truncate">
                  Credit Sales (ادھار)
                </span>
                <span className="text-base sm:text-lg font-black text-slate-900 tabular-nums whitespace-nowrap">
                  {formatRs(summaryCalculations.creditSales)}
                </span>
                {summaryCalculations.outstandingReceivables > 0 && (
                  <span className="text-[10px] font-bold text-orange-700 block tabular-nums">
                    Due: {formatRs(summaryCalculations.outstandingReceivables)}
                  </span>
                )}
              </div>
            </button>

            {/* 5. Total Discounts */}
            <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex items-center gap-3 shadow-xs">
              <div className="w-10 h-10 rounded-xl bg-rose-500 text-white flex items-center justify-center shrink-0">
                <Percent className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-bold text-slate-500 uppercase block truncate">
                  Total Discounts
                </span>
                <span className="text-base sm:text-lg font-black text-slate-900 tabular-nums whitespace-nowrap">
                  {formatRs(summaryCalculations.discounts)}
                </span>
              </div>
            </div>

            {/* 6. Total Invoices */}
            <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex items-center gap-3 shadow-xs">
              <div className="w-10 h-10 rounded-xl bg-sky-600 text-white flex items-center justify-center shrink-0">
                <FileText className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-bold text-slate-500 uppercase block truncate">
                  Total Invoices (بلز)
                </span>
                <span className="text-base sm:text-lg font-black text-slate-900 tabular-nums whitespace-nowrap">
                  {summaryCalculations.numberOfInvoices}
                </span>
              </div>
            </div>

            {/* 7. Total Items Sold */}
            <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex items-center gap-3 shadow-xs">
              <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0">
                <Package className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-bold text-slate-500 uppercase block truncate">
                  Total Items Sold
                </span>
                <span className="text-base sm:text-lg font-black text-slate-900 tabular-nums whitespace-nowrap">
                  {summaryCalculations.totalItemsSold} Units
                </span>
              </div>
            </div>

            {/* 8. Sales Returns */}
            <div className="bg-white border border-slate-200 rounded-xl p-3.5 flex items-center gap-3 shadow-xs">
              <div className="w-10 h-10 rounded-xl bg-amber-600 text-white flex items-center justify-center shrink-0">
                <RotateCcw className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-bold text-slate-500 uppercase block truncate">
                  Sales Returns (واپسی)
                </span>
                <span className="text-base sm:text-lg font-black text-amber-800 tabular-nums whitespace-nowrap">
                  {formatRs(summaryCalculations.totalReturns)}
                </span>
              </div>
            </div>

            {/* 9. Net Sales */}
            <div className="bg-white border border-blue-200 rounded-xl p-3.5 flex items-center gap-3 shadow-xs">
              <div className="w-10 h-10 rounded-xl bg-[#0284c7] text-white flex items-center justify-center shrink-0">
                <TrendingUp className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <span className="text-[11px] font-bold text-slate-500 uppercase block truncate">
                  Net Sales (خالص سیل)
                </span>
                <span className="text-base sm:text-lg font-black text-blue-900 tabular-nums whitespace-nowrap">
                  {formatRs(summaryCalculations.netSales)}
                </span>
              </div>
            </div>

            {/* 10. Gross Profit (Only when permitted) */}
            {canViewCostAndProfit && (
              <button
                type="button"
                onClick={() => setActiveReportTab('profit')}
                className="text-left bg-white border border-emerald-200 hover:border-emerald-400 rounded-xl p-3.5 flex items-center gap-3 shadow-xs transition-all cursor-pointer"
              >
                <div className="w-10 h-10 rounded-xl bg-emerald-700 text-white flex items-center justify-center shrink-0">
                  <DollarSign className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <span className="text-[11px] font-bold text-slate-500 uppercase block truncate">
                    Gross Profit (منافع)
                  </span>
                  <span
                    className={`text-base sm:text-lg font-black tabular-nums whitespace-nowrap ${
                      summaryCalculations.actualGrossProfit >= 0 ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {formatRs(summaryCalculations.actualGrossProfit)}
                  </span>
                  {!summaryCalculations.hasCompleteCostData && filteredTransactions.length > 0 && (
                    <span className="text-[10px] text-amber-700 font-semibold block truncate">
                      Partial cost data
                    </span>
                  )}
                </div>
              </button>
            )}
          </div>

          {/* ============================================================== */}
          {/* 3B. REAL-TIME SALES ANALYSIS CHARTS                            */}
          {/* ============================================================== */}
          {(() => {
            const activeSeries =
              chartPeriod === 'daily'
                ? metrics.dailySeries
                : chartPeriod === 'weekly'
                ? metrics.weeklySeries
                : metrics.monthlySeries;
            const maxSeriesSales = Math.max(1, ...activeSeries.map((pt) => pt.totalSales));
            const mixTotal = metrics.paymentMix.total || 1;
            const cashPct = (metrics.paymentMix.cash / mixTotal) * 100;
            const digitalPct = (metrics.paymentMix.digital / mixTotal) * 100;
            const creditPct = (metrics.paymentMix.credit / mixTotal) * 100;
            const maxProductRev = Math.max(1, ...metrics.topProducts.map((tp) => tp.revenue));

            return (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-3" data-testid="sale-summary-charts">
                {/* Chart 1: Daily / Weekly / Monthly Revenue Trend */}
                <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-col justify-between">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                    <div className="flex items-center gap-2">
                      <BarChart3 className="w-4 h-4 text-emerald-600" />
                      <div>
                        <h3 className="text-xs font-black text-slate-900 uppercase tracking-wide">
                          Sales Trend ({chartPeriod})
                        </h3>
                        <p className="text-[10px] text-slate-500">Live sales totals from recorded invoices</p>
                      </div>
                    </div>
                    <div className="flex items-center bg-slate-100 p-0.5 rounded-lg border border-slate-200 text-[11px] font-bold">
                      {(['daily', 'weekly', 'monthly'] as const).map((period) => (
                        <button
                          key={period}
                          type="button"
                          onClick={() => setChartPeriod(period)}
                          className={`px-2 py-1 rounded-md capitalize cursor-pointer transition-colors ${
                            chartPeriod === period
                              ? 'bg-white text-emerald-700 shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          {period}
                        </button>
                      ))}
                    </div>
                  </div>

                  {activeSeries.length === 0 ? (
                    <div className="h-36 flex items-center justify-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
                      No sales trend data for selected filter.
                    </div>
                  ) : (
                    <div className="h-40 flex items-end gap-1.5 pt-4 overflow-x-auto pb-1">
                      {activeSeries.map((pt) => {
                        const heightPct = Math.max(10, Math.round((pt.totalSales / maxSeriesSales) * 100));
                        return (
                          <div
                            key={pt.key}
                            title={`${pt.label}: ${formatRs(pt.totalSales)} (${pt.invoices} inv)`}
                            className="flex-1 min-w-[28px] h-full flex flex-col items-center justify-end gap-1 group"
                          >
                            <span className="text-[9px] font-mono font-bold text-slate-600 tabular-nums truncate max-w-full">
                              {pt.totalSales >= 1000 ? `${(pt.totalSales / 1000).toFixed(1)}k` : Math.round(pt.totalSales)}
                            </span>
                            <div className="w-full max-w-[28px] flex-1 flex items-end">
                              <div
                                style={{ height: `${heightPct}%` }}
                                className="w-full rounded-t-md bg-emerald-600 group-hover:bg-emerald-500 transition-all"
                              />
                            </div>
                            <span className="text-[9px] font-semibold text-slate-500 whitespace-nowrap">
                              {pt.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Chart 2: Cash vs Digital vs Credit Breakdown */}
                <div className="lg:col-span-3 bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-col justify-between">
                  <div className="flex items-center gap-2 mb-3">
                    <PieChart className="w-4 h-4 text-blue-600" />
                    <div>
                      <h3 className="text-xs font-black text-slate-900 uppercase tracking-wide">
                        Payment Mix
                      </h3>
                      <p className="text-[10px] text-slate-500">Cash vs Digital vs Credit</p>
                    </div>
                  </div>

                  {metrics.paymentMix.total <= 0 ? (
                    <div className="h-36 flex items-center justify-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
                      No payment data recorded.
                    </div>
                  ) : (
                    <div className="space-y-3 my-auto">
                      {/* Stacked proportional bar */}
                      <div className="h-3.5 w-full rounded-full overflow-hidden bg-slate-100 flex">
                        {cashPct > 0 && <div style={{ width: `${cashPct}%` }} className="bg-teal-600 h-full" />}
                        {digitalPct > 0 && <div style={{ width: `${digitalPct}%` }} className="bg-purple-600 h-full" />}
                        {creditPct > 0 && <div style={{ width: `${creditPct}%` }} className="bg-orange-500 h-full" />}
                      </div>

                      <div className="space-y-2 text-xs">
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-2 font-semibold text-slate-700">
                            <span className="w-2.5 h-2.5 rounded-xs bg-teal-600 shrink-0" />
                            <span>Cash</span>
                          </span>
                          <span className="font-mono font-bold text-slate-900 tabular-nums">
                            {formatRs(metrics.paymentMix.cash)} ({cashPct.toFixed(0)}%)
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-2 font-semibold text-slate-700">
                            <span className="w-2.5 h-2.5 rounded-xs bg-purple-600 shrink-0" />
                            <span>Digital / Card</span>
                          </span>
                          <span className="font-mono font-bold text-slate-900 tabular-nums">
                            {formatRs(metrics.paymentMix.digital)} ({digitalPct.toFixed(0)}%)
                          </span>
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="flex items-center gap-2 font-semibold text-slate-700">
                            <span className="w-2.5 h-2.5 rounded-xs bg-orange-500 shrink-0" />
                            <span>Credit / Udhaar</span>
                          </span>
                          <span className="font-mono font-bold text-slate-900 tabular-nums">
                            {formatRs(metrics.paymentMix.credit)} ({creditPct.toFixed(0)}%)
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Chart 3: Top Selling Products */}
                <div className="lg:col-span-4 bg-white border border-slate-200 rounded-2xl p-4 shadow-xs flex flex-col justify-between">
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <Package className="w-4 h-4 text-indigo-600" />
                      <div>
                        <h3 className="text-xs font-black text-slate-900 uppercase tracking-wide">
                          Top Selling Products
                        </h3>
                        <p className="text-[10px] text-slate-500">Ranked by real invoice revenue</p>
                      </div>
                    </div>
                    <span className="text-[11px] font-bold text-slate-500">
                      {metrics.topProducts.length} items
                    </span>
                  </div>

                  {metrics.topProducts.length === 0 ? (
                    <div className="h-36 flex items-center justify-center text-xs text-slate-400 border border-dashed border-slate-200 rounded-xl">
                      No sold items in this range.
                    </div>
                  ) : (
                    <div className="space-y-2 max-h-40 overflow-y-auto pr-1">
                      {metrics.topProducts.slice(0, 6).map((tp) => {
                        const barW = Math.max(8, Math.round((tp.revenue / maxProductRev) * 100));
                        return (
                          <div key={tp.productId} className="space-y-0.5">
                            <div className="flex items-center justify-between text-[11px] gap-2">
                              <span className="font-bold text-slate-800 truncate">{tp.name}</span>
                              <span className="font-mono font-bold text-slate-700 whitespace-nowrap tabular-nums">
                                {tp.quantity}× · {formatRs(tp.revenue)}
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                              <div style={{ width: `${barW}%` }} className="h-full bg-indigo-600 rounded-full" />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </div>
            );
          })()}

          {/* ============================================================== */}
          {/* 4. CUSTOMER INVOICES (RESPONSIVE CARDS VIEW + SPREADSHEET VIEW) */}
          {/* ============================================================== */}
          <div className="space-y-3">
            {/* Section Header with View Toggle */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white p-3.5 rounded-2xl border border-slate-200/90 shadow-xs">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-50 text-[#0284c7] border border-blue-200 flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5 stroke-[2.2]" />
                </div>
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm sm:text-base font-black text-slate-900 tracking-tight">
                      Customer Sales Bills / کسٹمر بلز
                    </h2>
                    <span className="bg-[#0284c7] text-white text-[11px] font-black px-2.5 py-0.5 rounded-full shadow-xs">
                      {totalSalesCount.toLocaleString('en-PK')}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 font-medium">
                    Click any invoice to view full items breakdown, balance due &amp; print receipt
                  </p>
                </div>
              </div>

              {/* Page Size + View Mode Switcher Toggle */}
              <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
                <select
                  value={salesPageSize}
                  onChange={(e) => {
                    setSalesPageSize(Number(e.target.value));
                    setSalesPage(1);
                  }}
                  className="bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  <option value={25}>25 / page</option>
                  <option value={50}>50 / page</option>
                  <option value={100}>100 / page</option>
                </select>

                <div className="flex items-center bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs">
                  <button
                    type="button"
                    onClick={() => setViewMode('cards')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer ${
                      viewMode === 'cards'
                        ? 'bg-white text-[#0284c7] shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <LayoutGrid className="w-3.5 h-3.5" />
                    <span>Cards (کارڈز)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setViewMode('table')}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-bold transition-all cursor-pointer ${
                      viewMode === 'table'
                        ? 'bg-white text-[#0284c7] shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <List className="w-3.5 h-3.5" />
                    <span>Table (ٹیبل)</span>
                  </button>
                </div>
              </div>
            </div>

            {/* ------------------------------------------------------------ */}
            {/* OPTION A: CARDS VIEW                                         */}
            {/* ------------------------------------------------------------ */}
            {viewMode === 'cards' && (
              <div className="space-y-3">
                {paginatedSalesTransactions.length === 0 ? (
                  <div className="py-14 text-center text-slate-400 bg-white rounded-2xl border border-slate-200">
                    <FileText className="w-12 h-12 mx-auto text-slate-300 mb-2" />
                    <p className="text-sm font-bold text-slate-700">No customer bills found</p>
                    <p className="text-xs text-slate-400 mt-1 max-w-sm mx-auto">
                      Sales completed from Sale POS will appear here with full customer bill details.
                    </p>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                    {paginatedSalesTransactions.map((tx) => {
                      const invMeta = metrics.perInvoice[tx.invoiceNumber];
                      const paid = invMeta ? invMeta.paidAmount : tx.paymentMethod === 'credit' ? tx.cashTendered || 0 : tx.grandTotal;
                      const balance = invMeta ? invMeta.remainingCredit : Math.max(0, tx.grandTotal - paid);
                      const isSelected = selectedInvoiceId === tx.invoiceNumber;
                      const isExpanded = expandedInvoiceId === tx.invoiceNumber;
                      const totalItemsCount = invMeta ? invMeta.itemCount : tx.items?.reduce((sum, it) => sum + it.quantity, 0) || 0;

                      return (
                        <div
                          key={tx.invoiceNumber}
                          onClick={() => {
                            setSelectedInvoiceId(tx.invoiceNumber);
                            setInspectedInvoice(tx);
                          }}
                          className={`bg-white rounded-2xl border transition-all shadow-xs p-4 flex flex-col justify-between gap-3 cursor-pointer ${
                            isSelected
                              ? 'border-blue-500 ring-2 ring-blue-500/20'
                              : 'border-slate-200 hover:border-slate-300 hover:shadow-md'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2 border-b border-slate-100 pb-2.5">
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-sm font-black text-[#0284c7]">
                                  {tx.invoiceNumber}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider ${
                                    balance === 0
                                      ? 'bg-emerald-100 text-emerald-800'
                                      : paid > 0
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-red-100 text-red-800'
                                  }`}
                                >
                                  {balance === 0 ? 'Paid' : paid > 0 ? 'Partial' : 'Unpaid'}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 text-[11px] text-slate-400 font-mono mt-0.5">
                                <Clock className="w-3 h-3" />
                                <span>{tx.dateTime}</span>
                              </div>
                            </div>

                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-slate-100 text-slate-700 text-[11px] font-bold uppercase shrink-0">
                              {tx.paymentMethod === 'cash' && <Banknote className="w-3.5 h-3.5 text-emerald-600" />}
                              {(tx.paymentMethod === 'card' || tx.paymentMethod === 'digital') && (
                                <CreditCard className="w-3.5 h-3.5 text-blue-600" />
                              )}
                              {tx.paymentMethod === 'credit' && <BookOpen className="w-3.5 h-3.5 text-amber-600" />}
                              <span>{tx.paymentMethod}</span>
                            </span>
                          </div>

                          <div className="flex items-center justify-between text-xs">
                            <div className="flex items-center gap-1.5 text-slate-700">
                              <User className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                              <span className="font-bold text-slate-900 truncate max-w-[200px]">
                                {tx.customerName || 'POS Cash Sales'}
                              </span>
                            </div>
                            <span className="text-[11px] text-slate-600 font-semibold bg-slate-50 px-2 py-0.5 rounded-md border border-slate-200 tabular-nums">
                              {totalItemsCount} {totalItemsCount === 1 ? 'item' : 'items'}
                            </span>
                          </div>

                          <div className="bg-slate-50 rounded-xl p-3 border border-slate-200/80 flex items-center justify-between">
                            <div>
                              <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">
                                Total Net Bill
                              </span>
                              <span className="text-lg font-black text-slate-900 tabular-nums">
                                {formatRs(tx.grandTotal)}
                              </span>
                            </div>

                            <div className="text-right tabular-nums">
                              <div className="text-xs font-bold text-emerald-700">
                                Paid: {formatRs(paid)}
                              </div>
                              {balance > 0 ? (
                                <div className="text-xs font-black text-red-600 mt-0.5">
                                  Credit Due: {formatRs(balance)}
                                </div>
                              ) : canViewCostAndProfit && invMeta?.hasCostData ? (
                                <div className="text-[11px] font-bold text-emerald-700 mt-0.5">
                                  Profit: {formatRs(invMeta.profit)}
                                </div>
                              ) : (
                                <div className="text-[10px] text-slate-400 mt-0.5">
                                  Change: {formatRs(tx.changeDue || 0)}
                                </div>
                              )}
                            </div>
                          </div>

                          {tx.items && tx.items.length > 0 && (
                            <div>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setExpandedInvoiceId(isExpanded ? null : tx.invoiceNumber);
                                }}
                                className="w-full flex items-center justify-between text-[11px] font-bold text-blue-700 py-1 hover:text-blue-900 cursor-pointer"
                              >
                                <span>{isExpanded ? 'Hide Items (اشیاء چھپائیں)' : 'Quick Items Preview'}</span>
                                {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                              </button>

                              {isExpanded && (
                                <div className="mt-1.5 p-2.5 bg-slate-100/80 rounded-xl text-xs space-y-1.5 border border-slate-200/60 max-h-40 overflow-y-auto">
                                  {tx.items.map((it, idx) => (
                                    <div key={idx} className="flex items-center justify-between text-[11px]">
                                      <span className="font-medium text-slate-800 truncate flex-1 pr-2">
                                        {it.product.name} × {it.quantity}
                                      </span>
                                      <span className="font-mono font-bold text-slate-700 shrink-0 tabular-nums">
                                        Rs. {(it.product.price * it.quantity).toFixed(0)}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          )}

                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedInvoiceId(tx.invoiceNumber);
                                setInspectedInvoice(tx);
                              }}
                              className="py-2 px-3 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Details</span>
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setSelectedInvoiceId(tx.invoiceNumber);
                                onSelectInvoiceToPrint(tx);
                              }}
                              className="py-2 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-xs cursor-pointer transition-colors"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              <span>Print</span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* ------------------------------------------------------------ */}
            {/* OPTION B: TABLE VIEW                                         */}
            {/* ------------------------------------------------------------ */}
            {viewMode === 'table' && (
              <div className="bg-white border border-slate-200 rounded-2xl shadow-xs overflow-hidden">
                <div className="sm:hidden px-3 py-1.5 bg-blue-50 text-blue-800 text-[11px] font-semibold flex items-center justify-between border-b border-blue-100">
                  <span>👉 تمام کالمز دیکھنے کیلئے دائیں طرف اسکرول کریں</span>
                  <span className="text-[10px] font-mono text-blue-600">Scroll sideways</span>
                </div>

                <div className="overflow-x-auto max-h-[500px]">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead className="sticky top-0 bg-[#f8fafc] text-slate-600 font-bold border-b border-slate-200 text-[11px] uppercase tracking-wider z-10 whitespace-nowrap">
                      <tr>
                        <th className="py-3 px-3.5">Date</th>
                        <th className="py-3 px-3">Invoice No</th>
                        <th className="py-3 px-3.5">Customer Name</th>
                        <th className="py-3 px-3 text-center">Items</th>
                        <th className="py-3 px-3 text-right">Total</th>
                        <th className="py-3 px-3 text-right">Discount</th>
                        <th className="py-3 px-3 text-right">Grand Total</th>
                        <th className="py-3 px-3 text-right">Paid</th>
                        <th className="py-3 px-3 text-right">Credit Due</th>
                        {canViewCostAndProfit && <th className="py-3 px-3 text-right">Profit</th>}
                        <th className="py-3 px-3 text-center">Method</th>
                        <th className="py-3 px-3 text-center">Action</th>
                      </tr>
                    </thead>

                    <tbody className="divide-y divide-slate-100">
                      {paginatedSalesTransactions.length === 0 ? (
                        <tr>
                          <td colSpan={canViewCostAndProfit ? 12 : 11} className="py-12 text-center text-slate-400">
                            <FileText className="w-10 h-10 mx-auto text-slate-300 mb-2" />
                            <p className="text-sm font-semibold text-slate-600">No sales transactions found</p>
                            <p className="text-xs text-slate-400 mt-0.5">
                              Completed sales from Sale POS will appear here automatically.
                            </p>
                          </td>
                        </tr>
                      ) : (
                        paginatedSalesTransactions.map((tx) => {
                          const invMeta = metrics.perInvoice[tx.invoiceNumber];
                          const paid = invMeta ? invMeta.paidAmount : tx.paymentMethod === 'credit' ? tx.cashTendered || 0 : tx.grandTotal;
                          const balance = invMeta ? invMeta.remainingCredit : Math.max(0, tx.grandTotal - paid);
                          const itemCount = invMeta ? invMeta.itemCount : 0;
                          const isSelected = selectedInvoiceId === tx.invoiceNumber;

                          return (
                            <tr
                              key={tx.invoiceNumber}
                              onClick={() => {
                                setSelectedInvoiceId(tx.invoiceNumber);
                                setInspectedInvoice(tx);
                              }}
                              className={`transition-colors cursor-pointer text-slate-700 ${
                                isSelected ? 'bg-blue-50/80 font-semibold' : 'hover:bg-slate-50'
                              }`}
                            >
                              <td className="py-2.5 px-3.5 text-slate-500 font-mono text-[11px] whitespace-nowrap">
                                {parseDateToIso(tx.dateTime) || tx.dateTime.split(',')[0]}
                              </td>
                              <td className="py-2.5 px-3 font-mono font-bold text-[#0284c7] whitespace-nowrap">
                                {tx.invoiceNumber}
                              </td>
                              <td className="py-2.5 px-3.5 font-medium whitespace-nowrap">
                                {tx.customerName || 'POS Cash Sales'}
                              </td>
                              <td className="py-2.5 px-3 text-center tabular-nums font-semibold">
                                {itemCount}
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums">
                                {(tx.subtotal || tx.grandTotal).toFixed(2)}
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums text-slate-500">
                                {(tx.discount || 0).toFixed(2)}
                              </td>
                              <td className="py-2.5 px-3 text-right font-bold text-slate-900 tabular-nums">
                                {tx.grandTotal.toFixed(2)}
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-emerald-700">
                                {paid.toFixed(2)}
                              </td>
                              <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-red-600">
                                {balance.toFixed(2)}
                              </td>
                              {canViewCostAndProfit && (
                                <td className="py-2.5 px-3 text-right tabular-nums font-semibold text-emerald-700">
                                  {invMeta?.hasCostData ? invMeta.profit.toFixed(0) : '—'}
                                </td>
                              )}
                              <td className="py-2.5 px-3 text-center uppercase font-bold text-[10px] text-slate-600 whitespace-nowrap">
                                {tx.paymentMethod}
                              </td>
                              <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedInvoiceId(tx.invoiceNumber);
                                      setInspectedInvoice(tx);
                                    }}
                                    className="px-2 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
                                    title="View Full Invoice Details"
                                  >
                                    <Eye className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setSelectedInvoiceId(tx.invoiceNumber);
                                      onSelectInvoiceToPrint(tx);
                                    }}
                                    className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[10px] font-bold inline-flex items-center gap-1 shadow-xs cursor-pointer"
                                    title="Print Receipt"
                                  >
                                    <Printer className="w-3 h-3" />
                                    <span>Print</span>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>

                    {filteredTransactions.length > 0 && (
                      <tfoot className="bg-[#eff6ff] text-slate-900 font-black border-t-2 border-blue-200 text-xs">
                        <tr>
                          <td className="py-3 px-3.5 uppercase tracking-wider text-blue-900 font-black">TOTAL</td>
                          <td className="py-3 px-3"></td>
                          <td className="py-3 px-3.5"></td>
                          <td className="py-3 px-3 text-center tabular-nums text-blue-900">
                            {tableTotals.totalItems}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums text-blue-900">
                            {tableTotals.totalGross.toFixed(0)}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums text-blue-900">
                            {tableTotals.totalDiscount.toFixed(0)}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums text-blue-950 text-sm">
                            {tableTotals.totalGrand.toFixed(0)}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums text-emerald-800">
                            {tableTotals.totalPaid.toFixed(0)}
                          </td>
                          <td className="py-3 px-3 text-right tabular-nums text-red-700">
                            {tableTotals.totalBalance.toFixed(0)}
                          </td>
                          {canViewCostAndProfit && (
                            <td className="py-3 px-3 text-right tabular-nums text-emerald-800">
                              {tableTotals.totalProfit.toFixed(0)}
                            </td>
                          )}
                          <td className="py-3 px-3 text-center tabular-nums text-slate-500">
                            {filteredTransactions.length}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-[11px] text-blue-900 whitespace-nowrap">
                            Closing: {tableTotals.totalPaid.toFixed(0)}
                          </td>
                        </tr>
                      </tfoot>
                    )}
                  </table>
                </div>
              </div>
            )}

            {/* SALES INVOICES PAGINATION BAR */}
            {totalSalesCount > 0 && (
              <div className="p-3 bg-white border border-slate-200 rounded-2xl shadow-xs flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <span className="font-semibold">
                  Showing {((safeSalesPage - 1) * salesPageSize + 1).toLocaleString('en-PK')}–
                  {Math.min(safeSalesPage * salesPageSize, totalSalesCount).toLocaleString('en-PK')} of{' '}
                  {totalSalesCount.toLocaleString('en-PK')} bills
                </span>
                {totalSalesPages > 1 && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={safeSalesPage <= 1}
                      onClick={() => setSalesPage((p) => Math.max(1, p - 1))}
                      className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>
                    {visibleSalesPages.map((p, idx) =>
                      p === 'ellipsis' ? (
                        <span key={`el-${idx}`} className="px-1.5 text-slate-400">…</span>
                      ) : (
                        <button
                          key={p}
                          type="button"
                          onClick={() => setSalesPage(p)}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold cursor-pointer ${
                            p === safeSalesPage
                              ? 'bg-[#0284c7] text-white'
                              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {p}
                        </button>
                      )
                    )}
                    <button
                      type="button"
                      disabled={safeSalesPage >= totalSalesPages}
                      onClick={() => setSalesPage((p) => Math.min(totalSalesPages, p + 1))}
                      className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* BOTTOM CASH SUMMARY STRIP */}
            <div className="p-3.5 bg-white border border-slate-200 rounded-2xl shadow-xs flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex flex-wrap items-center gap-4 text-slate-600 font-bold">
                <span>
                  Total Invoices: <strong className="text-slate-900 tabular-nums">{filteredTransactions.length}</strong>
                </span>
                <span>·</span>
                <span>
                  Total Customers: <strong className="text-slate-900 tabular-nums">{tableTotals.customerCount}</strong>
                </span>
                <span>·</span>
                <span>
                  Total Amount: <strong className="text-emerald-700 tabular-nums">{formatRs(tableTotals.totalGrand)}</strong>
                </span>
              </div>

              <div className="flex items-center gap-3 text-xs font-bold text-slate-700">
                <div className="flex items-center gap-1.5 bg-slate-50 px-2.5 py-1.5 rounded-xl border border-slate-200">
                  <Banknote className="w-3.5 h-3.5 text-emerald-600" />
                  <span>Credit Due:</span>
                  <span className="font-mono text-red-600 tabular-nums">{tableTotals.totalBalance.toFixed(0)}</span>
                </div>
                <div className="flex items-center gap-1.5 bg-emerald-50 px-3 py-1.5 rounded-xl border border-emerald-200 text-emerald-950 font-black">
                  <span>Cash / Paid:</span>
                  <span className="font-mono tabular-nums">{tableTotals.totalPaid.toFixed(0)}</span>
                </div>
              </div>
            </div>
          </div>
        </>
      )}
        </>
      )}

      {/* ============================================================== */}
      {/* INVOICE DETAIL INSPECTION MODAL                                */}
      {/* ============================================================== */}
      {inspectedInvoice && (
        <div
          data-testid="sale-summary-invoice-modal"
          className="fixed inset-0 z-[80] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setInspectedInvoice(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[88dvh] flex flex-col overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3 bg-slate-50">
              <div>
                <h3 className="text-base font-black text-slate-900 flex items-center gap-2">
                  <Receipt className="w-4 h-4 text-emerald-600" />
                  <span>Invoice #{inspectedInvoice.invoiceNumber}</span>
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {inspectedInvoice.customerName || 'POS Cash Sales'} • {inspectedInvoice.dateTime}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedInvoice(null)}
                className="p-2 rounded-xl hover:bg-slate-200 text-slate-600 cursor-pointer"
                aria-label="Close invoice detail"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Method</span>
                  <span className="font-black text-slate-900 uppercase">{inspectedInvoice.paymentMethod}</span>
                </div>
                <div className="bg-slate-50 border border-slate-200 rounded-xl p-2.5">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Items</span>
                  <span className="font-black text-slate-900 tabular-nums">
                    {metrics.perInvoice[inspectedInvoice.invoiceNumber]?.itemCount ||
                      inspectedInvoice.items?.reduce((s, it) => s + it.quantity, 0) ||
                      0}
                  </span>
                </div>
                <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-2.5">
                  <span className="text-[10px] font-bold uppercase text-emerald-700 block">Paid</span>
                  <span className="font-black text-emerald-900 tabular-nums">
                    {formatRs(metrics.perInvoice[inspectedInvoice.invoiceNumber]?.paidAmount || inspectedInvoice.grandTotal)}
                  </span>
                </div>
                <div className="bg-red-50 border border-red-200 rounded-xl p-2.5">
                  <span className="text-[10px] font-bold uppercase text-red-700 block">Credit Due</span>
                  <span className="font-black text-red-800 tabular-nums">
                    {formatRs(metrics.perInvoice[inspectedInvoice.invoiceNumber]?.remainingCredit || 0)}
                  </span>
                </div>
              </div>

              <div className="border border-slate-200 rounded-2xl overflow-hidden">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-100 text-slate-600 font-bold text-[11px] uppercase">
                    <tr>
                      <th className="py-2.5 px-3">Item</th>
                      <th className="py-2.5 px-3 text-center">Qty</th>
                      <th className="py-2.5 px-3 text-right">Rate</th>
                      <th className="py-2.5 px-3 text-right">Subtotal</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(inspectedInvoice.items || []).map((it, idx) => (
                      <tr key={idx}>
                        <td className="py-2 px-3 font-semibold text-slate-800">{it.product?.name || 'Item'}</td>
                        <td className="py-2 px-3 text-center tabular-nums">{it.quantity}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {Number(it.product?.price || 0).toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold text-slate-900 tabular-nums">
                          {(Number(it.product?.price || 0) * Number(it.quantity || 1)).toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 space-y-1.5 text-xs">
                <div className="flex justify-between text-slate-600">
                  <span>Subtotal</span>
                  <span className="font-mono font-bold tabular-nums">
                    {formatRs(inspectedInvoice.subtotal || inspectedInvoice.grandTotal)}
                  </span>
                </div>
                {(inspectedInvoice.discount || 0) > 0 && (
                  <div className="flex justify-between text-amber-700">
                    <span>Discount</span>
                    <span className="font-mono font-bold tabular-nums">-{formatRs(inspectedInvoice.discount || 0)}</span>
                  </div>
                )}
                {(inspectedInvoice.taxAmount || 0) > 0 && (
                  <div className="flex justify-between text-slate-600">
                    <span>Tax</span>
                    <span className="font-mono font-bold tabular-nums">{formatRs(inspectedInvoice.taxAmount || 0)}</span>
                  </div>
                )}
                <div className="flex justify-between text-sm font-black text-slate-900 pt-1.5 border-t border-slate-200">
                  <span>Net Total</span>
                  <span className="font-mono tabular-nums">{formatRs(inspectedInvoice.grandTotal)}</span>
                </div>
                {canViewCostAndProfit && metrics.perInvoice[inspectedInvoice.invoiceNumber]?.hasCostData && (
                  <div className="flex justify-between text-xs font-bold text-emerald-700 pt-1">
                    <span>Estimated Profit</span>
                    <span className="font-mono tabular-nums">
                      {formatRs(metrics.perInvoice[inspectedInvoice.invoiceNumber].profit)}
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setInspectedInvoice(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 bg-white text-slate-700 text-xs font-bold hover:bg-slate-100 cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = inspectedInvoice;
                  setInspectedInvoice(null);
                  onSelectInvoiceToPrint(target);
                }}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>Print Receipt</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {activeReportTab === 'stock' && (
        /* ============================================================== */
        /* INVENTORY & NEGATIVE STOCK REPORT VIEW                        */
        /* ============================================================== */
        <div className="space-y-4">
          {/* Filter Bar */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200/90 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="relative flex-1 w-full">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search stock by name, barcode or category..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-10 pr-4 py-2.5 text-xs sm:text-sm bg-slate-50 border border-slate-200 rounded-xl text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
              <button
                type="button"
                onClick={handlePrintReport}
                disabled={isPrinting}
                className="flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-black bg-[#0284c7] hover:bg-[#0369a1] disabled:opacity-60 text-white shadow-xs transition-all cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{isPrinting ? 'Printing...' : 'Print Stock Report'}</span>
              </button>

              <button
                type="button"
                onClick={() => setNegativeStockOnlyFilter(!negativeStockOnlyFilter)}
                className={`flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-black transition-all cursor-pointer border ${
                  negativeStockOnlyFilter
                    ? 'bg-red-600 text-white border-red-600 shadow-sm'
                    : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <AlertTriangle className={`w-3.5 h-3.5 ${negativeStockOnlyFilter ? 'text-white' : 'text-red-500'}`} />
                <span>Show Negative Stock Only ({stockAggregateTotals.negativeCount})</span>
              </button>

              <button
                type="button"
                onClick={() => onNavigate('New Purchase Entry')}
                className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black rounded-xl shadow-xs transition-all cursor-pointer whitespace-nowrap active:scale-95"
              >
                + New Purchase Entry
              </button>
            </div>
          </div>

          {/* Stats strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs">
              <span className="text-[11px] font-bold text-slate-500 uppercase block">Total Tracked Items</span>
              <span className="text-xl font-black text-slate-900">
                {(scaleMeta?.totalProducts ?? products.length).toLocaleString('en-PK')}
              </span>
            </div>
            <div className="bg-red-50 border border-red-200 p-3.5 rounded-2xl shadow-xs">
              <span className="text-[11px] font-bold text-red-700 uppercase block">Negative Stock Items</span>
              <span className="text-xl font-black text-red-700">
                {stockAggregateTotals.negativeCount}
              </span>
            </div>
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs">
              <span className="text-[11px] font-bold text-slate-500 uppercase block">Total Sold Units</span>
              <span className="text-xl font-black text-blue-700">
                {stockAggregateTotals.totalSoldUnits}
              </span>
            </div>
            <div className="bg-white p-3.5 rounded-2xl border border-slate-200 shadow-xs">
              <span className="text-[11px] font-bold text-slate-500 uppercase block">Total Purchased Units</span>
              <span className="text-xl font-black text-emerald-700">
                {stockAggregateTotals.totalPurchasedUnits}
              </span>
            </div>
          </div>

          {/* Stock Report Table */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-[#005bb5] text-white font-bold text-xs uppercase tracking-wider">
                    <th className="py-3 px-3 text-center w-10">#</th>
                    <th className="py-3 px-3">Product Name</th>
                    <th className="py-3 px-3">Barcode</th>
                    <th className="py-3 px-3 text-center">Category</th>
                    <th className="py-3 px-3 text-right">Purchased</th>
                    <th className="py-3 px-3 text-right">Sold Qty</th>
                    <th className="py-3 px-3 text-center">Current Stock</th>
                    <th className="py-3 px-3 text-center">Condition</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {paginatedStockReportItems.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-12 text-center text-slate-400">
                        <Package className="w-10 h-10 mx-auto mb-2 text-slate-300" />
                        <p className="font-bold text-slate-600">No matching stock items</p>
                      </td>
                    </tr>
                  ) : (
                    paginatedStockReportItems.map((item, index) => (
                      <tr key={item.product.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-2.5 px-3 text-center font-bold text-slate-500">
                          {(safeStockPage - 1) * stockPageSize + index + 1}
                        </td>
                        <td className="py-2.5 px-3">
                          <p className="font-bold text-slate-900">{item.product.name}</p>
                          {item.product.urduName && (
                            <p className="text-[10px] text-slate-400 font-urdu">{item.product.urduName}</p>
                          )}
                        </td>
                        <td className="py-2.5 px-3 font-mono text-slate-600">{item.product.barcode}</td>
                        <td className="py-2.5 px-3 text-center font-semibold text-slate-600">
                          {item.product.category || 'General'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold text-emerald-700">
                          {item.totalPurchasedQty}
                        </td>
                        <td className="py-2.5 px-3 text-right font-bold text-blue-700">
                          {item.totalSoldQty}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          {item.isNegative ? (
                            <span className="inline-flex items-center gap-1 font-black text-red-700 bg-red-100 border border-red-300 px-2 py-0.5 rounded-full text-xs shadow-2xs">
                              <AlertTriangle className="w-3 h-3 text-red-600 shrink-0" />
                              <span>{item.currentStock} (Negative)</span>
                            </span>
                          ) : (
                            <span className="font-black text-slate-800">{item.currentStock}</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          {item.isNegative ? (
                            <span className="text-[10px] font-black uppercase text-red-700 bg-red-50 border border-red-200 px-2 py-0.5 rounded-md">
                              Negative Stock
                            </span>
                          ) : item.currentStock === 0 ? (
                            <span className="text-[10px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-md">
                              Out of Stock
                            </span>
                          ) : (
                            <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md">
                              In Stock
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {stockTotalPages > 1 && (
              <div className="p-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
                <span className="font-semibold">
                  Page {safeStockPage} of {stockTotalPages} ({filteredStockReportItems.length.toLocaleString('en-PK')} items)
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safeStockPage <= 1}
                    onClick={() => setStockPage((p) => Math.max(1, p - 1))}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer flex items-center gap-1 font-bold"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>Prev</span>
                  </button>
                  <button
                    type="button"
                    disabled={safeStockPage >= stockTotalPages}
                    onClick={() => setStockPage((p) => Math.min(stockTotalPages, p + 1))}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 disabled:opacity-40 cursor-pointer flex items-center gap-1 font-bold"
                  >
                    <span>Next</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      </div>
    </div>
  );
};
