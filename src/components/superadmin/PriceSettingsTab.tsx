import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronRight,
  Edit2,
  History,
  Percent,
  RotateCcw,
  Save,
  Tag,
} from 'lucide-react';
import {
  DefaultSubscriptionPricing,
  ShopAccount,
  SubscriptionDiscountType,
  SubscriptionPackageConfig,
  SubscriptionPlanType,
  SubscriptionPriceHistoryEntry,
} from '../../types/pos';
import { safeFetchJson } from '../../utils/apiClient';
import { updateShopCustomPricing } from '../../utils/subscriptionClient';
import { formatPKR, planKeyToPricingField } from '../../utils/subscriptionHelpers';

interface PriceSettingsTabProps {
  defaultPricing: DefaultSubscriptionPricing;
  packages: SubscriptionPackageConfig[];
  pricingHistory: SubscriptionPriceHistoryEntry[];
  shops: ShopAccount[];
  onRefresh: () => Promise<void>;
  notify: (text: string, type?: 'success' | 'error') => void;
}

const PLAN_PRICING_FIELDS: Array<{
  planKey: SubscriptionPlanType;
  pricingField: keyof Omit<DefaultSubscriptionPricing, 'previousPrices' | 'lastUpdated' | 'updatedBy'>;
  label: string;
  unit: string;
}> = [
  { planKey: 'hourly', pricingField: 'hourlyRate', label: 'Hourly Access', unit: 'per hour' },
  { planKey: '1_day', pricingField: 'oneDay', label: '1 Day (24 Hours)', unit: 'per 24h' },
  { planKey: '7_days', pricingField: 'sevenDays', label: '7 Days Weekly', unit: 'per week' },
  { planKey: '1_month', pricingField: 'oneMonth', label: '1 Month Standard', unit: 'per month' },
  { planKey: '3_months', pricingField: 'threeMonths', label: '3 Months Quarterly', unit: 'per 3 months' },
  { planKey: '6_months', pricingField: 'sixMonths', label: '6 Months Half-Year', unit: 'per 6 months' },
  { planKey: '8_months', pricingField: 'eightMonths', label: '8 Months Seasonal', unit: 'per 8 months' },
  { planKey: '12_months', pricingField: 'twelveMonths', label: '12 Months Annual', unit: 'per 12 months' },
  { planKey: 'lifetime', pricingField: 'lifetime', label: 'Lifetime Unlimited', unit: 'one-time' },
];

