import type {
  AppLockPublicConfig,
  AuthSession,
  QueuedMutation,
  StoreFullState,
} from '../types/pos';
import { APP_VERSION } from '../version';

export const OFFLINE_DB_NAME = 'WAQAS_POS_OFFLINE_DB';
export const OFFLINE_DB_VERSION = 1;

export const STORE_NAMES = {
  SHOP_STORES: 'shop_stores',
  OFFLINE_QUEUE: 'offline_queue',
  AUTH_STATE: 'auth_state',
  BACKUP_SNAPSHOTS: 'backup_snapshots',
  KV_META: 'kv_meta',
} as const;

export interface OfflineLockVerifierRecord {
  shopId: string;
  method: 'pin' | 'password';
  salt: string;
  hash: string;
  pinLength?: number;
  updatedAt: string;
  failedAttempts?: number;
  lockedOutUntil?: string;
}

export interface LocalBackupSnapshotRecord {
  id: string;
  shopId: string;
  label: string;
  createdAt: string;
  appVersion: string;
  checksum: string;
  counts: {
    products: number;
    transactions: number;
    purchases: number;
    customers: number;
    suppliers: number;
  };
  store: Partial<StoreFullState>;
}

export interface StoragePersistenceInfo {
  supported: boolean;
  persisted: boolean;
  usageBytes: number | null;
  quotaBytes: number | null;
}

const memoryFallback = {
  shopStores: new Map<string, Partial<StoreFullState> & { shopId: string; updatedAt: string }>(),
  offlineQueue: new Map<string, QueuedMutation & { shopId: string }>(),
  authState: new Map<string, any>(),
  backups: new Map<string, LocalBackupSnapshotRecord>(),
  kvMeta: new Map<string, any>(),
};

let dbPromise: Promise<IDBDatabase | null> | null = null;

function hasIndexedDb(): boolean {
  try {
    return typeof indexedDB !== 'undefined' && indexedDB !== null;
  } catch {
    return false;
  }
}

export function openOfflineDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const request = indexedDB.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);

      // Additive-only schema upgrades: NEVER delete existing stores or wipe user records
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE_NAMES.SHOP_STORES)) {
          db.createObjectStore(STORE_NAMES.SHOP_STORES, { keyPath: 'shopId' });
        }
        if (!db.objectStoreNames.contains(STORE_NAMES.OFFLINE_QUEUE)) {
          const queueStore = db.createObjectStore(STORE_NAMES.OFFLINE_QUEUE, { keyPath: 'opId' });
          queueStore.createIndex('by_shopId', 'shopId', { unique: false });
          queueStore.createIndex('by_timestamp', 'timestamp', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_NAMES.AUTH_STATE)) {
          db.createObjectStore(STORE_NAMES.AUTH_STATE, { keyPath: 'key' });
        }
        if (!db.objectStoreNames.contains(STORE_NAMES.BACKUP_SNAPSHOTS)) {
          const bkpStore = db.createObjectStore(STORE_NAMES.BACKUP_SNAPSHOTS, { keyPath: 'id' });
          bkpStore.createIndex('by_shopId', 'shopId', { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_NAMES.KV_META)) {
          db.createObjectStore(STORE_NAMES.KV_META, { keyPath: 'key' });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => {
          try {
            db.close();
          } catch {}
          dbPromise = null;
        };
        resolve(db);
      };

      request.onerror = () => {
        dbPromise = null;
        resolve(null);
      };

      request.onblocked = () => {
        resolve(null);
      };
    } catch {
      dbPromise = null;
      resolve(null);
    }
  });

  return dbPromise;
}

function idbReq<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });
}

// ---------------------------------------------------------------------------
// 1. FULL SHOP STORE PERSISTENCE (ZERO TRUNCATION)
// ---------------------------------------------------------------------------
export async function saveShopStoreToIdb(
  shopId: string,
  storeData: Partial<StoreFullState>
): Promise<boolean> {
  const scope = (shopId || 'default').trim() || 'default';
  const record = {
    ...storeData,
    shopId: scope,
    updatedAt: new Date().toISOString(),
    appVersion: APP_VERSION,
  };
  memoryFallback.shopStores.set(scope, record);

  const db = await openOfflineDb();
  if (!db) return true;
  try {
    const tx = db.transaction(STORE_NAMES.SHOP_STORES, 'readwrite');
    tx.objectStore(STORE_NAMES.SHOP_STORES).put(record);
    await txDone(tx);
    return true;
  } catch (err) {
    console.warn('[offlineDb] saveShopStoreToIdb failed:', err);
    return false;
  }
}

