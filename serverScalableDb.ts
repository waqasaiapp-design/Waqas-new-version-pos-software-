import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import type {
  CategoryInfo,
  CombinedInventoryAlertRow,
  Customer,
  CustomerLedgerEntry,
  ExpenseEntry,
  ExpiryAlertRow,
  InventoryAlertSettings,
  InventoryAlertSummaryTotals,
  LowStockAlertRow,
  Product,
  ProductBatch,
  PurchaseReturn,
  PurchaseTransaction,
  SaleReturn,
  SaleTransaction,
  StockTransaction,
  Supplier,
  SupplierLedgerEntry,
} from './src/types/pos.ts';
import {
  classifyExpiryStatus,
  classifyStockStatus,
  getLocalTodayIsoDate,
  isoDateToUtcMs,
  normalizeInventoryAlertSettings,
  parseExpiryDateIso,
} from './src/utils/inventoryAlerts.ts';

let sqliteModule: { DatabaseSync: new (path: string) => any } | null = null;
try {
  const req =
    typeof require === 'function'
      ? require
      : createRequire(
          typeof import.meta !== 'undefined' && typeof import.meta.url === 'string' && import.meta.url
            ? import.meta.url
            : path.join(process.cwd(), 'package.json')
        );
  // Dynamically resolved so bundlers/older Node runtimes degrade gracefully if unavailable
  sqliteModule = req('node:' + 'sqlite');
} catch {
  sqliteModule = null;
}

export interface ScaleEngineCapabilities {
  sqliteAvailable: boolean;
  engineName: string;
  nodeVersion: string;
  systemTotalRamMb: number;
  systemFreeRamMb: number;
  singleNodeRecommendedMaxRows: string;
  multiTenantCloudUpgradeNote: string;
}

export function getScaleEngineCapabilities(): ScaleEngineCapabilities {
  const totalMb = Math.round(os.totalmem() / (1024 * 1024));
  const freeMb = Math.round(os.freemem() / (1024 * 1024));
  return {
    sqliteAvailable: Boolean(sqliteModule?.DatabaseSync),
    engineName: sqliteModule?.DatabaseSync ? 'SQLite WAL (Indexed + FTS5)' : 'JSON Fallback',
    nodeVersion: process.version,
    systemTotalRamMb: totalMb,
    systemFreeRamMb: freeMb,
    singleNodeRecommendedMaxRows: sqliteModule?.DatabaseSync
      ? '1M - 10M+ rows on persistent local SSD (single-node Express/Railway)'
      : 'Up to 25,000 rows in JSON mode',
    multiTenantCloudUpgradeNote:
      'For 50M-100M+ rows across multi-container deployments or Vercel Serverless (ephemeral /tmp), a managed PostgreSQL / Cloud SQL database with table partitioning and read replicas is required.',
  };
}

function parseTimestampMs(raw?: string | number | null): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (!raw || typeof raw !== 'string') return 0;
  const trimmed = raw.trim();
  if (!trimmed) return 0;
  const direct = Date.parse(trimmed);
  if (Number.isFinite(direct)) return direct;
  // Handle DD/MM/YYYY or DD/MM/YYYY, HH:MM
  const dmy = trimmed.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[,\s]+(\d{1,2}):(\d{2}))?/);
  if (dmy) {
    const day = Number(dmy[1]);
    const month = Number(dmy[2]) - 1;
    const year = Number(dmy[3]);
    const hr = dmy[4] ? Number(dmy[4]) : 0;
    const min = dmy[5] ? Number(dmy[5]) : 0;
    const dt = new Date(year, month, day, hr, min, 0, 0);
    return Number.isFinite(dt.getTime()) ? dt.getTime() : 0;
  }
  return 0;
}

function roundMoney(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100;
}

export interface PaginatedResult<T> {
  items: T[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
  queryTimeMs: number;
}

export interface BackgroundJobRecord {
  id: string;
  shopId: string;
  jobType: 'import_products' | 'export_products' | 'export_sales' | 'export_purchases' | 'export_customers' | 'export_expenses';
  status: 'queued' | 'running' | 'completed' | 'failed';
  totalRows: number;
  processedRows: number;
  insertedRows: number;
  updatedRows: number;
  skippedDuplicates: number;
  errorCount: number;
  errors: Array<{ row: number; reason: string; identifier?: string }>;
  fileName?: string;
  downloadReady: boolean;
  message: string;
  createdAt: string;
  updatedAt: string;
  finishedAt?: string;
}

export interface ShopDashboardSummary {
  shopId: string;
  generatedAt: string;
  queryTimeMs: number;
  fromCache: boolean;
  inventory: {
    totalProducts: number;
    lowStockCount: number;
    outOfStockCount: number;
    totalUnitsInStock: number;
    totalCostValue: number | null;
    totalRetailValue: number;
  };
  sales: {
    totalInvoices: number;
    grossSalesRevenue: number;
    totalProfit: number | null;
    cashSalesTotal: number;
    creditSalesTotal: number;
    cardSalesTotal: number;
    returnsCount: number;
    returnsTotal: number;
  };
  purchases: {
    totalInvoices: number;
    totalAmount: number;
    paidAmount: number;
    payableBalance: number;
  };
  accounts: {
    totalCustomers: number;
    totalCustomerUdhaar: number;
    totalSuppliers: number;
    totalSupplierPayable: number;
    totalExpenses: number;
    expensesCount: number;
  };
  dailyBreakdown: Array<{
    day: string;
    salesCount: number;
    revenue: number;
    profit: number | null;
  }>;
}

export interface StoreScaleMeta {
  sqliteActive: boolean;
  engineName: string;
  totalProducts: number;
  totalSales: number;
  totalPurchases: number;
  totalCustomers: number;
  totalStockMovements: number;
  totalExpenses: number;
  totalRecords: number;
  dbSizeBytes: number;
}

export interface StoreSnapshotInput {
  products: Product[];
  transactions: SaleTransaction[];
  purchases: PurchaseTransaction[];
  customers: Customer[];
  customerLedgers: CustomerLedgerEntry[];
  saleReturns: SaleReturn[];
  suppliers: Supplier[];
  stockHistory?: StockTransaction[];
  purchaseReturns?: PurchaseReturn[];
  supplierLedgers?: SupplierLedgerEntry[];
  expenses?: ExpenseEntry[];
  categories?: CategoryInfo[];
  productBatches?: ProductBatch[];
  inventoryAlertSettings?: InventoryAlertSettings;
  syncVersion?: number;
  lastUpdated?: string;
}

export class ScalablePosDatabase {
  private db: any = null;
  private dbPath: string;
  private exportDir: string;
  private migratedShops = new Set<string>();
  private summaryCache = new Map<string, { expiresAt: number; data: ShopDashboardSummary }>();
  private ftsAvailable = false;
  private stmtFindById: any = null;
  private stmtFindByBarcode: any = null;

  constructor(dataDir: string) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.dbPath = path.join(dataDir, 'waqas_pos_scale.db');
    this.exportDir = path.join(dataDir, 'exports');
    fs.mkdirSync(this.exportDir, { recursive: true });

    if (!sqliteModule?.DatabaseSync) {
      return;
    }

    try {
      this.db = new sqliteModule.DatabaseSync(this.dbPath);
      this.db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA temp_store = MEMORY;
        PRAGMA cache_size = -131072;
        PRAGMA mmap_size = 1073741824;
        PRAGMA busy_timeout = 5000;
      `);
      this.initializeSchema();
    } catch (err) {
      console.warn('[ScalablePosDatabase] SQLite init fallback to memory/JSON:', err);
      this.db = null;
    }
  }

  public isActive(): boolean {
    return Boolean(this.db);
  }

  public getDbPath(): string {
    return this.dbPath;
  }

  public getExportDir(): string {
    return this.exportDir;
  }

  public close(): void {
    this.stmtFindById = null;
    this.stmtFindByBarcode = null;
    try {
      this.db?.close?.();
    } catch {}
    this.db = null;
  }

  public invalidateShopCache(shopId: string): void {
    for (const key of this.summaryCache.keys()) {
      if (key.startsWith(`${shopId}|`)) {
        this.summaryCache.delete(key);
      }
    }
  }

  public deleteShopData(shopId: string): void {
    const cleanId = String(shopId || '').trim();
    if (!cleanId) return;
    this.migratedShops.delete(cleanId);
    this.invalidateShopCache(cleanId);
    if (!this.db) return;

    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (this.ftsAvailable) {
        this.db
          .prepare('DELETE FROM products_fts WHERE rowid IN (SELECT rowid FROM products WHERE shop_id = ?)')
          .run(cleanId);
      }
      const tables = [
        'products',
        'product_batches',
        'sales',
        'sale_items',
        'purchases',
        'purchase_items',
        'stock_movements',
        'customers',
        'customer_ledgers',
        'suppliers',
        'supplier_ledgers',
        'expenses',
        'sale_returns',
        'purchase_returns',
        'shop_summary_stats',
        'background_jobs',
        'shop_meta',
      ];
      for (const tbl of tables) {
        this.db.prepare(`DELETE FROM ${tbl} WHERE shop_id = ?`).run(cleanId);
      }
      this.db.exec('COMMIT');
      try {
        this.db.exec('PRAGMA wal_checkpoint(PASSIVE)');
      } catch {}
    } catch {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
    }
  }

  private initializeSchema(): void {
    if (!this.db) return;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS shop_meta (
        shop_id TEXT PRIMARY KEY,
        sync_version INTEGER NOT NULL DEFAULT 1,
        migrated_at TEXT NOT NULL,
        last_updated TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS products (
        shop_id TEXT NOT NULL,
        id TEXT NOT NULL,
        barcode TEXT NOT NULL DEFAULT '',
        sku TEXT NOT NULL DEFAULT '',
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT '',
        supplier_id TEXT NOT NULL DEFAULT '',
        price REAL NOT NULL DEFAULT 0,
        cost_price REAL NOT NULL DEFAULT 0,
        stock REAL NOT NULL DEFAULT 0,
        low_stock_alert REAL NOT NULL DEFAULT 5,
        has_min_stock INTEGER NOT NULL DEFAULT 0,
        expiry_date TEXT NOT NULL DEFAULT '',
        expiry_date_ms INTEGER,
        batch_number TEXT NOT NULL DEFAULT '',
        last_purchase_date TEXT NOT NULL DEFAULT '',
        primary_supplier_id TEXT NOT NULL DEFAULT '',
        primary_supplier_name TEXT NOT NULL DEFAULT '',
        unit TEXT NOT NULL DEFAULT 'Pcs',
        updated_at_ms INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (shop_id, id)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_products_shop_barcode_uniq
        ON products(shop_id, barcode) WHERE barcode != '';
      CREATE INDEX IF NOT EXISTS idx_products_shop_sku
        ON products(shop_id, sku) WHERE sku != '';
      CREATE INDEX IF NOT EXISTS idx_products_shop_cat_name
        ON products(shop_id, category, name COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS idx_products_shop_name
        ON products(shop_id, name COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS idx_products_shop_stock
        ON products(shop_id, stock);
      CREATE INDEX IF NOT EXISTS idx_products_shop_supplier
        ON products(shop_id, supplier_id) WHERE supplier_id != '';

      CREATE TABLE IF NOT EXISTS product_batches (
        shop_id TEXT NOT NULL,
        id TEXT NOT NULL,
        product_id TEXT NOT NULL,
        product_name TEXT NOT NULL DEFAULT '',
        barcode TEXT NOT NULL DEFAULT '',
        sku TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT '',
        batch_number TEXT NOT NULL DEFAULT '',
        purchase_id TEXT NOT NULL DEFAULT '',
        purchase_date TEXT NOT NULL DEFAULT '',
        expiry_date TEXT NOT NULL DEFAULT '',
        expiry_date_ms INTEGER,
        initial_qty REAL NOT NULL DEFAULT 0,
        remaining_qty REAL NOT NULL DEFAULT 0,
        purchase_price REAL NOT NULL DEFAULT 0,
        supplier_id TEXT NOT NULL DEFAULT '',
        supplier_name TEXT NOT NULL DEFAULT '',
        supplier_invoice_no TEXT NOT NULL DEFAULT '',
        created_at_ms INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (shop_id, id)
      );
      CREATE INDEX IF NOT EXISTS idx_batches_shop_prod
        ON product_batches(shop_id, product_id, expiry_date_ms);
      CREATE INDEX IF NOT EXISTS idx_batches_shop_exp
        ON product_batches(shop_id, expiry_date_ms) WHERE expiry_date_ms IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_batches_shop_rem
        ON product_batches(shop_id, remaining_qty);
      CREATE INDEX IF NOT EXISTS idx_batches_shop_batch
        ON product_batches(shop_id, batch_number);
      CREATE INDEX IF NOT EXISTS idx_batches_shop_sup
        ON product_batches(shop_id, supplier_id) WHERE supplier_id != '';

      CREATE TABLE IF NOT EXISTS sales (
        shop_id TEXT NOT NULL,
        id TEXT NOT NULL,
        invoice_number TEXT NOT NULL,
        mode TEXT NOT NULL DEFAULT 'sale',
        customer_id TEXT NOT NULL DEFAULT '',
        customer_name TEXT NOT NULL DEFAULT '',
        payment_method TEXT NOT NULL DEFAULT 'cash',
        total REAL NOT NULL DEFAULT 0,
        grand_total REAL NOT NULL DEFAULT 0,
        profit REAL NOT NULL DEFAULT 0,
        cash_tendered REAL NOT NULL DEFAULT 0,
        created_at_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT '',
        day_iso TEXT NOT NULL DEFAULT '',
        payload_json TEXT NOT NULL,
        PRIMARY KEY (shop_id, id)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_shop_invoice_uniq
        ON sales(shop_id, invoice_number);
      CREATE INDEX IF NOT EXISTS idx_sales_shop_created
        ON sales(shop_id, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_sales_shop_mode_created
        ON sales(shop_id, mode, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_sales_shop_customer
        ON sales(shop_id, customer_id, created_at_ms DESC) WHERE customer_id != '';
      CREATE INDEX IF NOT EXISTS idx_sales_shop_day
        ON sales(shop_id, day_iso);

      CREATE TABLE IF NOT EXISTS sale_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        shop_id TEXT NOT NULL,
        invoice_number TEXT NOT NULL,
        product_id TEXT NOT NULL DEFAULT '',
        barcode TEXT NOT NULL DEFAULT '',
        product_name TEXT NOT NULL DEFAULT '',
        qty REAL NOT NULL DEFAULT 0,
        unit_price REAL NOT NULL DEFAULT 0,
        cost_price REAL NOT NULL DEFAULT 0,
        line_total REAL NOT NULL DEFAULT 0,
        created_at_ms INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_sale_items_inv
        ON sale_items(shop_id, invoice_number);
      CREATE INDEX IF NOT EXISTS idx_sale_items_prod
        ON sale_items(shop_id, product_id, created_at_ms DESC);

      CREATE TABLE IF NOT EXISTS purchases (
        shop_id TEXT NOT NULL,
        id TEXT NOT NULL,
        purchase_number TEXT NOT NULL,
        supplier_id TEXT NOT NULL DEFAULT '',
        supplier_name TEXT NOT NULL DEFAULT '',
        payment_method TEXT NOT NULL DEFAULT 'cash',
        total_amount REAL NOT NULL DEFAULT 0,
        paid_amount REAL NOT NULL DEFAULT 0,
        balance_due REAL NOT NULL DEFAULT 0,
        created_at_ms INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL DEFAULT '',
        payload_json TEXT NOT NULL,
        PRIMARY KEY (shop_id, id)
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_purchases_shop_num_uniq
        ON purchases(shop_id, purchase_number);
      CREATE INDEX IF NOT EXISTS idx_purchases_shop_created
        ON purchases(shop_id, created_at_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_purchases_shop_supplier
        ON purchases(shop_id, supplier_id, created_at_ms DESC) WHERE supplier_id != '';

      CREATE TABLE IF NOT EXISTS purchase_items (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        shop_id TEXT NOT NULL,
        purchase_number TEXT NOT NULL,
        product_id TEXT NOT NULL DEFAULT '',
        barcode TEXT NOT NULL DEFAULT '',
        product_name TEXT NOT NULL DEFAULT '',
        qty REAL NOT NULL DEFAULT 0,
        cost_price REAL NOT NULL DEFAULT 0,
        line_total REAL NOT NULL DEFAULT 0,
        created_at_ms INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_purchase_items_num
        ON purchase_items(shop_id, purchase_number);

      CREATE TABLE IF NOT EXISTS stock_movements (
        shop_id TEXT NOT NULL,
        id TEXT NOT NULL,
        product_id TEXT NOT NULL DEFAULT '',
        product_name TEXT NOT NULL DEFAULT '',
        barcode TEXT NOT NULL DEFAULT '',
        type TEXT NOT NULL DEFAULT '',
        prev_stock REAL NOT NULL DEFAULT 0,
        qty_change REAL NOT NULL DEFAULT 0,
        new_stock REAL NOT NULL DEFAULT 0,
        reference_id TEXT NOT NULL DEFAULT '',
        user_name TEXT NOT NULL DEFAULT '',
        timestamp_ms INTEGER NOT NULL DEFAULT 0,
        timestamp_iso TEXT NOT NULL DEFAULT '',
        payload_json TEXT NOT NULL,
        PRIMARY KEY (shop_id, id)
      );
      CREATE INDEX IF NOT EXISTS idx_stock_mov_prod_ts
        ON stock_movements(shop_id, product_id, timestamp_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_stock_mov_ts
        ON stock_movements(shop_id, timestamp_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_stock_mov_type
        ON stock_movements(shop_id, type, timestamp_ms DESC);

      CREATE TABLE IF NOT EXISTS customers (
        shop_id TEXT NOT NULL,
        id TEXT NOT NULL,
        name TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        balance REAL NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (shop_id, id)
      );
      CREATE INDEX IF NOT EXISTS idx_customers_shop_name
        ON customers(shop_id, name COLLATE NOCASE);
      CREATE INDEX IF NOT EXISTS idx_customers_shop_phone
        ON customers(shop_id, phone) WHERE phone != '';
      CREATE INDEX IF NOT EXISTS idx_customers_shop_bal
        ON customers(shop_id, balance DESC);

      CREATE TABLE IF NOT EXISTS customer_ledgers (
        shop_id TEXT NOT NULL,
        id TEXT NOT NULL,
        customer_id TEXT NOT NULL,
        invoice_number TEXT NOT NULL DEFAULT '',
        debit REAL NOT NULL DEFAULT 0,
        credit REAL NOT NULL DEFAULT 0,
        date_ms INTEGER NOT NULL DEFAULT 0,
        date_iso TEXT NOT NULL DEFAULT '',
        payload_json TEXT NOT NULL,
        PRIMARY KEY (shop_id, id)
      );
      CREATE INDEX IF NOT EXISTS idx_cust_ledger_cust_ts
        ON customer_ledgers(shop_id, customer_id, date_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_cust_ledger_inv
        ON customer_ledgers(shop_id, invoice_number) WHERE invoice_number != '';

      CREATE TABLE IF NOT EXISTS suppliers (
        shop_id TEXT NOT NULL,
        id TEXT NOT NULL,
        name TEXT NOT NULL,
        phone TEXT NOT NULL DEFAULT '',
        balance REAL NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (shop_id, id)
      );
      CREATE INDEX IF NOT EXISTS idx_suppliers_shop_name
        ON suppliers(shop_id, name COLLATE NOCASE);

      CREATE TABLE IF NOT EXISTS supplier_ledgers (
        shop_id TEXT NOT NULL,
        id TEXT NOT NULL,
        supplier_id TEXT NOT NULL,
        reference_id TEXT NOT NULL DEFAULT '',
        debit REAL NOT NULL DEFAULT 0,
        credit REAL NOT NULL DEFAULT 0,
        date_ms INTEGER NOT NULL DEFAULT 0,
        date_iso TEXT NOT NULL DEFAULT '',
        payload_json TEXT NOT NULL,
        PRIMARY KEY (shop_id, id)
      );
      CREATE INDEX IF NOT EXISTS idx_supp_ledger_supp_ts
        ON supplier_ledgers(shop_id, supplier_id, date_ms DESC);

      CREATE TABLE IF NOT EXISTS expenses (
        shop_id TEXT NOT NULL,
        id TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        category TEXT NOT NULL DEFAULT '',
        amount REAL NOT NULL DEFAULT 0,
        date_ms INTEGER NOT NULL DEFAULT 0,
        date_iso TEXT NOT NULL DEFAULT '',
        payload_json TEXT NOT NULL,
        PRIMARY KEY (shop_id, id)
      );
      CREATE INDEX IF NOT EXISTS idx_expenses_shop_ts
        ON expenses(shop_id, date_ms DESC);
      CREATE INDEX IF NOT EXISTS idx_expenses_shop_cat
        ON expenses(shop_id, category);

      CREATE TABLE IF NOT EXISTS sale_returns (
        shop_id TEXT NOT NULL,
        id TEXT NOT NULL,
        invoice_number TEXT NOT NULL DEFAULT '',
        refund_amount REAL NOT NULL DEFAULT 0,
        created_at_ms INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (shop_id, id)
      );
      CREATE INDEX IF NOT EXISTS idx_sale_returns_shop_ts
        ON sale_returns(shop_id, created_at_ms DESC);

      CREATE TABLE IF NOT EXISTS purchase_returns (
        shop_id TEXT NOT NULL,
        id TEXT NOT NULL,
        purchase_number TEXT NOT NULL DEFAULT '',
        refund_amount REAL NOT NULL DEFAULT 0,
        created_at_ms INTEGER NOT NULL DEFAULT 0,
        payload_json TEXT NOT NULL,
        PRIMARY KEY (shop_id, id)
      );
      CREATE INDEX IF NOT EXISTS idx_purchase_returns_shop_ts
        ON purchase_returns(shop_id, created_at_ms DESC);

      CREATE TABLE IF NOT EXISTS shop_summary_stats (
        shop_id TEXT PRIMARY KEY,
        total_products INTEGER NOT NULL DEFAULT 0,
        low_stock_count INTEGER NOT NULL DEFAULT 0,
        out_of_stock_count INTEGER NOT NULL DEFAULT 0,
        total_units_in_stock REAL NOT NULL DEFAULT 0,
        inventory_cost_value REAL NOT NULL DEFAULT 0,
        inventory_retail_value REAL NOT NULL DEFAULT 0,
        total_sales_count INTEGER NOT NULL DEFAULT 0,
        total_sales_revenue REAL NOT NULL DEFAULT 0,
        total_sales_profit REAL NOT NULL DEFAULT 0,
        cash_sales_total REAL NOT NULL DEFAULT 0,
        credit_sales_total REAL NOT NULL DEFAULT 0,
        card_sales_total REAL NOT NULL DEFAULT 0,
        sale_returns_count INTEGER NOT NULL DEFAULT 0,
        sale_returns_total REAL NOT NULL DEFAULT 0,
        total_purchases_count INTEGER NOT NULL DEFAULT 0,
        total_purchases_amount REAL NOT NULL DEFAULT 0,
        total_purchases_paid REAL NOT NULL DEFAULT 0,
        total_purchases_due REAL NOT NULL DEFAULT 0,
        total_customers INTEGER NOT NULL DEFAULT 0,
        total_customer_udhaar REAL NOT NULL DEFAULT 0,
        total_suppliers INTEGER NOT NULL DEFAULT 0,
        total_supplier_payable REAL NOT NULL DEFAULT 0,
        total_expenses_count INTEGER NOT NULL DEFAULT 0,
        total_expenses_amount REAL NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS background_jobs (
        id TEXT PRIMARY KEY,
        shop_id TEXT NOT NULL,
        job_type TEXT NOT NULL,
        status TEXT NOT NULL,
        total_rows INTEGER NOT NULL DEFAULT 0,
        processed_rows INTEGER NOT NULL DEFAULT 0,
        inserted_rows INTEGER NOT NULL DEFAULT 0,
        updated_rows INTEGER NOT NULL DEFAULT 0,
        skipped_duplicates INTEGER NOT NULL DEFAULT 0,
        error_count INTEGER NOT NULL DEFAULT 0,
        errors_json TEXT NOT NULL DEFAULT '[]',
        file_name TEXT,
        download_path TEXT,
        message TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        finished_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_bg_jobs_shop_created
        ON background_jobs(shop_id, created_at DESC);
    `);

