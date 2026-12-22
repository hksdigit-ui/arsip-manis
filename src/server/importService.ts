import { and, eq, inArray, isNotNull, isNull, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { archiveCategories, archiveRelations, archives } from '../db/schema.ts';
import {
  DEFAULT_IMPORT_BATCH_SIZE,
  ImportBatchResult,
  ImportRowIssue,
  ImportRuntimeConfig,
  MAX_IMPORT_BATCH_SIZE,
  MAX_IMPORT_ROWS_PER_FILE,
  MIN_IMPORT_BATCH_SIZE,
  NormalizedImportRow,
  computeNaturalDuplicateKey,
  extractYearFromSu,
  makeSuRelationKey,
  normalizeTextKey,
  orderAndChunkImportRows,
  validateAndNormalizeImportRow,
} from '../lib/archiveImport.ts';
import { recordAuditLog } from './auth.ts';
import { generateArchiveCodeBatch } from './sequences.ts';

type DbTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

export interface ImportActor {
  id: string;
  fullName: string;
  roleCode: string;
  ipAddress?: string;
}

export interface ProcessBatchInput {
  importSessionId?: string;
  batchIndex: number;
  totalBatches: number;
  rows: Array<Record<string, unknown> | NormalizedImportRow>;
  actor: ImportActor;
  alreadyNormalized?: boolean;
  recordAudit?: boolean;
}

/**
 * Adapter contract for future VPS background job processing.
 * In Netlify serverless deployments, requests run in short-lived chunked batches.
 * On a dedicated VPS, a worker process can invoke `processImportBatch` sequentially
 * over all chunks without changing any archive rules or API contracts.
 */
export interface ImportJobProcessorAdapter {
  readonly mode: ImportRuntimeConfig['mode'];
  executeBatch(input: ProcessBatchInput): Promise<ImportBatchResult>;
}

export function getImportRuntimeConfig(): ImportRuntimeConfig {
  const configuredMode = process.env.IMPORT_MODE?.trim().toLowerCase();
  const isVpsWorker = configuredMode === 'vps-worker';
  const rawBatch = Number(process.env.IMPORT_BATCH_SIZE);
  const recommendedBatchSize = Number.isFinite(rawBatch)
    ? Math.min(MAX_IMPORT_BATCH_SIZE, Math.max(MIN_IMPORT_BATCH_SIZE, Math.floor(rawBatch)))
    : DEFAULT_IMPORT_BATCH_SIZE;

  return {
    mode: isVpsWorker ? 'vps-worker' : 'chunked-serverless',
    recommendedBatchSize,
    minBatchSize: MIN_IMPORT_BATCH_SIZE,
    maxBatchSize: MAX_IMPORT_BATCH_SIZE,
    maxRowsPerFile: MAX_IMPORT_ROWS_PER_FILE,
    supportsBackgroundJobs: isVpsWorker,
  };
}

function getPgErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as { code?: string; cause?: { code?: string } };
  return e.code || e.cause?.code;
}

async function freeSoftDeletedCodesBulk(
  tx: DbTransaction,
  codes: string[],
  actorId: string
): Promise<void> {
  if (codes.length === 0) return;
  const uniqueCodes = Array.from(new Set(codes));

  // Single bulk UPDATE matching the existing __DEL_<id.slice(0,8)> convention
  await tx
    .update(archives)
    .set({
      kodeArsip: sql`${archives.kodeArsip} || '__DEL_' || substring(${archives.id}::text, 1, 8)`,
      updatedById: actorId,
      updatedAt: new Date(),
    })
    .where(
      and(
        inArray(archives.kodeArsip, uniqueCodes),
        isNotNull(archives.deletedAt),
        sql`${archives.kodeArsip} NOT LIKE '%__DEL_%'`
      )
    );
}

