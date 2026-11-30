import React, { useMemo, useState } from 'react';
import {
  Bell,
  Clock,
  History,
  RefreshCw,
  Search,
} from 'lucide-react';
import {
  ShopAccount,
  SubscriptionAlertMilestone,
  SubscriptionExpiryAlertRecord,
  SubscriptionLifecycleEvent,
} from '../../types/pos';
import { formatPKR } from '../../utils/subscriptionHelpers';
import { AppDatePicker } from '../AppDatePicker';

interface ExpiryAlertsTabProps {
  alerts: SubscriptionExpiryAlertRecord[];
  shops: ShopAccount[];
  onRefresh: () => Promise<void>;
}

const MILESTONE_LABELS: Record<SubscriptionAlertMilestone, string> = {
  '7_days': '7 Days Before Expiry',
  '3_days': '3 Days Before Expiry',
  '1_day': '1 Day (24h) Before Expiry',
  '12_hours': '12 Hours Before Expiry',
  '1_hour': '1 Hour Before Expiry',
  expired: 'Expired at Zero',
};

export const ExpiryAlertsTab: React.FC<ExpiryAlertsTabProps> = ({
  alerts,
  shops,
  onRefresh,
}) => {
  const [search, setSearch] = useState('');
  const [milestoneFilter, setMilestoneFilter] = useState<string>('all');
  const [shopFilter, setShopFilter] = useState<string>('all');
  const [readFilter, setReadFilter] = useState<'all' | 'unread' | 'read'>('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return alerts.filter((a) => {
      if (milestoneFilter !== 'all' && a.milestone !== milestoneFilter) return false;
      if (shopFilter !== 'all' && a.shopId !== shopFilter) return false;
      if (readFilter === 'unread' && a.readByShopAt) return false;
      if (readFilter === 'read' && !a.readByShopAt) return false;
      if (!q) return true;
      return (
        a.shopName.toLowerCase().includes(q) ||
        a.shopId.toLowerCase().includes(q) ||
        a.title.toLowerCase().includes(q) ||
        a.message.toLowerCase().includes(q)
      );
    });
  }, [alerts, search, milestoneFilter, shopFilter, readFilter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Subscription Expiry Alerts</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Server-dispatched milestone alerts (7 days, 3 days, 1 day, 12 hours, 1 hour, and exact expiry) across all Mart accounts.
          </p>
        </div>
        <button
          type="button"
          onClick={onRefresh}
          className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>Refresh Alerts</span>
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-3 flex flex-wrap items-center gap-3 text-xs">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Mart name, ID, alert title or message..."
            className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 focus:outline-none focus:border-slate-900"
          />
        </div>
        <select
          value={shopFilter}
          onChange={(e) => setShopFilter(e.target.value)}
          className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold"
        >
          <option value="all">All Marts</option>
          {shops.map((s) => (
            <option key={s.id} value={s.id}>
              {s.shopName} ({s.id})
            </option>
          ))}
        </select>
        <select
          value={milestoneFilter}
          onChange={(e) => setMilestoneFilter(e.target.value)}
          className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold"
        >
          <option value="all">All Milestones</option>
          {(Object.keys(MILESTONE_LABELS) as SubscriptionAlertMilestone[]).map((m) => (
            <option key={m} value={m}>
              {MILESTONE_LABELS[m]}
            </option>
          ))}
        </select>
        <select
          value={readFilter}
          onChange={(e) => setReadFilter(e.target.value as any)}
          className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold"
        >
          <option value="all">All Read States</option>
          <option value="unread">Unread by Mart</option>
          <option value="read">Acknowledged by Mart</option>
        </select>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between text-xs font-bold text-slate-900">
          <div className="flex items-center gap-2">
            <Bell className="w-4 h-4 text-amber-600" />
            <span>Dispatched Alerts ({filtered.length})</span>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
              <tr>
                <th className="py-3 px-4">Mart</th>
                <th className="py-3 px-4">Milestone</th>
                <th className="py-3 px-4">Alert Message</th>
                <th className="py-3 px-4">Target Expiry</th>
                <th className="py-3 px-4">Sent At</th>
                <th className="py-3 px-4">Mart Read State</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {filtered.map((a) => (
                <tr key={a.id} className="hover:bg-slate-50">
                  <td className="py-3 px-4">
                    <div className="font-bold text-slate-900">{a.shopName}</div>
                    <div className="font-mono text-[11px] text-slate-500">{a.shopId}</div>
                  </td>
                  <td className="py-3 px-4">
                    <span
                      className={`font-semibold ${
                        a.milestone === 'expired'
                          ? 'text-red-700'
                          : a.milestone === '1_hour' || a.milestone === '12_hours'
                            ? 'text-amber-700'
                            : 'text-slate-800'
                      }`}
                    >
                      {MILESTONE_LABELS[a.milestone] || a.milestone}
                    </span>
                  </td>
                  <td className="py-3 px-4 max-w-md">
                    <div className="font-semibold text-slate-900">{a.title}</div>
                    <div className="text-slate-600">{a.message}</div>
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-[11px] text-slate-700">
                    {new Date(a.expiryAt).toLocaleString('en-PK')}
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-[11px] text-slate-600">
                    {new Date(a.createdAt).toLocaleString('en-PK')}
                  </td>
                  <td className="py-3 px-4">
                    {a.readByShopAt ? (
                      <span className="text-emerald-700 font-semibold">
                        Read ({new Date(a.readByShopAt).toLocaleDateString('en-PK')})
                      </span>
                    ) : (
                      <span className="text-amber-700 font-semibold">Unread</span>
                    )}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-slate-500">
                    No subscription expiry alerts match your filters.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};

interface SubscriptionHistoryTabProps {
  events: SubscriptionLifecycleEvent[];
  shops: ShopAccount[];
}

export const SubscriptionHistoryTab: React.FC<SubscriptionHistoryTabProps> = ({
  events,
  shops,
}) => {
  const [search, setSearch] = useState('');
  const [shopFilter, setShopFilter] = useState('all');
  const [eventTypeFilter, setEventTypeFilter] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const eventTypes = useMemo(() => {
    const s = new Set<string>();
    events.forEach((e) => {
      if (e.eventType) s.add(e.eventType);
    });
    return Array.from(s);
  }, [events]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return events.filter((ev) => {
      if (shopFilter !== 'all' && ev.shopId !== shopFilter) return false;
      if (eventTypeFilter !== 'all' && ev.eventType !== eventTypeFilter) return false;
      const evDate = (ev.timestamp || '').slice(0, 10);
      if (dateFrom && evDate && evDate < dateFrom) return false;
      if (dateTo && evDate && evDate > dateTo) return false;
      if (!q) return true;
      return (
        ev.shopName.toLowerCase().includes(q) ||
        ev.shopId.toLowerCase().includes(q) ||
        ev.eventType.toLowerCase().includes(q) ||
        (ev.notes || '').toLowerCase().includes(q) ||
        (ev.durationLabel || '').toLowerCase().includes(q) ||
        (ev.receiptNumber || '').toLowerCase().includes(q)
      );
    });
  }, [events, search, shopFilter, eventTypeFilter, dateFrom, dateTo]);

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-slate-900">Permanent Subscription History</h1>
        <p className="text-xs text-slate-500 mt-0.5">
          Immutable audit log of Mart activations, renewals, upgrades, custom price adjustments, discounts, and expiry transitions.
        </p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
        <div className="relative lg:col-span-2">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search Mart, event, receipt, or notes..."
            className="w-full min-h-[38px] pl-9 pr-3 py-1.5 rounded-lg border border-slate-200 focus:outline-none focus:border-slate-900"
          />
        </div>
        <select
          value={shopFilter}
          onChange={(e) => setShopFilter(e.target.value)}
          className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold"
        >
          <option value="all">All Marts</option>
          {shops.map((s) => (
            <option key={s.id} value={s.id}>
              {s.shopName} ({s.id})
            </option>
          ))}
        </select>
        <select
          value={eventTypeFilter}
          onChange={(e) => setEventTypeFilter(e.target.value)}
          className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold"
        >
          <option value="all">All Event Types</option>
          {eventTypes.map((et) => (
            <option key={et} value={et}>
              {et}
            </option>
          ))}
        </select>
        <div className="grid grid-cols-2 gap-1.5">
          <AppDatePicker
            value={dateFrom}
            onChange={setDateFrom}
            placeholder="From date"
            allowClear={true}
            title="History From Date"
          />
          <AppDatePicker
            value={dateTo}
            onChange={setDateTo}
            placeholder="To date"
            allowClear={true}
            title="History To Date"
          />
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between text-xs font-bold text-slate-900">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-700" />
            <span>Lifecycle Timeline ({filtered.length})</span>
          </div>
        </div>
        <div className="divide-y divide-slate-100 max-h-[620px] overflow-y-auto text-xs">
          {filtered.map((ev) => (
            <div key={ev.id} className="px-5 py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="space-y-1 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`font-mono text-[11px] font-bold px-2 py-0.5 rounded ${
                      ev.eventType === 'TERMINATED' || ev.eventType === 'EXPIRED'
                        ? 'bg-red-100 text-red-800'
                        : 'bg-slate-100 text-slate-800'
                    }`}
                  >
                    {ev.eventType}
                  </span>
                  <span className="font-bold text-slate-900">{ev.shopName}</span>
                  <span className="font-mono text-[11px] text-slate-500">Mart ID: {ev.shopId}</span>
                  {ev.userId && (
                    <span className="font-mono text-[11px] text-emerald-700">User ID: {ev.userId}</span>
                  )}
                  {ev.receiptNumber && (
                    <span className="font-mono text-[11px] text-emerald-700 font-semibold">
                      #{ev.receiptNumber}
                    </span>
                  )}
                </div>
                <div className="text-slate-700">
                  {ev.previousPlan && ev.newPlan && ev.previousPlan !== ev.newPlan ? (
                    <span className="font-semibold">
                      {ev.previousPlan} {'->'} {ev.newPlan}
                    </span>
                  ) : (
                    ev.durationLabel || ev.newPlan || ev.plan || 'Subscription Update'
                  )}
                  {ev.previousExpiryAt || ev.newExpiryAt ? (
                    <span className="ml-2 font-mono text-[11px] text-slate-500">
                      Expiry: {ev.previousExpiryAt ? ev.previousExpiryAt.slice(0, 10) : '—'} {'->'}{' '}
                      {ev.newExpiryAt ? ev.newExpiryAt.slice(0, 10) : 'LIFETIME'}
                    </span>
                  ) : null}
                </div>
                {ev.terminationReason && (
                  <div className="text-red-700 font-medium">
                    Termination Reason: {ev.terminationReason}
                    {ev.terminatedAt ? ` · ${new Date(ev.terminatedAt).toLocaleString('en-PK')}` : ''}
                  </div>
                )}
                {ev.notes && <div className="text-slate-600">{ev.notes}</div>}
                <div className="text-[11px] text-slate-500 flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  <span>Super Admin / Actor: {ev.actor}</span>
                </div>
              </div>
              <div className="text-right shrink-0 space-y-0.5 font-mono tabular-nums">
                {typeof ev.finalAmount === 'number' && (
                  <div className="font-bold text-slate-900">{formatPKR(ev.finalAmount)}</div>
                )}
                {typeof ev.amountPaid === 'number' && (
                  <div className="text-[11px] text-emerald-700">Paid: {formatPKR(ev.amountPaid)}</div>
                )}
                <div className="text-[11px] text-slate-500">
                  {new Date(ev.timestamp).toLocaleString('en-PK')}
                </div>
              </div>
            </div>
          ))}
          {filtered.length === 0 && (
            <div className="p-10 text-center text-slate-500">
              No subscription history events match the current filters.
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
