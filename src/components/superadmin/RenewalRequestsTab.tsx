import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ClipboardCheck,
  RefreshCw,
  Search,
  X,
  XCircle,
} from 'lucide-react';
import {
  DefaultSubscriptionPricing,
  MartRenewalRequest,
  PaymentMethodType,
  ShopAccount,
  SubscriptionDiscountType,
  SubscriptionPackageConfig,
  SubscriptionPlanType,
} from '../../types/pos';
import {
  approveRenewalRequest,
  rejectRenewalRequest,
} from '../../utils/subscriptionClient';
import {
  calculateExpiryFromPlan,
  computeDiscountAndTotals,
  formatPKR,
  isShopCurrentlyExpired,
  resolveEffectivePackagePrice,
} from '../../utils/subscriptionHelpers';

interface RenewalRequestsTabProps {
  requests: MartRenewalRequest[];
  shops: ShopAccount[];
  packages: SubscriptionPackageConfig[];
  defaultPricing: DefaultSubscriptionPricing;
  nowMs: number;
  onRefresh: () => Promise<void>;
  notify: (text: string, type?: 'success' | 'error') => void;
}

export const RenewalRequestsTab: React.FC<RenewalRequestsTabProps> = ({
  requests,
  shops,
  packages,
  defaultPricing,
  nowMs,
  onRefresh,
  notify,
}) => {
  const [statusFilter, setStatusFilter] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const [search, setSearch] = useState('');

  // Review modal state
  const [reviewReq, setReviewReq] = useState<MartRenewalRequest | null>(null);
  const [plan, setPlan] = useState<SubscriptionPlanType>('1_month');
  const [hoursCount, setHoursCount] = useState('2');
  const [agreedPrice, setAgreedPrice] = useState('0');
  const [discountType, setDiscountType] = useState<SubscriptionDiscountType>('fixed');
  const [discountValue, setDiscountValue] = useState('0');
  const [amountPaid, setAmountPaid] = useState('0');
  const [startMode, setStartMode] = useState<'extend_current' | 'from_now'>('extend_current');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType>('Cash');
  const [trxRef, setTrxRef] = useState('');
  const [reviewNotes, setReviewNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const counts = useMemo(() => {
    return {
      pending: requests.filter((r) => r.status === 'pending').length,
      approved: requests.filter((r) => r.status === 'approved').length,
      rejected: requests.filter((r) => r.status === 'rejected').length,
      all: requests.length,
    };
  }, [requests]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return requests.filter((r) => {
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      if (!q) return true;
      return (
        r.shopName.toLowerCase().includes(q) ||
        r.shopId.toLowerCase().includes(q) ||
        (r.userId || '').toLowerCase().includes(q) ||
        (r.packageName || r.requestedPlan).toLowerCase().includes(q) ||
        (r.transactionReference || '').toLowerCase().includes(q)
      );
    });
  }, [requests, statusFilter, search]);

  const openReviewModal = (req: MartRenewalRequest) => {
    const matchedShop = shops.find((s) => s.id === req.shopId);
    const hrs = req.requestedHours && req.requestedHours > 0 ? req.requestedHours : 2;
    const eff = resolveEffectivePackagePrice({
      plan: req.requestedPlan,
      packages,
      defaultPricing,
      shop: matchedShop,
      hoursCount: hrs,
    });
    const basePrice = (req.originalPrice || req.finalAmount) > 0 ? (req.originalPrice || req.finalAmount) : eff.totalPrice;
    const isExpired = isShopCurrentlyExpired(matchedShop, nowMs);

    setReviewReq(req);
    setPlan(req.requestedPlan);
    setHoursCount(String(hrs));
    setAgreedPrice(String(basePrice));
    setDiscountType(matchedShop?.discountType === 'percent' ? 'percent' : 'fixed');
    setDiscountValue(String(matchedShop?.discountValue ?? 0));
    setAmountPaid(String(req.amountPaid || basePrice));
    setStartMode(isExpired || req.requestedPlan === 'lifetime' ? 'from_now' : 'extend_current');
    setPaymentMethod((req.paymentMethod as PaymentMethodType) || 'Cash');
    setTrxRef(req.transactionReference || '');
    setReviewNotes('');
  };

  const applyPlanInReview = (nextPlan: SubscriptionPlanType, nextHours?: string) => {
    if (!reviewReq) return;
    const matchedShop = shops.find((s) => s.id === reviewReq.shopId);
    const hrs = Math.max(1, Number(nextHours ?? hoursCount) || 1);
    const eff = resolveEffectivePackagePrice({
      plan: nextPlan,
      packages,
      defaultPricing,
      shop: matchedShop,
      hoursCount: hrs,
    });
    setPlan(nextPlan);
    setAgreedPrice(String(eff.totalPrice));
  };

  const reviewCalc = computeDiscountAndTotals({
    originalPrice: Number(agreedPrice) || 0,
    discountType,
    discountValue: Number(discountValue) || 0,
    amountPaid: Number(amountPaid) || 0,
  });

  const reviewExpiryPreview = useMemo(() => {
    if (!reviewReq) return '';
    const matchedShop = shops.find((s) => s.id === reviewReq.shopId);
    const currExpMs = matchedShop?.expiryAt ? Date.parse(matchedShop.expiryAt) : 0;
    const baseMs =
      startMode === 'extend_current' && currExpMs > nowMs
        ? currExpMs
        : nowMs;
    const pkg = packages.find((p) => p.planKey === plan);
    const calc = calculateExpiryFromPlan({
      baseMs,
      plan,
      pkg,
      hoursCount: plan === 'hourly' ? Number(hoursCount) || 1 : undefined,
    });
    if (calc.isLifetime) return 'LIFETIME — NO EXPIRY';
    return calc.expiryAt ? new Date(calc.expiryAt).toLocaleString('en-PK') : calc.expiryDate;
  }, [reviewReq, shops, startMode, nowMs, packages, plan, hoursCount]);

  const handleApprove = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reviewReq || busy) return;
    setBusy(true);
    try {
      const res = await approveRenewalRequest(reviewReq.id, {
        plan,
        hoursCount: plan === 'hourly' ? Number(hoursCount) || 1 : undefined,
        agreedPrice: reviewCalc.originalPrice,
        discountType,
        discountValue: reviewCalc.discountValue,
        amountPaid: Number(amountPaid) || 0,
        startMode,
        paymentMethod,
        transactionReference: trxRef.trim() || undefined,
        reviewNotes: reviewNotes.trim() || undefined,
      });
      setReviewReq(null);
      notify(
        `Approved renewal for "${reviewReq.shopName}" · Receipt ${res.receiptNumber}. Mart unlocked live.`
      );
      await onRefresh();
    } catch (err: any) {
      notify(err?.message || 'Failed to approve renewal request.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleReject = async () => {
    if (!reviewReq || busy) return;
    setBusy(true);
    try {
      await rejectRenewalRequest(
        reviewReq.id,
        reviewNotes.trim() || 'Rejected by Master Admin'
      );
      setReviewReq(null);
      notify(`Rejected renewal request from "${reviewReq.shopName}".`);
      await onRefresh();
    } catch (err: any) {
      notify(err?.message || 'Failed to reject renewal request.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Mart Renewal Requests</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Review renewal requests sent by Mart owners, adjust package/discount/payment terms if needed, and approve or reject in real time.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Requests</span>
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
          {(
            [
              { id: 'pending', label: `Pending (${counts.pending})` },
              { id: 'approved', label: `Approved (${counts.approved})` },
              { id: 'rejected', label: `Rejected (${counts.rejected})` },
              { id: 'all', label: `All (${counts.all})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setStatusFilter(t.id)}
              className={`px-3 py-1.5 rounded-md font-semibold whitespace-nowrap cursor-pointer ${
                statusFilter === t.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-[220px] max-w-sm">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Mart, ID, package or TRX ref..."
            className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 focus:outline-none focus:border-slate-900"
          />
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center gap-2 text-xs font-bold text-slate-900">
          <ClipboardCheck className="w-4 h-4 text-emerald-700" />
          <span>Renewal Queue ({filtered.length})</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th className="py-3 px-4">Mart &amp; Permanent IDs</th>
                <th className="py-3 px-4">Requested Package</th>
                <th className="py-3 px-4 text-right">Submitted Payment</th>
                <th className="py-3 px-4">Method &amp; Reference</th>
                <th className="py-3 px-4">Submitted At</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((r) => (
                <tr key={r.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4">
                    <div className="font-bold text-slate-900">{r.shopName}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      Mart: {r.shopId} · User: {r.userId || 'N/A'}
                    </div>
                  </td>
                  <td className="py-3 px-4">
                    <div className="font-semibold text-slate-900">
                      {r.packageName || r.requestedPlan}
                      {r.requestedPlan === 'hourly' && r.requestedHours ? ` (${r.requestedHours}h)` : ''}
                    </div>
                    {r.notes && <div className="text-[11px] text-slate-500 max-w-xs truncate">{r.notes}</div>}
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    <div className="font-bold text-emerald-700">{formatPKR(r.amountPaid)}</div>
                    <div className="text-[11px] text-slate-500">Rate: {formatPKR(r.finalAmount ?? r.originalPrice)}</div>
                  </td>
                  <td className="py-3 px-4">
                    <div className="text-slate-800">{r.paymentMethod || 'Cash'}</div>
                    {r.transactionReference && (
                      <div className="font-mono text-[11px] text-slate-500">Ref: {r.transactionReference}</div>
                    )}
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-[11px] text-slate-600">
                    {new Date(r.requestedAt).toLocaleString('en-PK')}
                  </td>
                  <td className="py-3 px-4">
                    <span
                      className={`font-bold uppercase ${
                        r.status === 'approved'
                          ? 'text-emerald-700'
                          : r.status === 'rejected'
                            ? 'text-red-700'
                            : 'text-amber-700'
                      }`}
                    >
                      {r.status}
                    </span>
                    {r.receiptNumber && (
                      <div className="font-mono text-[10px] text-slate-500">{r.receiptNumber}</div>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right">
                    {r.status === 'pending' ? (
                      <button
                        type="button"
                        onClick={() => openReviewModal(r)}
                        className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold cursor-pointer"
                      >
                        Review &amp; Approve
                      </button>
                    ) : (
                      <span className="text-[11px] text-slate-500">
                        {r.reviewedBy || 'Reviewed'}
                        {r.reviewNotes ? ` · ${r.reviewNotes}` : ''}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-slate-500">
                    No renewal requests in this queue.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* REVIEW & APPROVE / REJECT MODAL */}
      {reviewReq && (
        <div className="fixed inset-0 bg-black/60 flex items-center justify-center p-3 sm:p-5 z-50 overflow-y-auto">
          <div className="bg-white rounded-2xl w-full max-w-lg p-5 sm:p-6 shadow-2xl border border-slate-200 my-auto">
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 mb-4">
              <div>
                <h3 className="font-bold text-slate-900 text-base">
                  Review Renewal Request — {reviewReq.shopName}
                </h3>
                <p className="text-[11px] font-mono text-slate-500">
                  Mart: {reviewReq.shopId} · Request: {reviewReq.id}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setReviewReq(null)}
                className="text-slate-400 hover:text-slate-800 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleApprove} className="space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Approved Package</label>
                  <select
                    value={plan}
                    onChange={(e) => applyPlanInReview(e.target.value as SubscriptionPlanType)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                  >
                    {packages.map((p) => (
                      <option key={p.planKey} value={p.planKey}>
                        {p.name} ({formatPKR(p.defaultPrice)})
                      </option>
                    ))}
                  </select>
                </div>
                {plan === 'hourly' ? (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Hours</label>
                    <input
                      type="number"
                      min={1}
                      step="1"
                      value={hoursCount}
                      onChange={(e) => {
                        setHoursCount(e.target.value);
                        applyPlanInReview('hourly', e.target.value);
                      }}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono font-bold"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block font-semibold text-slate-700 mb-1">Renewal Start Mode</label>
                    <select
                      value={startMode}
                      onChange={(e) => setStartMode(e.target.value as 'extend_current' | 'from_now')}
                      disabled={plan === 'lifetime'}
                      className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white disabled:opacity-50"
                    >
                      <option value="extend_current">Extend Current Expiry (if active)</option>
                      <option value="from_now">Start Fresh from Approval Time</option>
                    </select>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Agreed Fee</label>
                  <input
                    type="number"
                    min={0}
                    value={agreedPrice}
                    onChange={(e) => setAgreedPrice(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Disc Type</label>
                  <select
                    value={discountType}
                    onChange={(e) => setDiscountType(e.target.value as SubscriptionDiscountType)}
                    className="w-full px-2 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="fixed">PKR</option>
                    <option value="percent">%</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Discount</label>
                  <input
                    type="number"
                    min={0}
                    value={discountValue}
                    onChange={(e) => setDiscountValue(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Paid (PKR)</label>
                  <input
                    type="number"
                    min={0}
                    value={amountPaid}
                    onChange={(e) => setAmountPaid(e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg border border-slate-300 font-mono font-bold"
                  />
                </div>
              </div>

              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 grid grid-cols-2 gap-2 font-mono tabular-nums text-[11px]">
                <div>Final Payable: <strong>{formatPKR(reviewCalc.finalAmount)}</strong></div>
                <div className="text-right">
                  Remaining Due:{' '}
                  <strong className={reviewCalc.remainingBalance > 0 ? 'text-red-700' : 'text-emerald-700'}>
                    {formatPKR(reviewCalc.remainingBalance)}
                  </strong>
                </div>
                <div className="col-span-2 text-slate-600">
                  Calculated New Expiry: <strong className="text-slate-900">{reviewExpiryPreview}</strong>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Payment Method</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as PaymentMethodType)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                  >
                    <option value="Cash">Cash</option>
                    <option value="Easypaisa">Easypaisa</option>
                    <option value="JazzCash">JazzCash</option>
                    <option value="Bank Transfer">Bank Transfer</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">TRX / Reference</label>
                  <input
                    type="text"
                    value={trxRef}
                    onChange={(e) => setTrxRef(e.target.value)}
                    placeholder="Optional"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-700 mb-1">Admin Review Notes</label>
                <input
                  type="text"
                  value={reviewNotes}
                  onChange={(e) => setReviewNotes(e.target.value)}
                  placeholder="Approval note or rejection reason..."
                  className="w-full px-3 py-2 rounded-lg border border-slate-300"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-200">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleReject}
                  className="px-4 py-2 rounded-xl bg-red-50 hover:bg-red-100 text-red-700 border border-red-200 font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <XCircle className="w-4 h-4" />
                  <span>Reject Request</span>
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setReviewReq(null)}
                    className="px-4 py-2 rounded-xl border border-slate-300 font-semibold text-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="px-5 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{busy ? 'Activating...' : 'Approve & Unlock Mart'}</span>
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