    // Safe online column migration for pre-existing waqas_pos_scale.db files
    try {
      const cols = this.db.prepare('PRAGMA table_info(products)').all() as Array<{ name: string }>;
      const colNames = new Set(cols.map((c) => c.name));
      const missingCols: Array<[string, string]> = [
        ['has_min_stock', 'INTEGER NOT NULL DEFAULT 0'],
        ['expiry_date', "TEXT NOT NULL DEFAULT ''"],
        ['expiry_date_ms', 'INTEGER'],
        ['batch_number', "TEXT NOT NULL DEFAULT ''"],
        ['last_purchase_date', "TEXT NOT NULL DEFAULT ''"],
        ['primary_supplier_id', "TEXT NOT NULL DEFAULT ''"],
        ['primary_supplier_name', "TEXT NOT NULL DEFAULT ''"],
      ];
      let addedHasMinStock = false;
      for (const [col, defSql] of missingCols) {
        if (!colNames.has(col)) {
          this.db.exec(`ALTER TABLE products ADD COLUMN ${col} ${defSql}`);
          if (col === 'has_min_stock') addedHasMinStock = true;
        }
      }
      this.db.exec(`
        CREATE INDEX IF NOT EXISTS idx_products_shop_has_min
          ON products(shop_id, has_min_stock, stock, low_stock_alert);
        CREATE INDEX IF NOT EXISTS idx_products_shop_exp
          ON products(shop_id, expiry_date_ms) WHERE expiry_date_ms IS NOT NULL;
      `);
      if (addedHasMinStock) {
        const legacyRows = this.db
          .prepare('SELECT shop_id, id, payload_json FROM products')
          .all() as Array<{ shop_id: string; id: string; payload_json: string }>;
        const updStmt = this.db.prepare(
          'UPDATE products SET has_min_stock = ?, expiry_date = ?, expiry_date_ms = ?, batch_number = ?, last_purchase_date = ?, primary_supplier_id = ?, primary_supplier_name = ? WHERE shop_id = ? AND id = ?'
        );
        this.db.exec('BEGIN IMMEDIATE');
        try {
          for (const lr of legacyRows) {
            try {
              const p = JSON.parse(lr.payload_json) as Product;
              const hasMin =
                p.lowStockAlert !== undefined &&
                p.lowStockAlert !== null &&
                Number.isFinite(Number(p.lowStockAlert)) &&
                Number(p.lowStockAlert) >= 0
                  ? 1
                  : 0;
              const expIso = parseExpiryDateIso(p.expiryDate);
              const expMs = expIso ? isoDateToUtcMs(expIso) : null;
              updStmt.run(
                hasMin,
                expIso,
                expMs,
                String(p.batchNumber || ''),
                String(p.lastPurchaseDate || ''),
                String(p.primarySupplierId || ''),
                String(p.primarySupplierName || ''),
                lr.shop_id,
                lr.id
              );
            } catch {}
          }
          this.db.exec('COMMIT');
        } catch {
          try {
            this.db.exec('ROLLBACK');
          } catch {}
        }
      }
    } catch {}

    // FTS5 virtual table for instant prefix & keyword product search across millions of SKUs
    try {
      this.db.exec(`
        CREATE VIRTUAL TABLE IF NOT EXISTS products_fts USING fts5(
          shop_id UNINDEXED,
          product_id UNINDEXED,
          name,
          barcode,
          sku,
          category,
          tokenize = 'unicode61 remove_diacritics 1'
        );
      `);
      this.ftsAvailable = true;
      const ftsMismatch = this.db
        .prepare('SELECT 1 FROM products p LEFT JOIN products_fts f ON f.rowid = p.rowid WHERE f.rowid IS NULL LIMIT 1')
        .get();
      if (ftsMismatch) {
        this.db.exec(`
          DELETE FROM products_fts;
          INSERT INTO products_fts (rowid, shop_id, product_id, name, barcode, sku, category)
          SELECT rowid, shop_id, id, name, barcode, sku, category FROM products;
        `);
      }
    } catch {
      this.ftsAvailable = false;
    }
  }

  public ensureShopMigrated(shopId: string, snapshot: StoreSnapshotInput): void {
    if (!this.db) return;
    if (this.migratedShops.has(shopId)) return;

    const existingMeta = this.db
      .prepare('SELECT shop_id, sync_version FROM shop_meta WHERE shop_id = ?')
      .get(shopId) as { shop_id: string; sync_version: number } | undefined;

    if (existingMeta) {
      this.migratedShops.add(shopId);
      return;
    }

    this.syncFullShopSnapshot(shopId, snapshot);
    this.migratedShops.add(shopId);
  }

  public syncFullShopSnapshot(shopId: string, snapshot: StoreSnapshotInput): void {
    if (!this.db) return;
    const nowIso = new Date().toISOString();

    this.db.exec('BEGIN IMMEDIATE');
    try {
      const tables = [
        'products',
        'product_batches',
        'sales',
        'sale_items',
        'purchases',
        'purchase_items',
        'stock_movements',
        'customers',
        'customer_ledgers',
        'suppliers',
        'supplier_ledgers',
        'expenses',
        'sale_returns',
        'purchase_returns',
      ];
      if (this.ftsAvailable) {
        this.db
          .prepare('DELETE FROM products_fts WHERE rowid IN (SELECT rowid FROM products WHERE shop_id = ?)')
          .run(shopId);
      }
      for (const tbl of tables) {
        this.db.prepare(`DELETE FROM ${tbl} WHERE shop_id = ?`).run(shopId);
      }

      this.insertProductsBatchInternal(shopId, snapshot.products || []);
      this.insertBatchesBatchInternal(shopId, snapshot.productBatches || []);
      this.insertSalesBatchInternal(shopId, snapshot.transactions || []);
      this.insertPurchasesBatchInternal(shopId, snapshot.purchases || []);
      this.insertCustomersBatchInternal(shopId, snapshot.customers || []);
      this.insertCustomerLedgersBatchInternal(shopId, snapshot.customerLedgers || []);
      this.insertSuppliersBatchInternal(shopId, snapshot.suppliers || []);
      this.insertSupplierLedgersBatchInternal(shopId, snapshot.supplierLedgers || []);
      this.insertExpensesBatchInternal(shopId, snapshot.expenses || []);
      this.insertStockMovementsBatchInternal(shopId, snapshot.stockHistory || []);
      this.insertSaleReturnsBatchInternal(shopId, snapshot.saleReturns || []);
      this.insertPurchaseReturnsBatchInternal(shopId, snapshot.purchaseReturns || []);

      this.db
        .prepare(
          `INSERT INTO shop_meta (shop_id, sync_version, migrated_at, last_updated)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(shop_id) DO UPDATE SET sync_version = excluded.sync_version, last_updated = excluded.last_updated`
        )
        .run(shopId, Number(snapshot.syncVersion) || 1, nowIso, snapshot.lastUpdated || nowIso);

      this.recomputeShopSummaryInternal(shopId);
      this.db.exec('COMMIT');
      this.migratedShops.add(shopId);
      this.invalidateShopCache(shopId);
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
      console.error(`[ScalablePosDatabase] syncFullShopSnapshot failed for ${shopId}:`, err);
    }
  }

  private insertProductsBatchInternal(shopId: string, products: Product[]): number {
    if (!this.db || !Array.isArray(products) || products.length === 0) return 0;
    const upsertProd = this.db.prepare(`
      INSERT INTO products (
        shop_id, id, barcode, sku, name, category, supplier_id, price, cost_price, stock,
        low_stock_alert, has_min_stock, expiry_date, expiry_date_ms, batch_number,
        last_purchase_date, primary_supplier_id, primary_supplier_name, unit, updated_at_ms, payload_json
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(shop_id, id) DO UPDATE SET
        barcode = excluded.barcode,
        sku = excluded.sku,
        name = excluded.name,
        category = excluded.category,
        supplier_id = excluded.supplier_id,
        price = excluded.price,
        cost_price = excluded.cost_price,
        stock = excluded.stock,
        low_stock_alert = excluded.low_stock_alert,
        has_min_stock = excluded.has_min_stock,
        expiry_date = excluded.expiry_date,
        expiry_date_ms = excluded.expiry_date_ms,
        batch_number = excluded.batch_number,
        last_purchase_date = excluded.last_purchase_date,
        primary_supplier_id = excluded.primary_supplier_id,
        primary_supplier_name = excluded.primary_supplier_name,
        unit = excluded.unit,
        updated_at_ms = excluded.updated_at_ms,
        payload_json = excluded.payload_json
      RETURNING rowid
    `);
    const delFts = this.ftsAvailable
      ? this.db.prepare('DELETE FROM products_fts WHERE rowid = ?')
      : null;
    const insFts = this.ftsAvailable
      ? this.db.prepare(
          'INSERT INTO products_fts (rowid, shop_id, product_id, name, barcode, sku, category) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
      : null;

    const seenBarcodes = new Set<string>();
    const nowMs = Date.now();
    let count = 0;
    for (const p of products) {
      if (!p || !p.id) continue;
      let cleanBarcode = String(p.barcode || '').trim();
      if (cleanBarcode) {
        if (seenBarcodes.has(cleanBarcode)) {
          cleanBarcode = '';
        } else {
          seenBarcodes.add(cleanBarcode);
        }
      }
      const sku = String(p.sku || '').trim();
      const name = String(p.name || 'Unnamed Product').trim();
      const category = String(p.category || '').trim();
      const supplierId = String(p.primarySupplierId || (p as any).supplierId || '').trim();
      const supplierName = String(p.primarySupplierName || '').trim();
      const hasMinStock =
        p.lowStockAlert !== undefined &&
        p.lowStockAlert !== null &&
        Number.isFinite(Number(p.lowStockAlert)) &&
        Number(p.lowStockAlert) >= 0
          ? 1
          : 0;
      const lowStockAlertVal = hasMinStock ? Number(p.lowStockAlert) : 0;
      const expIso = parseExpiryDateIso(p.expiryDate);
      const expMs = expIso ? isoDateToUtcMs(expIso) : null;
      const batchNumber = String(p.batchNumber || '').trim();
      const lastPurchaseDate = String(p.lastPurchaseDate || '').trim();

      try {
        const resRow = upsertProd.get(
          shopId,
          String(p.id),
          cleanBarcode,
          sku,
          name,
          category,
          supplierId,
          Number(p.price) || 0,
          Number(p.costPrice) || 0,
          Number(p.stock) || 0,
          lowStockAlertVal,
          hasMinStock,
          expIso,
          expMs,
          batchNumber,
          lastPurchaseDate,
          supplierId,
          supplierName,
          String(p.unit || 'Pcs'),
          nowMs,
          JSON.stringify(p)
        ) as { rowid: number } | undefined;
        if (delFts && insFts && resRow?.rowid !== undefined) {
          delFts.run(resRow.rowid);
          insFts.run(resRow.rowid, shopId, String(p.id), name, cleanBarcode, sku, category);
        }
        count += 1;
      } catch (err: any) {
        // Fallback if duplicate barcode existed from legacy JSON data
        if (String(err?.message || '').includes('UNIQUE')) {
          const resRow = upsertProd.get(
            shopId,
            String(p.id),
            '',
            sku,
            name,
            category,
            supplierId,
            Number(p.price) || 0,
            Number(p.costPrice) || 0,
            Number(p.stock) || 0,
            lowStockAlertVal,
            hasMinStock,
            expIso,
            expMs,
            batchNumber,
            lastPurchaseDate,
            supplierId,
            supplierName,
            String(p.unit || 'Pcs'),
            nowMs,
            JSON.stringify(p)
          ) as { rowid: number } | undefined;
          if (delFts && insFts && resRow?.rowid !== undefined) {
            delFts.run(resRow.rowid);
            insFts.run(resRow.rowid, shopId, String(p.id), name, '', sku, category);
          }
          count += 1;
        }
      }
    }
    return count;
  }

  private insertBatchesBatchInternal(shopId: string, batches: ProductBatch[]): number {
    if (!this.db || !Array.isArray(batches) || batches.length === 0) return 0;
    const stmt = this.db.prepare(`
      INSERT INTO product_batches (
        shop_id, id, product_id, product_name, barcode, sku, category, batch_number,
        purchase_id, purchase_date, expiry_date, expiry_date_ms, initial_qty, remaining_qty,
        purchase_price, supplier_id, supplier_name, supplier_invoice_no, created_at_ms, payload_json
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(shop_id, id) DO UPDATE SET
        product_name = excluded.product_name,
        barcode = excluded.barcode,
        sku = excluded.sku,
        category = excluded.category,
        batch_number = excluded.batch_number,
        purchase_id = excluded.purchase_id,
        purchase_date = excluded.purchase_date,
        expiry_date = excluded.expiry_date,
        expiry_date_ms = excluded.expiry_date_ms,
        initial_qty = excluded.initial_qty,
        remaining_qty = excluded.remaining_qty,
        purchase_price = excluded.purchase_price,
        supplier_id = excluded.supplier_id,
        supplier_name = excluded.supplier_name,
        supplier_invoice_no = excluded.supplier_invoice_no,
        payload_json = excluded.payload_json
    `);
    let count = 0;
    for (const b of batches) {
      if (!b || !b.id || !b.productId) continue;
      const expIso = parseExpiryDateIso(b.expiryDate);
      const expMs = expIso ? isoDateToUtcMs(expIso) : null;
      const ms = parseTimestampMs(b.createdAt || b.purchaseDate) || Date.now();
      stmt.run(
        shopId,
        String(b.id),
        String(b.productId),
        String(b.productName || ''),
        String(b.barcode || ''),
        String(b.sku || ''),
        String(b.category || ''),
        String(b.batchNumber || ''),
        String(b.purchaseId || ''),
        String(b.purchaseDate || ''),
        expIso,
        expMs,
        Number(b.initialQty) || 0,
        Math.max(0, Number(b.remainingQty) || 0),
        Number(b.purchasePrice) || 0,
        String(b.supplierId || ''),
        String(b.supplierName || ''),
        String(b.supplierInvoiceNo || ''),
        ms,
        JSON.stringify({ ...b, expiryDate: expIso })
      );
      count += 1;
    }
    return count;
  }

  public recordBatchesSync(shopId: string, batches: ProductBatch[], replaceAll = false): void {
    if (!this.db) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (replaceAll) {
        this.db.prepare('DELETE FROM product_batches WHERE shop_id = ?').run(shopId);
      }
      this.insertBatchesBatchInternal(shopId, batches || []);
      this.db.exec('COMMIT');
      this.invalidateShopCache(shopId);
    } catch {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
    }
  }

