import { Router } from 'express';
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNotNull,
  isNull,
  ne,
  or,
  sql,
} from 'drizzle-orm';
import multer from 'multer';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  archiveCategories,
  archiveRelations,
  archives,
  loanItems,
  loanRequests,
  officeSettings,
  returnItems,
  users,
} from '../../db/schema.ts';
import {
  AuthRequest,
  getClientIp,
  recordAuditLog,
  requireAuth,
  requireRole,
} from '../auth.ts';
import { generateReportPdfBuffer } from '../pdfService.ts';
import { generateArchiveCode } from '../sequences.ts';
import {
  createImportJobAdapter,
  getImportRuntimeConfig,
  processExcelBufferChunked,
} from '../importService.ts';
import { MAX_IMPORT_BATCH_SIZE } from '../../lib/archiveImport.ts';

const router = Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

router.use(requireAuth);

// --- Categories (including Custom Categories) ---

router.get('/categories', async (_req, res) => {
  try {
    const categories = await db
      .select()
      .from(archiveCategories)
      .where(eq(archiveCategories.isActive, true))
      .orderBy(desc(archiveCategories.isSystem), asc(archiveCategories.name));

    res.json({ categories });
  } catch (err) {
    console.error('List categories error:', err);
    res.status(500).json({ error: 'Gagal memuat kategori arsip.' });
  }
});

const categorySchema = z.object({
  code: z
    .string()
    .trim()
    .min(2)
    .max(20)
    .regex(/^[A-Za-z0-9_-]+$/, 'Kode kategori hanya boleh huruf, angka, _ atau -'),
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(300).optional(),
  customFieldsSchema: z
    .array(
      z.object({
        key: z.string().trim().min(1).max(40),
        label: z.string().trim().min(1).max(80),
        type: z.enum(['text', 'number', 'date']),
        required: z.boolean().optional(),
      })
    )
    .default([]),
});

router.post(
  '/categories',
  requireRole('ADMIN_KANTOR', 'PETUGAS_ARSIP'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = categorySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Data kategori arsip tidak valid.' });
        return;
      }

      const [created] = await db
        .insert(archiveCategories)
        .values({
          code: parsed.data.code.toUpperCase(),
          name: parsed.data.name,
          description: parsed.data.description || null,
          isSystem: false,
          customFieldsSchema: parsed.data.customFieldsSchema,
          isActive: true,
        })
        .returning();

      await recordAuditLog({
        userId: req.user!.id,
        userName: req.user!.fullName,
        userRole: req.user!.roleCode,
        action: 'CATEGORY_CREATE',
        entityType: 'archive_categories',
        entityId: created.id,
        description: `Menambahkan kategori arsip baru: ${created.name} (${created.code}).`,
        ipAddress: getClientIp(req),
        afterData: created as unknown as Record<string, unknown>,
      });

      res.status(201).json({ category: created });
    } catch (err: any) {
      if (getPgErrorCode(err) === '23505') {
        res.status(409).json({ error: 'Kode kategori sudah digunakan.' });
        return;
      }
      console.error('Create category error:', err);
      res.status(500).json({ error: 'Gagal membuat kategori arsip.' });
    }
  }
);

router.patch(
  '/categories/:id',
  requireRole('ADMIN_KANTOR', 'PETUGAS_ARSIP'),
  async (req: AuthRequest, res) => {
    try {
      const categoryId = String(req.params.id);
      const [existing] = await db
        .select()
        .from(archiveCategories)
        .where(eq(archiveCategories.id, categoryId))
        .limit(1);

      if (!existing) {
        res.status(404).json({ error: 'Kategori tidak ditemukan.' });
        return;
      }

      const parsed = categorySchema.partial().safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Pembaruan kategori tidak valid.' });
        return;
      }

      const [updated] = await db
        .update(archiveCategories)
        .set({
          name: parsed.data.name ?? existing.name,
          description: parsed.data.description !== undefined ? parsed.data.description : existing.description,
          customFieldsSchema: parsed.data.customFieldsSchema ?? existing.customFieldsSchema,
          updatedAt: new Date(),
        })
        .where(eq(archiveCategories.id, categoryId))
        .returning();

      res.json({ category: updated });
    } catch (err) {
      console.error('Update category error:', err);
      res.status(500).json({ error: 'Gagal memperbarui kategori.' });
    }
  }
);

// Helper to enrich archive rows with explicit BT <-> SU relations via foreign keys
async function attachArchiveRelations<T extends { id: string; categoryCode: string }>(
  rows: T[]
) {
  if (rows.length === 0) return [];
  const ids = rows.map((r) => r.id);

  const rels = await db
    .select()
    .from(archiveRelations)
    .where(or(inArray(archiveRelations.bukuTanahId, ids), inArray(archiveRelations.suratUkurId, ids)));

  const linkedIds = new Set<string>();
  for (const rel of rels) {
    linkedIds.add(rel.bukuTanahId);
    linkedIds.add(rel.suratUkurId);
  }

  const linkedRows =
    linkedIds.size > 0
      ? await db
          .select({
            id: archives.id,
            kodeArsip: archives.kodeArsip,
            categoryCode: archives.categoryCode,
            desa: archives.desa,
            kecamatan: archives.kecamatan,
            namaPemegangHak: archives.namaPemegangHak,
            nomorHak: archives.nomorHak,
            nomorSuratUkur: archives.nomorSuratUkur,
            tahunSu: archives.tahunSu,
            status: archives.status,
            lokasiPenyimpanan: archives.lokasiPenyimpanan,
            rak: archives.rak,
            lemari: archives.lemari,
            nomorBoks: archives.nomorBoks,
            deletedAt: archives.deletedAt,
          })
          .from(archives)
          .where(and(inArray(archives.id, Array.from(linkedIds)), isNull(archives.deletedAt)))
      : [];

  const linkedMap = new Map(linkedRows.map((a) => [a.id, a]));

  return rows.map((row) => {
    const relatedSuratUkur = rels
      .filter((r) => r.bukuTanahId === row.id)
      .map((r) => linkedMap.get(r.suratUkurId))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    const relatedBukuTanah = rels
      .filter((r) => r.suratUkurId === row.id)
      .map((r) => linkedMap.get(r.bukuTanahId))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    return {
      ...row,
      relatedSuratUkur,
      relatedBukuTanah,
    };
  });
}

function getPgErrorCode(err: unknown): string | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const e = err as { code?: string; cause?: { code?: string } };
  return e.code || e.cause?.code;
}

function stripTrashCodeSuffix(kodeArsip: string): string {
  return kodeArsip.replace(/__DEL_[a-f0-9-]+$/i, '');
}

async function softDeleteArchives(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  rows: (typeof archives.$inferSelect)[],
  actorId: string,
  reason?: string | null
) {
  if (rows.length === 0) return;
  const now = new Date();
  const targetIds = rows.map((r) => r.id);

  await tx
    .update(archives)
    .set({
      status: 'NONAKTIF',
      deletedAt: now,
      deletedById: actorId,
      deleteReason: reason?.trim() || null,
      updatedById: actorId,
      updatedAt: now,
    })
    .where(inArray(archives.id, targetIds));
}

