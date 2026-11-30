import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, ChildProcess } from 'node:child_process';
import {
  addCalendarMonths,
  computeDiscountAndTotals,
} from '../src/utils/subscriptionHelpers.ts';

let BASE_URL = 'http://127.0.0.1:0';
const TEST_SA_GMAIL = 'test-sub-sa@gmail.com';
const TEST_SA_PASS = 'TestSubAdmin#2026';

async function getFreePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const srv = http.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address() as { port: number };
      srv.close((err) => (err ? reject(err) : resolve(addr.port)));
    });
  });
}

async function jsonReq(
  urlPath: string,
  options: RequestInit & { headers?: Record<string, string> } = {}
) {
  const res = await fetch(`${BASE_URL}${urlPath}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {}
  return { status: res.status, ok: res.ok, data, text };
}

async function waitForHealth(timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Test server did not become healthy within timeout');
}

function runCalendarAndMathUnitTests() {
  console.log('0. Verifying calendar-month math (leap year & month-end edge cases) & discount helpers...');
  // Leap year Jan 31, 2024 + 1 month => Feb 29, 2024
  const leapFeb = addCalendarMonths(Date.parse('2024-01-31T10:15:00.000Z'), 1);
  assert.equal(new Date(leapFeb).toISOString(), '2024-02-29T10:15:00.000Z');

  // Non-leap year Jan 31, 2025 + 1 month => Feb 28, 2025
  const nonLeapFeb = addCalendarMonths(Date.parse('2025-01-31T10:15:00.000Z'), 1);
  assert.equal(new Date(nonLeapFeb).toISOString(), '2025-02-28T10:15:00.000Z');

  // Leap day Feb 29, 2024 + 12 months => Feb 28, 2025
  const leapToNextYear = addCalendarMonths(Date.parse('2024-02-29T08:00:00.000Z'), 12);
  assert.equal(new Date(leapToNextYear).toISOString(), '2025-02-28T08:00:00.000Z');

  // 8 months package calculation across year boundary (Jul 31, 2026 + 8 months => Mar 31, 2027)
  const eightMonths = addCalendarMonths(Date.parse('2026-07-31T12:00:00.000Z'), 8);
  assert.equal(new Date(eightMonths).toISOString(), '2027-03-31T12:00:00.000Z');

  // Fixed & percent discount math
  const pct = computeDiscountAndTotals({
    originalPrice: 15000,
    discountType: 'percent',
    discountValue: 10,
    amountPaid: 5000,
  });
  assert.equal(pct.discountAmount, 1500);
  assert.equal(pct.finalAmount, 13500);
  assert.equal(pct.remainingBalance, 8500);
  assert.equal(pct.paymentStatus, 'Partially Paid');

  const fixed = computeDiscountAndTotals({
    originalPrice: 2000,
    discountType: 'fixed',
    discountValue: 500,
    amountPaid: 1500,
  });
  assert.equal(fixed.finalAmount, 1500);
  assert.equal(fixed.remainingBalance, 0);
  assert.equal(fixed.paymentStatus, 'Paid');
}

async function runTests() {
  runCalendarAndMathUnitTests();

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'waqas-pos-sub-test-'));
  const testPort = await getFreePort();
  BASE_URL = `http://127.0.0.1:${testPort}`;

  const saSalt = crypto.randomBytes(16).toString('hex');
  const saHash =
    'scrypt:' + crypto.scryptSync(TEST_SA_PASS, saSalt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');

  let serverProc: ChildProcess | null = null;
  try {
    serverProc = spawn('node', ['server.ts'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: 'production',
        PORT: String(testPort),
        APP_URL: BASE_URL,
        WAQAS_DATA_DIR: tempDir,
        SUPER_ADMIN_EMAIL: TEST_SA_GMAIL,
        SUPER_ADMIN_PASSWORD_SALT: saSalt,
        SUPER_ADMIN_PASSWORD_HASH: saHash,
      },
      stdio: 'pipe',
    });
    await waitForHealth();

    console.log('1. Authenticating as Super Admin...');
    const saLogin = await jsonReq('/api/auth/super-admin/login', {
      method: 'POST',
      body: JSON.stringify({ gmail: TEST_SA_GMAIL, password: TEST_SA_PASS }),
    });
    assert.equal(saLogin.status, 200);
    const saHeaders = { Authorization: `Bearer ${saLogin.data.token}` };

    console.log('2. Testing all 9 Subscription Packages & Global Pricing Settings + RBAC...');
    const unauthPricing = await jsonReq('/api/super-admin/pricing', {
      method: 'PUT',
      body: JSON.stringify({ oneDay: 500 }),
    });
    assert.equal(unauthPricing.status, 401);

    const pkgListRes = await jsonReq('/api/super-admin/packages', { headers: saHeaders });
    assert.equal(pkgListRes.status, 200);
    const planKeys = (pkgListRes.data.packages || []).map((p: any) => p.planKey);
    for (const expectedKey of [
      'hourly',
      '1_day',
      '7_days',
      '1_month',
      '3_months',
      '6_months',
      '8_months',
      '12_months',
      'lifetime',
    ]) {
      assert.ok(planKeys.includes(expectedKey), `Missing package ${expectedKey}`);
    }

    // Edit package (8_months price -> 11500 PKR)
    const editPkgRes = await jsonReq('/api/super-admin/packages', {
      method: 'PUT',
      headers: saHeaders,
      body: JSON.stringify({
        packages: [{ planKey: '8_months', name: '8 Months Gold', defaultPrice: 11500 }],
      }),
    });
    assert.equal(editPkgRes.status, 200);
    assert.equal(editPkgRes.data.defaultPricing.eightMonths, 11500);

    const initialPricing = await jsonReq('/api/super-admin/pricing', { headers: saHeaders });
    assert.equal(initialPricing.status, 200);
    assert.equal(initialPricing.data.defaultPricing.oneDay, 200);
    assert.equal(initialPricing.data.defaultPricing.sevenDays, 1000);
    assert.equal(initialPricing.data.defaultPricing.hourlyRate, 50);
    assert.equal(initialPricing.data.defaultPricing.eightMonths, 11500);
    assert.equal(initialPricing.data.defaultPricing.lifetime, 25000);

    console.log('3. Creating Marts across 1_day, 7_days, 8_months (percent discount), hourly, and lifetime...');
    const mart1Day = await jsonReq('/api/super-admin/shops', {
      method: 'POST',
      headers: saHeaders,
      body: JSON.stringify({
        shopName: 'One Day Mart',
        ownerName: 'Bilal',
        username: 'onedaymart',
        password: 'Password@1',
        confirmPassword: 'Password@1',
        plan: '1_day',
        agreedPrice: 200,
        discount: 0,
        amountPaid: 200,
        paymentMethod: 'Cash',
      }),
    });
    assert.equal(mart1Day.status, 200, JSON.stringify(mart1Day.data));
    assert.equal(mart1Day.data.shop.plan, '1_day');
    assert.ok(mart1Day.data.shop.userId, 'Permanent User ID must be assigned');
    const dur1Day = Date.parse(mart1Day.data.shop.expiryAt) - Date.parse(mart1Day.data.shop.activationAt);
    assert.ok(Math.abs(dur1Day - 24 * 60 * 60 * 1000) < 5000, '1_day plan must expire in exact 24 hours');

    const mart8Months = await jsonReq('/api/super-admin/shops', {
      method: 'POST',
      headers: saHeaders,
      body: JSON.stringify({
        shopName: 'Eight Months Mart',
        ownerName: 'Tariq',
        username: 'eightmonthsmart',
        password: 'Password@1',
        confirmPassword: 'Password@1',
        plan: '8_months',
        agreedPrice: 11500,
        discountType: 'percent',
        discountValue: 10,
        amountPaid: 5000,
        paymentMethod: 'Easypaisa',
      }),
    });
    assert.equal(mart8Months.status, 200, JSON.stringify(mart8Months.data));
    assert.equal(mart8Months.data.shop.plan, '8_months');
    assert.equal(mart8Months.data.shop.discountType, 'percent');
    assert.equal(mart8Months.data.shop.discountValue, 10);
    assert.equal(mart8Months.data.shop.discount, 1150);
    assert.equal(mart8Months.data.shop.finalPrice, 10350);
    assert.equal(mart8Months.data.shop.remainingBalance, 5350);
    assert.equal(mart8Months.data.shop.paymentStatus, 'Partially Paid');

    // Verify 7_days expiry calculation too
    const mart7Days = await jsonReq('/api/super-admin/shops', {
      method: 'POST',
      headers: saHeaders,
      body: JSON.stringify({
        shopName: 'Seven Days Mart',
        ownerName: 'Hamza',
        username: 'sevendaysmart',
        password: 'Password@1',
        confirmPassword: 'Password@1',
        plan: '7_days',
        agreedPrice: 1000,
        discount: 100,
        amountPaid: 700,
        paymentMethod: 'Easypaisa',
      }),
    });
    assert.equal(mart7Days.status, 200, JSON.stringify(mart7Days.data));
    const dur7Days = Date.parse(mart7Days.data.shop.expiryAt) - Date.parse(mart7Days.data.shop.activationAt);
    assert.ok(Math.abs(dur7Days - 7 * 24 * 60 * 60 * 1000) < 5000, '7_days plan must expire in exact 7 days');

    const martHourly = await jsonReq('/api/super-admin/shops', {
      method: 'POST',
      headers: saHeaders,
      body: JSON.stringify({
        shopName: 'Hourly Trial Mart',
        ownerName: 'Usman',
        username: 'hourlymart',
        password: 'Password@1',
        confirmPassword: 'Password@1',
        plan: 'hourly',
        hoursCount: 5,
        discount: 50,
        amountPaid: 100,
        paymentMethod: 'JazzCash',
      }),
    });
    assert.equal(martHourly.status, 200, JSON.stringify(martHourly.data));
    assert.equal(martHourly.data.shop.plan, 'hourly');
    assert.equal(martHourly.data.shop.hoursCount, 5);
    assert.equal(martHourly.data.shop.agreedPrice, 250);
    assert.equal(martHourly.data.shop.finalPrice, 200);
    assert.equal(martHourly.data.shop.remainingBalance, 100);
    const permanentHourlyMartId = martHourly.data.shop.id;
    const permanentHourlyUserId = martHourly.data.shop.userId;

    const martLifetime = await jsonReq('/api/super-admin/shops', {
      method: 'POST',
      headers: saHeaders,
      body: JSON.stringify({
        shopName: 'Lifetime Flagship Mart',
        ownerName: 'Zain',
        username: 'lifetimemart',
        password: 'Password@1',
        confirmPassword: 'Password@1',
        plan: 'lifetime',
        agreedPrice: 25000,
        amountPaid: 25000,
        paymentMethod: 'Bank Transfer',
      }),
    });
    assert.equal(martLifetime.status, 200, JSON.stringify(martLifetime.data));
    assert.equal(martLifetime.data.shop.isLifetime, true);
    assert.equal(martLifetime.data.shop.expiryDate, 'LIFETIME');
    assert.equal(martLifetime.data.shop.expiryAt, null);

    console.log('4. Testing per-Mart custom package price overrides & global price isolation...');
    const customRateRes = await jsonReq(`/api/super-admin/shops/${martHourly.data.shopId}/custom-pricing`, {
      method: 'PUT',
      headers: saHeaders,
      body: JSON.stringify({
        customPackagePrices: { '1_month': 1800, '8_months': 9500 },
        discountType: 'percent',
        discountValue: 5,
        notes: 'Loyal Mart discount agreement',
      }),
    });
    assert.equal(customRateRes.status, 200);
    assert.equal(customRateRes.data.shop.customPackagePrices['1_month'], 1800);
    assert.equal(customRateRes.data.shop.customPackagePrices['8_months'], 9500);

    const priceUpdate = await jsonReq('/api/super-admin/pricing', {
      method: 'PUT',
      headers: saHeaders,
      body: JSON.stringify({ oneDay: 350, hourlyRate: 75 }),
    });
    assert.equal(priceUpdate.status, 200);
    assert.equal(priceUpdate.data.defaultPricing.oneDay, 350);
    assert.equal(priceUpdate.data.defaultPricing.previousPrices.oneDay, 200);

    const overviewAfterPrice = await jsonReq('/api/super-admin/overview', { headers: saHeaders });
    const existingOneDay = overviewAfterPrice.data.shops.find((s: any) => s.id === mart1Day.data.shopId);
    assert.equal(existingOneDay.agreedPrice, 200, 'Existing Mart agreed price must NOT mutate when defaults change');

    console.log('5. Testing balance settlement & receipt editing...');
    const settleRes = await jsonReq('/api/super-admin/payments', {
      method: 'POST',
      headers: saHeaders,
      body: JSON.stringify({
        shopId: mart7Days.data.shopId,
        paymentMode: 'balance_settlement',
        totalAmount: 200,
        discount: 0,
        amountPaid: 200,
        paymentMethod: 'Cash',
        notes: 'Remaining balance cleared',
      }),
    });
    assert.equal(settleRes.status, 200);
    assert.equal(settleRes.data.shop.remainingBalance, 0);
    assert.equal(settleRes.data.shop.paymentStatus, 'Paid');

    const editReceiptRes = await jsonReq(`/api/super-admin/payments/${settleRes.data.payment.id}`, {
      method: 'PUT',
      headers: saHeaders,
      body: JSON.stringify({
        totalAmount: 200,
        discount: 0,
        amountPaid: 150,
        paymentMethod: 'Easypaisa',
        notes: 'Adjusted receipt amount',
      }),
    });
    assert.equal(editReceiptRes.status, 200);
    assert.equal(editReceiptRes.data.payment.amountPaid, 150);
    assert.equal(editReceiptRes.data.shop.remainingBalance, 50);

    console.log('6. Testing Expiry Milestone Alerts (dedup & short-plan filtering)...');
    // Set mart7Days to ~2 days from expiry -> should trigger 3_days alert (not 7_days because 7_days plan length = 7d; threshold 3d is applicable)
    const inTwoDaysIso = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();
    const nudge7dRes = await jsonReq(`/api/super-admin/shops/${mart7Days.data.shopId}`, {
      method: 'PUT',
      headers: saHeaders,
      body: JSON.stringify({
        expiryDate: inTwoDaysIso.split('T')[0],
        expiryAt: inTwoDaysIso,
      }),
    });
    assert.equal(nudge7dRes.status, 200);

    // Trigger check via alerts fetch + test short 1_day plan with 10h remaining -> triggers 12_hours (never 7_days/3_days)
    const inTenHoursIso = new Date(Date.now() + 10 * 60 * 60 * 1000).toISOString();
    await jsonReq(`/api/super-admin/shops/${mart1Day.data.shopId}`, {
      method: 'PUT',
      headers: saHeaders,
      body: JSON.stringify({
        expiryDate: inTenHoursIso.split('T')[0],
        expiryAt: inTenHoursIso,
      }),
    });

    const alertsRes = await jsonReq('/api/super-admin/expiry-alerts', { headers: saHeaders });
    assert.equal(alertsRes.status, 200);
    const oneDayAlerts = (alertsRes.data.alerts || []).filter((a: any) => a.shopId === mart1Day.data.shopId);
    assert.ok(oneDayAlerts.some((a: any) => a.milestone === '12_hours'), '1_day plan at 10h remaining must trigger 12_hours alert');
    assert.ok(!oneDayAlerts.some((a: any) => a.milestone === '7_days' || a.milestone === '3_days'), '1_day plan must NOT trigger 7_days or 3_days alerts');

    // Duplicate poll must not create duplicate alert record for same expiryAt + milestone
    const alertsRes2 = await jsonReq('/api/super-admin/expiry-alerts', { headers: saHeaders });
    const oneDayAlerts2 = (alertsRes2.data.alerts || []).filter((a: any) => a.shopId === mart1Day.data.shopId);
    assert.equal(oneDayAlerts2.length, oneDayAlerts.length, 'Alert generation must be strictly deduplicated');

    console.log('7. Testing Expired Mart Login, Udhaar Redaction, 5-Module Sync Lock & Renewal Request Flow...');
    const martLogin = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ portal: 'shop', identifier: 'hourlymart', password: 'Password@1' }),
    });
    assert.equal(martLogin.status, 200, JSON.stringify(martLogin.data));
    const martHeaders = { Authorization: `Bearer ${martLogin.data.token}` };

    const martTrySa = await jsonReq('/api/super-admin/pricing', {
      method: 'PUT',
      headers: martHeaders,
      body: JSON.stringify({ oneDay: 1 }),
    });
    assert.equal(martTrySa.status, 403, 'Mart account must not access Super Admin pricing');

    // Seed Product + Customer Udhaar ledger in Hourly Mart before expiration
    const customProductName = 'PRESERVED-TEST-ITEM-999';
    const saveProdRes = await jsonReq('/api/store/sync', {
      method: 'POST',
      headers: martHeaders,
      body: JSON.stringify({
        action: 'update_stock',
        sourceDeviceId: 'PC-HOURLY-TEST',
        payload: [
          {
            id: 'PROD-PRESERVE-1',
            name: customProductName,
            barcode: '999888777',
            category: 'Grocery',
            unit: 'Pcs',
            costPrice: 50,
            price: 75,
            stock: 12,
            minStockLevel: 2,
          },
        ],
      }),
    });
    assert.equal(saveProdRes.status, 200);

    const saveCustRes = await jsonReq('/api/store/sync', {
      method: 'POST',
      headers: martHeaders,
      body: JSON.stringify({
        action: 'update_customer_ledger',
        sourceDeviceId: 'PC-HOURLY-TEST',
        payload: {
          customers: [{ id: 'CUST-1', name: 'Test Udhaar Customer', phone: '03001112223', balance: 500 }],
          ledgerEntries: [{ id: 'LED-1', customerId: 'CUST-1', type: 'debit', amount: 500, date: '2026-11-01' }],
        },
      }),
    });
    assert.equal(saveCustRes.status, 200);

    // Seed Daily Hisab, Sale, Product & Customer Udhaar before expiration
    const seedDailyHisabPayload = {
      '2026-11-27': {
        'Counter-1': {
          date: '2026-11-27',
          openingCash: 5000,
          cashSale: 2500,
          closingCash: 7500,
          notes: 'Preserved Daily Hisab Entry',
        },
      },
    };
    const saveHisabRes = await jsonReq('/api/store/sync', {
      method: 'POST',
      headers: martHeaders,
      body: JSON.stringify({
        action: 'sync_daily_hisab',
        sourceDeviceId: 'PC-HOURLY-TEST',
        payload: seedDailyHisabPayload,
      }),
    });
    assert.equal(saveHisabRes.status, 200);

    const saveSaleRes = await jsonReq('/api/store/sync', {
      method: 'POST',
      headers: martHeaders,
      body: JSON.stringify({
        action: 'create_sale',
        sourceDeviceId: 'PC-HOURLY-TEST',
        payload: {
          invoiceNumber: 'INV-PRESERVE-101',
          dateTime: '2026-11-27 10:00 AM',
          mode: 'sale',
          items: [
            {
              product: {
                id: 'PROD-PRESERVE-1',
                name: customProductName,
                barcode: '999888777',
                category: 'Grocery',
                unit: 'Pcs',
                costPrice: 50,
                price: 75,
                stock: 12,
                minStockLevel: 2,
              },
              quantity: 2,
              customPrice: 75,
              subtotal: 150,
            },
          ],
          subtotal: 150,
          discount: 0,
          taxAmount: 0,
          grandTotal: 150,
          paymentMethod: 'cash',
          cashTendered: 150,
          changeDue: 0,
          status: 'completed',
        },
      }),
    });
    assert.equal(saveSaleRes.status, 200);

    // Expire Hourly Mart -> server must allow login, redact all 6 locked datasets, block all 6 modules
    const pastIso = new Date(Date.now() - 60_000).toISOString();
    const expireUpdate = await jsonReq(`/api/super-admin/shops/${martHourly.data.shopId}`, {
      method: 'PUT',
      headers: saHeaders,
      body: JSON.stringify({
        expiryDate: pastIso.split('T')[0],
        expiryAt: pastIso,
      }),
    });
    assert.equal(expireUpdate.status, 200);

    const expiredLogin = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ portal: 'shop', identifier: 'hourlymart', password: 'Password@1' }),
    });
    assert.equal(expiredLogin.status, 200, 'Expired Mart MUST still log in to view Expiry Screen & submit Renewal Requests');
    assert.equal(expiredLogin.data.shop.status, 'expired');
    assert.equal(expiredLogin.data.shop.id, permanentHourlyMartId);
    assert.equal(expiredLogin.data.shop.userId, permanentHourlyUserId);

    const expiredHeaders = { Authorization: `Bearer ${expiredLogin.data.token}` };

    // /api/store/state preserves products while redacting Sales, Purchases, Customer Udhaar & Daily Hisab
    const expiredStoreRes = await jsonReq('/api/store/state', { headers: expiredHeaders });
    assert.equal(expiredStoreRes.status, 200);
    assert.equal(expiredStoreRes.data.shopStatus, 'expired');
    assert.ok(expiredStoreRes.data.store.products.some((p: any) => p.name === customProductName));
    assert.deepEqual(expiredStoreRes.data.store.transactions, [], 'Sales must be redacted while expired');
    assert.deepEqual(expiredStoreRes.data.store.customers, [], 'Customer Udhaar list must be redacted while expired');
    assert.deepEqual(expiredStoreRes.data.store.customerLedgers, [], 'Customer Udhaar ledgers must be redacted while expired');
    assert.deepEqual(expiredStoreRes.data.store.dailyHisab, {}, 'Daily Hisab must be redacted while expired');

    // All 6 restricted module sync actions MUST return 403 SUBSCRIPTION_EXPIRED_LOCKED
    for (const action of [
      'create_sale',
      'create_purchase',
      'process_return',
      'create_sale_return',
      'create_purchase_return',
      'update_held_bills',
      'update_customer_ledger',
      'sync_daily_hisab',
    ]) {
      const blockedSync = await jsonReq('/api/store/sync', {
        method: 'POST',
        headers: expiredHeaders,
        body: JSON.stringify({ action, sourceDeviceId: 'PC-HOURLY-TEST', payload: {} }),
      });
      assert.equal(blockedSync.status, 403, `Action ${action} must be blocked with 403 when expired`);
      assert.equal(blockedSync.data.error, 'SUBSCRIPTION_EXPIRED_LOCKED');
    }

    // Backup export must also redact restricted data & backup import must return 403 while expired
    const expBackupRes = await jsonReq('/api/shop/backup/export', { headers: expiredHeaders });
    assert.equal(expBackupRes.status, 200);
    assert.deepEqual(expBackupRes.data.backup.storeDb.dailyHisab, {}, 'Exported backup must redact Daily Hisab while expired');
    assert.deepEqual(expBackupRes.data.backup.storeDb.transactions, [], 'Exported backup must redact Sales while expired');
    const impBlocked = await jsonReq('/api/shop/backup/import', {
      method: 'POST',
      headers: expiredHeaders,
      body: JSON.stringify({ restoredData: { products: [] } }),
    });
    assert.equal(impBlocked.status, 403);
    assert.equal(impBlocked.data.error, 'SUBSCRIPTION_EXPIRED_LOCKED');

    // Expired Mart views /api/subscription/my-status (receives custom price 1800 for 1_month) and submits Renewal Request
    const myStatusRes = await jsonReq('/api/subscription/my-status', { headers: expiredHeaders });
    assert.equal(myStatusRes.status, 200);
    assert.equal(myStatusRes.data.isExpired, true);
    const custom1Mo = myStatusRes.data.packages.find((p: any) => p.planKey === '1_month');
    assert.equal(custom1Mo.effectivePrice, 1800, 'Mart should see its custom 1_month price');

    // Mark expiry alert as read
    const readAlertRes = await jsonReq('/api/subscription/alerts/all/read', {
      method: 'POST',
      headers: expiredHeaders,
      body: '{}',
    });
    assert.equal(readAlertRes.status, 200);

    const submitReqRes = await jsonReq('/api/subscription/renewal-requests', {
      method: 'POST',
      headers: expiredHeaders,
      body: JSON.stringify({
        requestedPlan: '1_month',
        amountPaid: 1800,
        paymentMethod: 'Easypaisa',
        transactionReference: 'EP-998877',
        notes: 'Paid 1 month custom fee',
      }),
    });
    assert.equal(submitReqRes.status, 200, JSON.stringify(submitReqRes.data));
    assert.equal(submitReqRes.data.request.status, 'pending');
    assert.equal(submitReqRes.data.request.originalPrice, 1800);

    // Master Admin approves Renewal Request -> Mart unlocks, Mart/User IDs stay permanent, Daily Hisab + Sales + Udhaar + products restored
    const approveRes = await jsonReq(`/api/super-admin/renewal-requests/${submitReqRes.data.request.id}/approve`, {
      method: 'POST',
      headers: saHeaders,
      body: JSON.stringify({
        plan: '1_month',
        discountType: 'fixed',
        discountValue: 100,
        amountPaid: 1700,
        startMode: 'from_now',
        reviewNotes: 'Verified Easypaisa EP-998877',
      }),
    });
    assert.equal(approveRes.status, 200, JSON.stringify(approveRes.data));
    assert.equal(approveRes.data.shop.status, 'active');
    assert.equal(approveRes.data.shop.id, permanentHourlyMartId);
    assert.equal(approveRes.data.shop.userId, permanentHourlyUserId);
    assert.equal(approveRes.data.shop.plan, '1_month');

    // Now Mart is unlocked: /api/store/state returns intact products + Sales + Udhaar + Daily Hisab
    const unlockedStore = await jsonReq('/api/store/state', { headers: expiredHeaders });
    assert.equal(unlockedStore.status, 200);
    assert.equal(unlockedStore.data.shopStatus, 'active');
    assert.ok(unlockedStore.data.store.products.some((p: any) => p.name === customProductName));
    assert.ok(unlockedStore.data.store.transactions.some((t: any) => t.invoiceNumber === 'INV-PRESERVE-101'), 'Sales must restore intact');
    assert.ok(unlockedStore.data.store.customers.some((c: any) => c.id === 'CUST-1'), 'Customer Udhaar must be intact and unredacted after approval');
    assert.equal(
      unlockedStore.data.store.dailyHisab['2026-11-27']['Counter-1'].notes,
      'Preserved Daily Hisab Entry',
      'Daily Hisab records must restore 100% intact after renewal'
    );

    // Verify pre-expiry renewal extends CURRENT active expiry instead of losing remaining days!
    const preExtendBaseMs = Date.parse(approveRes.data.shop.expiryAt);
    const secondExtendRes = await jsonReq(`/api/super-admin/shops/${permanentHourlyMartId}/extend-subscription`, {
      method: 'POST',
      headers: saHeaders,
      body: JSON.stringify({
        plan: '7_days',
        startMode: 'extend_current',
        agreedPrice: 1000,
        discount: 0,
        amountPaid: 1000,
        paymentMethod: 'Cash',
      }),
    });
    assert.equal(secondExtendRes.status, 200);
    const extendedExpiryMs = Date.parse(secondExtendRes.data.shop.expiryAt);
    assert.ok(
      Math.abs((extendedExpiryMs - preExtendBaseMs) - 7 * 24 * 60 * 60 * 1000) < 5000,
      'Pre-expiry extend_current renewal must add duration onto existing expiryAt'
    );
    assert.equal(secondExtendRes.data.shop.id, permanentHourlyMartId, 'Permanent Mart ID must never change');

    // Manual Termination Flow: reject wrong confirmShopId, terminate with exact Mart ID, enforce all 6 locks including Daily Hisab, then renew by permanent User ID!
    const wrongTermRes = await jsonReq(`/api/super-admin/shops/${permanentHourlyMartId}/terminate`, {
      method: 'POST',
      headers: saHeaders,
      body: JSON.stringify({
        confirmShopId: 'WRONG-MART-ID',
        targetStatus: 'terminated',
        reason: 'Misclick protection test',
      }),
    });
    assert.equal(wrongTermRes.status, 400, 'Wrong Mart confirmation ID must be rejected');

    const termRes = await jsonReq(`/api/super-admin/shops/${permanentHourlyMartId}/terminate`, {
      method: 'POST',
      headers: saHeaders,
      body: JSON.stringify({
        confirmShopId: permanentHourlyMartId,
        targetStatus: 'terminated',
        reason: 'Manual settlement halt requested by owner',
      }),
    });
    assert.equal(termRes.status, 200, JSON.stringify(termRes.data));
    assert.equal(termRes.data.shop.status, 'terminated');
    assert.equal(termRes.data.shop.terminationReason, 'Manual settlement halt requested by owner');

    // Terminated Mart still logs in with original username/password, sees terminated status, and all 6 modules are locked
    const termLogin = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ portal: 'shop', identifier: 'hourlymart', password: 'Password@1' }),
    });
    assert.equal(termLogin.status, 200);
    assert.equal(termLogin.data.shop.status, 'terminated');
    const termHeaders = { Authorization: `Bearer ${termLogin.data.token}` };

    const termStoreRes = await jsonReq('/api/store/state', { headers: termHeaders });
    assert.equal(termStoreRes.status, 200);
    assert.equal(termStoreRes.data.shopStatus, 'terminated');
    assert.deepEqual(termStoreRes.data.store.dailyHisab, {}, 'Daily Hisab must be redacted while terminated');
    assert.deepEqual(termStoreRes.data.store.transactions, [], 'Sales must be redacted while terminated');

    const blockedHisabTerm = await jsonReq('/api/store/sync', {
      method: 'POST',
      headers: termHeaders,
      body: JSON.stringify({ action: 'sync_daily_hisab', sourceDeviceId: 'PC-HOURLY-TEST', payload: { test: {} } }),
    });
    assert.equal(blockedHisabTerm.status, 403);
    assert.equal(blockedHisabTerm.data.error, 'SUBSCRIPTION_EXPIRED_LOCKED');

    // Lookup and Renew terminated Mart using its PERMANENT USER ID (no duplicate accounts!)
    const lookupByUserRes = await jsonReq(`/api/super-admin/shops/lookup/${encodeURIComponent(permanentHourlyUserId)}`, {
      headers: saHeaders,
    });
    assert.equal(lookupByUserRes.status, 200);
    assert.equal(lookupByUserRes.data.shop.id, permanentHourlyMartId);
    assert.equal(lookupByUserRes.data.shop.userId, permanentHourlyUserId);

    const beforeRenewOverview = await jsonReq('/api/super-admin/overview', { headers: saHeaders });
    const shopCountBefore = beforeRenewOverview.data.shops.length;
    assert.ok(
      beforeRenewOverview.data.subscriptionHistory.some(
        (ev: any) =>
          ev.shopId === permanentHourlyMartId &&
          ev.eventType === 'TERMINATED' &&
          ev.terminationReason === 'Manual settlement halt requested by owner'
      ),
      'Permanent subscription history must record TERMINATED event with reason'
    );

    const renewByUserRes = await jsonReq(`/api/super-admin/shops/${encodeURIComponent(permanentHourlyUserId)}/extend-subscription`, {
      method: 'POST',
      headers: saHeaders,
      body: JSON.stringify({
        plan: '1_month',
        agreedPrice: 1800,
        discount: 0,
        amountPaid: 1800,
        paymentMethod: 'Cash',
        notes: 'Renewed via Permanent User ID after termination',
      }),
    });
    assert.equal(renewByUserRes.status, 200, JSON.stringify(renewByUserRes.data));
    assert.equal(renewByUserRes.data.shop.status, 'active');
    assert.equal(renewByUserRes.data.shop.id, permanentHourlyMartId);
    assert.equal(renewByUserRes.data.shop.userId, permanentHourlyUserId);

    // Zero duplicate accounts + original username/password logs in cleanly + 100% data restored
    const afterRenewOverview = await jsonReq('/api/super-admin/overview', { headers: saHeaders });
    assert.equal(afterRenewOverview.data.shops.length, shopCountBefore, 'Renewing by User ID must never create duplicate Marts');

    const restoredLogin = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ portal: 'shop', identifier: 'hourlymart', password: 'Password@1' }),
    });
    assert.equal(restoredLogin.status, 200);
    assert.equal(restoredLogin.data.shop.status, 'active');
    assert.equal(restoredLogin.data.shop.id, permanentHourlyMartId);
    assert.equal(restoredLogin.data.shop.userId, permanentHourlyUserId);

    const restoredStoreRes = await jsonReq('/api/store/state', {
      headers: { Authorization: `Bearer ${restoredLogin.data.token}` },
    });
    assert.equal(restoredStoreRes.status, 200);
    assert.equal(
      restoredStoreRes.data.store.dailyHisab['2026-11-27']['Counter-1'].notes,
      'Preserved Daily Hisab Entry',
      'All Daily Hisab records must remain 100% intact after termination + renewal'
    );
    assert.ok(restoredStoreRes.data.store.transactions.some((t: any) => t.invoiceNumber === 'INV-PRESERVE-101'));
    assert.ok(restoredStoreRes.data.store.customers.some((c: any) => c.id === 'CUST-1'));

    // Suspended Mart must still be blocked 403 SHOP_ACCOUNT_RESTRICTED on login
    await jsonReq(`/api/super-admin/shops/${mart7Days.data.shopId}/status`, {
      method: 'PATCH',
      headers: saHeaders,
      body: JSON.stringify({ status: 'suspended' }),
    });
    const suspendedLogin = await jsonReq('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ portal: 'shop', identifier: 'sevendaysmart', password: 'Password@1' }),
    });
    assert.equal(suspendedLogin.status, 403);
    assert.equal(suspendedLogin.data.error, 'SHOP_ACCOUNT_RESTRICTED');

    console.log('All complete Mart subscription management, termination, Daily Hisab lock & User ID renewal tests passed.');
  } finally {
    if (serverProc && !serverProc.killed && serverProc.exitCode === null) {
      await new Promise<void>((resolve) => {
        serverProc!.once('exit', () => resolve());
        serverProc!.kill('SIGKILL');
      });
    }
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});
