import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, ChildProcess } from 'node:child_process';
import { APP_BUILD_ID } from '../src/version.ts';

const CHROMIUM_BIN = '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';
const TEST_SA_GMAIL = 'e2e-prod-sa@gmail.com';
const TEST_SA_PASS = 'ProdE2ESuper#2026';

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
      if (res.ok) return (await res.json()) as any;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Server at ${baseUrl} failed to become healthy within ${timeoutMs}ms`);
}

async function stopChild(proc: ChildProcess | null) {
  if (!proc || proc.killed || proc.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    const killTree = (sig: NodeJS.Signals) => {
      try {
        if (proc.pid) {
          process.kill(-proc.pid, sig);
        }
      } catch {
        try {
          proc.kill(sig);
        } catch {}
      }
    };
    const timer = setTimeout(() => {
      killTree('SIGKILL');
      resolve();
    }, 3000);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    killTree('SIGTERM');
  });
}

async function waitForCdpPort(proc: ChildProcess, timeoutMs = 15000): Promise<number> {
  return await new Promise((resolve, reject) => {
    let buf = '';
    const timer = setTimeout(() => {
      reject(new Error(`Chromium CDP did not start in ${timeoutMs}ms. Output:\n${buf}`));
    }, timeoutMs);

    const onData = (chunk: Buffer) => {
      buf += chunk.toString('utf8');
      const m = buf.match(/DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//);
      if (m) {
        clearTimeout(timer);
        resolve(Number(m[1]));
      }
    };

    proc.stderr?.on('data', onData);
    proc.stdout?.on('data', onData);
    proc.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`Chromium exited early (${code}):\n${buf}`));
    });
  });
}

class CdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject } = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error) {
          reject(new Error(`CDP ${msg.error.code}: ${msg.error.message}`));
        } else {
          resolve(msg.result);
        }
      }
    });
  }

  static async connect(wsUrl: string): Promise<CdpClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true });
      ws.addEventListener('error', (e: any) => reject(new Error(e?.message || 'WS connect error')), {
        once: true,
      });
    });
    return new CdpClient(ws);
  }

  send(method: string, params: Record<string, any> = {}): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval<T = any>(expression: string): Promise<T> {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        `Browser JS error: ${res.exceptionDetails.text || ''} ${
          res.exceptionDetails.exception?.description || ''
        }`
      );
    }
    return res.result?.value as T;
  }

  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

async function waitForCondition(
  cdp: CdpClient,
  jsPredicate: string,
  label: string,
  timeoutMs = 15000
) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const ok = await cdp.eval<boolean>(jsPredicate);
      if (ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 150));
  }
  const bodySnippet = await cdp
    .eval<string>(`(document.body && document.body.innerText || '').slice(0, 700)`)
    .catch(() => '');
  throw new Error(`Timed out waiting for [${label}]. Body snippet:\n${bodySnippet}`);
}

async function setInputValueReact(cdp: CdpClient, selector: string, value: string) {
  const ok = await cdp.eval<boolean>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    setter.call(el, ${JSON.stringify(value)});
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  })()`);
  assert.ok(ok, `Input ${selector} not found`);
}

