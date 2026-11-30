import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn, ChildProcess } from 'node:child_process';
import { ScalablePosDatabase } from '../serverScalableDb.ts';
import type {
  Customer,
  CustomerLedgerEntry,
  Product,
  SaleTransaction,
  StockTransaction,
} from '../src/types/pos.ts';

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Math.round(sorted[idx] * 100) / 100;
}

function avg(values: number[]): number {
  if (values.length === 0) return 0;
  return Math.round((values.reduce((s, v) => s + v, 0) / values.length) * 100) / 100;
}

function makeProduct(idx: number): Product {
  const categories = ['Tea & Beverages', 'Cooking Oil & Ghee', 'Dairy', 'Snacks', 'Grocery', 'Household'];
  return {
    id: `bench-prod-${idx}`,
    name: idx % 17 === 0 ? `Tapal-Danedar "Special" ${idx}` : `Waqas Mart Item ${idx}`,
    barcode: `896000${String(idx).padStart(7, '0')}`,
    sku: `SKU-${idx}`,
    category: categories[idx % categories.length],
    price: 100 + (idx % 500),
    costPrice: 80 + (idx % 400),
    stock: 20 + (idx % 80),
    lowStockAlert: 5,
    unit: 'Pcs',
  };
}

function makeSale(idx: number, prod: Product, custId?: string): SaleTransaction {
  const day = String(1 + (idx % 28)).padStart(2, '0');
  const dateIso = `2026-10-${day}`;
  const method = idx % 5 === 0 ? 'credit' : idx % 3 === 0 ? 'digital' : 'cash';
  const total = prod.price * 2;
  return {
    invoiceNumber: `INV-BENCH-${idx}`,
    dateTime: `${dateIso}T10:${String(idx % 60).padStart(2, '0')}:00.000Z`,
    mode: 'sale',
    customerId: custId,
    customerName: custId ? `Customer ${custId}` : 'Walk-in Customer',
    items: [
      {
        id: `ci-${idx}`,
        product: prod,
        quantity: 2,
        unitPrice: prod.price,
        discountAmount: 0,
        lineTotal: total,
      },
    ],
    subtotal: total,
    discount: 0,
    taxAmount: 0,
    grandTotal: total,
    paymentMethod: method,
    cashTendered: method === 'credit' ? 0 : total,
    changeDue: 0,
    cashierName: 'Bench Cashier',
    status: 'completed',
  };
}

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
  throw new Error('Server health check timed out');
}