async function permanentlyDeleteArchives(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  rows: (typeof archives.$inferSelect)[]
) {
  if (rows.length === 0) return;
  const targetIds = rows.map((r) => r.id);

  const activeLoan = rows.filter(
    (r) => r.status === 'DIPINJAM' || r.status === 'DIPESAN'
  );
  if (activeLoan.length > 0) {
    const codes = activeLoan.slice(0, 5).map((b) => stripTrashCodeSuffix(b.kodeArsip)).join(', ');
    const err = new Error(
      `Arsip ${codes}${activeLoan.length > 5 ? ` (+${activeLoan.length - 5} lainnya)` : ''} sedang dipinjam atau dipesan sehingga tidak dapat dihapus permanen.`
    );
    (err as any).code = 'ACTIVE_LOAN';
    throw err;
  }

  // Check mandatory FK references on loan_items.archive_id and return_items.archive_id
  const [loanRefs, returnRefs] = await Promise.all([
    tx
      .select({ archiveId: loanItems.archiveId })
      .from(loanItems)
      .where(inArray(loanItems.archiveId, targetIds)),
    tx
      .select({ archiveId: returnItems.archiveId })
      .from(returnItems)
      .where(inArray(returnItems.archiveId, targetIds)),
  ]);

  const blockedIds = new Set<string>();
  for (const r of loanRefs) blockedIds.add(r.archiveId);
  for (const r of returnRefs) blockedIds.add(r.archiveId);

  if (blockedIds.size > 0) {
    const blockedCodes = rows
      .filter((r) => blockedIds.has(r.id))
      .slice(0, 5)
      .map((r) => stripTrashCodeSuffix(r.kodeArsip))
      .join(', ');
    const err = new Error(
      `Arsip ${blockedCodes}${blockedIds.size > 5 ? ` (+${blockedIds.size - 5} lainnya)` : ''} masih tercatat pada log transaksi peminjaman/pengembalian. Hapus permanen log peminjaman terkait terlebih dahulu.`
    );
    (err as any).code = 'REFERENCED_BY_LOAN';
    throw err;
  }

  // Null out optional linkedPairArchiveId references so FK does not fail
  await tx
    .update(loanItems)
    .set({ linkedPairArchiveId: null, updatedAt: new Date() })
    .where(inArray(loanItems.linkedPairArchiveId, targetIds));

  // Remove BT <-> SU relation rows
  await tx
    .delete(archiveRelations)
    .where(
      or(
        inArray(archiveRelations.bukuTanahId, targetIds),
        inArray(archiveRelations.suratUkurId, targetIds)
      )
    );

  await tx.delete(archives).where(inArray(archives.id, targetIds));
}

async function freeSoftDeletedCode(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  kodeArsip: string,
  actorId: string
) {
  const [stale] = await tx
    .select()
    .from(archives)
    .where(and(eq(archives.kodeArsip, kodeArsip), isNotNull(archives.deletedAt)))
    .limit(1);

  if (stale) {
    const releasedCode = stale.kodeArsip.includes('__DEL_')
      ? stale.kodeArsip
      : `${stale.kodeArsip}__DEL_${stale.id.slice(0, 8)}`;
    await tx
      .update(archives)
      .set({
        kodeArsip: releasedCode,
        updatedById: actorId,
        updatedAt: new Date(),
      })
      .where(eq(archives.id, stale.id));
  }
}

function extractYearFromSu(suText: string | null | undefined): number | null {
  if (!suText) return null;
  const match = suText.match(/\b(19\d{2}|20\d{2})\b/);
  return match ? Number(match[1]) : null;
}

async function ensureLinkedSuArchive(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  sourceArchive: typeof archives.$inferSelect,
  suCategory: typeof archiveCategories.$inferSelect | undefined,
  actorId: string
): Promise<{ autoCreatedSu: boolean; linked: boolean }> {
  const suNumber = sourceArchive.nomorSuratUkur?.trim();
  if (!suNumber) return { autoCreatedSu: false, linked: false };

  if (sourceArchive.categoryCode === 'SU') {
    const matchingBts = await tx
      .select({ id: archives.id })
      .from(archives)
      .where(
        and(
          eq(archives.categoryCode, 'BT'),
          ilike(archives.nomorSuratUkur, suNumber),
          ilike(archives.desa, sourceArchive.desa),
          ilike(archives.kecamatan, sourceArchive.kecamatan),
          isNull(archives.deletedAt)
        )
      );

    for (const bt of matchingBts) {
      await tx
        .insert(archiveRelations)
        .values({
          bukuTanahId: bt.id,
          suratUkurId: sourceArchive.id,
          createdById: actorId,
        })
        .onConflictDoNothing();
    }
    return { autoCreatedSu: false, linked: matchingBts.length > 0 };
  }

  const [existingSu] = await tx
    .select()
    .from(archives)
    .where(
      and(
        eq(archives.categoryCode, 'SU'),
        ilike(archives.nomorSuratUkur, suNumber),
        ilike(archives.desa, sourceArchive.desa),
        ilike(archives.kecamatan, sourceArchive.kecamatan),
        isNull(archives.deletedAt)
      )
    )
    .limit(1);

  let targetSu = existingSu;
  let autoCreatedSu = false;

  if (!targetSu && suCategory) {
    const suCode = await generateArchiveCode(tx, 'SU');
    await freeSoftDeletedCode(tx, suCode, actorId);
    const derivedTahunSu =
      sourceArchive.tahunSu ?? extractYearFromSu(suNumber) ?? sourceArchive.tahun ?? null;

    const [createdSu] = await tx
      .insert(archives)
      .values({
        kodeArsip: suCode,
        categoryId: suCategory.id,
        categoryCode: 'SU',
        desa: sourceArchive.desa,
        kecamatan: sourceArchive.kecamatan,
        namaPemegangHak: sourceArchive.namaPemegangHak || null,
        nomorHak: sourceArchive.nomorHak || null,
        nomorSuratUkur: suNumber,
        tahunSu: derivedTahunSu,
        tahun: derivedTahunSu,
        lokasiPenyimpanan: sourceArchive.lokasiPenyimpanan,
        rak: sourceArchive.rak,
        lemari: sourceArchive.lemari,
        nomorBoks: sourceArchive.nomorBoks,
        status: 'TERSEDIA',
        keterangan: `Otomatis terisi dari arsip ${sourceArchive.kodeArsip}`,
        customData: {},
        isDemo: false,
        createdById: actorId,
        updatedById: actorId,
      })
      .returning();

    targetSu = createdSu;
    autoCreatedSu = true;
  }

  let linked = false;
  if (targetSu && sourceArchive.categoryCode === 'BT') {
    await tx
      .insert(archiveRelations)
      .values({
        bukuTanahId: sourceArchive.id,
        suratUkurId: targetSu.id,
        createdById: actorId,
      })
      .onConflictDoNothing();
    linked = true;
  }

  return { autoCreatedSu, linked };
}