async function clickSelector(cdp: CdpClient, selector: string) {
  const ok = await cdp.eval<boolean>(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return false;
    el.click();
    return true;
  })()`);
  assert.ok(ok, `Selector ${selector} not found`);
}

async function clickButtonByText(cdp: CdpClient, textMatch: string) {
  const ok = await cdp.eval<boolean>(`(() => {
    const btns = Array.from(document.querySelectorAll('button'));
    const target = btns.find((b) => (b.innerText || '').includes(${JSON.stringify(textMatch)}) && !b.disabled);
    if (!target) return false;
    target.click();
    return true;
  })()`);
  assert.ok(ok, `Button containing "${textMatch}" not found`);
}

async function runTests() {
  assert.ok(fs.existsSync(CHROMIUM_BIN), `Chromium binary missing at ${CHROMIUM_BIN}`);
  assert.ok(fs.existsSync(path.resolve(process.cwd(), 'dist/index.html')), 'dist/index.html missing');
  assert.ok(fs.existsSync(path.resolve(process.cwd(), 'dist/sw.js')), 'dist/sw.js missing');
  assert.ok(fs.existsSync(path.resolve(process.cwd(), 'server.cjs')), 'server.cjs missing');

  const saSalt = crypto.randomBytes(16).toString('hex');
  const saHash =
    'scrypt:' + crypto.scryptSync(TEST_SA_PASS, saSalt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');

  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'waqas-prod-e2e-data-'));
  const tempProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'waqas-prod-e2e-prof-'));
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  let serverProc: ChildProcess | null = null;
  let chromeProc: ChildProcess | null = null;
  let cdp: CdpClient | null = null;
  let npmStartProc: ChildProcess | null = null;
  let npmStartDataDir = '';

  const startServerCjs = async () => {
    const envCopy = { ...process.env };
    delete envCopy.SESSION_SECRET; // verify persistent internalSessionSecret works without explicit env
    const proc = spawn('node', ['server.cjs'], {
      cwd: process.cwd(),
      detached: true,
      env: {
        ...envCopy,
        NODE_ENV: 'production',
        PORT: String(port),
        APP_URL: baseUrl,
        WAQAS_DATA_DIR: tempDataDir,
        SUPER_ADMIN_EMAIL: TEST_SA_GMAIL,
        SUPER_ADMIN_PASSWORD_SALT: saSalt,
        SUPER_ADMIN_PASSWORD_HASH: saHash,
      },
      stdio: 'pipe',
    });
    let logs = '';
    proc.stdout?.on('data', (d) => (logs += d.toString()));
    proc.stderr?.on('data', (d) => (logs += d.toString()));
    serverProc = proc;
    const health = await waitForHealth(baseUrl);
    return { proc, health, getLogs: () => logs };
  };

  try {
    console.log('1. Starting production bundle (NODE_ENV=production node server.cjs)...');
    const srv1 = await startServerCjs();
    assert.equal(srv1.health.status, 'healthy');
    assert.equal(srv1.health.buildId, APP_BUILD_ID);

    const htmlRes = await fetch(baseUrl);
    assert.equal(htmlRes.status, 200);
    const htmlBody = await htmlRes.text();
    assert.ok(!htmlBody.includes('/@vite/client'), 'Production server must serve dist/index.html, not Vite dev HTML');

    const manifestRes = await fetch(`${baseUrl}/manifest.webmanifest`);
    assert.equal(manifestRes.status, 200);
    const manifestJson = (await manifestRes.json()) as any;
    assert.equal(manifestJson.short_name, 'WAQAS MART');

    const swRes = await fetch(`${baseUrl}/sw.js`);
    assert.equal(swRes.status, 200);
    const swText = await swRes.text();
    assert.ok(swText.includes('precacheAndRoute'), 'dist/sw.js must be Workbox precache SW');
    assert.ok(swText.includes('sw-offline-shield'), 'dist/sw.js must import sw-offline-shield.js');
    assert.ok(!swText.includes('waqas-mart-cache-v20'), 'Legacy sw.js must not overwrite dist/sw.js');
    console.log('   ✓ Production static dist/, manifest.webmanifest, and Workbox sw.js verified');

    console.log('2. Launching headless Chromium for full browser Super Admin -> Create Mart -> Mart Login E2E...');
    chromeProc = spawn(
      CHROMIUM_BIN,
      [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        '--remote-debugging-port=0',
        `--user-data-dir=${tempProfileDir}`,
        '--window-size=1440,900',
        'about:blank',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );
    const cdpPort = await waitForCdpPort(chromeProc);
    const targetsRes = await fetch(`http://127.0.0.1:${cdpPort}/json/list`);
    const targets = (await targetsRes.json()) as any[];
    const pageTarget = targets.find((t) => t.type === 'page') || targets[0];
    assert.ok(pageTarget?.webSocketDebuggerUrl, 'Missing Chromium page WebSocket URL');
    cdp = await CdpClient.connect(pageTarget.webSocketDebuggerUrl);

    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    await cdp.send('Page.navigate', { url: baseUrl });
    await waitForCondition(
      cdp,
      `Boolean(document.querySelector('[data-testid="select-super-admin-login"]'))`,
      'Login portal visible'
    );

    // Wait for SW ready & controlling
    await waitForCondition(
      cdp,
      `navigator.serviceWorker.ready.then(async (reg) => Boolean(reg && reg.active && (await caches.keys()).length > 0))`,
      'Workbox Service Worker active & cached'
    );

    console.log('3. Signing in to Super Admin in browser UI...');
    await clickSelector(cdp, '[data-testid="select-super-admin-login"]');
    await waitForCondition(cdp, `Boolean(document.querySelector('#sa-login-gmail'))`, 'Super Admin login inputs');
    await setInputValueReact(cdp, '#sa-login-gmail', TEST_SA_GMAIL);
    await setInputValueReact(cdp, '#sa-login-pass', TEST_SA_PASS);
    await clickButtonByText(cdp, 'Login');

    await waitForCondition(
      cdp,
      `(document.body.innerText || '').includes('Mart Subscription Dashboard')`,
      'Super Admin Dashboard loaded'
    );
    const hasOverviewErr = await cdp.eval<boolean>(
      `Boolean(document.querySelector('[data-testid="super-admin-overview-error"]'))`
    );
    assert.equal(hasOverviewErr, false, 'Super Admin overview must load cleanly with no error banner');

    console.log('4. Creating a new Mart account via Mart Accounts -> Create Mart Account...');
    await clickSelector(cdp, '[data-testid="super-admin-action-mart-details"]');
    await waitForCondition(
      cdp,
      `(document.body.innerText || '').includes('Create Mart Account')`,
      'Mart Accounts tab Create Mart Account button'
    );
    await clickButtonByText(cdp, 'Create Mart Account');
    await waitForCondition(
      cdp,
      `Boolean(document.querySelector('#create-mart-name'))`,
      'Create New Mart modal visible'
    );

    const newMartName = 'E2E PROD MART';
    const newOwnerName = 'Tariq Mahmood';
    const newUsername = 'e2eprodmart';
    const newPassword = 'ProdMart@2026';

    await setInputValueReact(cdp, '#create-mart-name', newMartName);
    await setInputValueReact(cdp, '#create-owner-name', newOwnerName);
    await setInputValueReact(cdp, '#create-shop-username', newUsername);
    await setInputValueReact(cdp, '#create-shop-password', newPassword);
    await setInputValueReact(cdp, '#create-confirm-password', newPassword);

    await clickButtonByText(cdp, 'Review Subscription & Confirm');
    await waitForCondition(
      cdp,
      `(document.body.innerText || '').includes('Confirm & Create Mart')`,
      'Create Mart review confirmation screen'
    );
    await clickButtonByText(cdp, 'Confirm & Create Mart');

    await waitForCondition(
      cdp,
      `(document.body.innerText || '').includes('Mart Account Saved Successfully!')`,
      'Created Mart summary banner'
    );

    const createdShopId = await cdp.eval<string>(`(() => {
      const m = (document.body.innerText || '').match(/Generated Shop ID\\s+([A-Z0-9-]+)/i);
      return m ? m[1] : '';
    })()`);
    assert.match(createdShopId, /^SHOP-WM-\d+$/, `Expected generated SHOP-WM-XXX ID, got "${createdShopId}"`);

    const appearsInTable = await cdp.eval<boolean>(
      `(document.body.innerText || '').includes(${JSON.stringify(createdShopId)}) && (document.body.innerText || '').includes(${JSON.stringify(newMartName)})`
    );
    assert.ok(appearsInTable, `Generated Mart ${createdShopId} must appear in Super Admin table`);
    console.log(`   ✓ Created Mart ${createdShopId} (${newMartName}) visible in Super Admin`);

    console.log('5. Restarting production server.cjs (without SESSION_SECRET) and reloading Chromium...');
    await stopChild(serverProc);
    serverProc = null;
    await startServerCjs();

    await cdp.send('Page.reload', { ignoreCache: true });
    await waitForCondition(
      cdp,
      `(document.body.innerText || '').includes('Mart Subscription Dashboard')`,
      'Super Admin session persisted after server restart'
    );
    const hasOverviewErrAfterRestart = await cdp.eval<boolean>(
      `Boolean(document.querySelector('[data-testid="super-admin-overview-error"]'))`
    );
    assert.equal(hasOverviewErrAfterRestart, false, 'Super Admin overview must remain error-free after restart');

    await clickSelector(cdp, '[data-testid="super-admin-action-mart-details"]');
    await waitForCondition(
      cdp,
      `(document.body.innerText || '').includes(${JSON.stringify(createdShopId)})`,
      'Generated Mart ID persisted across server restart'
    );
    console.log(`   ✓ Super Admin session and ${createdShopId} persisted cleanly after restart`);

    console.log(`6. Signing out and testing Mart Login with generated Mart ID (${createdShopId})...`);
    await clickSelector(cdp, '[data-testid="super-admin-header-signout"]');
    await waitForCondition(
      cdp,
      `Boolean(document.querySelector('[data-testid="select-mart-login"]'))`,
      'Returned to Select Login Portal'
    );

    await clickSelector(cdp, '[data-testid="select-mart-login"]');
    await waitForCondition(cdp, `Boolean(document.querySelector('#mart-login-ident'))`, 'Mart Login screen');
    await setInputValueReact(cdp, '#mart-login-ident', createdShopId);
    await setInputValueReact(cdp, '#mart-login-pass', newPassword);
    await clickButtonByText(cdp, 'Login');

    await waitForCondition(
      cdp,
      `(document.body.innerText || '').includes(${JSON.stringify(newMartName)}) && (document.body.innerText || '').includes('New Sale')`,
      'Isolated POS loaded after Mart Login via Mart ID'
    );
    console.log(`   ✓ Mart Login via generated Mart ID (${createdShopId}) opened isolated POS for ${newMartName}`);

    console.log(`7. Signing out via UI Sign Out and testing Mart Login with username (${newUsername})...`);
    await clickButtonByText(cdp, 'Sign Out');
    await waitForCondition(
      cdp,
      `Boolean(document.querySelector('[data-testid="select-mart-login"]'))`,
      'Login portal after sign out'
    );
    await clickSelector(cdp, '[data-testid="select-mart-login"]');
    await waitForCondition(cdp, `Boolean(document.querySelector('#mart-login-ident'))`, 'Mart Login screen #2');
    await setInputValueReact(cdp, '#mart-login-ident', newUsername);
    await setInputValueReact(cdp, '#mart-login-pass', newPassword);
    await clickButtonByText(cdp, 'Login');

    await waitForCondition(
      cdp,
      `(document.body.innerText || '').includes(${JSON.stringify(newMartName)}) && (document.body.innerText || '').includes('New Sale')`,
      'Isolated POS loaded after Mart Login via username'
    );

    const swStats = await cdp.eval<{ controlling: boolean; entries: number }>(`(async () => {
      const reg = await navigator.serviceWorker.ready;
      const keys = await caches.keys();
      let entries = 0;
      for (const k of keys) {
        const c = await caches.open(k);
        entries += (await c.keys()).length;
      }
      return { controlling: Boolean(navigator.serviceWorker.controller || reg?.active), entries };
    })()`);
    assert.ok(swStats.controlling, 'Service Worker must control the production page');
    assert.ok(swStats.entries >= 30, `Expected >= 30 cached PWA entries, got ${swStats.entries}`);
    console.log(`   ✓ Mart Login via username (${newUsername}) passed; SW active (${swStats.entries} cached entries)`);

    console.log('7b. Testing Mobile Viewport (390x844) Super Admin Create Mart validation & Mart Login...');
    await clickButtonByText(cdp, 'Sign Out');
    await waitForCondition(
      cdp,
      `Boolean(document.querySelector('[data-testid="select-super-admin-login"]'))`,
      'Returned to portal before mobile test'
    );
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await clickSelector(cdp, '[data-testid="select-super-admin-login"]');
    await waitForCondition(cdp, `Boolean(document.querySelector('#sa-login-gmail'))`, 'Mobile SA login');
    await setInputValueReact(cdp, '#sa-login-gmail', TEST_SA_GMAIL);
    await setInputValueReact(cdp, '#sa-login-pass', TEST_SA_PASS);
    await clickButtonByText(cdp, 'Login');
    await waitForCondition(
      cdp,
      `(document.body.innerText || '').includes('Mart Subscription Dashboard')`,
      'Mobile SA Dashboard loaded'
    );
    await clickSelector(cdp, '[data-testid="super-admin-action-mart-details"]');
    await waitForCondition(
      cdp,
      `(document.body.innerText || '').includes('Create Mart Account')`,
      'Mobile Mart Accounts tab'
    );
    await clickButtonByText(cdp, 'Create Mart Account');
    await waitForCondition(cdp, `Boolean(document.querySelector('#create-mart-name'))`, 'Mobile Create Mart modal');

    // Submit empty form on mobile to verify custom validation alert displays visibly (no silent native block)
    await clickButtonByText(cdp, 'Review Subscription & Confirm');
    await waitForCondition(
      cdp,
      `Boolean(document.querySelector('[data-testid="create-mart-error"]'))`,
      'Mobile Create Mart inline validation alert visible'
    );

    const mobileMartName = 'MOBILE E2E MART';
    const mobileUsername = 'mobilee2emart';
    const mobilePass = 'MobProd@2026';
    await setInputValueReact(cdp, '#create-mart-name', mobileMartName);
    await setInputValueReact(cdp, '#create-owner-name', 'Zainab Bibi');
    await setInputValueReact(cdp, '#create-shop-username', mobileUsername);
    await setInputValueReact(cdp, '#create-shop-password', mobilePass);
    await setInputValueReact(cdp, '#create-confirm-password', mobilePass);
    await clickButtonByText(cdp, 'Review Subscription & Confirm');
    await waitForCondition(
      cdp,
      `(document.body.innerText || '').includes('Confirm & Create Mart')`,
      'Mobile Create Mart confirmation step'
    );
    await clickButtonByText(cdp, 'Confirm & Create Mart');
    await waitForCondition(
      cdp,
      `(document.body.innerText || '').includes('Mart Account Saved Successfully!')`,
      'Mobile Created Mart banner visible'
    );
    const mobileCreatedShopId = await cdp.eval<string>(`(() => {
      const m = (document.body.innerText || '').match(/Generated Shop ID\\s+([A-Z0-9-]+)/i);
      return m ? m[1] : '';
    })()`);
    assert.match(mobileCreatedShopId, /^SHOP-WM-\d+$/, `Expected mobile SHOP-WM-XXX, got "${mobileCreatedShopId}"`);
    assert.notEqual(mobileCreatedShopId, createdShopId, 'Second Mart must receive a new unique SHOP-WM-XXX ID');

    await clickSelector(cdp, '[data-testid="super-admin-header-signout"]');
    await waitForCondition(
      cdp,
      `Boolean(document.querySelector('[data-testid="select-mart-login"]'))`,
      'Mobile portal after SA sign out'
    );
    await clickSelector(cdp, '[data-testid="select-mart-login"]');
    await waitForCondition(cdp, `Boolean(document.querySelector('#mart-login-ident'))`, 'Mobile Mart Login');
    await setInputValueReact(cdp, '#mart-login-ident', mobileCreatedShopId);
    await setInputValueReact(cdp, '#mart-login-pass', mobilePass);
    await clickButtonByText(cdp, 'Login');
    await waitForCondition(
      cdp,
      `(document.body.innerText || '').includes(${JSON.stringify(mobileMartName)}) && (document.body.innerText || '').includes('New Sale')`,
      'Mobile Isolated POS loaded after Mart Login'
    );
    console.log(`   ✓ Mobile (390x844) validation, Create Mart (${mobileCreatedShopId}), and Mart Login passed`);

    console.log('8. Verifying `npm start` serves /dist even when NODE_ENV=development is leaked...');
    const npmPort = await getFreePort();
    const npmBase = `http://127.0.0.1:${npmPort}`;
    npmStartDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'waqas-npm-start-data-'));
    const npmEnv = { ...process.env };
    delete npmEnv.SESSION_SECRET;
    npmStartProc = spawn('npm', ['start'], {
      cwd: process.cwd(),
      detached: true,
      env: {
        ...npmEnv,
        NODE_ENV: 'development',
        PORT: String(npmPort),
        APP_URL: npmBase,
        WAQAS_DATA_DIR: npmStartDataDir,
        SUPER_ADMIN_EMAIL: TEST_SA_GMAIL,
        SUPER_ADMIN_PASSWORD_SALT: saSalt,
        SUPER_ADMIN_PASSWORD_HASH: saHash,
      },
      stdio: 'pipe',
    });
    const npmHealth = await waitForHealth(npmBase);
    assert.equal(npmHealth.buildId, APP_BUILD_ID);
    const npmHtml = await (await fetch(npmBase)).text();
    assert.ok(!npmHtml.includes('/@vite/client'), 'npm start must serve built dist/index.html even if NODE_ENV=development');
    const npmSw = await (await fetch(`${npmBase}/sw.js`)).text();
    assert.ok(npmSw.includes('precacheAndRoute'), 'npm start must serve Workbox dist/sw.js');

    // Verify Super Admin Create Mart + Mart Login API on npm start server
    const saLoginRes = await fetch(`${npmBase}/api/auth/super-admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ gmail: TEST_SA_GMAIL, password: TEST_SA_PASS }),
    });
    const saLoginJson = (await saLoginRes.json()) as any;
    assert.equal(saLoginRes.status, 200);
    assert.ok(saLoginJson.token);

    const createRes = await fetch(`${npmBase}/api/super-admin/shops`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${saLoginJson.token}`,
      },
      body: JSON.stringify({
        shopName: 'NPM START MART',
        ownerName: 'Bilal Ahmad',
        username: 'npmstartmart',
        password: 'NpmStart@2026',
        confirmPassword: 'NpmStart@2026',
        plan: '1_month',
        agreedPrice: 1500,
        discountType: 'fixed',
        discountValue: 0,
        discount: 0,
        amountPaid: 1500,
        paymentMethod: 'Cash',
        status: 'active',
      }),
    });
    const createJson = (await createRes.json()) as any;
    assert.equal(createRes.status, 200);
    assert.match(createJson.shopId, /^SHOP-WM-\d+$/);

    const martLoginRes = await fetch(`${npmBase}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        portal: 'shop',
        identifier: createJson.shopId,
        password: 'NpmStart@2026',
      }),
    });
    const martLoginJson = (await martLoginRes.json()) as any;
    assert.equal(martLoginRes.status, 200);
    assert.equal(martLoginJson.user?.shopId, createJson.shopId);
    assert.equal(martLoginJson.shop?.id, createJson.shopId);
    console.log(`   ✓ npm start verified: served dist/index.html + created & logged in ${createJson.shopId}`);

    console.log('\nALL PRODUCTION DEPLOYMENT E2E TESTS PASSED!');
  } finally {
    if (cdp) cdp.close();
    await stopChild(chromeProc);
    await stopChild(serverProc);
    await stopChild(npmStartProc);
    try {
      fs.rmSync(tempDataDir, { recursive: true, force: true });
    } catch {}
    try {
      fs.rmSync(tempProfileDir, { recursive: true, force: true });
    } catch {}
    if (npmStartDataDir) {
      try {
        fs.rmSync(npmStartDataDir, { recursive: true, force: true });
      } catch {}
    }
  }
}

runTests().catch((err) => {
  console.error('PRODUCTION E2E TEST FAILED:', err);
  process.exit(1);
});