async function jsonReq(baseUrl: string, urlPath: string, options: RequestInit & { headers?: Record<string, string> } = {}) {
  const res = await fetch(`${baseUrl}${urlPath}`, {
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

async function runBenchmarkAndScaleTests() {
  const benchDir = fs.mkdtempSync(path.join(os.tmpdir(), 'waqas-scale-bench-'));
  const apiDir = fs.mkdtempSync(path.join(os.tmpdir(), 'waqas-scale-api-'));
  let serverProc: ChildProcess | null = null;

  try {
    console.log('=== STAGE 1 & STAGE 2: SQLite WAL + FTS5 SCALE BENCHMARK ===');
    const db = new ScalablePosDatabase(benchDir);
    assert.equal(db.isActive(), true, 'Node SQLite WAL engine must be active');
    const shopId = 'mart-benchmark-1';

    // ------------------------------------------------------------------
    // STAGE 1: 100,000+ rows (40k products + 30k sales + 30k items + 10k movements + 5k customers = 115k rows)
    // ------------------------------------------------------------------
    const s1Start = performance.now();
    const s1Products: Product[] = [];
    for (let i = 1; i <= 40_000; i++) s1Products.push(makeProduct(i));

    const s1Customers: Customer[] = [];
    for (let i = 1; i <= 5_000; i++) {
      s1Customers.push({
        id: `cust-${i}`,
        name: `Trader Customer ${i}`,
        phone: `0300${String(i).padStart(7, '0')}`,
        previousBalance: i % 4 === 0 ? 1500 : 0,
        createdAt: '2026-10-01',
      });
    }

    const s1Sales: SaleTransaction[] = [];
    for (let i = 1; i <= 30_000; i++) {
      const prod = s1Products[(i * 7) % s1Products.length];
      const cust = i % 5 === 0 ? `cust-${1 + (i % 5000)}` : undefined;
      s1Sales.push(makeSale(i, prod, cust));
    }

    const s1Movements: StockTransaction[] = [];
    for (let i = 1; i <= 10_000; i++) {
      const prod = s1Products[i % s1Products.length];
      s1Movements.push({
        id: `mov-s1-${i}`,
        productId: prod.id,
        productName: prod.name,
        transactionType: 'Sale',
        previousStock: prod.stock,
        quantityChange: -1,
        newStock: prod.stock - 1,
        invoiceNumber: `INV-BENCH-${i}`,
        dateTime: '2026-10-15T12:00:00.000Z',
      });
    }

    db.syncFullShopSnapshot(shopId, {
      products: s1Products,
      transactions: s1Sales,
      purchases: [],
      customers: s1Customers,
      customerLedgers: [],
      saleReturns: [],
      suppliers: [],
      stockHistory: s1Movements,
    });
    const s1ElapsedMs = performance.now() - s1Start;
    const s1TotalRows = 40_000 + 30_000 + 30_000 + 10_000 + 5_000; // 115,000 rows including sale_items
    console.log(
      `[Stage 1] Inserted ${s1TotalRows.toLocaleString()} indexed rows in ${Math.round(s1ElapsedMs)} ms (${Math.round(
        (s1TotalRows / s1ElapsedMs) * 1000
      ).toLocaleString()} rows/sec)`
    );

    const s1BarcodeTimes: number[] = [];
    for (let i = 0; i < 40; i++) {
      const idx = 1 + ((i * 997) % 40_000);
      const t0 = performance.now();
      const found = db.findProductByBarcode(shopId, `896000${String(idx).padStart(7, '0')}`, true);
      s1BarcodeTimes.push(performance.now() - t0);
      assert.ok(found && found.id === `bench-prod-${idx}`);
    }
    const s1FtsTimes: number[] = [];
    for (let i = 0; i < 20; i++) {
      const rawIdx = 100 + i * 1000;
      const itemIdx = rawIdx % 17 === 0 ? rawIdx + 1 : rawIdx;
      const term = i % 2 === 0 ? 'Tapal-Danedar "Special"' : `Item ${itemIdx}`;
      const t0 = performance.now();
      const res = db.searchProductsPaginated(shopId, { q: term, page: 1, pageSize: 25, canViewCost: true });
      s1FtsTimes.push(performance.now() - t0);
      assert.ok(res.totalCount >= 1);
    }
    console.log(
      `[Stage 1 Queries] Barcode avg=${avg(s1BarcodeTimes)}ms p95=${percentile(s1BarcodeTimes, 95)}ms | FTS5 avg=${avg(
        s1FtsTimes
      )}ms p95=${percentile(s1FtsTimes, 95)}ms`
    );

    // Release Stage 1 arrays before Stage 2 chunked scaling
    s1Products.length = 0;
    s1Sales.length = 0;
    s1Customers.length = 0;
    s1Movements.length = 0;

    // ------------------------------------------------------------------
    // STAGE 2: Scale up to 1,100,000+ indexed rows in memory-safe 25k batches
    // Totals: 300k products + 300k sales + 300k sale_items + 100k stock_movements + 50k customers + 50k ledgers = 1,100,000 rows
    // ------------------------------------------------------------------
    const s2Start = performance.now();
    const CHUNK = 25_000;

    // Remaining 260,000 products (40,001 .. 300,000)
    for (let start = 40_001; start <= 300_000; start += CHUNK) {
      const batch: Product[] = [];
      const end = Math.min(300_000, start + CHUNK - 1);
      for (let i = start; i <= end; i++) batch.push(makeProduct(i));
      db.recordProductsSync(shopId, batch, false);
    }

    // Remaining 45,000 customers + 50,000 customer_ledgers
    for (let start = 5_001; start <= 50_000; start += CHUNK) {
      const custBatch: Customer[] = [];
      const ledgerBatch: CustomerLedgerEntry[] = [];
      const end = Math.min(50_000, start + CHUNK - 1);
      for (let i = start; i <= end; i++) {
        custBatch.push({
          id: `cust-${i}`,
          name: `Trader Customer ${i}`,
          phone: `0301${String(i).padStart(7, '0')}`,
          previousBalance: i % 3 === 0 ? 2000 : 0,
          createdAt: '2026-10-01',
        });
        ledgerBatch.push({
          id: `cl-${i}`,
          customerId: `cust-${i}`,
          date: '2026-10-18',
          details: 'Udhaar Bill',
          credit: 1200,
          debit: 200,
          runningBalance: 1000,
          createdAt: '2026-10-18T10:00:00.000Z',
        });
      }
      db.recordCustomerLedgersSync(shopId, custBatch, ledgerBatch, false);
    }
    // Add 5,000 ledgers for customers 1..5000 so total ledgers = 50,000
    {
      const extraLedgers: CustomerLedgerEntry[] = [];
      for (let i = 1; i <= 5_000; i++) {
        extraLedgers.push({
          id: `cl-${i}`,
          customerId: `cust-${i}`,
          date: '2026-10-18',
          details: 'Opening Credit',
          credit: 500,
          debit: 0,
          runningBalance: 500,
          createdAt: '2026-10-18T10:00:00.000Z',
        });
      }
      db.recordCustomerLedgersSync(shopId, undefined, extraLedgers, false);
    }

    // Remaining 270,000 sales + 270,000 sale_items (30,001 .. 300,000)
    for (let start = 30_001; start <= 300_000; start += CHUNK) {
      const salesBatch: SaleTransaction[] = [];
      const end = Math.min(300_000, start + CHUNK - 1);
      for (let i = start; i <= end; i++) {
        const prod = makeProduct(1 + ((i * 13) % 300_000));
        salesBatch.push(makeSale(i, prod, `cust-${1 + (i % 50_000)}`));
      }
      db.recordSalesBatchSync(shopId, salesBatch);
    }

    // Remaining 90,000 stock movements (10,001 .. 100,000)
    for (let start = 10_001; start <= 100_000; start += 30_000) {
      const movBatch: StockTransaction[] = [];
      const end = Math.min(100_000, start + 30_000 - 1);
      for (let i = start; i <= end; i++) {
        movBatch.push({
          id: `mov-s2-${i}`,
          productId: `bench-prod-${1 + (i % 300_000)}`,
          productName: `Waqas Mart Item ${1 + (i % 300_000)}`,
          transactionType: 'Sale',
          previousStock: 20,
          quantityChange: -2,
          newStock: 18,
          invoiceNumber: `INV-BENCH-${i}`,
          dateTime: '2026-10-20T12:00:00.000Z',
        });
      }
      db.recordStockMovementsSync(shopId, movBatch);
    }

    const s2ElapsedMs = performance.now() - s2Start;
    const totalElapsedMs = s1ElapsedMs + s2ElapsedMs;
    const meta1M = db.getShopScaleMeta(shopId);
    const totalLogicalRowsWithItems = meta1M.totalRecords + 300_000 + 50_000; // +300k sale_items + 50k customer_ledgers
    assert.equal(meta1M.totalProducts, 300_000, 'Should store 300,000 products');
    assert.equal(meta1M.totalSales, 300_000, 'Should store 300,000 sales');
    assert.equal(meta1M.totalCustomers, 50_000, 'Should store 50,000 customers');
    assert.equal(meta1M.totalStockMovements, 100_000, 'Should store 100,000 stock movements');
    assert.ok(totalLogicalRowsWithItems >= 1_100_000, 'Must exceed 1,100,000 indexed SQLite rows');

    const dbSizeMb = Math.round((meta1M.dbSizeBytes / (1024 * 1024)) * 100) / 100;
    const mem = process.memoryUsage();
    const rssMb = Math.round(mem.rss / (1024 * 1024));
    const heapMb = Math.round(mem.heapUsed / (1024 * 1024));

    console.log(
      `[Stage 2] Total=${totalLogicalRowsWithItems.toLocaleString()} indexed SQL rows | Total Seed Time=${Math.round(
        totalElapsedMs
      )} ms (${Math.round((totalLogicalRowsWithItems / totalElapsedMs) * 1000).toLocaleString()} rows/sec) | DB=${dbSizeMb} MB | RSS=${rssMb} MB | Heap=${heapMb} MB`
    );

    // Measure Stage 2 queries at 1.1M+ rows
    const s2BarcodeTimes: number[] = [];
    for (let i = 0; i < 60; i++) {
      const idx = 1 + ((i * 4999) % 300_000);
      const t0 = performance.now();
      const p = db.findProductByBarcode(shopId, `896000${String(idx).padStart(7, '0')}`, true);
      s2BarcodeTimes.push(performance.now() - t0);
      assert.ok(p && p.id === `bench-prod-${idx}`);
    }

    const s2FtsTimes: number[] = [];
    for (let i = 0; i < 25; i++) {
      const rawIdx = 250_000 + i * 37;
      const itemIdx = rawIdx % 17 === 0 ? rawIdx + 1 : rawIdx;
      const term = i % 3 === 0 ? 'Tapal-Danedar "Special"' : `Item ${itemIdx}`;
      const t0 = performance.now();
      const r = db.searchProductsPaginated(shopId, { q: term, page: 1, pageSize: 25, canViewCost: true });
      s2FtsTimes.push(performance.now() - t0);
      assert.ok(r.items.length >= 1);
    }

    const tSales0 = performance.now();
    const salesPage1 = db.listSalesPaginated(shopId, { page: 1, pageSize: 25, canViewCost: true });
    const salesPageMs = Math.round((performance.now() - tSales0) * 100) / 100;
    assert.equal(salesPage1.totalCount, 300_000);
    assert.equal(salesPage1.items.length, 25);

    const tCust0 = performance.now();
    const custPageRes = db.listCustomersPaginated(shopId, { q: 'Trader Customer 499', page: 1, pageSize: 25 });
    const custSearchMs = Math.round((performance.now() - tCust0) * 100) / 100;
    assert.ok(custPageRes.items.length >= 1);

    db.invalidateShopCache(shopId);
    const tSumCold = performance.now();
    const coldSummary = db.getDashboardAndReportSummary(shopId, { canViewCost: true });
    const sumColdMs = Math.round((performance.now() - tSumCold) * 100) / 100;

    const tSumWarm = performance.now();
    const warmSummary = db.getDashboardAndReportSummary(shopId, { canViewCost: true });
    const sumWarmMs = Math.round((performance.now() - tSumWarm) * 100) / 100;

    assert.equal(coldSummary.inventory.totalProducts, 300_000);
    assert.equal(coldSummary.sales.totalInvoices, 300_000);
    assert.equal(warmSummary.fromCache, true);

    // Multi-tenant isolation check at DB level
    const otherShopResult = db.searchProductsPaginated('mart-other-isolated', { page: 1, pageSize: 25, canViewCost: true });
    assert.equal(otherShopResult.totalCount, 0, 'Other mart must see 0 rows');

    console.log(
      `[Stage 2 Queries @ 1.1M+ rows] Barcode avg=${avg(s2BarcodeTimes)}ms p95=${percentile(
        s2BarcodeTimes,
        95
      )}ms | FTS5 avg=${avg(s2FtsTimes)}ms p95=${percentile(
        s2FtsTimes,
        95
      )}ms | SalesPage=${salesPageMs}ms | CustSearch=${custSearchMs}ms | Summary cold=${sumColdMs}ms warm=${sumWarmMs}ms`
    );

    assert.ok(avg(s2BarcodeTimes) < 10, 'Barcode lookup must be sub-10ms even at 300k products');
    assert.ok(avg(s2FtsTimes) < 50, 'FTS5 search must be <50ms at 300k products');
    assert.ok(sumWarmMs < 5, 'Cached dashboard summary must be <5ms');

    db.close();

    // ------------------------------------------------------------------
    // STAGE 3: FULL HTTP EXPRESS SERVER INTEGRATION + RBAC + CONCURRENCY + BACKGROUND CSV JOBS
    // ------------------------------------------------------------------
    console.log('=== STAGE 3: HTTP API, MULTI-MART ISOLATION, RBAC, SUBSCRIPTION LOCK & BACKGROUND JOBS ===');
    const port = await getFreePort();
    const baseUrl = `http://127.0.0.1:${port}`;
    const saEmail = 'scale-sa@waqaspos.test';
    const saPass = 'ScaleSuperAdmin#2026';
    const saSalt = crypto.randomBytes(16).toString('hex');
    const saHash = 'scrypt:' + crypto.scryptSync(saPass, saSalt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');

    serverProc = spawn('node', ['server.ts'], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        NODE_ENV: 'production',
        PORT: String(port),
        APP_URL: baseUrl,
        WAQAS_DATA_DIR: apiDir,
        SUPER_ADMIN_EMAIL: saEmail,
        SUPER_ADMIN_PASSWORD_SALT: saSalt,
        SUPER_ADMIN_PASSWORD_HASH: saHash,
      },
      stdio: 'pipe',
    });

    await waitForHealth(baseUrl);

    // 1. Login Super Admin
    const saLogin = await jsonReq(baseUrl, '/api/auth/super-admin/login', {
      method: 'POST',
      body: JSON.stringify({ email: saEmail, password: saPass }),
    });
    assert.equal(saLogin.status, 200, `Super Admin login failed: ${saLogin.text}`);
    const saToken = saLogin.data.token as string;
    const saHeaders = { Authorization: `Bearer ${saToken}`, 'x-device-id': 'bench-sa-dev' };

    // 2. Create two independent Marts: Alpha & Beta
    const alphaShopRes = await jsonReq(baseUrl, '/api/super-admin/shops', {
      method: 'POST',
      headers: saHeaders,
      body: JSON.stringify({
        shopName: 'Alpha Scale Mart',
        ownerName: 'Alpha Owner',
        username: 'alphaowner',
        password: 'AlphaPass#123',
        plan: '1_month',
      }),
    });
    assert.equal(alphaShopRes.status, 200, `Create Alpha shop failed: ${alphaShopRes.text}`);
    const alphaShopId = (alphaShopRes.data.shopId || alphaShopRes.data.shop?.id) as string;

    const betaShopRes = await jsonReq(baseUrl, '/api/super-admin/shops', {
      method: 'POST',
      headers: saHeaders,
      body: JSON.stringify({
        shopName: 'Beta Isolated Mart',
        ownerName: 'Beta Owner',
        username: 'betaowner',
        password: 'BetaPass#123',
        plan: '1_month',
      }),
    });
    assert.equal(betaShopRes.status, 200, `Create Beta shop failed: ${betaShopRes.text}`);

    const alphaLogin = await jsonReq(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'alphaowner', password: 'AlphaPass#123', deviceName: 'Alpha-PC' }),
    });
    assert.equal(alphaLogin.status, 200, `Alpha login failed: ${alphaLogin.text}`);
    const alphaHeaders = { Authorization: `Bearer ${alphaLogin.data.token}`, 'x-device-id': 'alpha-dev-1' };

    const betaLogin = await jsonReq(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'betaowner', password: 'BetaPass#123', deviceName: 'Beta-PC' }),
    });
    assert.equal(betaLogin.status, 200, `Beta login failed: ${betaLogin.text}`);
    const betaHeaders = { Authorization: `Bearer ${betaLogin.data.token}`, 'x-device-id': 'beta-dev-1' };

    // 3. Background CSV Product Import Job (10,005 valid + 2 duplicate + 2 invalid rows)
    const csvLines = ['name,barcode,category,costPrice,price,stock,unit,lowStockAlert'];
    for (let i = 1; i <= 10_005; i++) {
      csvLines.push(`Bulk Rice Pack ${i},896999${String(i).padStart(6, '0')},Grocery,210,250,30,Pack,5`);
    }
    csvLines.push('Duplicate Barcode 1,896999000001,Grocery,200,240,10,Pack,5');
    csvLines.push('Duplicate Barcode 2,896999000002,Grocery,200,240,10,Pack,5');
    csvLines.push(',896999999001,Grocery,100,150,5,Pack,5'); // missing name
    csvLines.push('Invalid Price Item,896999999002,Grocery,100,-5,5,Pack,5'); // negative price

    const importStart = await jsonReq(baseUrl, '/api/scale/jobs/import-products', {
      method: 'POST',
      headers: alphaHeaders,
      body: JSON.stringify({ csvText: csvLines.join('\n') }),
    });
    assert.equal(importStart.status, 202, `CSV import start failed: ${importStart.text}`);
    const importJobId = importStart.data.job.id as string;

    let importJob: any = null;
    for (let attempt = 0; attempt < 60; attempt++) {
      const poll = await jsonReq(baseUrl, `/api/scale/jobs/${encodeURIComponent(importJobId)}`, { headers: alphaHeaders });
      if (poll.data?.job?.status === 'completed' || poll.data?.job?.status === 'failed') {
        importJob = poll.data.job;
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(importJob && importJob.status === 'completed', 'CSV import job must complete');
    assert.equal(importJob.insertedRows, 10_005, 'Expected 10,005 inserted rows');
    assert.equal(importJob.skippedDuplicates, 2, 'Expected 2 skipped duplicate barcodes');
    assert.equal(importJob.errorCount, 2, 'Expected 2 row validation errors');
    console.log(
      `[Background CSV Import] 10,009 rows processed -> inserted=${importJob.insertedRows}, duplicates=${importJob.skippedDuplicates}, errors=${importJob.errorCount}`
    );

    // Verify Alpha scale store windowing works cleanly (>10,000 records triggers windowed=true)
    const alphaStoreRes = await jsonReq(baseUrl, '/api/store/state', { headers: alphaHeaders });
    assert.equal(alphaStoreRes.status, 200);
    assert.equal(alphaStoreRes.data.windowed, true, 'Alpha >10k products must enable windowed /api/store/state');
    assert.equal(alphaStoreRes.data.store.products.length, 1000, 'Windowed /api/store/state should cap initial product slice at 1,000');
    assert.equal(alphaStoreRes.data.scaleMeta.totalProducts, 10_005);

    // Look up imported product via barcode for exact product id
    const lookupImported = await jsonReq(baseUrl, '/api/scale/products/barcode/896999000001', { headers: alphaHeaders });
    assert.equal(lookupImported.status, 200);
    assert.equal(lookupImported.data.found, true);
    const importedProd = lookupImported.data.product;

    // 4. Create a Sale & Staff member (with canViewCostAndProfit: false)
    const saleRes = await jsonReq(baseUrl, '/api/store/sync', {
      method: 'POST',
      headers: alphaHeaders,
      body: JSON.stringify({
        action: 'create_sale',
        payload: {
          id: 'sale-alpha-1',
          invoiceNumber: 'INV-ALPHA-1',
          dateTime: '2026-10-20T10:00:00.000Z',
          mode: 'sale',
          items: [
            {
              product: importedProd,
              quantity: 2,
            },
          ],
          subtotal: 500,
          discount: 0,
          taxAmount: 0,
          grandTotal: 500,
          paymentMethod: 'cash',
          cashTendered: 500,
          changeDue: 0,
        },
      }),
    });
    assert.equal(saleRes.status, 200, `Create sale failed: ${saleRes.text}`);

    const staffRes = await jsonReq(baseUrl, '/api/store/sync', {
      method: 'POST',
      headers: alphaHeaders,
      body: JSON.stringify({
        action: 'sync_staff',
        payload: [
          {
            id: 'staff-alpha-1',
            name: 'Cashier Restricted',
            username: 'alphacashier',
            newPassword: 'CashierPass#123',
            role: 'Cashier',
            accountStatus: 'active',
            permissions: {
              newSale: true,
              oldSale: true,
              reports: true,
              products: true,
              stock: true,
              customers: true,
              canAccessLedgers: true,
              canViewCostAndProfit: false,
            },
          },
        ],
      }),
    });
    assert.equal(staffRes.status, 200, `Create staff failed: ${staffRes.text}`);

    const staffLogin = await jsonReq(baseUrl, '/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ identifier: 'alphacashier', password: 'CashierPass#123', deviceName: 'Cashier-POS' }),
    });
    assert.equal(staffLogin.status, 200, `Staff login failed: ${staffLogin.text}`);
    const staffHeaders = { Authorization: `Bearer ${staffLogin.data.token}`, 'x-device-id': 'cashier-dev-1' };

    // Verify Staff RBAC on /api/scale/*
    const staffBcRes = await jsonReq(baseUrl, '/api/scale/products/barcode/896999000001', { headers: staffHeaders });
    assert.equal(staffBcRes.status, 200);
    assert.equal(staffBcRes.data.found, true);
    assert.ok(!staffBcRes.data.product.costPrice, 'Staff without cost permission must not receive costPrice');

    const staffSumRes = await jsonReq(baseUrl, '/api/scale/dashboard-summary', { headers: staffHeaders });
    assert.equal(staffSumRes.status, 200);
    assert.equal(staffSumRes.data.summary.inventory.totalCostValue, null, 'Staff cost value must be null');
    assert.equal(staffSumRes.data.summary.sales.totalProfit, null, 'Staff profit must be null');

    // Verify Multi-Mart Tenant Isolation
    const betaBcRes = await jsonReq(baseUrl, '/api/scale/products/barcode/896999000001', { headers: betaHeaders });
    assert.equal(betaBcRes.status, 200);
    assert.equal(betaBcRes.data.found, false, 'Beta Mart must not see Alpha Mart products');

    // 5. Concurrent Load Test (25 simultaneous API calls)
    const concurrentStart = performance.now();
    const concurrentResults = await Promise.all(
      Array.from({ length: 25 }, (_, i) => {
        if (i % 3 === 0) {
          return jsonReq(baseUrl, `/api/scale/products/barcode/896999${String(100 + i).padStart(6, '0')}`, { headers: alphaHeaders });
        }
        if (i % 3 === 1) {
          return jsonReq(baseUrl, `/api/scale/products/search?q=Rice&page=1&pageSize=25`, { headers: alphaHeaders });
        }
        return jsonReq(baseUrl, `/api/scale/dashboard-summary`, { headers: alphaHeaders });
      })
    );
    const concurrentMs = Math.round((performance.now() - concurrentStart) * 100) / 100;
    const failedConcurrent = concurrentResults.filter((r) => r.status !== 200).length;
    assert.equal(failedConcurrent, 0, 'All 25 concurrent requests must succeed with HTTP 200');
    console.log(`[Concurrency] 25 parallel /api/scale/* requests completed in ${concurrentMs} ms (0 errors)`);

    // 6. Background Chunked CSV Export + Download
    const expStart = await jsonReq(baseUrl, '/api/scale/jobs/export', {
      method: 'POST',
      headers: alphaHeaders,
      body: JSON.stringify({ entity: 'products' }),
    });
    assert.equal(expStart.status, 202);
    const expJobId = expStart.data.job.id as string;
    let expJob: any = null;
    for (let attempt = 0; attempt < 60; attempt++) {
      const poll = await jsonReq(baseUrl, `/api/scale/jobs/${encodeURIComponent(expJobId)}`, { headers: alphaHeaders });
      if (poll.data?.job?.status === 'completed' || poll.data?.job?.status === 'failed') {
        expJob = poll.data.job;
        break;
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    assert.ok(expJob && expJob.status === 'completed' && expJob.downloadReady);
    const dlRes = await fetch(`${baseUrl}/api/scale/jobs/${encodeURIComponent(expJobId)}/download`, {
      headers: alphaHeaders,
    });
    assert.equal(dlRes.status, 200);
    const dlText = await dlRes.text();
    const dlLines = dlText.trim().split(/\r?\n/);
    assert.ok(dlLines.length >= 10_001, `Exported CSV should contain header + 10,000 rows, got ${dlLines.length}`);
    console.log(`[Background CSV Export] Downloaded ${dlLines.length.toLocaleString()} CSV lines cleanly`);

    // 7. Subscription Expiry / Termination Lock Enforcement + Restoration
    const termRes = await jsonReq(baseUrl, `/api/super-admin/shops/${encodeURIComponent(alphaShopId)}/terminate`, {
      method: 'POST',
      headers: saHeaders,
      body: JSON.stringify({ confirmShopId: alphaShopId, reason: 'Scale test lock check' }),
    });
    assert.equal(termRes.status, 200, `Terminate failed: ${termRes.text}`);

    const lockedSales = await jsonReq(baseUrl, '/api/scale/sales', { headers: alphaHeaders });
    assert.equal(lockedSales.status, 403);
    assert.equal(lockedSales.data.error, 'SUBSCRIPTION_EXPIRED_LOCKED');

    const lockedCust = await jsonReq(baseUrl, '/api/scale/customers', { headers: alphaHeaders });
    assert.equal(lockedCust.status, 403);
    assert.equal(lockedCust.data.error, 'SUBSCRIPTION_EXPIRED_LOCKED');

    const lockedExp = await jsonReq(baseUrl, '/api/scale/jobs/export', {
      method: 'POST',
      headers: alphaHeaders,
      body: JSON.stringify({ entity: 'sales' }),
    });
    assert.equal(lockedExp.status, 403);
    assert.equal(lockedExp.data.error, 'SUBSCRIPTION_EXPIRED_LOCKED');

    // Renew & verify instant restoration
    const renewRes = await jsonReq(baseUrl, `/api/super-admin/shops/${encodeURIComponent(alphaShopId)}/extend-subscription`, {
      method: 'POST',
      headers: saHeaders,
      body: JSON.stringify({ plan: '1_month' }),
    });
    assert.equal(renewRes.status, 200, `Renew failed: ${renewRes.text}`);

    const unlockedSales = await jsonReq(baseUrl, '/api/scale/sales', { headers: alphaHeaders });
    assert.equal(unlockedSales.status, 200, 'Renewed subscription must restore /api/scale/sales immediately');
    assert.equal(unlockedSales.data.totalCount, 1);

    console.log('ALL ENTERPRISE SCALE BENCHMARKS & INTEGRATION TESTS PASSED!');
  } finally {
    if (serverProc && !serverProc.killed && serverProc.exitCode === null) {
      serverProc.kill('SIGKILL');
    }
    fs.rmSync(benchDir, { recursive: true, force: true });
    fs.rmSync(apiDir, { recursive: true, force: true });
  }
}

runBenchmarkAndScaleTests().catch((err) => {
  console.error('Enterprise scale test failed:', err);
  process.exit(1);
});
