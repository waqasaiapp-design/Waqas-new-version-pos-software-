import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  Building2,
  CreditCard,
  Smartphone,
  Activity,
  Database,
  Plus,
  Search,
  RefreshCw,
  LogOut,
  KeyRound,
  Edit2,
  Trash2,
  CheckCircle2,
  AlertCircle,
  Download,
  Upload,
  Calendar,
  Ban,
  Play,
  Pause,
  ShieldCheck,
  X,
  Lock,
  Eye,
  EyeOff,
  Copy,
  Check,
  Store,
  User,
  ShoppingBag,
  Clock,
  Infinity as InfinityIcon,
  Printer,
  History,
  Tag,
  TrendingUp,
  ChevronRight,
  Bell,
  ClipboardCheck,
  Layers,
} from 'lucide-react';
import {
  AppLockPublicConfig,
  AuditLogEntry,
  AuthUser,
  BootstrapAuthStatus,
  DefaultSubscriptionPricing,
  DeviceInfo,
  MartRenewalRequest,
  PaymentMethodType,
  ShopAccount,
  SubscriptionDiscountType,
  SubscriptionExpiryAlertRecord,
  SubscriptionLifecycleEvent,
  SubscriptionPackageConfig,
  SubscriptionPaymentRecord,
  SubscriptionPlanType,
  SubscriptionPriceHistoryEntry,
  SubscriptionRenewalRecord,
  SuperAdminAccount,
} from '../types/pos';
import { safeFetchJson } from '../utils/apiClient';
import {
  changeAccountPassword,
  getBootstrapStatus,
  getServerNowMs,
  revokeOtherSuperAdminSessions,
  updateServerClockOffset,
} from '../utils/authClient';
import { formatRs } from '../data/defaultProducts';
import { printSubscriptionPaymentReceipt } from '../utils/printerService';
import {
  calculateExpiryFromPlan,
  computeDiscountAndTotals,
  createDefaultSubscriptionPackages,
  formatRemainingCountdown,
  getPlanDisplayLabel,
  INITIAL_SUBSCRIPTION_PRICING,
  resolveEffectivePackagePrice,
} from '../utils/subscriptionHelpers';
import { AppDatePicker, getLocalTodayIso } from './AppDatePicker';
import { lookupShopByIdentifier, terminateMartSubscription } from '../utils/subscriptionClient';
import { AppLockSettingsPanel } from './AppLockSettingsPanel';
import { PackageSettingsTab } from './superadmin/PackageSettingsTab';
import { PriceSettingsTab } from './superadmin/PriceSettingsTab';
import {
  ExpiryAlertsTab,
  SubscriptionHistoryTab,
} from './superadmin/ExpiryAlertsAndHistoryTabs';
import { RenewalRequestsTab } from './superadmin/RenewalRequestsTab';

interface SuperAdminDashboardProps {
  authUser: AuthUser;
  appLockConfig?: AppLockPublicConfig;
  onAppLockConfigChange?: (next: AppLockPublicConfig) => void;
  onLockNow?: () => void;
  onExitApp?: () => void;
  onOpenMyPosApp: () => void;
  onSignOut: () => void;
}

type AdminTab =
  | 'overview'
  | 'packages'
  | 'pricing'
  | 'shops'
  | 'alerts'
  | 'requests'
  | 'subscriptions'
  | 'history'
  | 'devices'
  | 'security'
  | 'audit'
  | 'backup';

interface OverviewMetrics {
  totalIncome: number;
  amountReceived: number;
  outstandingBalance: number;
  thisMonthIncome: number;
  thisYearIncome: number;
  totalRenewals: number;
  totalShops: number;
  activeShops: number;
  inactiveShops: number;
  expiringSoon: number;
  expiredShops: number;
  terminatedShops?: number;
  suspendedShops: number;
  blockedShops?: number;
  lifetimeShops?: number;
  hourlyShops?: number;
  pendingRenewalRequests?: number;
  totalOwners: number;
  totalDevices: number;
  onlineDevices: number;
  offlineDevices: number;
  revokedDevices: number;
}

const DEFAULT_PRICING_FALLBACK: DefaultSubscriptionPricing = {
  ...INITIAL_SUBSCRIPTION_PRICING,
  previousPrices: {},
  lastUpdated: '',
  updatedBy: 'System Default',
};

const ALL_NINE_PLANS_ORDER: Array<{
  id: SubscriptionPlanType;
  shortTitle: string;
  subtitle: string;
}> = [
  { id: 'hourly', shortTitle: 'HOURLY', subtitle: 'Per Hour' },
  { id: '1_day', shortTitle: '1 DAY', subtitle: '24 Hours' },
  { id: '7_days', shortTitle: '7 DAYS', subtitle: '1 Week' },
  { id: '1_month', shortTitle: '1 MONTH', subtitle: 'Calendar Month' },
  { id: '3_months', shortTitle: '3 MONTHS', subtitle: 'Quarterly' },
  { id: '6_months', shortTitle: '6 MONTHS', subtitle: 'Half-Year' },
  { id: '8_months', shortTitle: '8 MONTHS', subtitle: 'Seasonal' },
  { id: '12_months', shortTitle: '12 MONTHS', subtitle: 'Annual' },
  { id: 'lifetime', shortTitle: 'LIFETIME', subtitle: 'No Expiry' },
];

interface EnrichedShop extends ShopAccount {
  ownerUsername?: string;
  hasOwnerLogin?: boolean;
  deviceCount?: number;
  onlineDeviceCount?: number;
}

interface EnrichedDevice extends DeviceInfo {
  shopName?: string;
}

