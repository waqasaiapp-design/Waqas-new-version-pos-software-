import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Bell,
  CheckCircle2,
  Clock,
  CreditCard,
  Lock,
  MessageCircle,
  Phone,
  RefreshCw,
  Send,
  ShieldAlert,
  Store,
} from 'lucide-react';
import {
  MartRenewalRequest,
  ShopAccount,
  SubscriptionExpiryAlertRecord,
  SubscriptionPlanType,
} from '../types/pos';
import {
  EffectivePackageItem,
  MySubscriptionStatusResponse,
  submitMartRenewalRequest,
} from '../utils/subscriptionClient';
import { formatPKR, getPlanDisplayLabel } from '../utils/subscriptionHelpers';
import { AppDatePicker, getLocalTodayIso } from './AppDatePicker';

export interface ExpiredSubscriptionScreenProps {
  attemptedModule?: string | null;
  statusData: MySubscriptionStatusResponse | null;
  shop: Partial<ShopAccount> | null | undefined;
  username?: string;
  isAlreadyActive?: boolean;
  onRefreshStatus: () => Promise<void> | void;
  onBackToDashboard: () => void;
  onOpenAlertsDrawer?: () => void;
  onNotify?: (message: string, type?: 'success' | 'error' | 'info') => void;
}

const LOCKED_MODULES: Array<{ name: string; detail: string }> = [
  { name: 'New Sale', detail: 'Modern POS billing & hold bills' },
  { name: 'Old Sale', detail: 'Classic POS entry & invoice editing' },
  { name: 'New Purchase', detail: 'Stock purchasing & invoice creation' },
  { name: 'Old Purchase', detail: 'Classic purchase entry & editing' },
  { name: 'Customer Udhaar', detail: 'Customer credit & Udhaar ledgers' },
  { name: 'Daily Hisab', detail: 'Daily cash register, entries, opening/closing & sheets' },
];

