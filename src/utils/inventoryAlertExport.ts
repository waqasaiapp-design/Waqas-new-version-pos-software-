import {
  CombinedInventoryAlertRow,
  ExpiryAlertRow,
  LowStockAlertRow,
} from '../types/pos';
import { downloadInventoryAlertExportRemote } from './scaleClient';

function sanitizeSpreadsheetCell(value: unknown): string {
  const str = String(value ?? '');
  // Prevent CSV/Excel formula injection
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function escapeCsvCell(value: unknown): string {
  const safe = sanitizeSpreadsheetCell(value);
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function escapeXml(value: unknown): string {
  return sanitizeSpreadsheetCell(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function triggerFileDownload(content: string, mimeType: string, filename: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function buildCsvContent(headers: string[], rows: Array<Array<string | number | null | undefined>>): string {
  const lines = [
    headers.map((h) => escapeCsvCell(h)).join(','),
    ...rows.map((r) => r.map((cell) => escapeCsvCell(cell ?? '')).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

export function buildSpreadsheetMlXls(
  sheetTitle: string,
  headers: string[],
  rows: Array<Array<string | number | null | undefined>>
): string {
  const cleanTitle = escapeXml(sheetTitle.slice(0, 31) || 'InventoryAlerts');
  const headerXml = headers
    .map(
      (h) =>
        `<Cell ss:StyleID="hdr"><Data ss:Type="String">${escapeXml(h)}</Data></Cell>`
    )
    .join('');
  const rowsXml = rows
    .map((r) => {
      const cells = r
        .map((val) => {
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `<Cell><Data ss:Type="Number">${val}</Data></Cell>`;
          }
          return `<Cell><Data ss:Type="String">${escapeXml(val ?? '')}</Data></Cell>`;
        })
        .join('');
      return `<Row>${cells}</Row>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
  xmlns:o="urn:schemas-microsoft-com:office:office"
  xmlns:x="urn:schemas-microsoft-com:office:excel"
  xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
  <Styles>
    <Style ss:ID="hdr">
      <Font ss:Bold="1" ss:Color="#FFFFFF"/>
      <Interior ss:Color="#064E3B" ss:Pattern="Solid"/>
    </Style>
  </Styles>
  <Worksheet ss:Name="${cleanTitle}">
    <Table>
      <Row>${headerXml}</Row>
      ${rowsXml}
    </Table>
  </Worksheet>
</Workbook>`;
}

export async function exportInventoryAlertDataset(params: {
  reportType: 'expiry' | 'low_stock' | 'combined';
  format: 'xls' | 'csv';
  isRemote: boolean;
  remoteParams: {
    q?: string;
    category?: string;
    supplierId?: string;
    supplierName?: string;
    batchNumber?: string;
    expiryDate?: string;
    status?: string;
    alertType?: string;
    sort?: string;
    asOfDate?: string;
  };
  expiryRows?: ExpiryAlertRow[];
  lowStockRows?: LowStockAlertRow[];
  combinedRows?: CombinedInventoryAlertRow[];
  canViewCost: boolean;
}): Promise<boolean> {
  const {
    reportType,
    format,
    isRemote,
    remoteParams,
    expiryRows = [],
    lowStockRows = [],
    combinedRows = [],
    canViewCost,
  } = params;

  if (isRemote) {
    const ok = await downloadInventoryAlertExportRemote({
      reportType,
      format,
      ...remoteParams,
    });
    if (ok) return true;
  }

  const dateStamp = new Date().toISOString().slice(0, 10);
  let headers: string[] = [];
  let matrix: Array<Array<string | number | null | undefined>> = [];
  let sheetName = 'Inventory Alerts';
  let filenamePrefix = 'inventory-alert-report';

  if (reportType === 'expiry') {
    sheetName = 'Item Expiry Report';
    filenamePrefix = 'item-expiry-report';
    headers = [
      'Product Name',
      'Barcode',
      'SKU',
      'Category',
      'Batch Number',
      'Available Qty',
      'Unit',
      'Purchase Date',
      'Expiry Date',
      'Days Remaining',
      'Purchase Cost',
      'Total Stock Value',
      'Supplier Name',
      'Supplier Invoice #',
      'Expiry Status',
    ];
    matrix = expiryRows.map((r) => [
      r.productName,
      r.barcode || '-',
      r.sku || '-',
      r.category || 'General',
      r.batchNumber,
      r.availableQty,
      r.unit || 'Pcs',
      r.purchaseDate || '-',
      r.expiryDate || 'Not Entered',
      r.daysRemaining === null ? '-' : r.daysRemaining,
      canViewCost && r.purchasePrice !== null ? r.purchasePrice : 'Restricted',
      canViewCost && r.totalStockValue !== null ? r.totalStockValue : 'Restricted',
      r.supplierName || '-',
      r.supplierInvoiceNo || '-',
      r.expiryStatusLabel,
    ]);
  } else if (reportType === 'low_stock') {
    sheetName = 'Low & Out of Stock';
    filenamePrefix = 'low-stock-report';
    headers = [
      'Product Name',
      'Barcode',
      'SKU',
      'Category',
      'Current Stock',
      'Unit',
      'Min Stock Alert',
      'Shortage Qty',
      'Purchase Cost',
      'Sale Price',
      'Stock Value (Cost)',
      'Supplier Name',
      'Last Purchase Date',
      'Stock Status',
    ];
    matrix = lowStockRows.map((r) => [
      r.productName,
      r.barcode || '-',
      r.sku || '-',
      r.category || 'General',
      r.currentStock,
      r.unit || 'Pcs',
      r.minStockLevel === null ? 'Not Configured' : r.minStockLevel,
      r.shortageQty,
      canViewCost && r.purchasePrice !== null ? r.purchasePrice : 'Restricted',
      r.salePrice,
      canViewCost && r.totalStockValue !== null ? r.totalStockValue : 'Restricted',
      r.supplierName || '-',
      r.lastPurchaseDate || '-',
      r.stockStatusLabel,
    ]);
  } else {
    sheetName = 'Complete Inventory Alerts';
    filenamePrefix = 'complete-inventory-alert-report';
    headers = [
      'Product Name',
      'Barcode',
      'SKU',
      'Category',
      'Batch Number',
      'Batch Qty',
      'Total Product Stock',
      'Min Stock Alert',
      'Shortage Qty',
      'Purchase Date',
      'Expiry Date',
      'Days Remaining',
      'Purchase Cost',
      'Sale Price',
      'Total Stock Value',
      'Supplier Name',
      'Expiry Alert Status',
      'Stock Alert Status',
      'Dual Alert',
    ];
    matrix = combinedRows.map((r) => [
      r.productName,
      r.barcode || '-',
      r.sku || '-',
      r.category || 'General',
      r.batchNumber || '-',
      r.batchQty === null ? '-' : r.batchQty,
      r.currentStock,
      r.minStockLevel === null ? 'Not Configured' : r.minStockLevel,
      r.shortageQty,
      r.purchaseDate || '-',
      r.expiryDate || 'Not Entered',
      r.daysRemaining === null ? '-' : r.daysRemaining,
      canViewCost && r.purchasePrice !== null ? r.purchasePrice : 'Restricted',
      r.salePrice,
      canViewCost && r.totalStockValue !== null ? r.totalStockValue : 'Restricted',
      r.supplierName || '-',
      r.expiryStatusLabel,
      r.stockStatusLabel,
      r.hasDualAlert ? 'DUAL ALERT' : 'No',
    ]);
  }

  if (format === 'csv') {
    const csv = buildCsvContent(headers, matrix);
    triggerFileDownload(csv, 'text/csv;charset=utf-8;', `${filenamePrefix}-${dateStamp}.csv`);
  } else {
    const xls = buildSpreadsheetMlXls(sheetName, headers, matrix);
    triggerFileDownload(
      xls,
      'application/vnd.ms-excel;charset=utf-8;',
      `${filenamePrefix}-${dateStamp}.xls`
    );
  }

  return true;
}
