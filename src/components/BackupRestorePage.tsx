import React, { useState, useRef, useEffect } from 'react';
import {
  Database,
  Download,
  Upload,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  FileJson,
  ShieldCheck,
  FileSpreadsheet,
  HardDrive,
  WifiOff,
  History,
  Save,
} from 'lucide-react';
import { StoreFullState } from '../types/pos';
import { FullScreenPageHeader } from './FullScreenPageHeader';
import { syncService, safeFetchJson } from '../utils/syncService';
import { APP_VERSION } from '../version';
import {
  LocalBackupSnapshotRecord,
  StoragePersistenceInfo,
  computeSha256Hex,
  ensurePersistentOfflineStorage,
  listLocalBackupSnapshots,
  saveLocalBackupSnapshot,
} from '../utils/offlineDb';
import {
  StoreScaleMeta,
  ScaleMetricsResponse,
  BackgroundJobRecord,
  fetchScaleMetrics,
  fetchBackgroundJobs,
  fetchBackgroundJobStatus,
  startBulkProductImportJob,
  startChunkedExportJob,
  downloadExportJobFile,
} from '../utils/scaleClient';

interface BackupRestorePageProps {
  currentStore: StoreFullState;
  activeShopId?: string;
  scaleMeta?: StoreScaleMeta | null;
  onRestoreApplied: (restored: StoreFullState, options?: { appliedOffline?: boolean }) => void;
  onBackToHome: () => void;
}