export const ExpiredSubscriptionScreen: React.FC<ExpiredSubscriptionScreenProps> = ({
  attemptedModule,
  statusData,
  shop,
  username,
  isAlreadyActive = false,
  onRefreshStatus,
  onBackToDashboard,
  onOpenAlertsDrawer,
  onNotify,
}) => {
  const packages: EffectivePackageItem[] = statusData?.packages || [];
  const renewalRequests: MartRenewalRequest[] = statusData?.renewalRequests || [];
  const alerts: SubscriptionExpiryAlertRecord[] = statusData?.alerts || [];
  const resolvedShop = statusData?.shop || shop;
  const masterContact = statusData?.masterAdminContact || {
    name: 'Muhammad Waqas',
    whatsapp: '03228570782',
    mobile: '03429634133',
  };

  const defaultPlan = useMemo<SubscriptionPlanType>(() => {
    if (resolvedShop?.plan && packages.some((p) => p.planKey === resolvedShop.plan)) {
      return resolvedShop.plan;
    }
    return packages[0]?.planKey || '1_month';
  }, [resolvedShop?.plan, packages]);

  const [selectedPlan, setSelectedPlan] = useState<SubscriptionPlanType>(defaultPlan);
  const [requestedHours, setRequestedHours] = useState<number>(2);
  const [paymentMethod, setPaymentMethod] = useState<string>('Easypaisa');
  const [transactionReference, setTransactionReference] = useState<string>('');
  const [amountPaid, setAmountPaid] = useState<string>('');
  const [paymentDate, setPaymentDate] = useState<string>(() => getLocalTodayIso());
  const [notes, setNotes] = useState<string>('');
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);

  const selectedPackage = useMemo(
    () => packages.find((p) => p.planKey === selectedPlan) || packages[0] || null,
    [packages, selectedPlan]
  );

  const computedTotalPKR = useMemo(() => {
    if (!selectedPackage) return 0;
    if (selectedPackage.planKey === 'hourly') {
      return Math.round(selectedPackage.effectivePrice * Math.max(1, Number(requestedHours) || 1));
    }
    return Math.round(selectedPackage.effectivePrice);
  }, [selectedPackage, requestedHours]);

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      await onRefreshStatus();
      onNotify?.('Subscription status refreshed from server.', 'info');
    } finally {
      setRefreshing(false);
    }
  };

  const handleSubmitRenewal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setFormError(null);
    setFormSuccess(null);

    if (!selectedPackage) {
      setFormError('No active subscription package is currently available. Please contact Master Admin.');
      return;
    }
    if (selectedPackage.planKey === 'hourly' && (!Number.isFinite(requestedHours) || requestedHours <= 0)) {
      setFormError('Please enter valid hours greater than 0.');
      return;
    }

    const parsedPaid = amountPaid.trim() === '' ? computedTotalPKR : Math.max(0, Number(amountPaid) || 0);

    setSubmitting(true);
    try {
      const res = await submitMartRenewalRequest({
        requestedPlan: selectedPackage.planKey,
        requestedHours: selectedPackage.planKey === 'hourly' ? requestedHours : undefined,
        amountPaid: parsedPaid,
        paymentMethod,
        transactionReference: transactionReference.trim() || undefined,
        paymentDate,
        notes: notes.trim() || undefined,
      });
      setFormSuccess(
        `Renewal request ${res.request.id} submitted for ${selectedPackage.name} (${formatPKR(res.request.finalAmount)}). Master Admin approval will ${isAlreadyActive ? 'extend your current expiry date' : 'unlock all modules immediately'}.`
      );
      setTransactionReference('');
      setNotes('');
      await onRefreshStatus();
      onNotify?.('Renewal request submitted to Master Admin.', 'success');
    } catch (err: any) {
      const msg = err?.message || 'Failed to submit renewal request.';
      setFormError(msg);
      onNotify?.(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const permanentMartId = resolvedShop?.id || '—';
  const permanentUserId = resolvedShop?.userId || `USR-${permanentMartId}`;
  const currentPlanLabel = resolvedShop?.plan ? getPlanDisplayLabel(resolvedShop.plan, packages, resolvedShop.hoursCount) : '—';
  const activationDisplay = resolvedShop?.activationAt
    ? new Date(resolvedShop.activationAt).toLocaleString('en-PK')
    : resolvedShop?.startDate || '—';
  const expiryDisplay = resolvedShop?.expiryAt
    ? new Date(resolvedShop.expiryAt).toLocaleString('en-PK')
    : resolvedShop?.expiryDate || (isAlreadyActive ? 'LIFETIME' : 'Expired');

  return (
    <div
      data-testid="expired-subscription-screen"
      className="flex-1 min-h-full bg-slate-950 text-slate-100 p-4 sm:p-6 lg:p-8 overflow-y-auto"
    >
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Top Action Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 border ${
                isAlreadyActive
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                  : 'bg-red-500/15 border-red-500/40 text-red-400'
              }`}
            >
              {isAlreadyActive ? <CreditCard className="w-6 h-6" /> : <ShieldAlert className="w-6 h-6" />}
            </div>
            <div className="min-w-0">
              <div
                className={`text-xs font-semibold tracking-wide ${
                  isAlreadyActive ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {isAlreadyActive
                  ? 'Active License · Advance Renewal & Upgrade'
                  : resolvedShop?.status === 'terminated'
                  ? 'Subscription Terminated by Super Admin · Action Required'
                  : 'Subscription Expired · Action Required'}
              </div>
              <h1 className="text-xl sm:text-2xl font-bold text-white truncate">
                {attemptedModule
                  ? `${attemptedModule} is Locked`
                  : isAlreadyActive
                  ? 'Subscription Details & Renewal'
                  : resolvedShop?.status === 'terminated'
                  ? 'Subscription Terminated'
                  : 'Subscription Expired'}
              </h1>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {onOpenAlertsDrawer && (
              <button
                type="button"
                onClick={onOpenAlertsDrawer}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
              >
                <Bell className="w-4 h-4 text-amber-400" />
                <span>Expiry Alerts ({alerts.length})</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleRefresh}
              disabled={refreshing}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <RefreshCw className={`w-4 h-4 text-emerald-400 ${refreshing ? 'animate-spin' : ''}`} />
              <span>{refreshing ? 'Checking...' : 'Check Status'}</span>
            </button>
            <button
              type="button"
              onClick={onBackToDashboard}
              data-testid="expired-back-to-dashboard"
              className="min-h-[40px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Dashboard</span>
            </button>
          </div>
        </div>

        {/* Main 2-Column Workspace */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* LEFT COLUMN: Mart Identity, Subscription Dates, Locked Modules & Admin Contact */}
          <div className="lg:col-span-5 space-y-5">
            {/* Account & Subscription Summary */}
            <section className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-800">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Store className="w-5 h-5 text-amber-400 shrink-0" />
                  <h2 className="text-base font-bold text-white truncate">
                    {resolvedShop?.shopName || 'Mart Account'}
                  </h2>
                </div>
                <span className="text-xs font-bold text-red-400 whitespace-nowrap">
                  {isAlreadyActive
                    ? 'ACTIVE LICENSE'
                    : resolvedShop?.status === 'terminated'
                    ? 'SUBSCRIPTION TERMINATED'
                    : 'SUBSCRIPTION EXPIRED'}
                </span>
              </div>

              {resolvedShop?.status === 'terminated' && !isAlreadyActive && (
                <div className="p-3 rounded-xl bg-red-950/60 border border-red-500/40 text-xs space-y-1">
                  <div className="font-bold text-red-300">Terminated by Super Admin</div>
                  {resolvedShop.terminationReason && (
                    <div className="text-red-200">Reason: {resolvedShop.terminationReason}</div>
                  )}
                  {resolvedShop.terminatedAt && (
                    <div className="text-[11px] font-mono text-red-300/80">
                      Terminated At: {new Date(resolvedShop.terminatedAt).toLocaleString('en-PK')}
                    </div>
                  )}
                </div>
              )}

              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
                <div>
                  <dt className="text-slate-400">Permanent Mart ID</dt>
                  <dd className="font-mono font-semibold text-white mt-0.5 tabular-nums">{permanentMartId}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Permanent User ID</dt>
                  <dd className="font-mono font-semibold text-emerald-300 mt-0.5 tabular-nums">{permanentUserId}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Account Username</dt>
                  <dd className="font-semibold text-white mt-0.5">{username || resolvedShop?.ownerUsername || '—'}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Last Package</dt>
                  <dd className="font-semibold text-amber-300 mt-0.5">{currentPlanLabel}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Activation Time</dt>
                  <dd className="font-mono text-slate-200 mt-0.5 tabular-nums">{activationDisplay}</dd>
                </div>
                <div>
                  <dt className="text-slate-400">Expiry Time</dt>
                  <dd className="font-mono text-red-300 font-semibold mt-0.5 tabular-nums">{expiryDisplay}</dd>
                </div>
              </dl>

              <div className="pt-3 border-t border-slate-800 text-xs text-emerald-300 leading-relaxed">
                All existing sales invoices, purchase bills, product stock, Daily Hisab registers, expenses, staff records, and customer Udhaar data remain safely preserved in your database. Renewing with your Mart ID restores full access immediately.
              </div>
            </section>

            {/* Locked Modules Status */}
            <section className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Lock className="w-4 h-4 text-red-400" />
                  <span>Locked Transaction Modules ({LOCKED_MODULES.length})</span>
                </h3>
                <span className="text-xs text-slate-400">Locked until renewed</span>
              </div>
              <div className="divide-y divide-slate-800 border border-slate-800 rounded-xl overflow-hidden">
                {LOCKED_MODULES.map((mod) => {
                  const isCurrentAttempt =
                    attemptedModule && attemptedModule.toLowerCase() === mod.name.toLowerCase();
                  return (
                    <div
                      key={mod.name}
                      className={`px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs ${
                        isCurrentAttempt ? 'bg-red-950/50' : 'bg-slate-950/40'
                      }`}
                    >
                      <div>
                        <div className="font-semibold text-white">{mod.name}</div>
                        <div className="text-slate-400 text-[11px]">{mod.detail}</div>
                      </div>
                      <span className="font-semibold text-red-400 whitespace-nowrap inline-flex items-center gap-1">
                        <Lock className="w-3.5 h-3.5" />
                        <span>Locked</span>
                      </span>
                    </div>
                  );
                })}
              </div>
              <p className="text-[11px] text-slate-400">
                Dashboard, Sale Summary, Stock views, Reports, Settings, and Renewal Requests remain accessible while expired.
              </p>
            </section>

            {/* Master Admin Contact */}
            <section className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-white">Master Admin Renewal Support</h3>
              <p className="text-xs text-slate-400">
                Contact {masterContact.name} on WhatsApp or phone for instant approval after submitting your renewal request.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <a
                  href={`https://wa.me/92${masterContact.whatsapp.replace(/^0/, '')}`}
                  target="_blank"
                  rel="noreferrer"
                  className="min-h-[42px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>WhatsApp: {masterContact.whatsapp}</span>
                </a>
                <a
                  href={`tel:${masterContact.mobile}`}
                  className="min-h-[42px] px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-bold flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <Phone className="w-4 h-4 text-amber-400" />
                  <span>Call: {masterContact.mobile}</span>
                </a>
              </div>
            </section>
          </div>

          {/* RIGHT COLUMN: Submit Renewal Request + Previous Requests */}
          <div className="lg:col-span-7 space-y-5">
            <section className="bg-slate-900 border border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-800">
                <div>
                  <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                    <CreditCard className="w-5 h-5 text-emerald-400" />
                    <span>Request Subscription Renewal</span>
                  </h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Select your desired package and payment details. Your Mart ID ({permanentMartId}) and existing records stay intact.
                  </p>
                </div>
                <div className="text-right">
                  <div className="text-[11px] text-slate-400">Selected Package Total</div>
                  <div className="text-lg font-bold text-emerald-400 font-mono tabular-nums">
                    {formatPKR(computedTotalPKR)}
                  </div>
                </div>
              </div>

              {formError && (
                <div className="p-3 rounded-xl bg-red-950/60 border border-red-500/40 text-red-200 text-xs flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>{formError}</span>
                </div>
              )}

              {formSuccess && (
                <div className="p-3 rounded-xl bg-emerald-950/60 border border-emerald-500/40 text-emerald-200 text-xs flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <span>{formSuccess}</span>
                </div>
              )}

              <form onSubmit={handleSubmitRenewal} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-300 mb-2">
                    Select Subscription Package (PKR)
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {packages.map((pkg) => {
                      const active = selectedPlan === pkg.planKey;
                      return (
                        <button
                          key={pkg.id}
                          type="button"
                          onClick={() => setSelectedPlan(pkg.planKey)}
                          className={`p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-emerald-950/70 border-emerald-400 text-white'
                              : 'bg-slate-950/60 border-slate-800 hover:border-slate-600 text-slate-300'
                          }`}
                        >
                          <div className="text-xs font-bold text-white truncate">{pkg.name}</div>
                          <div className="mt-1 flex items-center justify-between text-xs font-mono tabular-nums">
                            <span className="text-emerald-400 font-semibold">
                              {formatPKR(pkg.effectivePrice)}
                              {pkg.planKey === 'hourly' ? '/hr' : ''}
                            </span>
                            {pkg.isCustomMartPrice && (
                              <span className="text-[10px] text-amber-300 font-sans">Custom</span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {selectedPackage?.planKey === 'hourly' && (
                  <div>
                    <label htmlFor="renewal-hours" className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Number of Hours
                    </label>
                    <input
                      id="renewal-hours"
                      type="number"
                      min={1}
                      max={87600}
                      value={requestedHours}
                      onChange={(e) => setRequestedHours(Math.max(1, Number(e.target.value) || 1))}
                      className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm font-mono tabular-nums focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label htmlFor="renewal-method" className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Payment Method
                    </label>
                    <select
                      id="renewal-method"
                      value={paymentMethod}
                      onChange={(e) => setPaymentMethod(e.target.value)}
                      className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm focus:outline-none focus:border-emerald-500"
                    >
                      <option value="Easypaisa">Easypaisa</option>
                      <option value="JazzCash">JazzCash</option>
                      <option value="Bank Transfer">Bank Transfer</option>
                      <option value="Cash">Cash</option>
                      <option value="Other">Other</option>
                    </select>
                  </div>

                  <div>
                    <label htmlFor="renewal-paid" className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Amount Sent (PKR)
                    </label>
                    <input
                      id="renewal-paid"
                      type="number"
                      min={0}
                      placeholder={`${computedTotalPKR}`}
                      value={amountPaid}
                      onChange={(e) => setAmountPaid(e.target.value)}
                      className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm font-mono tabular-nums focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  <div>
                    <label htmlFor="renewal-trx" className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Transaction ID / Reference
                    </label>
                    <input
                      id="renewal-trx"
                      type="text"
                      placeholder="e.g. TRX-8849201"
                      value={transactionReference}
                      onChange={(e) => setTransactionReference(e.target.value)}
                      className="w-full min-h-[42px] px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-sm focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Payment Date
                    </label>
                    <AppDatePicker
                      value={paymentDate}
                      onChange={setPaymentDate}
                      valueFormat="YYYY-MM-DD"
                      displayFormat="DD/MM/YYYY"
                      theme="dark"
                      ariaLabel="Payment Date"
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="renewal-notes" className="block text-xs font-semibold text-slate-300 mb-1.5">
                    Notes for Master Admin (Optional)
                  </label>
                  <textarea
                    id="renewal-notes"
                    rows={2}
                    placeholder="Add sender number, payment slip notes, or renewal message..."
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-white text-xs focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <span className="text-xs text-slate-400">
                    Renewing after expiry activates from Master Admin approval time.
                  </span>
                  <button
                    type="submit"
                    disabled={submitting}
                    data-testid="submit-renewal-request-btn"
                    className="min-h-[44px] px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <Send className="w-4 h-4" />
                    <span>{submitting ? 'Submitting Request...' : 'Submit Renewal Request'}</span>
                  </button>
                </div>
              </form>
            </section>

            {/* Renewal Request History for this Mart */}
            <section className="bg-slate-900 border border-slate-800 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-white flex items-center gap-2">
                  <Clock className="w-4 h-4 text-amber-400" />
                  <span>Your Renewal Requests ({renewalRequests.length})</span>
                </h3>
                <span className="text-xs text-slate-400">Updated live</span>
              </div>

              {renewalRequests.length === 0 ? (
                <div className="py-6 text-center text-xs text-slate-400 border border-dashed border-slate-800 rounded-xl">
                  No renewal requests submitted yet. Use the form above to request activation.
                </div>
              ) : (
                <div className="overflow-x-auto border border-slate-800 rounded-xl">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                      <tr>
                        <th className="px-3.5 py-2.5 font-semibold">Request</th>
                        <th className="px-3.5 py-2.5 font-semibold">Package</th>
                        <th className="px-3.5 py-2.5 font-semibold text-right">Amount</th>
                        <th className="px-3.5 py-2.5 font-semibold">Status</th>
                        <th className="px-3.5 py-2.5 font-semibold">Review Notes</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                      {renewalRequests.map((req) => (
                        <tr key={req.id} className="hover:bg-slate-950/60">
                          <td className="px-3.5 py-2.5">
                            <div className="font-mono font-semibold text-white">{req.id}</div>
                            <div className="text-[11px] text-slate-400 tabular-nums">
                              {new Date(req.requestedAt).toLocaleString('en-PK')}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5 text-slate-200">
                            <div>{req.packageName}</div>
                            <div className="text-[11px] text-slate-400">
                              {req.paymentMethod || '—'}
                              {req.transactionReference ? ` · ${req.transactionReference}` : ''}
                            </div>
                          </td>
                          <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">
                            <div className="text-white font-semibold">{formatPKR(req.finalAmount)}</div>
                            <div className="text-[11px] text-emerald-400">Paid {formatPKR(req.amountPaid)}</div>
                          </td>
                          <td className="px-3.5 py-2.5 font-semibold">
                            <span
                              className={
                                req.status === 'approved'
                                  ? 'text-emerald-400'
                                  : req.status === 'rejected'
                                  ? 'text-red-400'
                                  : 'text-amber-300'
                              }
                            >
                              {req.status === 'approved'
                                ? 'Approved'
                                : req.status === 'rejected'
                                ? 'Rejected'
                                : 'Pending Review'}
                            </span>
                          </td>
                          <td className="px-3.5 py-2.5 text-slate-300">
                            {req.reviewNotes || req.notes || 'Waiting for Master Admin review'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
};