async function allocateUniqueArchiveCodes(
  tx: DbTransaction,
  categoryCode: string,
  count: number,
  reservedInMemory: Set<string>,
  actorId: string
): Promise<string[]> {
  if (count <= 0) return [];
  const allocated: string[] = [];
  let remaining = count;

  for (let attempt = 0; attempt < 5 && remaining > 0; attempt++) {
    const candidates = await generateArchiveCodeBatch(tx, categoryCode, remaining);
    const activeExisting = await tx
      .select({ kodeArsip: archives.kodeArsip })
      .from(archives)
      .where(and(inArray(archives.kodeArsip, candidates), isNull(archives.deletedAt)));

    const takenSet = new Set(activeExisting.map((r) => r.kodeArsip));
    const freeCandidates: string[] = [];

    for (const code of candidates) {
      if (!takenSet.has(code) && !reservedInMemory.has(code)) {
        freeCandidates.push(code);
        reservedInMemory.add(code);
      }
    }

    if (freeCandidates.length > 0) {
      await freeSoftDeletedCodesBulk(tx, freeCandidates, actorId);
      allocated.push(...freeCandidates);
      remaining = count - allocated.length;
    }
  }

  if (allocated.length < count) {
    throw new Error(`Gagal mengalokasikan kode arsip unik untuk kategori ${categoryCode}.`);
  }

  return allocated;
}

function toNormalizedFromInput(
  item: Record<string, unknown> | NormalizedImportRow,
  fallbackRowNumber: number,
  validCategoryCodes: Set<string>
): { ok: true; row: NormalizedImportRow } | { ok: false; issue: ImportRowIssue } {
  const rowNumber =
    typeof (item as NormalizedImportRow).rowNumber === 'number' &&
    Number.isFinite((item as NormalizedImportRow).rowNumber)
      ? Math.max(1, Math.floor((item as NormalizedImportRow).rowNumber))
      : fallbackRowNumber;

  if ('categoryCode' in item && 'desa' in item && 'kecamatan' in item && !('kategori' in item)) {
    const norm = item as NormalizedImportRow;
    return validateAndNormalizeImportRow(
      {
        kode_arsip: norm.kodeArsip ?? '',
        kategori: norm.categoryCode,
        desa: norm.desa,
        kecamatan: norm.kecamatan,
        nama_pemegang_hak: norm.namaPemegangHak ?? '',
        jenis_hak: norm.jenisHak ?? '',
        nomor_hak: norm.nomorHak ?? '',
        nomor_surat_ukur: norm.nomorSuratUkur ?? '',
        tahun_su: norm.tahunSu ?? '',
        nomor_berkas: norm.nomorBerkas ?? '',
        jenis_kegiatan: norm.jenisKegiatan ?? '',
        tahun_kegiatan: norm.tahunKegiatan ?? '',
        nama_pemohon: norm.namaPemohon ?? '',
        tahun: norm.tahun ?? '',
        lokasi_penyimpanan: norm.lokasiPenyimpanan,
        rak: norm.rak,
        lemari: norm.lemari,
        nomor_boks: norm.nomorBoks,
        keterangan: norm.keterangan ?? '',
      },
      rowNumber,
      validCategoryCodes
    );
  }

  return validateAndNormalizeImportRow(
    item as Record<string, unknown>,
    rowNumber,
    validCategoryCodes
  );
}

/**
 * Executes a single independent batch using bulk PostgreSQL queries (no N+1 per-row roundtrips).
 * Safe to retry: duplicate explicit codes and duplicate natural keys for auto-coded rows are skipped.
 * Failures in this batch do not roll back any previously committed batches.
 */