function buildArchiveFilters(query: Record<string, unknown>) {
  const conditions = [isNull(archives.deletedAt)];

  const search = typeof query.search === 'string' ? query.search.trim() : '';
  if (search) {
    const like = `%${search}%`;
    conditions.push(
      or(
        ilike(archives.kodeArsip, like),
        ilike(archives.desa, like),
        ilike(archives.kecamatan, like),
        ilike(archives.namaPemegangHak, like),
        ilike(archives.nomorHak, like),
        ilike(archives.nomorSuratUkur, like),
        ilike(archives.nomorBerkas, like),
        ilike(archives.namaPemohon, like)
      )!
    );
  }

  if (typeof query.categoryCode === 'string' && query.categoryCode && query.categoryCode !== 'ALL') {
    conditions.push(eq(archives.categoryCode, query.categoryCode));
  }
  if (typeof query.status === 'string' && query.status && query.status !== 'ALL') {
    conditions.push(eq(archives.status, query.status));
  }
  if (typeof query.desa === 'string' && query.desa.trim()) {
    conditions.push(ilike(archives.desa, `%${query.desa.trim()}%`));
  }
  if (typeof query.kecamatan === 'string' && query.kecamatan.trim()) {
    conditions.push(ilike(archives.kecamatan, `%${query.kecamatan.trim()}%`));
  }
  if (typeof query.nomorHak === 'string' && query.nomorHak.trim()) {
    conditions.push(ilike(archives.nomorHak, `%${query.nomorHak.trim()}%`));
  }
  if (query.isDemo === 'true') {
    conditions.push(eq(archives.isDemo, true));
  } else if (query.isDemo === 'false') {
    conditions.push(eq(archives.isDemo, false));
  }

  return and(...conditions);
}

// --- List Archives (Search, Filter, Pagination & Range) ---
router.get('/', async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    let limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
    let offset = (page - 1) * limit;

    const rawStart = req.query.rangeStart !== undefined ? Number(req.query.rangeStart) : NaN;
    const rawEnd = req.query.rangeEnd !== undefined ? Number(req.query.rangeEnd) : NaN;
    if (Number.isFinite(rawStart) && Number.isFinite(rawEnd) && rawStart >= 1 && rawEnd >= rawStart) {
      const start = Math.floor(rawStart);
      const end = Math.floor(rawEnd);
      offset = start - 1;
      limit = Math.min(100, Math.max(1, end - start + 1));
    }

    const whereClause = buildArchiveFilters(req.query as Record<string, unknown>);

    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(archives)
      .where(whereClause);

    const orderByExpr =
      req.query.sort === 'code_asc' ? asc(archives.kodeArsip) : desc(archives.createdAt);

    const rows = await db
      .select()
      .from(archives)
      .where(whereClause)
      .orderBy(orderByExpr)
      .limit(limit)
      .offset(offset);

    const enriched = await attachArchiveRelations(rows);

    res.json({
      archives: enriched,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
        rangeStart: rows.length > 0 ? offset + 1 : 0,
        rangeEnd: offset + rows.length,
      },
    });
  } catch (err) {
    console.error('List archives error:', err);
    res.status(500).json({ error: 'Gagal memuat daftar arsip.' });
  }
});

