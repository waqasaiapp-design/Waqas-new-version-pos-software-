import React, { useEffect, useState } from 'react';
import {
  Check,
  Clock,
  Layers,
  PackageCheck,
  RefreshCw,
  Save,
  ToggleLeft,
  ToggleRight,
} from 'lucide-react';
import { SubscriptionPackageConfig } from '../../types/pos';
import { saveSuperAdminPackages } from '../../utils/subscriptionClient';
import { formatPKR } from '../../utils/subscriptionHelpers';

interface PackageSettingsTabProps {
  packages: SubscriptionPackageConfig[];
  onRefresh: () => Promise<void>;
  notify: (text: string, type?: 'success' | 'error') => void;
}

export const PackageSettingsTab: React.FC<PackageSettingsTabProps> = ({
  packages,
  onRefresh,
  notify,
}) => {
  const [drafts, setDrafts] = useState<SubscriptionPackageConfig[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setDrafts(
      [...packages].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)).map((p) => ({ ...p }))
    );
  }, [packages]);

  const hasChanges = JSON.stringify(drafts) !== JSON.stringify([...packages].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)));

  const updateDraftField = <K extends keyof SubscriptionPackageConfig>(
    planKey: SubscriptionPackageConfig['planKey'],
    field: K,
    value: SubscriptionPackageConfig[K]
  ) => {
    setDrafts((prev) =>
      prev.map((pkg) => (pkg.planKey === planKey ? { ...pkg, [field]: value } : pkg))
    );
  };

  const handleSave = async () => {
    if (busy) return;
    for (const pkg of drafts) {
      if (!pkg.name.trim()) {
        notify(`Package name for "${pkg.planKey}" cannot be empty.`, 'error');
        return;
      }
      if (!Number.isFinite(Number(pkg.defaultPrice)) || Number(pkg.defaultPrice) < 0) {
        notify(`Default price for "${pkg.name}" must be a non-negative PKR amount.`, 'error');
        return;
      }
      if (pkg.durationType !== 'lifetime' && (!Number.isFinite(Number(pkg.durationValue)) || Number(pkg.durationValue) <= 0)) {
        notify(`Duration value for "${pkg.name}" must be greater than zero.`, 'error');
        return;
      }
    }

    setBusy(true);
    try {
      await saveSuperAdminPackages(drafts);
      notify('All 9 subscription packages saved and synced.');
      await onRefresh();
    } catch (err: any) {
      notify(err?.message || 'Failed to save package settings.', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Subscription Package Settings</h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Configure all 9 Mart subscription tiers (Hourly through Lifetime including 8 Months), durations, visibility, and base PKR prices.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() =>
              setDrafts(
                [...packages].sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)).map((p) => ({ ...p }))
              )
            }
            disabled={!hasChanges || busy}
            className="min-h-[40px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-40"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Reset Changes</span>
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={busy || !hasChanges}
            className="min-h-[40px] px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Save className="w-3.5 h-3.5" />
            <span>{busy ? 'Saving Packages...' : 'Save Package Settings'}</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {drafts.map((pkg) => {
          const isLifetime = pkg.durationType === 'lifetime' || pkg.planKey === 'lifetime';
          const isEightMonths = pkg.planKey === '8_months';
          return (
            <div
              key={pkg.planKey}
              className={`bg-white border rounded-xl p-4 space-y-3 transition-colors ${
                pkg.enabled ? 'border-slate-200' : 'border-slate-200 bg-slate-50/70 opacity-85'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">
                      {pkg.planKey}
                    </span>
                    {isEightMonths && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                        SEASONAL TIER
                      </span>
                    )}
                    {isLifetime && (
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                        NO EXPIRY
                      </span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => updateDraftField(pkg.planKey, 'enabled', !pkg.enabled)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer border ${
                    pkg.enabled
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-slate-100 text-slate-600 border-slate-300'
                  }`}
                >
                  {pkg.enabled ? (
                    <>
                      <ToggleRight className="w-4 h-4 text-emerald-600" />
                      <span>Enabled</span>
                    </>
                  ) : (
                    <>
                      <ToggleLeft className="w-4 h-4 text-slate-500" />
                      <span>Disabled</span>
                    </>
                  )}
                </button>
              </div>

              <div className="space-y-2.5 text-xs">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Display Package Name</label>
                  <input
                    type="text"
                    value={pkg.name}
                    onChange={(e) => updateDraftField(pkg.planKey, 'name', e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 bg-white font-semibold text-slate-900 focus:outline-none focus:border-slate-900"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-600 mb-1">Description</label>
                  <textarea
                    rows={2}
                    value={pkg.description}
                    onChange={(e) => updateDraftField(pkg.planKey, 'description', e.target.value)}
                    className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-[11px] focus:outline-none focus:border-slate-900 resize-none"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">
                      Default Price (PKR){pkg.planKey === 'hourly' ? ' / hr' : ''}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="1"
                      value={pkg.defaultPrice}
                      onChange={(e) =>
                        updateDraftField(pkg.planKey, 'defaultPrice', Math.max(0, Number(e.target.value) || 0))
                      }
                      className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-mono font-bold tabular-nums text-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">
                      Duration ({pkg.durationType})
                    </label>
                    {isLifetime ? (
                      <div className="px-3 py-1.5 rounded-lg bg-indigo-50 border border-indigo-200 text-indigo-800 font-bold text-[11px] flex items-center gap-1 h-[34px]">
                        <PackageCheck className="w-3.5 h-3.5" />
                        <span>Unlimited</span>
                      </div>
                    ) : (
                      <input
                        type="number"
                        min={1}
                        step="1"
                        value={pkg.durationValue}
                        onChange={(e) =>
                          updateDraftField(
                            pkg.planKey,
                            'durationValue',
                            Math.max(1, Math.round(Number(e.target.value) || 1))
                          )
                        }
                        className="w-full px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-mono font-bold tabular-nums text-slate-900"
                      />
                    )}
                  </div>
                </div>
              </div>

              <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3" />
                  <span>
                    {isLifetime
                      ? 'Never expires'
                      : `${pkg.durationValue} ${pkg.durationType}`}
                  </span>
                </span>
                <span className="font-mono font-bold text-slate-900 tabular-nums">
                  {formatPKR(pkg.defaultPrice)}
                </span>
              </div>
            </div>
          );
        })}
      </div>

      {hasChanges && (
        <div className="bg-amber-50 border border-amber-300 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 font-semibold text-amber-950">
            <Layers className="w-4 h-4 text-amber-700" />
            <span>You have unsaved package edits. Save to publish across Mart renewal screens &amp; pricing rules.</span>
          </div>
          <button
            type="button"
            onClick={handleSave}
            disabled={busy}
            className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Check className="w-3.5 h-3.5" />
            <span>{busy ? 'Saving...' : 'Save Now'}</span>
          </button>
        </div>
      )}
    </div>
  );
};