export async function loadShopStoreFromIdb(
  shopId: string
): Promise<(Partial<StoreFullState> & { shopId: string; updatedAt?: string }) | null> {
  const scope = (shopId || 'default').trim() || 'default';
  const db = await openOfflineDb();
  if (!db) {
    return memoryFallback.shopStores.get(scope) || null;
  }
  try {
    const tx = db.transaction(STORE_NAMES.SHOP_STORES, 'readonly');
    const result = await idbReq(tx.objectStore(STORE_NAMES.SHOP_STORES).get(scope));
    if (result) return result;
  } catch (err) {
    console.warn('[offlineDb] loadShopStoreFromIdb failed:', err);
  }
  return memoryFallback.shopStores.get(scope) || null;
}

export async function clearShopStoreFromIdb(shopId: string): Promise<void> {
  const scope = (shopId || 'default').trim() || 'default';
  memoryFallback.shopStores.delete(scope);
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_NAMES.SHOP_STORES, 'readwrite');
    tx.objectStore(STORE_NAMES.SHOP_STORES).delete(scope);
    await txDone(tx);
  } catch {}
}

// ---------------------------------------------------------------------------
// 2. PERSISTENT OFFLINE SYNC QUEUE (IDEMPOTENT opId RECORDS)
// ---------------------------------------------------------------------------
export async function putOfflineQueueItemIdb(
  shopId: string,
  item: QueuedMutation
): Promise<void> {
  const scope = (shopId || 'default').trim() || 'default';
  const entry = { ...item, shopId: scope };
  memoryFallback.offlineQueue.set(item.opId, entry);

  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_NAMES.OFFLINE_QUEUE, 'readwrite');
    tx.objectStore(STORE_NAMES.OFFLINE_QUEUE).put(entry);
    await txDone(tx);
  } catch (err) {
    console.warn('[offlineDb] putOfflineQueueItemIdb failed:', err);
  }
}

export async function replaceOfflineQueueInIdb(
  shopId: string,
  items: QueuedMutation[]
): Promise<void> {
  const scope = (shopId || 'default').trim() || 'default';
  for (const [opId, val] of Array.from(memoryFallback.offlineQueue.entries())) {
    if (val.shopId === scope) memoryFallback.offlineQueue.delete(opId);
  }
  for (const item of items) {
    memoryFallback.offlineQueue.set(item.opId, { ...item, shopId: scope });
  }

  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_NAMES.OFFLINE_QUEUE, 'readwrite');
    const store = tx.objectStore(STORE_NAMES.OFFLINE_QUEUE);
    const allKeys = await idbReq(store.getAll());
    for (const existing of allKeys || []) {
      if (existing && (existing.shopId === scope || !existing.shopId)) {
        store.delete(existing.opId);
      }
    }
    for (const item of items) {
      store.put({ ...item, shopId: scope });
    }
    await txDone(tx);
  } catch (err) {
    console.warn('[offlineDb] replaceOfflineQueueInIdb failed:', err);
  }
}

export async function loadOfflineQueueFromIdb(shopId?: string): Promise<QueuedMutation[]> {
  const scope = shopId ? (shopId.trim() || 'default') : null;
  const db = await openOfflineDb();
  if (!db) {
    const arr = Array.from(memoryFallback.offlineQueue.values())
      .filter((x) => !scope || x.shopId === scope)
      .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0));
    return arr;
  }
  try {
    const tx = db.transaction(STORE_NAMES.OFFLINE_QUEUE, 'readonly');
    const all = (await idbReq(tx.objectStore(STORE_NAMES.OFFLINE_QUEUE).getAll())) || [];
    return all
      .filter((x: any) => !scope || x.shopId === scope)
      .sort((a: any, b: any) => (a.timestamp || 0) - (b.timestamp || 0));
  } catch {
    return Array.from(memoryFallback.offlineQueue.values());
  }
}