// --- Excel Template Download ---
router.get('/template/excel', async (_req, res) => {
  try {
    const { default: ExcelJS } = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Template_Arsip');
    const columns = [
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
    ];
    ws.addRow(columns);
    ws.addRow([
      'BT-2026-001',
      'BT',
      'Karanganyar',
      'Indramayu',
      'Hak Milik',
      'HM 00123',
      'SU 100/2020',
      '',
      '',
      '',
      '',
      '',
      2020,
      'Ruang Arsip Lt. 1',
      'R-01',
      'L-01',
      'BOX-01',
      'Contoh baris Buku Tanah',
    ]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', 'attachment; filename="template_import_arsip_sipar.xlsx"');
    res.send(buf);
  } catch (err) {
    console.error('Download template excel error:', err);
    res.status(500).json({ error: 'Gagal membuat template Excel arsip.' });
  }
});

// --- Export Archives Excel ---
router.get('/export/excel', async (req, res) => {
  try {
    const whereClause = buildArchiveFilters(req.query as Record<string, unknown>);
    const rows = await db
      .select()
      .from(archives)
      .where(whereClause)
      .orderBy(asc(archives.kodeArsip));

    const { default: ExcelJS } = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Database_Arsip');
    ws.addRow([
      'No',
      'Kode Arsip',
      'Kategori',
      'Desa',
      'Kecamatan',
      'Jenis Hak',
      'Nomor Hak',
      'Nomor SU',
      'Nomor Berkas',
      'Jenis Kegiatan',
      'Tahun',
      'Lokasi',
      'Rak',
      'Lemari',
      'No. Boks',
      'Status',
      'Keterangan',
    ]);

    rows.forEach((a, idx) => {
      ws.addRow([
        idx + 1,
        a.kodeArsip,
        a.categoryCode,
        a.desa,
        a.kecamatan,
        a.jenisHak || '-',
        a.nomorHak || '-',
        a.nomorSuratUkur || '-',
        a.nomorBerkas || '-',
        a.jenisKegiatan || '-',
        a.tahun || '-',
        a.lokasiPenyimpanan,
        a.rak,
        a.lemari,
        a.nomorBoks,
        a.status,
        a.keterangan || '-',
      ]);
    });

    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', 'attachment; filename="database_arsip_sipar.xlsx"');
    res.send(buf);
  } catch (err) {
    console.error('Export archives excel error:', err);
    res.status(500).json({ error: 'Gagal mengekspor Excel arsip.' });
  }
});

// --- Export Archives PDF ---
router.get('/export/pdf', async (req, res) => {
  try {
    const whereClause = buildArchiveFilters(req.query as Record<string, unknown>);
    const rows = await db
      .select()
      .from(archives)
      .where(whereClause)
      .orderBy(asc(archives.kodeArsip))
      .limit(500);

    const headers = [
      'No',
      'Kode Arsip',
      'Kategori',
      'Desa',
      'Kecamatan',
      'No. Hak',
      'No. SU',
      'Lokasi / Rak / Boks',
      'Status',
    ];
    const tableRows = rows.map((a, idx) => [
      String(idx + 1),
      a.kodeArsip,
      a.categoryCode,
      a.desa,
      a.kecamatan,
      a.nomorHak || '-',
      a.nomorSuratUkur || '-',
      `${a.lokasiPenyimpanan} / ${a.rak} / ${a.nomorBoks}`,
      a.status,
    ]);

    const [settings] = await db.select().from(officeSettings).limit(1);
    const pdfBuf = await generateReportPdfBuffer(
      'DAFTAR DATABASE ARSIP PERTANAHAN',
      `Total ${rows.length} arsip terdaftar`,
      headers,
      tableRows,
      settings?.officeName
    );

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', 'attachment; filename="daftar_arsip_sipar.pdf"');
    res.send(pdfBuf);
  } catch (err) {
    console.error('Export archives PDF error:', err);
    res.status(500).json({ error: 'Gagal mengekspor PDF arsip.' });
  }
});

// --- Import Configuration (safe runtime metadata, no secrets exposed) ---
router.get(
  '/import/config',
  requireRole('ADMIN_KANTOR', 'PETUGAS_ARSIP'),
  (_req, res) => {
    res.json(getImportRuntimeConfig());
  }
);

const importBatchRowSchema = z.object({
  rowNumber: z.number().int().min(1).max(1_000_000),
  kodeArsip: z.string().max(100).nullable().optional(),
  categoryCode: z.string().min(1).max(30),
  desa: z.string().max(150),
  kecamatan: z.string().max(150),
  namaPemegangHak: z.string().max(200).nullable().optional(),
  jenisHak: z.string().max(100).nullable().optional(),
  nomorHak: z.string().max(100).nullable().optional(),
  nomorSuratUkur: z.string().max(100).nullable().optional(),
  tahunSu: z.number().int().min(1800).max(2200).nullable().optional(),
  nomorBerkas: z.string().max(100).nullable().optional(),
  jenisKegiatan: z.string().max(150).nullable().optional(),
  tahunKegiatan: z.number().int().min(1800).max(2200).nullable().optional(),
  namaPemohon: z.string().max(200).nullable().optional(),
  tahun: z.number().int().min(1800).max(2200).nullable().optional(),
  lokasiPenyimpanan: z.string().max(200).optional().default('Ruang Arsip Utama'),
  rak: z.string().max(80).optional().default('R-01'),
  lemari: z.string().max(80).optional().default('L-01'),
  nomorBoks: z.string().max(80).optional().default('BOX-01'),
  keterangan: z.string().max(600).nullable().optional(),
});

const importBatchRequestSchema = z.object({
  importSessionId: z.string().trim().min(4).max(80).optional(),
  batchIndex: z.number().int().min(0),
  totalBatches: z.number().int().min(1).max(500),
  rows: z.array(importBatchRowSchema).min(1).max(MAX_IMPORT_BATCH_SIZE),
});

// --- Chunked Bulk Import Batch (Netlify-safe, independent transaction per batch) ---
router.post(
  '/import/batch',
  requireRole('ADMIN_KANTOR', 'PETUGAS_ARSIP'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = importBatchRequestSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          error: `Payload batch impor tidak valid (maksimal ${MAX_IMPORT_BATCH_SIZE} baris per batch).`,
          details: parsed.error.flatten(),
        });
        return;
      }

      const adapter = createImportJobAdapter();
      const result = await adapter.executeBatch({
        importSessionId: parsed.data.importSessionId,
        batchIndex: parsed.data.batchIndex,
        totalBatches: parsed.data.totalBatches,
        rows: parsed.data.rows.map((r) => ({
          ...r,
          kodeArsip: r.kodeArsip ?? null,
          namaPemegangHak: r.namaPemegangHak ?? null,
          jenisHak: r.jenisHak ?? null,
          nomorHak: r.nomorHak ?? null,
          nomorSuratUkur: r.nomorSuratUkur ?? null,
          tahunSu: r.tahunSu ?? null,
          nomorBerkas: r.nomorBerkas ?? null,
          jenisKegiatan: r.jenisKegiatan ?? null,
          tahunKegiatan: r.tahunKegiatan ?? null,
          namaPemohon: r.namaPemohon ?? null,
          tahun: r.tahun ?? null,
          keterangan: r.keterangan ?? null,
        })),
        actor: {
          id: req.user!.id,
          fullName: req.user!.fullName,
          roleCode: req.user!.roleCode,
          ipAddress: getClientIp(req),
        },
        alreadyNormalized: true,
        recordAudit: false,
      });

      res.status(result.status === 'failed' && result.insertedCount === 0 ? 422 : 200).json(result);
    } catch (err: any) {
      console.error('Import batch error:', err);
      res.status(500).json({ error: err?.message || 'Gagal memproses batch impor arsip.' });
    }
  }
);

const importFinalizeSchema = z.object({
  importSessionId: z.string().trim().min(4).max(80).optional(),
  fileName: z.string().trim().max(200).optional(),
  totalRows: z.number().int().min(0),
  totalBatches: z.number().int().min(0),
  completedBatches: z.number().int().min(0),
  failedBatches: z.number().int().min(0),
  insertedCount: z.number().int().min(0),
  skippedCount: z.number().int().min(0),
  failedCount: z.number().int().min(0),
  autoCreatedSuCount: z.number().int().min(0).default(0),
  linkedRelationCount: z.number().int().min(0).default(0),
});

// --- Finalize Import Session Audit Summary ---
router.post(
  '/import/finalize',
  requireRole('ADMIN_KANTOR', 'PETUGAS_ARSIP'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = importFinalizeSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Ringkasan impor tidak valid.' });
        return;
      }

      const summary = parsed.data;
      await recordAuditLog({
        userId: req.user!.id,
        userName: req.user!.fullName,
        userRole: req.user!.roleCode,
        action: 'ARCHIVE_IMPORT_EXCEL',
        entityType: 'archives',
        description: `Impor Excel${summary.fileName ? ` "${summary.fileName}"` : ''} selesai: ${summary.insertedCount} berhasil, ${summary.skippedCount} dilewati, ${summary.failedCount} gagal dari ${summary.totalRows} baris (${summary.completedBatches}/${summary.totalBatches} batch sukses, ${summary.autoCreatedSuCount} SU otomatis, ${summary.linkedRelationCount} relasi BT-SU).`,
        ipAddress: getClientIp(req),
        afterData: {
          importSessionId: summary.importSessionId || null,
          ...summary,
        },
      });

      res.json({ ok: true });
    } catch (err) {
      console.error('Finalize import audit error:', err);
      res.status(500).json({ error: 'Gagal mencatat ringkasan audit impor.' });
    }
  }
);

// --- Legacy Import Archives Excel (kept for backward compatibility, now chunked & bulk-inserted) ---
router.post(
  '/import/excel',
  requireRole('ADMIN_KANTOR', 'PETUGAS_ARSIP'),
  upload.single('file'),
  async (req: AuthRequest, res) => {
    try {
      if (!req.file) {
        res.status(400).json({ error: 'File Excel (.xlsx/.xls) wajib diunggah.' });
        return;
      }

      const config = getImportRuntimeConfig();
      const result = await processExcelBufferChunked(
        req.file.buffer,
        {
          id: req.user!.id,
          fullName: req.user!.fullName,
          roleCode: req.user!.roleCode,
          ipAddress: getClientIp(req),
        },
        config.recommendedBatchSize
      );

      res.status(result.importedCount > 0 ? 201 : 200).json(result);
    } catch (err: any) {
      if (getPgErrorCode(err) === '23505') {
        res.status(409).json({
          error: 'Terdapat Kode Arsip yang duplikat pada file Excel atau sudah terdaftar di database.',
        });
        return;
      }
      console.error('Import Excel error:', err);
      res.status(400).json({ error: err?.message || 'Gagal mengimpor file Excel.' });
    }
  }
);

