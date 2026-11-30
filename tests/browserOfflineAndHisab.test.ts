import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import { spawn, ChildProcess } from 'node:child_process';

const CHROMIUM_BIN = '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell';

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
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Server at ${baseUrl} failed to become healthy`);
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
    .eval<string>(`(document.body && document.body.innerText || '').slice(0, 600)`)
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

async function runTests() {
  assert.ok(fs.existsSync(CHROMIUM_BIN), `Chromium binary missing at ${CHROMIUM_BIN}`);

  const tempDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'waqas-browser-data-'));
  const tempProfileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'waqas-chrome-prof-'));
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;

  const serverProc = spawn('node', ['server.cjs'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      NODE_ENV: 'production',
      PORT: String(port),
      WAQAS_DATA_DIR: tempDataDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let chromeProc: ChildProcess | null = null;
  let cdp: CdpClient | null = null;

  try {
    await waitForHealth(baseUrl);

    // Seed Sugar 1kg product on server for offline sale verification
    const martLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ portal: 'shop', identifier: 'waqasmart', password: 'ShopOwner@123' }),
    });
    const martAuth: any = await martLoginRes.json();
    assert.equal(martLoginRes.status, 200, 'Mart owner seed login must succeed');
    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${martAuth.token}`,
    };

    const seedRes = await fetch(`${baseUrl}/api/store/sync`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        opId: 'OP-BROWSER-SEED-1',
        action: 'upsert_product',
        payload: {
          id: 'PRD-BROWSER-1',
          name: 'Sugar 1kg',
          barcode: '8999000111222',
          price: 180,
          costPrice: 150,
          stock: 15,
          category: 'GROCERY',
          image: '',
        },
      }),
    });
    assert.equal(seedRes.status, 200, 'Seed product upsert must succeed');

    // Launch real headless Chromium
    chromeProc = spawn(
      CHROMIUM_BIN,
      [
        '--headless',
        '--no-sandbox',
        '--disable-gpu',
        '--disable-dev-shm-usage',
        '--remote-debugging-port=0',
        `--user-data-dir=${tempProfileDir}`,
        'about:blank',
      ],
      { stdio: ['ignore', 'pipe', 'pipe'] }
    );

    const cdpPort = await waitForCdpPort(chromeProc);
    const targets: any[] = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const pageTarget = targets.find((t) => t.type === 'page');
    assert.ok(pageTarget?.webSocketDebuggerUrl, 'No initial browser page target');

    cdp = await CdpClient.connect(pageTarget.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });

    console.log('1. Loading app in real Chromium (Desktop 1440x900) & signing in...');
    await cdp.send('Page.navigate', { url: baseUrl });
    await waitForCondition(
      cdp,
      `Boolean(document.querySelector('[data-testid="select-mart-login"]'))`,
      'LoginGateway visible'
    );

    await cdp.eval(`document.querySelector('[data-testid="select-mart-login"]').click()`);
    await waitForCondition(
      cdp,
      `Boolean(document.querySelector('#mart-login-ident'))`,
      'Mart Login inputs visible'
    );
    await setInputValueReact(cdp, '#mart-login-ident', 'waqasmart');
    await setInputValueReact(cdp, '#mart-login-pass', 'ShopOwner@123');
    await cdp.eval(`document.querySelector('form button[type="submit"]').click()`);

    await waitForCondition(
      cdp,
      `document.body.innerText.includes('Daily Hisab') && document.body.innerText.includes('New Sale')`,
      'POS HomePage loaded'
    );

    console.log('2. Verifying Service Worker registration & precache in real Chromium...');
    await waitForCondition(
      cdp,
      `(async () => {
        if (!('serviceWorker' in navigator)) return false;
        const reg = await navigator.serviceWorker.getRegistration();
        if (!reg || !reg.active) return false;
        const keys = await caches.keys();
        return keys.length > 0;
      })()`,
      'Service Worker active + caches populated',
      20000
    );

    // Reload once so controller attaches cleanly
    await cdp.send('Page.reload', { ignoreCache: false });
    await waitForCondition(
      cdp,
      `Boolean(navigator.serviceWorker.controller) && document.body.innerText.includes('Daily Hisab')`,
      'Service Worker controlling page after reload'
    );

    const swDiagnostics = await cdp.eval<any>(`(async () => {
      const keys = await caches.keys();
      const cache = await caches.open(keys.find((k) => k.includes('precache')) || keys[0]);
      const reqs = await cache.keys();
      return {
        controllerScript: navigator.serviceWorker.controller?.scriptURL || null,
        cacheCount: reqs.length,
      };
    })()`);
    assert.ok(swDiagnostics.controllerScript?.endsWith('/sw.js'), 'Expected /sw.js controller');
    assert.ok(swDiagnostics.cacheCount >= 10, `Expected precached assets, got ${swDiagnostics.cacheCount}`);
    console.log(`   SW controlling: ${swDiagnostics.controllerScript} (${swDiagnostics.cacheCount} cached entries)`);

    console.log('3. Verifying Daily Hisab 11-column order on DESKTOP (1440x900) & Print Preview...');
    const expectedHeaders = [
      '1. DATE',
      '2. OPENING CASH',
      '3. DAILY SALE',
      '4. DAILY PURCHASE',
      '5. EXTRA INCOME',
      '6. CREDIT',
      '7. RECOVERY',
      '8. KITCHEN',
      '9. EXPENSES',
      '10. DETAILS',
      '11. CLOSING / REMAINING CASH',
    ];

    await waitForCondition(
      cdp,
      `Array.from(document.querySelectorAll('button')).some((b) => /Daily Hisab/i.test(b.textContent || ''))`,
      'Daily Hisab button rendered'
    );
    const openedHisab = await cdp.eval<boolean>(`(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const btn = btns.find((b) => /Daily Hisab/i.test(b.textContent || ''));
      if (!btn) return false;
      btn.click();
      return true;
    })()`);
    assert.ok(openedHisab, 'Expected Daily Hisab button on HomePage');

    await waitForCondition(
      cdp,
      `Boolean(document.querySelector('[data-testid="daily-hisab-table"]'))`,
      'Daily Hisab table visible'
    );

    const desktopHisab = await cdp.eval<any>(`(() => {
      const tbl = document.querySelector('[data-testid="daily-hisab-table"]');
      const ths = Array.from(tbl.querySelectorAll('thead th')).map((el) => el.innerText.trim().replace(/\\s+/g, ' '));
      const firstRowTds = Array.from(tbl.querySelectorAll('tbody tr:first-child td'));
      const firstColDate = firstRowTds[0]?.innerText.trim();
      const secondColOpeningVal = firstRowTds[1]?.querySelector('input')?.value;
      const tfootTds = Array.from(tbl.querySelectorAll('tfoot td')).map((el) => el.innerText.trim());
      return { ths, firstColDate, secondColOpeningVal, tfootTds };
    })()`);

    assert.deepEqual(desktopHisab.ths, expectedHeaders, 'Desktop Daily Hisab columns must match exact order 1..11');
    assert.match(desktopHisab.firstColDate, /^\d{2}\/\d{2}\/\d{4}$/, '1st column must hold DD/MM/YYYY date');
    assert.equal(desktopHisab.secondColOpeningVal, '25320', '2nd column must hold Opening Cash 25320');
    assert.equal(desktopHisab.tfootTds[0], 'TOTAL', 'Footer col 0 must be TOTAL');
    assert.equal(desktopHisab.tfootTds[1], '25,320', 'Footer col 1 must be 25,320 opening cash');

    // Open Print Preview Modal and verify its table header order too
    await cdp.eval(`(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const prevBtn = btns.find((b) => b.innerText.trim() === 'Preview');
      prevBtn?.click();
    })()`);
    await waitForCondition(
      cdp,
      `document.body.innerText.includes('Monthly Business Hisab Bill & Register')`,
      'Print Preview modal open'
    );
    const previewHeaders = await cdp.eval<string[]>(`(() => {
      const modalTables = Array.from(document.querySelectorAll('table')).filter(
        (t) => t.dataset.testid !== 'daily-hisab-table'
      );
      const tbl = modalTables[0];
      return tbl ? Array.from(tbl.querySelectorAll('thead th')).map((el) => el.innerText.trim()) : [];
    })()`);
    assert.deepEqual(previewHeaders, [
      'Date',
      'Opening Cash',
      'Daily Sale',
      'Daily Purchase',
      'Extra Income',
      'Credit',
      'Recovery',
      'Kitchen',
      'Expenses',
      'Details',
      'Closing / Remaining Cash',
    ]);
    // Close Preview modal
    await cdp.eval(`(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const closeBtn = btns.find((b) => /Close/i.test(b.innerText || ''));
      closeBtn?.click();
    })()`);

    console.log('4. Verifying Daily Hisab 11-column order & sticky scroll on MOBILE (390x844)...');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 390,
      height: 844,
      deviceScaleFactor: 2,
      mobile: true,
    });
    await new Promise((r) => setTimeout(r, 200));
    const mobileHisab = await cdp.eval<any>(`(() => {
      const tbl = document.querySelector('[data-testid="daily-hisab-table"]');
      const scrollBox = tbl.parentElement;
      const ths = Array.from(tbl.querySelectorAll('thead th')).map((el) => el.innerText.trim().replace(/\\s+/g, ' '));
      const firstThStyle = getComputedStyle(tbl.querySelector('thead th'));
      const firstRowTds = Array.from(tbl.querySelectorAll('tbody tr:first-child td'));
      return {
        ths,
        firstThPosition: firstThStyle.position,
        scrollWidth: scrollBox.scrollWidth,
        clientWidth: scrollBox.clientWidth,
        secondColOpeningVal: firstRowTds[1]?.querySelector('input')?.value,
      };
    })()`);
    assert.deepEqual(mobileHisab.ths, expectedHeaders, 'Mobile Daily Hisab columns must match exact order 1..11');
    assert.equal(mobileHisab.firstThPosition, 'sticky', '1. DATE header must stay sticky on mobile scroll');
    assert.ok(mobileHisab.scrollWidth > mobileHisab.clientWidth, 'Mobile table must horizontally scroll cleanly');
    assert.equal(mobileHisab.secondColOpeningVal, '25320', 'Mobile Opening Cash must preserve 25320');

    // Return to Desktop viewport and go back to HomePage
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.eval(`(document.querySelector('[data-testid="page-header-home-btn"]') || document.querySelector('[data-testid="page-header-back-btn"]'))?.click()`);
    await waitForCondition(cdp, `document.body.innerText.includes('New Sale')`, 'Back on HomePage');

    console.log('5. Switching browser COMPLETELY OFFLINE (Wi-Fi/Data OFF) & verifying instant boot...');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: true,
      latency: 0,
      downloadThroughput: 0,
      uploadThroughput: 0,
    });

    await cdp.send('Page.reload', { ignoreCache: false });
    await waitForCondition(
      cdp,
      `document.body.innerText.includes('New Sale') && document.body.innerText.includes('Daily Hisab')`,
      'Offline reload boots straight into POS HomePage'
    );
    const offlineText = await cdp.eval<string>(`document.body.innerText`);
    assert.ok(
      !offlineText.includes('Please wait while your application starts'),
      'Offline boot must NEVER show hosting cold-start wait screen'
    );

    console.log('6. Performing an offline POS sale & verifying IndexedDB persistence across tab close/reopen...');
    await cdp.eval(`(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const btn = btns.find((b) => /New Sale/i.test(b.innerText || ''));
      btn?.click();
    })()`);
    await waitForCondition(
      cdp,
      `Boolean(document.querySelector('input[placeholder="Scan or Enter Barcode..."]'))`,
      'New Sale workstation open offline'
    );

    await setInputValueReact(cdp, 'input[placeholder="Scan or Enter Barcode..."]', '8999000111222');
    await cdp.eval(`(() => {
      const inp = document.querySelector('input[placeholder="Scan or Enter Barcode..."]');
      inp.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    })()`);

    await waitForCondition(
      cdp,
      `document.body.innerText.includes('Sugar 1kg')`,
      'Scanned product added to offline cart'
    );

    await cdp.eval(`(() => {
      const btns = Array.from(document.querySelectorAll('button'));
      const saveBtn = btns.find((b) => /Save Invoice/i.test(b.innerText || ''));
      saveBtn?.click();
    })()`);

    await waitForCondition(
      cdp,
      `(async () => {
        const db = await new Promise((res, rej) => {
          const req = indexedDB.open('WAQAS_POS_OFFLINE_DB', 1);
          req.onsuccess = () => res(req.result);
          req.onerror = () => rej(req.error);
        });
        const tx = db.transaction(['offline_queue', 'shop_stores'], 'readonly');
        const q = await new Promise((r) => { const rq = tx.objectStore('offline_queue').getAll(); rq.onsuccess = () => r(rq.result); });
        const stores = await new Promise((r) => { const rq = tx.objectStore('shop_stores').getAll(); rq.onsuccess = () => r(rq.result); });
        db.close();
        const shop = stores.find((s) => s.products && s.products.some((p) => p.id === 'PRD-BROWSER-1'));
        const sugar = shop?.products?.find((p) => p.id === 'PRD-BROWSER-1');
        return Array.isArray(q) && q.some((x) => x.action === 'create_sale') && sugar?.stock === 14;
      })()`,
      'Offline sale queued in IndexedDB & stock deducted (15 -> 14)'
    );

    // Close existing browser tab & open a brand-new tab while STILL OFFLINE
    const { targetId: newTargetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    await cdp.send('Target.closeTarget', { targetId: pageTarget.id });
    cdp.close();

    const newTargets: any[] = await (await fetch(`http://127.0.0.1:${cdpPort}/json/list`)).json();
    const reopenedTarget = newTargets.find((t) => t.id === newTargetId);
    assert.ok(reopenedTarget?.webSocketDebuggerUrl, 'Reopened browser tab target missing');

    cdp = await CdpClient.connect(reopenedTarget.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: true,
      latency: 0,
      downloadThroughput: 0,
      uploadThroughput: 0,
    });

    await cdp.send('Page.navigate', { url: baseUrl });
    await waitForCondition(
      cdp,
      `document.body.innerText.includes('New Sale') && !document.body.innerText.includes('Please wait while your application starts')`,
      'Reopened fresh tab boots offline without loading screen'
    );

    const persistedOfflineState = await cdp.eval<any>(`(async () => {
      const db = await new Promise((res, rej) => {
        const req = indexedDB.open('WAQAS_POS_OFFLINE_DB', 1);
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
      });
      const tx = db.transaction(['offline_queue', 'shop_stores'], 'readonly');
      const q = await new Promise((r) => { const rq = tx.objectStore('offline_queue').getAll(); rq.onsuccess = () => r(rq.result); });
      const stores = await new Promise((r) => { const rq = tx.objectStore('shop_stores').getAll(); rq.onsuccess = () => r(rq.result); });
      db.close();
      const shop = stores.find((s) => s.products && s.products.some((p) => p.id === 'PRD-BROWSER-1'));
      const sugar = shop?.products?.find((p) => p.id === 'PRD-BROWSER-1');
      return {
        queueLen: q.length,
        sugarStock: sugar?.stock,
        txCount: shop?.transactions?.length || 0,
      };
    })()`);

    assert.ok(persistedOfflineState.queueLen >= 1, 'Offline queue must persist after closing & reopening tab');
    assert.equal(persistedOfflineState.sugarStock, 14, 'Deducted stock (14) must persist after reopen');
    assert.ok(persistedOfflineState.txCount >= 1, 'Offline sale transaction must persist after reopen');

    console.log('7. Restoring internet connection & verifying duplicate-free server synchronization...');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    await cdp.eval(`window.dispatchEvent(new Event('online'))`);

    await waitForCondition(
      cdp,
      `(async () => {
        const db = await new Promise((res, rej) => {
          const req = indexedDB.open('WAQAS_POS_OFFLINE_DB', 1);
          req.onsuccess = () => res(req.result);
          req.onerror = () => rej(req.error);
        });
        const tx = db.transaction(['offline_queue'], 'readonly');
        const q = await new Promise((r) => { const rq = tx.objectStore('offline_queue').getAll(); rq.onsuccess = () => r(rq.result); });
        db.close();
        return Array.isArray(q) && q.length === 0;
      })()`,
      'Offline queue flushed cleanly when online',
      20000
    );

    const serverStateRes = await fetch(`${baseUrl}/api/store/state`, { headers: authHeaders });
    const serverState: any = await serverStateRes.json();
    const serverSugar = (serverState.store?.products || []).find((p: any) => p.id === 'PRD-BROWSER-1');
    assert.equal(serverSugar?.stock, 14, 'Server stock must be strictly 14 (zero duplicate sync)');
    assert.equal(
      (serverState.store?.transactions || []).length,
      1,
      'Server must record the offline invoice strictly once'
    );

    console.log('ALL REAL CHROMIUM MOBILE/DESKTOP & OFFLINE PWA TESTS PASSED!');
  } finally {
    if (cdp) cdp.close();
    if (chromeProc) chromeProc.kill('SIGKILL');
    serverProc.kill('SIGTERM');
    await new Promise((r) => setTimeout(r, 300));
    fs.rmSync(tempDataDir, { recursive: true, force: true });
    fs.rmSync(tempProfileDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('REAL CHROMIUM TEST FAILED:', err);
  process.exit(1);
});
