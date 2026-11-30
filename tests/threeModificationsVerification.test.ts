import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import { spawn, ChildProcess } from 'node:child_process';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PurchaseWorkstation } from '../src/components/PurchaseWorkstation';
import { NewPurchaseEntryPage } from '../src/components/NewPurchaseEntryPage';
import { GooglePriceSearchPage } from '../src/components/GooglePriceSearchPage';
import type { Product } from '../src/types/pos';

function hashPass(password: string, salt: string): string {
  return 'scrypt:' + crypto.scryptSync(password, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
}

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') return reject(new Error('No port'));
      const port = addr.port;
      srv.close(() => resolve(port));
    });
    srv.on('error', reject);
  });
}

async function waitForHealth(baseUrl: string, timeoutMs = 20000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server did not become healthy within ${timeoutMs}ms`);
}

async function jsonReq(baseUrl: string, endpoint: string, opts: RequestInit = {}) {
  const res = await fetch(`${baseUrl}${endpoint}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      ...(opts.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

function spawnPosServer(port: number, dataDir: string, saEmail: string, saSalt: string, saHash: string): ChildProcess {
  const tsxBin = path.join(process.cwd(), 'node_modules', '.bin', 'tsx');
  return spawn(tsxBin, ['server.ts'], {
    cwd: process.cwd(),
    detached: true,
    env: {
      ...process.env,
      PORT: String(port),
      WAQAS_DATA_DIR: dataDir,
      SUPER_ADMIN_EMAIL: saEmail,
      SUPER_ADMIN_PASSWORD_SALT: saSalt,
      SUPER_ADMIN_PASSWORD_HASH: saHash,
      SESSION_SECRET: 'test-three-mods-secret-0123456789abcdef',
      NODE_ENV: 'production',
    },
    stdio: 'ignore',
  });
}

async function stopServer(proc: ChildProcess | null): Promise<void> {
  if (!proc || proc.killed || !proc.pid) return;
  const pid = proc.pid;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {}
      resolve();
    }, 3000);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      process.kill(-pid, 'SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

async function main() {
  const sampleProducts: Product[] = [
    {
      id: 'PRD-100',
      name: 'Tapal Danedar Tea 900g',
      barcode: '8961014200123',
      sku: 'TAP-900',
      category: 'Tea & Beverages',
      price: 1750,
      costPrice: 1580,
      stock: 25,
      unit: 'Pcs',
      lowStockAlert: 5,
    },
  ];

  // =========================================================================
  // PART 1 VERIFICATION: Software Owner Card on Old Purchase Entry ONLY
  // =========================================================================
  console.log('1. Verifying Part 1: Software Owner Card on Old Purchase Entry ONLY...');
  const oldPurchaseHtml = renderToStaticMarkup(
    React.createElement(PurchaseWorkstation, {
      variant: 'old',
      products: sampleProducts,
      suppliers: [],
      purchases: [],
      onSavePurchase: () => {},
      onAddSupplier: () => {},
      onOpenAddProduct: () => {},
    })
  );

  assert.ok(oldPurchaseHtml.includes('data-testid="old-purchase-software-owner-card"'), 'Old Purchase must include Software Owner Card');
  assert.ok(oldPurchaseHtml.includes('/assets/aistudio/waqas_owner_real_c8127007.png'), 'Card must use Muhammad Waqas original photo');
  assert.ok(oldPurchaseHtml.includes('WAQAS POS SOFTWARE'));
  assert.ok(oldPurchaseHtml.includes('Muhammad Waqas'));
  assert.ok(oldPurchaseHtml.includes('SOFTWARE OWNER'));
  assert.ok(oldPurchaseHtml.includes('WhatsApp: 03228570782'));
  assert.ok(oldPurchaseHtml.includes('Mobile: 03712343137'));
  assert.ok(oldPurchaseHtml.includes('BETTER SHOP BETTER BUSINESS'));
  assert.ok(!oldPurchaseHtml.includes('c0fd9e'), 'Old Purchase green gradient graphic must be replaced');
  assert.ok(!oldPurchaseHtml.includes('M14 14 H30 L45 52'), 'Old Purchase cart SVG graphic must be replaced');

  const cardSectionMatch = oldPurchaseHtml.match(/<section[^>]*data-testid="old-purchase-software-owner-card"[\s\S]*?<\/section>/);
  assert.ok(cardSectionMatch && !cardSectionMatch[0].includes('<input'), 'Owner Card must be strictly fixed & non-editable');

  const newPurchaseHtml = renderToStaticMarkup(
    React.createElement(NewPurchaseEntryPage, {
      products: sampleProducts,
      suppliers: [],
      purchases: [],
      branding: {
        storeName: 'WAQAS MART',
        primaryName: 'WAQAS',
        accentName: 'MART',
        subtitle: 'Quality Products',
        sidebarPromoTitle: 'Small Steps Big Dreams',
        sidebarPromoBadge: 'WAQAS MART',
        bottomBannerTitle: 'Fresh Products',
        bottomBannerSubtitle: 'Best Quality',
        terminalDeviceId: 'WM-001',
        primaryColor: '#00a859',
      },
      currentUser: {
        id: 'USR-TEST',
        displayName: 'Test Owner',
        email: 'owner@test.pk',
        phone: '03001234567',
        role: 'SHOP_OWNER',
        createdAt: '2026-01-01',
      },
      currentDevice: {
        deviceId: 'DEV-TEST-1',
        deviceName: 'Test POS',
        deviceType: 'Windows PC',
        browser: 'Chrome',
        os: 'Windows',
        firstRegistered: '2026-01-01',
        status: 'active',
        connectionState: 'online',
        lastActive: new Date().toISOString(),
        isCurrentDevice: true,
        pairedViaQr: false,
      },
      onOpenScanner: () => {},
      onNavigate: () => {},
      onSavePurchase: () => {},
      onAddSupplier: () => {},
      onOpenAddProduct: () => {},
    })
  );
  assert.ok(!newPurchaseHtml.includes('old-purchase-software-owner-card'), 'New Purchase Entry must NOT contain Software Owner Card');
  assert.ok(!newPurchaseHtml.includes('waqas_owner_real_c8127007.png'), 'New Purchase Entry must NOT contain Owner photo');
  assert.ok(!newPurchaseHtml.includes('SOFTWARE OWNER'), 'New Purchase Entry must NOT contain Owner Card text');

  // =========================================================================
  // PART 2 VERIFICATION: Real Google.com Browser Experience
  // =========================================================================
  console.log('2. Verifying Part 2: Real https://www.google.com/ Chrome-style browser UI...');
  const googlePageHtml = renderToStaticMarkup(
    React.createElement(GooglePriceSearchPage, {
      products: sampleProducts,
      canViewCostAndProfit: true,
      canEditPrice: true,
      onBack: () => {},
      onBackToHome: () => {},
    })
  );
  assert.ok(googlePageHtml.includes('https://www.google.com/'));
  assert.ok(googlePageHtml.includes('action="https://www.google.com/search"'));
  assert.ok(googlePageHtml.includes('Browser Back'));
  assert.ok(googlePageHtml.includes('Browser Forward'));
  assert.ok(googlePageHtml.includes('Browser Refresh'));
  assert.ok(googlePageHtml.includes('Google Homepage'));
  assert.ok(googlePageHtml.includes('Back to WAQAS POS SOFTWARE'));
  assert.ok(googlePageHtml.includes('Tapal Danedar Tea 900g'));
  assert.ok(!googlePageHtml.includes('GOOGLE_CSE_API_KEY'));
  assert.ok(!googlePageHtml.includes('GOOGLE_CSE_CX'));
  assert.ok(!googlePageHtml.includes('SERPAPI_API_KEY'));
  assert.ok(!googlePageHtml.includes('Missing Keys'));

  const envExample = fs.readFileSync(path.join(process.cwd(), '.env.example'), 'utf8');
  assert.ok(!envExample.includes('GOOGLE_CSE_API_KEY'));
  assert.ok(!envExample.includes('GOOGLE_CSE_CX'));
  assert.ok(!envExample.includes('SERPAPI_API_KEY'));

  const gPageSrc = fs.readFileSync(path.join(process.cwd(), 'src/components/GooglePriceSearchPage.tsx'), 'utf8');
  assert.ok(!gPageSrc.includes('window.open('), 'Must not use window.open');
  assert.ok(!gPageSrc.includes('window.alert('), 'Must not use window.alert');

  // =========================================================================
  // PART 3 VERIFICATION: Complete Permanent Mart ID Deletion + Server Restart
  // =========================================================================
  console.log('3. Verifying Part 3: Complete Permanent Mart ID Deletion across devices, DBs & restarts...');
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'waqas-three-mods-'));
  const port1 = await getFreePort();
  const baseUrl1 = `http://127.0.0.1:${port1}`;
  const SA_GMAIL = 'sa.verify@waqaspos.pk';
  const SA_PASS = 'SuperAdmin#9988';
  const saSalt = crypto.randomBytes(16).toString('hex');
  const saHash = hashPass(SA_PASS, saSalt);

  let proc = spawnPosServer(port1, dataDir, SA_GMAIL, saSalt, saHash);

  try {
    await waitForHealth(baseUrl1);

    const saLogin = await jsonReq(baseUrl1, '/api/auth/super-admin/login', {
      method: 'POST',
      body: JSON.stringify({ gmail: SA_GMAIL, password: SA_PASS }),
    });
    assert.equal(saLogin.status, 200);
    const saToken = saLogin.data.token as string;

    // Create Test Mart 1 (Target for Permanent Deletion) + Test Mart 2 (Sibling Control)
    const createAlpha = await jsonReq(baseUrl1, '/api/super-admin/shops', {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}` },
      body: JSON.stringify({
        shopName: 'Alpha Delete Test Mart',
        ownerName: 'Alpha Owner',
        username: 'alpha_delete_owner',
        password: 'AlphaPass!123',
        phone: '03001119988',
        plan: '1_month',
        agreedPrice: 2000,
        amountPaid: 2000,
      }),
    });
    assert.equal(createAlpha.status, 200);
    const alphaShopId = createAlpha.data.shop.id as string;

    const createBeta = await jsonReq(baseUrl1, '/api/super-admin/shops', {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}` },
      body: JSON.stringify({
        shopName: 'Beta Surviving Mart',
        ownerName: 'Beta Owner',
        username: 'beta_survive_owner',
        password: 'BetaPass!123',
        phone: '03002229988',
        plan: '1_month',
        agreedPrice: 2000,
        amountPaid: 2000,
      }),
    });
    assert.equal(createBeta.status, 200);
    const betaShopId = createBeta.data.shop.id as string;

    // Login Owner on Alpha Mart + seed product + staff + paired device
    const alphaOwnerLogin1 = await jsonReq(baseUrl1, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ portal: 'shop', identifier: 'alpha_delete_owner', password: 'AlphaPass!123' }),
    });
    assert.equal(alphaOwnerLogin1.status, 200);
    const alphaOwnerToken1 = alphaOwnerLogin1.data.token as string;

    const alphaOwnerLogin2 = await jsonReq(baseUrl1, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ portal: 'shop', identifier: alphaShopId, password: 'AlphaPass!123' }),
    });
    assert.equal(alphaOwnerLogin2.status, 200);
    const alphaOwnerToken2 = alphaOwnerLogin2.data.token as string;

    // Create a staff member on Alpha Mart
    const staffSave = await jsonReq(baseUrl1, '/api/store/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${alphaOwnerToken1}` },
      body: JSON.stringify({
        action: 'sync_staff',
        payload: [
          {
            id: 'STF-ALPHA-01',
            name: 'Alpha Cashier',
            username: 'alpha_cashier_01',
            newPassword: 'CashierPass!123',
            role: 'Cashier',
            phone: '03009998877',
            accountStatus: 'active',
          },
        ],
      }),
    });
    assert.equal(staffSave.status, 200);

    const alphaStaffLogin = await jsonReq(baseUrl1, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ portal: 'shop', identifier: 'alpha_cashier_01', password: 'CashierPass!123' }),
    });
    assert.equal(alphaStaffLogin.status, 200);
    const alphaStaffToken = alphaStaffLogin.data.token as string;

    // Seed product on Alpha Mart & register a device token
    const saveProd = await jsonReq(baseUrl1, '/api/store/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${alphaOwnerToken1}` },
      body: JSON.stringify({
        action: 'sync_full',
        sourceDeviceId: 'DEV-ALPHA-POS-1',
        payload: { products: [sampleProducts[0]] },
      }),
    });
    assert.equal(saveProd.status, 200);

    const regDev = await jsonReq(baseUrl1, '/api/devices/register-primary', {
      method: 'POST',
      headers: { Authorization: `Bearer ${alphaOwnerToken1}` },
      body: JSON.stringify({
        device: {
          deviceId: 'DEV-ALPHA-POS-1',
          deviceName: 'Alpha Front Counter',
          deviceType: 'Windows PC',
        },
      }),
    });
    assert.equal(regDev.status, 200);
    const alphaDevToken = regDev.data.device.sessionToken as string;
    assert.ok(alphaDevToken);

    // Seed Beta Mart data too so we verify Beta is untouched
    const betaLogin = await jsonReq(baseUrl1, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ portal: 'shop', identifier: 'beta_survive_owner', password: 'BetaPass!123' }),
    });
    assert.equal(betaLogin.status, 200);
    const betaToken = betaLogin.data.token as string;

    // Check Non-Super-Admin cannot delete a Mart ID
    const unauthDel = await jsonReq(baseUrl1, `/api/super-admin/shops/${alphaShopId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${alphaOwnerToken1}` },
      body: JSON.stringify({ confirmText: alphaShopId }),
    });
    assert.ok(unauthDel.status === 401 || unauthDel.status === 403, 'Shop Owner must not delete Mart ID');

    // Wrong confirmation text must fail
    const badConfirm = await jsonReq(baseUrl1, `/api/super-admin/shops/${alphaShopId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${saToken}` },
      body: JSON.stringify({ confirmText: 'WRONG-ID' }),
    });
    assert.equal(badConfirm.status, 400);

    // Permanently Delete Alpha Mart ID as Super Admin
    const delRes = await jsonReq(baseUrl1, `/api/super-admin/shops/${alphaShopId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${saToken}` },
      body: JSON.stringify({ confirmText: alphaShopId }),
    });
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.success, true);

    // Verify Alpha Mart disappears from Super Admin Overview, Shops list & Lookup
    const ovAfter = await jsonReq(baseUrl1, '/api/super-admin/overview', {
      headers: { Authorization: `Bearer ${saToken}` },
    });
    assert.equal(ovAfter.status, 200);
    assert.ok(!ovAfter.data.shops.some((s: any) => s.id === alphaShopId), 'Deleted Mart must not appear in overview');
    assert.ok(ovAfter.data.shops.some((s: any) => s.id === betaShopId), 'Other Marts must remain');
    assert.ok(
      ovAfter.data.auditLogs.some((l: any) => l.action === 'SHOP_PERMANENTLY_DELETED' && l.shopId === alphaShopId),
      'Deletion audit log must be preserved'
    );

    const lookupAfter = await jsonReq(baseUrl1, `/api/super-admin/shops/lookup/${alphaShopId}`, {
      headers: { Authorization: `Bearer ${saToken}` },
    });
    assert.equal(lookupAfter.status, 404);

    // Verify ALL existing sessions (Device 1, Device 2, Staff, Paired Device) fail immediately
    for (const badToken of [alphaOwnerToken1, alphaOwnerToken2, alphaStaffToken]) {
      const meRes = await jsonReq(baseUrl1, '/api/auth/me', {
        headers: { Authorization: `Bearer ${badToken}` },
      });
      assert.ok(meRes.status === 401 || meRes.status === 403, `Existing token must fail /api/auth/me (got ${meRes.status})`);

      const stRes = await jsonReq(baseUrl1, '/api/store/state', {
        headers: { Authorization: `Bearer ${badToken}` },
      });
      assert.ok(stRes.status === 401 || stRes.status === 403, `Existing token must fail /api/store/state (got ${stRes.status})`);
    }

    const devStatusAfter = await jsonReq(baseUrl1, '/api/devices/check-status', {
      headers: { 'x-device-id': 'DEV-ALPHA-POS-1', 'x-device-token': alphaDevToken },
    });
    assert.equal(devStatusAfter.status, 403);

    const devStoreAfter = await jsonReq(baseUrl1, '/api/store/state', {
      headers: { 'x-device-id': 'DEV-ALPHA-POS-1', 'x-device-token': alphaDevToken },
    });
    assert.equal(devStoreAfter.status, 403);

    // Verify Owner & Staff logins fail permanently
    for (const ident of [alphaShopId, 'alpha_delete_owner', '03001119988', 'alpha_cashier_01']) {
      const retryLogin = await jsonReq(baseUrl1, '/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ portal: 'shop', identifier: ident, password: ident === 'alpha_cashier_01' ? 'CashierPass!123' : 'AlphaPass!123' }),
      });
      assert.ok(retryLogin.status === 401 || retryLogin.status === 404, `Deleted login "${ident}" must fail`);
    }

    // Verify shop file gone & archive exists
    const shopJsonPath = path.join(dataDir, 'shops', `${alphaShopId}.json`);
    assert.equal(fs.existsSync(shopJsonPath), false, 'Shop JSON file must be deleted');
    const archiveDir = path.join(dataDir, 'backups', 'deleted_shops');
    const archiveFiles = fs.existsSync(archiveDir) ? fs.readdirSync(archiveDir) : [];
    assert.ok(archiveFiles.some((f) => f.startsWith(alphaShopId)), 'Pre-delete archive must exist');

    // Verify Beta Mart still works normally
    const betaStore = await jsonReq(baseUrl1, '/api/store/state', {
      headers: { Authorization: `Bearer ${betaToken}` },
    });
    assert.equal(betaStore.status, 200);

    // FULL SERVER RESTART CHECK (simulates refresh/reboot persistence)
    console.log('4. Restarting server cleanly and verifying permanent deletion persists across restart...');
    await stopServer(proc);
    const port2 = await getFreePort();
    const baseUrl2 = `http://127.0.0.1:${port2}`;
    proc = spawnPosServer(port2, dataDir, SA_GMAIL, saSalt, saHash);
    await waitForHealth(baseUrl2);

    const saLogin2 = await jsonReq(baseUrl2, '/api/auth/super-admin/login', {
      method: 'POST',
      body: JSON.stringify({ gmail: SA_GMAIL, password: SA_PASS }),
    });
    assert.equal(saLogin2.status, 200);
    const ovRestart = await jsonReq(baseUrl2, '/api/super-admin/overview', {
      headers: { Authorization: `Bearer ${saLogin2.data.token}` },
    });
    assert.equal(ovRestart.status, 200);
    assert.ok(!ovRestart.data.shops.some((s: any) => s.id === alphaShopId), 'Deleted Mart must stay gone after restart');
    assert.ok(ovRestart.data.shops.some((s: any) => s.id === betaShopId), 'Surviving Mart must stay present after restart');

    const postRestartLogin = await jsonReq(baseUrl2, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ portal: 'shop', identifier: 'alpha_delete_owner', password: 'AlphaPass!123' }),
    });
    assert.equal(postRestartLogin.status, 401, 'Deleted Mart must reject login after server restart');

    const postRestartMe = await jsonReq(baseUrl2, '/api/auth/me', {
      headers: { Authorization: `Bearer ${alphaOwnerToken1}` },
    });
    assert.ok(postRestartMe.status === 401 || postRestartMe.status === 403, 'Old token must stay invalid after restart');

    const postRestartBetaLogin = await jsonReq(baseUrl2, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ portal: 'shop', identifier: 'beta_survive_owner', password: 'BetaPass!123' }),
    });
    assert.equal(postRestartBetaLogin.status, 200, 'Other Mart accounts remain 100% functional after restart');

    console.log('ALL THREE MODIFICATIONS VERIFICATION TESTS PASSED!');
  } finally {
    await stopServer(proc);
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
  process.exit(0);
}

main().catch((err) => {
  console.error('THREE MODIFICATIONS TEST FAILED:', err);
  process.exit(1);
});