export const SuperAdminDashboard: React.FC<SuperAdminDashboardProps> = ({
  authUser,
  appLockConfig,
  onAppLockConfigChange,
  onLockNow,
  onExitApp,
  onOpenMyPosApp,
  onSignOut,
}) => {
  const [activeTab, setActiveTab] = useState<AdminTab>('overview');
  const [isLoading, setIsLoading] = useState(true);
  const [overviewError, setOverviewError] = useState<{ message: string; isAuthError: boolean } | null>(null);
  const [metrics, setMetrics] = useState<OverviewMetrics | null>(null);
  const [shops, setShops] = useState<EnrichedShop[]>([]);
  const [payments, setPayments] = useState<SubscriptionPaymentRecord[]>([]);
  const [devices, setDevices] = useState<EnrichedDevice[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [defaultPricing, setDefaultPricing] = useState<DefaultSubscriptionPricing>(DEFAULT_PRICING_FALLBACK);
  const [packages, setPackages] = useState<SubscriptionPackageConfig[]>(() =>
    createDefaultSubscriptionPackages(INITIAL_SUBSCRIPTION_PRICING)
  );
  const [renewalRequests, setRenewalRequests] = useState<MartRenewalRequest[]>([]);
  const [expiryAlerts, setExpiryAlerts] = useState<SubscriptionExpiryAlertRecord[]>([]);
  const [pricingHistory, setPricingHistory] = useState<SubscriptionPriceHistoryEntry[]>([]);
  const [subscriptionHistory, setSubscriptionHistory] = useState<SubscriptionLifecycleEvent[]>([]);
  const [renewals, setRenewals] = useState<SubscriptionRenewalRecord[]>([]);
  const [superAdminInfo, setSuperAdminInfo] = useState<SuperAdminAccount | null>(null);
  const [bootstrapInfo, setBootstrapInfo] = useState<BootstrapAuthStatus | null>(null);
  const [nowMs, setNowMs] = useState<number>(() => getServerNowMs());

  // Filters
  const [shopSearch, setShopSearch] = useState('');
  const [shopStatusFilter, setShopStatusFilter] = useState<string>('all');
  const [subSearch, setSubSearch] = useState('');
  const [subPlanFilter, setSubPlanFilter] = useState<string>('all');
  const [subStatusFilter, setSubStatusFilter] = useState<string>('all');
  const [subPayStatusFilter, setSubPayStatusFilter] = useState<string>('all');
  const [payDateFrom, setPayDateFrom] = useState<string>('');
  const [payDateTo, setPayDateTo] = useState<string>('');
  const [overviewDateFrom, setOverviewDateFrom] = useState<string>('');
  const [overviewDateTo, setOverviewDateTo] = useState<string>('');
  const [auditSearch, setAuditSearch] = useState('');

  // Feedback banner
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const notify = (text: string, type: 'success' | 'error' = 'success') => {
    setToast({ text, type });
    setTimeout(() => setToast(null), 5000);
  };

  // Modals
  const [isCreateShopOpen, setIsCreateShopOpen] = useState(false);
  const [createReviewStep, setCreateReviewStep] = useState(false);
  const [createdShopSummary, setCreatedShopSummary] = useState<{
    shopId: string;
    shopName: string;
    ownerName: string;
    ownerUsername: string;
    planLabel?: string;
    expiryLabel?: string;
    payment?: SubscriptionPaymentRecord;
  } | null>(null);
  const [editingShop, setEditingShop] = useState<EnrichedShop | null>(null);
  const [resetPwdShop, setResetPwdShop] = useState<EnrichedShop | null>(null);
  const [extendShop, setExtendShop] = useState<EnrichedShop | null>(null);
  const [quickExtendShop, setQuickExtendShop] = useState<EnrichedShop | null>(null);
  const [paymentShop, setPaymentShop] = useState<EnrichedShop | null>(null);
  const [editingPayment, setEditingPayment] = useState<SubscriptionPaymentRecord | null>(null);
  const [historyShop, setHistoryShop] = useState<EnrichedShop | null>(null);
  const [deleteShop, setDeleteShop] = useState<EnrichedShop | null>(null);
  const [isChangeOwnPwdOpen, setIsChangeOwnPwdOpen] = useState(false);

  // Create / Edit Shop Form State
  const [formShopName, setFormShopName] = useState('');
  const [formOwnerName, setFormOwnerName] = useState('');
  const [formUsername, setFormUsername] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formConfirmPassword, setFormConfirmPassword] = useState('');
  const [formEditUsername, setFormEditUsername] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formAddress, setFormAddress] = useState('');
  const [formPlan, setFormPlan] = useState<SubscriptionPlanType>('1_day');
  const [formHoursCount, setFormHoursCount] = useState('2');
  const [formAgreedPrice, setFormAgreedPrice] = useState('200');
  const [formDiscountType, setFormDiscountType] = useState<SubscriptionDiscountType>('fixed');
  const [formDiscount, setFormDiscount] = useState('0');
  const [formStatus, setFormStatus] = useState<'active' | 'inactive' | 'suspended'>('active');
  const [formExpiryDate, setFormExpiryDate] = useState('');
  const [formInitialPayment, setFormInitialPayment] = useState('200');
  const [formPaymentMethod, setFormPaymentMethod] = useState<PaymentMethodType>('Cash');
  const [formPayRef, setFormPayRef] = useState('');
  const [formPayNotes, setFormPayNotes] = useState('');
  const [formBusy, setFormBusy] = useState(false);
  const [showCreatePwd, setShowCreatePwd] = useState(false);
  const [createFormError, setCreateFormError] = useState<string | null>(null);
  const [createFormAuthError, setCreateFormAuthError] = useState(false);
  const createFormRef = useRef<HTMLFormElement | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Action Modals Form State
  const [newOwnerPwd, setNewOwnerPwd] = useState('');
  const [confirmOwnerPwd, setConfirmOwnerPwd] = useState('');
  const [resetOwnerUsername, setResetOwnerUsername] = useState('');
  const [showResetPwd, setShowResetPwd] = useState(false);

  // Renew / Switch Plan Modal State
  const [extendPlan, setExtendPlan] = useState<SubscriptionPlanType>('1_day');
  const [extendHours, setExtendHours] = useState('2');
  const [extendStartMode, setExtendStartMode] = useState<'extend_current' | 'now'>('extend_current');
  const [extendAgreedPrice, setExtendAgreedPrice] = useState('200');
  const [extendDiscountType, setExtendDiscountType] = useState<SubscriptionDiscountType>('fixed');
  const [extendDiscount, setExtendDiscount] = useState('0');
  const [extendAmount, setExtendAmount] = useState('200');
  const [extendManualDate, setExtendManualDate] = useState('');
  const [extendMethod, setExtendMethod] = useState<PaymentMethodType>('Cash');
  const [extendRef, setExtendRef] = useState('');
  const [extendNotes, setExtendNotes] = useState('');

  // Quick Extend Expiry Modal State
  const [quickAddHours, setQuickAddHours] = useState('0');
  const [quickAddDays, setQuickAddDays] = useState('1');
  const [quickManualDate, setQuickManualDate] = useState('');
  const [quickNotes, setQuickNotes] = useState('');

  // Record / Edit Payment Modal State
  const [payMode, setPayMode] = useState<'balance_settlement' | 'subscription_charge'>('balance_settlement');
  const [payPlan, setPayPlan] = useState<SubscriptionPlanType>('1_day');
  const [payTotal, setPayTotal] = useState('0');
  const [payDiscount, setPayDiscount] = useState('0');
  const [payPaid, setPayPaid] = useState('0');
  const [payDate, setPayDate] = useState<string>(() => getLocalTodayIso());
  const [payMethod, setPayMethod] = useState<PaymentMethodType>('Cash');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');

  const [deleteConfirmText, setDeleteConfirmText] = useState('');

  // Lookup by Permanent Mart ID or User ID
  const [martLookupInput, setMartLookupInput] = useState('');
  const [martLookupBusy, setMartLookupBusy] = useState(false);
  const [martLookupError, setMartLookupError] = useState<string | null>(null);
  const [martLookupResult, setMartLookupResult] = useState<EnrichedShop | null>(null);

  // Manual Subscription Termination Modal State
  const [terminateShop, setTerminateShop] = useState<EnrichedShop | null>(null);
  const [terminateTargetStatus, setTerminateTargetStatus] = useState<'terminated' | 'expired'>('terminated');
  const [terminateReason, setTerminateReason] = useState('');
  const [terminateConfirmText, setTerminateConfirmText] = useState('');

  // Own Super Admin password update
  const [ownCurrPwd, setOwnCurrPwd] = useState('');
  const [ownNewPwd, setOwnNewPwd] = useState('');
  const [ownConfirmPwd, setOwnConfirmPwd] = useState('');

  // Backup file upload ref
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const [pendingBackupData, setPendingBackupData] = useState<any>(null);
  const [backupFileName, setBackupFileName] = useState('');

  const roundPkr = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;

  const getDefaultPlanBasePrice = (
    plan: SubscriptionPlanType,
    hoursCount: number,
    pricing: DefaultSubscriptionPricing = defaultPricing,
    shop?: Partial<ShopAccount> | null
  ) => {
    return resolveEffectivePackagePrice({
      plan,
      packages,
      defaultPricing: pricing,
      shop,
      hoursCount,
    }).totalPrice;
  };

  const formatPlanLabel = (plan: SubscriptionPlanType, hoursCount?: number) => {
    return getPlanDisplayLabel(plan, packages, hoursCount);
  };

  const formatExpiryCountdown = (shop: EnrichedShop) => {
    if (shop.status === 'terminated') return 'Terminated (0d 00h 00m 00s)';
    const isLife = Boolean(shop.isLifetime || shop.plan === 'lifetime' || shop.expiryDate === 'LIFETIME');
    const c = formatRemainingCountdown(shop.expiryAt, isLife, nowMs);
    if (c.isLifetime) return 'LIFETIME — NO EXPIRY';
    if (c.expired || shop.status === 'expired') return 'Expired (0d 00h 00m 00s)';
    return c.formatted;
  };

  const formatExpiryReadable = (shop: EnrichedShop) => {
    if (shop.isLifetime || shop.plan === 'lifetime' || shop.expiryDate === 'LIFETIME') {
      return 'LIFETIME — NO EXPIRY';
    }
    if (shop.expiryAt) {
      return new Date(shop.expiryAt).toLocaleString('en-PK', {
        year: 'numeric',
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    }
    return shop.expiryDate;
  };

  const fetchOverview = async () => {
    setIsLoading(true);
    setOverviewError(null);
    try {
      const [res, boot] = await Promise.all([
        safeFetchJson('/api/super-admin/overview'),
        getBootstrapStatus().catch(() => null),
      ]);
      if (res.ok && res.data?.success) {
        if (typeof res.data.serverNowMs === 'number') {
          updateServerClockOffset(res.data.serverNowMs);
          setNowMs(getServerNowMs());
        }
        setMetrics(res.data.metrics);
        setShops(res.data.shops || []);
        setPayments(res.data.payments || []);
        setDevices(res.data.devices || []);
        setAuditLogs(res.data.auditLogs || []);
        setRenewals(res.data.renewals || []);
        setPricingHistory(res.data.pricingHistory || []);
        setSubscriptionHistory(res.data.subscriptionHistory || []);
        setRenewalRequests(res.data.renewalRequests || []);
        setExpiryAlerts(res.data.expiryAlerts || []);
        if (Array.isArray(res.data.packages) && res.data.packages.length > 0) {
          setPackages(res.data.packages);
        }
        if (res.data.defaultPricing) {
          setDefaultPricing(res.data.defaultPricing);
        }
        setSuperAdminInfo(res.data.superAdmin || null);
      } else {
        const msg = res.data?.message || 'Unable to load Super Admin dashboard data from the server.';
        const isAuthError = res.status === 401 || res.status === 403;
        setOverviewError({ message: msg, isAuthError });
      }
      if (boot) setBootstrapInfo(boot);
    } catch (err: any) {
      const msg = err?.message || 'Failed to load Super Admin console data.';
      const isAuthError = err?.status === 401 || err?.status === 403;
      setOverviewError({ message: msg, isAuthError });
      notify(msg, 'error');
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchOverview();
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(getServerNowMs()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const filteredShops = useMemo(() => {
    const q = shopSearch.trim().toLowerCase();
    return shops.filter((s) => {
      if (shopStatusFilter !== 'all' && s.status !== shopStatusFilter) return false;
      if (!q) return true;
      return (
        s.shopName.toLowerCase().includes(q) ||
        s.ownerName.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        (s.ownerUsername || '').toLowerCase().includes(q) ||
        (s.phone || '').includes(q)
      );
    });
  }, [shops, shopSearch, shopStatusFilter]);

  const filteredAuditLogs = useMemo(() => {
    const q = auditSearch.trim().toLowerCase();
    if (!q) return auditLogs;
    return auditLogs.filter(
      (l) =>
        l.action.toLowerCase().includes(q) ||
        l.details.toLowerCase().includes(q) ||
        l.actorEmail.toLowerCase().includes(q) ||
        (l.shopId || '').toLowerCase().includes(q)
    );
  }, [auditLogs, auditSearch]);

  const copyTextWithFeedback = async (text: string, key: string) => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
      }
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2500);
    } catch {
      notify('Unable to copy automatically — please copy from screen.', 'error');
    }
  };

  const filteredSubscriptionShops = useMemo(() => {
    const q = subSearch.trim().toLowerCase();
    return shops.filter((s) => {
      if (subPlanFilter !== 'all' && s.plan !== subPlanFilter) return false;
      if (subStatusFilter !== 'all' && s.status !== subStatusFilter) return false;
      const paySt = s.paymentStatus || ((s.remainingBalance || 0) <= 0 ? 'Paid' : (s.totalPaid || 0) > 0 ? 'Partially Paid' : 'Unpaid');
      if (subPayStatusFilter !== 'all' && paySt !== subPayStatusFilter) return false;
      if (!q) return true;
      return (
        s.shopName.toLowerCase().includes(q) ||
        s.id.toLowerCase().includes(q) ||
        s.ownerName.toLowerCase().includes(q) ||
        (s.ownerUsername || '').toLowerCase().includes(q)
      );
    });
  }, [shops, subSearch, subPlanFilter, subStatusFilter, subPayStatusFilter]);

  const filteredPayments = useMemo(() => {
    const q = subSearch.trim().toLowerCase();
    return payments.filter((p) => {
      if (subPlanFilter !== 'all' && p.plan !== subPlanFilter) return false;
      if (subPayStatusFilter !== 'all' && p.status !== subPayStatusFilter) return false;
      if (payDateFrom && p.paymentDate < payDateFrom) return false;
      if (payDateTo && p.paymentDate > payDateTo) return false;
      if (!q) return true;
      return (
        p.shopName.toLowerCase().includes(q) ||
        p.shopId.toLowerCase().includes(q) ||
        p.receiptNumber.toLowerCase().includes(q) ||
        (p.transactionReference || '').toLowerCase().includes(q)
      );
    });
  }, [payments, subSearch, subPlanFilter, subPayStatusFilter, payDateFrom, payDateTo]);

  const applyCreatePlanDefaults = (plan: SubscriptionPlanType, hoursVal?: string) => {
    setFormPlan(plan);
    const hrs = Math.max(1, Number(hoursVal ?? formHoursCount) || 1);
    const basePrice = getDefaultPlanBasePrice(plan, hrs);
    setFormAgreedPrice(String(basePrice));
    setFormDiscountType('fixed');
    setFormDiscount('0');
    setFormInitialPayment(String(basePrice));
    if (plan === 'lifetime') {
      setFormExpiryDate('');
    }
  };

  const openCreateShop = () => {
    setFormShopName('');
    setFormOwnerName('');
    setFormUsername('');
    setFormPassword('');
    setFormConfirmPassword('');
    setFormPhone('');
    setFormEmail('');
    setFormAddress('');
    const initPlan: SubscriptionPlanType = '1_day';
    const initPrice = getDefaultPlanBasePrice(initPlan, 2);
    setFormPlan(initPlan);
    setFormHoursCount('2');
    setFormAgreedPrice(String(initPrice));
    setFormDiscountType('fixed');
    setFormDiscount('0');
    setFormStatus('active');
    setFormExpiryDate('');
    setFormInitialPayment(String(initPrice));
    setFormPaymentMethod('Cash');
    setFormPayRef('');
    setFormPayNotes('');
    setCreateReviewStep(false);
    setFormBusy(false);
    setShowCreatePwd(false);
    setCreateFormError(null);
    setCreateFormAuthError(false);
    setIsCreateShopOpen(true);
  };

  const createAgreedNum = Math.max(0, Number(formAgreedPrice) || 0);
  const createDiscountVal = Math.max(0, Number(formDiscount) || 0);
  const createTotals = computeDiscountAndTotals({
    originalPrice: createAgreedNum,
    discountType: formDiscountType,
    discountValue: createDiscountVal,
    amountPaid: Math.max(0, Number(formInitialPayment) || 0),
  });
  const createDiscountNum = createTotals.discountAmount;
  const createFinalNum = createTotals.finalAmount;
  const createPaidNum = Math.max(0, Number(formInitialPayment) || 0);
  const createBalanceNum = roundPkr(Math.max(0, createFinalNum - createPaidNum));
  const createPaymentStatusLabel =
    createFinalNum === 0 || createBalanceNum === 0 ? 'Paid' : createPaidNum > 0 ? 'Partially Paid' : 'Unpaid';

  const createPreviewExpiryText = useMemo(() => {
    if (formPlan === 'lifetime') return 'LIFETIME — NO EXPIRY';
    if (formExpiryDate) return `${formExpiryDate} (Custom Date)`;
    const pkg = packages.find((p) => p.planKey === formPlan);
    const calc = calculateExpiryFromPlan({
      baseMs: getServerNowMs(),
      plan: formPlan,
      pkg,
      hoursCount: formPlan === 'hourly' ? Math.max(1, Number(formHoursCount) || 1) : undefined,
    });
    if (calc.isLifetime) return 'LIFETIME — NO EXPIRY';
    return calc.expiryAt
      ? new Date(calc.expiryAt).toLocaleString('en-PK', {
          year: 'numeric',
          month: 'short',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
        })
      : calc.expiryDate;
  }, [formPlan, formHoursCount, formExpiryDate, packages]);

  const normalizedCreateUsername = formUsername.trim().toLowerCase();
  const isCreateUsernameValid =
    normalizedCreateUsername.length >= 3 && /^[a-z0-9_.-]+$/.test(normalizedCreateUsername);
  const trimmedCreatePwd = formPassword.trim();
  const trimmedCreateConfirm = formConfirmPassword.trim();
  const doCreatePasswordsMatch =
    trimmedCreatePwd.length >= 6 && trimmedCreatePwd === trimmedCreateConfirm;

  const failCreateValidation = (message: string): false => {
    setCreateFormError(message);
    setCreateFormAuthError(false);
    createFormRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    return false;
  };

  const validateCreateFormFields = (): boolean => {
    setCreateFormError(null);
    setCreateFormAuthError(false);
    if (!formShopName.trim() || !formOwnerName.trim()) {
      return failCreateValidation('Please enter both Mart Name and Mart Owner Name.');
    }
    if (!isCreateUsernameValid) {
      return failCreateValidation(
        'Shop Username must be at least 3 characters using only letters, numbers, dots (.), underscores (_), or hyphens (-), with no spaces.'
      );
    }
    if (trimmedCreatePwd.length < 6) {
      return failCreateValidation('Shop Password must be at least 6 characters long.');
    }
    if (trimmedCreatePwd !== trimmedCreateConfirm) {
      return failCreateValidation('Shop Password and Confirm Password do not match.');
    }
    if (formPlan === 'hourly') {
      const h = Number(formHoursCount);
      if (!Number.isFinite(h) || h <= 0) {
        return failCreateValidation('Please enter valid positive hours for an Hourly subscription.');
      }
    }
    if (formDiscountType === 'percent' && createDiscountVal > 100) {
      return failCreateValidation('Percentage discount cannot exceed 100%.');
    }
    if (createDiscountNum > createAgreedNum) {
      return failCreateValidation('Discount cannot exceed the original subscription price.');
    }
    if (createPaidNum > createFinalNum) {
      return failCreateValidation(`Amount Paid (${formatRs(createPaidNum)}) cannot exceed Final Payable (${formatRs(createFinalNum)}).`);
    }
    return true;
  };

  const handleCreateShop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (formBusy) return;
    if (!validateCreateFormFields()) return;
    if (!createReviewStep) {
      setCreateReviewStep(true);
      createFormRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    setFormBusy(true);
    setCreateFormError(null);
    setCreateFormAuthError(false);
    try {
      const res = await safeFetchJson('/api/super-admin/shops', {
        method: 'POST',
        body: JSON.stringify({
          shopName: formShopName.trim(),
          ownerName: formOwnerName.trim(),
          username: normalizedCreateUsername,
          password: trimmedCreatePwd,
          confirmPassword: trimmedCreateConfirm,
          mobile: formPhone.trim(),
          email: formEmail.trim(),
          address: formAddress.trim(),
          plan: formPlan,
          hoursCount: formPlan === 'hourly' ? Number(formHoursCount) : undefined,
          agreedPrice: createAgreedNum,
          discountType: formDiscountType,
          discountValue: createDiscountVal,
          discount: createDiscountNum,
          amountPaid: createPaidNum,
          paymentMethod: formPaymentMethod,
          transactionReference: formPayRef.trim() || undefined,
          notes: formPayNotes.trim() || undefined,
          expiryDate: formPlan === 'lifetime' ? 'LIFETIME' : formExpiryDate || undefined,
          status: formStatus,
        }),
      });
      if (res.ok && res.data?.success) {
        setIsCreateShopOpen(false);
        setCreateReviewStep(false);
        setCreateFormError(null);
        setCreateFormAuthError(false);
        const createdShop = res.data.shop as EnrichedShop | undefined;
        const createdId = res.data.shopId || createdShop?.id || '';
        const createdUser = res.data.ownerUsername || normalizedCreateUsername;
        if (createdShop && createdShop.id) {
          setShops((prev) => [createdShop, ...prev.filter((s) => s.id !== createdShop.id)]);
        }
        setCreatedShopSummary({
          shopId: createdId,
          shopName: formShopName.trim(),
          ownerName: formOwnerName.trim(),
          ownerUsername: createdUser,
          planLabel: formatPlanLabel(formPlan, formPlan === 'hourly' ? Number(formHoursCount) : undefined),
          expiryLabel: createdShop ? formatExpiryReadable(createdShop) : createPreviewExpiryText,
          payment: res.data.payment,
        });
        notify(`Mart Account "${formShopName.trim()}" saved (${createdId}).`);
        if (typeof window !== 'undefined') {
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }
        await fetchOverview();
      } else {
        throw new Error(res.data?.message || 'Unable to create mart account.');
      }
    } catch (err: any) {
      const msg = err?.message || 'Unable to create mart account.';
      const isAuthErr = err?.status === 401 || err?.status === 403;
      setCreateFormAuthError(isAuthErr);
      setCreateFormError(msg);
      createFormRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      notify(msg, 'error');
    } finally {
      setFormBusy(false);
    }
  };

  const openEditShop = (shop: EnrichedShop) => {
    setEditingShop(shop);
    setFormShopName(shop.shopName);
    setFormOwnerName(shop.ownerName);
    setFormEditUsername(shop.ownerUsername || '');
    setFormPhone(shop.phone || '');
    setFormEmail(shop.email || '');
    setFormAddress(shop.address || '');
    setFormPlan(shop.plan);
    setFormExpiryDate(shop.expiryDate || '');
    setFormBusy(false);
  };

  const handleSaveEditShop = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingShop || formBusy) return;
    setFormBusy(true);
    try {
      const res = await safeFetchJson(`/api/super-admin/shops/${editingShop.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          shopName: formShopName.trim(),
          ownerName: formOwnerName.trim(),
          ownerUsername: formEditUsername.trim() || undefined,
          phone: formPhone.trim(),
          email: formEmail.trim(),
          address: formAddress.trim(),
          plan: formPlan,
          expiryDate: formExpiryDate,
        }),
      });
      if (res.ok) {
        setEditingShop(null);
        notify('Mart account and Shop Owner details updated.');
        await fetchOverview();
      }
    } catch (err: any) {
      notify(err?.message || 'Failed to update mart account.', 'error');
    } finally {
      setFormBusy(false);
    }
  };

  const handleSetShopStatus = async (shop: EnrichedShop, status: 'active' | 'inactive' | 'suspended' | 'blocked') => {
    try {
      const res = await safeFetchJson(`/api/super-admin/shops/${shop.id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      if (res.ok) {
        notify(`${shop.shopName} is now ${status}.`);
        await fetchOverview();
      }
    } catch (err: any) {
      notify(err?.message || 'Status update failed.', 'error');
    }
  };

  const handleResetShopPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetPwdShop || formBusy) return;
    const cleanPwd = newOwnerPwd.trim();
    const cleanConf = confirmOwnerPwd.trim();
    if (cleanPwd.length < 6) {
      notify('Password must be at least 6 characters long.', 'error');
      return;
    }
    if (cleanPwd !== cleanConf) {
      notify('Password and Confirm Password do not match.', 'error');
      return;
    }
    setFormBusy(true);
    try {
      const res = await safeFetchJson(`/api/super-admin/shops/${resetPwdShop.id}/reset-password`, {
        method: 'POST',
        body: JSON.stringify({
          password: cleanPwd,
          confirmPassword: cleanConf,
          username: resetOwnerUsername.trim() || undefined,
        }),
      });
      if (res.ok) {
        const finalUser = res.data?.ownerUsername || resetOwnerUsername.trim() || resetPwdShop.ownerUsername || '';
        setResetPwdShop(null);
        setNewOwnerPwd('');
        setConfirmOwnerPwd('');
        setResetOwnerUsername('');
        notify(`Login credentials saved for ${resetPwdShop.shopName} (Username: ${finalUser}).`);
        await fetchOverview();
      }
    } catch (err: any) {
      notify(err?.message || 'Failed to save password.', 'error');
    } finally {
      setFormBusy(false);
    }
  };

  const handleLookupMartById = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const q = martLookupInput.trim();
    setMartLookupError(null);
    if (!q) {
      setMartLookupResult(null);
      return;
    }
    const localMatch = shops.find(
      (s) =>
        s.id.toLowerCase() === q.toLowerCase() ||
        (s.userId && s.userId.toLowerCase() === q.toLowerCase()) ||
        `usr-${s.id}`.toLowerCase() === q.toLowerCase()
    );
    if (localMatch) {
      setMartLookupResult(localMatch);
      return;
    }
    setMartLookupBusy(true);
    try {
      const res = await lookupShopByIdentifier(q);
      if (res?.shop) {
        setMartLookupResult(res.shop as EnrichedShop);
      } else {
        setMartLookupResult(null);
        setMartLookupError('No Mart found for that Mart ID or User ID.');
      }
    } catch (err: any) {
      setMartLookupResult(null);
      setMartLookupError(err?.message || 'No Mart found matching that Mart ID or User ID.');
    } finally {
      setMartLookupBusy(false);
    }
  };

  const openTerminateModal = (shop: EnrichedShop, targetMode: 'terminated' | 'expired' = 'terminated') => {
    setTerminateShop(shop);
    setTerminateTargetStatus(targetMode);
    setTerminateReason('');
    setTerminateConfirmText('');
  };

  const handleTerminateConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!terminateShop || formBusy) return;
    if (terminateConfirmText.trim() !== terminateShop.id) {
      notify(`Enter exact Mart ID "${terminateShop.id}" to confirm termination.`, 'error');
      return;
    }
    setFormBusy(true);
    try {
      const res = await terminateMartSubscription(terminateShop.id, {
        confirmShopId: terminateShop.id,
        targetStatus: terminateTargetStatus,
        reason: terminateReason.trim() || undefined,
      });
      notify(
        res.message ||
          `Subscription ${terminateTargetStatus === 'terminated' ? 'terminated' : 'expired'} for ${terminateShop.shopName}.`
      );
      setTerminateShop(null);
      setTerminateReason('');
      setTerminateConfirmText('');
      await fetchOverview();
    } catch (err: any) {
      notify(err?.message || 'Failed to terminate subscription.', 'error');
    } finally {
      setFormBusy(false);
    }
  };

  const openRenewModal = (shop: EnrichedShop) => {
    setExtendShop(shop);
    const targetPlan: SubscriptionPlanType = shop.plan === 'custom' ? '1_month' : shop.plan;
    const hrs = shop.hoursCount && shop.hoursCount > 0 ? shop.hoursCount : 2;
    const price = getDefaultPlanBasePrice(targetPlan, hrs, defaultPricing, shop);
    setExtendPlan(targetPlan);
    setExtendHours(String(hrs));
    setExtendStartMode(
      shop.status === 'expired' || shop.status === 'terminated' || shop.isLifetime ? 'now' : 'extend_current'
    );
    setExtendAgreedPrice(String(price));
    setExtendDiscountType(shop.discountType === 'percent' ? 'percent' : 'fixed');
    setExtendDiscount(String(shop.discountValue ?? 0));
    const discCalc = computeDiscountAndTotals({
      originalPrice: price,
      discountType: shop.discountType === 'percent' ? 'percent' : 'fixed',
      discountValue: shop.discountValue ?? 0,
      amountPaid: 0,
    });
    setExtendAmount(String(discCalc.finalAmount));
    setExtendManualDate('');
    setExtendMethod('Cash');
    setExtendRef('');
    setExtendNotes('');
  };

  const applyExtendPlanDefaults = (plan: SubscriptionPlanType, hoursVal?: string) => {
    setExtendPlan(plan);
    const hrs = Math.max(1, Number(hoursVal ?? extendHours) || 1);
    const price = getDefaultPlanBasePrice(plan, hrs, defaultPricing, extendShop);
    setExtendAgreedPrice(String(price));
    const discCalc = computeDiscountAndTotals({
      originalPrice: price,
      discountType: extendDiscountType,
      discountValue: Number(extendDiscount) || 0,
      amountPaid: 0,
    });
    setExtendAmount(String(discCalc.finalAmount));
    if (plan === 'lifetime') {
      setExtendManualDate('');
    }
  };

  const handleExtendSubscription = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!extendShop || formBusy) return;
    const agreed = Math.max(0, Number(extendAgreedPrice) || 0);
    const discVal = Math.max(0, Number(extendDiscount) || 0);
    if (extendDiscountType === 'percent' && discVal > 100) {
      notify('Percentage discount cannot exceed 100%.', 'error');
      return;
    }
    const calc = computeDiscountAndTotals({
      originalPrice: agreed,
      discountType: extendDiscountType,
      discountValue: discVal,
      amountPaid: Math.max(0, Number(extendAmount) || 0),
    });
    const paid = Math.max(0, Number(extendAmount) || 0);
    if (calc.discountAmount > agreed) {
      notify('Discount cannot exceed original fee.', 'error');
      return;
    }
    if (paid > calc.finalAmount) {
      notify('Amount Paid cannot exceed Final Payable Amount.', 'error');
      return;
    }
    setFormBusy(true);
    try {
      const res = await safeFetchJson(`/api/super-admin/shops/${extendShop.id}/extend-subscription`, {
        method: 'POST',
        body: JSON.stringify({
          plan: extendPlan,
          hoursCount: extendPlan === 'hourly' ? Number(extendHours) : undefined,
          startMode: extendStartMode,
          agreedPrice: agreed,
          discountType: extendDiscountType,
          discountValue: discVal,
          discount: calc.discountAmount,
          amountPaid: paid,
          manualExpiryAt: extendPlan !== 'lifetime' && extendManualDate ? extendManualDate : undefined,
          paymentMethod: extendMethod,
          transactionReference: extendRef.trim() || undefined,
          notes: extendNotes.trim() || undefined,
        }),
      });
      if (res.ok && res.data?.success) {
        const renewedShop = res.data.shop as EnrichedShop;
        const receiptNo = res.data.receiptNumber;
        setExtendShop(null);
        notify(
          `Renewed "${renewedShop.shopName}" (${formatPlanLabel(renewedShop.plan, renewedShop.hoursCount)}) · Receipt: ${receiptNo}.`
        );
        await fetchOverview();
      }
    } catch (err: any) {
      notify(err?.message || 'Failed to renew subscription.', 'error');
    } finally {
      setFormBusy(false);
    }
  };

  const handleQuickExtendExpiry = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickExtendShop || formBusy) return;
    setFormBusy(true);
    try {
      const res = await safeFetchJson(`/api/super-admin/shops/${quickExtendShop.id}/extend-expiry`, {
        method: 'POST',
        body: JSON.stringify({
          addHours: Number(quickAddHours) || 0,
          addDays: Number(quickAddDays) || 0,
          manualExpiryAt: quickManualDate ? `${quickManualDate}T23:59:59.999Z` : undefined,
          notes: quickNotes.trim() || undefined,
        }),
      });
      if (res.ok && res.data?.success) {
        setQuickExtendShop(null);
        notify(`Extended expiry for ${quickExtendShop.shopName}.`);
        await fetchOverview();
      }
    } catch (err: any) {
      notify(err?.message || 'Failed to extend expiry.', 'error');
    } finally {
      setFormBusy(false);
    }
  };

  const openPaymentModal = (shop: EnrichedShop) => {
    setEditingPayment(null);
    setPaymentShop(shop);
    const due = Math.max(0, shop.remainingBalance || 0);
    if (due > 0) {
      setPayMode('balance_settlement');
      setPayTotal(String(due));
      setPayDiscount('0');
      setPayPaid(String(due));
    } else {
      const base = getDefaultPlanBasePrice(shop.plan, shop.hoursCount || 1);
      setPayMode('subscription_charge');
      setPayTotal(String(base));
      setPayDiscount('0');
      setPayPaid(String(base));
    }
    setPayPlan(shop.plan);
    setPayDate(getLocalTodayIso());
    setPayMethod('Cash');
    setPayRef('');
    setPayNotes('');
  };

  const openEditPaymentModal = (payment: SubscriptionPaymentRecord) => {
    setPaymentShop(null);
    setEditingPayment(payment);
    setPayTotal(String(payment.totalAmount));
    setPayDiscount(String(payment.discount || 0));
    setPayPaid(String(payment.amountPaid));
    setPayDate(payment.paymentDate || getLocalTodayIso());
    setPayMethod(payment.paymentMethod);
    setPayRef(payment.transactionReference || '');
    setPayNotes(payment.notes || '');
  };

  const handleRecordPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if ((!paymentShop && !editingPayment) || formBusy) return;
    const totalAmt = Math.max(0, Number(payTotal) || 0);
    const discAmt = Math.max(0, Number(payDiscount) || 0);
    const paidAmt = Math.max(0, Number(payPaid) || 0);
    if (discAmt > totalAmt) {
      notify('Discount cannot exceed Total Amount.', 'error');
      return;
    }
    const finalAmt = roundPkr(Math.max(0, totalAmt - discAmt));
    if (paidAmt > finalAmt && payMode !== 'balance_settlement') {
      notify('Amount Paid cannot exceed Final Payable Amount.', 'error');
      return;
    }

    setFormBusy(true);
    try {
      if (editingPayment) {
        const res = await safeFetchJson(`/api/super-admin/payments/${editingPayment.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            totalAmount: totalAmt,
            discount: discAmt,
            amountPaid: paidAmt,
            paymentMethod: payMethod,
            paymentDate: payDate || getLocalTodayIso(),
            transactionReference: payRef.trim(),
            notes: payNotes.trim(),
          }),
        });
        if (res.ok && res.data?.success) {
          setEditingPayment(null);
          notify(`Updated receipt ${editingPayment.receiptNumber} (${formatRs(paidAmt)}).`);
          await fetchOverview();
        }
      } else if (paymentShop) {
        const res = await safeFetchJson('/api/super-admin/payments', {
          method: 'POST',
          body: JSON.stringify({
            shopId: paymentShop.id,
            plan: payPlan,
            paymentMode: payMode,
            durationLabel:
              payMode === 'balance_settlement'
                ? 'Remaining Balance Settlement'
                : formatPlanLabel(payPlan, paymentShop.hoursCount),
            totalAmount: totalAmt,
            discount: discAmt,
            amountPaid: paidAmt,
            paymentDate: payDate || getLocalTodayIso(),
            paymentMethod: payMethod,
            transactionReference: payRef.trim(),
            notes: payNotes.trim(),
          }),
        });
        if (res.ok && res.data?.success) {
          setPaymentShop(null);
          setPayRef('');
          setPayNotes('');
          notify(`Recorded ${formatRs(paidAmt)} (${res.data.payment?.receiptNumber}) for ${paymentShop.shopName}.`);
          await fetchOverview();
        }
      }
    } catch (err: any) {
      notify(err?.message || 'Failed to save payment record.', 'error');
    } finally {
      setFormBusy(false);
    }
  };

  const handlePrintReceipt = async (payment: SubscriptionPaymentRecord) => {
    const matchedShop = shops.find((s) => s.id === payment.shopId);
    const res = await printSubscriptionPaymentReceipt(payment, matchedShop);
    if (!res.ok) {
      notify(res.message, 'error');
    } else {
      notify(res.message);
    }
  };

  const handleDeleteShopConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteShop || formBusy) return;
    const deletedId = deleteShop.id;
    const deletedName = deleteShop.shopName;
    setFormBusy(true);
    try {
      const res = await safeFetchJson(`/api/super-admin/shops/${deletedId}`, {
        method: 'DELETE',
        body: JSON.stringify({ confirmText: deleteConfirmText.trim() }),
      });
      if (res.ok) {
        setDeleteShop(null);
        setDeleteConfirmText('');
        setShops((prev) => prev.filter((s) => s.id !== deletedId));
        if (martLookupResult?.id === deletedId) {
          setMartLookupResult(null);
          setMartLookupInput('');
        }
        if (editingShop?.id === deletedId) setEditingShop(null);
        if (extendShop?.id === deletedId) setExtendShop(null);
        if (terminateShop?.id === deletedId) setTerminateShop(null);
        if (historyShop?.id === deletedId) setHistoryShop(null);
        if (resetPwdShop?.id === deletedId) setResetPwdShop(null);
        if (quickExtendShop?.id === deletedId) setQuickExtendShop(null);
        if (paymentShop?.id === deletedId) setPaymentShop(null);
        notify(`Permanently deleted Mart "${deletedName}" (${deletedId}) with pre-delete archive.`);
        await fetchOverview();
      }
    } catch (err: any) {
      notify(err?.message || 'Failed to delete shop.', 'error');
    } finally {
      setFormBusy(false);
    }
  };

  const handleDeviceAction = async (deviceId: string, action: 'revoke' | 'restore' | 'delete') => {
    try {
      if (action === 'delete') {
        await safeFetchJson(`/api/super-admin/devices/${deviceId}`, { method: 'DELETE' });
        notify('Unauthorized device removed.');
      } else {
        await safeFetchJson(`/api/super-admin/devices/${deviceId}/${action}`, { method: 'POST', body: '{}' });
        notify(action === 'revoke' ? 'Device access revoked.' : 'Device access restored.');
      }
      await fetchOverview();
    } catch (err: any) {
      notify(err?.message || 'Device operation failed.', 'error');
    }
  };

  const handleDownloadSystemBackup = async () => {
    try {
      const res = await safeFetchJson('/api/super-admin/backup/export');
      if (res.ok && res.data) {
        const blob = new Blob([JSON.stringify(res.data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `WAQAS_POS_SUPERADMIN_BACKUP_${getLocalTodayIso()}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        URL.revokeObjectURL(url);
        notify('Full multi-shop system backup downloaded.');
      }
    } catch (err: any) {
      notify(err?.message || 'Backup export failed.', 'error');
    }
  };

  const handleSelectBackupFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        if (!parsed || (!Array.isArray(parsed.shops) && !parsed.shopDatabases)) {
          notify('Invalid multi-shop Super Admin backup file.', 'error');
          return;
        }
        setPendingBackupData(parsed);
        setBackupFileName(file.name);
      } catch {
        notify('Could not parse JSON backup file.', 'error');
      }
    };
    reader.readAsText(file);
  };

  const handleApplySystemRestore = async () => {
    if (!pendingBackupData) return;
    try {
      const res = await safeFetchJson('/api/super-admin/backup/import', {
        method: 'POST',
        body: JSON.stringify({ restoredData: pendingBackupData }),
      });
      if (res.ok) {
        setPendingBackupData(null);
        setBackupFileName('');
        if (backupInputRef.current) backupInputRef.current.value = '';
        notify('Multi-shop system backup restored cleanly.');
        await fetchOverview();
      }
    } catch (err: any) {
      notify(err?.message || 'System restore failed.', 'error');
    }
  };

  const handleChangeOwnPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ownNewPwd.length < 8) {
      notify('WAQAS POS Password must be at least 8 characters long.', 'error');
      return;
    }
    if (ownNewPwd !== ownConfirmPwd) {
      notify('New Password and Confirm Password do not match.', 'error');
      return;
    }
    try {
      const msg = await changeAccountPassword(ownCurrPwd, ownNewPwd);
      setOwnCurrPwd('');
      setOwnNewPwd('');
      setOwnConfirmPwd('');
      setIsChangeOwnPwdOpen(false);
      notify(msg);
      await fetchOverview();
    } catch (err: any) {
      notify(err?.message || 'Password update failed.', 'error');
    }
  };

  const handleRevokeOtherSessions = async () => {
    try {
      const msg = await revokeOtherSuperAdminSessions();
      notify(msg);
      await fetchOverview();
    } catch (err: any) {
      notify(err?.message || 'Failed to revoke other sessions.', 'error');
    }
  };

  const statusTextColor = (status: string) => {
    switch (status) {
      case 'active':
        return 'text-emerald-700 font-semibold';
      case 'expiring_soon':
        return 'text-amber-700 font-semibold';
      case 'suspended':
      case 'blocked':
      case 'expired':
      case 'terminated':
        return 'text-red-700 font-semibold';
      default:
        return 'text-slate-600 font-semibold';
    }
  };

  return (
    <div className="min-h-[100dvh] w-full bg-slate-50 text-slate-900 flex flex-col font-sans">
      {/* Top Bar: Clean 3-zone contract */}
      <header className="bg-white border-b border-slate-200 px-4 sm:px-8 h-16 flex items-center justify-between gap-6 shrink-0 sticky top-0 z-30">
        <span className="text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          WAQAS POS SOFTWARE
        </span>

        <nav className="hidden lg:flex items-center gap-4 text-xs xl:text-sm font-medium text-slate-600 overflow-x-auto">
          {(
            [
              { id: 'overview', label: 'Dashboard' },
              { id: 'packages', label: 'Packages' },
              { id: 'pricing', label: 'Price Settings' },
              { id: 'shops', label: 'Mart Accounts' },
              { id: 'alerts', label: `Expiry Alerts (${expiryAlerts.length})` },
              {
                id: 'requests',
                label: `Renewal Requests${
                  (metrics?.pendingRenewalRequests ?? renewalRequests.filter((r) => r.status === 'pending').length) > 0
                    ? ` (${metrics?.pendingRenewalRequests ?? renewalRequests.filter((r) => r.status === 'pending').length})`
                    : ''
                }`,
              },
              { id: 'subscriptions', label: 'Payments' },
              { id: 'history', label: 'Sub History' },
              { id: 'devices', label: 'Devices' },
              { id: 'security', label: 'Security' },
              { id: 'audit', label: 'Audit Logs' },
              { id: 'backup', label: 'Backup' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`py-5 border-b-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === tab.id
                  ? 'border-slate-900 text-slate-900 font-semibold'
                  : 'border-transparent hover:text-slate-900'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onOpenMyPosApp}
            data-testid="super-admin-header-my-pos"
            className="min-h-[40px] px-3.5 py-2 text-xs font-bold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer shadow-xs"
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            <span>MY POS APP</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('security')}
            className="min-h-[40px] px-3 py-2 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
          >
            <KeyRound className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Security</span>
          </button>
          {onExitApp && (
            <button
              type="button"
              onClick={onExitApp}
              data-testid="super-admin-header-exit"
              className="min-h-[40px] px-3 py-2 text-xs font-bold text-slate-950 bg-amber-400 hover:bg-amber-300 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer shadow-xs"
            >
              <X className="w-3.5 h-3.5" />
              <span>EXIT</span>
            </button>
          )}
          <button
            type="button"
            onClick={onSignOut}
            data-testid="super-admin-header-signout"
            className="min-h-[40px] px-4 py-2 text-xs font-bold text-white bg-red-600 hover:bg-red-700 rounded-lg flex items-center gap-1.5 whitespace-nowrap cursor-pointer shadow-xs"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>SIGN OUT</span>
          </button>
        </div>
      </header>

      {/* Mobile Navigation Tabs */}
      <div className="lg:hidden bg-white border-b border-slate-200 px-3 py-2 flex items-center gap-2 overflow-x-auto">
        {(
          [
            { id: 'overview', label: 'Dashboard' },
            { id: 'packages', label: 'Packages' },
            { id: 'pricing', label: 'Price Settings' },
            { id: 'shops', label: 'Mart Accounts' },
            { id: 'alerts', label: `Expiry Alerts (${expiryAlerts.length})` },
            {
              id: 'requests',
              label: `Renewal Requests (${metrics?.pendingRenewalRequests ?? renewalRequests.filter((r) => r.status === 'pending').length})`,
            },
            { id: 'subscriptions', label: 'Payments' },
            { id: 'history', label: 'Sub History' },
            { id: 'devices', label: 'Devices' },
            { id: 'security', label: 'Security' },
            { id: 'audit', label: 'Audit Logs' },
            { id: 'backup', label: 'Backup' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveTab(tab.id)}
            className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === tab.id
                ? 'bg-slate-900 text-white'
                : 'bg-slate-100 text-slate-700'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Subheader Metadata Strip (Zero-Pill Discipline) */}
      <div className="bg-white border-b border-slate-200 px-4 sm:px-8 py-3 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-slate-900">
            Super Admin Authority Console
          </span>
          <span aria-hidden="true">·</span>
          <span>{superAdminInfo?.fullName || authUser.fullName}</span>
          <span aria-hidden="true">·</span>
          <span className="font-mono">{superAdminInfo?.gmail || authUser.gmail || authUser.email}</span>
          <span aria-hidden="true">·</span>
          <span className="text-emerald-700 font-semibold">Fixed Super Admin Account · Registration Disabled</span>
        </div>

        <button
          type="button"
          onClick={fetchOverview}
          className="inline-flex items-center gap-1.5 text-slate-700 hover:text-slate-900 font-semibold cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
          <span>Refresh Data</span>
        </button>
      </div>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 sm:px-8 py-6 space-y-6">
        {overviewError && (
          <div
            role="alert"
            data-testid="super-admin-overview-error"
            className="rounded-xl border border-red-300 bg-red-50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-red-950 shadow-xs"
          >
            <div className="flex items-start gap-2.5 text-xs">
              <AlertCircle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold text-red-900">
                  {overviewError.isAuthError
                    ? 'Super Admin Session Expired or Requires Re-Authentication'
                    : 'Could Not Load Mart Accounts & Server Overview'}
                </p>
                <p className="text-red-800 mt-0.5 leading-relaxed">{overviewError.message}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={fetchOverview}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-white border border-red-300 text-red-900 hover:bg-red-100 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
                <span>Retry</span>
              </button>
              <button
                type="button"
                onClick={onSignOut}
                className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign Out & Re-login</span>
              </button>
            </div>
          </div>
        )}

        {/* Primary Super Admin Mode Selection Bar */}
        <section
          aria-label="Super Admin Primary Actions"
          className="grid grid-cols-1 sm:grid-cols-3 gap-3"
        >
          <button
            type="button"
            onClick={() => setActiveTab('shops')}
            data-testid="super-admin-action-mart-details"
            className={`text-left p-4 rounded-2xl border-2 transition-all cursor-pointer flex items-center gap-3.5 ${
              activeTab === 'shops'
                ? 'bg-slate-900 text-white border-slate-900 shadow-md'
                : 'bg-white text-slate-900 border-slate-200 hover:border-slate-900'
            }`}
          >
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                activeTab === 'shops' ? 'bg-white/15 text-amber-300' : 'bg-slate-100 text-slate-800'
              }`}
            >
              <Building2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-black tracking-tight uppercase">MART ACCOUNTS DETAILS</div>
              <div className={`text-xs mt-0.5 ${activeTab === 'shops' ? 'text-slate-300' : 'text-slate-500'}`}>
                View &amp; manage {shops.length} isolated Mart account(s)
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenMyPosApp}
            data-testid="super-admin-action-my-pos"
            className="text-left p-4 rounded-2xl border-2 border-emerald-600 bg-emerald-700 hover:bg-emerald-800 text-white transition-all cursor-pointer flex items-center gap-3.5 shadow-md"
          >
            <div className="w-11 h-11 rounded-xl bg-white/15 text-amber-300 flex items-center justify-center shrink-0">
              <ShoppingBag className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-black tracking-tight uppercase">MY POS APP</div>
              <div className="text-xs text-emerald-100 mt-0.5">
                Open your separate personal Super Admin POS
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={onSignOut}
            data-testid="super-admin-action-signout"
            className="text-left p-4 rounded-2xl border-2 border-red-200 bg-white hover:bg-red-50 hover:border-red-400 text-slate-900 transition-all cursor-pointer flex items-center gap-3.5"
          >
            <div className="w-11 h-11 rounded-xl bg-red-100 text-red-700 flex items-center justify-center shrink-0">
              <LogOut className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-black tracking-tight uppercase text-red-700">SIGN OUT</div>
              <div className="text-xs text-slate-500 mt-0.5">
                End session &amp; return to login screen
              </div>
            </div>
          </button>
        </section>

        {toast && (
          <div
            role="status"
            className={`p-3.5 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
              toast.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : 'bg-red-50 border-red-200 text-red-900'
            }`}
          >
            <div className="flex items-center gap-2">
              {toast.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-red-700 shrink-0" />
              )}
              <span>{toast.text}</span>
            </div>
            <button type="button" onClick={() => setToast(null)} className="cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {createdShopSummary && (
          <div className="p-5 rounded-2xl bg-emerald-50 border-2 border-emerald-400 text-emerald-950 shadow-sm space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-sm sm:text-base text-emerald-950">
                    Mart Account Saved Successfully!
                  </h3>
                  <p className="text-xs text-emerald-800">
                    Mart Name: <span className="font-bold">{createdShopSummary.shopName}</span> · Owner:{' '}
                    <span className="font-semibold">{createdShopSummary.ownerName}</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCreatedShopSummary(null)}
                className="p-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-800 hover:bg-emerald-100 cursor-pointer"
                aria-label="Close created summary"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="bg-white border border-emerald-300 rounded-xl p-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                    Generated Shop ID
                  </div>
                  <div className="font-mono font-bold text-sm text-slate-900 truncate">
                    {createdShopSummary.shopId}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => copyTextWithFeedback(createdShopSummary.shopId, 'summary-id')}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {copiedKey === 'summary-id' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedKey === 'summary-id' ? 'Copied!' : 'Copy Shop ID'}</span>
                </button>
              </div>

              <div className="bg-white border border-emerald-300 rounded-xl p-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                    Shop Username
                  </div>
                  <div className="font-mono font-bold text-sm text-slate-900 truncate">
                    {createdShopSummary.ownerUsername}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => copyTextWithFeedback(createdShopSummary.ownerUsername, 'summary-user')}
                  className="min-h-[38px] px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  {copiedKey === 'summary-user' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedKey === 'summary-user' ? 'Copied!' : 'Copy Username'}</span>
                </button>
              </div>

              <div className="bg-white border border-emerald-300 rounded-xl p-3 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700">
                    Plan &amp; Expiry
                  </div>
                  <div className="font-bold text-xs text-slate-900 truncate">
                    {createdShopSummary.planLabel || 'Active'}
                  </div>
                  <div className="font-mono text-[11px] text-emerald-800 truncate">
                    {createdShopSummary.expiryLabel || ''}
                  </div>
                </div>
                {createdShopSummary.payment && (
                  <button
                    type="button"
                    onClick={() => handlePrintReceipt(createdShopSummary.payment!)}
                    className="min-h-[38px] px-3 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Receipt</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* PAGE 1: MART SUBSCRIPTION DASHBOARD */}
        {activeTab === 'overview' && (() => {
          const periodPayments = payments.filter((p) => {
            if (overviewDateFrom && p.paymentDate < overviewDateFrom) return false;
            if (overviewDateTo && p.paymentDate > overviewDateTo) return false;
            return true;
          });
          const periodCollected = periodPayments.reduce((sum, p) => sum + (p.amountPaid || 0), 0);
          const pendingReqCount =
            metrics?.pendingRenewalRequests ?? renewalRequests.filter((r) => r.status === 'pending').length;

          return (
            <div className="space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h1 className="text-xl font-bold text-slate-900">Mart Subscription Dashboard</h1>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Click any KPI card to drill directly into Marts, expiry alerts, renewal requests, or PKR payment receipts.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2.5 py-1 text-xs">
                    <span className="text-slate-500 font-semibold">Period:</span>
                    <div className="w-32">
                      <AppDatePicker
                        value={overviewDateFrom}
                        onChange={setOverviewDateFrom}
                        placeholder="From date"
                        allowClear={true}
                        title="Dashboard Revenue From"
                      />
                    </div>
                    <span className="text-slate-400">–</span>
                    <div className="w-32">
                      <AppDatePicker
                        value={overviewDateTo}
                        onChange={setOverviewDateTo}
                        placeholder="To date"
                        allowClear={true}
                        title="Dashboard Revenue To"
                      />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={openCreateShop}
                    className="min-h-[42px] px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Create New Mart</span>
                  </button>
                </div>
              </div>

              {/* Clickable KPI Grid (8 Core Cards) */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
                <button
                  type="button"
                  onClick={() => {
                    setShopStatusFilter('all');
                    setActiveTab('shops');
                  }}
                  className="text-left bg-white border border-slate-200 hover:border-slate-900 rounded-xl p-4 transition-colors cursor-pointer"
                >
                  <div className="text-xs text-slate-500 flex items-center justify-between">
                    <span>Total Mart Accounts</span>
                    <Building2 className="w-3.5 h-3.5 text-slate-400" />
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {metrics?.totalShops ?? shops.length}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {metrics?.lifetimeShops ?? 0} Lifetime · {metrics?.totalOwners ?? 0} Owners
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShopStatusFilter('active');
                    setActiveTab('shops');
                  }}
                  className="text-left bg-white border border-slate-200 hover:border-emerald-600 rounded-xl p-4 transition-colors cursor-pointer"
                >
                  <div className="text-xs text-slate-500 flex items-center justify-between">
                    <span>Active Subscriptions</span>
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                    {metrics?.activeShops ?? 0}
                  </div>
                  <div className="text-[11px] text-amber-700 font-semibold mt-1">
                    {metrics?.expiringSoon ?? 0} Expiring within 7 days
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShopStatusFilter('expired');
                    setActiveTab('shops');
                  }}
                  className="text-left bg-white border border-slate-200 hover:border-red-600 rounded-xl p-4 transition-colors cursor-pointer"
                >
                  <div className="text-xs text-slate-500 flex items-center justify-between">
                    <span>Expired Marts (Locked)</span>
                    <Ban className="w-3.5 h-3.5 text-red-600" />
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-red-700 mt-1">
                    {metrics?.expiredShops ?? 0}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {(metrics?.suspendedShops ?? 0) + (metrics?.blockedShops ?? 0)} Suspended / Blocked
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('requests')}
                  className="text-left bg-white border border-slate-200 hover:border-amber-500 rounded-xl p-4 transition-colors cursor-pointer"
                >
                  <div className="text-xs text-slate-500 flex items-center justify-between">
                    <span>Pending Renewal Requests</span>
                    <ClipboardCheck className="w-3.5 h-3.5 text-amber-600" />
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-amber-700 mt-1">
                    {pendingReqCount}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {renewalRequests.length} Total requests logged
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('alerts')}
                  className="text-left bg-white border border-slate-200 hover:border-amber-500 rounded-xl p-4 transition-colors cursor-pointer"
                >
                  <div className="text-xs text-slate-500 flex items-center justify-between">
                    <span>Expiry Milestone Alerts</span>
                    <Bell className="w-3.5 h-3.5 text-amber-600" />
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                    {expiryAlerts.length}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {expiryAlerts.filter((a) => !a.readByShopAt).length} Unread by Marts
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSubPayStatusFilter('Paid');
                    setActiveTab('subscriptions');
                  }}
                  className="text-left bg-white border border-slate-200 hover:border-emerald-600 rounded-xl p-4 transition-colors cursor-pointer"
                >
                  <div className="text-xs text-slate-500 flex items-center justify-between">
                    <span>{overviewDateFrom || overviewDateTo ? 'Period Collected' : 'Collected (PKR)'}</span>
                    <CreditCard className="w-3.5 h-3.5 text-emerald-700" />
                  </div>
                  <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1 truncate">
                    {formatRs(overviewDateFrom || overviewDateTo ? periodCollected : (metrics?.amountReceived ?? 0))}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    This month: {formatRs(metrics?.thisMonthIncome ?? 0)}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setSubPayStatusFilter('Partially Paid');
                    setActiveTab('subscriptions');
                  }}
                  className="text-left bg-white border border-slate-200 hover:border-amber-600 rounded-xl p-4 transition-colors cursor-pointer"
                >
                  <div className="text-xs text-slate-500 flex items-center justify-between">
                    <span>Pending Dues (PKR)</span>
                    <TrendingUp className="w-3.5 h-3.5 text-red-600" />
                  </div>
                  <div className="text-xl font-bold font-mono tabular-nums text-red-700 mt-1 truncate">
                    {formatRs(metrics?.outstandingBalance ?? 0)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {metrics?.totalRenewals ?? 0} Renewals completed
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('devices')}
                  className="text-left bg-white border border-slate-200 hover:border-slate-900 rounded-xl p-4 transition-colors cursor-pointer"
                >
                  <div className="text-xs text-slate-500 flex items-center justify-between">
                    <span>Connected Terminals</span>
                    <Smartphone className="w-3.5 h-3.5 text-emerald-600" />
                  </div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                    {metrics?.onlineDevices ?? 0}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1">
                    {metrics?.offlineDevices ?? 0} Offline · {metrics?.revokedDevices ?? 0} Revoked
                  </div>
                </button>
              </div>

              {/* Subscription Navigation Quick Launch Strip + Package Distribution */}
              <div className="bg-white border border-slate-200 rounded-xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div className="text-xs font-bold uppercase tracking-wide text-slate-700">
                    9 Subscription Packages Distribution
                  </div>
                  <div className="flex items-center gap-2 text-xs">
                    <button
                      type="button"
                      onClick={() => setActiveTab('packages')}
                      className="text-emerald-700 hover:underline font-semibold cursor-pointer"
                    >
                      Configure Packages
                    </button>
                    <span className="text-slate-300">|</span>
                    <button
                      type="button"
                      onClick={() => setActiveTab('pricing')}
                      className="text-slate-800 hover:underline font-semibold cursor-pointer"
                    >
                      Price &amp; Discount Rules
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-2 text-xs">
                  {ALL_NINE_PLANS_ORDER.map((planItem) => {
                    const pkg = packages.find((p) => p.planKey === planItem.id);
                    const count = shops.filter((s) => s.plan === planItem.id).length;
                    const price = pkg?.defaultPrice ?? getDefaultPlanBasePrice(planItem.id, 1);
                    return (
                      <button
                        key={planItem.id}
                        type="button"
                        onClick={() => {
                          setSubPlanFilter(planItem.id);
                          setActiveTab('subscriptions');
                        }}
                        className="p-2.5 rounded-xl border border-slate-200 hover:border-slate-900 bg-slate-50 text-left cursor-pointer transition-colors"
                      >
                        <div className="font-bold text-slate-900 truncate">{planItem.shortTitle}</div>
                        <div className="font-mono font-extrabold tabular-nums text-base text-emerald-700 mt-0.5">
                          {count}
                        </div>
                        <div className="font-mono text-[10px] text-slate-500 truncate">{formatRs(price)}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Recent Shops & Recent Subscription Lifecycle Split */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-900">Mart Subscriptions Countdown</h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('shops')}
                      className="text-xs font-semibold text-slate-700 hover:text-slate-900 cursor-pointer"
                    >
                      View All Marts
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {shops.slice(0, 6).map((s) => (
                      <div key={s.id} className="px-5 py-3 flex items-center justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">
                            {s.shopName} <span className="font-mono text-slate-500">({s.id})</span>
                          </div>
                          <div className="text-slate-500 truncate font-mono text-[11px]">
                            User ID: {s.userId || `USR-${s.id}`} · {formatPlanLabel(s.plan, s.hoursCount)}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className={statusTextColor(s.status)}>{s.status.toUpperCase()}</div>
                          <div className="font-mono tabular-nums text-[11px] text-emerald-700 font-semibold">
                            {formatExpiryCountdown(s)}
                          </div>
                        </div>
                      </div>
                    ))}
                    {shops.length === 0 && (
                      <div className="p-8 text-center text-xs text-slate-500">
                        No Marts registered yet. Create your first Mart account above.
                      </div>
                    )}
                  </div>
                </div>

                <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                  <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                    <h2 className="text-sm font-bold text-slate-900">Recent Subscription History</h2>
                    <button
                      type="button"
                      onClick={() => setActiveTab('history')}
                      className="text-xs font-semibold text-slate-700 hover:text-slate-900 cursor-pointer"
                    >
                      Full Timeline
                    </button>
                  </div>
                  <div className="divide-y divide-slate-100">
                    {subscriptionHistory.slice(0, 6).map((ev) => (
                      <div key={ev.id} className="px-5 py-3 flex items-start justify-between gap-3 text-xs">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate">
                            {ev.eventType} · {ev.shopName}
                          </div>
                          <div className="text-slate-500 font-mono truncate text-[11px]">
                            {ev.durationLabel || ev.plan || 'Subscription'} · {ev.actor}
                          </div>
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                          {new Date(ev.timestamp).toLocaleDateString('en-PK')}
                        </div>
                      </div>
                    ))}
                    {subscriptionHistory.length === 0 && (
                      <div className="p-8 text-center text-xs text-slate-500">
                        No subscription lifecycle events logged yet.
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {/* PAGE 2: SUBSCRIPTION PACKAGE SETTINGS */}
        {activeTab === 'packages' && (
          <PackageSettingsTab packages={packages} onRefresh={fetchOverview} notify={notify} />
        )}

        {/* PAGE 3: SUBSCRIPTION PRICE SETTINGS */}
        {activeTab === 'pricing' && (
          <PriceSettingsTab
            defaultPricing={defaultPricing}
            packages={packages}
            pricingHistory={pricingHistory}
            shops={shops}
            onRefresh={fetchOverview}
            notify={notify}
          />
        )}

        {/* PAGE 4: MART ACCOUNT SUBSCRIPTION DETAILS */}
        {activeTab === 'shops' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-xl font-bold text-slate-900">Mart Account Subscription Details</h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Permanent Mart IDs &amp; User IDs, live server-synced expiry countdowns, and isolated POS databases.
                </p>
              </div>
              <button
                type="button"
                onClick={openCreateShop}
                className="min-h-[44px] px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-semibold flex items-center gap-2 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>Create Mart Account</span>
              </button>
            </div>

            {/* Quick Select & Action by Permanent Mart ID or User ID */}
            <div className="bg-slate-900 text-white rounded-xl p-4 space-y-3 border border-slate-800">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-white">Quick Subscription Control by Mart ID or User ID</h2>
                  <p className="text-[11px] text-slate-300">
                    Enter an existing permanent Mart ID (e.g. SHOP-WM-101) or Owner User ID (e.g. USR-SHOP-WM-101) to renew, upgrade, or manually terminate using the exact same account.
                  </p>
                </div>
              </div>
              <form onSubmit={handleLookupMartById} className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={martLookupInput}
                  onChange={(e) => {
                    setMartLookupInput(e.target.value);
                    setMartLookupError(null);
                  }}
                  placeholder="Enter permanent Mart ID or User ID..."
                  className="flex-1 min-w-[220px] min-h-[40px] px-3 py-2 rounded-lg bg-slate-950 border border-slate-700 text-xs font-mono text-white placeholder:text-slate-400 focus:outline-none focus:border-amber-400"
                />
                <button
                  type="submit"
                  disabled={martLookupBusy}
                  className="min-h-[40px] px-4 py-2 rounded-lg bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {martLookupBusy ? 'Finding...' : 'Select Mart'}
                </button>
                {martLookupResult && (
                  <button
                    type="button"
                    onClick={() => {
                      setMartLookupInput('');
                      setMartLookupResult(null);
                      setMartLookupError(null);
                    }}
                    className="min-h-[40px] px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </form>
              {martLookupError && <div className="text-xs text-red-300 font-semibold">{martLookupError}</div>}
              {martLookupResult && (
                <div className="p-3 rounded-lg bg-slate-950 border border-slate-700 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs">
                  <div className="space-y-0.5">
                    <div className="font-bold text-white">
                      {martLookupResult.shopName} · <span className="font-mono text-amber-300">{martLookupResult.id}</span> ·{' '}
                      <span className="font-mono text-emerald-300">{martLookupResult.userId || `USR-${martLookupResult.id}`}</span>
                    </div>
                    <div className="text-slate-300">
                      Package: <strong>{formatPlanLabel(martLookupResult.plan, martLookupResult.hoursCount)}</strong> · Status:{' '}
                      <strong className="uppercase">{martLookupResult.status}</strong> · Countdown:{' '}
                      <span className="font-mono">{formatExpiryCountdown(martLookupResult)}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => openRenewModal(martLookupResult)}
                      className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-bold cursor-pointer"
                    >
                      Assign / Renew Plan
                    </button>
                    <button
                      type="button"
                      onClick={() => openTerminateModal(martLookupResult, 'terminated')}
                      className="px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-500 text-white font-bold cursor-pointer"
                    >
                      Terminate Subscription
                    </button>
                    <button
                      type="button"
                      onClick={() => setHistoryShop(martLookupResult)}
                      className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold cursor-pointer"
                    >
                      History
                    </button>
                    {martLookupResult.id !== 'SHOP-WM-001' && (
                      <button
                        type="button"
                        onClick={() => {
                          setDeleteShop(martLookupResult);
                          setDeleteConfirmText('');
                        }}
                        className="px-3 py-1.5 rounded-lg bg-red-900/80 hover:bg-red-800 text-red-100 border border-red-700 font-bold cursor-pointer inline-flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Delete Mart</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Search & Status Filter */}
            <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[220px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={shopSearch}
                  onChange={(e) => setShopSearch(e.target.value)}
                  placeholder="Search Mart name, Mart ID, User ID, owner, username, or mobile..."
                  className="w-full min-h-[40px] pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 text-xs focus:outline-none focus:border-slate-900"
                />
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
                {['all', 'active', 'expiring_soon', 'expired', 'terminated', 'suspended', 'blocked', 'inactive'].map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setShopStatusFilter(st)}
                    className={`px-3 py-1.5 rounded-md text-xs font-semibold capitalize whitespace-nowrap cursor-pointer ${
                      shopStatusFilter === st ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {st.replace('_', ' ')}
                  </button>
                ))}
              </div>
            </div>

            {/* Shops Table */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="py-3 px-4">Mart Name &amp; Permanent IDs</th>
                      <th className="py-3 px-4">Owner &amp; Login</th>
                      <th className="py-3 px-4">Package &amp; Live Countdown</th>
                      <th className="py-3 px-4 text-right">Due (PKR)</th>
                      <th className="py-3 px-4">Devices</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredShops.map((shop) => (
                      <tr key={shop.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <div className="font-bold text-slate-900">{shop.shopName}</div>
                          <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                            <span className="font-mono text-[11px] text-slate-600">Mart ID: {shop.id}</span>
                            <button
                              type="button"
                              onClick={() => copyTextWithFeedback(shop.id, `row-id-${shop.id}`)}
                              className="text-slate-400 hover:text-slate-900 cursor-pointer"
                              title="Copy Mart ID"
                            >
                              {copiedKey === `row-id-${shop.id}` ? (
                                <Check className="w-3 h-3 text-emerald-600" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                            </button>
                          </div>
                          <div className="font-mono text-[10px] text-slate-500">
                            User ID: {shop.userId || `USR-${shop.id}`}
                          </div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-800">{shop.ownerName}</div>
                          <div className="flex items-center gap-1.5 font-mono text-[11px] text-slate-500 mt-0.5 flex-wrap">
                            <span>{shop.ownerUsername || shop.email}</span>
                            {shop.ownerUsername && (
                              <button
                                type="button"
                                onClick={() => copyTextWithFeedback(shop.ownerUsername!, `row-user-${shop.id}`)}
                                className="text-slate-400 hover:text-slate-900 cursor-pointer"
                                title="Copy Username"
                              >
                                {copiedKey === `row-user-${shop.id}` ? (
                                  <Check className="w-3 h-3 text-emerald-600" />
                                ) : (
                                  <Copy className="w-3 h-3" />
                                )}
                              </button>
                            )}
                            <span>· {shop.phone || 'No Phone'}</span>
                          </div>
                          {shop.hasOwnerLogin === false && (
                            <div className="text-[11px] font-semibold text-amber-700 mt-0.5">
                              Password not set yet — click Set Password
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-800">
                            {formatPlanLabel(shop.plan, shop.hoursCount)}
                          </div>
                          <div className="font-mono tabular-nums text-[11px] text-slate-500">
                            {formatExpiryReadable(shop)}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums font-bold text-emerald-700">
                            {formatExpiryCountdown(shop)}
                          </div>
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-slate-900">
                          {formatRs(shop.remainingBalance || 0)}
                          <div className="text-[10px] font-sans text-slate-500">
                            {shop.paymentStatus || ((shop.remainingBalance || 0) <= 0 ? 'Paid' : (shop.totalPaid || 0) > 0 ? 'Partially Paid' : 'Unpaid')}
                          </div>
                        </td>
                        <td className="py-3 px-4 font-mono tabular-nums text-slate-700">
                          {shop.onlineDeviceCount || 0} online / {shop.deviceCount || 0} active
                        </td>
                        <td className="py-3 px-4">
                          <span className={statusTextColor(shop.status)}>{shop.status.toUpperCase()}</span>
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center justify-end gap-1.5 flex-wrap">
                            <button
                              type="button"
                              onClick={() => openEditShop(shop)}
                              className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg font-semibold cursor-pointer inline-flex items-center gap-1"
                              title="Edit Shop"
                            >
                              <Edit2 className="w-3 h-3" />
                              <span>Edit</span>
                            </button>

                            {shop.status === 'active' || shop.status === 'expiring_soon' ? (
                              <button
                                type="button"
                                onClick={() => handleSetShopStatus(shop, 'suspended')}
                                className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg font-semibold cursor-pointer inline-flex items-center gap-1"
                              >
                                <Pause className="w-3 h-3" />
                                <span>Suspend</span>
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleSetShopStatus(shop, 'active')}
                                className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg font-semibold cursor-pointer inline-flex items-center gap-1"
                              >
                                <Play className="w-3 h-3" />
                                <span>Activate</span>
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => {
                                setResetPwdShop(shop);
                                setResetOwnerUsername(shop.ownerUsername || '');
                                setNewOwnerPwd('');
                                setConfirmOwnerPwd('');
                                setShowResetPwd(false);
                              }}
                              className={`px-2.5 py-1.5 rounded-lg font-semibold cursor-pointer inline-flex items-center gap-1 ${
                                shop.hasOwnerLogin === false
                                  ? 'bg-amber-500 hover:bg-amber-400 text-slate-950'
                                  : 'bg-slate-100 hover:bg-slate-200 text-slate-800'
                              }`}
                            >
                              <KeyRound className="w-3 h-3" />
                              <span>{shop.hasOwnerLogin === false ? 'Set Password' : 'Reset Pwd'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => openRenewModal(shop)}
                              className="px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-lg font-semibold cursor-pointer inline-flex items-center gap-1"
                            >
                              <RefreshCw className="w-3 h-3" />
                              <span>Renew</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => openTerminateModal(shop, 'terminated')}
                              data-testid={`terminate-shop-${shop.id}`}
                              className="px-2.5 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-lg font-semibold cursor-pointer inline-flex items-center gap-1"
                              title="Manually Terminate / Expire Subscription"
                            >
                              <Ban className="w-3 h-3" />
                              <span>Terminate</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => setHistoryShop(shop)}
                              className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-semibold cursor-pointer inline-flex items-center gap-1"
                              title="Subscription & Payment History"
                            >
                              <History className="w-3 h-3" />
                              <span>History</span>
                            </button>

                            {shop.id !== 'SHOP-WM-001' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setDeleteShop(shop);
                                  setDeleteConfirmText('');
                                }}
                                className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg cursor-pointer"
                                title="Delete Shop"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                    {filteredShops.length === 0 && (
                      <tr>
                        <td colSpan={7} className="py-10 text-center text-slate-500">
                          No shops match your search criteria.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* PAGE 5: SUBSCRIPTION EXPIRY ALERTS */}
        {activeTab === 'alerts' && (
          <ExpiryAlertsTab alerts={expiryAlerts} shops={shops} onRefresh={fetchOverview} />
        )}

        {/* PAGE 6: RENEWAL REQUESTS */}
        {activeTab === 'requests' && (
          <RenewalRequestsTab
            requests={renewalRequests}
            shops={shops}
            packages={packages}
            defaultPricing={defaultPricing}
            nowMs={nowMs}
            onRefresh={fetchOverview}
            notify={notify}
          />
        )}

        {/* PAGE 7: PAYMENT MANAGEMENT & PKR RECEIPTS */}
        {activeTab === 'subscriptions' && (
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-xl font-bold text-slate-900">Payment Management &amp; PKR Billing</h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Track Paid / Partially Paid / Unpaid subscriptions, settle dues, record payments, and print PKR receipts.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('pricing')}
                  className="min-h-[40px] px-3.5 py-2 border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Tag className="w-3.5 h-3.5" />
                  <span>Price &amp; Discount Rules</span>
                </button>
                <button
                  type="button"
                  onClick={openCreateShop}
                  className="min-h-[40px] px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Create Mart Subscription</span>
                </button>
              </div>
            </div>

            {/* Payment KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-[11px] font-semibold text-slate-500 uppercase">Total Billed</div>
                <div className="text-lg font-bold font-mono tabular-nums text-slate-900 mt-1 truncate">
                  {formatRs(metrics?.totalIncome ?? 0)}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-[11px] font-semibold text-slate-500 uppercase">Collected (PKR)</div>
                <div className="text-lg font-bold font-mono tabular-nums text-emerald-700 mt-1 truncate">
                  {formatRs(metrics?.amountReceived ?? 0)}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-[11px] font-semibold text-slate-500 uppercase">Pending Due</div>
                <div className="text-lg font-bold font-mono tabular-nums text-red-700 mt-1 truncate">
                  {formatRs(metrics?.outstandingBalance ?? 0)}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-[11px] font-semibold text-slate-500 uppercase">Paid Marts</div>
                <div className="text-xl font-bold font-mono tabular-nums text-emerald-700 mt-1">
                  {shops.filter((s) => (s.remainingBalance || 0) <= 0).length}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-[11px] font-semibold text-slate-500 uppercase">Partial / Unpaid</div>
                <div className="text-xl font-bold font-mono tabular-nums text-amber-700 mt-1">
                  {shops.filter((s) => (s.remainingBalance || 0) > 0).length}
                </div>
              </div>
              <div className="bg-white border border-slate-200 rounded-xl p-3.5">
                <div className="text-[11px] font-semibold text-slate-500 uppercase">Receipts Count</div>
                <div className="text-xl font-bold font-mono tabular-nums text-slate-900 mt-1">
                  {payments.length}
                </div>
              </div>
            </div>

            {/* Search & Filters for Subscription Billing & Receipts */}
            <div className="bg-white border border-slate-200 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
              <div className="relative lg:col-span-2">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={subSearch}
                  onChange={(e) => setSubSearch(e.target.value)}
                  placeholder="Search Mart, Shop ID, receipt # or TRX ref..."
                  className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 focus:outline-none focus:border-slate-900"
                />
              </div>
              <select
                value={subPlanFilter}
                onChange={(e) => setSubPlanFilter(e.target.value)}
                className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold"
              >
                <option value="all">All 9 Packages</option>
                {ALL_NINE_PLANS_ORDER.map((pl) => (
                  <option key={pl.id} value={pl.id}>
                    {formatPlanLabel(pl.id)}
                  </option>
                ))}
              </select>
              <select
                value={subStatusFilter}
                onChange={(e) => setSubStatusFilter(e.target.value)}
                className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold"
              >
                <option value="all">All Account Statuses</option>
                <option value="active">Active</option>
                <option value="expiring_soon">Expiring Soon</option>
                <option value="expired">Expired</option>
                <option value="suspended">Suspended</option>
                <option value="blocked">Blocked</option>
              </select>
              <select
                value={subPayStatusFilter}
                onChange={(e) => setSubPayStatusFilter(e.target.value)}
                className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold"
              >
                <option value="all">All Payment Statuses</option>
                <option value="Paid">Paid</option>
                <option value="Partially Paid">Partially Paid</option>
                <option value="Unpaid">Unpaid</option>
              </select>
              <div className="grid grid-cols-2 gap-1.5">
                <AppDatePicker
                  value={payDateFrom}
                  onChange={setPayDateFrom}
                  placeholder="From"
                  allowClear={true}
                  title="Receipts From Date"
                />
                <AppDatePicker
                  value={payDateTo}
                  onChange={setPayDateTo}
                  placeholder="To"
                  allowClear={true}
                  title="Receipts To Date"
                />
              </div>
            </div>

            {/* Mart Subscriptions & Billing Table */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900">
                  Mart Billing &amp; Balance Ledger ({filteredSubscriptionShops.length})
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="py-3 px-4">Mart</th>
                      <th className="py-3 px-4">Plan &amp; Countdown</th>
                      <th className="py-3 px-4">Activation · Expiry</th>
                      <th className="py-3 px-4 text-right">Fee / Disc / Final</th>
                      <th className="py-3 px-4 text-right">Paid / Due (PKR)</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredSubscriptionShops.map((s) => {
                      const agreed = s.agreedPrice ?? s.totalIncome ?? 0;
                      const disc = s.discount ?? 0;
                      const finalAmt = s.finalPrice ?? Math.max(0, agreed - disc);
                      const paidAmt = s.totalPaid ?? 0;
                      const dueAmt = s.remainingBalance ?? 0;
                      const paySt =
                        s.paymentStatus || (dueAmt <= 0 ? 'Paid' : paidAmt > 0 ? 'Partially Paid' : 'Unpaid');
                      const isLifetime = Boolean(s.isLifetime || s.plan === 'lifetime' || s.expiryDate === 'LIFETIME');
                      return (
                        <tr key={s.id} className="hover:bg-slate-50">
                          <td className="py-3 px-4">
                            <div className="font-bold text-slate-900">{s.shopName}</div>
                            <div className="font-mono text-[11px] text-slate-500">
                              {s.id} · {s.ownerName}
                            </div>
                          </td>
                          <td className="py-3 px-4">
                            <div className="font-semibold text-slate-900">
                              {formatPlanLabel(s.plan, s.hoursCount)}
                            </div>
                            <div className="text-[11px] font-mono tabular-nums font-semibold text-emerald-700">
                              {formatExpiryCountdown(s)}
                            </div>
                          </td>
                          <td className="py-3 px-4 font-mono tabular-nums text-[11px] text-slate-600">
                            <div>Start: {s.startDate}</div>
                            <div className={isLifetime ? 'font-bold text-indigo-700' : 'text-slate-800'}>
                              {isLifetime ? 'LIFETIME — NO EXPIRY' : formatExpiryReadable(s)}
                            </div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums text-[11px]">
                            <div className="text-slate-600">{formatRs(agreed)}</div>
                            {disc > 0 && (
                              <div className="text-amber-700">
                                -{formatRs(disc)}{s.discountType === 'percent' ? ` (${s.discountValue || 0}%)` : ''}
                              </div>
                            )}
                            <div className="font-bold text-slate-900">Final: {formatRs(finalAmt)}</div>
                          </td>
                          <td className="py-3 px-4 text-right font-mono tabular-nums">
                            <div className="text-emerald-700 font-bold">{formatRs(paidAmt)}</div>
                            <div className={dueAmt > 0 ? 'text-red-700 font-bold' : 'text-slate-400'}>
                              Due: {formatRs(dueAmt)}
                            </div>
                            <div className="text-[10px] font-sans font-semibold text-slate-600">{paySt}</div>
                          </td>
                          <td className="py-3 px-4">
                            <span className={statusTextColor(s.status)}>{s.status.toUpperCase()}</span>
                          </td>
                          <td className="py-3 px-4 text-right">
                            <div className="inline-flex items-center justify-end gap-1.5 flex-wrap">
                              <button
                                type="button"
                                onClick={() => openRenewModal(s)}
                                className="px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg font-semibold cursor-pointer"
                              >
                                Renew
                              </button>
                              <button
                                type="button"
                                onClick={() => openPaymentModal(s)}
                                className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-semibold cursor-pointer"
                              >
                                {dueAmt > 0 ? 'Settle Due' : 'Pay'}
                              </button>
                              {!isLifetime && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setQuickExtendShop(s);
                                    setQuickAddHours('0');
                                    setQuickAddDays('1');
                                    setQuickManualDate('');
                                    setQuickNotes('');
                                  }}
                                  className="px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-lg font-semibold cursor-pointer"
                                >
                                  +Time
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setHistoryShop(s)}
                                className="px-2 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg font-semibold cursor-pointer"
                                title="Subscription & Payment History"
                              >
                                <History className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                    {filteredSubscriptionShops.length === 0 && (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-slate-500">
                          No Mart subscription records match the current filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Confirmed PKR Payment Receipts */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900">
                  Confirmed PKR Payment Receipts ({filteredPayments.length})
                </h2>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="py-3 px-4">Receipt #</th>
                      <th className="py-3 px-4">Mart</th>
                      <th className="py-3 px-4">Plan &amp; Mode</th>
                      <th className="py-3 px-4">Method &amp; Date</th>
                      <th className="py-3 px-4 text-right">Final / Paid / Due</th>
                      <th className="py-3 px-4">Status</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredPayments.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="py-3 px-4 font-mono font-semibold text-slate-900">{p.receiptNumber}</td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{p.shopName}</div>
                          <div className="font-mono text-[11px] text-slate-500">{p.shopId}</div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-800">{p.durationLabel || formatPlanLabel(p.plan, p.hoursCount)}</div>
                          {p.paymentMode === 'balance_settlement' && (
                            <div className="text-[11px] text-blue-700 font-semibold">Balance Settlement</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          <div>
                            {p.paymentMethod} · <span className="font-mono">{p.paymentDate}</span>
                          </div>
                          {p.transactionReference && (
                            <div className="text-[11px] font-mono text-slate-500">Ref: {p.transactionReference}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums">
                          <div className="text-[11px] text-slate-500">
                            Final: {formatRs(p.finalAmount ?? p.totalAmount)}
                            {(p.discount || 0) > 0 ? ` (Disc ${formatRs(p.discount || 0)})` : ''}
                          </div>
                          <div className="font-bold text-emerald-700">{formatRs(p.amountPaid)}</div>
                          {(p.remainingBalance || 0) > 0 && (
                            <div className="text-[11px] text-amber-700">Due: {formatRs(p.remainingBalance || 0)}</div>
                          )}
                        </td>
                        <td className="py-3 px-4 font-semibold text-slate-800">{p.status}</td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditPaymentModal(p)}
                              className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg font-semibold cursor-pointer inline-flex items-center gap-1"
                            >
                              <Edit2 className="w-3 h-3" />
                              <span>Edit</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handlePrintReceipt(p)}
                              className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg font-semibold cursor-pointer inline-flex items-center gap-1"
                            >
                              <Printer className="w-3 h-3" />
                              <span>Receipt</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {filteredPayments.length === 0 && (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-slate-500">
                          No subscription payments match your filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* PAGE 8: PERMANENT SUBSCRIPTION HISTORY */}
        {activeTab === 'history' && (
          <SubscriptionHistoryTab events={subscriptionHistory} shops={shops} />
        )}

        {/* TAB 4: DEVICES MONITOR */}
        {activeTab === 'devices' && (
          <div className="space-y-4">
            <div>
              <h1 className="text-xl font-bold text-slate-900">Registered Terminals Across All Shops</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Monitor live SSE connections, revoke unauthorized phones/PCs, or permanently remove terminals.
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                    <tr>
                      <th className="py-3 px-4">Shop</th>
                      <th className="py-3 px-4">Device Name & ID</th>
                      <th className="py-3 px-4">Platform / Browser</th>
                      <th className="py-3 px-4">Connection</th>
                      <th className="py-3 px-4">Authorization</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {devices.map((d) => (
                      <tr key={d.deviceId} className="hover:bg-slate-50">
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{d.shopName || 'WAQAS MART'}</div>
                          <div className="font-mono text-[11px] text-slate-500">{d.shopId || 'SHOP-WM-001'}</div>
                        </td>
                        <td className="py-3 px-4">
                          <div className="font-semibold text-slate-900">{d.deviceName}</div>
                          <div className="font-mono text-[11px] text-slate-500">{d.deviceId}</div>
                        </td>
                        <td className="py-3 px-4 text-slate-600">
                          {d.deviceType} · {d.os} · {d.browser}
                        </td>
                        <td className="py-3 px-4">
                          <span
                            className={
                              d.connectionState === 'online'
                                ? 'text-emerald-700 font-semibold'
                                : 'text-slate-500'
                            }
                          >
                            {d.connectionState === 'online' ? 'Connected' : 'Offline'}
                          </span>
                        </td>
                        <td className="py-3 px-4">
                          <span className={statusTextColor(d.status)}>{d.status.toUpperCase()}</span>
                        </td>
                        <td className="py-3 px-4 text-right">
                          <div className="inline-flex gap-1.5">
                            {d.status === 'active' ? (
                              <button
                                type="button"
                                onClick={() => handleDeviceAction(d.deviceId, 'revoke')}
                                className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-lg font-semibold cursor-pointer"
                              >
                                Revoke
                              </button>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleDeviceAction(d.deviceId, 'restore')}
                                className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-lg font-semibold cursor-pointer"
                              >
                                Restore
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeviceAction(d.deviceId, 'delete')}
                              className="px-2.5 py-1.5 bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 rounded-lg font-semibold cursor-pointer"
                            >
                              Remove
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                    {devices.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-500">
                          No registered terminals found.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: SECURITY SETTINGS */}
        {activeTab === 'security' && (
          <div className="space-y-6 max-w-4xl">
            <div>
              <h1 className="text-xl font-bold text-slate-900">Super Admin Security Settings</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Fixed single-admin account protection, public registration lock, and password management.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3 text-xs">
                <div className="font-bold text-sm text-slate-900 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-700" />
                  <span>Fixed Super Admin Identity Lock</span>
                </div>
                <div className="space-y-2 pt-1">
                  <div className="flex justify-between gap-2 py-1.5 border-b border-slate-100">
                    <span className="text-slate-500">Registered Gmail</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {superAdminInfo?.gmail || authUser.gmail}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 py-1.5 border-b border-slate-100">
                    <span className="text-slate-500">Authentication Mode</span>
                    <span className="font-semibold text-emerald-700">Gmail + Scrypt Password</span>
                  </div>
                  <div className="flex justify-between gap-2 py-1.5 border-b border-slate-100">
                    <span className="text-slate-500">Public Registration</span>
                    <span className="font-semibold text-emerald-700">
                      {bootstrapInfo?.registrationDisabled === false ? 'Locked' : 'Permanently Disabled'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2 py-1.5">
                    <span className="text-slate-500">Google OAuth Popups</span>
                    <span className="font-semibold text-slate-700">Disabled</span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleRevokeOtherSessions}
                  className="w-full min-h-[42px] px-4 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-900 font-bold text-xs cursor-pointer"
                >
                  Terminate All Other Active Super Admin Sessions
                </button>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="font-bold text-sm text-slate-900 flex items-center gap-2">
                  <Lock className="w-4 h-4 text-slate-900" />
                  <span>Change Super Admin Password</span>
                </div>
                <form onSubmit={handleChangeOwnPassword} className="space-y-3 text-xs">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Current Super Admin Password</label>
                    <input
                      type="password"
                      required
                      value={ownCurrPwd}
                      onChange={(e) => setOwnCurrPwd(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">New Password (min 8 chars)</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={ownNewPwd}
                      onChange={(e) => setOwnNewPwd(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Confirm New Password</label>
                    <input
                      type="password"
                      required
                      minLength={8}
                      value={ownConfirmPwd}
                      onChange={(e) => setOwnConfirmPwd(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200"
                    />
                  </div>
                  <button
                    type="submit"
                    className="w-full min-h-[42px] px-4 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl font-bold cursor-pointer"
                  >
                    Update Super Admin Password
                  </button>
                </form>
              </div>
            </div>

            <AppLockSettingsPanel
              shopId="SHOP-SA-POS"
              canConfigure={true}
              config={appLockConfig}
              onConfigChange={onAppLockConfigChange}
              onLockNow={onLockNow}
            />
          </div>
        )}

        {/* TAB 6: AUDIT LOGS */}
        {activeTab === 'audit' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="text-xl font-bold text-slate-900">Security & Activity Audit Logs</h1>
                <p className="text-xs text-slate-500 mt-0.5">
                  Chronological log of Super Admin actions, shop logins, device pairings, and revocations.
                </p>
              </div>
              <div className="relative min-w-[260px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={auditSearch}
                  onChange={(e) => setAuditSearch(e.target.value)}
                  placeholder="Filter by action, actor, or shop ID..."
                  className="w-full min-h-[40px] pl-9 pr-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs focus:outline-none focus:border-slate-900"
                />
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="divide-y divide-slate-100 max-h-[600px] overflow-y-auto">
                {filteredAuditLogs.map((log) => (
                  <div key={log.id} className="px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div className="space-y-0.5">
                      <div className="font-semibold text-slate-900">{log.details}</div>
                      <div className="text-[11px] text-slate-500 font-mono">
                        {log.action} · {log.actorEmail} ({log.actorRole})
                        {log.shopId ? ` · ${log.shopId}` : ''}
                      </div>
                    </div>
                    <div className="text-[11px] font-mono tabular-nums text-slate-500 shrink-0">
                      {new Date(log.timestamp).toLocaleString('en-PK')}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 6: SYSTEM BACKUP */}
        {activeTab === 'backup' && (
          <div className="space-y-5 max-w-4xl">
            <div>
              <h1 className="text-xl font-bold text-slate-900">Multi-Shop System Backup & Restore</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                Export or restore all shop accounts, shop databases, subscriptions, and payment receipts. Automatic safety snapshots are created before any restore.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="font-bold text-sm text-slate-900 flex items-center gap-2">
                  <Download className="w-4 h-4 text-emerald-700" />
                  <span>Export Full System Snapshot</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Downloads a single verified JSON archive containing all {shops.length} shop databases, subscription plans, and payment logs.
                </p>
                <button
                  type="button"
                  onClick={handleDownloadSystemBackup}
                  className="w-full min-h-[44px] py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Full System JSON</span>
                </button>
              </div>

              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                <div className="font-bold text-sm text-slate-900 flex items-center gap-2">
                  <Upload className="w-4 h-4 text-slate-800" />
                  <span>Restore From System Backup</span>
                </div>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Upload a previously exported Super Admin system backup JSON to restore shop accounts and isolated store files.
                </p>
                <input
                  ref={backupInputRef}
                  type="file"
                  accept=".json,application/json"
                  onChange={handleSelectBackupFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => backupInputRef.current?.click()}
                  className="w-full min-h-[44px] py-2.5 px-4 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Database className="w-4 h-4" />
                  <span>Select System Backup File</span>
                </button>
              </div>
            </div>

            {pendingBackupData && (
              <div className="bg-amber-50 border border-amber-300 rounded-xl p-5 space-y-3 text-xs">
                <div className="font-bold text-amber-950">
                  Ready to restore "{backupFileName}" ({pendingBackupData.shops?.length || 0} shops included)
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPendingBackupData(null);
                      setBackupFileName('');
                    }}
                    className="px-4 py-2 bg-white border border-slate-300 rounded-lg font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleApplySystemRestore}
                    className="px-4 py-2 bg-emerald-700 text-white rounded-lg font-bold cursor-pointer"
                  >
                    Confirm & Restore System
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* MODAL: CREATE NEW MART ACCOUNT (MOBILE & TABLET FRIENDLY, 3 CLEAN SECTIONS) */}
      {isCreateShopOpen && (
        <div className="fixed inset-0 bg-black/65 flex items-center justify-center p-3 sm:p-5 z-50 overflow-y-auto">
          <div className="bg-white rounded-2xl w-full max-w-xl shadow-2xl border border-slate-200 my-auto overflow-hidden">
            <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-base sm:text-lg">Create New Mart Account</h3>
                <p className="text-[11px] text-slate-300 mt-0.5">
                  Auto-generates unique Shop ID and creates an isolated Mart database
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsCreateShopOpen(false)}
                className="p-1.5 rounded-lg text-slate-300 hover:text-white hover:bg-slate-800 cursor-pointer"
                aria-label="Close form"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form ref={createFormRef} onSubmit={handleCreateShop} noValidate className="p-5 sm:p-6 space-y-5 text-xs max-h-[85dvh] overflow-y-auto">
              {createFormError && (
                <div role="alert" data-testid="create-mart-error" className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 font-semibold flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{createFormError}</span>
                  </div>
                  {createFormAuthError && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsCreateShopOpen(false);
                        onSignOut();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-bold cursor-pointer shrink-0"
                    >
                      Sign Out &amp; Re-login
                    </button>
                  )}
                </div>
              )}

              {!createReviewStep ? (
                <>
              {/* SECTION 1: MART INFORMATION */}
              <div className="space-y-3 p-4 rounded-xl bg-slate-50 border border-slate-200">
                <div className="flex items-center gap-2 font-bold text-slate-900 text-xs uppercase tracking-wider">
                  <Store className="w-4 h-4 text-emerald-700" />
                  <span>1. Mart Information</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="create-mart-name" className="block font-semibold text-slate-700 mb-1">
                      Mart Name <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="create-mart-name"
                      type="text"
                      required
                      value={formShopName}
                      onChange={(e) => {
                        setFormShopName(e.target.value);
                        if (createFormError) setCreateFormError(null);
                      }}
                      placeholder="e.g. AL-NOOR SUPER MART"
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-white border border-slate-300 text-sm focus:outline-none focus:border-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="create-owner-name" className="block font-semibold text-slate-700 mb-1">
                      Mart Owner Name <span className="text-red-600">*</span>
                    </label>
                    <input
                      id="create-owner-name"
                      type="text"
                      required
                      value={formOwnerName}
                      onChange={(e) => {
                        setFormOwnerName(e.target.value);
                        if (createFormError) setCreateFormError(null);
                      }}
                      placeholder="e.g. Ali Raza"
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-white border border-slate-300 text-sm focus:outline-none focus:border-slate-900"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="create-mobile" className="block font-semibold text-slate-700 mb-1">
                      Mobile Number <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <input
                      id="create-mobile"
                      type="tel"
                      value={formPhone}
                      onChange={(e) => setFormPhone(e.target.value)}
                      placeholder="03001234567"
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-white border border-slate-300 font-mono text-sm focus:outline-none focus:border-slate-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="create-address" className="block font-semibold text-slate-700 mb-1">
                      Shop Address <span className="text-slate-400 font-normal">(Optional)</span>
                    </label>
                    <input
                      id="create-address"
                      type="text"
                      value={formAddress}
                      onChange={(e) => setFormAddress(e.target.value)}
                      placeholder="Main Bazaar, City"
                      className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-white border border-slate-300 text-sm focus:outline-none focus:border-slate-900"
                    />
                  </div>
                </div>
              </div>

              {/* SECTION 2: LOGIN INFORMATION */}
              <div className="space-y-3 p-4 rounded-xl bg-slate-50 border border-slate-200">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 font-bold text-slate-900 text-xs uppercase tracking-wider">
                    <User className="w-4 h-4 text-emerald-700" />
                    <span>2. Login Information</span>
                  </div>
                  <span className="text-[11px] font-medium text-emerald-700">
                    Shop ID auto-generated on save
                  </span>
                </div>

                <div>
                  <label htmlFor="create-shop-username" className="block font-semibold text-slate-700 mb-1">
                    Shop Username <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="create-shop-username"
                    type="text"
                    required
                    autoCapitalize="none"
                    autoCorrect="off"
                    value={formUsername}
                    onChange={(e) => {
                      setFormUsername(e.target.value);
                      if (createFormError) setCreateFormError(null);
                    }}
                    placeholder="e.g. alnoormart (lowercase, no spaces)"
                    className={`w-full min-h-[42px] px-3 py-2 rounded-xl bg-white border font-mono text-sm focus:outline-none ${
                      formUsername && !isCreateUsernameValid
                        ? 'border-red-400 focus:border-red-600'
                        : 'border-slate-300 focus:border-slate-900'
                    }`}
                  />
                  <p className={`text-[11px] mt-1 ${formUsername && !isCreateUsernameValid ? 'text-red-600 font-semibold' : 'text-slate-500'}`}>
                    {formUsername && !isCreateUsernameValid
                      ? 'Use at least 3 characters with only letters, numbers, (.), (_), or (-) and NO spaces.'
                      : 'Used on Mart Login screen. Automatically saved as lowercase.'}
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="create-shop-password" className="block font-semibold text-slate-700 mb-1">
                      Shop Password <span className="text-red-600">*</span>
                    </label>
                    <div className="relative">
                      <input
                        id="create-shop-password"
                        type={showCreatePwd ? 'text' : 'password'}
                        required
                        minLength={6}
                        autoComplete="new-password"
                        value={formPassword}
                        onChange={(e) => {
                          setFormPassword(e.target.value);
                          if (createFormError) setCreateFormError(null);
                        }}
                        placeholder="Minimum 6 characters"
                        className="w-full min-h-[42px] pl-3 pr-11 py-2 rounded-xl bg-white border border-slate-300 text-sm focus:outline-none focus:border-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCreatePwd((v) => !v)}
                        aria-label={showCreatePwd ? 'Hide password' : 'Show password'}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-2 text-slate-500 hover:text-slate-900 cursor-pointer"
                        tabIndex={-1}
                      >
                        {showCreatePwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                  <div>
                    <label htmlFor="create-confirm-password" className="block font-semibold text-slate-700 mb-1">
                      Confirm Password <span className="text-red-600">*</span>
                    </label>
                    <div className="relative">
                      <input
                        id="create-confirm-password"
                        type={showCreatePwd ? 'text' : 'password'}
                        required
                        minLength={6}
                        autoComplete="new-password"
                        value={formConfirmPassword}
                        onChange={(e) => {
                          setFormConfirmPassword(e.target.value);
                          if (createFormError) setCreateFormError(null);
                        }}
                        placeholder="Re-enter password"
                        className="w-full min-h-[42px] pl-3 pr-11 py-2 rounded-xl bg-white border border-slate-300 text-sm focus:outline-none focus:border-slate-900"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCreatePwd((v) => !v)}
                        aria-label={showCreatePwd ? 'Hide password' : 'Show password'}
                        className="absolute right-1.5 top-1/2 -translate-y-1/2 p-2 text-slate-500 hover:text-slate-900 cursor-pointer"
                        tabIndex={-1}
                      >
                        {showCreatePwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className={trimmedCreatePwd.length >= 6 ? 'text-emerald-700 font-semibold' : 'text-slate-500'}>
                    • Minimum 6 characters required {trimmedCreatePwd.length >= 6 ? '✓' : ''}
                  </span>
                  {formConfirmPassword && (
                    <span className={doCreatePasswordsMatch ? 'text-emerald-700 font-semibold' : 'text-red-600 font-semibold'}>
                      {doCreatePasswordsMatch ? 'Passwords match ✓' : 'Passwords do not match'}
                    </span>
                  )}
                </div>
              </div>

              {/* SECTION 3: SUBSCRIPTION PLAN & BILLING */}
              <div className="space-y-3.5 p-4 rounded-xl bg-slate-50 border border-slate-200">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2 font-bold text-slate-900 text-xs uppercase tracking-wider">
                    <CreditCard className="w-4 h-4 text-emerald-700" />
                    <span>3. Subscription Package (All 9 Tiers) &amp; Billing</span>
                  </div>
                </div>

                {/* All 9 Package Selector Grid */}
                <div className="grid grid-cols-3 gap-2">
                  {ALL_NINE_PLANS_ORDER.map((card) => {
                    const selected = formPlan === card.id;
                    const pkg = packages.find((p) => p.planKey === card.id);
                    const price = getDefaultPlanBasePrice(card.id, Math.max(1, Number(formHoursCount) || 1));
                    return (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => applyCreatePlanDefaults(card.id)}
                        className={`p-2.5 rounded-xl border-2 text-left transition-all cursor-pointer ${
                          selected
                            ? 'border-slate-900 bg-slate-900 text-white shadow-sm'
                            : 'border-slate-200 bg-white text-slate-900 hover:border-slate-400'
                        }`}
                      >
                        <div className="text-[11px] font-black truncate">{pkg?.name || card.shortTitle}</div>
                        <div className={`text-[10px] ${selected ? 'text-slate-300' : 'text-slate-500'}`}>{card.subtitle}</div>
                        <div className={`text-xs font-mono tabular-nums font-bold mt-1 ${selected ? 'text-emerald-300' : 'text-emerald-700'}`}>
                          {formatRs(price)}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {formPlan === 'hourly' && (
                  <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-white border border-blue-200">
                    <div>
                      <label htmlFor="create-hours" className="block font-semibold text-slate-700 mb-1">
                        Subscription Hours *
                      </label>
                      <input
                        id="create-hours"
                        type="number"
                        min={1}
                        step="1"
                        value={formHoursCount}
                        onChange={(e) => {
                          setFormHoursCount(e.target.value);
                          applyCreatePlanDefaults('hourly', e.target.value);
                        }}
                        className="w-full min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 font-mono font-bold text-sm"
                      />
                    </div>
                    <div className="flex flex-col justify-center">
                      <span className="text-[11px] text-slate-500">Default Hourly Rate</span>
                      <span className="font-mono font-bold text-slate-900">
                        {formatRs(defaultPricing.hourlyRate ?? 50)} / hr
                      </span>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label htmlFor="create-agreed-price" className="block font-semibold text-slate-700 mb-1">
                      Original Price (PKR)
                    </label>
                    <input
                      id="create-agreed-price"
                      type="number"
                      min={0}
                      value={formAgreedPrice}
                      onChange={(e) => setFormAgreedPrice(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-white border border-slate-300 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Discount Type</label>
                    <select
                      value={formDiscountType}
                      onChange={(e) => setFormDiscountType(e.target.value as SubscriptionDiscountType)}
                      className="w-full min-h-[40px] px-2.5 py-1.5 rounded-xl bg-white border border-slate-300 font-semibold text-xs"
                    >
                      <option value="fixed">Fixed PKR</option>
                      <option value="percent">Percent %</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="create-discount" className="block font-semibold text-slate-700 mb-1">
                      Discount ({formDiscountType === 'percent' ? '%' : 'PKR'})
                    </label>
                    <input
                      id="create-discount"
                      type="number"
                      min={0}
                      max={formDiscountType === 'percent' ? 100 : undefined}
                      value={formDiscount}
                      onChange={(e) => setFormDiscount(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-white border border-slate-300 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label htmlFor="create-payment" className="block font-semibold text-slate-700 mb-1">
                      Amount Paid (PKR)
                    </label>
                    <input
                      id="create-payment"
                      type="number"
                      min={0}
                      value={formInitialPayment}
                      onChange={(e) => setFormInitialPayment(e.target.value)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl bg-white border border-slate-300 font-mono text-sm"
                    />
                  </div>
                </div>

                {/* Live Billing Calculation Summary */}
                <div className="grid grid-cols-3 gap-2 p-2.5 rounded-xl bg-white border border-slate-200 text-[11px]">
                  <div>
                    <div className="text-slate-500">Final Payable</div>
                    <div className="font-mono font-bold text-slate-900">{formatRs(createFinalNum)}</div>
                  </div>
                  <div>
                    <div className="text-slate-500">Remaining Balance</div>
                    <div className={`font-mono font-bold ${createBalanceNum > 0 ? 'text-red-700' : 'text-emerald-700'}`}>
                      {formatRs(createBalanceNum)}
                    </div>
                  </div>
                  <div>
                    <div className="text-slate-500">Payment Status</div>
                    <div className="font-bold text-slate-900">{createPaymentStatusLabel}</div>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label htmlFor="create-method" className="block font-semibold text-slate-700 mb-1">
                      Payment Method
                    </label>
                    <select
                      id="create-method"
                      value={formPaymentMethod}
                      onChange={(e) => setFormPaymentMethod(e.target.value as PaymentMethodType)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs"
                    >
                      <option value="Cash">Cash</option>
                      <option value="Easypaisa">Easypaisa</option>
                      <option value="JazzCash">JazzCash</option>
                      <option value="Bank Transfer">Bank Transfer</option>
                    </select>
                  </div>
                  <div>
                    <label htmlFor="create-status" className="block font-semibold text-slate-700 mb-1">
                      Account Status
                    </label>
                    <select
                      id="create-status"
                      value={formStatus}
                      onChange={(e) => setFormStatus(e.target.value as any)}
                      className="w-full min-h-[40px] px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs"
                    >
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                      <option value="suspended">Suspended</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      {formPlan === 'lifetime' ? 'Expiry' : 'Custom Expiry (Optional)'}
                    </label>
                    {formPlan === 'lifetime' ? (
                      <div className="min-h-[40px] px-3 py-2 rounded-xl bg-indigo-50 border border-indigo-200 text-indigo-800 font-bold text-xs flex items-center">
                        LIFETIME — NO EXPIRY
                      </div>
                    ) : (
                      <AppDatePicker
                        value={formExpiryDate}
                        onChange={(val) => setFormExpiryDate(val)}
                        placeholder="Auto from plan"
                        allowClear={true}
                        title="Custom Expiry Date"
                        className="min-h-[40px] rounded-xl border-slate-300"
                      />
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    value={formPayRef}
                    onChange={(e) => setFormPayRef(e.target.value)}
                    placeholder="Transaction / Receipt Ref (Optional)"
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-300 font-mono text-xs"
                  />
                  <input
                    type="text"
                    value={formPayNotes}
                    onChange={(e) => setFormPayNotes(e.target.value)}
                    placeholder="Subscription notes (Optional)"
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs"
                  />
                </div>
              </div>

              {createFormError && (
                <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 font-semibold flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    <span>{createFormError}</span>
                  </div>
                  {createFormAuthError && (
                    <button
                      type="button"
                      onClick={() => {
                        setIsCreateShopOpen(false);
                        onSignOut();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-red-700 hover:bg-red-800 text-white text-xs font-bold cursor-pointer shrink-0"
                    >
                      Sign Out &amp; Re-login
                    </button>
                  )}
                </div>
              )}

              <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-2">
                <button
                  type="button"
                  onClick={() => setIsCreateShopOpen(false)}
                  className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={formBusy}
                  className="w-full sm:w-auto min-h-[48px] px-7 py-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold text-sm shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <span>Review Subscription &amp; Confirm</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
                </>
              ) : (
                <div className="space-y-4">
                  <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
                    <div className="text-xs font-bold uppercase tracking-wider text-slate-500">
                      Confirm Mart Account &amp; Subscription Details
                    </div>
                    <div className="grid grid-cols-2 gap-2 text-xs">
                      <div className="text-slate-500">Mart Name</div>
                      <div className="font-bold text-slate-900 text-right">{formShopName}</div>
                      <div className="text-slate-500">Owner / Username</div>
                      <div className="font-mono font-bold text-slate-900 text-right">
                        {formOwnerName} ({normalizedCreateUsername})
                      </div>
                      <div className="text-slate-500">Selected Plan</div>
                      <div className="font-bold text-emerald-700 text-right">
                        {formatPlanLabel(formPlan, formPlan === 'hourly' ? Number(formHoursCount) : undefined)}
                      </div>
                      <div className="text-slate-500">Calculated Expiry</div>
                      <div className="font-mono font-bold text-slate-900 text-right">{createPreviewExpiryText}</div>
                      <div className="text-slate-500">Original / Discount</div>
                      <div className="font-mono text-slate-800 text-right">
                        {formatRs(createAgreedNum)} / -{formatRs(createDiscountNum)}
                      </div>
                      <div className="text-slate-500">Final Payable</div>
                      <div className="font-mono font-bold text-slate-900 text-right">{formatRs(createFinalNum)}</div>
                      <div className="text-slate-500">Paid Now ({formPaymentMethod})</div>
                      <div className="font-mono font-bold text-emerald-700 text-right">{formatRs(createPaidNum)}</div>
                      <div className="text-slate-500">Remaining Balance</div>
                      <div className="font-mono font-bold text-red-700 text-right">{formatRs(createBalanceNum)}</div>
                    </div>
                  </div>

                  <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2.5 pt-2">
                    <button
                      type="button"
                      onClick={() => setCreateReviewStep(false)}
                      className="w-full sm:w-auto min-h-[44px] px-5 py-2.5 rounded-xl border border-slate-300 font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Back to Edit
                    </button>
                    <button
                      type="submit"
                      disabled={formBusy}
                      className="w-full sm:w-auto min-h-[48px] px-7 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-sm shadow-md flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      <span>{formBusy ? 'Creating Account...' : 'Confirm & Create Mart'}</span>
                    </button>
                  </div>
                </div>
              )}
            </form>
          </div>
        </div>
      )}

      {/* MODAL: EDIT MART ACCOUNT */}
      {editingShop && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl w-full max-w-md p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 mb-4">
              <h3 className="font-bold text-slate-900 text-base">Edit Mart: {editingShop.shopName}</h3>
              <button type="button" onClick={() => setEditingShop(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleSaveEditShop} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Mart Name *</label>
                <input type="text" required value={formShopName} onChange={(e) => setFormShopName(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Owner Name *</label>
                  <input type="text" required value={formOwnerName} onChange={(e) => setFormOwnerName(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Shop Username *</label>
                  <input type="text" required value={formEditUsername} onChange={(e) => setFormEditUsername(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono" />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Mobile</label>
                  <input type="tel" value={formPhone} onChange={(e) => setFormPhone(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Expiry Date</label>
                  {editingShop.isLifetime || editingShop.plan === 'lifetime' || formExpiryDate === 'LIFETIME' ? (
                    <div className="px-3 py-2 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-800 font-bold text-xs">
                      LIFETIME — NO EXPIRY
                    </div>
                  ) : (
                    <AppDatePicker
                      value={formExpiryDate}
                      onChange={(val) => setFormExpiryDate(val)}
                      title="Mart Expiry Date"
                    />
                  )}
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Address</label>
                <input type="text" value={formAddress} onChange={(e) => setFormAddress(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-200">
                <button type="button" onClick={() => setEditingShop(null)} className="px-4 py-2 rounded-lg border border-slate-200 font-semibold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={formBusy} className="px-5 py-2 rounded-lg bg-slate-900 text-white font-bold cursor-pointer">
                  Save Changes
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: RESET OR SET SHOP OWNER PASSWORD */}
      {resetPwdShop && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl w-full max-w-sm p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 mb-4">
              <div>
                <h3 className="font-bold text-slate-900 text-sm">
                  {resetPwdShop.hasOwnerLogin === false ? 'Set Owner Login' : 'Reset Password'} — {resetPwdShop.shopName}
                </h3>
                <p className="text-[11px] font-mono text-slate-500 mt-0.5">{resetPwdShop.id}</p>
              </div>
              <button type="button" onClick={() => setResetPwdShop(null)} className="text-slate-400 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleResetShopPassword} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Shop Username *</label>
                <input
                  type="text"
                  required
                  value={resetOwnerUsername}
                  onChange={(e) => setResetOwnerUsername(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">New Owner Password (min 6 chars) *</label>
                <div className="relative">
                  <input
                    type={showResetPwd ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={newOwnerPwd}
                    onChange={(e) => setNewOwnerPwd(e.target.value)}
                    className="w-full min-h-[40px] pl-3 pr-10 py-2 rounded-lg border border-slate-300"
                  />
                  <button
                    type="button"
                    onClick={() => setShowResetPwd((v) => !v)}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-slate-800 cursor-pointer"
                    tabIndex={-1}
                  >
                    {showResetPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Confirm Password *</label>
                <input
                  type={showResetPwd ? 'text' : 'password'}
                  required
                  minLength={6}
                  value={confirmOwnerPwd}
                  onChange={(e) => setConfirmOwnerPwd(e.target.value)}
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setResetPwdShop(null)} className="px-4 py-2 border border-slate-200 rounded-lg font-semibold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={formBusy} className="px-4 py-2 bg-slate-900 text-white rounded-lg font-bold cursor-pointer disabled:opacity-50">
                  {formBusy ? 'Saving...' : 'Save Password'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: RENEW / SWITCH SUBSCRIPTION PLAN */}
      {extendShop && (() => {
        const agreedNum = Math.max(0, Number(extendAgreedPrice) || 0);
        const calc = computeDiscountAndTotals({
          originalPrice: agreedNum,
          discountType: extendDiscountType,
          discountValue: Math.max(0, Number(extendDiscount) || 0),
          amountPaid: Math.max(0, Number(extendAmount) || 0),
        });
        const finalNum = calc.finalAmount;
        const paidNum = Math.max(0, Number(extendAmount) || 0);
        const balNum = roundPkr(Math.max(0, finalNum - paidNum));
        return (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-3 sm:p-4 z-50 overflow-y-auto">
            <div className="bg-white rounded-2xl w-full max-w-xl p-5 sm:p-6 shadow-2xl border border-slate-200 my-auto">
              <div className="flex items-center justify-between pb-3 border-b border-slate-200 mb-4">
                <div>
                  <h3 className="font-bold text-slate-900 text-base">Renew / Change Package — {extendShop.shopName}</h3>
                  <p className="text-[11px] font-mono text-slate-500">
                    Mart: {extendShop.id} · Current: {formatPlanLabel(extendShop.plan, extendShop.hoursCount)} · {formatExpiryReadable(extendShop)}
                  </p>
                </div>
                <button type="button" onClick={() => setExtendShop(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form onSubmit={handleExtendSubscription} className="space-y-3.5 text-xs">
                <div className="grid grid-cols-3 gap-2">
                  {ALL_NINE_PLANS_ORDER.map((card) => {
                    const selected = extendPlan === card.id;
                    const pkg = packages.find((p) => p.planKey === card.id);
                    const eff = resolveEffectivePackagePrice({
                      plan: card.id,
                      packages,
                      defaultPricing,
                      shop: extendShop,
                      hoursCount: Math.max(1, Number(extendHours) || 1),
                    });
                    return (
                      <button
                        key={card.id}
                        type="button"
                        onClick={() => applyExtendPlanDefaults(card.id)}
                        className={`p-2.5 rounded-xl border-2 text-left transition-all cursor-pointer ${
                          selected
                            ? 'border-slate-900 bg-slate-900 text-white'
                            : 'border-slate-200 bg-slate-50 text-slate-900 hover:border-slate-400'
                        }`}
                      >
                        <div className="font-black text-[11px] truncate">{pkg?.name || card.shortTitle}</div>
                        <div className={`text-[10px] ${selected ? 'text-slate-300' : 'text-slate-500'}`}>
                          {eff.isCustomMartPrice ? 'Custom Mart Rate' : card.subtitle}
                        </div>
                        <div className={`font-mono tabular-nums font-bold mt-1 ${selected ? 'text-emerald-300' : 'text-emerald-700'}`}>
                          {formatRs(eff.totalPrice)}
                        </div>
                      </button>
                    );
                  })}
                </div>

                {extendPlan === 'hourly' && (
                  <div className="grid grid-cols-2 gap-3 p-3 rounded-xl bg-blue-50 border border-blue-200">
                    <div>
                      <label className="block font-semibold text-slate-700 mb-1">Hours *</label>
                      <input
                        type="number"
                        min={1}
                        step="1"
                        value={extendHours}
                        onChange={(e) => {
                          setExtendHours(e.target.value);
                          applyExtendPlanDefaults('hourly', e.target.value);
                        }}
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-mono font-bold"
                      />
                    </div>
                    <div className="flex flex-col justify-center">
                      <span className="text-[11px] text-slate-600">Effective Hourly Rate</span>
                      <span className="font-mono font-bold text-slate-900">
                        {formatRs(
                          resolveEffectivePackagePrice({
                            plan: 'hourly',
                            packages,
                            defaultPricing,
                            shop: extendShop,
                            hoursCount: 1,
                          }).unitPrice
                        )}{' '}
                        / hr
                      </span>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Original Fee (PKR)</label>
                    <input
                      type="number"
                      min={0}
                      value={extendAgreedPrice}
                      onChange={(e) => setExtendAgreedPrice(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Disc Type</label>
                    <select
                      value={extendDiscountType}
                      onChange={(e) => setExtendDiscountType(e.target.value as SubscriptionDiscountType)}
                      className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white font-semibold"
                    >
                      <option value="fixed">PKR</option>
                      <option value="percent">%</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">
                      Discount ({extendDiscountType === 'percent' ? '%' : 'PKR'})
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={extendDiscountType === 'percent' ? 100 : undefined}
                      value={extendDiscount}
                      onChange={(e) => setExtendDiscount(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Paid (PKR)</label>
                    <input
                      type="number"
                      min={0}
                      value={extendAmount}
                      onChange={(e) => setExtendAmount(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 font-mono">
                  <div>Final: <strong>{formatRs(finalNum)}</strong></div>
                  <div className="text-right">Balance Due: <strong className={balNum > 0 ? 'text-red-700' : 'text-emerald-700'}>{formatRs(balNum)}</strong></div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Start Duration From</label>
                    <select
                      value={extendStartMode}
                      onChange={(e) => setExtendStartMode(e.target.value as 'extend_current' | 'now')}
                      disabled={extendPlan === 'lifetime'}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white disabled:opacity-50"
                    >
                      <option value="extend_current">Extend from Current Active Expiry</option>
                      <option value="now">Start Immediately from Now</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Custom Expiry (Optional)</label>
                    {extendPlan === 'lifetime' ? (
                      <div className="px-3 py-2 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-800 font-bold">
                        LIFETIME — NO EXPIRY
                      </div>
                    ) : (
                      <AppDatePicker
                        value={extendManualDate}
                        onChange={(val) => setExtendManualDate(val)}
                        placeholder="Auto calculate"
                        allowClear={true}
                        title="Custom Renewal Expiry"
                      />
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Payment Method</label>
                    <select value={extendMethod} onChange={(e) => setExtendMethod(e.target.value as any)} className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white">
                      <option value="Cash">Cash</option>
                      <option value="Easypaisa">Easypaisa</option>
                      <option value="JazzCash">JazzCash</option>
                      <option value="Bank Transfer">Bank Transfer</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Reference / TRX ID</label>
                    <input type="text" value={extendRef} onChange={(e) => setExtendRef(e.target.value)} placeholder="Optional" className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono" />
                  </div>
                </div>

                <div>
                  <input type="text" value={extendNotes} onChange={(e) => setExtendNotes(e.target.value)} placeholder="Renewal notes (Optional)" className="w-full px-3 py-2 rounded-lg border border-slate-200" />
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button type="button" onClick={() => setExtendShop(null)} className="px-4 py-2 border border-slate-200 rounded-lg font-semibold cursor-pointer">
                    Cancel
                  </button>
                  <button type="submit" disabled={formBusy} className="px-5 py-2 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg font-bold cursor-pointer disabled:opacity-50">
                    {formBusy ? 'Renewing...' : 'Confirm Renewal'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* MODAL: QUICK EXTEND EXPIRY */}
      {quickExtendShop && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl w-full max-w-sm p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 mb-4">
              <div>
                <h3 className="font-bold text-slate-900 text-sm">Extend Expiry — {quickExtendShop.shopName}</h3>
                <p className="text-[11px] font-mono text-slate-500">Current: {formatExpiryReadable(quickExtendShop)}</p>
              </div>
              <button type="button" onClick={() => setQuickExtendShop(null)} className="text-slate-400 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleQuickExtendExpiry} className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Add Hours</label>
                  <input type="number" min={0} step="0.5" value={quickAddHours} onChange={(e) => setQuickAddHours(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Add Days</label>
                  <input type="number" min={0} value={quickAddDays} onChange={(e) => setQuickAddDays(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono" />
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Or Set Custom Expiry Date</label>
                <AppDatePicker
                  value={quickManualDate}
                  onChange={(val) => setQuickManualDate(val)}
                  placeholder="Optional override date"
                  allowClear={true}
                  title="Custom Expiry Date"
                />
              </div>
              <div>
                <input type="text" value={quickNotes} onChange={(e) => setQuickNotes(e.target.value)} placeholder="Reason / note (optional)" className="w-full px-3 py-2 rounded-lg border border-slate-200" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setQuickExtendShop(null)} className="px-4 py-2 border border-slate-200 rounded-lg font-semibold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" disabled={formBusy} className="px-4 py-2 bg-slate-900 text-white rounded-lg font-bold cursor-pointer disabled:opacity-50">
                  {formBusy ? 'Updating...' : 'Extend Expiry'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: RECORD OR EDIT PAYMENT */}
      {(paymentShop || editingPayment) && (() => {
        const pTotal = Math.max(0, Number(payTotal) || 0);
        const pDisc = Math.max(0, Number(payDiscount) || 0);
        const pFinal = roundPkr(Math.max(0, pTotal - pDisc));
        const pPaid = Math.max(0, Number(payPaid) || 0);
        const pBal = roundPkr(Math.max(0, pFinal - pPaid));
        return (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
            <div className="bg-white rounded-2xl w-full max-w-md p-6 shadow-2xl border border-slate-200">
              <div className="flex items-center justify-between pb-3 border-b border-slate-200 mb-4">
                <div>
                  <h3 className="font-bold text-slate-900 text-sm">
                    {editingPayment
                      ? `Edit Payment ${editingPayment.receiptNumber}`
                      : `Record Payment — ${paymentShop?.shopName}`}
                  </h3>
                  <p className="text-[11px] font-mono text-slate-500">
                    {editingPayment ? editingPayment.shopName : `Current Due: ${formatRs(paymentShop?.remainingBalance || 0)}`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setPaymentShop(null);
                    setEditingPayment(null);
                  }}
                  className="text-slate-400 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <form onSubmit={handleRecordPayment} className="space-y-3 text-xs">
                {!editingPayment && paymentShop && (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Payment Type</label>
                    <select
                      value={payMode}
                      onChange={(e) => {
                        const mode = e.target.value as 'balance_settlement' | 'subscription_charge';
                        setPayMode(mode);
                        if (mode === 'balance_settlement') {
                          const due = Math.max(0, paymentShop.remainingBalance || 0);
                          setPayTotal(String(due));
                          setPayDiscount('0');
                          setPayPaid(String(due));
                        } else {
                          const base = getDefaultPlanBasePrice(paymentShop.plan, paymentShop.hoursCount || 1);
                          setPayTotal(String(base));
                          setPayDiscount('0');
                          setPayPaid(String(base));
                        }
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white font-semibold"
                    >
                      <option value="balance_settlement">Settle Existing Balance Due</option>
                      <option value="subscription_charge">Add New Subscription Charge</option>
                    </select>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Amount (PKR)</label>
                    <input type="number" min={0} required value={payTotal} onChange={(e) => setPayTotal(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono" />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Discount</label>
                    <input type="number" min={0} value={payDiscount} onChange={(e) => setPayDiscount(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono" />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Paid (PKR)</label>
                    <input type="number" min={0} required value={payPaid} onChange={(e) => setPayPaid(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono" />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 font-mono">
                  <div>Final: <strong>{formatRs(pFinal)}</strong></div>
                  <div className="text-right">Remaining: <strong className={pBal > 0 ? 'text-red-700' : 'text-emerald-700'}>{formatRs(pBal)}</strong></div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Payment Method</label>
                    <select value={payMethod} onChange={(e) => setPayMethod(e.target.value as any)} className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white">
                      <option value="Cash">Cash</option>
                      <option value="Easypaisa">Easypaisa</option>
                      <option value="JazzCash">JazzCash</option>
                      <option value="Bank Transfer">Bank Transfer</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Payment Date</label>
                    <AppDatePicker
                      value={payDate}
                      onChange={(val) => setPayDate(val)}
                      title="Payment Date"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Transaction Reference</label>
                  <input type="text" value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder="Optional TRX ID" className="w-full px-3 py-2 rounded-lg border border-slate-200 font-mono" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Notes</label>
                  <input type="text" value={payNotes} onChange={(e) => setPayNotes(e.target.value)} placeholder="Optional payment notes" className="w-full px-3 py-2 rounded-lg border border-slate-200" />
                </div>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPaymentShop(null);
                      setEditingPayment(null);
                    }}
                    className="px-4 py-2 border border-slate-200 rounded-lg font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button type="submit" disabled={formBusy} className="px-4 py-2 bg-emerald-700 text-white rounded-lg font-bold cursor-pointer disabled:opacity-50">
                    {formBusy ? 'Saving...' : editingPayment ? 'Update Receipt' : 'Save Receipt'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}

      {/* MODAL: PER-MART SUBSCRIPTION & PAYMENT HISTORY */}
      {historyShop && (() => {
        const shopEvents = subscriptionHistory.filter((ev) => ev.shopId === historyShop.id);
        const shopPayments = payments.filter((p) => p.shopId === historyShop.id);
        const shopRenewals = renewals.filter((r) => r.shopId === historyShop.id);
        return (
          <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-3 sm:p-5 z-50 overflow-y-auto">
            <div className="bg-white rounded-2xl w-full max-w-2xl shadow-2xl border border-slate-200 my-auto overflow-hidden">
              <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold text-base">Subscription History — {historyShop.shopName}</h3>
                  <p className="text-[11px] font-mono text-slate-300">
                    {historyShop.id} · Current Plan: {formatPlanLabel(historyShop.plan, historyShop.hoursCount)} · Due: {formatRs(historyShop.remainingBalance || 0)}
                  </p>
                </div>
                <button type="button" onClick={() => setHistoryShop(null)} className="text-slate-300 hover:text-white cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>
              <div className="p-5 space-y-5 max-h-[80dvh] overflow-y-auto text-xs">
                <div>
                  <div className="font-bold text-slate-900 mb-2">Payment Receipts ({shopPayments.length})</div>
                  {shopPayments.length === 0 ? (
                    <div className="text-slate-500 py-2">No receipts recorded yet.</div>
                  ) : (
                    <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                      {shopPayments.map((p) => (
                        <div key={p.id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-mono font-bold text-slate-900">
                              {p.receiptNumber} · {p.paymentDate} · {p.paymentMethod}
                            </div>
                            <div className="text-slate-600">
                              {p.durationLabel || formatPlanLabel(p.plan, p.hoursCount)} · Paid{' '}
                              <span className="font-bold text-emerald-700">{formatRs(p.amountPaid)}</span> /{' '}
                              {formatRs(p.finalAmount ?? p.totalAmount)} ({p.status})
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handlePrintReceipt(p)}
                            className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-semibold inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Printer className="w-3 h-3" />
                            <span>Receipt</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {shopRenewals.length > 0 && (
                  <div>
                    <div className="font-bold text-slate-900 mb-2">Plan Renewals ({shopRenewals.length})</div>
                    <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                      {shopRenewals.map((r) => (
                        <div key={r.id} className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <div className="font-semibold text-slate-900">
                              {r.durationLabel || formatPlanLabel(r.plan, r.hoursCount)} ({r.paymentReceiptNumber || 'N/A'})
                            </div>
                            <div className="text-[11px] font-mono text-slate-500">
                              New Expiry: {r.isLifetime ? 'LIFETIME — NO EXPIRY' : r.newExpiryAt || r.newExpiry}
                            </div>
                          </div>
                          <div className="text-right font-mono text-[11px]">
                            <div className="font-bold text-emerald-700">{formatRs(r.amountPaid ?? r.amount)}</div>
                            <div className="text-slate-400">{new Date(r.renewedAt).toLocaleDateString('en-PK')}</div>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div>
                  <div className="font-bold text-slate-900 mb-2">Lifecycle Events ({shopEvents.length})</div>
                  {shopEvents.length === 0 ? (
                    <div className="text-slate-500 py-2">No lifecycle events recorded yet.</div>
                  ) : (
                    <div className="border border-slate-200 rounded-xl divide-y divide-slate-100">
                      {shopEvents.map((ev) => (
                        <div key={ev.id} className="px-3.5 py-2.5 flex items-start justify-between gap-2">
                          <div>
                            <div className="font-bold text-slate-800">
                              {ev.eventType} · {ev.durationLabel || (ev.plan ? formatPlanLabel(ev.plan) : 'Subscription')}
                            </div>
                            {ev.notes && <div className="text-slate-600 mt-0.5">{ev.notes}</div>}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 shrink-0">
                            {new Date(ev.timestamp).toLocaleString('en-PK')}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL: EXPLICIT MANUAL SUBSCRIPTION TERMINATION CONFIRMATION */}
      {terminateShop && (
        <div className="fixed inset-0 bg-black/65 flex items-center justify-center p-4 z-50 overflow-y-auto">
          <div className="bg-white rounded-2xl w-full max-w-lg p-6 shadow-2xl border border-red-300 my-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 mb-4">
              <div>
                <h3 className="font-bold text-red-700 text-base">Confirm Subscription Termination</h3>
                <p className="text-[11px] text-slate-500">
                  Verify exact Mart details below before terminating access. Business data &amp; login credentials are preserved.
                </p>
              </div>
              <button type="button" onClick={() => setTerminateShop(null)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleTerminateConfirm} className="space-y-4 text-xs">
              <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-2 gap-2.5">
                <div>
                  <div className="text-slate-500">Mart Name</div>
                  <div className="font-bold text-slate-900">{terminateShop.shopName}</div>
                </div>
                <div>
                  <div className="text-slate-500">Current Status</div>
                  <div className="font-bold uppercase text-slate-900">{terminateShop.status}</div>
                </div>
                <div>
                  <div className="text-slate-500">Permanent Mart ID</div>
                  <div className="font-mono font-bold text-slate-900">{terminateShop.id}</div>
                </div>
                <div>
                  <div className="text-slate-500">Permanent User ID</div>
                  <div className="font-mono font-bold text-emerald-700">{terminateShop.userId || `USR-${terminateShop.id}`}</div>
                </div>
                <div>
                  <div className="text-slate-500">Current Package</div>
                  <div className="font-semibold text-slate-900">{formatPlanLabel(terminateShop.plan, terminateShop.hoursCount)}</div>
                </div>
                <div>
                  <div className="text-slate-500">Expiry / Remaining Time</div>
                  <div className="font-mono text-slate-800">{formatExpiryCountdown(terminateShop)}</div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Termination Mode</label>
                  <select
                    value={terminateTargetStatus}
                    onChange={(e) => setTerminateTargetStatus(e.target.value as 'terminated' | 'expired')}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 bg-white font-semibold"
                  >
                    <option value="terminated">Terminate Subscription (Terminated)</option>
                    <option value="expired">Expire Immediately (Expired)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Termination Reason (Optional)</label>
                  <input
                    type="text"
                    value={terminateReason}
                    onChange={(e) => setTerminateReason(e.target.value)}
                    placeholder="e.g. Payment overdue / Owner request"
                    className="w-full px-3 py-2 rounded-lg border border-slate-200"
                  />
                </div>
              </div>

              <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 leading-relaxed">
                This will immediately lock <strong>New Sale, Old Sale, New Purchase, Old Purchase, Customer Udhaar &amp; Daily Hisab</strong> for this Mart only. All historical business records, Daily Hisab registers, and login credentials remain intact for same-ID renewal later.
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Type exact Mart ID <span className="font-mono text-red-700">{terminateShop.id}</span> to confirm:
                </label>
                <input
                  type="text"
                  required
                  value={terminateConfirmText}
                  onChange={(e) => setTerminateConfirmText(e.target.value)}
                  placeholder={terminateShop.id}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                />
              </div>

              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setTerminateShop(null)} className="px-4 py-2 border border-slate-200 rounded-lg font-semibold cursor-pointer">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={formBusy || terminateConfirmText.trim() !== terminateShop.id}
                  className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg font-bold cursor-pointer disabled:opacity-40"
                >
                  {formBusy ? 'Processing...' : terminateTargetStatus === 'terminated' ? 'Confirm Terminate Subscription' : 'Confirm Expire Immediately'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: STRONG CONFIRMATION SHOP DELETE */}
      {deleteShop && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl w-full max-w-md p-6 shadow-2xl border border-red-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 mb-4">
              <h3 className="font-bold text-red-700 text-base">Permanently Delete Mart ID</h3>
              <button type="button" onClick={() => setDeleteShop(null)} className="text-slate-400 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleDeleteShopConfirm} className="space-y-4 text-xs">
              <div className="p-3 rounded-xl bg-red-50 border border-red-200 space-y-1 text-slate-800">
                <div>Mart Name: <strong>{deleteShop.shopName}</strong></div>
                <div>Mart ID: <strong className="font-mono text-red-700">{deleteShop.id}</strong></div>
                <div>User ID: <strong className="font-mono">{deleteShop.userId || `USR-${deleteShop.id}`}</strong></div>
                {deleteShop.ownerUsername && (
                  <div>Owner Login: <strong className="font-mono">{deleteShop.ownerUsername}</strong></div>
                )}
              </div>
              <p className="text-slate-700 leading-relaxed">
                This will permanently remove Mart <strong>{deleteShop.shopName}</strong> (<span className="font-mono">{deleteShop.id}</span>) from Super Admin, Mart Login, all active sessions, paired devices, and store databases while retaining an audit archive. Type <strong className="font-mono text-red-700">{deleteShop.id}</strong> to confirm permanent deletion:
              </p>
              <input
                type="text"
                required
                value={deleteConfirmText}
                onChange={(e) => setDeleteConfirmText(e.target.value)}
                placeholder={deleteShop.id}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setDeleteShop(null)} className="px-4 py-2 border border-slate-200 rounded-lg font-semibold cursor-pointer">
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={formBusy || deleteConfirmText.trim() !== deleteShop.id}
                  className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white rounded-lg font-bold cursor-pointer disabled:opacity-40"
                >
                  {formBusy ? 'Deleting...' : 'Permanently Delete Mart ID'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL: CHANGE SUPER ADMIN OWN PASSWORD */}
      {isChangeOwnPwdOpen && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-4 z-50">
          <div className="bg-white rounded-2xl w-full max-w-sm p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 mb-4">
              <h3 className="font-bold text-slate-900 text-sm">Change Super Admin Password</h3>
              <button type="button" onClick={() => setIsChangeOwnPwdOpen(false)} className="text-slate-400 cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleChangeOwnPassword} className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Current Password</label>
                <input type="password" required value={ownCurrPwd} onChange={(e) => setOwnCurrPwd(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">New Password (min 8 chars)</label>
                <input type="password" required minLength={8} value={ownNewPwd} onChange={(e) => setOwnNewPwd(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Confirm New Password</label>
                <input type="password" required minLength={8} value={ownConfirmPwd} onChange={(e) => setOwnConfirmPwd(e.target.value)} className="w-full px-3 py-2 rounded-lg border border-slate-200" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setIsChangeOwnPwdOpen(false)} className="px-4 py-2 border border-slate-200 rounded-lg font-semibold cursor-pointer">
                  Cancel
                </button>
                <button type="submit" className="px-4 py-2 bg-slate-900 text-white rounded-lg font-bold cursor-pointer">
                  Update Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
