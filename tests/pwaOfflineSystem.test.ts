import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, ChildProcess } from 'node:child_process';

async function getFreePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as { port: number };
      srv.close((err) => (err ? reject(err) : resolve(addr.port)));
    });
  });
}

async function waitForHealth(baseUrl: string, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return await res.json();
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server at ${baseUrl} did not become healthy within timeout`);
}

function setupBrowserGlobals(baseUrl: string) {
  const store = new Map<string, string>();
  const storage = {
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
    removeItem(key: string) {
      store.delete(key);
    },
    clear() {
      store.clear();
    },
  };

  (globalThis as any).localStorage = storage;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      onLine: true,
      userAgent:
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    },
  });
  (globalThis as any).window = {
    location: { origin: baseUrl, search: '' },
    matchMedia: () => ({ matches: false }),
    dispatchEvent() {},
    addEventListener() {},
  };
  (globalThis as any).document = {
    visibilityState: 'visible',
    addEventListener() {},
  };

  return {
    store,
    setOnline(val: boolean) {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: {
          ...(globalThis as any).navigator,
          onLine: val,
        },
      });
    },
    setStandalone(standalone: boolean) {
      (globalThis as any).window.matchMedia = () => ({ matches: standalone });
      (globalThis as any).window.location.search = standalone ? '?source=pwa' : '';
    },
  };
}

async function runTests() {
  const env = setupBrowserGlobals('http://127.0.0.1:0');

  const offlineDb = await import('../src/utils/offlineDb.ts');
  const appLockClient = await import('../src/utils/appLockClient.ts');
  const authClient = await import('../src/utils/authClient.ts');

  console.log('1. Testing un-truncated offline storage & SHA-256 snapshots...');
  const largeProducts = Array.from({ length: 2600 }, (_, i) => ({
    id: `PRD-${i + 1}`,
    name: `Product Item ${i + 1}`,
    barcode: `8901000${String(i + 1).padStart(5, '0')}`,
    price: 100 + (i % 50),
    costPrice: 80 + (i % 40),
    stock: 25,
    category: 'GROCERY',
    image: '',
  }));

  await offlineDb.saveShopStoreToIdb('SHOP-OFFLINE-TEST', {
    products: largeProducts as any,
    transactions: [],
    purchases: [],
    customers: [],
    customerLedgers: [],
    saleReturns: [],
    suppliers: [],
    heldBills: [],
    branding: {
      storeName: 'WAQAS TEST MART',
      primaryName: 'WAQAS',
      accentName: 'TEST MART',
      subtitle: 'Offline Ready',
      sidebarPromoTitle: 'Test',
      sidebarPromoBadge: 'TEST',
      bottomBannerTitle: 'Test',
      bottomBannerSubtitle: 'Test',
      terminalDeviceId: 'WM-01',
      primaryColor: '#00a859',
    },
  });

  const loadedStore = await offlineDb.loadShopStoreFromIdb('SHOP-OFFLINE-TEST');
  assert.ok(loadedStore, 'Expected IndexedDB fallback store to load');
  assert.equal(loadedStore!.products?.length, 2600, 'Expected all 2,600 products preserved with zero truncation');

  await offlineDb.putOfflineQueueItemIdb('SHOP-OFFLINE-TEST', {
    opId: 'OP-QUEUE-1',
    action: 'create_sale',
    payload: { invoiceNumber: 'INV-1001' },
    timestamp: Date.now(),
    retryCount: 0,
  });
  const loadedQueue = await offlineDb.loadOfflineQueueFromIdb('SHOP-OFFLINE-TEST');
  assert.equal(loadedQueue.length, 1);
  assert.equal(loadedQueue[0].opId, 'OP-QUEUE-1');

  const snap = await offlineDb.saveLocalBackupSnapshot('SHOP-OFFLINE-TEST', 'Pre-Test Safety Snapshot', {
    products: largeProducts as any,
    transactions: [],
    purchases: [],
    customers: [],
    suppliers: [],
  });
  assert.match(snap.checksum, /^[a-f0-9]{64}$/, 'Backup snapshot checksum must be valid SHA-256 hex');
  const recomputed = await offlineDb.computeSha256Hex(JSON.stringify(snap.store));
  assert.equal(recomputed, snap.checksum, 'SHA-256 checksum must match serialized store');
  const snaps = await offlineDb.listLocalBackupSnapshots('SHOP-OFFLINE-TEST');
  assert.ok(snaps.some((s) => s.id === snap.id), 'Saved backup snapshot should be listed');

  console.log('2. Testing offline App Lock PIN, Password, lockout cooldown & biometric guard...');
  await appLockClient.persistOfflineLockVerifier({
    shopId: 'SHOP-OFFLINE-TEST',
    method: 'pin',
    secret: '2580',
    pinLength: 4,
  });
  await appLockClient.persistOfflineLockVerifier({
    shopId: 'SHOP-OFFLINE-TEST',
    method: 'password',
    secret: 'WaqasPos#2026',
  });

  env.setOnline(false);
  const pinOk = await appLockClient.verifyAppLockSecret({
    method: 'pin',
    secret: '2580',
    context: 'unlock',
    shopId: 'SHOP-OFFLINE-TEST',
  });
  assert.equal(pinOk.ok, true, 'Offline App Lock PIN should unlock cleanly');

  const passOk = await appLockClient.verifyAppLockSecret({
    method: 'password',
    secret: 'WaqasPos#2026',
    context: 'unlock',
    shopId: 'SHOP-OFFLINE-TEST',
  });
  assert.equal(passOk.ok, true, 'Offline App Lock Password should unlock cleanly');

  for (let i = 0; i < 5; i++) {
    const wrong = await appLockClient.verifyAppLockSecret({
      method: 'pin',
      secret: '9999',
      context: 'unlock',
      shopId: 'SHOP-OFFLINE-TEST',
    });
    assert.equal(wrong.ok, false);
  }
  const lockedOut = await appLockClient.verifyAppLockSecret({
    method: 'pin',
    secret: '2580',
    context: 'unlock',
    shopId: 'SHOP-OFFLINE-TEST',
  });
  assert.equal(lockedOut.ok, false, 'Expected 5-attempt offline cooldown lockout');
  assert.match(lockedOut.message || '', /Wait \d+s|30 seconds/i);

  const bioOffline = await appLockClient.authenticateWithBiometric({
    context: 'unlock',
    shopId: 'SHOP-OFFLINE-TEST',
  });
  assert.equal(bioOffline.ok, false);
  assert.match(bioOffline.message || '', /offline/i, 'Offline biometric attempt should guide user to PIN/Password');

  console.log('3. Testing offline auth resilience & startup HTML interstitial protection...');
  env.setStandalone(false);
  authClient.saveAuthSession({
    token: 'tok-offline-session',
    user: {
      id: 'USR-1',
      username: 'owner_test',
      fullName: 'Owner Test',
      role: 'SHOP_OWNER',
      shopId: 'SHOP-OFFLINE-TEST',
      shopName: 'WAQAS TEST MART',
      createdAt: '2026-11-01T00:00:00.000Z',
    },
  });

  env.setOnline(false);
  const offlineSession = await authClient.fetchCurrentSession();
  assert.equal(offlineSession?.token, 'tok-offline-session', 'Offline boot must preserve stored auth session');

  // Simulate localStorage session eviction recovered cleanly from IndexedDB in standard context
  env.store.delete(authClient.AUTH_STORAGE_KEY);
  const restoredFromIdb = await authClient.restoreSessionFromIdbIfNeeded();
  assert.equal(restoredFromIdb?.token, 'tok-offline-session', 'Session should recover from IndexedDB if localStorage was evicted');

  // Verify standalone PWA first-launch boundary remains strict until logged in inside PWA
  env.setStandalone(true);
  env.store.delete(authClient.PWA_AUTH_POLICY_KEY);
  await offlineDb.setAuthStateIdb('pwa_policy', null);
  assert.equal(
    await authClient.restoreSessionFromIdbIfNeeded(),
    null,
    'Fresh standalone PWA without PWA auth flag must not auto-login from browser storage/IDB'
  );
  env.setStandalone(false);

  // Restore session and verify HTTP 503 startup HTML ("Please wait while your application starts...") preserves session
  authClient.saveAuthSession({
    token: 'tok-offline-session',
    user: {
      id: 'USR-1',
      username: 'owner_test',
      fullName: 'Owner Test',
      role: 'SHOP_OWNER',
      shopId: 'SHOP-OFFLINE-TEST',
      shopName: 'WAQAS TEST MART',
      createdAt: '2026-11-01T00:00:00.000Z',
    },
  });

  const distDir = path.join(process.cwd(), 'dist');
  assert.ok(fs.existsSync(distDir), 'dist/ directory must exist after build');

  console.log('4. Verifying built PWA artifacts (manifest.webmanifest, sw.js, index.html, icons)...');
  const manifestPath = path.join(distDir, 'manifest.webmanifest');
  assert.ok(fs.existsSync(manifestPath), 'dist/manifest.webmanifest must exist');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.id, '/');
  assert.ok(manifest.short_name && manifest.short_name.length <= 12, 'short_name should be <= 12 chars');
  const iconPurposes = (manifest.icons || []).map((ic: any) => ic.purpose);
  assert.ok(iconPurposes.includes('any'), 'Manifest must have "any" purpose icon');
  assert.ok(iconPurposes.includes('maskable'), 'Manifest must have separate "maskable" purpose icon');
  assert.ok(
    (manifest.icons || []).some((ic: any) => ic.sizes === '192x192') &&
      (manifest.icons || []).some((ic: any) => ic.sizes === '512x512'),
    'Manifest must include 192x192 and 512x512 PNG icons'
  );

  const swPath = path.join(distDir, 'sw.js');
  assert.ok(fs.existsSync(swPath), 'dist/sw.js must exist');
  const swCode = fs.readFileSync(swPath, 'utf8');
  assert.ok(swCode.includes('index.html'), 'Service worker must precache index.html for instant 0ms boot');
  assert.ok(swCode.includes('sw-offline-shield.js'), 'Service worker must import sw-offline-shield.js');
  assert.ok(fs.existsSync(path.join(distDir, 'sw-offline-shield.js')), 'dist/sw-offline-shield.js must exist');
  assert.ok(fs.existsSync(path.join(distDir, 'apple-touch-icon.png')), 'dist/apple-touch-icon.png must exist');

  const distHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  assert.ok(distHtml.includes('manifest.webmanifest'), 'dist/index.html must link manifest.webmanifest');
  assert.ok(distHtml.includes('apple-mobile-web-app-capable'), 'dist/index.html must include iOS PWA meta tags');

  console.log('5. Verifying production HTTP serving, interstitial auth safety & server opId idempotency...');
  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'waqas-pwa-test-'));
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const adminGmail = 'muhammedsaad255251@gmail.com';
  const adminPassword = 'Waqas@097245';

  const child: ChildProcess = spawn('node', ['server.cjs'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      WAQAS_DATA_DIR: tempDataDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  try {
    await waitForHealth(baseUrl);

    // Check production PWA routes & headers
    const [rootRes, manRes, swRes, shieldRes, appleRes] = await Promise.all([
      fetch(`${baseUrl}/`),
      fetch(`${baseUrl}/manifest.webmanifest`),
      fetch(`${baseUrl}/sw.js`),
      fetch(`${baseUrl}/sw-offline-shield.js`),
      fetch(`${baseUrl}/apple-touch-icon.png`),
    ]);

    assert.equal(rootRes.status, 200);
    assert.equal(manRes.status, 200);
    assert.equal(swRes.status, 200);
    assert.equal(shieldRes.status, 200);
    assert.equal(appleRes.status, 200);
    assert.equal(swRes.headers.get('service-worker-allowed'), '/', 'sw.js must send Service-Worker-Allowed: /');
    assert.match(swRes.headers.get('cache-control') || '', /no-cache|no-store/i, 'sw.js must not be stale cached');

    // Login as Super Admin & open personal POS scope
    const loginRes = await fetch(`${baseUrl}/api/auth/super-admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gmail: adminGmail, password: adminPassword }),
    });
    const loginData: any = await loginRes.json();
    assert.equal(loginRes.status, 200);
    assert.ok(loginData.token, 'Super Admin login should return token');

    // Check fetchCurrentSession preserves session if an upstream wakes with HTML 503
    env.setOnline(true);
    (globalThis as any).window.location.origin = baseUrl;
    const origFetch = globalThis.fetch;
    globalThis.fetch = (async () =>
      new Response('<html><body>Please wait while your application starts...</body></html>', {
        status: 503,
        headers: { 'Content-Type': 'text/html' },
      })) as any;
    const resilientSession = await authClient.fetchCurrentSession({ timeoutMs: 1500 });
    globalThis.fetch = origFetch;
    assert.equal(
      resilientSession?.token,
      'tok-offline-session',
      'HTML startup interstitial must NEVER wipe existing authenticated session'
    );

    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${loginData.token}`,
      'x-device-id': 'DEV-PWA-TEST-1',
    };

    // Upsert a test product with stock 10
    const upsertRes = await fetch(`${baseUrl}/api/store/sync`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        opId: 'OP-UPSERT-IDEMP-01',
        action: 'upsert_product',
        payload: {
          id: 'PRD-IDEMP-1',
          name: 'Sugar 1kg',
          barcode: '8999000111222',
          price: 180,
          costPrice: 150,
          stock: 10,
          category: 'GROCERY',
          image: '',
        },
      }),
    });
    assert.equal(upsertRes.status, 200);

    // Submit offline sale mutation TWICE with exact same opId -> must execute strictly ONCE!
    const salePayload = {
      id: 'TX-IDEMP-1',
      invoiceNumber: 'INV-IDEMP-100',
      mode: 'sale',
      date: new Date().toISOString(),
      items: [
        {
          id: 'CI-IDEMP-1',
          product: {
            id: 'PRD-IDEMP-1',
            name: 'Sugar 1kg',
            barcode: '8999000111222',
            price: 180,
            costPrice: 150,
            stock: 10,
            category: 'GROCERY',
            image: '',
          },
          quantity: 2,
          unitPrice: 180,
          discountAmount: 0,
          lineTotal: 360,
        },
      ],
      subtotal: 360,
      discount: 0,
      taxAmount: 0,
      grandTotal: 360,
      totalQty: 2,
      paymentMethod: 'cash',
      cashier: 'Super Admin',
      status: 'completed',
    };

    const firstSale = await fetch(`${baseUrl}/api/store/sync`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        opId: 'OP-SALE-IDEMP-001',
        action: 'create_sale',
        payload: salePayload,
      }),
    });
    const firstSaleJson: any = await firstSale.json();
    assert.equal(firstSale.status, 200);
    assert.equal(Boolean(firstSaleJson.deduplicated), false);

    const replaySale = await fetch(`${baseUrl}/api/store/sync`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        opId: 'OP-SALE-IDEMP-001',
        action: 'create_sale',
        payload: salePayload,
      }),
    });
    const replaySaleJson: any = await replaySale.json();
    assert.equal(replaySale.status, 200);
    assert.equal(replaySaleJson.deduplicated, true, 'Duplicate opId replay MUST return deduplicated: true');

    const stateRes = await fetch(`${baseUrl}/api/store/state`, { headers: authHeaders });
    const stateJson: any = await stateRes.json();
    assert.equal(stateRes.status, 200);
    assert.equal(stateJson.store.processedOpIds, undefined, 'processedOpIds must be stripped from client state');
    const sugar = (stateJson.store.products || []).find((p: any) => p.id === 'PRD-IDEMP-1');
    assert.equal(sugar?.stock, 8, 'Stock must deduct strictly once (10 - 2 = 8), never twice on replay');
    const matchingTxs = (stateJson.store.transactions || []).filter(
      (t: any) => t.invoiceNumber === 'INV-IDEMP-100'
    );
    assert.equal(matchingTxs.length, 1, 'Sale invoice must be recorded strictly once on replay');
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(tempDataDir, { recursive: true, force: true });
  }

  console.log('ALL PWA OFFLINE SYSTEM TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('PWA OFFLINE SYSTEM TEST FAILED:', err);
  process.exit(1);
});