export const PriceSettingsTab: React.FC<PriceSettingsTabProps> = ({
  defaultPricing,
  packages,
  pricingHistory,
  shops,
  onRefresh,
  notify,
}) => {
  const [isEditingGlobal, setIsEditingGlobal] = useState(false);
  const [globalBusy, setGlobalBusy] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [globalDraft, setGlobalDraft] = useState<Record<string, string>>({});

  // Per-Mart custom price & discount state
  const [selectedShopId, setSelectedShopId] = useState<string>(() => shops[0]?.id || '');
  const [customRatesDraft, setCustomRatesDraft] = useState<Record<string, string>>({});
  const [discountType, setDiscountType] = useState<SubscriptionDiscountType>('fixed');
  const [discountValue, setDiscountValue] = useState<string>('0');
  const [customNotes, setCustomNotes] = useState<string>('');
  const [customBusy, setCustomBusy] = useState(false);

  const syncGlobalDraft = (p: DefaultSubscriptionPricing) => {
    const next: Record<string, string> = {};
    for (const item of PLAN_PRICING_FIELDS) {
      next[item.pricingField] = String((p as any)[item.pricingField] ?? 0);
    }
    setGlobalDraft(next);
  };

  useEffect(() => {
    if (!isEditingGlobal) {
      syncGlobalDraft(defaultPricing);
    }
  }, [defaultPricing, isEditingGlobal]);

  useEffect(() => {
    if (!selectedShopId && shops.length > 0) {
      setSelectedShopId(shops[0].id);
    }
  }, [shops, selectedShopId]);

  const selectedShop = useMemo(
    () => shops.find((s) => s.id === selectedShopId) || null,
    [shops, selectedShopId]
  );

  useEffect(() => {
    if (!selectedShop) return;
    const nextRates: Record<string, string> = {};
    for (const item of PLAN_PRICING_FIELDS) {
      const overrideVal = selectedShop.customPackagePrices?.[item.planKey];
      nextRates[item.planKey] =
        overrideVal !== undefined && overrideVal !== null ? String(overrideVal) : '';
    }
    setCustomRatesDraft(nextRates);
    setDiscountType(selectedShop.discountType === 'percent' ? 'percent' : 'fixed');
    setDiscountValue(String(selectedShop.discountValue ?? 0));
    setCustomNotes('');
  }, [selectedShop]);

  const handleSaveGlobalPrices = async () => {
    if (globalBusy) return;
    const payload: Record<string, number> = {};
    for (const item of PLAN_PRICING_FIELDS) {
      const num = Number(globalDraft[item.pricingField]);
      if (!Number.isFinite(num) || num < 0) {
        notify(`Invalid PKR price for "${item.label}".`, 'error');
        return;
      }
      payload[item.pricingField] = Math.round(num);
    }

    setGlobalBusy(true);
    try {
      const res = await safeFetchJson('/api/super-admin/pricing', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      if (res.ok && res.data?.success) {
        setIsEditingGlobal(false);
        notify(
          res.data.changesCount > 0
            ? `Saved ${res.data.changesCount} global PKR price update(s). Existing Marts remain unaffected unless custom-updated.`
            : 'No price changes detected.'
        );
        await onRefresh();
      }
    } catch (err: any) {
      notify(err?.message || 'Failed to update global subscription pricing.', 'error');
    } finally {
      setGlobalBusy(false);
    }
  };

  const handleSaveMartCustomPricing = async () => {
    if (!selectedShop || customBusy) return;
    const discNum = Number(discountValue);
    if (!Number.isFinite(discNum) || discNum < 0) {
      notify('Discount value cannot be negative.', 'error');
      return;
    }
    if (discountType === 'percent' && discNum > 100) {
      notify('Percentage discount cannot exceed 100%.', 'error');
      return;
    }

    const customPackagePrices: Partial<Record<SubscriptionPlanType, number | null>> = {};
    for (const item of PLAN_PRICING_FIELDS) {
      const raw = (customRatesDraft[item.planKey] ?? '').trim();
      if (raw === '') {
        customPackagePrices[item.planKey] = null;
      } else {
        const val = Number(raw);
        if (!Number.isFinite(val) || val < 0) {
          notify(`Custom PKR rate for "${item.label}" must be a non-negative number.`, 'error');
          return;
        }
        customPackagePrices[item.planKey] = Math.round(val);
      }
    }

    setCustomBusy(true);
    try {
      await updateShopCustomPricing(selectedShop.id, {
        customPackagePrices,
        discountType,
        discountValue: Math.round(discNum * 100) / 100,
        notes: customNotes.trim() || undefined,
      });
      notify(`Saved custom package pricing & discount rules for "${selectedShop.shopName}".`);
      await onRefresh();
    } catch (err: any) {
      notify(err?.message || 'Failed to update Mart custom pricing.', 'error');
    } finally {
      setCustomBusy(false);
    }
  };

  const handleClearMartOverrides = async () => {
    if (!selectedShop || customBusy) return;
    const cleared: Partial<Record<SubscriptionPlanType, null>> = {};
    for (const item of PLAN_PRICING_FIELDS) {
      cleared[item.planKey] = null;
    }
    setCustomBusy(true);
    try {
      await updateShopCustomPricing(selectedShop.id, {
        customPackagePrices: cleared,
        discountType: 'fixed',
        discountValue: 0,
        notes: 'Cleared custom Mart price overrides back to global defaults',
      });
      notify(`Reset "${selectedShop.shopName}" back to global default pricing.`);
      await onRefresh();
    } catch (err: any) {
      notify(err?.message || 'Failed to clear custom pricing.', 'error');
    } finally {
      setCustomBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Subscription Price Settings (PKR)</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Set global PKR package tariffs, configure per-Mart custom prices &amp; fixed/percentage discounts, and audit price history.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowHistory((v) => !v)}
          className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
        >
          <History className="w-3.5 h-3.5" />
          <span>{showHistory ? 'Hide Price History' : `Price History (${pricingHistory.length})`}</span>
        </button>
      </div>

      {/* SECTION A: GLOBAL PACKAGE PRICING */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Tag className="w-4 h-4 text-emerald-700" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">Global Default Subscription Rates (All 9 Plans)</h2>
              <p className="text-[11px] text-slate-500">
                Applies automatically to new Marts and standard renewals unless a Mart has custom rates below.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {!isEditingGlobal ? (
              <button
                type="button"
                onClick={() => {
                  syncGlobalDraft(defaultPricing);
                  setIsEditingGlobal(true);
                }}
                className="px-3.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span>Edit Global Prices</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    syncGlobalDraft(defaultPricing);
                    setIsEditingGlobal(false);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={globalBusy}
                  onClick={handleSaveGlobalPrices}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{globalBusy ? 'Saving...' : 'Save Global Prices'}</span>
                </button>
              </>
            )}
          </div>
        </div>

        <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
          {PLAN_PRICING_FIELDS.map((item) => {
            const pkg = packages.find((p) => p.planKey === item.planKey);
            const currentVal = Number((defaultPricing as any)[item.pricingField] ?? pkg?.defaultPrice ?? 0);
            const prevVal = (defaultPricing.previousPrices as any)?.[item.pricingField];
            return (
              <div key={item.planKey} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900">{pkg?.name || item.label}</span>
                  <span className="font-mono text-[10px] text-slate-500">{item.planKey}</span>
                </div>
                {isEditingGlobal ? (
                  <div>
                    <input
                      type="number"
                      min={0}
                      step="1"
                      value={globalDraft[item.pricingField] ?? '0'}
                      onChange={(e) =>
                        setGlobalDraft((prev) => ({ ...prev, [item.pricingField]: e.target.value }))
                      }
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-mono font-bold tabular-nums text-sm text-slate-900"
                    />
                    <div className="text-[11px] text-slate-500 mt-1">
                      Current: {formatPKR(currentVal)} / {item.unit}
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="text-base font-extrabold font-mono tabular-nums text-slate-900">
                      {formatPKR(currentVal)}{' '}
                      <span className="text-[11px] font-normal text-slate-500">/ {item.unit}</span>
                    </div>
                    {prevVal !== undefined && (
                      <div className="text-[11px] text-slate-500">
                        Previous: <span className="line-through font-mono">{formatPKR(prevVal)}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* PRICE CHANGE HISTORY */}
      {showHistory && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-5 py-3 border-b border-slate-200 text-xs font-bold text-slate-900">
            Global &amp; Custom Price Change History ({pricingHistory.length})
          </div>
          {pricingHistory.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">No pricing changes recorded yet.</div>
          ) : (
            <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 text-xs">
              {pricingHistory.map((h) => (
                <div key={h.id} className="px-5 py-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-bold text-slate-900">{h.planLabel}</span>
                    {h.shopId && (
                      <span className="ml-2 font-mono text-[11px] text-blue-700 font-semibold">
                        [{h.shopId}]
                      </span>
                    )}
                    {': '}
                    <span className="line-through text-slate-500 font-mono tabular-nums">
                      {formatPKR(h.previousPrice)}
                    </span>{' '}
                    <ChevronRight className="w-3 h-3 inline text-slate-400" />{' '}
                    <span className="font-bold text-emerald-700 font-mono tabular-nums">
                      {formatPKR(h.newPrice)}
                    </span>
                    {h.notes && <div className="text-[11px] text-slate-500">{h.notes}</div>}
                  </div>
                  <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                    {h.changedBy} · {new Date(h.changedAt).toLocaleString('en-PK')}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SECTION B: PER-MART CUSTOM PRICING & DISCOUNT OVERRIDES */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Percent className="w-4 h-4 text-blue-700" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">Per-Mart Custom Package Prices &amp; Discount Rules</h2>
              <p className="text-[11px] text-slate-500">
                Override rates for a specific Mart (leave blank to inherit Global rate) and assign default Fixed PKR or % discount.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={selectedShopId}
              onChange={(e) => setSelectedShopId(e.target.value)}
              className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold text-slate-900"
            >
              {shops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.shopName} ({s.id})
                </option>
              ))}
            </select>
          </div>
        </div>

        {selectedShop ? (
          <div className="p-5 space-y-5 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {PLAN_PRICING_FIELDS.map((item) => {
                const fieldKey = planKeyToPricingField(item.planKey);
                const globalVal = fieldKey
                  ? Number((defaultPricing as any)[fieldKey] ?? 0)
                  : 0;
                const val = customRatesDraft[item.planKey] ?? '';
                const isOverridden = val.trim() !== '';
                return (
                  <div
                    key={item.planKey}
                    className={`p-3 rounded-xl border ${
                      isOverridden ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-bold text-slate-900">{item.label}</span>
                      <span className="text-[10px] font-mono text-slate-500">
                        Global: {formatPKR(globalVal)}
                      </span>
                    </div>
                    <input
                      type="number"
                      min={0}
                      step="1"
                      placeholder={`Global (${globalVal})`}
                      value={val}
                      onChange={(e) =>
                        setCustomRatesDraft((prev) => ({ ...prev, [item.planKey]: e.target.value }))
                      }
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-mono font-bold tabular-nums text-slate-900"
                    />
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 rounded-xl bg-slate-50 border border-slate-200">
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Default Mart Discount Type</label>
                <select
                  value={discountType}
                  onChange={(e) => setDiscountType(e.target.value as SubscriptionDiscountType)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold"
                >
                  <option value="fixed">Fixed PKR Discount</option>
                  <option value="percent">Percentage (%) Discount</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">
                  Discount Value ({discountType === 'percent' ? '%' : 'PKR'})
                </label>
                <input
                  type="number"
                  min={0}
                  max={discountType === 'percent' ? 100 : undefined}
                  step="1"
                  value={discountValue}
                  onChange={(e) => setDiscountValue(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-mono font-bold tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-700 mb-1">Reason / Notes (Optional)</label>
                <input
                  type="text"
                  value={customNotes}
                  onChange={(e) => setCustomNotes(e.target.value)}
                  placeholder="e.g. Loyalty wholesale Mart rate"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                disabled={customBusy}
                onClick={handleClearMartOverrides}
                className="px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset Mart to Global Defaults</span>
              </button>
              <button
                type="button"
                disabled={customBusy}
                onClick={handleSaveMartCustomPricing}
                className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{customBusy ? 'Saving...' : `Save Pricing for ${selectedShop.shopName}`}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="p-8 text-center text-xs text-slate-500">Create a Mart account first to assign custom prices.</div>
        )}
      </div>
    </div>
  );
};