// --- Admin-only: List Soft-Deleted Archives (Arsip Terhapus) ---
router.get(
  '/trash',
  requireRole('ADMIN_KANTOR'),
  async (req: AuthRequest, res) => {
    try {
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 20));
      const offset = (page - 1) * limit;

      const conditions = [isNotNull(archives.deletedAt)];
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      if (search) {
        const like = `%${search}%`;
        conditions.push(
          or(
            ilike(archives.kodeArsip, like),
            ilike(archives.desa, like),
            ilike(archives.kecamatan, like),
            ilike(archives.nomorHak, like),
            ilike(archives.nomorSuratUkur, like),
            ilike(archives.nomorBerkas, like)
          )!
        );
      }
      if (
        typeof req.query.categoryCode === 'string' &&
        req.query.categoryCode &&
        req.query.categoryCode !== 'ALL'
      ) {
        conditions.push(eq(archives.categoryCode, req.query.categoryCode));
      }

      const whereClause = and(...conditions);

      const [{ total }] = await db
        .select({ total: sql<number>`count(*)::int` })
        .from(archives)
        .where(whereClause);

      const rows = await db
        .select({
          id: archives.id,
          kodeArsip: archives.kodeArsip,
          categoryId: archives.categoryId,
          categoryCode: archives.categoryCode,
          desa: archives.desa,
          kecamatan: archives.kecamatan,
          namaPemegangHak: archives.namaPemegangHak,
          jenisHak: archives.jenisHak,
          nomorHak: archives.nomorHak,
          nomorSuratUkur: archives.nomorSuratUkur,
          tahunSu: archives.tahunSu,
          nomorBerkas: archives.nomorBerkas,
          jenisKegiatan: archives.jenisKegiatan,
          tahunKegiatan: archives.tahunKegiatan,
          namaPemohon: archives.namaPemohon,
          tahun: archives.tahun,
          lokasiPenyimpanan: archives.lokasiPenyimpanan,
          rak: archives.rak,
          lemari: archives.lemari,
          nomorBoks: archives.nomorBoks,
          status: archives.status,
          keterangan: archives.keterangan,
          customData: archives.customData,
          isDemo: archives.isDemo,
          deletedAt: archives.deletedAt,
          deletedById: archives.deletedById,
          deleteReason: archives.deleteReason,
          createdAt: archives.createdAt,
          updatedAt: archives.updatedAt,
          deletedByName: users.fullName,
        })
        .from(archives)
        .leftJoin(users, eq(archives.deletedById, users.id))
        .where(whereClause)
        .orderBy(desc(archives.deletedAt))
        .limit(limit)
        .offset(offset);

      res.json({
        archives: rows.map((r) => ({
          ...r,
          kodeArsip: stripTrashCodeSuffix(r.kodeArsip),
        })),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      });
    } catch (err) {
      console.error('List archive trash error:', err);
      res.status(500).json({ error: 'Gagal memuat daftar arsip terhapus.' });
    }
  }
);

// --- Archive Detail ---
router.get('/:id', async (req, res) => {
  try {
    const id = String(req.params.id);
    const [archive] = await db
      .select()
      .from(archives)
      .where(and(eq(archives.id, id), isNull(archives.deletedAt)))
      .limit(1);

    if (!archive) {
      res.status(404).json({ error: 'Arsip tidak ditemukan.' });
      return;
    }

    const [enriched] = await attachArchiveRelations([archive]);

    const history = await db
      .select({
        loanItemId: loanItems.id,
        itemStatus: loanItems.itemStatus,
        returnedAt: loanItems.returnedAt,
        returnCondition: loanItems.returnCondition,
        requestNumber: loanRequests.requestNumber,
        borrowerName: loanRequests.borrowerName,
        borrowerUnitKerja: loanRequests.borrowerUnitKerja,
        requestDate: loanRequests.requestDate,
        plannedReturnDate: loanRequests.plannedReturnDate,
        loanStatus: loanRequests.status,
      })
      .from(loanItems)
      .innerJoin(loanRequests, eq(loanItems.loanRequestId, loanRequests.id))
      .where(and(eq(loanItems.archiveId, id), isNull(loanRequests.deletedAt)))
      .orderBy(desc(loanRequests.requestDate))
      .limit(20);

    res.json({ archive: enriched, loanHistory: history });
  } catch (err) {
    console.error('Archive detail error:', err);
    res.status(500).json({ error: 'Gagal memuat detail arsip.' });
  }
});

const archiveInputSchema = z.object({
  kodeArsip: z.string().trim().max(60).optional(),
  categoryCode: z.string().trim().min(1).max(30),
  desa: z.string().trim().min(1).max(100),
  kecamatan: z.string().trim().min(1).max(100),
  namaPemegangHak: z.string().trim().max(150).nullable().optional(),
  jenisHak: z.string().trim().max(60).nullable().optional(),
  nomorHak: z.string().trim().max(60).nullable().optional(),
  nomorSuratUkur: z.string().trim().max(60).nullable().optional(),
  tahunSu: z.number().int().nullable().optional(),
  nomorBerkas: z.string().trim().max(60).nullable().optional(),
  jenisKegiatan: z.string().trim().max(120).nullable().optional(),
  tahunKegiatan: z.number().int().nullable().optional(),
  namaPemohon: z.string().trim().max(150).nullable().optional(),
  tahun: z.number().int().nullable().optional(),
  lokasiPenyimpanan: z.string().trim().min(1).max(150),
  rak: z.string().trim().min(1).max(50),
  lemari: z.string().trim().min(1).max(50),
  nomorBoks: z.string().trim().min(1).max(50),
  keterangan: z.string().trim().max(500).nullable().optional(),
  customData: z.record(z.string(), z.union([z.string(), z.number(), z.null()])).optional(),
  linkedArchiveId: z.string().uuid().nullable().optional(), // Optional link to SU (for BT) or BT (for SU)
});

