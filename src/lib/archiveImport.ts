export const DEFAULT_IMPORT_BATCH_SIZE = 40;
export const MIN_IMPORT_BATCH_SIZE = 20;
export const MAX_IMPORT_BATCH_SIZE = 50;
export const MAX_IMPORT_ROWS_PER_FILE = 5000;

export const TEMPLATE_EXCEL_COLUMNS = [
  'kode_arsip',
  'kategori',
  'desa',
  'kecamatan',
  'jenis_hak',
  'nomor_hak',
  'nomor_surat_ukur',
  'tahun_su',
  'nomor_berkas',
  'jenis_kegiatan',
  'tahun_kegiatan',
  'nama_pemohon',
  'tahun',
  'lokasi_penyimpanan',
  'rak',
  'lemari',
  'nomor_boks',
  'keterangan',
] as const;

export interface RawImportRow {
  rowNumber: number;
  data: Record<string, unknown>;
}

export interface NormalizedImportRow {
  rowNumber: number;
  kodeArsip: string | null;
  categoryCode: string;
  desa: string;
  kecamatan: string;
  namaPemegangHak: string | null;
  jenisHak: string | null;
  nomorHak: string | null;
  nomorSuratUkur: string | null;
  tahunSu: number | null;
  nomorBerkas: string | null;
  jenisKegiatan: string | null;
  tahunKegiatan: number | null;
  namaPemohon: string | null;
  tahun: number | null;
  lokasiPenyimpanan: string;
  rak: string;
  lemari: string;
  nomorBoks: string;
  keterangan: string | null;
}

export interface ImportRowIssue {
  rowNumber: number;
  kodeArsip: string | null;
  status: 'failed' | 'skipped';
  reason: string;
}

export interface ImportBatchResult {
  batchIndex: number;
  totalBatches: number;
  status: 'completed' | 'partial' | 'failed';
  totalRows: number;
  insertedCount: number;
  skippedCount: number;
  failedCount: number;
  autoCreatedSuCount: number;
  linkedRelationCount: number;
  issues: ImportRowIssue[];
}

export interface ImportRuntimeConfig {
  mode: 'chunked-serverless' | 'vps-worker';
  recommendedBatchSize: number;
  minBatchSize: number;
  maxBatchSize: number;
  maxRowsPerFile: number;
  supportsBackgroundJobs: boolean;
}

export function readExcelCellString(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    if (Number.isNaN(val.getTime())) return '';
    return String(val.getFullYear());
  }
  if (typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    if (typeof obj.text === 'string') return obj.text.trim();
    if (obj.result !== undefined && obj.result !== null) {
      return readExcelCellString(obj.result);
    }
    if (Array.isArray(obj.richText)) {
      return obj.richText
        .map((r: unknown) => {
          const item = r as { text?: unknown };
          return String(item?.text ?? '');
        })
        .join('')
        .trim();
    }
    if (typeof obj.hyperlink === 'string' && typeof obj.text !== 'string') {
      return obj.hyperlink.trim();
    }
  }
  return String(val).trim();
}