// ---------------------------------------------------------------------------
// 3. AUTH & OFFLINE LOCK VERIFIERS IN INDEXEDDB
// ---------------------------------------------------------------------------
export async function setAuthStateIdb(key: string, value: any): Promise<void> {
  if (value === null || value === undefined) {
    memoryFallback.authState.delete(key);
  } else {
    memoryFallback.authState.set(key, value);
  }
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_NAMES.AUTH_STATE, 'readwrite');
    const store = tx.objectStore(STORE_NAMES.AUTH_STATE);
    if (value === null || value === undefined) {
      store.delete(key);
    } else {
      store.put({ key, value, updatedAt: Date.now() });
    }
    await txDone(tx);
  } catch {}
}

export async function getAuthStateIdb<T = any>(key: string): Promise<T | null> {
  const db = await openOfflineDb();
  if (!db) {
    return (memoryFallback.authState.get(key) as T) ?? null;
  }
  try {
    const tx = db.transaction(STORE_NAMES.AUTH_STATE, 'readonly');
    const row = await idbReq(tx.objectStore(STORE_NAMES.AUTH_STATE).get(key));
    if (row && row.value !== undefined) return row.value as T;
  } catch {}
  return (memoryFallback.authState.get(key) as T) ?? null;
}

export async function saveAuthSessionToIdb(session: AuthSession | null): Promise<void> {
  await setAuthStateIdb('current_session', session);
}

export async function loadAuthSessionFromIdb(): Promise<AuthSession | null> {
  return getAuthStateIdb<AuthSession>('current_session');
}

export async function saveAppLockConfigToIdb(
  shopId: string,
  config: AppLockPublicConfig
): Promise<void> {
  const scope = (shopId || 'default').trim() || 'default';
  await setAuthStateIdb(`app_lock_cfg_${scope}`, config);
}

export async function loadAppLockConfigFromIdb(
  shopId: string
): Promise<AppLockPublicConfig | null> {
  const scope = (shopId || 'default').trim() || 'default';
  return getAuthStateIdb<AppLockPublicConfig>(`app_lock_cfg_${scope}`);
}

export async function saveOfflineLockVerifierIdb(
  verifier: OfflineLockVerifierRecord
): Promise<void> {
  const scope = (verifier.shopId || 'default').trim() || 'default';
  await setAuthStateIdb(`offline_lock_${verifier.method}_${scope}`, verifier);
}

export async function loadOfflineLockVerifierIdb(
  shopId: string,
  method: 'pin' | 'password'
): Promise<OfflineLockVerifierRecord | null> {
  const scope = (shopId || 'default').trim() || 'default';
  return getAuthStateIdb<OfflineLockVerifierRecord>(`offline_lock_${method}_${scope}`);
}

export async function removeOfflineLockVerifierIdb(
  shopId: string,
  method: 'pin' | 'password'
): Promise<void> {
  const scope = (shopId || 'default').trim() || 'default';
  await setAuthStateIdb(`offline_lock_${method}_${scope}`, null);
}

// ---------------------------------------------------------------------------
// 4. BACKUP CHECKSUMS & LOCAL SNAPSHOTS
// ---------------------------------------------------------------------------
function pureJsSha256Hex(input: string): string {
  const utf8 = unescape(encodeURIComponent(input));
  const bytes = new Uint8Array(utf8.length);
  for (let i = 0; i < utf8.length; i++) bytes[i] = utf8.charCodeAt(i);

  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const H = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
    0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    H[0] = (H[0] + a) >>> 0;
    H[1] = (H[1] + b) >>> 0;
    H[2] = (H[2] + c) >>> 0;
    H[3] = (H[3] + d) >>> 0;
    H[4] = (H[4] + e) >>> 0;
    H[5] = (H[5] + f) >>> 0;
    H[6] = (H[6] + g) >>> 0;
    H[7] = (H[7] + h) >>> 0;
  }
  return Array.from(H)
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

export async function computeSha256Hex(input: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
      const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(input));
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {}
  return pureJsSha256Hex(input);
}

