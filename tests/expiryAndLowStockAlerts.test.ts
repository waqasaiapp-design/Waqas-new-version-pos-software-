import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import net from 'node:net';
import { spawn, ChildProcess } from 'node:child_process';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  applySaleToBatches,
  classifyExpiryStatus,
  classifyStockStatus,
  computeInventoryAlertSummary,
  deductBatchesOnPurchaseReturn,
  queryCombinedAlerts,
  queryExpiryAlerts,
  queryLowStockAlerts,
  restockBatchesFromReturn,
} from '../src/utils/inventoryAlerts';
import { applyPurchaseDeleteToState, applyPurchaseSaveToState } from '../src/utils/purchaseHelpers';
import { buildCsvContent, buildSpreadsheetMlXls } from '../src/utils/inventoryAlertExport';
import { HomePage } from '../src/components/HomePage';
import { InventoryAlertsReportPage } from '../src/components/InventoryAlertsReportPage';
import type {
  InventoryAlertSettings,
  Product,
  ProductBatch,
  PurchaseTransaction,
  SaleReturn,
  SaleTransaction,
  StoreBranding,
} from '../src/types/pos';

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

async function waitForHealth(baseUrl: string, timeoutMs = 25000): Promise<void> {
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
      SESSION_SECRET: 'test-expiry-alerts-secret-0123456789ab',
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
  const asOf = '2026-11-29';
  const defaultSettings: InventoryAlertSettings = {
    urgentDays: 7,
    expiringSoonDays: 30,
    runningLowExtraUnits: 5,
  };

  console.log('1. Testing expiry status classification & configurable warning thresholds...');
  assert.equal(classifyExpiryStatus('2026-11-28', defaultSettings, asOf).status, 'expired');
  assert.equal(classifyExpiryStatus('2026-11-29', defaultSettings, asOf).label, 'EXPIRED TODAY');
  assert.equal(classifyExpiryStatus('2026-12-03', defaultSettings, asOf).status, 'urgent');
  assert.equal(classifyExpiryStatus('2026-12-20', defaultSettings, asOf).status, 'expiring_soon');
  assert.equal(classifyExpiryStatus('2027-02-15', defaultSettings, asOf).status, 'safe');
  assert.equal(classifyExpiryStatus('', defaultSettings, asOf).label, 'Expiry Date Not Entered');

  // Custom thresholds: urgent = 10 days, expiring soon = 45 days
  const customSettings: InventoryAlertSettings = {
    urgentDays: 10,
    expiringSoonDays: 45,
    runningLowExtraUnits: 8,
  };
  assert.equal(classifyExpiryStatus('2026-12-09', customSettings, asOf).status, 'urgent');
  assert.equal(classifyExpiryStatus('2027-01-10', customSettings, asOf).status, 'expiring_soon');

  console.log('2. Testing stock threshold classification & configurable running-low buffer...');
  assert.equal(classifyStockStatus(0, 10, defaultSettings).status, 'out_of_stock');
  assert.equal(classifyStockStatus(5, 10, defaultSettings).status, 'low_stock');
  assert.equal(classifyStockStatus(10, 10, defaultSettings).status, 'low_stock');
  assert.equal(classifyStockStatus(13, 10, defaultSettings).status, 'running_low');
  assert.equal(classifyStockStatus(20, 10, defaultSettings).status, 'adequate');
  assert.equal(classifyStockStatus(12, undefined, defaultSettings).status, 'unconfigured');
  assert.equal(classifyStockStatus(17, 10, customSettings).status, 'running_low');

  console.log('3. Testing multi-batch purchase save, FEFO sale deduction, sale return & purchase delete...');
  const baseProducts: Product[] = [
    {
      id: 'P-MILK',
      name: 'Olpers Milk 1L',
      barcode: '8961001100011',
      sku: 'OLP-1L',
      category: 'Dairy',
      price: 320,
      costPrice: 280,
      stock: 0,
      unit: 'Pack',
      lowStockAlert: 10,
    },
    {
      id: 'P-TEA',
      name: 'Tapal Tea 900g',
      barcode: '8961001100022',
      sku: 'TAP-900',
      category: 'Beverages',
      price: 1750,
      costPrice: 1550,
      stock: 0,
      unit: 'Box',
      lowStockAlert: 5,
    },
    {
      id: 'P-UNCONF',
      name: 'Sugar Loose 1kg',
      barcode: '8961001100033',
      category: 'Grocery',
      price: 150,
      costPrice: 130,
      stock: 25,
      unit: 'Kg',
    },
  ];

  // Purchase 1: Older batch expiring Dec 02 (4 days away -> URGENT) + Tea expiring Nov 25 (EXPIRED)
  const pur1: PurchaseTransaction = {
    id: 'PUR-1',
    purchaseInvoiceNo: 'PINV-001',
    purchaseDate: '2026-11-20',
    supplierId: 'SUP-1',
    supplierName: 'Al-Noor Distributors',
    supplierInvoiceNo: 'SINV-001',
    paymentMethod: 'cash',
    subtotal: 7880,
    totalDiscount: 0,
    totalTax: 0,
    grandTotal: 7880,
    amountPaid: 7880,
    remainingBalance: 0,
    status: 'saved',
    createdAt: '2026-11-20T10:00:00.000Z',
    items: [
      {
        id: 'PI-1',
        productId: 'P-MILK',
        productName: 'Olpers Milk 1L',
        barcode: '8961001100011',
        currentStock: 0,
        quantity: 6,
        purchaseCost: 280,
        salePrice: 320,
        discount: 0,
        tax: 0,
        lineTotal: 1680,
        batchNumber: 'MILK-B1',
        expiryDate: '2026-12-02',
      },
      {
        id: 'PI-2',
        productId: 'P-TEA',
        productName: 'Tapal Tea 900g',
        barcode: '8961001100022',
        currentStock: 0,
        quantity: 4,
        purchaseCost: 1550,
        salePrice: 1750,
        discount: 0,
        tax: 0,
        lineTotal: 6200,
        batchNumber: 'TEA-OLD',
        expiryDate: '2026-11-25',
      },
    ],
  };

  // Purchase 2: Newer Milk batch expiring 2027-06-01
  const pur2: PurchaseTransaction = {
    id: 'PUR-2',
    purchaseInvoiceNo: 'PINV-002',
    purchaseDate: '2026-11-28',
    supplierId: 'SUP-1',
    supplierName: 'Al-Noor Distributors',
    supplierInvoiceNo: 'SINV-002',
    paymentMethod: 'cash',
    subtotal: 2800,
    totalDiscount: 0,
    totalTax: 0,
    grandTotal: 2800,
    amountPaid: 2800,
    remainingBalance: 0,
    status: 'saved',
    createdAt: '2026-11-28T10:00:00.000Z',
    items: [
      {
        id: 'PI-3',
        productId: 'P-MILK',
        productName: 'Olpers Milk 1L',
        barcode: '8961001100011',
        currentStock: 6,
        quantity: 10,
        purchaseCost: 280,
        salePrice: 320,
        discount: 0,
        tax: 0,
        lineTotal: 2800,
        batchNumber: 'MILK-B2',
        expiryDate: '2027-06-01',
      },
    ],
  };

  let products = [...baseProducts];
  let purchases: PurchaseTransaction[] = [];
  let batches: ProductBatch[] = [];

  const r1 = applyPurchaseSaveToState({
    purchase: pur1,
    isEdit: false,
    products,
    suppliers: [],
    purchases,
    batches,
  });
  assert.equal(r1.duplicateBlocked, false);
  products = r1.products;
  purchases = r1.purchases;
  batches = r1.batches;

  const r2 = applyPurchaseSaveToState({
    purchase: pur2,
    isEdit: false,
    products,
    suppliers: [],
    purchases,
    batches,
  });
  products = r2.products;
  purchases = r2.purchases;
  batches = r2.batches;

  // Verify 2 distinct batches for P-MILK exist simultaneously!
  const milkBatches = batches.filter((b) => b.productId === 'P-MILK');
  assert.equal(milkBatches.length, 2, 'Two purchase batches of P-MILK must be preserved separately');
  assert.equal(products.find((p) => p.id === 'P-MILK')?.stock, 16);

  // Sale of 7 Milk units -> FEFO must consume all 6 of MILK-B1 (2026-12-02) + 1 of MILK-B2 (2027-06-01)
  const saleTx: SaleTransaction = {
    invoiceNumber: 'INV-101',
    dateTime: '29 Nov 2026',
    mode: 'sale',
    subtotal: 2240,
    discount: 0,
    taxAmount: 0,
    grandTotal: 2240,
    paymentMethod: 'cash',
    cashierName: 'Owner',
    status: 'completed',
    items: [
      {
        id: 'ci-1',
        product: products.find((p) => p.id === 'P-MILK')!,
        quantity: 7,
        unitPrice: 320,
        discountAmount: 0,
        lineTotal: 2240,
      },
    ],
  };
  batches = applySaleToBatches({ batches, sale: saleTx });
  products = products.map((p) => (p.id === 'P-MILK' ? { ...p, stock: 9 } : p));

  assert.equal(batches.find((b) => b.batchNumber === 'MILK-B1')?.remainingQty, 0);
  assert.equal(batches.find((b) => b.batchNumber === 'MILK-B2')?.remainingQty, 9);

  // Verify Dual Alert on P-TEA: Batch TEA-OLD is EXPIRED (4 qty) AND P-TEA stock 4 <= lowStockAlert 5 (LOW STOCK)!
  console.log('4. Testing Combined Dual Alert, Missing Expiry, Unconfigured Min Stock & Cost Masking...');
  const combinedRes = queryCombinedAlerts({
    products,
    productBatches: batches,
    purchases,
    settings: defaultSettings,
    filters: { alertType: 'dual_alert', asOfDateIso: asOf, canViewCostAndProfit: true },
  });
  assert.equal(combinedRes.rows.length, 1);
  assert.equal(combinedRes.rows[0].productId, 'P-TEA');
  assert.equal(combinedRes.rows[0].hasDualAlert, true);
  assert.equal(combinedRes.rows[0].expiryStatus, 'expired');
  assert.equal(combinedRes.rows[0].stockStatus, 'low_stock');

  // Verify Missing Expiry & Unconfigured Min Stock on P-UNCONF
  const expiryMissing = queryExpiryAlerts({
    products,
    productBatches: batches,
    purchases,
    settings: defaultSettings,
    filters: { statusFilter: 'missing', asOfDateIso: asOf },
  });
  assert.equal(expiryMissing.rows.some((r) => r.productId === 'P-UNCONF'), true);

  const lowUnconf = queryLowStockAlerts({
    products,
    purchases,
    settings: defaultSettings,
    filters: { statusFilter: 'unconfigured' },
  });
  assert.equal(lowUnconf.rows.some((r) => r.productId === 'P-UNCONF'), true);

  // Staff Cost Masking Check
  const maskedSummary = computeInventoryAlertSummary({
    products,
    productBatches: batches,
    purchases,
    settings: defaultSettings,
    asOfDateIso: asOf,
    canViewCostAndProfit: false,
  });
  assert.equal(maskedSummary.expiredStockValue, null);
  assert.equal(maskedSummary.expiringSoonStockValue, null);

  // Sale Return restock & Purchase Return FEFO deduction & negative stock guard
  const saleRet: SaleReturn = {
    id: 'SR-1',
    returnNumber: 'SRET-1',
    originalInvoiceNumber: 'INV-101',
    date: asOf,
    dateTime: '29 Nov 2026',
    items: [
      {
        productId: 'P-MILK',
        productName: 'Olpers Milk 1L',
        quantity: 2,
        unitPrice: 320,
        total: 640,
        condition: 'resaleable',
      },
    ],
    totalRefund: 640,
    refundMethod: 'cash',
    reason: 'Customer changed mind',
    cashierName: 'Owner',
    createdAt: `${asOf}T10:00:00.000Z`,
  };
  batches = restockBatchesFromReturn({ batches, saleReturn: saleRet });
  assert.equal(
    batches.filter((b) => b.productId === 'P-MILK').reduce((s, b) => s + b.remainingQty, 0),
    11
  );

  batches = deductBatchesOnPurchaseReturn({
    batches,
    purchaseReturn: {
      id: 'PR-1',
      returnNumber: 'PRET-1',
      originalInvoiceNumber: 'PINV-002',
      supplierId: 'SUP-1',
      supplierName: 'Al-Noor Distributors',
      date: asOf,
      items: [
        {
          productId: 'P-MILK',
          productName: 'Olpers Milk 1L',
          barcode: '8961001100011',
          quantity: 1,
          purchasePrice: 280,
          lineTotal: 280,
          reason: 'Damaged',
        },
      ],
      totalRefund: 280,
      refundType: 'reduce_payable',
      notes: 'Damaged',
      createdAt: `${asOf}T10:00:00.000Z`,
    },
  });
  assert.equal(
    batches.filter((b) => b.productId === 'P-MILK').reduce((s, b) => s + b.remainingQty, 0),
    10
  );

  // Reverse purchase zero-stock check: deleting pur1 works cleanly before sales of tea; test delete reversal
  const delCheck = applyPurchaseDeleteToState({
    purchaseId: pur1.id,
    products,
    suppliers: [],
    purchases,
    batches,
  });
  assert.equal(delCheck.deletedPurchase?.id, pur1.id);
  assert.equal(delCheck.batches.some((b) => b.purchaseId === pur1.id), false);

  console.log('5. Testing formula-injection-safe CSV & Excel SpreadsheetML exports...');
  const csvOut = buildCsvContent(['Product', 'Value'], [['=CMD()', 100]]);
  assert.ok(csvOut.includes("'=CMD()"));
  const xlsOut = buildSpreadsheetMlXls('Expiry Report', ['Product', 'Qty'], [['+SUM(1,1)', 5]]);
  assert.ok(xlsOut.includes('&apos;+SUM(1,1)'));

  console.log('6. Verifying HomePage live alert counters, nav order (Google Search LAST) & Report SSR...');
  const branding: StoreBranding = {
    storeName: 'WAQAS MART',
    primaryName: 'WAQAS',
    accentName: 'MART',
    subtitle: 'Quality Products',
    sidebarPromoTitle: 'Promo',
    sidebarPromoBadge: 'WAQAS MART',
    bottomBannerTitle: 'Fresh',
    bottomBannerSubtitle: 'Best',
    terminalDeviceId: 'WM-001',
    primaryColor: '#00a859',
  };

  const homeHtml = renderToStaticMarkup(
    React.createElement(HomePage, {
      products,
      productBatches: batches,
      inventoryAlertSettings: defaultSettings,
      asOfDayIso: asOf,
      transactions: [],
      purchases,
      customers: [],
      customerLedgerEntries: [],
      suppliers: [],
      saleReturns: [],
      currentUser: { id: 'U1', displayName: 'Owner', email: 'o@test.com', phone: '0300', role: 'Master Admin', createdAt: asOf },
      currentDevice: {
        deviceId: 'D1',
        deviceName: 'Main',
        deviceType: 'Windows PC',
        browser: 'Chrome',
        os: 'Windows 11',
        status: 'active',
        firstRegistered: asOf,
        lastActive: asOf,
        isCurrentDevice: true,
      },
      branding,
      onUpdateBranding: () => {},
      onUpdateUser: () => {},
      onNavigate: () => {},
      onOpenScanner: () => {},
      onOpenAddProduct: () => {},
      onOpenSettings: () => {},
      onOpenHistory: () => {},
    })
  );
  assert.ok(homeHtml.includes('Live Product Expiry'));
  assert.ok(homeHtml.includes('Item Expiry Report'));
  assert.ok(homeHtml.includes('Low Stock'));
  assert.ok(homeHtml.includes('Complete Alert Report'));
  const googleIdx = homeHtml.lastIndexOf('GOOGLE ONLINE PRICE SEARCH');
  const alertIdx = homeHtml.indexOf('Complete Alert Report');
  assert.ok(googleIdx > alertIdx, 'GOOGLE ONLINE PRICE SEARCH must remain AFTER the new alert reports');

  const reportHtml = renderToStaticMarkup(
    React.createElement(InventoryAlertsReportPage, {
      initialTab: 'combined',
      initialStatusFilter: 'all_alerts',
      products,
      productBatches: batches,
      purchases,
      suppliers: [],
      alertSettings: defaultSettings,
      asOfDayIso: asOf,
      branding,
      canViewCostAndProfit: true,
      canConfigureMinStock: true,
      canManageSettings: true,
      onUpdateProductMinStock: async () => true,
      onBack: () => {},
      onBackToHome: () => {},
    })
  );
  assert.ok(reportHtml.includes('COMPLETE INVENTORY ALERT REPORT'));
  assert.ok(reportHtml.includes('DUAL ALERT'));

  console.log('7. Starting live server for SQLite scalability (>120 items), API routes, multi-Mart isolation & RBAC test...');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'waqas-alerts-e2e-'));
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const saEmail = 'superadmin@waqaspos.local';
  const saSalt = 'testsalt001';
  const saPass = 'SuperAdmin#2026!';
  const saHash = hashPass(saPass, saSalt);
  const proc = spawnPosServer(port, tempDir, saEmail, saSalt, saHash);

  try {
    await waitForHealth(baseUrl);

    const saLogin = await jsonReq(baseUrl, '/api/auth/super-admin/login', {
      method: 'POST',
      body: JSON.stringify({ gmail: saEmail, password: saPass }),
    });
    assert.equal(saLogin.status, 200);
    const saToken = saLogin.data.token as string;
    assert.ok(saToken);

    // Create Mart A & Mart B
    const createMartA = await jsonReq(baseUrl, '/api/super-admin/shops', {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}` },
      body: JSON.stringify({
        shopName: 'Alpha Super Mart',
        ownerName: 'Ali',
        username: 'alpha_mart',
        password: 'Password#123',
        confirmPassword: 'Password#123',
        mobile: '03001112233',
        plan: '12_months',
        status: 'active',
      }),
    });
    assert.equal(createMartA.status, 200);

    const createMartB = await jsonReq(baseUrl, '/api/super-admin/shops', {
      method: 'POST',
      headers: { Authorization: `Bearer ${saToken}` },
      body: JSON.stringify({
        shopName: 'Beta Cash & Carry',
        ownerName: 'Bilal',
        username: 'beta_mart',
        password: 'Password#123',
        confirmPassword: 'Password#123',
        mobile: '03009998877',
        plan: '6_months',
        status: 'active',
      }),
    });
    assert.equal(createMartB.status, 200);

    // Login as Mart A & Mart B
    const loginA = await jsonReq(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ portal: 'shop', identifier: 'alpha_mart', password: 'Password#123' }),
    });
    assert.equal(loginA.status, 200);
    const tokenA = loginA.data.token as string;

    const loginB = await jsonReq(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ portal: 'shop', identifier: 'beta_mart', password: 'Password#123' }),
    });
    assert.equal(loginB.status, 200);
    const tokenB = loginB.data.token as string;

    // Seed 125 products in Mart A (testing >100 alert items with zero truncation!)
    const bulkProducts: Product[] = [];
    const bulkItems: PurchaseTransaction['items'] = [];
    for (let i = 1; i <= 125; i++) {
      const pid = `BULK-P-${i}`;
      bulkProducts.push({
        id: pid,
        name: `Alert Product ${String(i).padStart(3, '0')}`,
        barcode: `8960000${String(i).padStart(6, '0')}`,
        sku: `SKU-${i}`,
        category: i % 2 === 0 ? 'Dairy' : 'Medicine',
        price: 200,
        costPrice: 150,
        stock: 0,
        unit: 'Pcs',
        lowStockAlert: 15, // After buying 5 units, all 125 will be LOW STOCK too!
      });
      bulkItems.push({
        id: `BULK-PI-${i}`,
        productId: pid,
        productName: `Alert Product ${String(i).padStart(3, '0')}`,
        barcode: `8960000${String(i).padStart(6, '0')}`,
        currentStock: 0,
        quantity: 5,
        purchaseCost: 150,
        salePrice: 200,
        discount: 0,
        tax: 0,
        lineTotal: 750,
        batchNumber: `B-${String(i).padStart(3, '0')}`,
        // First 30 expired, next 95 expiring in 5 days (urgent)
        expiryDate: i <= 30 ? '2026-11-10' : '2026-12-04',
      });
    }

    // Add 125 products & purchase in Mart A via /api/store/sync
    const prodSeedRes = await jsonReq(baseUrl, '/api/store/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        action: 'update_stock',
        payload: bulkProducts,
        sourceDeviceId: 'TEST-DEV-A',
      }),
    });
    assert.equal(prodSeedRes.status, 200);

    const bulkPurchaseRes = await jsonReq(baseUrl, '/api/store/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        action: 'create_purchase',
        payload: {
          id: 'PUR-BULK-A',
          purchaseInvoiceNo: 'PINV-BULK-1',
          purchaseDate: '2026-11-28',
          supplierId: 'SUP-A',
          supplierName: 'Mega Pharma',
          supplierInvoiceNo: 'SINV-BULK-1',
          paymentMethod: 'cash',
          subtotal: 125 * 750,
          totalDiscount: 0,
          totalTax: 0,
          grandTotal: 125 * 750,
          amountPaid: 125 * 750,
          remainingBalance: 0,
          status: 'saved',
          createdAt: new Date().toISOString(),
          items: bulkItems,
        },
        sourceDeviceId: 'TEST-DEV-A',
      }),
    });
    assert.equal(bulkPurchaseRes.status, 200);

    // Check summary for Mart A -> 125 batches (30 expired + 95 urgent) + 125 low stock!
    const sumA = await jsonReq(baseUrl, `/api/scale/inventory-alerts/summary?asOfDate=${asOf}`, {
      headers: { Authorization: `Bearer ${tokenA}` },
    });
    assert.equal(sumA.status, 200);
    assert.equal(sumA.data.summary.expiredBatchesCount, 30);
    assert.equal(sumA.data.summary.urgentBatchesCount, 95);
    assert.equal(sumA.data.summary.lowStockOnlyCount, 125);
    assert.equal(sumA.data.summary.dualAlertProductsCount, 125);

    // Check pagination & all=1 (NO 100-item truncation!)
    const page1Exp = await jsonReq(
      baseUrl,
      `/api/scale/inventory-alerts/expiry?asOfDate=${asOf}&status=all_alerts&page=1&pageSize=50`,
      { headers: { Authorization: `Bearer ${tokenA}` } }
    );
    assert.equal(page1Exp.data.totalCount, 125);
    assert.equal(page1Exp.data.items.length, 50);

    const allExp = await jsonReq(
      baseUrl,
      `/api/scale/inventory-alerts/expiry?asOfDate=${asOf}&status=all_alerts&all=1`,
      { headers: { Authorization: `Bearer ${tokenA}` } }
    );
    assert.equal(allExp.data.items.length, 125, 'all=1 must return all 125 records with zero artificial cap');

    // Check CSV export returns 125 data rows (+ 1 header)
    const expCsvRes = await fetch(
      `${baseUrl}/api/scale/inventory-alerts/export?reportType=expiry&format=csv&status=all_alerts&asOfDate=${asOf}`,
      { headers: { Authorization: `Bearer ${tokenA}` } }
    );
    assert.equal(expCsvRes.status, 200);
    const expCsvText = await expCsvRes.text();
    const expCsvLines = expCsvText.trim().split(/\r?\n/);
    assert.equal(expCsvLines.length, 126, 'CSV export must contain header + all 125 rows');

    // Update Min Stock via PATCH without changing product stock (stays 5!)
    const patchMin = await jsonReq(baseUrl, '/api/scale/products/BULK-P-1/min-stock', {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ lowStockAlert: 2 }),
    });
    assert.equal(patchMin.status, 200);
    assert.equal(patchMin.data.product.lowStockAlert, 2);
    assert.equal(patchMin.data.product.stock, 5, 'Setting Min Stock must never alter product stock');

    // Update Alert Settings via PUT
    const putSettings = await jsonReq(baseUrl, '/api/scale/inventory-alerts/settings', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({ urgentDays: 3, expiringSoonDays: 20, runningLowExtraUnits: 3 }),
    });
    assert.equal(putSettings.status, 200);
    assert.equal(putSettings.data.settings.runningLowExtraUnits, 3);

    // Multi-Mart isolation check: Mart B must have 0 alert items!
    const sumB = await jsonReq(baseUrl, `/api/scale/inventory-alerts/summary?asOfDate=${asOf}`, {
      headers: { Authorization: `Bearer ${tokenB}` },
    });
    assert.equal(sumB.status, 200);
    assert.equal(sumB.data.summary.expiredBatchesCount, 0);
    assert.equal(sumB.data.summary.lowStockOnlyCount, 0);
    assert.equal(sumB.data.summary.totalInventoryAlerts, 0);

    // Staff RBAC cost masking on Mart A: create staff without canViewCostAndProfit
    const staffSave = await jsonReq(baseUrl, '/api/store/sync', {
      method: 'POST',
      headers: { Authorization: `Bearer ${tokenA}` },
      body: JSON.stringify({
        action: 'sync_staff',
        payload: [
          {
            id: 'STF-A1',
            employeeId: 'EMP-A1',
            name: 'Cashier',
            phone: '03001112222',
            address: 'Lahore',
            role: 'Cashier',
            department: 'Sales',
            shift: 'Morning',
            salary: 25000,
            joiningDate: asOf,
            username: 'cashier_a',
            newPassword: 'Cashier#123',
            accountStatus: 'active',
            permissions: {
              newSale: true,
              reports: true,
              canAccessReports: true,
              canViewCostAndProfit: false,
            },
            createdAt: asOf,
          },
        ],
        sourceDeviceId: 'TEST-DEV-A',
      }),
    });
    assert.equal(staffSave.status, 200);

    const staffLogin = await jsonReq(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ portal: 'shop', identifier: 'cashier_a', password: 'Cashier#123' }),
    });
    assert.equal(staffLogin.status, 200);
    const staffToken = staffLogin.data.token as string;

    const staffExp = await jsonReq(
      baseUrl,
      `/api/scale/inventory-alerts/expiry?asOfDate=${asOf}&status=all_alerts&page=1&pageSize=10`,
      { headers: { Authorization: `Bearer ${staffToken}` } }
    );
    assert.equal(staffExp.status, 200);
    assert.equal(
      staffExp.data.totalAffectedPurchaseValue,
      null,
      'Staff without cost permission must receive null totalAffectedPurchaseValue'
    );
    assert.equal(staffExp.data.items[0].purchasePrice, null, 'Staff without cost permission must receive null purchasePrice');

    console.log('ALL EXPIRY & LOW STOCK ALERT VERIFICATIONS PASSED!');
  } finally {
    await stopServer(proc);
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