export async function processImportBatch(
  input: ProcessBatchInput
): Promise<ImportBatchResult> {
  const { batchIndex, totalBatches, rows, actor, recordAudit = false } = input;
  const issues: ImportRowIssue[] = [];

  if (rows.length === 0) {
    return {
      batchIndex,
      totalBatches,
      status: 'completed',
      totalRows: 0,
      insertedCount: 0,
      skippedCount: 0,
      failedCount: 0,
      autoCreatedSuCount: 0,
      linkedRelationCount: 0,
      issues: [],
    };
  }

  const categories = await db
    .select()
    .from(archiveCategories)
    .where(eq(archiveCategories.isActive, true));
  const catMap = new Map(categories.map((c) => [c.code.toUpperCase(), c]));
  const validCodes = new Set(catMap.keys());
  const suCategory = catMap.get('SU');

  // 1. Validate & check intra-batch duplicates before opening a transaction
  const validRows: NormalizedImportRow[] = [];
  const seenCodes = new Set<string>();
  const seenNaturalKeys = new Set<string>();

  rows.forEach((rawItem, idx) => {
    const parsed = toNormalizedFromInput(rawItem, batchIndex * DEFAULT_IMPORT_BATCH_SIZE + idx + 2, validCodes);
    if (!parsed.ok) {
      issues.push(parsed.issue);
      return;
    }

    const row = parsed.row;
    if (row.kodeArsip) {
      const codeKey = row.kodeArsip.trim();
      if (seenCodes.has(codeKey)) {
        issues.push({
          rowNumber: row.rowNumber,
          kodeArsip: codeKey,
          status: 'skipped',
          reason: `Duplikat dalam batch: Kode Arsip "${codeKey}" muncul lebih dari satu kali.`,
        });
        return;
      }
      seenCodes.add(codeKey);
    } else {
      const natKey = computeNaturalDuplicateKey(row);
      if (natKey && seenNaturalKeys.has(natKey)) {
        issues.push({
          rowNumber: row.rowNumber,
          kodeArsip: null,
          status: 'skipped',
          reason: `Duplikat dalam batch: arsip ${row.categoryCode} dengan identitas lokasi & nomor yang sama sudah ada pada baris sebelumnya.`,
        });
        return;
      }
      if (natKey) seenNaturalKeys.add(natKey);
    }

    validRows.push(row);
  });

  if (validRows.length === 0) {
    const skippedCount = issues.filter((i) => i.status === 'skipped').length;
    const failedCount = issues.filter((i) => i.status === 'failed').length;
    return {
      batchIndex,
      totalBatches,
      status: failedCount > 0 ? 'failed' : 'completed',
      totalRows: rows.length,
      insertedCount: 0,
      skippedCount,
      failedCount,
      autoCreatedSuCount: 0,
      linkedRelationCount: 0,
      issues,
    };
  }

  // Sort SU rows first inside the batch so BT rows link directly without auto-creating duplicates
  validRows.sort((a, b) => {
    const aIsSu = a.categoryCode === 'SU' ? 0 : 1;
    const bIsSu = b.categoryCode === 'SU' ? 0 : 1;
    if (aIsSu !== bIsSu) return aIsSu - bIsSu;
    return a.rowNumber - b.rowNumber;
  });

  try {
    const txResult = await db.transaction(async (tx) => {
      // 2. Bulk duplicate check against existing active archives by explicit kodeArsip
      const explicitCodes = Array.from(
        new Set(validRows.map((r) => r.kodeArsip).filter((c): c is string => Boolean(c)))
      );
      const existingActiveCodes = new Set<string>();
      if (explicitCodes.length > 0) {
        const foundCodes = await tx
          .select({ kodeArsip: archives.kodeArsip })
          .from(archives)
          .where(and(inArray(archives.kodeArsip, explicitCodes), isNull(archives.deletedAt)));
        for (const r of foundCodes) existingActiveCodes.add(r.kodeArsip);
      }

      // 3. Bulk duplicate check by natural key ONLY for rows without explicit kodeArsip
      //    (prevents duplicate rows on batch retry when kodeArsip is auto-generated)
      const autoCodedWithNatKey = validRows.filter(
        (r) => !r.kodeArsip && computeNaturalDuplicateKey(r) !== null
      );
      const existingNaturalKeys = new Set<string>();
      if (autoCodedWithNatKey.length > 0) {
        const desaSet = Array.from(new Set(autoCodedWithNatKey.map((r) => normalizeTextKey(r.desa))));
        const kecSet = Array.from(
          new Set(autoCodedWithNatKey.map((r) => normalizeTextKey(r.kecamatan)))
        );
        const catSet = Array.from(
          new Set(autoCodedWithNatKey.map((r) => r.categoryCode.toUpperCase()))
        );

        const existingCandidates = await tx
          .select({
            categoryCode: archives.categoryCode,
            desa: archives.desa,
            kecamatan: archives.kecamatan,
            nomorHak: archives.nomorHak,
            nomorSuratUkur: archives.nomorSuratUkur,
            nomorBerkas: archives.nomorBerkas,
          })
          .from(archives)
          .where(
            and(
              isNull(archives.deletedAt),
              inArray(archives.categoryCode, catSet),
              inArray(sql`lower(trim(${archives.desa}))`, desaSet),
              inArray(sql`lower(trim(${archives.kecamatan}))`, kecSet)
            )
          );

        for (const row of existingCandidates) {
          const nk = computeNaturalDuplicateKey(row);
          if (nk) existingNaturalKeys.add(nk);
        }
      }

      const toInsert: NormalizedImportRow[] = [];
      for (const row of validRows) {
        if (row.kodeArsip && existingActiveCodes.has(row.kodeArsip)) {
          issues.push({
            rowNumber: row.rowNumber,
            kodeArsip: row.kodeArsip,
            status: 'skipped',
            reason: `Duplikat: Kode Arsip "${row.kodeArsip}" sudah terdaftar di database.`,
          });
          continue;
        }
        if (!row.kodeArsip) {
          const nk = computeNaturalDuplicateKey(row);
          if (nk && existingNaturalKeys.has(nk)) {
            issues.push({
              rowNumber: row.rowNumber,
              kodeArsip: null,
              status: 'skipped',
              reason: `Duplikat: arsip ${row.categoryCode} (${row.desa} / ${row.kecamatan}) dengan nomor identitas yang sama sudah terdaftar.`,
            });
            continue;
          }
          if (nk) existingNaturalKeys.add(nk);
        }
        toInsert.push(row);
      }

      if (toInsert.length === 0) {
        return {
          insertedCount: 0,
          autoCreatedSuCount: 0,
          linkedRelationCount: 0,
        };
      }

      // 4. Free any soft-deleted rows whose kodeArsip matches incoming explicit codes (1 bulk UPDATE)
      const incomingExplicitCodes = toInsert
        .map((r) => r.kodeArsip)
        .filter((c): c is string => Boolean(c));
      if (incomingExplicitCodes.length > 0) {
        await freeSoftDeletedCodesBulk(tx, incomingExplicitCodes, actor.id);
      }

      // 5. Bulk-allocate sequence codes for rows missing kodeArsip (1 query per category!)
      const reservedCodes = new Set<string>(incomingExplicitCodes);
      const missingCodeByCat = new Map<string, NormalizedImportRow[]>();
      for (const row of toInsert) {
        if (!row.kodeArsip) {
          const list = missingCodeByCat.get(row.categoryCode) || [];
          list.push(row);
          missingCodeByCat.set(row.categoryCode, list);
        }
      }

      const assignedCodeMap = new Map<number, string>();
      for (const [catCode, catRows] of missingCodeByCat.entries()) {
        const codes = await allocateUniqueArchiveCodes(
          tx,
          catCode,
          catRows.length,
          reservedCodes,
          actor.id
        );
        catRows.forEach((r, i) => {
          assignedCodeMap.set(r.rowNumber, codes[i]);
        });
      }

      const insertPayload = toInsert.map((row) => {
        const cat = catMap.get(row.categoryCode)!;
        const finalCode = row.kodeArsip || assignedCodeMap.get(row.rowNumber)!;
        return {
          rowNumber: row.rowNumber,
          values: {
            kodeArsip: finalCode,
            categoryId: cat.id,
            categoryCode: cat.code,
            desa: row.desa,
            kecamatan: row.kecamatan,
            namaPemegangHak: row.namaPemegangHak,
            jenisHak: row.jenisHak,
            nomorHak: row.nomorHak,
            nomorSuratUkur: row.nomorSuratUkur,
            tahunSu: row.tahunSu,
            nomorBerkas: row.nomorBerkas,
            jenisKegiatan: row.jenisKegiatan,
            tahunKegiatan: row.tahunKegiatan,
            namaPemohon: row.namaPemohon,
            tahun: row.tahun,
            lokasiPenyimpanan: row.lokasiPenyimpanan,
            rak: row.rak,
            lemari: row.lemari,
            nomorBoks: row.nomorBoks,
            status: 'TERSEDIA',
            keterangan: row.keterangan,
            isDemo: false,
            createdById: actor.id,
            updatedById: actor.id,
          },
        };
      });

      // 6. Bulk INSERT archives (idempotent with onConflictDoNothing on unique kode_arsip)
      const insertedRows = await tx
        .insert(archives)
        .values(insertPayload.map((p) => p.values))
        .onConflictDoNothing({ target: archives.kodeArsip })
        .returning();

      const insertedByCode = new Map(insertedRows.map((r) => [r.kodeArsip, r]));
      for (const item of insertPayload) {
        if (!insertedByCode.has(item.values.kodeArsip)) {
          issues.push({
            rowNumber: item.rowNumber,
            kodeArsip: item.values.kodeArsip,
            status: 'skipped',
            reason: `Duplikat: Kode Arsip "${item.values.kodeArsip}" sudah terdaftar secara bersamaan.`,
          });
        }
      }

      // 7. Bulk BT <-> SU auto-creation & relation linking (preserving 100% of existing rules)
      let autoCreatedSuCount = 0;
      const relationPairMap = new Map<string, { bukuTanahId: string; suratUkurId: string }>();

      const insertedSuWithNo = insertedRows.filter(
        (r) => r.categoryCode === 'SU' && r.nomorSuratUkur?.trim()
      );
      const insertedNonSuWithNo = insertedRows.filter(
        (r) => r.categoryCode !== 'SU' && r.nomorSuratUkur?.trim()
      );

      // 7a. Newly inserted SU rows -> link to any matching existing active BT rows
      if (insertedSuWithNo.length > 0) {
        const desaKeys = Array.from(new Set(insertedSuWithNo.map((r) => normalizeTextKey(r.desa))));
        const kecKeys = Array.from(
          new Set(insertedSuWithNo.map((r) => normalizeTextKey(r.kecamatan)))
        );
        const suKeys = Array.from(
          new Set(insertedSuWithNo.map((r) => normalizeTextKey(r.nomorSuratUkur)))
        );

        const matchingBts = await tx
          .select({
            id: archives.id,
            desa: archives.desa,
            kecamatan: archives.kecamatan,
            nomorSuratUkur: archives.nomorSuratUkur,
          })
          .from(archives)
          .where(
            and(
              eq(archives.categoryCode, 'BT'),
              isNull(archives.deletedAt),
              inArray(sql`lower(trim(${archives.desa}))`, desaKeys),
              inArray(sql`lower(trim(${archives.kecamatan}))`, kecKeys),
              inArray(sql`lower(trim(${archives.nomorSuratUkur}))`, suKeys)
            )
          );

        const btMapByKey = new Map<string, string[]>();
        for (const bt of matchingBts) {
          const key = makeSuRelationKey(bt.desa, bt.kecamatan, bt.nomorSuratUkur);
          const list = btMapByKey.get(key) || [];
          list.push(bt.id);
          btMapByKey.set(key, list);
        }

        for (const su of insertedSuWithNo) {
          const key = makeSuRelationKey(su.desa, su.kecamatan, su.nomorSuratUkur);
          const btIds = btMapByKey.get(key) || [];
          for (const btId of btIds) {
            relationPairMap.set(`${btId}::${su.id}`, { bukuTanahId: btId, suratUkurId: su.id });
          }
        }
      }

      // 7b. Newly inserted non-SU rows with nomorSuratUkur -> find or bulk-auto-create SU & link BT
      if (insertedNonSuWithNo.length > 0) {
        const desaKeys = Array.from(
          new Set(insertedNonSuWithNo.map((r) => normalizeTextKey(r.desa)))
        );
        const kecKeys = Array.from(
          new Set(insertedNonSuWithNo.map((r) => normalizeTextKey(r.kecamatan)))
        );
        const suKeys = Array.from(
          new Set(insertedNonSuWithNo.map((r) => normalizeTextKey(r.nomorSuratUkur)))
        );

        const existingSuRows = await tx
          .select({
            id: archives.id,
            desa: archives.desa,
            kecamatan: archives.kecamatan,
            nomorSuratUkur: archives.nomorSuratUkur,
          })
          .from(archives)
          .where(
            and(
              eq(archives.categoryCode, 'SU'),
              isNull(archives.deletedAt),
              inArray(sql`lower(trim(${archives.desa}))`, desaKeys),
              inArray(sql`lower(trim(${archives.kecamatan}))`, kecKeys),
              inArray(sql`lower(trim(${archives.nomorSuratUkur}))`, suKeys)
            )
          );

        const suIdByKey = new Map<string, string>();
        for (const su of existingSuRows) {
          const key = makeSuRelationKey(su.desa, su.kecamatan, su.nomorSuratUkur);
          if (!suIdByKey.has(key)) suIdByKey.set(key, su.id);
        }

        // Group missing unique SU keys so duplicate BT rows referencing the same SU create only 1 SU
        const missingSuSources = new Map<string, typeof archives.$inferSelect>();
        if (suCategory) {
          for (const src of insertedNonSuWithNo) {
            const key = makeSuRelationKey(src.desa, src.kecamatan, src.nomorSuratUkur);
            if (!suIdByKey.has(key) && !missingSuSources.has(key)) {
              missingSuSources.set(key, src);
            }
          }
        }

        if (missingSuSources.size > 0 && suCategory) {
          const missingList = Array.from(missingSuSources.entries());
          const autoSuCodes = await allocateUniqueArchiveCodes(
            tx,
            'SU',
            missingList.length,
            reservedCodes,
            actor.id
          );

          const autoSuValues = missingList.map(([, src], idx) => {
            const suNumber = src.nomorSuratUkur!.trim();
            const derivedTahunSu = src.tahunSu ?? extractYearFromSu(suNumber) ?? src.tahun ?? null;
            return {
              kodeArsip: autoSuCodes[idx],
              categoryId: suCategory.id,
              categoryCode: 'SU',
              desa: src.desa,
              kecamatan: src.kecamatan,
              namaPemegangHak: src.namaPemegangHak || null,
              nomorHak: src.nomorHak || null,
              nomorSuratUkur: suNumber,
              tahunSu: derivedTahunSu,
              tahun: derivedTahunSu,
              lokasiPenyimpanan: src.lokasiPenyimpanan,
              rak: src.rak,
              lemari: src.lemari,
              nomorBoks: src.nomorBoks,
              status: 'TERSEDIA',
              keterangan: `Otomatis terisi dari arsip ${src.kodeArsip}`,
              customData: {},
              isDemo: false,
              createdById: actor.id,
              updatedById: actor.id,
            };
          });

          const createdSus = await tx
            .insert(archives)
            .values(autoSuValues)
            .onConflictDoNothing({ target: archives.kodeArsip })
            .returning({
              id: archives.id,
              desa: archives.desa,
              kecamatan: archives.kecamatan,
              nomorSuratUkur: archives.nomorSuratUkur,
            });

          autoCreatedSuCount = createdSus.length;
          for (const createdSu of createdSus) {
            const key = makeSuRelationKey(
              createdSu.desa,
              createdSu.kecamatan,
              createdSu.nomorSuratUkur
            );
            suIdByKey.set(key, createdSu.id);
          }
        }

        // Link newly inserted BT rows to resolved SU IDs
        for (const src of insertedNonSuWithNo) {
          if (src.categoryCode !== 'BT') continue;
          const key = makeSuRelationKey(src.desa, src.kecamatan, src.nomorSuratUkur);
          const suId = suIdByKey.get(key);
          if (suId) {
            relationPairMap.set(`${src.id}::${suId}`, { bukuTanahId: src.id, suratUkurId: suId });
          }
        }
      }

      // 7c. Single bulk INSERT for all BT-SU relations
      let linkedRelationCount = 0;
      const relationsToInsert = Array.from(relationPairMap.values());
      if (relationsToInsert.length > 0) {
        const insertedRels = await tx
          .insert(archiveRelations)
          .values(
            relationsToInsert.map((rel) => ({
              bukuTanahId: rel.bukuTanahId,
              suratUkurId: rel.suratUkurId,
              createdById: actor.id,
            }))
          )
          .onConflictDoNothing()
          .returning({ id: archiveRelations.id });
        linkedRelationCount = insertedRels.length;
      }

      if (recordAudit && insertedRows.length > 0) {
        await recordAuditLog(
          {
            userId: actor.id,
            userName: actor.fullName,
            userRole: actor.roleCode,
            action: 'ARCHIVE_IMPORT_EXCEL',
            entityType: 'archives',
            description: `Mengimpor ${insertedRows.length} data arsip (batch ${batchIndex + 1}/${totalBatches}, ${autoCreatedSuCount} arsip SU otomatis dibuat, ${linkedRelationCount} relasi BT-SU terhubung).`,
            ipAddress: actor.ipAddress,
            afterData: {
              importSessionId: input.importSessionId || null,
              batchIndex,
              totalBatches,
              insertedCount: insertedRows.length,
              skippedCount: issues.filter((i) => i.status === 'skipped').length,
              failedCount: issues.filter((i) => i.status === 'failed').length,
              autoCreatedSuCount,
              linkedRelationCount,
            },
          },
          tx
        );
      }

      return {
        insertedCount: insertedRows.length,
        autoCreatedSuCount,
        linkedRelationCount,
      };
    });

    const skippedCount = issues.filter((i) => i.status === 'skipped').length;
    const failedCount = issues.filter((i) => i.status === 'failed').length;
    const status: ImportBatchResult['status'] =
      failedCount > 0 && txResult.insertedCount === 0 && skippedCount === 0
        ? 'failed'
        : failedCount > 0
          ? 'partial'
          : 'completed';

    return {
      batchIndex,
      totalBatches,
      status,
      totalRows: rows.length,
      insertedCount: txResult.insertedCount,
      skippedCount,
      failedCount,
      autoCreatedSuCount: txResult.autoCreatedSuCount,
      linkedRelationCount: txResult.linkedRelationCount,
      issues,
    };
  } catch (err: any) {
    const pgCode = getPgErrorCode(err);
    console.error(`Import batch ${batchIndex + 1}/${totalBatches} failed:`, err);
    const reason =
      pgCode === '23505'
        ? 'Konflik duplikasi Kode Arsip di database saat menyimpan batch.'
        : pgCode === '23503'
          ? 'Referensi kategori atau pengguna tidak valid.'
          : err?.message || 'Gagal menyimpan batch ke database.';

    const batchIssues: ImportRowIssue[] = [
      ...issues,
      ...validRows.map((r) => ({
        rowNumber: r.rowNumber,
        kodeArsip: r.kodeArsip,
        status: 'failed' as const,
        reason,
      })),
    ];

    return {
      batchIndex,
      totalBatches,
      status: 'failed',
      totalRows: rows.length,
      insertedCount: 0,
      skippedCount: batchIssues.filter((i) => i.status === 'skipped').length,
      failedCount: batchIssues.filter((i) => i.status === 'failed').length,
      autoCreatedSuCount: 0,
      linkedRelationCount: 0,
      issues: batchIssues,
    };
  }
}