// --- Create Archive ---
router.post(
  '/',
  requireRole('ADMIN_KANTOR', 'PETUGAS_ARSIP'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = archiveInputSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Data arsip tidak valid.', details: parsed.error.flatten() });
        return;
      }

      const data = parsed.data;
      const [category] = await db
        .select()
        .from(archiveCategories)
        .where(eq(archiveCategories.code, data.categoryCode.toUpperCase()))
        .limit(1);

      if (!category) {
        res.status(400).json({ error: 'Kategori arsip tidak ditemukan.' });
        return;
      }

      const created = await db.transaction(async (tx) => {
        const kodeArsip =
          data.kodeArsip && data.kodeArsip.length > 0
            ? data.kodeArsip
            : await generateArchiveCode(tx, category.code);
        await freeSoftDeletedCode(tx, kodeArsip, req.user!.id);

        const [inserted] = await tx
          .insert(archives)
          .values({
            kodeArsip,
            categoryId: category.id,
            categoryCode: category.code,
            desa: data.desa,
            kecamatan: data.kecamatan,
            namaPemegangHak: data.namaPemegangHak || null,
            jenisHak: data.jenisHak || null,
            nomorHak: data.nomorHak || null,
            nomorSuratUkur: data.nomorSuratUkur || null,
            tahunSu: data.tahunSu ?? null,
            nomorBerkas: data.nomorBerkas || null,
            jenisKegiatan: data.jenisKegiatan || null,
            tahunKegiatan: data.tahunKegiatan ?? null,
            namaPemohon: data.namaPemohon || null,
            tahun: data.tahun ?? null,
            lokasiPenyimpanan: data.lokasiPenyimpanan,
            rak: data.rak,
            lemari: data.lemari,
            nomorBoks: data.nomorBoks,
            status: 'TERSEDIA',
            keterangan: data.keterangan || null,
            customData: data.customData || {},
            isDemo: false,
            createdById: req.user!.id,
            updatedById: req.user!.id,
          })
          .returning();

        // Explicit FK Relation Linking between BT and SU (or auto-create/link SU when nomorSuratUkur is provided)
        if (data.linkedArchiveId) {
          const [target] = await tx
            .select()
            .from(archives)
            .where(and(eq(archives.id, data.linkedArchiveId), isNull(archives.deletedAt)))
            .limit(1);

          if (target) {
            if (category.code === 'BT' && target.categoryCode === 'SU') {
              await tx
                .insert(archiveRelations)
                .values({
                  bukuTanahId: inserted.id,
                  suratUkurId: target.id,
                  createdById: req.user!.id,
                })
                .onConflictDoNothing();
            } else if (category.code === 'SU' && target.categoryCode === 'BT') {
              await tx
                .insert(archiveRelations)
                .values({
                  bukuTanahId: target.id,
                  suratUkurId: inserted.id,
                  createdById: req.user!.id,
                })
                .onConflictDoNothing();
            }
          }
        } else if (inserted.nomorSuratUkur) {
          const [suCat] = await tx
            .select()
            .from(archiveCategories)
            .where(eq(archiveCategories.code, 'SU'))
            .limit(1);
          await ensureLinkedSuArchive(tx, inserted, suCat, req.user!.id);
        }

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'ARCHIVE_CREATE',
            entityType: 'archives',
            entityId: inserted.id,
            description: `Menambahkan arsip ${inserted.categoryCode} (${inserted.kodeArsip}).`,
            ipAddress: getClientIp(req),
            afterData: {
              kodeArsip: inserted.kodeArsip,
              categoryCode: inserted.categoryCode,
              desa: inserted.desa,
              kecamatan: inserted.kecamatan,
              linkedArchiveId: data.linkedArchiveId || null,
            },
          },
          tx
        );

        return inserted;
      });

      const [enriched] = await attachArchiveRelations([created]);
      res.status(201).json({ archive: enriched });
    } catch (err: any) {
      if (getPgErrorCode(err) === '23505') {
        res.status(409).json({ error: 'Kode Arsip sudah digunakan.' });
        return;
      }
      console.error('Create archive error:', err);
      res.status(500).json({ error: 'Gagal menyimpan data arsip.' });
    }
  }
);

// --- Update Archive ---
router.patch(
  '/:id',
  requireRole('ADMIN_KANTOR', 'PETUGAS_ARSIP'),
  async (req: AuthRequest, res) => {
    try {
      const archiveId = String(req.params.id);
      const parsed = archiveInputSchema.partial().safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Data pembaruan arsip tidak valid.' });
        return;
      }

      const data = parsed.data;

      const updated = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(archives)
          .where(and(eq(archives.id, archiveId), isNull(archives.deletedAt)))
          .limit(1);

        if (!existing) {
          throw new Error('NOT_FOUND');
        }

        const [row] = await tx
          .update(archives)
          .set({
            kodeArsip: data.kodeArsip ?? existing.kodeArsip,
            desa: data.desa ?? existing.desa,
            kecamatan: data.kecamatan ?? existing.kecamatan,
            namaPemegangHak:
              data.namaPemegangHak !== undefined ? data.namaPemegangHak : existing.namaPemegangHak,
            jenisHak: data.jenisHak !== undefined ? data.jenisHak : existing.jenisHak,
            nomorHak: data.nomorHak !== undefined ? data.nomorHak : existing.nomorHak,
            nomorSuratUkur:
              data.nomorSuratUkur !== undefined ? data.nomorSuratUkur : existing.nomorSuratUkur,
            tahunSu: data.tahunSu !== undefined ? data.tahunSu : existing.tahunSu,
            nomorBerkas: data.nomorBerkas !== undefined ? data.nomorBerkas : existing.nomorBerkas,
            jenisKegiatan:
              data.jenisKegiatan !== undefined ? data.jenisKegiatan : existing.jenisKegiatan,
            tahunKegiatan:
              data.tahunKegiatan !== undefined ? data.tahunKegiatan : existing.tahunKegiatan,
            namaPemohon: data.namaPemohon !== undefined ? data.namaPemohon : existing.namaPemohon,
            tahun: data.tahun !== undefined ? data.tahun : existing.tahun,
            lokasiPenyimpanan: data.lokasiPenyimpanan ?? existing.lokasiPenyimpanan,
            rak: data.rak ?? existing.rak,
            lemari: data.lemari ?? existing.lemari,
            nomorBoks: data.nomorBoks ?? existing.nomorBoks,
            keterangan: data.keterangan !== undefined ? data.keterangan : existing.keterangan,
            customData: data.customData ?? existing.customData,
            updatedById: req.user!.id,
            updatedAt: new Date(),
          })
          .where(eq(archives.id, archiveId))
          .returning();

        if (data.linkedArchiveId !== undefined) {
          if (existing.categoryCode === 'BT') {
            await tx
              .delete(archiveRelations)
              .where(eq(archiveRelations.bukuTanahId, existing.id));
            if (data.linkedArchiveId) {
              await tx
                .insert(archiveRelations)
                .values({
                  bukuTanahId: existing.id,
                  suratUkurId: data.linkedArchiveId,
                  createdById: req.user!.id,
                })
                .onConflictDoNothing();
            } else if (row.nomorSuratUkur) {
              const [suCat] = await tx
                .select()
                .from(archiveCategories)
                .where(eq(archiveCategories.code, 'SU'))
                .limit(1);
              await ensureLinkedSuArchive(tx, row, suCat, req.user!.id);
            }
          } else if (existing.categoryCode === 'SU') {
            await tx
              .delete(archiveRelations)
              .where(eq(archiveRelations.suratUkurId, existing.id));
            if (data.linkedArchiveId) {
              await tx
                .insert(archiveRelations)
                .values({
                  bukuTanahId: data.linkedArchiveId,
                  suratUkurId: existing.id,
                  createdById: req.user!.id,
                })
                .onConflictDoNothing();
            }
          }
        } else if (row.categoryCode === 'BT' && row.nomorSuratUkur) {
          const existingRels = await tx
            .select()
            .from(archiveRelations)
            .where(eq(archiveRelations.bukuTanahId, row.id))
            .limit(1);
          if (existingRels.length === 0) {
            const [suCat] = await tx
              .select()
              .from(archiveCategories)
              .where(eq(archiveCategories.code, 'SU'))
              .limit(1);
            await ensureLinkedSuArchive(tx, row, suCat, req.user!.id);
          }
        }

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'ARCHIVE_UPDATE',
            entityType: 'archives',
            entityId: row.id,
            description: `Memperbarui data arsip ${row.kodeArsip}.`,
            ipAddress: getClientIp(req),
            beforeData: {
              desa: existing.desa,
              kecamatan: existing.kecamatan,
              namaPemegangHak: existing.namaPemegangHak,
              nomorHak: existing.nomorHak,
              nomorSuratUkur: existing.nomorSuratUkur,
              lokasiPenyimpanan: existing.lokasiPenyimpanan,
            },
            afterData: {
              desa: row.desa,
              kecamatan: row.kecamatan,
              namaPemegangHak: row.namaPemegangHak,
              nomorHak: row.nomorHak,
              nomorSuratUkur: row.nomorSuratUkur,
              lokasiPenyimpanan: row.lokasiPenyimpanan,
            },
          },
          tx
        );

        return row;
      });

      const [enriched] = await attachArchiveRelations([updated]);
      res.json({ archive: enriched });
    } catch (err: any) {
      if (err?.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Arsip tidak ditemukan.' });
        return;
      }
      if (getPgErrorCode(err) === '23505') {
        res.status(409).json({ error: 'Kode Arsip sudah digunakan oleh arsip lain.' });
        return;
      }
      console.error('Update archive error:', err);
      res.status(500).json({ error: 'Gagal memperbarui data arsip.' });
    }
  }
);

const bulkIdsSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(500),
  reason: z.string().trim().max(300).optional(),
});

// --- Admin-only: Bulk Soft-Delete Archives (moves to Arsip Terhapus) ---
router.post(
  '/bulk-delete',
  requireRole('ADMIN_KANTOR'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = bulkIdsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Pilih minimal satu arsip yang valid untuk dihapus.' });
        return;
      }

      const uniqueIds = Array.from(new Set(parsed.data.ids));
      const reason = parsed.data.reason || null;

      const result = await db.transaction(async (tx) => {
        const existingRows = await tx
          .select()
          .from(archives)
          .where(and(inArray(archives.id, uniqueIds), isNull(archives.deletedAt)));

        if (existingRows.length === 0) {
          throw new Error('NOT_FOUND');
        }

        const blocked = existingRows.filter(
          (r) => r.status === 'DIPINJAM' || r.status === 'DIPESAN'
        );
        if (blocked.length > 0) {
          const codes = blocked.slice(0, 5).map((b) => b.kodeArsip).join(', ');
          const err = new Error(
            `Arsip ${codes}${blocked.length > 5 ? ` (+${blocked.length - 5} lainnya)` : ''} sedang dipinjam atau dipesan sehingga tidak dapat dihapus.`
          );
          (err as any).code = 'ACTIVE_LOAN';
          throw err;
        }

        await softDeleteArchives(tx, existingRows, req.user!.id, reason);

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'ARCHIVE_BULK_DELETE',
            entityType: 'archives',
            description: `Menghapus ${existingRows.length} arsip secara massal ke menu Arsip Terhapus.${reason ? ` Alasan: ${reason}` : ''}`,
            ipAddress: getClientIp(req),
            afterData: {
              deletedCount: existingRows.length,
              reason,
              kodeArsipSample: existingRows.slice(0, 50).map((r) => r.kodeArsip),
            },
          },
          tx
        );

        return { deletedCount: existingRows.length };
      });

      res.json({ success: true, ...result });
    } catch (err: any) {
      if (err?.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Arsip terpilih tidak ditemukan atau sudah dihapus.' });
        return;
      }
      if (err?.code === 'ACTIVE_LOAN') {
        res.status(409).json({ error: err.message });
        return;
      }
      console.error('Bulk delete archive error:', err);
      res.status(500).json({ error: 'Gagal menghapus data arsip terpilih.' });
    }
  }
);

// --- Admin-only: Bulk Restore Soft-Deleted Archives ---
router.post(
  '/bulk-restore',
  requireRole('ADMIN_KANTOR'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = bulkIdsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Pilih minimal satu arsip untuk dipulihkan.' });
        return;
      }

      const uniqueIds = Array.from(new Set(parsed.data.ids));
      const result = await db.transaction(async (tx) => {
        const trashedRows = await tx
          .select()
          .from(archives)
          .where(and(inArray(archives.id, uniqueIds), isNotNull(archives.deletedAt)));

        if (trashedRows.length === 0) {
          throw new Error('NOT_FOUND');
        }

        const now = new Date();
        const seenCodes = new Set<string>();
        const restoredCodes: string[] = [];

        for (const row of trashedRows) {
          const targetCode = stripTrashCodeSuffix(row.kodeArsip);
          if (seenCodes.has(targetCode)) {
            const err = new Error(
              `Terdapat kode arsip duplikat (${targetCode}) dalam pilihan pemulihan.`
            );
            (err as any).code = 'CODE_CONFLICT';
            throw err;
          }
          seenCodes.add(targetCode);

          const [conflict] = await tx
            .select({ id: archives.id, deletedAt: archives.deletedAt })
            .from(archives)
            .where(and(eq(archives.kodeArsip, targetCode), ne(archives.id, row.id)))
            .limit(1);

          if (conflict) {
            const err = new Error(
              conflict.deletedAt
                ? `Kode arsip ${targetCode} juga dimiliki oleh data terhapus lain.`
                : `Kode arsip ${targetCode} sudah digunakan oleh arsip aktif lain.`
            );
            (err as any).code = 'CODE_CONFLICT';
            throw err;
          }

          await tx
            .update(archives)
            .set({
              kodeArsip: targetCode,
              status: 'TERSEDIA',
              deletedAt: null,
              deletedById: null,
              deleteReason: null,
              updatedById: req.user!.id,
              updatedAt: now,
            })
            .where(eq(archives.id, row.id));

          restoredCodes.push(targetCode);
        }

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'ARCHIVE_BULK_RESTORE',
            entityType: 'archives',
            description: `Memulihkan ${trashedRows.length} arsip dari Arsip Terhapus.`,
            ipAddress: getClientIp(req),
            afterData: {
              restoredCount: trashedRows.length,
              kodeArsipSample: restoredCodes.slice(0, 50),
            },
          },
          tx
        );

        return { restoredCount: trashedRows.length };
      });

      res.json({ success: true, ...result });
    } catch (err: any) {
      if (err?.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Arsip terhapus tidak ditemukan.' });
        return;
      }
      if (err?.code === 'CODE_CONFLICT') {
        res.status(409).json({ error: err.message });
        return;
      }
      console.error('Bulk restore archive error:', err);
      res.status(500).json({ error: 'Gagal memulihkan arsip terpilih.' });
    }
  }
);

