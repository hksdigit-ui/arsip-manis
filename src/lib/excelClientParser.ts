import {
  DEFAULT_IMPORT_BATCH_SIZE,
  ImportRowIssue,
  MAX_IMPORT_ROWS_PER_FILE,
  NormalizedImportRow,
  computeNaturalDuplicateKey,
  hasRequiredImportHeaders,
  orderAndChunkImportRows,
  readExcelCellString,
  validateAndNormalizeImportRow,
} from './archiveImport.ts';

export interface ParsedExcelImportPlan {
  fileName: string;
  totalRows: number;
  validRows: NormalizedImportRow[];
  batches: NormalizedImportRow[][];
  batchSize: number;
  preIssues: ImportRowIssue[];
  preSkippedCount: number;
  preFailedCount: number;
}

/**
 * Parses and pre-validates an uploaded .xlsx file directly in the browser using lazy-loaded ExcelJS.
 * Prevents uploading huge files through Netlify's single 10-second Lambda timeout and catches
 * malformed rows or intra-file duplicates before hitting the database.
 */
export async function parseAndValidateExcelFile(
  file: File,
  validCategoryCodes: string[],
  batchSize = DEFAULT_IMPORT_BATCH_SIZE
): Promise<ParsedExcelImportPlan> {
  const ext = file.name.toLowerCase();
  if (ext.endsWith('.xls') && !ext.endsWith('.xlsx')) {
    throw new Error(
      'Format .xls lama tidak didukung oleh parser langsung. Silakan buka file di Excel lalu Simpan Sebagai (.xlsx).'
    );
  }

  const buffer = await file.arrayBuffer();
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();

  try {
    await wb.xlsx.load(buffer);
  } catch {
    throw new Error(
      'File Excel tidak dapat dibaca. Pastikan file berformat .xlsx yang valid dan tidak rusak.'
    );
  }

  const ws = wb.worksheets[0];
  if (!ws || ws.rowCount < 2) {
    throw new Error('File Excel kosong atau tidak memiliki baris data.');
  }

  const headerRow = ws.getRow(1);
  const headers: string[] = [];
  headerRow.eachCell((cell, colNumber) => {
    headers[colNumber] = readExcelCellString(cell.value);
  });

  const nonEmptyHeaders = headers.filter(Boolean);
  if (nonEmptyHeaders.length === 0) {
    throw new Error('Baris header (baris 1) pada file Excel kosong.');
  }

  const headerCheck = hasRequiredImportHeaders(nonEmptyHeaders);
  if (!headerCheck.ok) {
    throw new Error(
      `Header wajib tidak ditemukan pada baris 1: ${headerCheck.missing.join(', ')}. Gunakan Template Import Excel.`
    );
  }

  const validCodeSet = new Set(validCategoryCodes.map((c) => c.trim().toUpperCase()));
  const validRows: NormalizedImportRow[] = [];
  const preIssues: ImportRowIssue[] = [];
  const seenCodes = new Set<string>();
  const seenNaturalKeys = new Set<string>();

  let totalRows = 0;
  ws.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const obj: Record<string, unknown> = {};
    let hasValue = false;

    headers.forEach((h, colIdx) => {
      if (!h) return;
      const val = row.getCell(colIdx).value;
      if (readExcelCellString(val) !== '') {
        hasValue = true;
      }
      obj[h] = val;
    });

    if (!hasValue) return;
    totalRows++;

    if (totalRows > MAX_IMPORT_ROWS_PER_FILE) {
      preIssues.push({
        rowNumber,
        kodeArsip: null,
        status: 'failed',
        reason: `Melebihi batas maksimal ${MAX_IMPORT_ROWS_PER_FILE} baris per file import.`,
      });
      return;
    }

    const result = validateAndNormalizeImportRow(obj, rowNumber, validCodeSet);
    if (!result.ok) {
      preIssues.push(result.issue);
      return;
    }

    const norm = result.row;
    if (norm.kodeArsip) {
      if (seenCodes.has(norm.kodeArsip)) {
        preIssues.push({
          rowNumber: norm.rowNumber,
          kodeArsip: norm.kodeArsip,
          status: 'skipped',
          reason: `Duplikat dalam file Excel: Kode Arsip "${norm.kodeArsip}" muncul lebih dari satu kali.`,
        });
        return;
      }
      seenCodes.add(norm.kodeArsip);
    } else {
      const nk = computeNaturalDuplicateKey(norm);
      if (nk && seenNaturalKeys.has(nk)) {
        preIssues.push({
          rowNumber: norm.rowNumber,
          kodeArsip: null,
          status: 'skipped',
          reason: `Duplikat dalam file Excel: arsip ${norm.categoryCode} (${norm.desa} / ${norm.kecamatan}) sama dengan baris sebelumnya.`,
        });
        return;
      }
      if (nk) seenNaturalKeys.add(nk);
    }

    validRows.push(norm);
  });

  if (totalRows === 0) {
    throw new Error('Tidak ada baris data yang terisi di file Excel.');
  }

  const batches = orderAndChunkImportRows(validRows, batchSize);
  const preSkippedCount = preIssues.filter((i) => i.status === 'skipped').length;
  const preFailedCount = preIssues.filter((i) => i.status === 'failed').length;

  return {
    fileName: file.name,
    totalRows,
    validRows,
    batches,
    batchSize: Math.min(50, Math.max(20, Math.floor(batchSize) || DEFAULT_IMPORT_BATCH_SIZE)),
    preIssues: preIssues.sort((a, b) => a.rowNumber - b.rowNumber),
    preSkippedCount,
    preFailedCount,
  };
}