export const BackupRestorePage: React.FC<BackupRestorePageProps> = ({
  currentStore,
  activeShopId = 'default',
  scaleMeta = null,
  onRestoreApplied,
  onBackToHome,
}) => {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const csvInputRef = useRef<HTMLInputElement | null>(null);
  const [isDownloading, setIsDownloading] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [pendingRestoreData, setPendingRestoreData] = useState<Partial<StoreFullState> | null>(null);
  const [pendingFileName, setPendingFileName] = useState<string>('');
  const [pendingChecksumStatus, setPendingChecksumStatus] = useState<'verified' | 'unverified' | 'mismatch'>('unverified');
  const [statusMessage, setStatusMessage] = useState<{ text: string; type: 'success' | 'error' | 'info' } | null>(null);
  const [scaleMetrics, setScaleMetrics] = useState<ScaleMetricsResponse | null>(null);
  const [activeJobs, setActiveJobs] = useState<BackgroundJobRecord[]>([]);
  const [isStartingJob, setIsStartingJob] = useState(false);
  const [isOnline, setIsOnline] = useState<boolean>(() => syncService.getOnlineStatus());
  const [storageInfo, setStorageInfo] = useState<StoragePersistenceInfo | null>(null);
  const [localSnapshots, setLocalSnapshots] = useState<LocalBackupSnapshotRecord[]>([]);
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [pendingOutboxCount, setPendingOutboxCount] = useState<number>(() => syncService.getOfflineQueue().length);

  const loadLocalDiagnostics = async () => {
    const [persistInfo, snaps] = await Promise.all([
      ensurePersistentOfflineStorage(),
      listLocalBackupSnapshots(activeShopId),
    ]);
    setStorageInfo(persistInfo);
    setLocalSnapshots(snaps);
  };

  const loadScaleDashboard = async () => {
    if (!syncService.getOnlineStatus()) return;
    try {
      const [m, jobs] = await Promise.all([fetchScaleMetrics(), fetchBackgroundJobs()]);
      if (m) setScaleMetrics(m);
      if (Array.isArray(jobs)) setActiveJobs(jobs);
    } catch {}
  };

  useEffect(() => {
    loadLocalDiagnostics().catch(() => {});
    loadScaleDashboard().catch(() => {});
    const unsub = syncService.subscribeStatus((snap) => {
      setIsOnline(snap.isOnline);
      setPendingOutboxCount(snap.pendingCount);
    });
    return () => {
      unsub();
    };
  }, [activeShopId]);

  // Poll any queued/running background jobs
  useEffect(() => {
    const running = activeJobs.filter((j) => j.status === 'queued' || j.status === 'running');
    if (running.length === 0) return;
    const timer = setInterval(async () => {
      const updated = await Promise.all(running.map((j) => fetchBackgroundJobStatus(j.id)));
      setActiveJobs((prev) =>
        prev.map((j) => updated.find((u) => u && u.id === j.id) || j)
      );
      if (updated.some((u) => u && (u.status === 'completed' || u.status === 'failed'))) {
        loadScaleDashboard().catch(() => {});
      }
    }, 650);
    return () => clearInterval(timer);
  }, [activeJobs]);

  const handleBulkCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        setIsStartingJob(true);
        const csvText = String(reader.result || '');
        const result = await startBulkProductImportJob({ csvText });
        if (result.ok && result.job) {
          const startedJob = result.job;
          setActiveJobs((prev) => [startedJob, ...prev.filter((j) => j.id !== startedJob.id)]);
          setStatusMessage({
            text: `Background CSV import started for "${file.name}" (${startedJob.totalRows.toLocaleString('en-PK')} rows).`,
            type: 'info',
          });
        } else {
          setStatusMessage({ text: result.message || 'Failed to start background CSV import.', type: 'error' });
        }
      } finally {
        setIsStartingJob(false);
        if (csvInputRef.current) csvInputRef.current.value = '';
      }
    };
    reader.readAsText(file);
  };

  const handleDownloadSampleCsv = () => {
    const sample = [
      'name,barcode,category,costPrice,price,stock,unit,lowStockAlert',
      'Tapal Danedar 900g,896100100101,Tea & Beverages,1420,1550,24,Pack,5',
      'Dalda Cooking Oil 5L,896100100102,Cooking Oil & Ghee,2450,2620,18,Bottle,4',
    ].join('\n');
    const blob = new Blob([sample], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'WAQAS_POS_PRODUCT_IMPORT_TEMPLATE.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleStartChunkedExport = async (
    entity: 'products' | 'sales' | 'purchases' | 'customers' | 'expenses'
  ) => {
    setIsStartingJob(true);
    try {
      const result = await startChunkedExportJob(entity);
      if (result.ok && result.job) {
        const startedJob = result.job;
        setActiveJobs((prev) => [startedJob, ...prev.filter((j) => j.id !== startedJob.id)]);
        setStatusMessage({
          text: `Background chunked CSV export queued for ${entity}.`,
          type: 'info',
        });
      } else {
        setStatusMessage({
          text: result.message || `Failed to start export for ${entity}.`,
          type: 'error',
        });
      }
    } finally {
      setIsStartingJob(false);
    }
  };

  const handleSaveSafetySnapshotNow = async () => {
    setSavingSnapshot(true);
    try {
      const snap = await saveLocalBackupSnapshot(activeShopId, 'Manual Safety Snapshot', currentStore);
      await loadLocalDiagnostics();
      setStatusMessage({
        text: `Local IndexedDB safety snapshot saved (${snap.counts.products} products, ${snap.counts.transactions} sales · SHA-256 verified).`,
        type: 'success',
      });
    } catch (e: any) {
      setStatusMessage({
        text: e?.message || 'Failed to save local safety snapshot.',
        type: 'error',
      });
    } finally {
      setSavingSnapshot(false);
    }
  };

  const handleDownloadFullBackup = async () => {
    setIsDownloading(true);
    setStatusMessage(null);
    try {
      let exportPayload: any = null;
      if (syncService.getOnlineStatus()) {
        try {
          const res = await safeFetchJson('/api/shop/backup/export');
          if (res.ok && res.data?.backup) {
            exportPayload = res.data.backup;
          }
        } catch {
          // Fallback cleanly to current live client store snapshot when offline
        }
      }

      if (!exportPayload) {
        exportPayload = {
          softwareName: 'WAQAS POS SOFTWARE',
          appVersion: APP_VERSION,
          exportedAt: new Date().toISOString(),
          martName: currentStore.branding?.storeName || 'WAQAS MART',
          storeDb: currentStore,
        };
      }

      const storeCandidate = exportPayload.storeDb || exportPayload.data || currentStore;
      const checksum = await computeSha256Hex(JSON.stringify(storeCandidate));
      const signedExport = {
        ...exportPayload,
        appVersion: exportPayload.appVersion || APP_VERSION,
        integrityAlgorithm: 'SHA-256',
        integrityChecksum: checksum,
      };

      const blob = new Blob([JSON.stringify(signedExport, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `WAQAS_POS_FULL_BACKUP_${new Date().toISOString().split('T')[0]}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);

      setStatusMessage({
        text: `Full system JSON backup downloaded safely (SHA-256: ${checksum.slice(0, 12)}...).`,
        type: 'success',
      });
    } catch (e: any) {
      setStatusMessage({
        text: e?.message || 'Failed to generate backup file.',
        type: 'error',
      });
    } finally {
      setIsDownloading(false);
    }
  };

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        const candidate: Partial<StoreFullState> = parsed.storeDb || parsed.data || parsed;
        if (
          !candidate ||
          typeof candidate !== 'object' ||
          (!Array.isArray(candidate.products) &&
            !Array.isArray(candidate.transactions) &&
            !Array.isArray(candidate.purchases) &&
            !Array.isArray(candidate.customers) &&
            !Array.isArray(candidate.suppliers))
        ) {
          setStatusMessage({
            text: 'Invalid backup file format. Expected a WAQAS POS JSON backup.',
            type: 'error',
          });
          setPendingRestoreData(null);
          return;
        }

        let checksumStatus: 'verified' | 'unverified' | 'mismatch' = 'unverified';
        if (typeof parsed.integrityChecksum === 'string' && parsed.integrityChecksum.trim()) {
          const computed = await computeSha256Hex(JSON.stringify(candidate));
          checksumStatus =
            computed.toLowerCase() === parsed.integrityChecksum.trim().toLowerCase()
              ? 'verified'
              : 'mismatch';
        }

        if (checksumStatus === 'mismatch') {
          setStatusMessage({
            text: 'Warning: Backup file integrity checksum did NOT match (file may be modified or corrupted).',
            type: 'error',
          });
          setPendingRestoreData(null);
          return;
        }

        setPendingChecksumStatus(checksumStatus);
        setPendingRestoreData(candidate);
        setPendingFileName(file.name);
        setStatusMessage({
          text:
            checksumStatus === 'verified'
              ? `Backup "${file.name}" verified (SHA-256 checksum OK) and ready for review.`
              : `Backup "${file.name}" validated and ready for review.`,
          type: 'info',
        });
      } catch {
        setStatusMessage({
          text: 'Could not parse JSON file. Ensure the selected file is a valid backup.',
          type: 'error',
        });
      }
    };
    reader.readAsText(file);
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestoreData) return;
    setIsRestoring(true);
    try {
      // Automatic safety snapshot in IndexedDB BEFORE overwriting live store
      await saveLocalBackupSnapshot(activeShopId, 'Auto Safety Before Restore', currentStore);

      const result = await syncService.restoreBackup(pendingRestoreData);
      if (result.ok) {
        const appliedStore = (result.store || pendingRestoreData) as StoreFullState;
        onRestoreApplied(appliedStore, { appliedOffline: false });
        setPendingRestoreData(null);
        setPendingFileName('');
        if (fileInputRef.current) fileInputRef.current.value = '';
        await loadLocalDiagnostics();
        setStatusMessage({
          text: 'Safety snapshot created & backup restored across server + all connected devices!',
          type: 'success',
        });
        return;
      }

      if (result.offline || !syncService.getOnlineStatus()) {
        const appliedStore = pendingRestoreData as StoreFullState;
        onRestoreApplied(appliedStore, { appliedOffline: true });
        await syncService.postMutation('sync_full', appliedStore);
        setPendingRestoreData(null);
        setPendingFileName('');
        if (fileInputRef.current) fileInputRef.current.value = '';
        await loadLocalDiagnostics();
        setStatusMessage({
          text: 'Offline Restore applied safely to local IndexedDB! A pre-restore safety snapshot was saved and changes are queued to sync when online.',
          type: 'success',
        });
        return;
      }

      setStatusMessage({
        text: result.message || 'Server restore failed. Your existing data was NOT overwritten.',
        type: 'error',
      });
    } finally {
      setIsRestoring(false);
    }
  };

  return (
    <div className="h-full flex flex-col w-full bg-[#f8fafc] text-slate-900 font-sans overflow-hidden">
      <FullScreenPageHeader
        title="Backup & Restore"
        urduTitle="بیک اپ اور بحالی"
        subtitle="Download verified business snapshots or restore database across all connected terminals"
        icon={<Database className="w-5 h-5" />}
        storeName={currentStore.branding?.storeName || 'WAQAS MART'}
        onBackToHome={onBackToHome}
      />

      <div className="flex-1 overflow-y-auto p-4 sm:p-6 max-w-4xl mx-auto w-full space-y-5">
        {statusMessage && (
          <div
            className={`p-3.5 rounded-2xl border text-xs font-bold flex items-center gap-2 ${
              statusMessage.type === 'success'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                : statusMessage.type === 'error'
                ? 'bg-red-50 border-red-200 text-red-700'
                : 'bg-blue-50 border-blue-200 text-blue-800'
            }`}
          >
            {statusMessage.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 shrink-0" />
            )}
            <span>{statusMessage.text}</span>
          </div>
        )}

        {/* Current Database Summary */}
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-black text-slate-900 uppercase tracking-wide">
                Live Business Database Summary
              </h2>
              <p className="text-xs text-slate-500">Everything currently stored & synced in WAQAS MART</p>
            </div>
            <span className="px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[11px] font-bold border border-emerald-200">
              v{currentStore.syncVersion || 1} Live Sync
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
              <span className="text-slate-500 block">Products</span>
              <strong className="text-lg font-black text-slate-900">
                {(scaleMetrics?.meta.totalProducts ?? scaleMeta?.totalProducts ?? currentStore.products.length).toLocaleString('en-PK')}
              </strong>
            </div>
            <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
              <span className="text-slate-500 block">Sales Invoices</span>
              <strong className="text-lg font-black text-slate-900">
                {(scaleMetrics?.meta.totalSales ?? scaleMeta?.totalSales ?? currentStore.transactions.length).toLocaleString('en-PK')}
              </strong>
            </div>
            <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
              <span className="text-slate-500 block">Purchases</span>
              <strong className="text-lg font-black text-slate-900">
                {(scaleMetrics?.meta.totalPurchases ?? scaleMeta?.totalPurchases ?? currentStore.purchases.length).toLocaleString('en-PK')}
              </strong>
            </div>
            <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200">
              <span className="text-slate-500 block">Customers / Suppliers</span>
              <strong className="text-lg font-black text-slate-900">
                {(scaleMetrics?.meta.totalCustomers ?? scaleMeta?.totalCustomers ?? currentStore.customers.length).toLocaleString('en-PK')} /{' '}
                {currentStore.suppliers.length.toLocaleString('en-PK')}
              </strong>
            </div>
          </div>
          {scaleMetrics && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-[11px] text-slate-600">
              <span className="flex items-center gap-1.5 font-semibold">
                <HardDrive className="w-3.5 h-3.5 text-emerald-600" />
                Engine: <strong className="text-slate-800">{scaleMetrics.meta.engineName}</strong>
              </span>
              <span>
                Stock Movements: <strong>{scaleMetrics.meta.totalStockMovements.toLocaleString('en-PK')}</strong> • DB Size:{' '}
                <strong>{(scaleMetrics.meta.dbSizeBytes / (1024 * 1024)).toFixed(2)} MB</strong>
              </span>
            </div>
          )}
        </div>

        {/* Download & Restore Cards */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Export / Download Backup */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-xs flex flex-col justify-between space-y-4">
            <div className="space-y-2">
              <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
                <Download className="w-6 h-6" />
              </div>
              <h3 className="text-base font-black text-slate-900">Download Complete Backup</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Exports all products, stock ledger, sales, purchases, customer Udhaar, supplier ledgers, expenses, Daily Hisab, staff, and receipt settings into a safe JSON file.
              </p>
            </div>

            <button
              type="button"
              onClick={handleDownloadFullBackup}
              disabled={isDownloading}
              className="w-full py-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl text-xs font-black flex items-center justify-center gap-2 cursor-pointer shadow-md disabled:opacity-50"
            >
              {isDownloading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              <span>Download JSON Backup</span>
            </button>
          </div>

          {/* Upload & Restore Backup */}
          <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-xs flex flex-col justify-between space-y-4">
            <div className="space-y-2">
              <div className="w-11 h-11 rounded-2xl bg-amber-50 text-amber-700 flex items-center justify-center">
                <Upload className="w-6 h-6" />
              </div>
              <h3 className="text-base font-black text-slate-900">Restore From JSON Backup</h3>
              <p className="text-xs text-slate-600 leading-relaxed">
                Select a previously downloaded WAQAS POS backup file. All records will be previewed before applying and pushed to all connected devices.
              </p>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleFileSelect}
              className="hidden"
            />

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full py-3 bg-slate-900 hover:bg-slate-800 text-white rounded-2xl text-xs font-black flex items-center justify-center gap-2 cursor-pointer shadow-md"
            >
              <FileJson className="w-4 h-4 text-amber-400" />
              <span>Select Backup File (.json)</span>
            </button>
          </div>
        </div>

        {/* Offline IndexedDB Permanent Storage & Local Safety Snapshots */}
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
                <Database className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  Permanent Offline Storage (IndexedDB) & Safety Snapshots
                </h3>
                <p className="text-xs text-slate-500">
                  {isOnline
                    ? 'Online · Local IndexedDB keeps full un-truncated copies offline'
                    : 'Offline Mode · Backup export, restore & safety snapshots work 100% locally'}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {!isOnline && (
                <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-800 text-[11px] font-black inline-flex items-center gap-1">
                  <WifiOff className="w-3 h-3" /> Offline
                </span>
              )}
              <button
                type="button"
                disabled={savingSnapshot}
                onClick={handleSaveSafetySnapshotNow}
                className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{savingSnapshot ? 'Saving...' : 'Save Safety Snapshot'}</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
              <span className="text-slate-500 block">Storage Persistence</span>
              <strong className="font-black text-slate-900">
                {storageInfo?.persisted ? 'Guaranteed Persistent' : storageInfo?.supported ? 'Browser Standard' : 'Fallback'}
              </strong>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
              <span className="text-slate-500 block">Local Storage Usage</span>
              <strong className="font-black text-slate-900">
                {storageInfo?.usageBytes != null
                  ? `${(storageInfo.usageBytes / (1024 * 1024)).toFixed(2)} MB`
                  : 'Active'}
              </strong>
            </div>
            <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
              <span className="text-slate-500 block">Pending Offline Sync Queue</span>
              <strong className="font-black text-slate-900">
                {pendingOutboxCount} {pendingOutboxCount === 1 ? 'operation' : 'operations'}
              </strong>
            </div>
          </div>

          {localSnapshots.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-100">
              <div className="text-[11px] font-black text-slate-700 uppercase flex items-center gap-1.5">
                <History className="w-3.5 h-3.5 text-emerald-700" />
                <span>Recent IndexedDB Safety Snapshots ({localSnapshots.length})</span>
              </div>
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {localSnapshots.slice(0, 5).map((snap) => (
                  <div
                    key={snap.id}
                    className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div>
                      <p className="font-bold text-slate-900">
                        {snap.label} <span className="text-[10px] font-mono text-slate-500">· {snap.checksum.slice(0, 8)}</span>
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {new Date(snap.createdAt).toLocaleString()} · {snap.counts.products} products · {snap.counts.transactions} sales
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setPendingRestoreData(snap.store);
                        setPendingFileName(`${snap.label} (${new Date(snap.createdAt).toLocaleDateString()})`);
                        setPendingChecksumStatus('verified');
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold cursor-pointer"
                    >
                      Review & Restore
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Enterprise Background CSV Import & Chunked Export Engine */}
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center">
                <FileSpreadsheet className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  Bulk CSV Product Import & Chunked Dataset Export
                </h3>
                <p className="text-xs text-slate-500">
                  Background worker jobs for high-volume datasets without blocking POS billing
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={handleDownloadSampleCsv}
              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
            >
              Download Sample CSV
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <input
                ref={csvInputRef}
                type="file"
                accept=".csv,text/csv"
                onChange={handleBulkCsvUpload}
                className="hidden"
              />
              <button
                type="button"
                disabled={isStartingJob}
                onClick={() => csvInputRef.current?.click()}
                className="w-full py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-4 h-4" />
                <span>Import Products CSV (Background Job)</span>
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {(['products', 'sales', 'purchases', 'customers', 'expenses'] as const).map((entity) => (
                <button
                  key={entity}
                  type="button"
                  disabled={isStartingJob}
                  onClick={() => handleStartChunkedExport(entity)}
                  className="px-2.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-[11px] font-bold capitalize cursor-pointer disabled:opacity-50"
                >
                  Export {entity} CSV
                </button>
              ))}
            </div>
          </div>

          {activeJobs.length > 0 && (
            <div className="space-y-2 pt-2 border-t border-slate-100">
              {activeJobs.slice(0, 5).map((job) => {
                const progressPct =
                  job.totalRows > 0
                    ? Math.min(100, Math.round((job.processedRows / job.totalRows) * 100))
                    : job.status === 'completed'
                    ? 100
                    : 0;
                return (
                <div
                  key={job.id}
                  className="p-3 rounded-2xl bg-slate-50 border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                >
                  <div className="space-y-1 flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="font-black text-slate-900 uppercase text-[11px]">
                        {job.jobType === 'import_products'
                          ? 'Bulk Product Import'
                          : `Export ${job.jobType.replace('export_', '')}`}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold uppercase ${
                          job.status === 'completed'
                            ? 'bg-emerald-100 text-emerald-800'
                            : job.status === 'failed'
                            ? 'bg-red-100 text-red-700'
                            : 'bg-blue-100 text-blue-800'
                        }`}
                      >
                        {job.status} ({progressPct}%)
                      </span>
                    </div>
                    <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-600 transition-all"
                        style={{ width: `${Math.min(100, progressPct)}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-slate-600">
                      Processed {job.processedRows.toLocaleString('en-PK')} /{' '}
                      {job.totalRows.toLocaleString('en-PK')} rows
                      {job.jobType === 'import_products' &&
                        ` • Inserted: ${job.insertedRows.toLocaleString('en-PK')} • Skipped: ${job.skippedDuplicates} • Errors: ${job.errorCount}`}
                    </p>
                  </div>
                  {job.downloadReady && job.fileName && (
                    <button
                      type="button"
                      onClick={() => downloadExportJobFile(job.id, job.fileName!)}
                      className="px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Download CSV</span>
                    </button>
                  )}
                </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Pending Restore Confirmation Box */}
        {pendingRestoreData && (
          <div className="bg-amber-50 rounded-3xl border-2 border-amber-300 p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h4 className="text-sm font-black text-amber-950 flex items-center gap-2">
                  <ShieldCheck className="w-5 h-5 text-amber-700" />
                  <span>Confirm Restore from &quot;{pendingFileName}&quot;</span>
                  {pendingChecksumStatus === 'verified' && (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 text-[10px] font-black">
                      SHA-256 Verified
                    </span>
                  )}
                </h4>
                <p className="text-xs text-amber-900 mt-1">
                  Warning: Applying this restore replaces the current shop records. An automatic IndexedDB safety snapshot will be saved right before replacing data.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-xs">
              <div className="bg-white p-2.5 rounded-xl border border-amber-200">
                <span className="text-slate-500 block">Products</span>
                <strong className="font-black">{pendingRestoreData.products?.length ?? 0}</strong>
              </div>
              <div className="bg-white p-2.5 rounded-xl border border-amber-200">
                <span className="text-slate-500 block">Sales</span>
                <strong className="font-black">{pendingRestoreData.transactions?.length ?? 0}</strong>
              </div>
              <div className="bg-white p-2.5 rounded-xl border border-amber-200">
                <span className="text-slate-500 block">Purchases</span>
                <strong className="font-black">{pendingRestoreData.purchases?.length ?? 0}</strong>
              </div>
              <div className="bg-white p-2.5 rounded-xl border border-amber-200">
                <span className="text-slate-500 block">Customers</span>
                <strong className="font-black">{pendingRestoreData.customers?.length ?? 0}</strong>
              </div>
              <div className="bg-white p-2.5 rounded-xl border border-amber-200">
                <span className="text-slate-500 block">Suppliers</span>
                <strong className="font-black">{pendingRestoreData.suppliers?.length ?? 0}</strong>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPendingRestoreData(null);
                  setPendingFileName('');
                }}
                className="px-4 py-2 bg-white border border-slate-300 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRestore}
                disabled={isRestoring}
                className="px-5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer shadow-sm disabled:opacity-50"
              >
                {isRestoring ? <RefreshCw className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
                <span>
                  {isOnline ? 'Apply Restore & Sync All Devices' : 'Apply Restore Locally (Offline)'}
                </span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