  private insertSalesBatchInternal(shopId: string, sales: SaleTransaction[]): void {
    if (!this.db || !Array.isArray(sales) || sales.length === 0) return;
    const upsertSale = this.db.prepare(`
      INSERT INTO sales (shop_id, id, invoice_number, mode, customer_id, customer_name, payment_method, total, grand_total, profit, cash_tendered, created_at_ms, created_at, day_iso, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(shop_id, id) DO UPDATE SET
        mode = excluded.mode,
        customer_id = excluded.customer_id,
        customer_name = excluded.customer_name,
        payment_method = excluded.payment_method,
        total = excluded.total,
        grand_total = excluded.grand_total,
        profit = excluded.profit,
        cash_tendered = excluded.cash_tendered,
        created_at_ms = excluded.created_at_ms,
        created_at = excluded.created_at,
        day_iso = excluded.day_iso,
        payload_json = excluded.payload_json
    `);
    const delItems = this.db.prepare('DELETE FROM sale_items WHERE shop_id = ? AND invoice_number = ?');
    const insItem = this.db.prepare(`
      INSERT INTO sale_items (shop_id, invoice_number, product_id, barcode, product_name, qty, unit_price, cost_price, line_total, created_at_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const tx of sales) {
      if (!tx || !tx.invoiceNumber) continue;
      const saleId = String((tx as any).id || tx.invoiceNumber);
      const rawDate = String(tx.dateTime || (tx as any).date || '');
      const ms = parseTimestampMs(rawDate) || Date.now();
      const dayIso = ms > 0 ? new Date(ms).toISOString().slice(0, 10) : '';
      let profit = 0;
      for (const it of tx.items || []) {
        const q = Number(it.quantity) || 0;
        const sell = Number(it.unitPrice ?? (it as any).customPrice ?? it.product?.price ?? 0);
        const cost = Number(it.product?.costPrice ?? 0);
        profit += (sell - cost) * q;
      }
      profit -= Number(tx.discount ?? (tx as any).discountAmount ?? 0);

      try {
        upsertSale.run(
          shopId,
          saleId,
          String(tx.invoiceNumber),
          String(tx.mode || 'sale'),
          String(tx.customerId || ''),
          String(tx.customerName || ''),
          String(tx.paymentMethod || 'cash'),
          Number(tx.subtotal || 0),
          Number(tx.grandTotal || 0),
          roundMoney(profit),
          Number(tx.cashTendered || 0),
          ms,
          rawDate,
          dayIso,
          JSON.stringify(tx)
        );
        delItems.run(shopId, String(tx.invoiceNumber));
        for (const it of tx.items || []) {
          const q = Number(it.quantity) || 0;
          const unitPrice = Number(it.unitPrice ?? (it as any).customPrice ?? it.product?.price ?? 0);
          const costPrice = Number(it.product?.costPrice ?? 0);
          const lineTotal = Number(it.lineTotal ?? roundMoney(q * unitPrice - Number(it.discountAmount ?? (it as any).discount ?? 0)));
          insItem.run(
            shopId,
            String(tx.invoiceNumber),
            String(it.product?.id || ''),
            String(it.product?.barcode || ''),
            String(it.product?.name || ''),
            q,
            unitPrice,
            costPrice,
            lineTotal,
            ms
          );
        }
      } catch {}
    }
  }

  private insertPurchasesBatchInternal(shopId: string, purchases: PurchaseTransaction[]): void {
    if (!this.db || !Array.isArray(purchases) || purchases.length === 0) return;
    const upsertPurch = this.db.prepare(`
      INSERT INTO purchases (shop_id, id, purchase_number, supplier_id, supplier_name, payment_method, total_amount, paid_amount, balance_due, created_at_ms, created_at, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(shop_id, id) DO UPDATE SET
        supplier_id = excluded.supplier_id,
        supplier_name = excluded.supplier_name,
        payment_method = excluded.payment_method,
        total_amount = excluded.total_amount,
        paid_amount = excluded.paid_amount,
        balance_due = excluded.balance_due,
        created_at_ms = excluded.created_at_ms,
        created_at = excluded.created_at,
        payload_json = excluded.payload_json
    `);
    const delItems = this.db.prepare('DELETE FROM purchase_items WHERE shop_id = ? AND purchase_number = ?');
    const insItem = this.db.prepare(`
      INSERT INTO purchase_items (shop_id, purchase_number, product_id, barcode, product_name, qty, cost_price, line_total, created_at_ms)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const p of purchases) {
      const purchNo = String(p?.purchaseInvoiceNo || (p as any)?.purchaseNumber || '');
      if (!p || !p.id || !purchNo) continue;
      const rawDate = String(p.purchaseDate || p.createdAt || (p as any).date || '');
      const ms = parseTimestampMs(rawDate) || Date.now();
      const totalAmt = Number(p.grandTotal ?? 0);
      const paidAmt = Number(p.amountPaid ?? 0);
      const dueAmt = Math.max(0, roundMoney(Number(p.remainingBalance ?? (p as any).balanceDue ?? totalAmt - paidAmt)));
      try {
        upsertPurch.run(
          shopId,
          String(p.id),
          purchNo,
          String(p.supplierId || ''),
          String(p.supplierName || ''),
          String(p.paymentMethod || 'cash'),
          totalAmt,
          paidAmt,
          dueAmt,
          ms,
          rawDate,
          JSON.stringify(p)
        );
        delItems.run(shopId, purchNo);
        for (const it of p.items || []) {
          const q = Number(it.quantity) || 0;
          const cost = Number(it.purchaseCost ?? (it as any).costPrice ?? 0);
          insItem.run(
            shopId,
            purchNo,
            String(it.productId || ''),
            String(it.barcode || ''),
            String(it.productName || ''),
            q,
            cost,
            roundMoney(Number(it.lineTotal ?? (it as any).totalCost ?? q * cost)),
            ms
          );
        }
      } catch {}
    }
  }

  private insertCustomersBatchInternal(shopId: string, customers: Customer[]): void {
    if (!this.db || !Array.isArray(customers) || customers.length === 0) return;
    const stmt = this.db.prepare(`
      INSERT INTO customers (shop_id, id, name, phone, balance, payload_json)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(shop_id, id) DO UPDATE SET
        name = excluded.name,
        phone = excluded.phone,
        balance = excluded.balance,
        payload_json = excluded.payload_json
    `);
    for (const c of customers) {
      if (!c || !c.id) continue;
      const bal = Number((c as any).balance ?? c.previousBalance ?? 0);
      stmt.run(shopId, String(c.id), String(c.name || ''), String(c.phone || ''), bal, JSON.stringify(c));
    }
  }

  private insertCustomerLedgersBatchInternal(shopId: string, ledgers: CustomerLedgerEntry[]): void {
    if (!this.db || !Array.isArray(ledgers) || ledgers.length === 0) return;
    const stmt = this.db.prepare(`
      INSERT INTO customer_ledgers (shop_id, id, customer_id, invoice_number, debit, credit, date_ms, date_iso, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(shop_id, id) DO UPDATE SET
        debit = excluded.debit,
        credit = excluded.credit,
        date_ms = excluded.date_ms,
        date_iso = excluded.date_iso,
        payload_json = excluded.payload_json
    `);
    const touchedCustomers = new Set<string>();
    for (const l of ledgers) {
      if (!l || !l.id) continue;
      const ms = parseTimestampMs(l.date || l.createdAt) || Date.now();
      const custId = String(l.customerId || '');
      if (custId) touchedCustomers.add(custId);
      stmt.run(
        shopId,
        String(l.id),
        custId,
        String(l.invoiceNumber || ''),
        Number(l.debit) || 0,
        Number(l.credit) || 0,
        ms,
        String(l.date || ''),
        JSON.stringify(l)
      );
    }
    // Keep customer balance index synchronized with previousBalance + SUM(credit - debit)
    if (touchedCustomers.size > 0 && touchedCustomers.size <= 500) {
      const getCustStmt = this.db.prepare('SELECT payload_json FROM customers WHERE shop_id = ? AND id = ?');
      const ledgerSumStmt = this.db.prepare(
        'SELECT COALESCE(SUM(credit - debit), 0) AS net FROM customer_ledgers WHERE shop_id = ? AND customer_id = ?'
      );
      const updCustBalStmt = this.db.prepare('UPDATE customers SET balance = ? WHERE shop_id = ? AND id = ?');
      for (const cid of touchedCustomers) {
        const crow = getCustStmt.get(shopId, cid) as { payload_json: string } | undefined;
        if (crow) {
          const parsedCust = JSON.parse(crow.payload_json) as Customer;
          const sumRow = ledgerSumStmt.get(shopId, cid) as { net: number };
          const computedBal = roundMoney((Number(parsedCust.previousBalance) || 0) + Number(sumRow?.net || 0));
          updCustBalStmt.run(computedBal, shopId, cid);
        }
      }
    }
  }

  private insertSuppliersBatchInternal(shopId: string, suppliers: Supplier[]): void {
    if (!this.db || !Array.isArray(suppliers) || suppliers.length === 0) return;
    const stmt = this.db.prepare(`
      INSERT INTO suppliers (shop_id, id, name, phone, balance, payload_json)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(shop_id, id) DO UPDATE SET
        name = excluded.name,
        phone = excluded.phone,
        balance = excluded.balance,
        payload_json = excluded.payload_json
    `);
    for (const s of suppliers) {
      if (!s || !s.id) continue;
      const payable = Number(s.payableBalance ?? (s as any).balance ?? 0);
      stmt.run(shopId, String(s.id), String(s.name || ''), String(s.phone || ''), payable, JSON.stringify(s));
    }
  }

  private insertSupplierLedgersBatchInternal(shopId: string, ledgers: SupplierLedgerEntry[]): void {
    if (!this.db || !Array.isArray(ledgers) || ledgers.length === 0) return;
    const stmt = this.db.prepare(`
      INSERT INTO supplier_ledgers (shop_id, id, supplier_id, reference_id, debit, credit, date_ms, date_iso, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(shop_id, id) DO UPDATE SET
        debit = excluded.debit,
        credit = excluded.credit,
        date_ms = excluded.date_ms,
        payload_json = excluded.payload_json
    `);
    for (const l of ledgers) {
      if (!l || !l.id) continue;
      const ms = parseTimestampMs(l.date || l.createdAt) || Date.now();
      stmt.run(
        shopId,
        String(l.id),
        String(l.supplierId || ''),
        String(l.invoiceNumber || (l as any).referenceNo || ''),
        Number(l.debit) || 0,
        Number(l.credit) || 0,
        ms,
        String(l.date || ''),
        JSON.stringify(l)
      );
    }
  }

  private insertExpensesBatchInternal(shopId: string, expenses: ExpenseEntry[]): void {
    if (!this.db || !Array.isArray(expenses) || expenses.length === 0) return;
    const stmt = this.db.prepare(`
      INSERT INTO expenses (shop_id, id, title, category, amount, date_ms, date_iso, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(shop_id, id) DO UPDATE SET
        title = excluded.title,
        category = excluded.category,
        amount = excluded.amount,
        date_ms = excluded.date_ms,
        payload_json = excluded.payload_json
    `);
    for (const ex of expenses) {
      if (!ex || !ex.id) continue;
      const ms = parseTimestampMs(ex.date || ex.createdAt) || Date.now();
      stmt.run(
        shopId,
        String(ex.id),
        String(ex.description || (ex as any).title || ''),
        String(ex.category || ''),
        Number(ex.amount) || 0,
        ms,
        String(ex.date || ''),
        JSON.stringify(ex)
      );
    }
  }

  private insertStockMovementsBatchInternal(shopId: string, history: StockTransaction[]): void {
    if (!this.db || !Array.isArray(history) || history.length === 0) return;
    const stmt = this.db.prepare(`
      INSERT INTO stock_movements (shop_id, id, product_id, product_name, barcode, type, prev_stock, qty_change, new_stock, reference_id, user_name, timestamp_ms, timestamp_iso, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(shop_id, id) DO NOTHING
    `);
    for (const h of history) {
      if (!h || !h.id) continue;
      const rawTs = String(h.dateTime || (h as any).timestamp || '');
      const ms = parseTimestampMs(rawTs) || Date.now();
      stmt.run(
        shopId,
        String(h.id),
        String(h.productId || ''),
        String(h.productName || ''),
        String(h.barcode || ''),
        String(h.transactionType || (h as any).type || ''),
        Number(h.previousStock) || 0,
        Number(h.quantityChange) || 0,
        Number(h.newStock) || 0,
        String(h.invoiceNumber || (h as any).referenceId || ''),
        String(h.userName || (h as any).user || ''),
        ms,
        rawTs,
        JSON.stringify(h)
      );
    }
  }

  private insertSaleReturnsBatchInternal(shopId: string, returnsList: SaleReturn[]): void {
    if (!this.db || !Array.isArray(returnsList) || returnsList.length === 0) return;
    const stmt = this.db.prepare(`
      INSERT INTO sale_returns (shop_id, id, invoice_number, refund_amount, created_at_ms, payload_json)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(shop_id, id) DO UPDATE SET
        refund_amount = excluded.refund_amount,
        payload_json = excluded.payload_json
    `);
    for (const r of returnsList) {
      if (!r || !r.id) continue;
      const ms = parseTimestampMs(r.dateTime || r.date || r.createdAt) || Date.now();
      stmt.run(shopId, String(r.id), String(r.originalInvoiceNumber || ''), Number(r.totalRefund) || 0, ms, JSON.stringify(r));
    }
  }

  private insertPurchaseReturnsBatchInternal(shopId: string, returnsList: PurchaseReturn[]): void {
    if (!this.db || !Array.isArray(returnsList) || returnsList.length === 0) return;
    const stmt = this.db.prepare(`
      INSERT INTO purchase_returns (shop_id, id, purchase_number, refund_amount, created_at_ms, payload_json)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(shop_id, id) DO UPDATE SET
        refund_amount = excluded.refund_amount,
        payload_json = excluded.payload_json
    `);
    for (const r of returnsList) {
      if (!r || !r.id) continue;
      const ms = parseTimestampMs(r.date || r.createdAt) || Date.now();
      stmt.run(
        shopId,
        String(r.id),
        String(r.originalInvoiceNumber || (r as any).originalPurchaseNumber || ''),
        Number(r.totalRefund) || 0,
        ms,
        JSON.stringify(r)
      );
    }
  }

  public recomputeShopSummaryInternal(shopId: string): void {
    if (!this.db) return;
    const prodAgg = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total_products,
           COALESCE(SUM(CASE WHEN stock > 0 AND has_min_stock = 1 AND stock <= low_stock_alert THEN 1 ELSE 0 END), 0) AS low_stock_count,
           COALESCE(SUM(CASE WHEN stock <= 0 THEN 1 ELSE 0 END), 0) AS out_of_stock_count,
           COALESCE(SUM(CASE WHEN stock > 0 THEN stock ELSE 0 END), 0) AS total_units_in_stock,
           COALESCE(SUM(CASE WHEN stock > 0 THEN stock * cost_price ELSE 0 END), 0) AS inventory_cost_value,
           COALESCE(SUM(CASE WHEN stock > 0 THEN stock * price ELSE 0 END), 0) AS inventory_retail_value
         FROM products WHERE shop_id = ?`
      )
      .get(shopId) as any;

    const saleAgg = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total_sales_count,
           COALESCE(SUM(grand_total), 0) AS total_sales_revenue,
           COALESCE(SUM(profit), 0) AS total_sales_profit,
           COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN grand_total ELSE 0 END), 0) AS cash_sales_total,
           COALESCE(SUM(CASE WHEN payment_method = 'credit' THEN grand_total ELSE 0 END), 0) AS credit_sales_total,
           COALESCE(SUM(CASE WHEN payment_method = 'card' THEN grand_total ELSE 0 END), 0) AS card_sales_total
         FROM sales WHERE shop_id = ? AND mode = 'sale'`
      )
      .get(shopId) as any;

    const retAgg = this.db
      .prepare(
        `SELECT COUNT(*) AS sale_returns_count, COALESCE(SUM(refund_amount), 0) AS sale_returns_total
         FROM sale_returns WHERE shop_id = ?`
      )
      .get(shopId) as any;

    const purchAgg = this.db
      .prepare(
        `SELECT
           COUNT(*) AS total_purchases_count,
           COALESCE(SUM(total_amount), 0) AS total_purchases_amount,
           COALESCE(SUM(paid_amount), 0) AS total_purchases_paid,
           COALESCE(SUM(balance_due), 0) AS total_purchases_due
         FROM purchases WHERE shop_id = ?`
      )
      .get(shopId) as any;

    const custAgg = this.db
      .prepare(
        `SELECT COUNT(*) AS total_customers, COALESCE(SUM(CASE WHEN balance > 0 THEN balance ELSE 0 END), 0) AS total_customer_udhaar
         FROM customers WHERE shop_id = ?`
      )
      .get(shopId) as any;

    const suppAgg = this.db
      .prepare(
        `SELECT COUNT(*) AS total_suppliers, COALESCE(SUM(CASE WHEN balance > 0 THEN balance ELSE 0 END), 0) AS total_supplier_payable
         FROM suppliers WHERE shop_id = ?`
      )
      .get(shopId) as any;

    const expAgg = this.db
      .prepare(
        `SELECT COUNT(*) AS total_expenses_count, COALESCE(SUM(amount), 0) AS total_expenses_amount
         FROM expenses WHERE shop_id = ?`
      )
      .get(shopId) as any;

    const nowIso = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO shop_summary_stats (
           shop_id, total_products, low_stock_count, out_of_stock_count, total_units_in_stock,
           inventory_cost_value, inventory_retail_value, total_sales_count, total_sales_revenue,
           total_sales_profit, cash_sales_total, credit_sales_total, card_sales_total,
           sale_returns_count, sale_returns_total, total_purchases_count, total_purchases_amount,
           total_purchases_paid, total_purchases_due, total_customers, total_customer_udhaar,
           total_suppliers, total_supplier_payable, total_expenses_count, total_expenses_amount, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(shop_id) DO UPDATE SET
           total_products = excluded.total_products,
           low_stock_count = excluded.low_stock_count,
           out_of_stock_count = excluded.out_of_stock_count,
           total_units_in_stock = excluded.total_units_in_stock,
           inventory_cost_value = excluded.inventory_cost_value,
           inventory_retail_value = excluded.inventory_retail_value,
           total_sales_count = excluded.total_sales_count,
           total_sales_revenue = excluded.total_sales_revenue,
           total_sales_profit = excluded.total_sales_profit,
           cash_sales_total = excluded.cash_sales_total,
           credit_sales_total = excluded.credit_sales_total,
           card_sales_total = excluded.card_sales_total,
           sale_returns_count = excluded.sale_returns_count,
           sale_returns_total = excluded.sale_returns_total,
           total_purchases_count = excluded.total_purchases_count,
           total_purchases_amount = excluded.total_purchases_amount,
           total_purchases_paid = excluded.total_purchases_paid,
           total_purchases_due = excluded.total_purchases_due,
           total_customers = excluded.total_customers,
           total_customer_udhaar = excluded.total_customer_udhaar,
           total_suppliers = excluded.total_suppliers,
           total_supplier_payable = excluded.total_supplier_payable,
           total_expenses_count = excluded.total_expenses_count,
           total_expenses_amount = excluded.total_expenses_amount,
           updated_at = excluded.updated_at`
      )
      .run(
        shopId,
        Number(prodAgg?.total_products || 0),
        Number(prodAgg?.low_stock_count || 0),
        Number(prodAgg?.out_of_stock_count || 0),
        roundMoney(Number(prodAgg?.total_units_in_stock || 0)),
        roundMoney(Number(prodAgg?.inventory_cost_value || 0)),
        roundMoney(Number(prodAgg?.inventory_retail_value || 0)),
        Number(saleAgg?.total_sales_count || 0),
        roundMoney(Number(saleAgg?.total_sales_revenue || 0)),
        roundMoney(Number(saleAgg?.total_sales_profit || 0)),
        roundMoney(Number(saleAgg?.cash_sales_total || 0)),
        roundMoney(Number(saleAgg?.credit_sales_total || 0)),
        roundMoney(Number(saleAgg?.card_sales_total || 0)),
        Number(retAgg?.sale_returns_count || 0),
        roundMoney(Number(retAgg?.sale_returns_total || 0)),
        Number(purchAgg?.total_purchases_count || 0),
        roundMoney(Number(purchAgg?.total_purchases_amount || 0)),
        roundMoney(Number(purchAgg?.total_purchases_paid || 0)),
        roundMoney(Number(purchAgg?.total_purchases_due || 0)),
        Number(custAgg?.total_customers || 0),
        roundMoney(Number(custAgg?.total_customer_udhaar || 0)),
        Number(suppAgg?.total_suppliers || 0),
        roundMoney(Number(suppAgg?.total_supplier_payable || 0)),
        Number(expAgg?.total_expenses_count || 0),
        roundMoney(Number(expAgg?.total_expenses_amount || 0)),
        nowIso
      );
  }

  // Incremental mutation helpers (fast O(1) indexed updates after POS writes)
  public recordSaleMutation(
    shopId: string,
    sale: SaleTransaction,
    updatedProducts: Product[],
    newStockMovements: StockTransaction[],
    updatedCustomer?: Customer,
    newLedgerEntry?: CustomerLedgerEntry,
    updatedBatches?: ProductBatch[]
  ): void {
    if (!this.db) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.insertSalesBatchInternal(shopId, [sale]);
      this.insertProductsBatchInternal(shopId, updatedProducts);
      this.insertStockMovementsBatchInternal(shopId, newStockMovements);
      if (updatedBatches && updatedBatches.length > 0) {
        this.insertBatchesBatchInternal(shopId, updatedBatches);
      }
      if (updatedCustomer) this.insertCustomersBatchInternal(shopId, [updatedCustomer]);
      if (newLedgerEntry) this.insertCustomerLedgersBatchInternal(shopId, [newLedgerEntry]);
      this.recomputeShopSummaryInternal(shopId);
      this.db.exec('COMMIT');
      this.invalidateShopCache(shopId);
    } catch {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
    }
  }

  public recordPurchaseMutation(
    shopId: string,
    purchase: PurchaseTransaction,
    updatedProducts: Product[],
    newStockMovements: StockTransaction[],
    updatedSupplier?: Supplier,
    newSupplierLedger?: SupplierLedgerEntry,
    updatedBatches?: ProductBatch[],
    deletePurchaseId?: string
  ): void {
    if (!this.db) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (deletePurchaseId) {
        this.db.prepare('DELETE FROM product_batches WHERE shop_id = ? AND purchase_id = ?').run(shopId, deletePurchaseId);
      }
      this.insertPurchasesBatchInternal(shopId, [purchase]);
      this.insertProductsBatchInternal(shopId, updatedProducts);
      this.insertStockMovementsBatchInternal(shopId, newStockMovements);
      if (updatedBatches && updatedBatches.length > 0) {
        this.insertBatchesBatchInternal(shopId, updatedBatches);
      }
      if (updatedSupplier) this.insertSuppliersBatchInternal(shopId, [updatedSupplier]);
      if (newSupplierLedger) this.insertSupplierLedgersBatchInternal(shopId, [newSupplierLedger]);
      this.recomputeShopSummaryInternal(shopId);
      this.db.exec('COMMIT');
      this.invalidateShopCache(shopId);
    } catch {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
    }
  }

  public recordProductsSync(shopId: string, products: Product[], fullReplace = false): void {
    if (!this.db) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (fullReplace) {
        if (this.ftsAvailable) {
          this.db
            .prepare('DELETE FROM products_fts WHERE rowid IN (SELECT rowid FROM products WHERE shop_id = ?)')
            .run(shopId);
        }
        this.db.prepare('DELETE FROM products WHERE shop_id = ?').run(shopId);
      }
      this.insertProductsBatchInternal(shopId, products);
      this.recomputeShopSummaryInternal(shopId);
      this.db.exec('COMMIT');
      this.invalidateShopCache(shopId);
    } catch {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
    }
  }

  public recordSalesBatchSync(shopId: string, sales: SaleTransaction[]): void {
    if (!this.db || !Array.isArray(sales) || sales.length === 0) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.insertSalesBatchInternal(shopId, sales);
      this.recomputeShopSummaryInternal(shopId);
      this.db.exec('COMMIT');
      this.invalidateShopCache(shopId);
    } catch {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
    }
  }

  public recordPurchaseDeleteMutation(
    shopId: string,
    purchaseId: string,
    purchaseInvoiceNo: string,
    updatedProducts: Product[],
    updatedSuppliers: Supplier[],
    newStockMovements: StockTransaction[],
    updatedBatches?: ProductBatch[]
  ): void {
    if (!this.db) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('DELETE FROM purchases WHERE shop_id = ? AND id = ?').run(shopId, purchaseId);
      if (purchaseInvoiceNo) {
        this.db.prepare('DELETE FROM purchase_items WHERE shop_id = ? AND purchase_number = ?').run(shopId, purchaseInvoiceNo);
      }
      this.db.prepare('DELETE FROM product_batches WHERE shop_id = ? AND purchase_id = ?').run(shopId, purchaseId);
      this.insertProductsBatchInternal(shopId, updatedProducts);
      if (updatedBatches && updatedBatches.length > 0) {
        this.insertBatchesBatchInternal(shopId, updatedBatches);
      }
      this.insertSuppliersBatchInternal(shopId, updatedSuppliers);
      this.insertStockMovementsBatchInternal(shopId, newStockMovements);
      this.recomputeShopSummaryInternal(shopId);
      this.db.exec('COMMIT');
      this.invalidateShopCache(shopId);
    } catch {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
    }
  }

  public recordSaleReturnMutation(
    shopId: string,
    saleReturn: SaleReturn,
    updatedProducts: Product[],
    newStockMovements: StockTransaction[],
    newLedgerEntry?: CustomerLedgerEntry,
    updatedBatches?: ProductBatch[]
  ): void {
    if (!this.db) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.insertSaleReturnsBatchInternal(shopId, [saleReturn]);
      this.insertProductsBatchInternal(shopId, updatedProducts);
      this.insertStockMovementsBatchInternal(shopId, newStockMovements);
      if (updatedBatches && updatedBatches.length > 0) {
        this.insertBatchesBatchInternal(shopId, updatedBatches);
      }
      if (newLedgerEntry) this.insertCustomerLedgersBatchInternal(shopId, [newLedgerEntry]);
      this.recomputeShopSummaryInternal(shopId);
      this.db.exec('COMMIT');
      this.invalidateShopCache(shopId);
    } catch {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
    }
  }

  public recordPurchaseReturnMutation(
    shopId: string,
    purchaseReturn: PurchaseReturn,
    updatedProducts: Product[],
    newStockMovements: StockTransaction[],
    updatedSupplier?: Supplier,
    updatedBatches?: ProductBatch[]
  ): void {
    if (!this.db) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.insertPurchaseReturnsBatchInternal(shopId, [purchaseReturn]);
      this.insertProductsBatchInternal(shopId, updatedProducts);
      this.insertStockMovementsBatchInternal(shopId, newStockMovements);
      if (updatedBatches && updatedBatches.length > 0) {
        this.insertBatchesBatchInternal(shopId, updatedBatches);
      }
      if (updatedSupplier) this.insertSuppliersBatchInternal(shopId, [updatedSupplier]);
      this.recomputeShopSummaryInternal(shopId);
      this.db.exec('COMMIT');
      this.invalidateShopCache(shopId);
    } catch {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
    }
  }

  public recordCustomerLedgersSync(
    shopId: string,
    customers?: Customer[],
    ledgers?: CustomerLedgerEntry[],
    replaceAll = false
  ): void {
    if (!this.db) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (replaceAll && Array.isArray(customers)) {
        this.db.prepare('DELETE FROM customers WHERE shop_id = ?').run(shopId);
      }
      if (replaceAll && Array.isArray(ledgers)) {
        this.db.prepare('DELETE FROM customer_ledgers WHERE shop_id = ?').run(shopId);
      }
      if (Array.isArray(customers)) this.insertCustomersBatchInternal(shopId, customers);
      if (Array.isArray(ledgers)) this.insertCustomerLedgersBatchInternal(shopId, ledgers);
      this.recomputeShopSummaryInternal(shopId);
      this.db.exec('COMMIT');
      this.invalidateShopCache(shopId);
    } catch {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
    }
  }

  public recordSuppliersSync(
    shopId: string,
    suppliers?: Supplier[],
    supplierLedgers?: SupplierLedgerEntry[],
    replaceAll = false
  ): void {
    if (!this.db) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (replaceAll && Array.isArray(suppliers)) {
        this.db.prepare('DELETE FROM suppliers WHERE shop_id = ?').run(shopId);
      }
      if (replaceAll && Array.isArray(supplierLedgers)) {
        this.db.prepare('DELETE FROM supplier_ledgers WHERE shop_id = ?').run(shopId);
      }
      if (Array.isArray(suppliers)) this.insertSuppliersBatchInternal(shopId, suppliers);
      if (Array.isArray(supplierLedgers)) this.insertSupplierLedgersBatchInternal(shopId, supplierLedgers);
      this.recomputeShopSummaryInternal(shopId);
      this.db.exec('COMMIT');
      this.invalidateShopCache(shopId);
    } catch {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
    }
  }

  public recordExpensesSync(shopId: string, expenses: ExpenseEntry[], replaceAll = true): void {
    if (!this.db) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (replaceAll) {
        this.db.prepare('DELETE FROM expenses WHERE shop_id = ?').run(shopId);
      }
      this.insertExpensesBatchInternal(shopId, expenses);
      this.recomputeShopSummaryInternal(shopId);
      this.db.exec('COMMIT');
      this.invalidateShopCache(shopId);
    } catch {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
    }
  }

  public recordStockMovementsSync(shopId: string, movements: StockTransaction[]): void {
    if (!this.db) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.insertStockMovementsBatchInternal(shopId, movements);
      this.db.exec('COMMIT');
    } catch {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
    }
  }

  public upsertSingleProduct(shopId: string, product: Product): void {
    if (!this.db || !product?.id) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.insertProductsBatchInternal(shopId, [product]);
      this.recomputeShopSummaryInternal(shopId);
      this.db.exec('COMMIT');
      this.invalidateShopCache(shopId);
    } catch {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
    }
  }

  public deleteSingleProduct(shopId: string, productId: string): void {
    if (!this.db || !productId) return;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.db
        .prepare('SELECT rowid FROM products WHERE shop_id = ? AND id = ?')
        .get(shopId, productId) as { rowid: number } | undefined;
      if (existing) {
        if (this.ftsAvailable) {
          this.db.prepare('DELETE FROM products_fts WHERE rowid = ?').run(existing.rowid);
        }
        this.db.prepare('DELETE FROM products WHERE shop_id = ? AND id = ?').run(shopId, productId);
      }
      this.db.prepare('DELETE FROM product_batches WHERE shop_id = ? AND product_id = ?').run(shopId, productId);
      this.recomputeShopSummaryInternal(shopId);
      this.db.exec('COMMIT');
      this.invalidateShopCache(shopId);
    } catch {
      try {
        this.db.exec('ROLLBACK');
      } catch {}
    }
  }

  // =========================================================================
  // SUB-MILLISECOND INDEXED QUERIES & SERVER-SIDE PAGINATION
  // =========================================================================

  public findProductById(shopId: string, productId: string, canViewCost: boolean): Product | null {
    if (!this.db) return null;
    const clean = String(productId || '').trim();
    if (!clean) return null;
    if (!this.stmtFindById) {
      this.stmtFindById = this.db.prepare(
        'SELECT payload_json FROM products WHERE shop_id = ? AND id = ? LIMIT 1'
      );
    }
    const row = this.stmtFindById.get(shopId, clean) as { payload_json: string } | undefined;
    if (!row) return null;
    const parsed = JSON.parse(row.payload_json) as Product;
    return canViewCost ? parsed : { ...parsed, costPrice: 0 };
  }

  public findProductByBarcode(shopId: string, barcode: string, canViewCost: boolean): Product | null {
    if (!this.db) return null;
    const clean = String(barcode || '').trim();
    if (!clean) return null;
    if (!this.stmtFindByBarcode) {
      this.stmtFindByBarcode = this.db.prepare(
        "SELECT payload_json FROM products WHERE shop_id = ? AND barcode = ? AND barcode != '' LIMIT 1"
      );
    }
    const row = this.stmtFindByBarcode.get(shopId, clean) as { payload_json: string } | undefined;
    if (!row) return null;
    const parsed = JSON.parse(row.payload_json) as Product;
    return canViewCost ? parsed : { ...parsed, costPrice: 0 };
  }

  public searchProductsPaginated(
    shopId: string,
    opts: {
      q?: string;
      barcode?: string;
      sku?: string;
      category?: string;
      supplierId?: string;
      stockFilter?: 'all' | 'low' | 'out' | 'in_stock' | 'negative';
      sort?: 'relevance' | 'name_asc' | 'stock_asc' | 'stock_desc' | 'price_asc' | 'price_desc';
      page?: number;
      pageSize?: number;
      canViewCost: boolean;
    }
  ): PaginatedResult<Product> & { exactBarcodeMatch?: Product | null } {
    const startMs = performance.now();
    const pageSize = Math.min(200, Math.max(10, Number(opts.pageSize) || 50));
    const page = Math.max(1, Number(opts.page) || 1);
    const offset = (page - 1) * pageSize;

    if (!this.db) {
      return {
        items: [],
        totalCount: 0,
        page,
        pageSize,
        totalPages: 1,
        queryTimeMs: 0,
        exactBarcodeMatch: null,
      };
    }

    const q = String(opts.q || '').trim();
    const barcode = String(opts.barcode || '').trim();
    const sku = String(opts.sku || '').trim();
    const category = String(opts.category || '').trim();
    const supplierId = String(opts.supplierId || '').trim();
    const stockFilter = opts.stockFilter || 'all';

    // Prioritize exact barcode hit immediately
    const probeBarcode = barcode || (/^[A-Za-z0-9-]{4,32}$/.test(q) ? q : '');
    let exactBarcodeMatch: Product | null = null;
    if (probeBarcode) {
      exactBarcodeMatch = this.findProductByBarcode(shopId, probeBarcode, opts.canViewCost);
    }

    const whereClauses: string[] = ['p.shop_id = ?'];
    const params: any[] = [shopId];

    if (barcode) {
      whereClauses.push("p.barcode = ? AND p.barcode != ''");
      params.push(barcode);
    }
    if (sku) {
      whereClauses.push("p.sku = ? AND p.sku != ''");
      params.push(sku);
    }
    if (category && category !== 'All' && category !== 'all') {
      whereClauses.push('p.category = ?');
      params.push(category);
    }
    if (supplierId && supplierId !== 'all') {
      whereClauses.push("p.supplier_id = ? AND p.supplier_id != ''");
      params.push(supplierId);
    }
    if (stockFilter === 'low') {
      whereClauses.push('p.stock > 0 AND p.has_min_stock = 1 AND p.stock <= p.low_stock_alert');
    } else if (stockFilter === 'out') {
      whereClauses.push('p.stock <= 0');
    } else if (stockFilter === 'in_stock') {
      whereClauses.push('p.stock > 0');
    } else if (stockFilter === 'negative') {
      whereClauses.push('p.stock < 0');
    }

    let useFtsJoin = false;
    let ftsMatchQuery = '';
    if (q) {
      const tokens = q
        .replace(/[^a-zA-Z0-9\u0600-\u06FF]+/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 6);
      if (this.ftsAvailable && tokens.length > 0 && !exactBarcodeMatch) {
        useFtsJoin = true;
        ftsMatchQuery = tokens.map((t) => `"${t.replace(/"/g, '')}"*`).join(' AND ');
      } else if (!exactBarcodeMatch) {
        whereClauses.push('(p.barcode = ? OR p.sku = ? OR p.name LIKE ?)');
        params.push(q, q, `%${q}%`);
      } else {
        // Exact barcode matched: keep matching barcode OR FTS/name
        whereClauses.push('(p.barcode = ? OR p.sku = ? OR p.name LIKE ?)');
        params.push(probeBarcode, q, `%${q}%`);
      }
    }

    let orderBy = 'p.name COLLATE NOCASE ASC';
    if (exactBarcodeMatch) {
      orderBy = `CASE WHEN p.barcode = ? THEN 0 ELSE 1 END, p.name COLLATE NOCASE ASC`;
    } else if (opts.sort === 'stock_asc') {
      orderBy = 'p.stock ASC, p.name COLLATE NOCASE ASC';
    } else if (opts.sort === 'stock_desc') {
      orderBy = 'p.stock DESC, p.name COLLATE NOCASE ASC';
    } else if (opts.sort === 'price_asc') {
      orderBy = 'p.price ASC';
    } else if (opts.sort === 'price_desc') {
      orderBy = 'p.price DESC';
    }

    let fromSql = 'products p';
    const fullParams = [...params];
    if (useFtsJoin) {
      fromSql =
        'products p INNER JOIN products_fts f ON f.rowid = p.rowid';
      whereClauses.push('products_fts MATCH ?');
      fullParams.push(ftsMatchQuery);
    }

    const whereSql = whereClauses.join(' AND ');
    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM ${fromSql} WHERE ${whereSql}`)
      .get(...fullParams) as { cnt: number };
    const totalCount = Number(countRow?.cnt || 0);

    const selectParams = exactBarcodeMatch ? [...fullParams, probeBarcode, pageSize, offset] : [...fullParams, pageSize, offset];
    const rows = this.db
      .prepare(`SELECT p.payload_json FROM ${fromSql} WHERE ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`)
      .all(...selectParams) as Array<{ payload_json: string }>;

    const items = rows.map((r) => {
      const prod = JSON.parse(r.payload_json) as Product;
      return opts.canViewCost ? prod : { ...prod, costPrice: 0 };
    });

    return {
      items,
      totalCount,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
      queryTimeMs: Math.round((performance.now() - startMs) * 100) / 100,
      exactBarcodeMatch,
    };
  }

  public listSalesPaginated(
    shopId: string,
    opts: {
      q?: string;
      mode?: string;
      paymentMethod?: string;
      customerId?: string;
      dateFrom?: string;
      dateTo?: string;
      page?: number;
      pageSize?: number;
      canViewCost: boolean;
    }
  ): PaginatedResult<SaleTransaction> {
    const startMs = performance.now();
    const pageSize = Math.min(200, Math.max(10, Number(opts.pageSize) || 50));
    const page = Math.max(1, Number(opts.page) || 1);
    const offset = (page - 1) * pageSize;
    if (!this.db) {
      return { items: [], totalCount: 0, page, pageSize, totalPages: 1, queryTimeMs: 0 };
    }

    const where: string[] = ['shop_id = ?'];
    const params: any[] = [shopId];

    if (opts.mode && opts.mode !== 'all') {
      where.push('mode = ?');
      params.push(opts.mode);
    }
    if (opts.paymentMethod && opts.paymentMethod !== 'all') {
      where.push('payment_method = ?');
      params.push(opts.paymentMethod);
    }
    if (opts.customerId) {
      where.push("customer_id = ? AND customer_id != ''");
      params.push(opts.customerId);
    }
    if (opts.dateFrom) {
      const fromMs = parseTimestampMs(opts.dateFrom);
      if (fromMs > 0) {
        where.push('created_at_ms >= ?');
        params.push(fromMs);
      }
    }
    if (opts.dateTo) {
      const toMs = parseTimestampMs(opts.dateTo);
      if (toMs > 0) {
        where.push('created_at_ms <= ?');
        params.push(toMs + 86_399_999);
      }
    }
    if (opts.q && opts.q.trim()) {
      const q = opts.q.trim();
      where.push('(invoice_number LIKE ? OR customer_name LIKE ?)');
      params.push(`%${q}%`, `%${q}%`);
    }

    const whereSql = where.join(' AND ');
    const countRow = this.db.prepare(`SELECT COUNT(*) AS cnt FROM sales WHERE ${whereSql}`).get(...params) as { cnt: number };
    const totalCount = Number(countRow?.cnt || 0);
    const rows = this.db
      .prepare(`SELECT payload_json FROM sales WHERE ${whereSql} ORDER BY created_at_ms DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, offset) as Array<{ payload_json: string }>;

    const items = rows.map((r) => {
      const tx = JSON.parse(r.payload_json) as SaleTransaction;
      if (!opts.canViewCost) {
        return {
          ...tx,
          items: (tx.items || []).map((it) => ({
            ...it,
            product: it.product ? { ...it.product, costPrice: 0 } : it.product,
          })),
        };
      }
      return tx;
    });

    return {
      items,
      totalCount,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
      queryTimeMs: Math.round((performance.now() - startMs) * 100) / 100,
    };
  }

  public listPurchasesPaginated(
    shopId: string,
    opts: {
      q?: string;
      supplierId?: string;
      dateFrom?: string;
      dateTo?: string;
      page?: number;
      pageSize?: number;
    }
  ): PaginatedResult<PurchaseTransaction> {
    const startMs = performance.now();
    const pageSize = Math.min(200, Math.max(10, Number(opts.pageSize) || 50));
    const page = Math.max(1, Number(opts.page) || 1);
    const offset = (page - 1) * pageSize;
    if (!this.db) {
      return { items: [], totalCount: 0, page, pageSize, totalPages: 1, queryTimeMs: 0 };
    }

    const where: string[] = ['shop_id = ?'];
    const params: any[] = [shopId];

    if (opts.supplierId && opts.supplierId !== 'all') {
      where.push('supplier_id = ?');
      params.push(opts.supplierId);
    }
    if (opts.dateFrom) {
      const fromMs = parseTimestampMs(opts.dateFrom);
      if (fromMs > 0) {
        where.push('created_at_ms >= ?');
        params.push(fromMs);
      }
    }
    if (opts.dateTo) {
      const toMs = parseTimestampMs(opts.dateTo);
      if (toMs > 0) {
        where.push('created_at_ms <= ?');
        params.push(toMs + 86_399_999);
      }
    }
    if (opts.q && opts.q.trim()) {
      const q = opts.q.trim();
      where.push('(purchase_number LIKE ? OR supplier_name LIKE ?)');
      params.push(`%${q}%`, `%${q}%`);
    }

    const whereSql = where.join(' AND ');
    const countRow = this.db.prepare(`SELECT COUNT(*) AS cnt FROM purchases WHERE ${whereSql}`).get(...params) as { cnt: number };
    const totalCount = Number(countRow?.cnt || 0);
    const rows = this.db
      .prepare(`SELECT payload_json FROM purchases WHERE ${whereSql} ORDER BY created_at_ms DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, offset) as Array<{ payload_json: string }>;

    return {
      items: rows.map((r) => JSON.parse(r.payload_json) as PurchaseTransaction),
      totalCount,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
      queryTimeMs: Math.round((performance.now() - startMs) * 100) / 100,
    };
  }

  public listCustomersPaginated(
    shopId: string,
    opts: { q?: string; udhaarOnly?: boolean; page?: number; pageSize?: number }
  ): PaginatedResult<Customer> {
    const startMs = performance.now();
    const pageSize = Math.min(200, Math.max(10, Number(opts.pageSize) || 50));
    const page = Math.max(1, Number(opts.page) || 1);
    const offset = (page - 1) * pageSize;
    if (!this.db) {
      return { items: [], totalCount: 0, page, pageSize, totalPages: 1, queryTimeMs: 0 };
    }

    const where: string[] = ['shop_id = ?'];
    const params: any[] = [shopId];
    if (opts.udhaarOnly) {
      where.push('balance > 0');
    }
    if (opts.q && opts.q.trim()) {
      const q = opts.q.trim();
      where.push('(name LIKE ? OR phone LIKE ?)');
      params.push(`%${q}%`, `%${q}%`);
    }

    const whereSql = where.join(' AND ');
    const countRow = this.db.prepare(`SELECT COUNT(*) AS cnt FROM customers WHERE ${whereSql}`).get(...params) as { cnt: number };
    const totalCount = Number(countRow?.cnt || 0);
    const rows = this.db
      .prepare(`SELECT payload_json FROM customers WHERE ${whereSql} ORDER BY balance DESC, name COLLATE NOCASE ASC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, offset) as Array<{ payload_json: string }>;

    return {
      items: rows.map((r) => JSON.parse(r.payload_json) as Customer),
      totalCount,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
      queryTimeMs: Math.round((performance.now() - startMs) * 100) / 100,
    };
  }

  public listCustomerLedgerPaginated(
    shopId: string,
    customerId: string,
    opts: { page?: number; pageSize?: number }
  ): PaginatedResult<CustomerLedgerEntry> {
    const startMs = performance.now();
    const pageSize = Math.min(200, Math.max(10, Number(opts.pageSize) || 50));
    const page = Math.max(1, Number(opts.page) || 1);
    const offset = (page - 1) * pageSize;
    if (!this.db) {
      return { items: [], totalCount: 0, page, pageSize, totalPages: 1, queryTimeMs: 0 };
    }

    const countRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM customer_ledgers WHERE shop_id = ? AND customer_id = ?')
      .get(shopId, customerId) as { cnt: number };
    const totalCount = Number(countRow?.cnt || 0);
    const rows = this.db
      .prepare(
        'SELECT payload_json FROM customer_ledgers WHERE shop_id = ? AND customer_id = ? ORDER BY date_ms DESC LIMIT ? OFFSET ?'
      )
      .all(shopId, customerId, pageSize, offset) as Array<{ payload_json: string }>;

    return {
      items: rows.map((r) => JSON.parse(r.payload_json) as CustomerLedgerEntry),
      totalCount,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
      queryTimeMs: Math.round((performance.now() - startMs) * 100) / 100,
    };
  }

  public listSuppliersPaginated(
    shopId: string,
    opts: { q?: string; page?: number; pageSize?: number }
  ): PaginatedResult<Supplier> {
    const startMs = performance.now();
    const pageSize = Math.min(200, Math.max(10, Number(opts.pageSize) || 50));
    const page = Math.max(1, Number(opts.page) || 1);
    const offset = (page - 1) * pageSize;
    if (!this.db) {
      return { items: [], totalCount: 0, page, pageSize, totalPages: 1, queryTimeMs: 0 };
    }

    const where: string[] = ['shop_id = ?'];
    const params: any[] = [shopId];
    if (opts.q && opts.q.trim()) {
      const q = opts.q.trim();
      where.push('(name LIKE ? OR phone LIKE ?)');
      params.push(`%${q}%`, `%${q}%`);
    }
    const whereSql = where.join(' AND ');
    const countRow = this.db.prepare(`SELECT COUNT(*) AS cnt FROM suppliers WHERE ${whereSql}`).get(...params) as { cnt: number };
    const totalCount = Number(countRow?.cnt || 0);
    const rows = this.db
      .prepare(`SELECT payload_json FROM suppliers WHERE ${whereSql} ORDER BY name COLLATE NOCASE ASC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, offset) as Array<{ payload_json: string }>;

    return {
      items: rows.map((r) => JSON.parse(r.payload_json) as Supplier),
      totalCount,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
      queryTimeMs: Math.round((performance.now() - startMs) * 100) / 100,
    };
  }

  public listStockMovementsPaginated(
    shopId: string,
    opts: { productId?: string; type?: string; q?: string; page?: number; pageSize?: number }
  ): PaginatedResult<StockTransaction> {
    const startMs = performance.now();
    const pageSize = Math.min(200, Math.max(10, Number(opts.pageSize) || 50));
    const page = Math.max(1, Number(opts.page) || 1);
    const offset = (page - 1) * pageSize;
    if (!this.db) {
      return { items: [], totalCount: 0, page, pageSize, totalPages: 1, queryTimeMs: 0 };
    }

    const where: string[] = ['shop_id = ?'];
    const params: any[] = [shopId];
    if (opts.productId) {
      where.push('product_id = ?');
      params.push(opts.productId);
    }
    if (opts.type && opts.type !== 'all') {
      where.push('type = ?');
      params.push(opts.type);
    }
    if (opts.q && opts.q.trim()) {
      const q = opts.q.trim();
      where.push('(product_name LIKE ? OR barcode = ? OR reference_id LIKE ?)');
      params.push(`%${q}%`, q, `%${q}%`);
    }
    const whereSql = where.join(' AND ');
    const countRow = this.db
      .prepare(`SELECT COUNT(*) AS cnt FROM stock_movements WHERE ${whereSql}`)
      .get(...params) as { cnt: number };
    const totalCount = Number(countRow?.cnt || 0);
    const rows = this.db
      .prepare(`SELECT payload_json FROM stock_movements WHERE ${whereSql} ORDER BY timestamp_ms DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, offset) as Array<{ payload_json: string }>;

    return {
      items: rows.map((r) => JSON.parse(r.payload_json) as StockTransaction),
      totalCount,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
      queryTimeMs: Math.round((performance.now() - startMs) * 100) / 100,
    };
  }

  public listExpensesPaginated(
    shopId: string,
    opts: { q?: string; category?: string; dateFrom?: string; dateTo?: string; page?: number; pageSize?: number }
  ): PaginatedResult<ExpenseEntry> {
    const startMs = performance.now();
    const pageSize = Math.min(200, Math.max(10, Number(opts.pageSize) || 50));
    const page = Math.max(1, Number(opts.page) || 1);
    const offset = (page - 1) * pageSize;
    if (!this.db) {
      return { items: [], totalCount: 0, page, pageSize, totalPages: 1, queryTimeMs: 0 };
    }

    const where: string[] = ['shop_id = ?'];
    const params: any[] = [shopId];
    if (opts.category && opts.category !== 'All' && opts.category !== 'all') {
      where.push('category = ?');
      params.push(opts.category);
    }
    if (opts.dateFrom) {
      const fromMs = parseTimestampMs(opts.dateFrom);
      if (fromMs > 0) {
        where.push('date_ms >= ?');
        params.push(fromMs);
      }
    }
    if (opts.dateTo) {
      const toMs = parseTimestampMs(opts.dateTo);
      if (toMs > 0) {
        where.push('date_ms <= ?');
        params.push(toMs + 86_399_999);
      }
    }
    if (opts.q && opts.q.trim()) {
      const q = opts.q.trim();
      where.push('(title LIKE ? OR category LIKE ?)');
      params.push(`%${q}%`, `%${q}%`);
    }

    const whereSql = where.join(' AND ');
    const countRow = this.db.prepare(`SELECT COUNT(*) AS cnt FROM expenses WHERE ${whereSql}`).get(...params) as { cnt: number };
    const totalCount = Number(countRow?.cnt || 0);
    const rows = this.db
      .prepare(`SELECT payload_json FROM expenses WHERE ${whereSql} ORDER BY date_ms DESC LIMIT ? OFFSET ?`)
      .all(...params, pageSize, offset) as Array<{ payload_json: string }>;

    return {
      items: rows.map((r) => JSON.parse(r.payload_json) as ExpenseEntry),
      totalCount,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(totalCount / pageSize)),
      queryTimeMs: Math.round((performance.now() - startMs) * 100) / 100,
    };
  }

  public getDashboardAndReportSummary(
    shopId: string,
    opts: { dateFrom?: string; dateTo?: string; canViewCost: boolean; bypassCache?: boolean }
  ): ShopDashboardSummary {
    const startMs = performance.now();
    const cacheKey = `${shopId}|${opts.dateFrom || ''}|${opts.dateTo || ''}|${opts.canViewCost ? '1' : '0'}`;
    if (!opts.bypassCache && !opts.dateFrom && !opts.dateTo) {
      const cached = this.summaryCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return {
          ...cached.data,
          fromCache: true,
          queryTimeMs: Math.round((performance.now() - startMs) * 100) / 100,
        };
      }
    }

    const empty: ShopDashboardSummary = {
      shopId,
      generatedAt: new Date().toISOString(),
      queryTimeMs: 0,
      fromCache: false,
      inventory: {
        totalProducts: 0,
        lowStockCount: 0,
        outOfStockCount: 0,
        totalUnitsInStock: 0,
        totalCostValue: opts.canViewCost ? 0 : null,
        totalRetailValue: 0,
      },
      sales: {
        totalInvoices: 0,
        grossSalesRevenue: 0,
        totalProfit: opts.canViewCost ? 0 : null,
        cashSalesTotal: 0,
        creditSalesTotal: 0,
        cardSalesTotal: 0,
        returnsCount: 0,
        returnsTotal: 0,
      },
      purchases: {
        totalInvoices: 0,
        totalAmount: 0,
        paidAmount: 0,
        payableBalance: 0,
      },
      accounts: {
        totalCustomers: 0,
        totalCustomerUdhaar: 0,
        totalSuppliers: 0,
        totalSupplierPayable: 0,
        totalExpenses: 0,
        expensesCount: 0,
      },
      dailyBreakdown: [],
    };
    if (!this.db) return empty;

    let statsRow = this.db
      .prepare('SELECT * FROM shop_summary_stats WHERE shop_id = ?')
      .get(shopId) as any;

    if (!statsRow) {
      this.recomputeShopSummaryInternal(shopId);
      statsRow = this.db.prepare('SELECT * FROM shop_summary_stats WHERE shop_id = ?').get(shopId) as any;
    }

    let salesAgg: any = statsRow;
    let purchAgg: any = statsRow;
    let expAgg: any = statsRow;
    let retAgg: any = statsRow;

    const fromMs = opts.dateFrom ? parseTimestampMs(opts.dateFrom) : 0;
    const toMs = opts.dateTo ? parseTimestampMs(opts.dateTo) + 86_399_999 : 0;

    if (fromMs > 0 || toMs > 0) {
      const sWhere = ['shop_id = ?', "mode = 'sale'"];
      const sParams: any[] = [shopId];
      const pWhere = ['shop_id = ?'];
      const pParams: any[] = [shopId];
      const eWhere = ['shop_id = ?'];
      const eParams: any[] = [shopId];
      const rWhere = ['shop_id = ?'];
      const rParams: any[] = [shopId];

      if (fromMs > 0) {
        sWhere.push('created_at_ms >= ?');
        sParams.push(fromMs);
        pWhere.push('created_at_ms >= ?');
        pParams.push(fromMs);
        eWhere.push('date_ms >= ?');
        eParams.push(fromMs);
        rWhere.push('created_at_ms >= ?');
        rParams.push(fromMs);
      }
      if (toMs > 0) {
        sWhere.push('created_at_ms <= ?');
        sParams.push(toMs);
        pWhere.push('created_at_ms <= ?');
        pParams.push(toMs);
        eWhere.push('date_ms <= ?');
        eParams.push(toMs);
        rWhere.push('created_at_ms <= ?');
        rParams.push(toMs);
      }

      salesAgg = this.db
        .prepare(
          `SELECT
             COUNT(*) AS total_sales_count,
             COALESCE(SUM(grand_total), 0) AS total_sales_revenue,
             COALESCE(SUM(profit), 0) AS total_sales_profit,
             COALESCE(SUM(CASE WHEN payment_method = 'cash' THEN grand_total ELSE 0 END), 0) AS cash_sales_total,
             COALESCE(SUM(CASE WHEN payment_method = 'credit' THEN grand_total ELSE 0 END), 0) AS credit_sales_total,
             COALESCE(SUM(CASE WHEN payment_method = 'card' THEN grand_total ELSE 0 END), 0) AS card_sales_total
           FROM sales WHERE ${sWhere.join(' AND ')}`
        )
        .get(...sParams);
      retAgg = this.db
        .prepare(`SELECT COUNT(*) AS sale_returns_count, COALESCE(SUM(refund_amount), 0) AS sale_returns_total FROM sale_returns WHERE ${rWhere.join(' AND ')}`)
        .get(...rParams);
      purchAgg = this.db
        .prepare(
          `SELECT
             COUNT(*) AS total_purchases_count,
             COALESCE(SUM(total_amount), 0) AS total_purchases_amount,
             COALESCE(SUM(paid_amount), 0) AS total_purchases_paid,
             COALESCE(SUM(balance_due), 0) AS total_purchases_due
           FROM purchases WHERE ${pWhere.join(' AND ')}`
        )
        .get(...pParams);
      expAgg = this.db
        .prepare(`SELECT COUNT(*) AS total_expenses_count, COALESCE(SUM(amount), 0) AS total_expenses_amount FROM expenses WHERE ${eWhere.join(' AND ')}`)
        .get(...eParams);
    }

    const dailyRows = this.db
      .prepare(
        `SELECT day_iso AS day, COUNT(*) AS salesCount, COALESCE(SUM(grand_total), 0) AS revenue, COALESCE(SUM(profit), 0) AS profit
         FROM sales
         WHERE shop_id = ? AND mode = 'sale' AND day_iso != ''
         ${fromMs > 0 ? 'AND created_at_ms >= ?' : ''}
         ${toMs > 0 ? 'AND created_at_ms <= ?' : ''}
         GROUP BY day_iso
         ORDER BY day_iso DESC
         LIMIT 31`
      )
      .all(...[shopId, ...(fromMs > 0 ? [fromMs] : []), ...(toMs > 0 ? [toMs] : [])]) as Array<{
      day: string;
      salesCount: number;
      revenue: number;
      profit: number;
    }>;

    const result: ShopDashboardSummary = {
      shopId,
      generatedAt: new Date().toISOString(),
      queryTimeMs: Math.round((performance.now() - startMs) * 100) / 100,
      fromCache: false,
      inventory: {
        totalProducts: Number(statsRow?.total_products || 0),
        lowStockCount: Number(statsRow?.low_stock_count || 0),
        outOfStockCount: Number(statsRow?.out_of_stock_count || 0),
        totalUnitsInStock: roundMoney(Number(statsRow?.total_units_in_stock || 0)),
        totalCostValue: opts.canViewCost ? roundMoney(Number(statsRow?.inventory_cost_value || 0)) : null,
        totalRetailValue: roundMoney(Number(statsRow?.inventory_retail_value || 0)),
      },
      sales: {
        totalInvoices: Number(salesAgg?.total_sales_count || 0),
        grossSalesRevenue: roundMoney(Number(salesAgg?.total_sales_revenue || 0)),
        totalProfit: opts.canViewCost ? roundMoney(Number(salesAgg?.total_sales_profit || 0)) : null,
        cashSalesTotal: roundMoney(Number(salesAgg?.cash_sales_total || 0)),
        creditSalesTotal: roundMoney(Number(salesAgg?.credit_sales_total || 0)),
        cardSalesTotal: roundMoney(Number(salesAgg?.card_sales_total || 0)),
        returnsCount: Number(retAgg?.sale_returns_count || 0),
        returnsTotal: roundMoney(Number(retAgg?.sale_returns_total || 0)),
      },
      purchases: {
        totalInvoices: Number(purchAgg?.total_purchases_count || 0),
        totalAmount: roundMoney(Number(purchAgg?.total_purchases_amount || 0)),
        paidAmount: roundMoney(Number(purchAgg?.total_purchases_paid || 0)),
        payableBalance: roundMoney(Number(purchAgg?.total_purchases_due || 0)),
      },
      accounts: {
        totalCustomers: Number(statsRow?.total_customers || 0),
        totalCustomerUdhaar: roundMoney(Number(statsRow?.total_customer_udhaar || 0)),
        totalSuppliers: Number(statsRow?.total_suppliers || 0),
        totalSupplierPayable: roundMoney(Number(statsRow?.total_supplier_payable || 0)),
        totalExpenses: roundMoney(Number(expAgg?.total_expenses_amount || 0)),
        expensesCount: Number(expAgg?.total_expenses_count || 0),
      },
      dailyBreakdown: dailyRows.map((d) => ({
        day: d.day,
        salesCount: Number(d.salesCount || 0),
        revenue: roundMoney(Number(d.revenue || 0)),
        profit: opts.canViewCost ? roundMoney(Number(d.profit || 0)) : null,
      })),
    };

    if (!opts.dateFrom && !opts.dateTo) {
      this.summaryCache.set(cacheKey, { expiresAt: Date.now() + 15_000, data: result });
    }
    return result;
  }

  public getShopScaleMeta(shopId: string): StoreScaleMeta {
    const cap = getScaleEngineCapabilities();
    let dbSizeBytes = 0;
    try {
      if (fs.existsSync(this.dbPath)) {
        dbSizeBytes = fs.statSync(this.dbPath).size;
      }
    } catch {}

    if (!this.db) {
      return {
        sqliteActive: false,
        engineName: cap.engineName,
        totalProducts: 0,
        totalSales: 0,
        totalPurchases: 0,
        totalCustomers: 0,
        totalStockMovements: 0,
        totalExpenses: 0,
        totalRecords: 0,
        dbSizeBytes,
      };
    }

    const stats = this.db.prepare('SELECT * FROM shop_summary_stats WHERE shop_id = ?').get(shopId) as any;
    const stockMovRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM stock_movements WHERE shop_id = ?')
      .get(shopId) as { cnt: number };

    const totalProducts = Number(stats?.total_products || 0);
    const totalSales = Number(stats?.total_sales_count || 0);
    const totalPurchases = Number(stats?.total_purchases_count || 0);
    const totalCustomers = Number(stats?.total_customers || 0);
    const totalStockMovements = Number(stockMovRow?.cnt || 0);
    const totalExpenses = Number(stats?.total_expenses_count || 0);

    return {
      sqliteActive: true,
      engineName: cap.engineName,
      totalProducts,
      totalSales,
      totalPurchases,
      totalCustomers,
      totalStockMovements,
      totalExpenses,
      totalRecords: totalProducts + totalSales + totalPurchases + totalCustomers + totalStockMovements + totalExpenses,
      dbSizeBytes,
    };
  }

  // =========================================================================
  // ENTERPRISE INVENTORY EXPIRY & LOW STOCK ALERT SQL QUERIES (NO ITEM CAPS)
  // =========================================================================

  public getInventoryAlertSummary(
    shopId: string,
    settingsInput?: Partial<InventoryAlertSettings> | null,
    canViewCost = true,
    asOfDateIsoInput?: string
  ): InventoryAlertSummaryTotals {
    const settings = normalizeInventoryAlertSettings(settingsInput);
    const asOfDateIso = parseExpiryDateIso(asOfDateIsoInput) || getLocalTodayIsoDate();
    const todayMs = isoDateToUtcMs(asOfDateIso) ?? Date.now();
    const urgentEndMs = todayMs + settings.urgentDays * 86_400_000;
    const soonEndMs = todayMs + settings.expiringSoonDays * 86_400_000;

    if (!this.db) {
      return {
        asOfDate: asOfDateIso,
        settings,
        expiredBatchesCount: 0,
        urgentBatchesCount: 0,
        expiringSoonBatchesCount: 0,
        totalExpiringSoonWithUrgentCount: 0,
        missingExpiryBatchesCount: 0,
        outOfStockCount: 0,
        lowStockOnlyCount: 0,
        runningLowCount: 0,
        totalLowAndRunningLowCount: 0,
        unconfiguredMinStockCount: 0,
        dualAlertProductsCount: 0,
        totalInventoryAlerts: 0,
        expiredUnitsTotal: 0,
        expiringSoonUnitsTotal: 0,
        expiredStockValue: canViewCost ? 0 : null,
        expiringSoonStockValue: canViewCost ? 0 : null,
        lowStockShortageUnitsTotal: 0,
      };
    }

    const batchAgg = this.db
      .prepare(
        `WITH active_items AS (
           SELECT b.product_id, b.expiry_date_ms, b.remaining_qty AS qty, b.purchase_price AS cost
           FROM product_batches b
           WHERE b.shop_id = ? AND b.remaining_qty > 0
           UNION ALL
           SELECT p.id AS product_id, p.expiry_date_ms, p.stock AS qty, p.cost_price AS cost
           FROM products p
           WHERE p.shop_id = ? AND p.stock > 0
             AND NOT EXISTS (
               SELECT 1 FROM product_batches b2
               WHERE b2.shop_id = p.shop_id AND b2.product_id = p.id AND b2.remaining_qty > 0
             )
         )
         SELECT
           COALESCE(SUM(CASE WHEN expiry_date_ms IS NOT NULL AND expiry_date_ms <= ? THEN 1 ELSE 0 END), 0) AS expired_cnt,
           COALESCE(SUM(CASE WHEN expiry_date_ms IS NOT NULL AND expiry_date_ms > ? AND expiry_date_ms <= ? THEN 1 ELSE 0 END), 0) AS urgent_cnt,
           COALESCE(SUM(CASE WHEN expiry_date_ms IS NOT NULL AND expiry_date_ms > ? AND expiry_date_ms <= ? THEN 1 ELSE 0 END), 0) AS soon_cnt,
           COALESCE(SUM(CASE WHEN expiry_date_ms IS NULL THEN 1 ELSE 0 END), 0) AS missing_cnt,
           COALESCE(SUM(CASE WHEN expiry_date_ms IS NOT NULL AND expiry_date_ms <= ? THEN qty ELSE 0 END), 0) AS expired_units,
           COALESCE(SUM(CASE WHEN expiry_date_ms IS NOT NULL AND expiry_date_ms > ? AND expiry_date_ms <= ? THEN qty ELSE 0 END), 0) AS soon_units,
           COALESCE(SUM(CASE WHEN expiry_date_ms IS NOT NULL AND expiry_date_ms <= ? THEN qty * cost ELSE 0 END), 0) AS expired_val,
           COALESCE(SUM(CASE WHEN expiry_date_ms IS NOT NULL AND expiry_date_ms > ? AND expiry_date_ms <= ? THEN qty * cost ELSE 0 END), 0) AS soon_val
         FROM active_items`
      )
      .get(
        shopId,
        shopId,
        todayMs,
        todayMs,
        urgentEndMs,
        urgentEndMs,
        soonEndMs,
        todayMs,
        todayMs,
        soonEndMs,
        todayMs,
        todayMs,
        soonEndMs
      ) as any;

    const stockAgg = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN stock <= 0 THEN 1 ELSE 0 END), 0) AS out_cnt,
           COALESCE(SUM(CASE WHEN stock > 0 AND has_min_stock = 1 AND stock <= low_stock_alert THEN 1 ELSE 0 END), 0) AS low_cnt,
           COALESCE(SUM(CASE WHEN stock > 0 AND has_min_stock = 1 AND stock > low_stock_alert AND stock <= (low_stock_alert + ?) THEN 1 ELSE 0 END), 0) AS run_low_cnt,
           COALESCE(SUM(CASE WHEN stock > 0 AND has_min_stock = 0 THEN 1 ELSE 0 END), 0) AS unconf_cnt,
           COALESCE(SUM(CASE WHEN has_min_stock = 1 AND stock < low_stock_alert THEN (low_stock_alert - CASE WHEN stock > 0 THEN stock ELSE 0 END) ELSE 0 END), 0) AS shortage_units
         FROM products WHERE shop_id = ?`
      )
      .get(settings.runningLowExtraUnits, shopId) as any;

    const dualRow = this.db
      .prepare(
        `WITH alerted_exp_prods AS (
           SELECT DISTINCT b.product_id
           FROM product_batches b
           WHERE b.shop_id = ? AND b.remaining_qty > 0 AND b.expiry_date_ms IS NOT NULL AND b.expiry_date_ms <= ?
           UNION
           SELECT p.id AS product_id
           FROM products p
           WHERE p.shop_id = ? AND p.stock > 0 AND p.expiry_date_ms IS NOT NULL AND p.expiry_date_ms <= ?
             AND NOT EXISTS (
               SELECT 1 FROM product_batches b2
               WHERE b2.shop_id = p.shop_id AND b2.product_id = p.id AND b2.remaining_qty > 0
             )
         )
         SELECT COUNT(*) AS dual_cnt
         FROM products p
         INNER JOIN alerted_exp_prods ae ON ae.product_id = p.id
         WHERE p.shop_id = ?
           AND (p.stock <= 0 OR (p.has_min_stock = 1 AND p.stock <= (p.low_stock_alert + ?)))`
      )
      .get(shopId, soonEndMs, shopId, soonEndMs, shopId, settings.runningLowExtraUnits) as { dual_cnt: number };

    const expiredBatchesCount = Number(batchAgg?.expired_cnt || 0);
    const urgentBatchesCount = Number(batchAgg?.urgent_cnt || 0);
    const expiringSoonBatchesCount = Number(batchAgg?.soon_cnt || 0);
    const totalExpiringSoonWithUrgentCount = urgentBatchesCount + expiringSoonBatchesCount;
    const outOfStockCount = Number(stockAgg?.out_cnt || 0);
    const lowStockOnlyCount = Number(stockAgg?.low_cnt || 0);
    const runningLowCount = Number(stockAgg?.run_low_cnt || 0);
    const totalLowAndRunningLowCount = lowStockOnlyCount + runningLowCount;

    return {
      asOfDate: asOfDateIso,
      settings,
      expiredBatchesCount,
      urgentBatchesCount,
      expiringSoonBatchesCount,
      totalExpiringSoonWithUrgentCount,
      missingExpiryBatchesCount: Number(batchAgg?.missing_cnt || 0),
      outOfStockCount,
      lowStockOnlyCount,
      runningLowCount,
      totalLowAndRunningLowCount,
      unconfiguredMinStockCount: Number(stockAgg?.unconf_cnt || 0),
      dualAlertProductsCount: Number(dualRow?.dual_cnt || 0),
      totalInventoryAlerts:
        expiredBatchesCount +
        totalExpiringSoonWithUrgentCount +
        totalLowAndRunningLowCount +
        outOfStockCount,
      expiredUnitsTotal: roundMoney(Number(batchAgg?.expired_units || 0)),
      expiringSoonUnitsTotal: roundMoney(Number(batchAgg?.soon_units || 0)),
      expiredStockValue: canViewCost ? roundMoney(Number(batchAgg?.expired_val || 0)) : null,
      expiringSoonStockValue: canViewCost ? roundMoney(Number(batchAgg?.soon_val || 0)) : null,
      lowStockShortageUnitsTotal: roundMoney(Number(stockAgg?.shortage_units || 0)),
    };
  }

  public queryExpiryAlertsPaginated(
    shopId: string,
    opts: {
      q?: string;
      category?: string;
      supplierId?: string;
      supplierName?: string;
      batchNumber?: string;
      expiryDate?: string;
      statusFilter?: 'all_alerts' | 'expired' | 'urgent' | 'expiring_soon' | 'soon_and_urgent' | 'missing' | 'safe' | 'all';
      sort?: 'nearest_expiry' | 'lowest_stock' | 'highest_stock' | 'name_asc';
      settings?: Partial<InventoryAlertSettings> | null;
      asOfDateIso?: string;
      canViewCost: boolean;
      page?: number;
      pageSize?: number;
      forExport?: boolean;
    }
  ): {
    items: ExpiryAlertRow[];
    totalCount: number;
    page: number;
    pageSize: number;
    totalPages: number;
    queryTimeMs: number;
    totalAffectedQty: number;
    totalAffectedPurchaseValue: number | null;
    expiredCount: number;
    urgentCount: number;
    expiringSoonCount: number;
    missingCount: number;
    categories: string[];
    suppliers: Array<{ id: string; name: string }>;
  } {
    const startMs = performance.now();
    const settings = normalizeInventoryAlertSettings(opts.settings);
    const asOfDateIso = parseExpiryDateIso(opts.asOfDateIso) || getLocalTodayIsoDate();
    const todayMs = isoDateToUtcMs(asOfDateIso) ?? Date.now();
    const urgentEndMs = todayMs + settings.urgentDays * 86_400_000;
    const soonEndMs = todayMs + settings.expiringSoonDays * 86_400_000;
    const pageSize = opts.forExport ? 1_000_000 : Math.min(200, Math.max(10, Number(opts.pageSize) || 50));
    const page = Math.max(1, Number(opts.page) || 1);
    const offset = (page - 1) * pageSize;

    if (!this.db) {
      return {
        items: [],
        totalCount: 0,
        page,
        pageSize,
        totalPages: 1,
        queryTimeMs: 0,
        totalAffectedQty: 0,
        totalAffectedPurchaseValue: opts.canViewCost ? 0 : null,
        expiredCount: 0,
        urgentCount: 0,
        expiringSoonCount: 0,
        missingCount: 0,
        categories: [],
        suppliers: [],
      };
    }

    const cteSql = `
      WITH unified_batches AS (
        SELECT
          b.id AS batch_id,
          b.product_id,
          COALESCE(NULLIF(p.name, ''), b.product_name) AS product_name,
          COALESCE(NULLIF(p.barcode, ''), b.barcode) AS barcode,
          COALESCE(NULLIF(p.sku, ''), b.sku) AS sku,
          COALESCE(NULLIF(p.category, ''), b.category, 'General') AS category,
          p.unit AS unit,
          p.payload_json AS prod_payload,
          b.batch_number,
          b.remaining_qty AS available_qty,
          COALESCE(NULLIF(b.purchase_date, ''), p.last_purchase_date, '') AS purchase_date,
          b.expiry_date,
          b.expiry_date_ms,
          b.purchase_price,
          COALESCE(NULLIF(b.supplier_id, ''), p.primary_supplier_id, '') AS supplier_id,
          COALESCE(NULLIF(b.supplier_name, ''), p.primary_supplier_name, '') AS supplier_name,
          b.supplier_invoice_no,
          0 AS is_derived_legacy
        FROM product_batches b
        INNER JOIN products p ON p.shop_id = b.shop_id AND p.id = b.product_id
        WHERE b.shop_id = ? AND b.remaining_qty > 0
        UNION ALL
        SELECT
          ('legacy-batch-' || p.id) AS batch_id,
          p.id AS product_id,
          p.name AS product_name,
          p.barcode,
          p.sku,
          COALESCE(NULLIF(p.category, ''), 'General') AS category,
          p.unit,
          p.payload_json AS prod_payload,
          CASE WHEN p.batch_number != '' THEN p.batch_number ELSE 'DEFAULT-BATCH' END AS batch_number,
          p.stock AS available_qty,
          p.last_purchase_date AS purchase_date,
          p.expiry_date,
          p.expiry_date_ms,
          p.cost_price AS purchase_price,
          p.primary_supplier_id AS supplier_id,
          p.primary_supplier_name AS supplier_name,
          '' AS supplier_invoice_no,
          1 AS is_derived_legacy
        FROM products p
        WHERE p.shop_id = ? AND p.stock > 0
          AND NOT EXISTS (
            SELECT 1 FROM product_batches b2
            WHERE b2.shop_id = p.shop_id AND b2.product_id = p.id AND b2.remaining_qty > 0
          )
      )
    `;

    const baseWhere: string[] = ['1=1'];
    const baseParams: any[] = [shopId, shopId];

    const q = String(opts.q || '').trim();
    if (q) {
      baseWhere.push('(product_name LIKE ? OR barcode LIKE ? OR sku LIKE ? OR batch_number LIKE ?)');
      baseParams.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    }
    const category = String(opts.category || '').trim();
    if (category && category.toLowerCase() !== 'all') {
      baseWhere.push('LOWER(category) = LOWER(?)');
      baseParams.push(category);
    }
    const supplierId = String(opts.supplierId || '').trim();
    if (supplierId && supplierId.toLowerCase() !== 'all') {
      baseWhere.push('(LOWER(supplier_id) = LOWER(?) OR LOWER(supplier_name) = LOWER(?))');
      baseParams.push(supplierId, supplierId);
    }
    const supplierName = String(opts.supplierName || '').trim();
    if (supplierName && supplierName.toLowerCase() !== 'all') {
      baseWhere.push('supplier_name LIKE ?');
      baseParams.push(`%${supplierName}%`);
    }
    const batchNumber = String(opts.batchNumber || '').trim();
    if (batchNumber) {
      baseWhere.push('batch_number LIKE ?');
      baseParams.push(`%${batchNumber}%`);
    }
    const exactExpiry = parseExpiryDateIso(opts.expiryDate);
    if (exactExpiry) {
      baseWhere.push('expiry_date = ?');
      baseParams.push(exactExpiry);
    }

    const baseWhereSql = baseWhere.join(' AND ');
    const countsRow = this.db
      .prepare(
        `${cteSql}
         SELECT
           COALESCE(SUM(CASE WHEN expiry_date_ms IS NOT NULL AND expiry_date_ms <= ? THEN 1 ELSE 0 END), 0) AS expired_cnt,
           COALESCE(SUM(CASE WHEN expiry_date_ms IS NOT NULL AND expiry_date_ms > ? AND expiry_date_ms <= ? THEN 1 ELSE 0 END), 0) AS urgent_cnt,
           COALESCE(SUM(CASE WHEN expiry_date_ms IS NOT NULL AND expiry_date_ms > ? AND expiry_date_ms <= ? THEN 1 ELSE 0 END), 0) AS soon_cnt,
           COALESCE(SUM(CASE WHEN expiry_date_ms IS NULL THEN 1 ELSE 0 END), 0) AS missing_cnt
         FROM unified_batches WHERE ${baseWhereSql}`
      )
      .get(...baseParams, todayMs, todayMs, urgentEndMs, urgentEndMs, soonEndMs) as any;

    const statusWhere: string[] = [...baseWhere];
    const statusParams: any[] = [...baseParams];
    const st = opts.statusFilter || 'all_alerts';
    if (st === 'all_alerts') {
      statusWhere.push('expiry_date_ms IS NOT NULL AND expiry_date_ms <= ?');
      statusParams.push(soonEndMs);
    } else if (st === 'expired') {
      statusWhere.push('expiry_date_ms IS NOT NULL AND expiry_date_ms <= ?');
      statusParams.push(todayMs);
    } else if (st === 'urgent') {
      statusWhere.push('expiry_date_ms IS NOT NULL AND expiry_date_ms > ? AND expiry_date_ms <= ?');
      statusParams.push(todayMs, urgentEndMs);
    } else if (st === 'expiring_soon') {
      statusWhere.push('expiry_date_ms IS NOT NULL AND expiry_date_ms > ? AND expiry_date_ms <= ?');
      statusParams.push(urgentEndMs, soonEndMs);
    } else if (st === 'soon_and_urgent') {
      statusWhere.push('expiry_date_ms IS NOT NULL AND expiry_date_ms > ? AND expiry_date_ms <= ?');
      statusParams.push(todayMs, soonEndMs);
    } else if (st === 'missing') {
      statusWhere.push('expiry_date_ms IS NULL');
    } else if (st === 'safe') {
      statusWhere.push('expiry_date_ms IS NOT NULL AND expiry_date_ms > ?');
      statusParams.push(soonEndMs);
    }

    const filteredWhereSql = statusWhere.join(' AND ');
    const aggRow = this.db
      .prepare(
        `${cteSql}
         SELECT
           COUNT(*) AS cnt,
           COALESCE(SUM(available_qty), 0) AS sum_qty,
           COALESCE(SUM(available_qty * purchase_price), 0) AS sum_val
         FROM unified_batches WHERE ${filteredWhereSql}`
      )
      .get(...statusParams) as any;

    let orderBy = 'CASE WHEN expiry_date_ms IS NULL THEN 1 ELSE 0 END, expiry_date_ms ASC, product_name COLLATE NOCASE ASC';
    if (opts.sort === 'lowest_stock') {
      orderBy = 'available_qty ASC, product_name COLLATE NOCASE ASC';
    } else if (opts.sort === 'highest_stock') {
      orderBy = 'available_qty DESC, product_name COLLATE NOCASE ASC';
    } else if (opts.sort === 'name_asc') {
      orderBy = 'product_name COLLATE NOCASE ASC';
    }

    const limitSql = opts.forExport ? '' : 'LIMIT ? OFFSET ?';
    const dataParams = opts.forExport ? statusParams : [...statusParams, pageSize, offset];
    const rows = this.db
      .prepare(
        `${cteSql}
         SELECT * FROM unified_batches WHERE ${filteredWhereSql} ORDER BY ${orderBy} ${limitSql}`
      )
      .all(...dataParams) as any[];

    const items: ExpiryAlertRow[] = rows.map((r) => {
      let imageUrl = '';
      let supplierInv = String(r.supplier_invoice_no || '');
      try {
        const parsedProd = JSON.parse(r.prod_payload) as Product;
        imageUrl = parsedProd.imageUrl || '';
        if (!supplierInv) supplierInv = parsedProd.primarySupplierInvoiceNo || '';
      } catch {}
      const exp = classifyExpiryStatus(r.expiry_date, settings, asOfDateIso);
      const qty = roundMoney(Number(r.available_qty || 0));
      const cost = roundMoney(Number(r.purchase_price || 0));
      return {
        batchId: String(r.batch_id),
        productId: String(r.product_id),
        productName: String(r.product_name || 'Product'),
        imageUrl,
        barcode: String(r.barcode || ''),
        sku: String(r.sku || ''),
        category: String(r.category || 'General'),
        unit: String(r.unit || 'Pcs'),
        batchNumber: String(r.batch_number || 'DEFAULT-BATCH'),
        availableQty: qty,
        purchaseDate: String(r.purchase_date || ''),
        expiryDate: exp.normalizedExpiryDate,
        daysRemaining: exp.daysRemaining,
        purchasePrice: opts.canViewCost ? cost : null,
        totalStockValue: opts.canViewCost ? roundMoney(qty * cost) : null,
        supplierId: String(r.supplier_id || ''),
        supplierName: String(r.supplier_name || ''),
        supplierInvoiceNo: supplierInv,
        expiryStatus: exp.status,
        expiryStatusLabel: exp.label,
        isDerivedLegacy: Boolean(r.is_derived_legacy),
      };
    });

    const catRows = this.db
      .prepare(`SELECT DISTINCT category FROM products WHERE shop_id = ? AND category != '' ORDER BY category ASC LIMIT 200`)
      .all(shopId) as Array<{ category: string }>;
    const supRows = this.db
      .prepare(`SELECT id, name FROM suppliers WHERE shop_id = ? AND name != '' ORDER BY name COLLATE NOCASE ASC LIMIT 500`)
      .all(shopId) as Array<{ id: string; name: string }>;

    const totalCount = Number(aggRow?.cnt || 0);
    return {
      items,
      totalCount,
      page,
      pageSize: opts.forExport ? totalCount || 1 : pageSize,
      totalPages: opts.forExport ? 1 : Math.max(1, Math.ceil(totalCount / pageSize)),
      queryTimeMs: Math.round((performance.now() - startMs) * 100) / 100,
      totalAffectedQty: roundMoney(Number(aggRow?.sum_qty || 0)),
      totalAffectedPurchaseValue: opts.canViewCost ? roundMoney(Number(aggRow?.sum_val || 0)) : null,
      expiredCount: Number(countsRow?.expired_cnt || 0),
      urgentCount: Number(countsRow?.urgent_cnt || 0),
      expiringSoonCount: Number(countsRow?.soon_cnt || 0),
      missingCount: Number(countsRow?.missing_cnt || 0),
      categories: catRows.map((c) => c.category),
      suppliers: supRows,
    };
  }

  public queryLowStockAlertsPaginated(
    shopId: string,
    opts: {
      q?: string;
      category?: string;
      supplierId?: string;
      supplierName?: string;
      statusFilter?: 'all_alerts' | 'out_of_stock' | 'low_stock' | 'running_low' | 'unconfigured' | 'adequate' | 'all';
      sort?: 'lowest_stock' | 'highest_stock' | 'highest_shortage' | 'name_asc';
      settings?: Partial<InventoryAlertSettings> | null;
      canViewCost: boolean;
      page?: number;
      pageSize?: number;
      forExport?: boolean;
    }
  ): {
    items: LowStockAlertRow[];
    totalCount: number;
    page: number;
    pageSize: number;
    totalPages: number;
    queryTimeMs: number;
    totalCurrentStock: number;
    totalShortageQty: number;
    totalStockValue: number | null;
    outOfStockCount: number;
    lowStockCount: number;
    runningLowCount: number;
    unconfiguredCount: number;
    categories: string[];
    suppliers: Array<{ id: string; name: string }>;
  } {
    const startMs = performance.now();
    const settings = normalizeInventoryAlertSettings(opts.settings);
    const pageSize = opts.forExport ? 1_000_000 : Math.min(200, Math.max(10, Number(opts.pageSize) || 50));
    const page = Math.max(1, Number(opts.page) || 1);
    const offset = (page - 1) * pageSize;

    if (!this.db) {
      return {
        items: [],
        totalCount: 0,
        page,
        pageSize,
        totalPages: 1,
        queryTimeMs: 0,
        totalCurrentStock: 0,
        totalShortageQty: 0,
        totalStockValue: opts.canViewCost ? 0 : null,
        outOfStockCount: 0,
        lowStockCount: 0,
        runningLowCount: 0,
        unconfiguredCount: 0,
        categories: [],
        suppliers: [],
      };
    }

    const baseWhere: string[] = ['p.shop_id = ?'];
    const baseParams: any[] = [shopId];
    const q = String(opts.q || '').trim();
    if (q) {
      baseWhere.push('(p.name LIKE ? OR p.barcode LIKE ? OR p.sku LIKE ?)');
      baseParams.push(`%${q}%`, `%${q}%`, `%${q}%`);
    }
    const category = String(opts.category || '').trim();
    if (category && category.toLowerCase() !== 'all') {
      baseWhere.push('LOWER(p.category) = LOWER(?)');
      baseParams.push(category);
    }
    const supplierId = String(opts.supplierId || '').trim();
    if (supplierId && supplierId.toLowerCase() !== 'all') {
      baseWhere.push('(LOWER(p.primary_supplier_id) = LOWER(?) OR LOWER(p.primary_supplier_name) = LOWER(?) OR LOWER(p.supplier_id) = LOWER(?))');
      baseParams.push(supplierId, supplierId, supplierId);
    }
    const supplierName = String(opts.supplierName || '').trim();
    if (supplierName && supplierName.toLowerCase() !== 'all') {
      baseWhere.push('p.primary_supplier_name LIKE ?');
      baseParams.push(`%${supplierName}%`);
    }

    const baseWhereSql = baseWhere.join(' AND ');
    const countsRow = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN p.stock <= 0 THEN 1 ELSE 0 END), 0) AS out_cnt,
           COALESCE(SUM(CASE WHEN p.stock > 0 AND p.has_min_stock = 1 AND p.stock <= p.low_stock_alert THEN 1 ELSE 0 END), 0) AS low_cnt,
           COALESCE(SUM(CASE WHEN p.stock > 0 AND p.has_min_stock = 1 AND p.stock > p.low_stock_alert AND p.stock <= (p.low_stock_alert + ?) THEN 1 ELSE 0 END), 0) AS run_low_cnt,
           COALESCE(SUM(CASE WHEN p.stock > 0 AND p.has_min_stock = 0 THEN 1 ELSE 0 END), 0) AS unconf_cnt
         FROM products p WHERE ${baseWhereSql}`
      )
      .get(settings.runningLowExtraUnits, ...baseParams) as any;

    const statusWhere: string[] = [...baseWhere];
    const statusParams: any[] = [...baseParams];
    const st = opts.statusFilter || 'all_alerts';
    if (st === 'all_alerts') {
      statusWhere.push('(p.stock <= 0 OR (p.has_min_stock = 1 AND p.stock <= (p.low_stock_alert + ?)))');
      statusParams.push(settings.runningLowExtraUnits);
    } else if (st === 'out_of_stock') {
      statusWhere.push('p.stock <= 0');
    } else if (st === 'low_stock') {
      statusWhere.push('p.stock > 0 AND p.has_min_stock = 1 AND p.stock <= p.low_stock_alert');
    } else if (st === 'running_low') {
      statusWhere.push('p.stock > 0 AND p.has_min_stock = 1 AND p.stock > p.low_stock_alert AND p.stock <= (p.low_stock_alert + ?)');
      statusParams.push(settings.runningLowExtraUnits);
    } else if (st === 'unconfigured') {
      statusWhere.push('p.stock > 0 AND p.has_min_stock = 0');
    } else if (st === 'adequate') {
      statusWhere.push('p.stock > 0 AND p.has_min_stock = 1 AND p.stock > (p.low_stock_alert + ?)');
      statusParams.push(settings.runningLowExtraUnits);
    }

    const filteredWhereSql = statusWhere.join(' AND ');
    const aggRow = this.db
      .prepare(
        `SELECT
           COUNT(*) AS cnt,
           COALESCE(SUM(p.stock), 0) AS sum_stock,
           COALESCE(SUM(CASE WHEN p.has_min_stock = 1 AND p.stock < p.low_stock_alert THEN (p.low_stock_alert - CASE WHEN p.stock > 0 THEN p.stock ELSE 0 END) ELSE 0 END), 0) AS sum_shortage,
           COALESCE(SUM(CASE WHEN p.stock > 0 THEN p.stock * p.cost_price ELSE 0 END), 0) AS sum_val
         FROM products p WHERE ${filteredWhereSql}`
      )
      .get(...statusParams) as any;

    let orderBy = 'p.stock ASC, p.name COLLATE NOCASE ASC';
    if (opts.sort === 'highest_stock') {
      orderBy = 'p.stock DESC, p.name COLLATE NOCASE ASC';
    } else if (opts.sort === 'highest_shortage') {
      orderBy =
        'CASE WHEN p.has_min_stock = 1 AND p.stock < p.low_stock_alert THEN (p.low_stock_alert - CASE WHEN p.stock > 0 THEN p.stock ELSE 0 END) ELSE 0 END DESC, p.stock ASC';
    } else if (opts.sort === 'name_asc') {
      orderBy = 'p.name COLLATE NOCASE ASC';
    }

    const limitSql = opts.forExport ? '' : 'LIMIT ? OFFSET ?';
    const dataParams = opts.forExport ? statusParams : [...statusParams, pageSize, offset];
    const rows = this.db
      .prepare(`SELECT p.payload_json, p.has_min_stock FROM products p WHERE ${filteredWhereSql} ORDER BY ${orderBy} ${limitSql}`)
      .all(...dataParams) as Array<{ payload_json: string; has_min_stock: number }>;

    const items: LowStockAlertRow[] = rows.map((r) => {
      const prod = JSON.parse(r.payload_json) as Product;
      const minAlert = r.has_min_stock ? prod.lowStockAlert : undefined;
      const stInfo = classifyStockStatus(prod.stock, minAlert, settings);
      const curStock = roundMoney(Number(prod.stock) || 0);
      const cost = roundMoney(Number(prod.costPrice) || 0);
      return {
        productId: prod.id,
        productName: prod.name,
        imageUrl: prod.imageUrl || '',
        barcode: prod.barcode || '',
        sku: prod.sku || '',
        category: prod.category || 'General',
        unit: prod.unit || 'Pcs',
        currentStock: curStock,
        minStockLevel: stInfo.minStockLevel,
        warningLevel: stInfo.warningLevel,
        shortageQty: stInfo.shortageQty,
        purchasePrice: opts.canViewCost ? cost : null,
        salePrice: roundMoney(Number(prod.price) || 0),
        totalStockValue: opts.canViewCost ? roundMoney(Math.max(0, curStock) * cost) : null,
        supplierId: prod.primarySupplierId || '',
        supplierName: prod.primarySupplierName || '',
        lastPurchaseDate: prod.lastPurchaseDate || '',
        stockStatus: stInfo.status,
        stockStatusLabel: stInfo.label,
      };
    });

    const catRows = this.db
      .prepare(`SELECT DISTINCT category FROM products WHERE shop_id = ? AND category != '' ORDER BY category ASC LIMIT 200`)
      .all(shopId) as Array<{ category: string }>;
    const supRows = this.db
      .prepare(`SELECT id, name FROM suppliers WHERE shop_id = ? AND name != '' ORDER BY name COLLATE NOCASE ASC LIMIT 500`)
      .all(shopId) as Array<{ id: string; name: string }>;

    const totalCount = Number(aggRow?.cnt || 0);
    return {
      items,
      totalCount,
      page,
      pageSize: opts.forExport ? totalCount || 1 : pageSize,
      totalPages: opts.forExport ? 1 : Math.max(1, Math.ceil(totalCount / pageSize)),
      queryTimeMs: Math.round((performance.now() - startMs) * 100) / 100,
      totalCurrentStock: roundMoney(Number(aggRow?.sum_stock || 0)),
      totalShortageQty: roundMoney(Number(aggRow?.sum_shortage || 0)),
      totalStockValue: opts.canViewCost ? roundMoney(Number(aggRow?.sum_val || 0)) : null,
      outOfStockCount: Number(countsRow?.out_cnt || 0),
      lowStockCount: Number(countsRow?.low_cnt || 0),
      runningLowCount: Number(countsRow?.run_low_cnt || 0),
      unconfiguredCount: Number(countsRow?.unconf_cnt || 0),
      categories: catRows.map((c) => c.category),
      suppliers: supRows,
    };
  }

  public queryCombinedAlertsPaginated(
    shopId: string,
    opts: {
      q?: string;
      category?: string;
      supplierId?: string;
      supplierName?: string;
      batchNumber?: string;
      expiryDate?: string;
      alertType?:
        | 'all_alerts'
        | 'expired'
        | 'expiring_soon'
        | 'urgent'
        | 'low_stock'
        | 'running_low'
        | 'out_of_stock'
        | 'dual_alert'
        | 'missing_expiry'
        | 'unconfigured_min_stock';
      sort?: 'nearest_expiry' | 'lowest_stock' | 'highest_stock' | 'name_asc';
      settings?: Partial<InventoryAlertSettings> | null;
      asOfDateIso?: string;
      canViewCost: boolean;
      page?: number;
      pageSize?: number;
      forExport?: boolean;
    }
  ): {
    items: CombinedInventoryAlertRow[];
    totalCount: number;
    page: number;
    pageSize: number;
    totalPages: number;
    queryTimeMs: number;
    expiredCount: number;
    expiringSoonCount: number;
    lowStockCount: number;
    outOfStockCount: number;
    dualAlertCount: number;
    totalAffectedStockValue: number | null;
    categories: string[];
    suppliers: Array<{ id: string; name: string }>;
  } {
    const startMs = performance.now();
    const settings = normalizeInventoryAlertSettings(opts.settings);
    const asOfDateIso = parseExpiryDateIso(opts.asOfDateIso) || getLocalTodayIsoDate();
    const todayMs = isoDateToUtcMs(asOfDateIso) ?? Date.now();
    const urgentEndMs = todayMs + settings.urgentDays * 86_400_000;
    const soonEndMs = todayMs + settings.expiringSoonDays * 86_400_000;
    const pageSize = opts.forExport ? 1_000_000 : Math.min(200, Math.max(10, Number(opts.pageSize) || 50));
    const page = Math.max(1, Number(opts.page) || 1);
    const offset = (page - 1) * pageSize;

    if (!this.db) {
      return {
        items: [],
        totalCount: 0,
        page,
        pageSize,
        totalPages: 1,
        queryTimeMs: 0,
        expiredCount: 0,
        expiringSoonCount: 0,
        lowStockCount: 0,
        outOfStockCount: 0,
        dualAlertCount: 0,
        totalAffectedStockValue: opts.canViewCost ? 0 : null,
        categories: [],
        suppliers: [],
      };
    }

    const cteSql = `
      WITH combined_rows AS (
        SELECT
          ('comb-' || p.id || '-' || b.id) AS row_key,
          p.id AS product_id,
          b.id AS batch_id,
          p.name AS product_name,
          p.barcode,
          p.sku,
          COALESCE(NULLIF(p.category, ''), 'General') AS category,
          p.unit,
          p.stock AS current_stock,
          b.remaining_qty AS batch_qty,
          p.low_stock_alert,
          p.has_min_stock,
          p.price AS sale_price,
          b.purchase_price,
          COALESCE(NULLIF(b.purchase_date, ''), p.last_purchase_date, '') AS purchase_date,
          b.batch_number,
          b.expiry_date,
          b.expiry_date_ms,
          COALESCE(NULLIF(b.supplier_id, ''), p.primary_supplier_id, '') AS supplier_id,
          COALESCE(NULLIF(b.supplier_name, ''), p.primary_supplier_name, '') AS supplier_name,
          b.supplier_invoice_no,
          p.payload_json AS prod_payload
        FROM product_batches b
        INNER JOIN products p ON p.shop_id = b.shop_id AND p.id = b.product_id
        WHERE b.shop_id = ? AND b.remaining_qty > 0
          AND (
            (b.expiry_date_ms IS NOT NULL AND b.expiry_date_ms <= ?)
            OR b.expiry_date_ms IS NULL
            OR p.stock <= 0
            OR (p.has_min_stock = 1 AND p.stock <= (p.low_stock_alert + ?))
            OR p.has_min_stock = 0
          )
        UNION ALL
        SELECT
          ('comb-' || p.id || '-prod') AS row_key,
          p.id AS product_id,
          CASE WHEN p.stock > 0 THEN ('legacy-batch-' || p.id) ELSE '' END AS batch_id,
          p.name AS product_name,
          p.barcode,
          p.sku,
          COALESCE(NULLIF(p.category, ''), 'General') AS category,
          p.unit,
          p.stock AS current_stock,
          CASE WHEN p.stock > 0 THEN p.stock ELSE NULL END AS batch_qty,
          p.low_stock_alert,
          p.has_min_stock,
          p.price AS sale_price,
          p.cost_price AS purchase_price,
          p.last_purchase_date AS purchase_date,
          CASE WHEN p.batch_number != '' THEN p.batch_number ELSE CASE WHEN p.stock > 0 THEN 'DEFAULT-BATCH' ELSE '-' END END AS batch_number,
          p.expiry_date,
          p.expiry_date_ms,
          p.primary_supplier_id AS supplier_id,
          p.primary_supplier_name AS supplier_name,
          '' AS supplier_invoice_no,
          p.payload_json AS prod_payload
        FROM products p
        WHERE p.shop_id = ?
          AND NOT EXISTS (
            SELECT 1 FROM product_batches b2
            WHERE b2.shop_id = p.shop_id AND b2.product_id = p.id AND b2.remaining_qty > 0
          )
          AND (
            (p.expiry_date_ms IS NOT NULL AND p.expiry_date_ms <= ?)
            OR (p.stock > 0 AND p.expiry_date_ms IS NULL)
            OR p.stock <= 0
            OR (p.has_min_stock = 1 AND p.stock <= (p.low_stock_alert + ?))
            OR p.has_min_stock = 0
          )
      )
    `;

    const baseWhere: string[] = ['1=1'];
    const baseParams: any[] = [
      shopId,
      soonEndMs,
      settings.runningLowExtraUnits,
      shopId,
      soonEndMs,
      settings.runningLowExtraUnits,
    ];

    const q = String(opts.q || '').trim();
    if (q) {
      baseWhere.push('(product_name LIKE ? OR barcode LIKE ? OR sku LIKE ? OR batch_number LIKE ?)');
      baseParams.push(`%${q}%`, `%${q}%`, `%${q}%`, `%${q}%`);
    }
    const category = String(opts.category || '').trim();
    if (category && category.toLowerCase() !== 'all') {
      baseWhere.push('LOWER(category) = LOWER(?)');
      baseParams.push(category);
    }
    const supplierId = String(opts.supplierId || '').trim();
    if (supplierId && supplierId.toLowerCase() !== 'all') {
      baseWhere.push('(LOWER(supplier_id) = LOWER(?) OR LOWER(supplier_name) = LOWER(?))');
      baseParams.push(supplierId, supplierId);
    }
    const supplierName = String(opts.supplierName || '').trim();
    if (supplierName && supplierName.toLowerCase() !== 'all') {
      baseWhere.push('supplier_name LIKE ?');
      baseParams.push(`%${supplierName}%`);
    }
    const batchNumber = String(opts.batchNumber || '').trim();
    if (batchNumber) {
      baseWhere.push('batch_number LIKE ?');
      baseParams.push(`%${batchNumber}%`);
    }
    const exactExpiry = parseExpiryDateIso(opts.expiryDate);
    if (exactExpiry) {
      baseWhere.push('expiry_date = ?');
      baseParams.push(exactExpiry);
    }

    const baseWhereSql = baseWhere.join(' AND ');
    const countsRow = this.db
      .prepare(
        `${cteSql}
         SELECT
           COALESCE(SUM(CASE WHEN expiry_date_ms IS NOT NULL AND expiry_date_ms <= ? THEN 1 ELSE 0 END), 0) AS exp_cnt,
           COALESCE(SUM(CASE WHEN expiry_date_ms IS NOT NULL AND expiry_date_ms > ? AND expiry_date_ms <= ? THEN 1 ELSE 0 END), 0) AS soon_cnt,
           COALESCE(SUM(CASE WHEN current_stock > 0 AND has_min_stock = 1 AND current_stock <= (low_stock_alert + ?) THEN 1 ELSE 0 END), 0) AS low_cnt,
           COALESCE(SUM(CASE WHEN current_stock <= 0 THEN 1 ELSE 0 END), 0) AS out_cnt,
           COALESCE(SUM(CASE WHEN (expiry_date_ms IS NOT NULL AND expiry_date_ms <= ?) AND (current_stock <= 0 OR (has_min_stock = 1 AND current_stock <= (low_stock_alert + ?))) THEN 1 ELSE 0 END), 0) AS dual_cnt
         FROM combined_rows WHERE ${baseWhereSql}`
      )
      .get(
        ...baseParams,
        todayMs,
        todayMs,
        soonEndMs,
        settings.runningLowExtraUnits,
        soonEndMs,
        settings.runningLowExtraUnits
      ) as any;

    const statusWhere: string[] = [...baseWhere];
    const statusParams: any[] = [...baseParams];
    const at = opts.alertType || 'all_alerts';

    if (at === 'all_alerts') {
      statusWhere.push(
        '((expiry_date_ms IS NOT NULL AND expiry_date_ms <= ?) OR current_stock <= 0 OR (has_min_stock = 1 AND current_stock <= (low_stock_alert + ?)))'
      );
      statusParams.push(soonEndMs, settings.runningLowExtraUnits);
    } else if (at === 'expired') {
      statusWhere.push('expiry_date_ms IS NOT NULL AND expiry_date_ms <= ?');
      statusParams.push(todayMs);
    } else if (at === 'urgent') {
      statusWhere.push('expiry_date_ms IS NOT NULL AND expiry_date_ms > ? AND expiry_date_ms <= ?');
      statusParams.push(todayMs, urgentEndMs);
    } else if (at === 'expiring_soon') {
      statusWhere.push('expiry_date_ms IS NOT NULL AND expiry_date_ms > ? AND expiry_date_ms <= ?');
      statusParams.push(todayMs, soonEndMs);
    } else if (at === 'low_stock') {
      statusWhere.push('current_stock > 0 AND has_min_stock = 1 AND current_stock <= (low_stock_alert + ?)');
      statusParams.push(settings.runningLowExtraUnits);
    } else if (at === 'running_low') {
      statusWhere.push('current_stock > 0 AND has_min_stock = 1 AND current_stock > low_stock_alert AND current_stock <= (low_stock_alert + ?)');
      statusParams.push(settings.runningLowExtraUnits);
    } else if (at === 'out_of_stock') {
      statusWhere.push('current_stock <= 0');
    } else if (at === 'dual_alert') {
      statusWhere.push(
        '((expiry_date_ms IS NOT NULL AND expiry_date_ms <= ?) AND (current_stock <= 0 OR (has_min_stock = 1 AND current_stock <= (low_stock_alert + ?))))'
      );
      statusParams.push(soonEndMs, settings.runningLowExtraUnits);
    } else if (at === 'missing_expiry') {
      statusWhere.push('expiry_date_ms IS NULL');
    } else if (at === 'unconfigured_min_stock') {
      statusWhere.push('current_stock > 0 AND has_min_stock = 0');
    }

    const filteredWhereSql = statusWhere.join(' AND ');
    const aggRow = this.db
      .prepare(
        `${cteSql}
         SELECT
           COUNT(*) AS cnt,
           COALESCE(SUM(CASE WHEN COALESCE(batch_qty, current_stock) > 0 THEN COALESCE(batch_qty, current_stock) * purchase_price ELSE 0 END), 0) AS sum_val
         FROM combined_rows WHERE ${filteredWhereSql}`
      )
      .get(...statusParams) as any;

    let orderBy = 'CASE WHEN expiry_date_ms IS NULL THEN 1 ELSE 0 END, expiry_date_ms ASC, current_stock ASC, product_name COLLATE NOCASE ASC';
    if (opts.sort === 'lowest_stock') {
      orderBy = 'current_stock ASC, product_name COLLATE NOCASE ASC';
    } else if (opts.sort === 'highest_stock') {
      orderBy = 'current_stock DESC, product_name COLLATE NOCASE ASC';
    } else if (opts.sort === 'name_asc') {
      orderBy = 'product_name COLLATE NOCASE ASC';
    }

    const limitSql = opts.forExport ? '' : 'LIMIT ? OFFSET ?';
    const dataParams = opts.forExport ? statusParams : [...statusParams, pageSize, offset];
    const rows = this.db
      .prepare(`${cteSql} SELECT * FROM combined_rows WHERE ${filteredWhereSql} ORDER BY ${orderBy} ${limitSql}`)
      .all(...dataParams) as any[];

    const items: CombinedInventoryAlertRow[] = rows.map((r) => {
      let imageUrl = '';
      let supplierInv = String(r.supplier_invoice_no || '');
      try {
        const parsedProd = JSON.parse(r.prod_payload) as Product;
        imageUrl = parsedProd.imageUrl || '';
        if (!supplierInv) supplierInv = parsedProd.primarySupplierInvoiceNo || '';
      } catch {}
      const exp = classifyExpiryStatus(r.expiry_date, settings, asOfDateIso);
      const minAlert = r.has_min_stock ? Number(r.low_stock_alert) : undefined;
      const stInfo = classifyStockStatus(r.current_stock, minAlert, settings);
      const hasExpiryAlert = exp.status === 'expired' || exp.status === 'urgent' || exp.status === 'expiring_soon';
      const hasStockAlert =
        stInfo.status === 'out_of_stock' || stInfo.status === 'low_stock' || stInfo.status === 'running_low';
      const hasDualAlert = hasExpiryAlert && hasStockAlert;
      const badges: string[] = [];
      if (hasExpiryAlert) badges.push(exp.label);
      else if (exp.status === 'missing') badges.push('Expiry Date Not Entered');
      if (hasStockAlert) badges.push(stInfo.label);
      else if (stInfo.status === 'unconfigured') badges.push('Min Stock Not Configured');

      const curStock = roundMoney(Number(r.current_stock || 0));
      const batchQty = r.batch_qty !== null && r.batch_qty !== undefined ? roundMoney(Number(r.batch_qty)) : null;
      const qtyForVal = batchQty !== null ? batchQty : Math.max(0, curStock);
      const cost = roundMoney(Number(r.purchase_price || 0));

      return {
        rowKey: String(r.row_key),
        productId: String(r.product_id),
        batchId: r.batch_id ? String(r.batch_id) : undefined,
        productName: String(r.product_name || 'Product'),
        imageUrl,
        barcode: String(r.barcode || ''),
        sku: String(r.sku || ''),
        category: String(r.category || 'General'),
        unit: String(r.unit || 'Pcs'),
        batchNumber: String(r.batch_number || '-'),
        currentStock: curStock,
        batchQty,
        minStockLevel: stInfo.minStockLevel,
        warningLevel: stInfo.warningLevel,
        shortageQty: stInfo.shortageQty,
        purchaseDate: String(r.purchase_date || ''),
        expiryDate: exp.normalizedExpiryDate,
        daysRemaining: exp.daysRemaining,
        purchasePrice: opts.canViewCost ? cost : null,
        salePrice: roundMoney(Number(r.sale_price || 0)),
        totalStockValue: opts.canViewCost ? roundMoney(qtyForVal * cost) : null,
        supplierId: String(r.supplier_id || ''),
        supplierName: String(r.supplier_name || ''),
        supplierInvoiceNo: supplierInv,
        expiryStatus: exp.status,
        expiryStatusLabel: exp.label,
        stockStatus: stInfo.status,
        stockStatusLabel: stInfo.label,
        hasExpiryAlert,
        hasStockAlert,
        hasDualAlert,
        alertBadges: badges,
      };
    });

    const catRows = this.db
      .prepare(`SELECT DISTINCT category FROM products WHERE shop_id = ? AND category != '' ORDER BY category ASC LIMIT 200`)
      .all(shopId) as Array<{ category: string }>;
    const supRows = this.db
      .prepare(`SELECT id, name FROM suppliers WHERE shop_id = ? AND name != '' ORDER BY name COLLATE NOCASE ASC LIMIT 500`)
      .all(shopId) as Array<{ id: string; name: string }>;

    const totalCount = Number(aggRow?.cnt || 0);
    return {
      items,
      totalCount,
      page,
      pageSize: opts.forExport ? totalCount || 1 : pageSize,
      totalPages: opts.forExport ? 1 : Math.max(1, Math.ceil(totalCount / pageSize)),
      queryTimeMs: Math.round((performance.now() - startMs) * 100) / 100,
      expiredCount: Number(countsRow?.exp_cnt || 0),
      expiringSoonCount: Number(countsRow?.soon_cnt || 0),
      lowStockCount: Number(countsRow?.low_cnt || 0),
      outOfStockCount: Number(countsRow?.out_cnt || 0),
      dualAlertCount: Number(countsRow?.dual_cnt || 0),
      totalAffectedStockValue: opts.canViewCost ? roundMoney(Number(aggRow?.sum_val || 0)) : null,
      categories: catRows.map((c) => c.category),
      suppliers: supRows,
    };
  }

  // =========================================================================
  // BACKGROUND BATCH IMPORT & CHUNKED EXPORT JOBS
  // =========================================================================

  private saveBackgroundJob(job: BackgroundJobRecord & { downloadPath?: string }): void {
    if (!this.db) return;
    this.db
      .prepare(
        `INSERT INTO background_jobs (
           id, shop_id, job_type, status, total_rows, processed_rows, inserted_rows, updated_rows,
           skipped_duplicates, error_count, errors_json, file_name, download_path, message, created_at, updated_at, finished_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           status = excluded.status,
           total_rows = excluded.total_rows,
           processed_rows = excluded.processed_rows,
           inserted_rows = excluded.inserted_rows,
           updated_rows = excluded.updated_rows,
           skipped_duplicates = excluded.skipped_duplicates,
           error_count = excluded.error_count,
           errors_json = excluded.errors_json,
           file_name = excluded.file_name,
           download_path = excluded.download_path,
           message = excluded.message,
           updated_at = excluded.updated_at,
           finished_at = excluded.finished_at`
      )
      .run(
        job.id,
        job.shopId,
        job.jobType,
        job.status,
        job.totalRows,
        job.processedRows,
        job.insertedRows,
        job.updatedRows,
        job.skippedDuplicates,
        job.errorCount,
        JSON.stringify(job.errors.slice(0, 100)),
        job.fileName || null,
        job.downloadPath || null,
        job.message,
        job.createdAt,
        job.updatedAt,
        job.finishedAt || null
      );
  }

  public getBackgroundJob(shopId: string, jobId: string): (BackgroundJobRecord & { downloadPath?: string }) | null {
    if (!this.db) return null;
    const row = this.db
      .prepare('SELECT * FROM background_jobs WHERE id = ? AND shop_id = ? LIMIT 1')
      .get(jobId, shopId) as any;
    if (!row) return null;
    return {
      id: row.id,
      shopId: row.shop_id,
      jobType: row.job_type,
      status: row.status,
      totalRows: Number(row.total_rows || 0),
      processedRows: Number(row.processed_rows || 0),
      insertedRows: Number(row.inserted_rows || 0),
      updatedRows: Number(row.updated_rows || 0),
      skippedDuplicates: Number(row.skipped_duplicates || 0),
      errorCount: Number(row.error_count || 0),
      errors: (() => {
        try {
          return JSON.parse(row.errors_json || '[]');
        } catch {
          return [];
        }
      })(),
      fileName: row.file_name || undefined,
      downloadPath: row.download_path || undefined,
      downloadReady: Boolean(row.download_path && row.status === 'completed' && fs.existsSync(row.download_path)),
      message: row.message || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      finishedAt: row.finished_at || undefined,
    };
  }

  public listBackgroundJobs(shopId: string, limit = 20): BackgroundJobRecord[] {
    if (!this.db) return [];
    const rows = this.db
      .prepare('SELECT * FROM background_jobs WHERE shop_id = ? ORDER BY created_at DESC LIMIT ?')
      .all(shopId, limit) as any[];
    return rows.map((row) => ({
      id: row.id,
      shopId: row.shop_id,
      jobType: row.job_type,
      status: row.status,
      totalRows: Number(row.total_rows || 0),
      processedRows: Number(row.processed_rows || 0),
      insertedRows: Number(row.inserted_rows || 0),
      updatedRows: Number(row.updated_rows || 0),
      skippedDuplicates: Number(row.skipped_duplicates || 0),
      errorCount: Number(row.error_count || 0),
      errors: (() => {
        try {
          return JSON.parse(row.errors_json || '[]');
        } catch {
          return [];
        }
      })(),
      fileName: row.file_name || undefined,
      downloadReady: Boolean(row.download_path && row.status === 'completed' && fs.existsSync(row.download_path)),
      message: row.message || '',
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      finishedAt: row.finished_at || undefined,
    }));
  }

  public startBulkProductImportJob(
    shopId: string,
    rows: Array<Partial<Product> & { name?: string }>,
    onProductsCommitted?: (accepted: Product[]) => void
  ): BackgroundJobRecord {
    const nowIso = new Date().toISOString();
    const job: BackgroundJobRecord = {
      id: `JOB-IMP-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      shopId,
      jobType: 'import_products',
      status: 'running',
      totalRows: rows.length,
      processedRows: 0,
      insertedRows: 0,
      updatedRows: 0,
      skippedDuplicates: 0,
      errorCount: 0,
      errors: [],
      downloadReady: false,
      message: `Processing ${rows.length} product rows in batched transactions...`,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.saveBackgroundJob(job);

    const BATCH_SIZE = 1000;
    const seenBarcodesInJob = new Set<string>();
    const acceptedForStore: Product[] = [];

    const processBatch = (offset: number) => {
      if (!this.db) {
        job.status = 'failed';
        job.message = 'SQLite engine unavailable.';
        return;
      }
      const slice = rows.slice(offset, offset + BATCH_SIZE);
      if (slice.length === 0) {
        this.db.exec('BEGIN IMMEDIATE');
        try {
          this.recomputeShopSummaryInternal(shopId);
          this.db.exec('COMMIT');
        } catch {
          try {
            this.db.exec('ROLLBACK');
          } catch {}
        }
        this.invalidateShopCache(shopId);
        if (onProductsCommitted && acceptedForStore.length > 0) {
          onProductsCommitted(acceptedForStore);
        }
        job.status = 'completed';
        job.finishedAt = new Date().toISOString();
        job.updatedAt = job.finishedAt;
        job.message = `Imported ${job.insertedRows} products (${job.skippedDuplicates} duplicates skipped, ${job.errorCount} invalid rows).`;
        this.saveBackgroundJob(job);
        return;
      }

      const validBatch: Product[] = [];
      const checkBarcodeStmt = this.db.prepare(
        "SELECT id FROM products WHERE shop_id = ? AND barcode = ? AND barcode != '' LIMIT 1"
      );

      for (let i = 0; i < slice.length; i++) {
        const rowNum = offset + i + 1;
        const r = slice[i];
        const name = String(r?.name || '').trim();
        const price = Number(r?.price);
        const costPrice = Number(r?.costPrice ?? 0);
        const stock = Number(r?.stock ?? 0);
        const barcode = String(r?.barcode || '').trim();

        if (!name || !Number.isFinite(price) || price < 0 || !Number.isFinite(costPrice) || costPrice < 0 || !Number.isFinite(stock)) {
          job.errorCount += 1;
          if (job.errors.length < 100) {
            job.errors.push({ row: rowNum, reason: 'Invalid product name, price, or stock value', identifier: barcode || name });
          }
          continue;
        }

        if (barcode) {
          if (seenBarcodesInJob.has(barcode)) {
            job.skippedDuplicates += 1;
            continue;
          }
          const existing = checkBarcodeStmt.get(shopId, barcode) as { id: string } | undefined;
          if (existing && (!r.id || existing.id !== r.id)) {
            job.skippedDuplicates += 1;
            continue;
          }
          seenBarcodesInJob.add(barcode);
        }

        const prod: Product = {
          id: String(r.id || `PRD-${Date.now()}-${rowNum}-${crypto.randomBytes(2).toString('hex')}`),
          barcode,
          sku: String(r.sku || '').trim(),
          name,
          category: String(r.category || 'General').trim() || 'General',
          price: roundMoney(price),
          costPrice: roundMoney(costPrice),
          stock: roundMoney(stock),
          unit: String(r.unit || 'Pcs').trim() || 'Pcs',
          lowStockAlert: Number(r.lowStockAlert) > 0 ? Number(r.lowStockAlert) : 5,
        };
        validBatch.push(prod);
        acceptedForStore.push(prod);
      }

      this.db.exec('BEGIN IMMEDIATE');
      try {
        const inserted = this.insertProductsBatchInternal(shopId, validBatch);
        this.db.exec('COMMIT');
        job.insertedRows += inserted;
      } catch (err: any) {
        try {
          this.db.exec('ROLLBACK');
        } catch {}
        job.errorCount += validBatch.length;
        if (job.errors.length < 100) {
          job.errors.push({ row: offset + 1, reason: err?.message || 'Batch commit error' });
        }
      }

      job.processedRows += slice.length;
      job.updatedAt = new Date().toISOString();
      this.saveBackgroundJob(job);

      setImmediate(() => processBatch(offset + BATCH_SIZE));
    };

    setImmediate(() => processBatch(0));
    return job;
  }

  public startChunkedExportJob(
    shopId: string,
    entity: 'products' | 'sales' | 'purchases' | 'customers' | 'expenses',
    canViewCost: boolean
  ): BackgroundJobRecord {
    const nowIso = new Date().toISOString();
    const jobId = `JOB-EXP-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const safeShop = shopId.replace(/[^a-zA-Z0-9_-]/g, '');
    const fileName = `${safeShop}-${entity}-export-${Date.now()}.csv`;
    const downloadPath = path.join(this.exportDir, fileName);

    const job: BackgroundJobRecord & { downloadPath?: string } = {
      id: jobId,
      shopId,
      jobType: `export_${entity}` as BackgroundJobRecord['jobType'],
      status: 'running',
      totalRows: 0,
      processedRows: 0,
      insertedRows: 0,
      updatedRows: 0,
      skippedDuplicates: 0,
      errorCount: 0,
      errors: [],
      fileName,
      downloadPath,
      downloadReady: false,
      message: `Preparing chunked CSV export for ${entity}...`,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    if (!this.db) {
      job.status = 'failed';
      job.message = 'SQLite engine unavailable.';
      return job;
    }

    const tableMap = {
      products: 'products',
      sales: 'sales',
      purchases: 'purchases',
      customers: 'customers',
      expenses: 'expenses',
    } as const;
    const tbl = tableMap[entity];
    const countRow = this.db.prepare(`SELECT COUNT(*) AS cnt FROM ${tbl} WHERE shop_id = ?`).get(shopId) as { cnt: number };
    job.totalRows = Number(countRow?.cnt || 0);
    this.saveBackgroundJob(job);

    const escCsv = (val: unknown): string => {
      const s = String(val ?? '');
      if (s.includes(',') || s.includes('"') || s.includes('\n')) {
        return `"${s.replace(/"/g, '""')}"`;
      }
      return s;
    };

    const headersByEntity: Record<typeof entity, string> = {
      products: canViewCost
        ? 'id,name,barcode,sku,category,price,costPrice,stock,unit\n'
        : 'id,name,barcode,sku,category,price,stock,unit\n',
      sales: 'invoiceNumber,dateTime,mode,customerName,paymentMethod,subtotal,grandTotal,cashTendered\n',
      purchases: 'purchaseInvoiceNo,purchaseDate,supplierName,paymentMethod,grandTotal,amountPaid,remainingBalance\n',
      customers: 'id,name,phone,previousBalance\n',
      expenses: 'id,date,description,category,amount\n',
    };

    fs.writeFileSync(downloadPath, headersByEntity[entity], 'utf8');
    const CHUNK = 2000;

    const writeChunk = (offset: number) => {
      if (!this.db) return;
      try {
        const rows = this.db
          .prepare(`SELECT payload_json FROM ${tbl} WHERE shop_id = ? ORDER BY rowid ASC LIMIT ? OFFSET ?`)
          .all(shopId, CHUNK, offset) as Array<{ payload_json: string }>;

        if (rows.length === 0) {
          job.status = 'completed';
          job.finishedAt = new Date().toISOString();
          job.updatedAt = job.finishedAt;
          job.downloadReady = true;
          job.message = `Export complete (${job.processedRows} records ready for download).`;
          this.saveBackgroundJob(job);
          return;
        }

        const lines: string[] = [];
        for (const r of rows) {
          const obj = JSON.parse(r.payload_json);
          if (entity === 'products') {
            lines.push(
              canViewCost
                ? [obj.id, obj.name, obj.barcode, obj.sku, obj.category, obj.price, obj.costPrice, obj.stock, obj.unit].map(escCsv).join(',')
                : [obj.id, obj.name, obj.barcode, obj.sku, obj.category, obj.price, obj.stock, obj.unit].map(escCsv).join(',')
            );
          } else if (entity === 'sales') {
            lines.push(
              [obj.invoiceNumber, obj.dateTime || obj.date, obj.mode, obj.customerName, obj.paymentMethod, obj.subtotal, obj.grandTotal, obj.cashTendered]
                .map(escCsv)
                .join(',')
            );
          } else if (entity === 'purchases') {
            lines.push(
              [
                obj.purchaseInvoiceNo || obj.purchaseNumber,
                obj.purchaseDate || obj.createdAt,
                obj.supplierName,
                obj.paymentMethod,
                obj.grandTotal,
                obj.amountPaid,
                obj.remainingBalance ?? obj.balanceDue ?? 0,
              ]
                .map(escCsv)
                .join(',')
            );
          } else if (entity === 'customers') {
            lines.push([obj.id, obj.name, obj.phone, obj.previousBalance ?? obj.balance ?? 0].map(escCsv).join(','));
          } else {
            lines.push([obj.id, obj.date, obj.description || obj.title, obj.category, obj.amount].map(escCsv).join(','));
          }
        }
        fs.appendFileSync(downloadPath, lines.join('\n') + '\n', 'utf8');
        job.processedRows += rows.length;
        job.updatedAt = new Date().toISOString();
        this.saveBackgroundJob(job);

        setImmediate(() => writeChunk(offset + CHUNK));
      } catch (err: any) {
        job.status = 'failed';
        job.finishedAt = new Date().toISOString();
        job.updatedAt = job.finishedAt;
        job.message = err?.message || 'Chunked export failed.';
        this.saveBackgroundJob(job);
      }
    };

    setImmediate(() => writeChunk(0));
    return job;
  }
}
