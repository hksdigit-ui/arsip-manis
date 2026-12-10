import { Router } from 'express';
import {
  and,
  desc,
  eq,
  gte,
  ilike,
  inArray,
  isNull,
  lte,
  sql,
} from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  archives,
  auditLogs,
  loanItems,
  loanRequests,
  officeSettings,
  returnItems,
  returnTransactions,
} from '../../db/schema.ts';
import { AuthRequest, requireAuth, requireRole } from '../auth.ts';
import { generateReportPdfBuffer } from '../pdfService.ts';

const router = Router();
router.use(requireAuth);
router.use(requireRole('ADMIN_KANTOR', 'PETUGAS_ARSIP'));

type ReportType =
  | 'ALL_LOANS'
  | 'BT_LOANS'
  | 'SU_LOANS'
  | 'WARKAH_LOANS'
  | 'CUSTOM_LOANS'
  | 'RETURNS'
  | 'OVERDUE'
  | 'USER_ACTIVITY'
  | 'AVAILABILITY_STATS';

async function buildReportData(query: Record<string, unknown>) {
  const reportType = (String(query.type || 'ALL_LOANS') as ReportType) || 'ALL_LOANS';
  const startDateStr = typeof query.startDate === 'string' ? query.startDate : '';
  const endDateStr = typeof query.endDate === 'string' ? query.endDate : '';
  const month = query.month ? Number(query.month) : null;
  const year = query.year ? Number(query.year) : null;
  const borrowerId = typeof query.borrowerId === 'string' ? query.borrowerId : '';
  const desa = typeof query.desa === 'string' ? query.desa.trim() : '';
  const kecamatan = typeof query.kecamatan === 'string' ? query.kecamatan.trim() : '';
  const status = typeof query.status === 'string' ? query.status : '';
  const categoryCodeFilter = typeof query.categoryCode === 'string' ? query.categoryCode : '';

  if (reportType === 'AVAILABILITY_STATS') {
    const conds = [isNull(archives.deletedAt)];
    if (desa) conds.push(ilike(archives.desa, `%${desa}%`));
    if (kecamatan) conds.push(ilike(archives.kecamatan, `%${kecamatan}%`));
    if (categoryCodeFilter && categoryCodeFilter !== 'ALL') {
      conds.push(eq(archives.categoryCode, categoryCodeFilter));
    }

    const rows = await db
      .select({
        categoryCode: archives.categoryCode,
        status: archives.status,
        desa: archives.desa,
        kecamatan: archives.kecamatan,
        count: sql<number>`count(*)::int`,
      })
      .from(archives)
      .where(and(...conds))
      .groupBy(archives.categoryCode, archives.status, archives.desa, archives.kecamatan);

    return {
      title: 'LAPORAN STATISTIK KETERSEDIAAN ARSIP',
      headers: ['Kategori', 'Desa', 'Kecamatan', 'Status Arsip', 'Jumlah'],
      rows: rows.map((r) => [
        r.categoryCode,
        r.desa,
        r.kecamatan,
        r.status,
        String(r.count),
      ]),
    };
  }

  if (reportType === 'USER_ACTIVITY') {
    const conds = [];
    if (startDateStr) conds.push(gte(auditLogs.createdAt, new Date(startDateStr)));
    if (endDateStr) {
      const endD = new Date(endDateStr);
      endD.setHours(23, 59, 59, 999);
      conds.push(lte(auditLogs.createdAt, endD));
    }
    if (borrowerId && borrowerId !== 'ALL') {
      conds.push(eq(auditLogs.userId, borrowerId));
    }

    const logs = await db
      .select()
      .from(auditLogs)
      .where(conds.length ? and(...conds) : undefined)
      .orderBy(desc(auditLogs.createdAt))
      .limit(500);

    return {
      title: 'LAPORAN AKTIVITAS PENGGUNA',
      headers: ['Waktu', 'Pengguna', 'Role', 'Aktivitas', 'Entitas', 'Deskripsi', 'IP'],
      rows: logs.map((l) => [
        new Date(l.createdAt).toLocaleString('id-ID'),
        l.userName,
        l.userRole || '-',
        l.action,
        l.entityType,
        l.description,
        l.ipAddress || '-',
      ]),
    };
  }

  if (reportType === 'RETURNS') {
    const conds = [isNull(loanRequests.deletedAt)];
    if (startDateStr) conds.push(gte(returnTransactions.returnDate, new Date(startDateStr)));
    if (endDateStr) {
      const endD = new Date(endDateStr);
      endD.setHours(23, 59, 59, 999);
      conds.push(lte(returnTransactions.returnDate, endD));
    }

    const retRows = await db
      .select({
        returnNumber: returnTransactions.returnNumber,
        returnDate: returnTransactions.returnDate,
        status: returnTransactions.status,
        requestNumber: loanRequests.requestNumber,
        borrowerName: loanRequests.borrowerName,
        kodeArsip: loanItems.snapshotKodeArsip,
        kategori: loanItems.snapshotCategoryCode,
        desa: loanItems.snapshotDesa,
        kecamatan: loanItems.snapshotKecamatan,
        condition: returnItems.condition,
        completeness: returnItems.completeness,
        notes: returnItems.notes,
      })
      .from(returnItems)
      .innerJoin(
        returnTransactions,
        eq(returnItems.returnTransactionId, returnTransactions.id)
      )
      .innerJoin(loanItems, eq(returnItems.loanItemId, loanItems.id))
      .innerJoin(loanRequests, eq(returnTransactions.loanRequestId, loanRequests.id))
      .where(and(...conds))
      .orderBy(desc(returnTransactions.returnDate))
      .limit(500);

    return {
      title: 'LAPORAN PENGEMBALIAN ARSIP',
      headers: [
        'No. Pengembalian',
        'No. Permohonan',
        'Peminjam',
        'Kode Arsip',
        'Kategori',
        'Desa/Kecamatan',
        'Tanggal',
        'Kondisi',
        'Kelengkapan',
        'Status',
      ],
      rows: retRows.map((r) => [
        r.returnNumber,
        r.requestNumber,
        r.borrowerName,
        r.kodeArsip,
        r.kategori,
        `${r.desa} / ${r.kecamatan}`,
        new Date(r.returnDate).toLocaleDateString('id-ID'),
        r.condition,
        r.completeness,
        r.status,
      ]),
    };
  }

  // Loan-based reports: ALL_LOANS, BT_LOANS, SU_LOANS, WARKAH_LOANS, CUSTOM_LOANS, OVERDUE
  const conds = [
    isNull(loanRequests.deletedAt),
    sql`${loanRequests.status} NOT IN ('DRAFT', 'DIBATALKAN')`,
  ];

  if (startDateStr) conds.push(gte(loanRequests.requestDate, new Date(startDateStr)));
  if (endDateStr) {
    const endD = new Date(endDateStr);
    endD.setHours(23, 59, 59, 999);
    conds.push(lte(loanRequests.requestDate, endD));
  }
  if (month && Number.isFinite(month)) {
    conds.push(sql`EXTRACT(MONTH FROM ${loanRequests.requestDate}) = ${month}`);
  }
  if (year && Number.isFinite(year)) {
    conds.push(sql`EXTRACT(YEAR FROM ${loanRequests.requestDate}) = ${year}`);
  }
  if (borrowerId && borrowerId !== 'ALL') {
    conds.push(eq(loanRequests.borrowerId, borrowerId));
  }
  if (status && status !== 'ALL') {
    conds.push(eq(loanRequests.status, status));
  }
  if (desa) conds.push(ilike(loanItems.snapshotDesa, `%${desa}%`));
  if (kecamatan) conds.push(ilike(loanItems.snapshotKecamatan, `%${kecamatan}%`));

  if (reportType === 'BT_LOANS') {
    conds.push(eq(loanItems.snapshotCategoryCode, 'BT'));
  } else if (reportType === 'SU_LOANS') {
    conds.push(eq(loanItems.snapshotCategoryCode, 'SU'));
  } else if (reportType === 'WARKAH_LOANS') {
    conds.push(eq(loanItems.snapshotCategoryCode, 'WARKAH'));
  } else if (reportType === 'CUSTOM_LOANS') {
    conds.push(sql`${loanItems.snapshotCategoryCode} NOT IN ('BT', 'SU', 'WARKAH')`);
  } else if (categoryCodeFilter && categoryCodeFilter !== 'ALL') {
    conds.push(eq(loanItems.snapshotCategoryCode, categoryCodeFilter));
  }

  if (reportType === 'OVERDUE') {
    conds.push(inArray(loanRequests.status, ['SEDANG_DIPINJAM', 'MENUNGGU_PENGEMBALIAN']));
    conds.push(sql`${loanRequests.plannedReturnDate} < NOW()`);
    conds.push(sql`${loanItems.itemStatus} != 'DIKEMBALIKAN'`);
  }

  const loanRows = await db
    .select({
      requestNumber: loanRequests.requestNumber,
      requestDate: loanRequests.requestDate,
      plannedReturnDate: loanRequests.plannedReturnDate,
      borrowerName: loanRequests.borrowerName,
      borrowerUnitKerja: loanRequests.borrowerUnitKerja,
      loanStatus: loanRequests.status,
      kodeArsip: loanItems.snapshotKodeArsip,
      kategori: loanItems.snapshotCategoryCode,
      desa: loanItems.snapshotDesa,
      kecamatan: loanItems.snapshotKecamatan,
      pemegangHak: loanItems.snapshotPemegangHak,
      nomorHak: loanItems.snapshotNomorHak,
      itemStatus: loanItems.itemStatus,
    })
    .from(loanItems)
    .innerJoin(loanRequests, eq(loanItems.loanRequestId, loanRequests.id))
    .where(and(...conds))
    .orderBy(desc(loanRequests.requestDate))
    .limit(500);

  const titles: Record<string, string> = {
    ALL_LOANS: 'LAPORAN SELURUH PEMINJAMAN ARSIP',
    BT_LOANS: 'LAPORAN PEMINJAMAN BUKU TANAH (BT)',
    SU_LOANS: 'LAPORAN PEMINJAMAN SURAT UKUR (SU)',
    WARKAH_LOANS: 'LAPORAN PEMINJAMAN WARKAH',
    CUSTOM_LOANS: 'LAPORAN PEMINJAMAN ARSIP KATEGORI LAINNYA',
    OVERDUE: 'LAPORAN ARSIP TERLAMBAT DIKEMBALIKAN',
  };

  return {
    title: titles[reportType] || 'LAPORAN PEMINJAMAN ARSIP',
    headers: [
      'No. Permohonan',
      'Tgl Pengajuan',
      'Rencana Kembali',
      'Peminjam',
      'Unit Kerja',
      'Kode Arsip',
      'Kategori',
      'Desa / Kec.',
      'Status Item',
      'Status Transaksi',
    ],
    rows: loanRows.map((r) => [
      r.requestNumber,
      new Date(r.requestDate).toLocaleDateString('id-ID'),
      new Date(r.plannedReturnDate).toLocaleDateString('id-ID'),
      r.borrowerName,
      r.borrowerUnitKerja,
      r.kodeArsip,
      r.kategori,
      `${r.desa} / ${r.kecamatan}`,
      r.itemStatus,
      r.loanStatus,
    ]),
  };
}