export async function processExcelBufferChunked(
  fileBuffer: Buffer,
  actor: ImportActor,
  batchSize = DEFAULT_IMPORT_BATCH_SIZE
): Promise<{
  totalRows: number;
  importedCount: number;
  skippedCount: number;
  failedCount: number;
  autoCreatedSuCount: number;
  linkedRelationCount: number;
  totalBatches: number;
  issues: ImportRowIssue[];
}> {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(fileBuffer as unknown as ArrayBuffer);
  const ws = wb.worksheets[0];
  if (!ws || ws.rowCount < 2) {
    throw new Error('File Excel kosong atau tidak memiliki baris data.');
  }

  const headerRow = ws.getRow(1);
  const headers: string[] = [];
  headerRow.eachCell((cell, colNumber) => {
    headers[colNumber] = String(cell.value ?? '').trim();
  });

  const categories = await db
    .select({ code: archiveCategories.code })
    .from(archiveCategories)
    .where(eq(archiveCategories.isActive, true));
  const validCodes = new Set(categories.map((c) => c.code.toUpperCase()));

  const validRows: NormalizedImportRow[] = [];
  const issues: ImportRowIssue[] = [];
  const seenCodes = new Set<string>();
  const seenNaturalKeys = new Set<string>();

  let totalNonEmpty = 0;
  ws.eachRow((row, rowNumber) => {
    if (rowNumber === 1) return;
    const obj: Record<string, unknown> = {};
    let hasValue = false;
    headers.forEach((h, colIdx) => {
      if (!h) return;
      const val = row.getCell(colIdx).value;
      if (val !== null && val !== undefined && String(val).trim() !== '') {
        hasValue = true;
      }
      obj[h] = val;
    });
    if (!hasValue) return;
    totalNonEmpty++;

    if (totalNonEmpty > MAX_IMPORT_ROWS_PER_FILE) {
      issues.push({
        rowNumber,
        kodeArsip: null,
        status: 'failed',
        reason: `Melebihi batas maksimal ${MAX_IMPORT_ROWS_PER_FILE} baris per file.`,
      });
      return;
    }

    const parsed = validateAndNormalizeImportRow(obj, rowNumber, validCodes);
    if (!parsed.ok) {
      issues.push(parsed.issue);
      return;
    }

    const norm = parsed.row;
    if (norm.kodeArsip) {
      if (seenCodes.has(norm.kodeArsip)) {
        issues.push({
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
        issues.push({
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

  if (totalNonEmpty === 0) {
    throw new Error('Tidak ada baris data di file Excel.');
  }

  const chunks = orderAndChunkImportRows(validRows, batchSize);
  let importedCount = 0;
  let skippedCount = issues.filter((i) => i.status === 'skipped').length;
  let failedCount = issues.filter((i) => i.status === 'failed').length;
  let autoCreatedSuCount = 0;
  let linkedRelationCount = 0;

  for (let i = 0; i < chunks.length; i++) {
    const res = await processImportBatch({
      batchIndex: i,
      totalBatches: chunks.length,
      rows: chunks[i],
      actor,
      alreadyNormalized: true,
      recordAudit: false,
    });
    importedCount += res.insertedCount;
    skippedCount += res.skippedCount;
    failedCount += res.failedCount;
    autoCreatedSuCount += res.autoCreatedSuCount;
    linkedRelationCount += res.linkedRelationCount;
    issues.push(...res.issues);
  }

  if (importedCount > 0 || skippedCount > 0 || failedCount > 0) {
    await recordAuditLog({
      userId: actor.id,
      userName: actor.fullName,
      userRole: actor.roleCode,
      action: 'ARCHIVE_IMPORT_EXCEL',
      entityType: 'archives',
      description: `Mengimpor ${importedCount} data arsip dari file Excel (${chunks.length} batch, ${skippedCount} dilewati, ${failedCount} gagal, ${autoCreatedSuCount} arsip SU otomatis dibuat, ${linkedRelationCount} relasi BT-SU terhubung).`,
      ipAddress: actor.ipAddress,
    });
  }

  return {
    totalRows: totalNonEmpty,
    importedCount,
    skippedCount,
    failedCount,
    autoCreatedSuCount,
    linkedRelationCount,
    totalBatches: chunks.length,
    issues: issues.sort((a, b) => a.rowNumber - b.rowNumber),
  };
}

export function createImportJobAdapter(): ImportJobProcessorAdapter {
  const cfg = getImportRuntimeConfig();
  return {
    mode: cfg.mode,
    executeBatch: (input) => processImportBatch(input),
  };
}