// --- Admin-only: Bulk Permanent Delete Archives ---
router.post(
  '/bulk-permanent-delete',
  requireRole('ADMIN_KANTOR'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = bulkIdsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Pilih minimal satu arsip terhapus yang valid.' });
        return;
      }

      const uniqueIds = Array.from(new Set(parsed.data.ids));
      const result = await db.transaction(async (tx) => {
        const trashedRows = await tx
          .select()
          .from(archives)
          .where(and(inArray(archives.id, uniqueIds), isNotNull(archives.deletedAt)));

        if (trashedRows.length === 0) {
          throw new Error('NOT_FOUND');
        }

        await permanentlyDeleteArchives(tx, trashedRows);

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'ARCHIVE_BULK_PERMANENT_DELETE',
            entityType: 'archives',
            description: `Menghapus permanen ${trashedRows.length} arsip dari database.`,
            ipAddress: getClientIp(req),
            beforeData: {
              purgedCount: trashedRows.length,
              kodeArsipSample: trashedRows
                .slice(0, 50)
                .map((r) => stripTrashCodeSuffix(r.kodeArsip)),
            },
          },
          tx
        );

        return { purgedCount: trashedRows.length };
      });

      res.json({ success: true, ...result });
    } catch (err: any) {
      if (err?.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Arsip terhapus tidak ditemukan.' });
        return;
      }
      if (err?.code === 'ACTIVE_LOAN' || err?.code === 'REFERENCED_BY_LOAN') {
        res.status(409).json({ error: err.message });
        return;
      }
      console.error('Bulk permanent delete archive error:', err);
      res.status(500).json({ error: 'Gagal menghapus arsip secara permanen.' });
    }
  }
);

// --- Admin-only: Soft-Delete Single Archive ---
router.delete(
  '/:id',
  requireRole('ADMIN_KANTOR'),
  async (req: AuthRequest, res) => {
    try {
      const archiveId = String(req.params.id);
      const reason =
        typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : null;

      await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(archives)
          .where(and(eq(archives.id, archiveId), isNull(archives.deletedAt)))
          .limit(1);

        if (!existing) {
          throw new Error('NOT_FOUND');
        }

        if (existing.status === 'DIPINJAM' || existing.status === 'DIPESAN') {
          throw new Error('ACTIVE_LOAN');
        }

        await softDeleteArchives(tx, [existing], req.user!.id, reason);

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'ARCHIVE_DELETE',
            entityType: 'archives',
            entityId: archiveId,
            description: `Menghapus arsip ${existing.kodeArsip} ke menu Arsip Terhapus.${reason ? ` Alasan: ${reason}` : ''}`,
            ipAddress: getClientIp(req),
            beforeData: { kodeArsip: existing.kodeArsip, status: existing.status },
            afterData: { status: 'NONAKTIF', reason },
          },
          tx
        );
      });

      res.json({ success: true });
    } catch (err: any) {
      if (err?.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Arsip tidak ditemukan.' });
        return;
      }
      if (err?.message === 'ACTIVE_LOAN') {
        res.status(409).json({
          error: 'Arsip sedang dalam peminjaman aktif atau dipesan, tidak dapat dihapus.',
        });
        return;
      }
      console.error('Delete archive error:', err);
      res.status(500).json({ error: 'Gagal menghapus arsip.' });
    }
  }
);

// --- Admin-only: Restore Single Soft-Deleted Archive ---
router.post(
  '/:id/restore',
  requireRole('ADMIN_KANTOR'),
  async (req: AuthRequest, res) => {
    try {
      const archiveId = String(req.params.id);
      const restored = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(archives)
          .where(and(eq(archives.id, archiveId), isNotNull(archives.deletedAt)))
          .limit(1);

        if (!existing) {
          throw new Error('NOT_FOUND');
        }

        const targetCode = stripTrashCodeSuffix(existing.kodeArsip);
        const [conflict] = await tx
          .select({ id: archives.id, deletedAt: archives.deletedAt })
          .from(archives)
          .where(and(eq(archives.kodeArsip, targetCode), ne(archives.id, archiveId)))
          .limit(1);

        if (conflict) {
          const err = new Error(
            conflict.deletedAt
              ? `Kode arsip ${targetCode} juga dimiliki oleh data terhapus lain.`
              : `Kode arsip ${targetCode} sudah digunakan oleh arsip aktif lain.`
          );
          (err as any).code = 'CODE_CONFLICT';
          throw err;
        }

        const [row] = await tx
          .update(archives)
          .set({
            kodeArsip: targetCode,
            status: 'TERSEDIA',
            deletedAt: null,
            deletedById: null,
            deleteReason: null,
            updatedById: req.user!.id,
            updatedAt: new Date(),
          })
          .where(eq(archives.id, archiveId))
          .returning();

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'ARCHIVE_RESTORE',
            entityType: 'archives',
            entityId: archiveId,
            description: `Memulihkan arsip ${targetCode} dari Arsip Terhapus.`,
            ipAddress: getClientIp(req),
            beforeData: {
              kodeArsip: existing.kodeArsip,
              deletedAt: existing.deletedAt,
              deleteReason: existing.deleteReason,
            },
            afterData: { kodeArsip: targetCode, status: 'TERSEDIA' },
          },
          tx
        );

        return row;
      });

      res.json({ success: true, archive: restored });
    } catch (err: any) {
      if (err?.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Arsip terhapus tidak ditemukan.' });
        return;
      }
      if (err?.code === 'CODE_CONFLICT') {
        res.status(409).json({ error: err.message });
        return;
      }
      console.error('Restore archive error:', err);
      res.status(500).json({ error: 'Gagal memulihkan arsip.' });
    }
  }
);

// --- Admin-only: Permanently Delete Single Archive ---
router.delete(
  '/:id/permanent',
  requireRole('ADMIN_KANTOR'),
  async (req: AuthRequest, res) => {
    try {
      const archiveId = String(req.params.id);
      await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(archives)
          .where(and(eq(archives.id, archiveId), isNotNull(archives.deletedAt)))
          .limit(1);

        if (!existing) {
          throw new Error('NOT_FOUND');
        }

        await permanentlyDeleteArchives(tx, [existing]);

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'ARCHIVE_PERMANENT_DELETE',
            entityType: 'archives',
            entityId: archiveId,
            description: `Menghapus permanen arsip ${stripTrashCodeSuffix(existing.kodeArsip)} dari database.`,
            ipAddress: getClientIp(req),
            beforeData: {
              kodeArsip: stripTrashCodeSuffix(existing.kodeArsip),
              categoryCode: existing.categoryCode,
              desa: existing.desa,
              kecamatan: existing.kecamatan,
            },
          },
          tx
        );
      });

      res.json({ success: true });
    } catch (err: any) {
      if (err?.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Arsip terhapus tidak ditemukan.' });
        return;
      }
      if (err?.code === 'ACTIVE_LOAN' || err?.code === 'REFERENCED_BY_LOAN') {
        res.status(409).json({ error: err.message });
        return;
      }
      console.error('Permanent delete archive error:', err);
      res.status(500).json({ error: 'Gagal menghapus arsip secara permanen.' });
    }
  }
);

export default router;
