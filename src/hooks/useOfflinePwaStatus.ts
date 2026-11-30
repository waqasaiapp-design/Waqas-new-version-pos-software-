import { useCallback, useEffect, useRef, useState } from 'react';
import { registerSW } from 'virtual:pwa-register';
import {
  ensurePersistentOfflineStorage,
  type StoragePersistenceInfo,
} from '../utils/offlineDb';

export type OfflineReadinessState = 'checking' | 'caching' | 'ready' | 'unsupported';

export interface OfflinePwaStatus {
  offlineReadiness: OfflineReadinessState;
  needRefresh: boolean;
  updating: boolean;
  isOnline: boolean;
  isStandalone: boolean;
  storageInfo: StoragePersistenceInfo;
  swError: string | null;
  applySafeUpdate: () => Promise<void>;
  dismissUpdatePrompt: () => void;
  recheckStoragePersistence: () => Promise<void>;
}

const DEFAULT_STORAGE_INFO: StoragePersistenceInfo = {
  supported: false,
  persisted: false,
  usageBytes: null,
  quotaBytes: null,
};

export function useOfflinePwaStatus(): OfflinePwaStatus {
  const [offlineReadiness, setOfflineReadiness] = useState<OfflineReadinessState>(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
      return 'unsupported';
    }
    return navigator.serviceWorker.controller ? 'ready' : 'checking';
  });
  const [needRefresh, setNeedRefresh] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [swError, setSwError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isStandalone, setIsStandalone] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return (
        window.matchMedia('(display-mode: standalone)').matches ||
        (window.navigator as unknown as { standalone?: boolean }).standalone === true
      );
    } catch {
      return false;
    }
  });
  const [storageInfo, setStorageInfo] = useState<StoragePersistenceInfo>(DEFAULT_STORAGE_INFO);

  const updateSwFnRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null);
  const updatingRef = useRef(false);
  const reloadedOnChangeRef = useRef(false);

  const recheckStoragePersistence = useCallback(async () => {
    const info = await ensurePersistentOfflineStorage();
    setStorageInfo(info);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    void recheckStoragePersistence();

    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const handleAppInstalled = () => {
      setIsStandalone(true);
      void recheckStoragePersistence();
    };
    window.addEventListener('appinstalled', handleAppInstalled);

    let updateInterval: ReturnType<typeof setInterval> | null = null;
    const handleControllerChange = () => {
      if (updatingRef.current && !reloadedOnChangeRef.current) {
        reloadedOnChangeRef.current = true;
        window.location.reload();
      }
    };

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('controllerchange', handleControllerChange);
      setOfflineReadiness((prev) => (prev === 'ready' ? 'ready' : 'caching'));
      try {
        const updateSW = registerSW({
          immediate: true,
          onNeedRefresh() {
            setNeedRefresh(true);
          },
          onOfflineReady() {
            setOfflineReadiness('ready');
            setSwError(null);
            void recheckStoragePersistence();
          },
          onRegisteredSW(_swUrl, registration) {
            if (registration?.active) {
              setOfflineReadiness('ready');
            }
            if (registration?.waiting) {
              setNeedRefresh(true);
            }
            if (registration) {
              if (navigator.onLine) {
                registration.update().catch(() => {});
              }
              updateInterval = setInterval(() => {
                if (navigator.onLine) {
                  registration.update().catch(() => {});
                }
              }, 60 * 60 * 1000);
            }
          },
          onRegisterError(err) {
            setSwError(err ? String(err) : 'Service Worker registration error');
            if (!navigator.serviceWorker.controller) {
              setOfflineReadiness('unsupported');
            }
          },
        });
        updateSwFnRef.current = updateSW;

        navigator.serviceWorker.ready
          .then((reg) => {
            if (reg?.active) {
              setOfflineReadiness('ready');
            }
            if (reg?.waiting) {
              setNeedRefresh(true);
            }
          })
          .catch(() => {});
      } catch (err) {
        setSwError(err instanceof Error ? err.message : 'Service Worker unavailable');
      }
    } else {
      setOfflineReadiness('unsupported');
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('appinstalled', handleAppInstalled);
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('controllerchange', handleControllerChange);
      }
      if (updateInterval) clearInterval(updateInterval);
    };
  }, [recheckStoragePersistence]);

  const applySafeUpdate = useCallback(async () => {
    updatingRef.current = true;
    setUpdating(true);
    try {
      if (updateSwFnRef.current) {
        await updateSwFnRef.current(true);
      } else {
        window.location.reload();
      }
    } catch {
      updatingRef.current = false;
      setUpdating(false);
    }
  }, []);

  const dismissUpdatePrompt = useCallback(() => {
    setNeedRefresh(false);
  }, []);

  return {
    offlineReadiness,
    needRefresh,
    updating,
    isOnline,
    isStandalone,
    storageInfo,
    swError,
    applySafeUpdate,
    dismissUpdatePrompt,
    recheckStoragePersistence,
  };
}