router.get('/', async (req: AuthRequest, res) => {
  try {
    const data = await buildReportData(req.query as Record<string, unknown>);
    res.json(data);
  } catch (err) {
    console.error('Report query error:', err);
    res.status(500).json({ error: 'Gagal memuat laporan.' });
  }
});

router.get('/export/excel', async (req: AuthRequest, res) => {
  try {
    const { title, headers, rows } = await buildReportData(
      req.query as Record<string, unknown>
    );

    const { default: ExcelJS } = await import('exceljs');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Laporan');
    ws.addRow(headers);
    for (const row of rows) {
      ws.addRow(row);
    }
    const buf = Buffer.from(await wb.xlsx.writeBuffer());

    const safeFile = title.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${safeFile}.xlsx"`);
    res.send(buf);
  } catch (err) {
    console.error('Report Excel export error:', err);
    res.status(500).json({ error: 'Gagal mengekspor laporan Excel.' });
  }
});

router.get('/export/pdf', async (req: AuthRequest, res) => {
  try {
    const { title, headers, rows } = await buildReportData(
      req.query as Record<string, unknown>
    );

    const [settings] = await db.select().from(officeSettings).limit(1);
    const pdfBuf = await generateReportPdfBuffer(
      title,
      `Total ${rows.length} baris data`,
      headers,
      rows,
      settings?.officeName
    );

    const safeFile = title.toLowerCase().replace(/[^a-z0-9]+/g, '_');
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFile}.pdf"`);
    res.send(pdfBuf);
  } catch (err) {
    console.error('Report PDF export error:', err);
    res.status(500).json({ error: 'Gagal mengekspor laporan PDF.' });
  }
});

export default router;