export async function saveLocalBackupSnapshot(
  shopId: string,
  label: string,
  store: Partial<StoreFullState>
): Promise<LocalBackupSnapshotRecord> {
  const scope = (shopId || 'default').trim() || 'default';
  const serialized = JSON.stringify(store);
  const checksum = await computeSha256Hex(serialized);
  const snapshot: LocalBackupSnapshotRecord = {
    id: `SNAP-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    shopId: scope,
    label,
    createdAt: new Date().toISOString(),
    appVersion: APP_VERSION,
    checksum,
    counts: {
      products: Array.isArray(store.products) ? store.products.length : 0,
      transactions: Array.isArray(store.transactions) ? store.transactions.length : 0,
      purchases: Array.isArray(store.purchases) ? store.purchases.length : 0,
      customers: Array.isArray(store.customers) ? store.customers.length : 0,
      suppliers: Array.isArray(store.suppliers) ? store.suppliers.length : 0,
    },
    store,
  };
  memoryFallback.backups.set(snapshot.id, snapshot);

  const db = await openOfflineDb();
  if (!db) return snapshot;
  try {
    const tx = db.transaction(STORE_NAMES.BACKUP_SNAPSHOTS, 'readwrite');
    const os = tx.objectStore(STORE_NAMES.BACKUP_SNAPSHOTS);
    os.put(snapshot);
    const existing = ((await idbReq(os.getAll())) || [])
      .filter((b: LocalBackupSnapshotRecord) => b.shopId === scope)
      .sort((a: LocalBackupSnapshotRecord, b: LocalBackupSnapshotRecord) =>
        b.createdAt.localeCompare(a.createdAt)
      );
    // Keep at most 10 safety snapshots per shop
    for (const stale of existing.slice(10)) {
      os.delete(stale.id);
      memoryFallback.backups.delete(stale.id);
    }
    await txDone(tx);
  } catch (err) {
    console.warn('[offlineDb] saveLocalBackupSnapshot failed:', err);
  }
  return snapshot;
}

export async function listLocalBackupSnapshots(
  shopId: string
): Promise<LocalBackupSnapshotRecord[]> {
  const scope = (shopId || 'default').trim() || 'default';
  const db = await openOfflineDb();
  if (!db) {
    return Array.from(memoryFallback.backups.values())
      .filter((b) => b.shopId === scope)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  try {
    const tx = db.transaction(STORE_NAMES.BACKUP_SNAPSHOTS, 'readonly');
    const all = ((await idbReq(tx.objectStore(STORE_NAMES.BACKUP_SNAPSHOTS).getAll())) || []) as LocalBackupSnapshotRecord[];
    return all
      .filter((b) => b.shopId === scope)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// 5. KV META & STORAGE PERSISTENCE REQUEST
// ---------------------------------------------------------------------------
export async function setMetaValueIdb(key: string, value: any): Promise<void> {
  memoryFallback.kvMeta.set(key, value);
  const db = await openOfflineDb();
  if (!db) return;
  try {
    const tx = db.transaction(STORE_NAMES.KV_META, 'readwrite');
    tx.objectStore(STORE_NAMES.KV_META).put({ key, value, updatedAt: Date.now() });
    await txDone(tx);
  } catch {}
}

export async function getMetaValueIdb<T = any>(key: string): Promise<T | null> {
  const db = await openOfflineDb();
  if (!db) return (memoryFallback.kvMeta.get(key) as T) ?? null;
  try {
    const tx = db.transaction(STORE_NAMES.KV_META, 'readonly');
    const row = await idbReq(tx.objectStore(STORE_NAMES.KV_META).get(key));
    if (row && row.value !== undefined) return row.value as T;
  } catch {}
  return (memoryFallback.kvMeta.get(key) as T) ?? null;
}

export async function ensurePersistentOfflineStorage(): Promise<StoragePersistenceInfo> {
  const info: StoragePersistenceInfo = {
    supported: false,
    persisted: false,
    usageBytes: null,
    quotaBytes: null,
  };
  if (typeof navigator === 'undefined' || !navigator.storage) return info;
  info.supported = true;
  try {
    if (typeof navigator.storage.persisted === 'function') {
      info.persisted = await navigator.storage.persisted();
    }
    if (!info.persisted && typeof navigator.storage.persist === 'function') {
      info.persisted = await navigator.storage.persist();
    }
    if (typeof navigator.storage.estimate === 'function') {
      const est = await navigator.storage.estimate();
      info.usageBytes = typeof est.usage === 'number' ? est.usage : null;
      info.quotaBytes = typeof est.quota === 'number' ? est.quota : null;
    }
  } catch {}
  return info;
}

export function generateRandomHexSalt(byteLen = 16): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const bytes = new Uint8Array(byteLen);
      crypto.getRandomValues(bytes);
      return Array.from(bytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {}
  let out = '';
  for (let i = 0; i < byteLen; i++) {
    out += Math.floor(Math.random() * 256)
      .toString(16)
      .padStart(2, '0');
  }
  return out;
}

export function constantTimeEqualHex(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
