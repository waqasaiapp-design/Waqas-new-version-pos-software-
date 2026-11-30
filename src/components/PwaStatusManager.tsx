import React, { useState } from 'react';
import {
  RefreshCw,
  ShieldCheck,
  WifiOff,
  X,
  Database,
  CheckCircle2,
  DownloadCloud,
} from 'lucide-react';
import type { OfflinePwaStatus } from '../hooks/useOfflinePwaStatus';
import type { SyncStatusSnapshot } from '../types/pos';

interface PwaStatusManagerProps {
  pwaStatus: OfflinePwaStatus;
  syncStatus: SyncStatusSnapshot;
  onSyncNow?: () => void;
}

export const PwaStatusManager: React.FC<PwaStatusManagerProps> = ({
  pwaStatus,
  syncStatus,
  onSyncNow,
}) => {
  const [offlineBannerDismissed, setOfflineBannerDismissed] = useState(false);

  const showOfflineBanner = !pwaStatus.isOnline && !offlineBannerDismissed;
  const showPendingOnlineBanner =
    pwaStatus.isOnline && syncStatus.pendingCount > 0;

  if (!pwaStatus.needRefresh && !showOfflineBanner && !showPendingOnlineBanner) {
    return null;
  }

  return (
    <div className="fixed bottom-20 lg:bottom-4 right-4 z-[95] flex flex-col gap-2.5 max-w-sm w-[calc(100vw-2rem)] pointer-events-none">
      {/* Safe App Update Banner — NEVER interrupts or wipes IndexedDB data */}
      {pwaStatus.needRefresh && (
        <div
          role="status"
          className="pointer-events-auto rounded-2xl bg-[#032a15] text-white border border-amber-400/60 shadow-2xl p-4 space-y-2.5"
        >
          <div className="flex items-start gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-amber-400 text-slate-950 flex items-center justify-center shrink-0">
              <DownloadCloud className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-black text-amber-300 uppercase tracking-wide">
                New POS Update Ready
              </p>
              <p className="text-[11px] text-emerald-100 leading-relaxed mt-0.5">
                All products, sales, ledgers & offline bills remain 100% preserved. Update when ready.
              </p>
            </div>
            <button
              type="button"
              onClick={pwaStatus.dismissUpdatePrompt}
              className="p-1 text-emerald-300/70 hover:text-white rounded-lg cursor-pointer"
              aria-label="Dismiss update notification"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={pwaStatus.updating}
              onClick={pwaStatus.applySafeUpdate}
              className="flex-1 min-h-[38px] px-3 py-2 rounded-xl bg-gradient-to-r from-amber-400 to-yellow-500 text-slate-950 font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${pwaStatus.updating ? 'animate-spin' : ''}`} />
              <span>{pwaStatus.updating ? 'Updating Safely...' : 'Update Safely Now'}</span>
            </button>
            <button
              type="button"
              onClick={pwaStatus.dismissUpdatePrompt}
              className="px-3 min-h-[38px] py-2 rounded-xl bg-emerald-900/70 hover:bg-emerald-900 text-emerald-100 font-bold text-xs cursor-pointer"
            >
              Later
            </button>
          </div>
        </div>
      )}

      {/* Offline POS Reassurance Card */}
      {showOfflineBanner && (
        <div
          role="status"
          className="pointer-events-auto rounded-2xl bg-slate-900/95 text-white border border-amber-500/50 shadow-xl p-3.5 flex items-start gap-2.5"
        >
          <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-amber-300 flex items-center justify-center shrink-0">
            <WifiOff className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1 text-[11px]">
            <div className="font-black text-amber-300 flex items-center gap-1.5">
              <span>Offline POS Mode Active</span>
              {pwaStatus.offlineReadiness === 'ready' && (
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              )}
            </div>
            <p className="text-slate-200 leading-relaxed mt-0.5">
              Billing, barcode lookup, stock, Udhaar & receipts continue running locally in permanent IndexedDB.
            </p>
            <div className="mt-1.5 flex items-center gap-3 text-[10px] text-emerald-300 font-semibold">
              <span className="inline-flex items-center gap-1">
                <Database className="w-3 h-3" />
                {syncStatus.pendingCount} pending sync
              </span>
              {pwaStatus.offlineReadiness === 'ready' && (
                <span className="inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  Offline Shell Cached
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setOfflineBannerDismissed(true)}
            className="p-1 text-slate-400 hover:text-white rounded-lg cursor-pointer"
            aria-label="Hide offline notice"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Pending Offline Sync Auto-Flush Card when back online */}
      {showPendingOnlineBanner && (
        <div
          role="status"
          className="pointer-events-auto rounded-2xl bg-[#057a44] text-white border border-emerald-300/60 shadow-xl p-3 flex items-center justify-between gap-3"
        >
          <div className="min-w-0 text-[11px]">
            <div className="font-black flex items-center gap-1.5">
              <RefreshCw
                className={`w-3.5 h-3.5 ${syncStatus.networkStatus === 'syncing' ? 'animate-spin' : ''}`}
              />
              <span>
                {syncStatus.pendingCount} Offline {syncStatus.pendingCount === 1 ? 'Change' : 'Changes'} Queued
              </span>
            </div>
            <p className="text-emerald-100 text-[10px] mt-0.5">
              Syncing automatically with deduplicated IDs.
            </p>
          </div>
          {onSyncNow && (
            <button
              type="button"
              onClick={onSyncNow}
              className="px-2.5 py-1.5 rounded-xl bg-white text-emerald-900 font-black text-[11px] shrink-0 cursor-pointer hover:bg-emerald-50"
            >
              Sync Now
            </button>
          )}
        </div>
      )}
    </div>
  );
};
