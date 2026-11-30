import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  Clock,
  CreditCard,
  ShieldCheck,
  X,
} from 'lucide-react';
import { ShopAccount, SubscriptionExpiryAlertRecord } from '../types/pos';
import { MySubscriptionStatusResponse, markSubscriptionAlertRead } from '../utils/subscriptionClient';
import { getServerNowMs } from '../utils/authClient';
import { formatPKR, formatRemainingCountdown, getPlanDisplayLabel } from '../utils/subscriptionHelpers';

export interface MartSubscriptionPanelProps {
  statusData: MySubscriptionStatusResponse | null;
  shop: Partial<ShopAccount> | null | undefined;
  isExpired: boolean;
  alertsModalOpen?: boolean;
  onSetAlertsModalOpen?: (open: boolean) => void;
  onOpenRenewalScreen: () => void;
  onRefreshStatus: () => Promise<void> | void;
}

export const MartSubscriptionPanel: React.FC<MartSubscriptionPanelProps> = ({
  statusData,
  shop,
  isExpired,
  alertsModalOpen,
  onSetAlertsModalOpen,
  onOpenRenewalScreen,
  onRefreshStatus,
}) => {
  const [internalOpen, setInternalOpen] = useState(false);
  const [nowMs, setNowMs] = useState<number>(() => getServerNowMs());
  const [markingRead, setMarkingRead] = useState(false);

  const isDrawerOpen = alertsModalOpen !== undefined ? alertsModalOpen : internalOpen;
  const setDrawerOpen = (v: boolean) => {
    if (onSetAlertsModalOpen) onSetAlertsModalOpen(v);
    else setInternalOpen(v);
  };

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowMs(getServerNowMs());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const resolvedShop = statusData?.shop || shop;
  const packages = statusData?.packages || [];
  const alerts: SubscriptionExpiryAlertRecord[] = statusData?.alerts || [];
  const unreadCount = statusData?.unreadAlertCount ?? alerts.filter((a) => !a.readByShopAt).length;
  const pendingRequestsCount = (statusData?.renewalRequests || []).filter((r) => r.status === 'pending').length;

  const countdown = useMemo(
    () =>
      formatRemainingCountdown(
        resolvedShop?.expiryAt || null,
        Boolean(resolvedShop?.isLifetime || resolvedShop?.plan === 'lifetime'),
        nowMs
      ),
    [resolvedShop?.expiryAt, resolvedShop?.isLifetime, resolvedShop?.plan, nowMs]
  );

  const isTerminated = resolvedShop?.status === 'terminated';
  const effectiveExpired = isExpired || countdown.expired || resolvedShop?.status === 'expired' || isTerminated;
  const planName = resolvedShop?.plan
    ? getPlanDisplayLabel(resolvedShop.plan, packages, resolvedShop.hoursCount)
    : 'Standard Plan';

  const handleMarkAllRead = async () => {
    setMarkingRead(true);
    try {
      await markSubscriptionAlertRead('all');
      await onRefreshStatus();
    } finally {
      setMarkingRead(false);
    }
  };

  const handleMarkSingleRead = async (alertId: string) => {
    try {
      await markSubscriptionAlertRead(alertId);
      await onRefreshStatus();
    } catch {}
  };

  const statusTone = effectiveExpired
    ? 'border-red-500/60 bg-red-950/60 text-red-100'
    : countdown.urgency === 'critical'
    ? 'border-red-400/50 bg-red-950/40 text-red-100'
    : countdown.urgency === 'warning'
    ? 'border-amber-400/50 bg-amber-950/40 text-amber-100'
    : 'border-emerald-500/40 bg-[#03361b]/90 text-emerald-100';

  return (
    <>
      {/* Live Subscription Status & Server Countdown Bar */}
      <section
        data-testid="mart-subscription-bar"
        className={`rounded-2xl border px-4 py-3 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shadow-lg ${statusTone}`}
      >
        <div className="flex flex-wrap items-center gap-3 min-w-0">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
              effectiveExpired
                ? 'bg-red-500/20 border-red-400/50 text-red-300'
                : countdown.urgency === 'warning' || countdown.urgency === 'critical'
                ? 'bg-amber-500/20 border-amber-400/50 text-amber-300'
                : 'bg-emerald-500/20 border-emerald-400/50 text-emerald-300'
            }`}
          >
            {effectiveExpired ? <AlertTriangle className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
          </div>

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-white">
              <span>{planName}</span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="font-mono text-amber-300 tabular-nums">
                Mart ID: {resolvedShop?.id || '—'}
              </span>
              <span aria-hidden="true" className="text-slate-400">·</span>
              <span className="font-mono text-emerald-300 tabular-nums">
                User ID: {resolvedShop?.userId || (resolvedShop?.id ? `USR-${resolvedShop.id}` : '—')}
              </span>
            </div>
            <div className="text-[11px] text-slate-300 mt-0.5 flex flex-wrap items-center gap-2">
              {effectiveExpired ? (
                <span className="text-red-300 font-semibold">
                  {isTerminated ? 'Subscription Terminated by Super Admin' : 'Subscription Expired'} — New Sale, Old Sale, New Purchase, Old Purchase, Customer Udhaar & Daily Hisab are locked.
                </span>
              ) : countdown.isLifetime ? (
                <span>Lifetime License Active — Never auto-expires</span>
              ) : (
                <span>
                  Expires: {resolvedShop?.expiryAt ? new Date(resolvedShop.expiryAt).toLocaleString('en-PK') : resolvedShop?.expiryDate || '—'}
                </span>
              )}
              {pendingRequestsCount > 0 && (
                <span className="text-amber-300 font-semibold">
                  · {pendingRequestsCount} Pending Renewal Request
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {/* Live DD:HH:MM:SS Countdown */}
          <div className="px-3 py-1.5 rounded-xl bg-slate-950/80 border border-white/10 flex items-center gap-2">
            <Clock className={`w-4 h-4 ${effectiveExpired ? 'text-red-400' : 'text-amber-400'}`} />
            <div className="text-left">
              <div className="text-[10px] text-slate-400 leading-none">
                {countdown.isLifetime ? 'Validity' : effectiveExpired ? 'Status' : 'Time Remaining'}
              </div>
              <div
                data-testid="mart-live-countdown"
                className={`text-xs sm:text-sm font-mono font-bold tabular-nums leading-tight ${
                  effectiveExpired
                    ? 'text-red-400'
                    : countdown.urgency === 'critical'
                    ? 'text-red-300'
                    : countdown.urgency === 'warning'
                    ? 'text-amber-300'
                    : 'text-emerald-300'
                }`}
              >
                {isTerminated
                  ? 'TERMINATED (0d 00h 00m 00s)'
                  : effectiveExpired
                  ? 'EXPIRED (0d 00h 00m 00s)'
                  : countdown.formatted}
              </div>
            </div>
          </div>

          {/* Alerts Bell Button */}
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            data-testid="mart-alerts-button"
            className="min-h-[40px] px-3 py-2 rounded-xl bg-slate-950/80 hover:bg-slate-900 border border-white/15 text-xs font-semibold text-white inline-flex items-center gap-2 cursor-pointer whitespace-nowrap"
          >
            <Bell className={`w-4 h-4 ${unreadCount > 0 ? 'text-amber-400' : 'text-slate-300'}`} />
            <span>Alerts</span>
            {unreadCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold font-mono tabular-nums">
                {unreadCount}
              </span>
            )}
          </button>

          {/* Renew / Subscription Details Button */}
          <button
            type="button"
            onClick={onOpenRenewalScreen}
            data-testid="mart-renew-button"
            className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
              effectiveExpired
                ? 'bg-red-600 hover:bg-red-500 text-white'
                : 'bg-amber-400 hover:bg-amber-300 text-slate-950'
            }`}
          >
            <CreditCard className="w-4 h-4" />
            <span>{effectiveExpired ? 'Renew Now' : 'Renew / Upgrade'}</span>
          </button>
        </div>
      </section>

      {/* Expiry Alerts Modal / Feed */}
      {isDrawerOpen && (
        <div className="fixed inset-0 z-[95] bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-xl bg-slate-900 border border-slate-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85dvh]">
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <Bell className="w-5 h-5 text-amber-400" />
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-white">Subscription Expiry Alerts</h3>
                  <p className="text-xs text-slate-400">
                    Automatic milestone reminders at 7d, 3d, 1d, 12h, 1h & expiry
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                aria-label="Close alerts"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-2.5 flex-1">
              {alerts.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-400">
                  No expiry alerts recorded for this subscription cycle yet.
                </div>
              ) : (
                alerts.map((alert) => (
                  <div
                    key={alert.id}
                    className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                      alert.readByShopAt
                        ? 'bg-slate-950/40 border-slate-800 text-slate-300'
                        : 'bg-amber-950/35 border-amber-500/40 text-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`font-bold ${
                          alert.milestone === 'expired' ? 'text-red-400' : 'text-amber-300'
                        }`}
                      >
                        {alert.title || alert.milestone}
                      </span>
                      <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                        {new Date(alert.createdAt).toLocaleString('en-PK')}
                      </span>
                    </div>
                    <p className="leading-relaxed">{alert.message}</p>
                    <div className="flex items-center justify-between pt-1 text-[11px] text-slate-400">
                      <span>
                        {alert.expiryAt
                          ? `Expiry: ${new Date(alert.expiryAt).toLocaleString('en-PK')}`
                          : ''}
                      </span>
                      {!alert.readByShopAt ? (
                        <button
                          type="button"
                          onClick={() => handleMarkSingleRead(alert.id)}
                          className="text-emerald-400 hover:text-emerald-300 font-semibold cursor-pointer"
                        >
                          Mark as Read
                        </button>
                      ) : (
                        <span className="text-slate-500">Read</span>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-800 bg-slate-950/60 flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs text-slate-400 font-mono tabular-nums">
                Balance: {resolvedShop?.remainingBalance ? formatPKR(resolvedShop.remainingBalance) : 'PKR 0'}
              </div>
              <div className="flex items-center gap-2">
                {unreadCount > 0 && (
                  <button
                    type="button"
                    disabled={markingRead}
                    onClick={handleMarkAllRead}
                    className="min-h-[38px] px-3.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <CheckCheck className="w-4 h-4 text-emerald-400" />
                    <span>{markingRead ? 'Marking...' : 'Mark All Read'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setDrawerOpen(false);
                    onOpenRenewalScreen();
                  }}
                  className="min-h-[38px] px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold cursor-pointer"
                >
                  Open Renewal Screen
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