function normalizeHeaderKey(key: string): string {
  return key
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function pickField(row: Record<string, unknown>, aliases: string[]): string {
  for (const key of aliases) {
    if (key in row) {
      const s = readExcelCellString(row[key]);
      if (s !== '') return s;
    }
  }
  const normalizedAliasSet = new Set(aliases.map(normalizeHeaderKey));
  for (const [k, v] of Object.entries(row)) {
    if (normalizedAliasSet.has(normalizeHeaderKey(k))) {
      const s = readExcelCellString(v);
      if (s !== '') return s;
    }
  }
  return '';
}

export function extractYearFromSu(suText: string | null | undefined): number | null {
  if (!suText) return null;
  const match = suText.match(/\b(19\d{2}|20\d{2})\b/);
  return match ? Number(match[1]) : null;
}

function parseOptionalYear(raw: string, fieldLabel: string): { value: number | null; error?: string } {
  if (!raw) return { value: null };
  const cleaned = raw.replace(/\s+/g, '');
  const num = Number(cleaned);
  if (!Number.isInteger(num) || num < 1800 || num > 2200) {
    return {
      value: null,
      error: `Kolom ${fieldLabel} ("${raw}") harus berupa tahun bulat antara 1800–2200.`,
    };
  }
  return { value: num };
}

export function hasRequiredImportHeaders(headers: string[]): { ok: boolean; missing: string[] } {
  const normalized = new Set(headers.map(normalizeHeaderKey));
  const missing: string[] = [];
  if (!normalized.has('desa')) missing.push('desa');
  if (!normalized.has('kecamatan')) missing.push('kecamatan');
  return { ok: missing.length === 0, missing };
}

export function validateAndNormalizeImportRow(
  rawData: Record<string, unknown>,
  rowNumber: number,
  validCategoryCodes: Set<string>
): { ok: true; row: NormalizedImportRow } | { ok: false; issue: ImportRowIssue } {
  const kodeArsip = pickField(rawData, ['kode_arsip', 'Kode Arsip']) || null;
  const rawCat = pickField(rawData, ['kategori', 'Kategori', 'category_code', 'categoryCode']) || 'BT';
  const categoryCode = rawCat.toUpperCase();

  if (!validCategoryCodes.has(categoryCode)) {
    return {
      ok: false,
      issue: {
        rowNumber,
        kodeArsip,
        status: 'failed',
        reason: `Kategori "${categoryCode}" tidak ditemukan di sistem.`,
      },
    };
  }

  const desa = pickField(rawData, ['desa', 'Desa']);
  const kecamatan = pickField(rawData, ['kecamatan', 'Kecamatan']);
  if (!desa || !kecamatan) {
    return {
      ok: false,
      issue: {
        rowNumber,
        kodeArsip,
        status: 'failed',
        reason: 'Kolom desa dan kecamatan wajib diisi.',
      },
    };
  }

  if (kodeArsip && kodeArsip.length > 60) {
    return {
      ok: false,
      issue: {
        rowNumber,
        kodeArsip: kodeArsip.slice(0, 60),
        status: 'failed',
        reason: 'Kode Arsip melebihi batas maksimal 60 karakter.',
      },
    };
  }
  if (desa.length > 100 || kecamatan.length > 100) {
    return {
      ok: false,
      issue: {
        rowNumber,
        kodeArsip,
        status: 'failed',
        reason: 'Nama desa atau kecamatan melebihi batas maksimal 100 karakter.',
      },
    };
  }

  const tahunParsed = parseOptionalYear(pickField(rawData, ['tahun', 'Tahun']), 'tahun');
  if (tahunParsed.error) {
    return {
      ok: false,
      issue: { rowNumber, kodeArsip, status: 'failed', reason: tahunParsed.error },
    };
  }

  const tahunSuParsed = parseOptionalYear(
    pickField(rawData, ['tahun_su', 'Tahun SU']),
    'tahun_su'
  );
  if (tahunSuParsed.error) {
    return {
      ok: false,
      issue: { rowNumber, kodeArsip, status: 'failed', reason: tahunSuParsed.error },
    };
  }

  const tahunKegParsed = parseOptionalYear(
    pickField(rawData, ['tahun_kegiatan', 'Tahun Kegiatan']),
    'tahun_kegiatan'
  );
  if (tahunKegParsed.error) {
    return {
      ok: false,
      issue: { rowNumber, kodeArsip, status: 'failed', reason: tahunKegParsed.error },
    };
  }

  const nomorSuratUkur =
    pickField(rawData, ['nomor_surat_ukur', 'Nomor Surat Ukur', 'nomor_su', 'Nomor SU']) || null;
  const namaPemegangHak =
    pickField(rawData, ['nama_pemegang_hak', 'Nama Pemegang Hak']) || null;
  const jenisHak = pickField(rawData, ['jenis_hak', 'Jenis Hak']) || null;
  const nomorHak = pickField(rawData, ['nomor_hak', 'Nomor Hak']) || null;
  const nomorBerkas = pickField(rawData, ['nomor_berkas', 'Nomor Berkas']) || null;
  const jenisKegiatan = pickField(rawData, ['jenis_kegiatan', 'Jenis Kegiatan']) || null;
  const namaPemohon = pickField(rawData, ['nama_pemohon', 'Nama Pemohon']) || null;
  const keterangan = pickField(rawData, ['keterangan', 'Keterangan']) || null;

  const lokasiPenyimpanan =
    pickField(rawData, ['lokasi_penyimpanan', 'Lokasi Penyimpanan']) || 'Ruang Arsip Utama';
  const rak = pickField(rawData, ['rak', 'Rak']) || 'R-01';
  const lemari = pickField(rawData, ['lemari', 'Lemari']) || 'L-01';
  const nomorBoks = pickField(rawData, ['nomor_boks', 'Nomor Boks']) || 'BOX-01';

  return {
    ok: true,
    row: {
      rowNumber,
      kodeArsip,
      categoryCode,
      desa,
      kecamatan,
      namaPemegangHak: namaPemegangHak ? namaPemegangHak.slice(0, 150) : null,
      jenisHak: jenisHak ? jenisHak.slice(0, 60) : null,
      nomorHak: nomorHak ? nomorHak.slice(0, 60) : null,
      nomorSuratUkur: nomorSuratUkur ? nomorSuratUkur.slice(0, 60) : null,
      tahunSu: tahunSuParsed.value ?? extractYearFromSu(nomorSuratUkur),
      nomorBerkas: nomorBerkas ? nomorBerkas.slice(0, 60) : null,
      jenisKegiatan: jenisKegiatan ? jenisKegiatan.slice(0, 120) : null,
      tahunKegiatan: tahunKegParsed.value,
      namaPemohon: namaPemohon ? namaPemohon.slice(0, 150) : null,
      tahun: tahunParsed.value,
      lokasiPenyimpanan: lokasiPenyimpanan.slice(0, 150),
      rak: rak.slice(0, 50),
      lemari: lemari.slice(0, 50),
      nomorBoks: nomorBoks.slice(0, 50),
      keterangan: keterangan ? keterangan.slice(0, 500) : null,
    },
  };
}

export function normalizeTextKey(val: string | null | undefined): string {
  return (val || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function makeSuRelationKey(
  desa: string | null | undefined,
  kecamatan: string | null | undefined,
  nomorSuratUkur: string | null | undefined
): string {
  return `${normalizeTextKey(desa)}||${normalizeTextKey(kecamatan)}||${normalizeTextKey(nomorSuratUkur)}`;
}

/**
 * Unique natural identity key used to prevent duplicates when kode_arsip is auto-generated
 * or when a batch is retried after a transient network/gateway timeout.
 * Returns null if the row lacks sufficient identifying metadata besides desa/kecamatan.
 */
export function computeNaturalDuplicateKey(row: {
  categoryCode: string;
  desa: string;
  kecamatan: string;
  nomorHak?: string | null;
  nomorSuratUkur?: string | null;
  nomorBerkas?: string | null;
}): string | null {
  const cat = row.categoryCode.trim().toUpperCase();
  const desa = normalizeTextKey(row.desa);
  const kec = normalizeTextKey(row.kecamatan);
  const noHak = normalizeTextKey(row.nomorHak);
  const noSu = normalizeTextKey(row.nomorSuratUkur);
  const noBerkas = normalizeTextKey(row.nomorBerkas);

  if (!desa || !kec) return null;

  if (cat === 'BT' && noHak) {
    return `BT||${desa}||${kec}||${noHak}||${noSu}`;
  }
  if (cat === 'SU' && noSu) {
    return `SU||${desa}||${kec}||${noSu}`;
  }
  if (cat === 'WARKAH' && noBerkas) {
    return `WARKAH||${desa}||${kec}||${noBerkas}`;
  }
  if (noHak || noBerkas) {
    return `${cat}||${desa}||${kec}||${noHak}||${noBerkas}`;
  }
  return null;
}

/**
 * Orders SU rows first (preserving relative Excel row order) so explicit SU archives
 * are created before BT rows try to link or auto-create matching SU records.
 */
export function orderAndChunkImportRows(
  rows: NormalizedImportRow[],
  batchSize = DEFAULT_IMPORT_BATCH_SIZE
): NormalizedImportRow[][] {
  const clampedSize = Math.min(
    MAX_IMPORT_BATCH_SIZE,
    Math.max(MIN_IMPORT_BATCH_SIZE, Math.floor(batchSize) || DEFAULT_IMPORT_BATCH_SIZE)
  );

  const ordered = [...rows].sort((a, b) => {
    const aIsSu = a.categoryCode === 'SU' ? 0 : 1;
    const bIsSu = b.categoryCode === 'SU' ? 0 : 1;
    if (aIsSu !== bIsSu) return aIsSu - bIsSu;
    return a.rowNumber - b.rowNumber;
  });

  const chunks: NormalizedImportRow[][] = [];
  for (let i = 0; i < ordered.length; i += clampedSize) {
    chunks.push(ordered.slice(i, i + clampedSize));
  }
  return chunks;
}

export function sanitizeCsvCell(val: string | number | null | undefined): string {
  const raw = String(val ?? '');
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  const escaped = neutralized.replace(/"/g, '""');
  return `"${escaped}"`;
}

export function buildImportIssuesCsv(issues: ImportRowIssue[]): string {
  const header = ['Baris Excel', 'Kode Arsip', 'Status', 'Alasan'].map(sanitizeCsvCell).join(',');
  const lines = issues.map((issue) =>
    [
      issue.rowNumber,
      issue.kodeArsip || '-',
      issue.status === 'skipped' ? 'DILEWATI' : 'GAGAL',
      issue.reason,
    ]
      .map(sanitizeCsvCell)
      .join(',')
  );
  return '\uFEFF' + [header, ...lines].join('\r\n');
}
