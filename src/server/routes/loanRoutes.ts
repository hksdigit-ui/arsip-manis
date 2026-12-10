import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { Router } from 'express';
import { and, desc, eq, ilike, inArray, isNotNull, isNull, like, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  archiveCategories,
  archives,
  BeritaAcaraSnapshot,
  loanDocuments,
  loanItems,
  loanRequests,
  loanTransactions,
  notifications,
  officeSettings,
  returnItems,
  returnTransactions,
  users,
} from '../../db/schema.ts';
import {
  AuthRequest,
  getClientIp,
  recordAuditLog,
  requireAuth,
  requireRole,
} from '../auth.ts';
import {
  generateBeritaAcaraPdfBuffer,
  resolveSafeDocPath,
  saveBeritaAcaraPdfToFile,
} from '../pdfService.ts';
import {
  broadcastDataRefresh,
  pushNotificationsToUsers,
  type RealtimeNotificationPayload,
} from '../realtime.ts';
import {
  generateBeritaAcaraNumber,
  generateBeritaAcaraReturnNumber,
  generateLoanRequestNumber,
  generateReturnNumber,
} from '../sequences.ts';

const router = Router();

const ACTIVE_CUSTODY_STATUSES = new Set([
  'SIAP_DIAMBIL',
  'DISETUJUI',
  'SEDANG_DIPINJAM',
  'MENUNGGU_PENGEMBALIAN',
]);

async function permanentlyDeleteLoans(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  rows: (typeof loanRequests.$inferSelect)[]
): Promise<string[]> {
  if (rows.length === 0) return [];
  const blocked = rows.filter((l) => ACTIVE_CUSTODY_STATUSES.has(l.status));
  if (blocked.length > 0) {
    const nums = blocked.slice(0, 5).map((b) => b.requestNumber).join(', ');
    const err = new Error(
      `Log peminjaman ${nums}${blocked.length > 5 ? ` (+${blocked.length - 5} lainnya)` : ''} masih aktif dipinjam/siap diambil sehingga tidak dapat dihapus permanen.`
    );
    (err as any).code = 'ACTIVE_CUSTODY';
    throw err;
  }

  const targetIds = rows.map((r) => r.id);

  const retTxs = await tx
    .select({ id: returnTransactions.id })
    .from(returnTransactions)
    .where(inArray(returnTransactions.loanRequestId, targetIds));
  const retTxIds = retTxs.map((r) => r.id);

  if (retTxIds.length > 0) {
    await tx.delete(returnItems).where(inArray(returnItems.returnTransactionId, retTxIds));
    await tx.delete(returnTransactions).where(inArray(returnTransactions.id, retTxIds));
  }

  const docs = await tx
    .select({ filePath: loanDocuments.filePath })
    .from(loanDocuments)
    .where(inArray(loanDocuments.loanRequestId, targetIds));

  await tx.delete(loanDocuments).where(inArray(loanDocuments.loanRequestId, targetIds));
  await tx.delete(loanTransactions).where(inArray(loanTransactions.loanRequestId, targetIds));
  await tx.delete(loanItems).where(inArray(loanItems.loanRequestId, targetIds));
  await tx.delete(loanRequests).where(inArray(loanRequests.id, targetIds));

  return docs
    .map((d) => d.filePath)
    .filter((fp): fp is string => typeof fp === 'string' && fp.length > 0);
}

function cleanupDocumentFiles(filePaths: string[]) {
  for (const fp of filePaths) {
    try {
      const safePath = resolveSafeDocPath(path.basename(fp));
      if (fs.existsSync(safePath)) {
        fs.unlinkSync(safePath);
      }
    } catch {
      // ignore disk cleanup errors
    }
  }
}

// Public QR verification endpoint (mounted before requireAuth if needed, or inside /api/loans/verify/:token)
router.get('/verify/:token', async (req, res) => {
  try {
    const token = String(req.params.token);
    const [row] = await db
      .select({ doc: loanDocuments })
      .from(loanDocuments)
      .innerJoin(
        loanRequests,
        and(eq(loanDocuments.loanRequestId, loanRequests.id), isNull(loanRequests.deletedAt))
      )
      .where(eq(loanDocuments.verificationToken, token))
      .limit(1);

    if (!row) {
      res.status(404).json({ valid: false, error: 'Dokumen Berita Acara tidak ditemukan.' });
      return;
    }

    const doc = row.doc;
    res.json({
      valid: true,
      documentNumber: doc.documentNumber,
      revisionNumber: doc.revisionNumber,
      issuedAt: doc.issuedAt,
      isLatest: doc.isLatest,
      officeName: doc.snapshotPayload.officeName,
      requestNumber: doc.snapshotPayload.requestNumber,
      borrowerName: doc.snapshotPayload.borrower.fullName,
      borrowerUnitKerja: doc.snapshotPayload.borrower.unitKerja,
      itemCount: doc.snapshotPayload.items.length,
    });
  } catch (err) {
    console.error('Verify QR error:', err);
    res.status(500).json({ error: 'Gagal memverifikasi dokumen.' });
  }
});

router.use(requireAuth);

// --- List Loans (RBAC-filtered) ---
router.get('/', async (req: AuthRequest, res) => {
  try {
    const statusFilter = typeof req.query.status === 'string' ? req.query.status : 'ALL';
    const conditions = [isNull(loanRequests.deletedAt)];

    if (req.user!.roleCode === 'USER_PEMINJAM') {
      conditions.push(eq(loanRequests.borrowerId, req.user!.id));
    }

    if (statusFilter && statusFilter !== 'ALL') {
      if (statusFilter === 'OVERDUE') {
        conditions.push(
          and(
            inArray(loanRequests.status, ['SEDANG_DIPINJAM', 'MENUNGGU_PENGEMBALIAN']),
            sql`${loanRequests.plannedReturnDate} < NOW()`
          )!
        );
      } else {
        conditions.push(eq(loanRequests.status, statusFilter));
      }
    }

    const whereClause = and(...conditions);

    const loans = await db
      .select()
      .from(loanRequests)
      .where(whereClause)
      .orderBy(desc(loanRequests.createdAt));

    if (loans.length === 0) {
      res.json({ loans: [] });
      return;
    }

    const loanIds = loans.map((l) => l.id);
    const items = await db
      .select()
      .from(loanItems)
      .where(inArray(loanItems.loanRequestId, loanIds));

    const docs = await db
      .select({
        id: loanDocuments.id,
        loanRequestId: loanDocuments.loanRequestId,
        documentNumber: loanDocuments.documentNumber,
        revisionNumber: loanDocuments.revisionNumber,
        isLatest: loanDocuments.isLatest,
        issuedAt: loanDocuments.issuedAt,
        snapshotPayload: loanDocuments.snapshotPayload,
      })
      .from(loanDocuments)
      .where(inArray(loanDocuments.loanRequestId, loanIds))
      .orderBy(desc(loanDocuments.issuedAt), desc(loanDocuments.revisionNumber));

    const returns = await db
      .select()
      .from(returnTransactions)
      .where(inArray(returnTransactions.loanRequestId, loanIds))
      .orderBy(desc(returnTransactions.createdAt));

    const enriched = loans.map((loan) => ({
      ...loan,
      items: items.filter((i) => i.loanRequestId === loan.id),
      documents: docs
        .filter((d) => d.loanRequestId === loan.id)
        .map((d) => ({
          id: d.id,
          loanRequestId: d.loanRequestId,
          documentNumber: d.documentNumber,
          documentType:
            d.snapshotPayload?.documentType ||
            (d.documentNumber.startsWith('BA-KMB') ? 'PENGEMBALIAN' : 'PEMINJAMAN'),
          returnNumber: d.snapshotPayload?.returnNumber || null,
          revisionNumber: d.revisionNumber,
          isLatest: d.isLatest,
          issuedAt: d.issuedAt,
        })),
      returns: returns.filter((r) => r.loanRequestId === loan.id),
    }));

    res.json({ loans: enriched });
  } catch (err) {
    console.error('List loans error:', err);
    res.status(500).json({ error: 'Gagal memuat daftar peminjaman.' });
  }
});

// --- List Pending Returns (for Petugas Dashboard & Returns tab) ---
router.get(
  '/returns/pending',
  requireRole('ADMIN_KANTOR', 'PETUGAS_ARSIP'),
  async (_req, res) => {
    try {
      const pendingRows = await db
        .select({ tx: returnTransactions })
        .from(returnTransactions)
        .innerJoin(
          loanRequests,
          and(eq(returnTransactions.loanRequestId, loanRequests.id), isNull(loanRequests.deletedAt))
        )
        .where(eq(returnTransactions.status, 'MENUNGGU_PEMERIKSAAN'))
        .orderBy(desc(returnTransactions.createdAt));

      const pending = pendingRows.map((r) => r.tx);

      if (pending.length === 0) {
        res.json({ returns: [] });
        return;
      }

      const retIds = pending.map((p) => p.id);
      const loanIds = pending.map((p) => p.loanRequestId);

      const retItems = await db
        .select()
        .from(returnItems)
        .where(inArray(returnItems.returnTransactionId, retIds));

      const lItems = await db
        .select()
        .from(loanItems)
        .where(inArray(loanItems.loanRequestId, loanIds));

      const lReqs = await db
        .select()
        .from(loanRequests)
        .where(and(inArray(loanRequests.id, loanIds), isNull(loanRequests.deletedAt)));

      const result = pending.map((tx) => {
        const reqInfo = lReqs.find((l) => l.id === tx.loanRequestId);
        const itemsForTx = retItems
          .filter((ri) => ri.returnTransactionId === tx.id)
          .map((ri) => ({
            ...ri,
            loanItem: lItems.find((li) => li.id === ri.loanItemId),
          }));

        return {
          ...tx,
          loanRequest: reqInfo,
          items: itemsForTx,
        };
      });

      res.json({ returns: result });
    } catch (err) {
      console.error('List pending returns error:', err);
      res.status(500).json({ error: 'Gagal memuat daftar pengembalian menunggu pemeriksaan.' });
    }
  }
);

// --- List Completed Return History & Berita Acara Pengembalian ---
router.get(
  '/returns/history',
  requireRole('ADMIN_KANTOR', 'PETUGAS_ARSIP'),
  async (_req, res) => {
    try {
      const completedRows = await db
        .select({ tx: returnTransactions })
        .from(returnTransactions)
        .innerJoin(
          loanRequests,
          and(eq(returnTransactions.loanRequestId, loanRequests.id), isNull(loanRequests.deletedAt))
        )
        .where(eq(returnTransactions.status, 'SELESAI'))
        .orderBy(desc(returnTransactions.confirmedAt))
        .limit(50);

      const completed = completedRows.map((r) => r.tx);

      if (completed.length === 0) {
        res.json({ returns: [] });
        return;
      }

      const retIds = completed.map((c) => c.id);
      const loanIds = Array.from(new Set(completed.map((c) => c.loanRequestId)));

      const [retItems, lItems, lReqs, docs] = await Promise.all([
        db.select().from(returnItems).where(inArray(returnItems.returnTransactionId, retIds)),
        db.select().from(loanItems).where(inArray(loanItems.loanRequestId, loanIds)),
        db
          .select()
          .from(loanRequests)
          .where(and(inArray(loanRequests.id, loanIds), isNull(loanRequests.deletedAt))),
        db
          .select()
          .from(loanDocuments)
          .where(
            and(
              inArray(loanDocuments.loanRequestId, loanIds),
              like(loanDocuments.documentNumber, 'BA-KMB/%')
            )
          )
          .orderBy(desc(loanDocuments.issuedAt)),
      ]);

      const result = completed.map((tx) => {
        const reqInfo = lReqs.find((l) => l.id === tx.loanRequestId);
        const itemsForTx = retItems
          .filter((ri) => ri.returnTransactionId === tx.id)
          .map((ri) => ({
            ...ri,
            loanItem: lItems.find((li) => li.id === ri.loanItemId),
          }));
        const matchedDoc =
          docs.find((d) => d.snapshotPayload?.returnNumber === tx.returnNumber) ||
          docs.find((d) => d.loanRequestId === tx.loanRequestId) ||
          null;

        return {
          ...tx,
          loanRequest: reqInfo,
          document: matchedDoc
            ? {
                id: matchedDoc.id,
                loanRequestId: matchedDoc.loanRequestId,
                documentNumber: matchedDoc.documentNumber,
                documentType: 'PENGEMBALIAN' as const,
                returnNumber: matchedDoc.snapshotPayload?.returnNumber || tx.returnNumber,
                revisionNumber: matchedDoc.revisionNumber,
                isLatest: matchedDoc.isLatest,
                issuedAt: matchedDoc.issuedAt,
              }
            : null,
          items: itemsForTx,
        };
      });

      res.json({ returns: result });
    } catch (err) {
      console.error('List completed returns error:', err);
      res.status(500).json({ error: 'Gagal memuat riwayat pengembalian arsip.' });
    }
  }
);

// --- Admin-only: List Soft-Deleted Loan Logs (Log Peminjaman Terhapus) ---
router.get(
  '/trash',
  requireRole('ADMIN_KANTOR'),
  async (req: AuthRequest, res) => {
    try {
      const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
      const conditions = [isNotNull(loanRequests.deletedAt)];

      if (search) {
        const likeTerm = `%${search}%`;
        conditions.push(
          or(
            ilike(loanRequests.requestNumber, likeTerm),
            ilike(loanRequests.borrowerName, likeTerm),
            ilike(loanRequests.borrowerNip, likeTerm),
            ilike(loanRequests.purpose, likeTerm)
          )!
        );
      }

      const rows = await db
        .select({
          loan: loanRequests,
          deletedByName: users.fullName,
        })
        .from(loanRequests)
        .leftJoin(users, eq(loanRequests.deletedById, users.id))
        .where(and(...conditions))
        .orderBy(desc(loanRequests.deletedAt))
        .limit(200);

      if (rows.length === 0) {
        res.json({ loans: [] });
        return;
      }

      const loanIds = rows.map((r) => r.loan.id);
      const [items, docs] = await Promise.all([
        db.select().from(loanItems).where(inArray(loanItems.loanRequestId, loanIds)),
        db
          .select({
            id: loanDocuments.id,
            loanRequestId: loanDocuments.loanRequestId,
            documentNumber: loanDocuments.documentNumber,
            revisionNumber: loanDocuments.revisionNumber,
            isLatest: loanDocuments.isLatest,
            issuedAt: loanDocuments.issuedAt,
            snapshotPayload: loanDocuments.snapshotPayload,
          })
          .from(loanDocuments)
          .where(inArray(loanDocuments.loanRequestId, loanIds)),
      ]);

      const enriched = rows.map(({ loan, deletedByName }) => ({
        ...loan,
        deletedByName: deletedByName || null,
        items: items.filter((i) => i.loanRequestId === loan.id),
        documents: docs
          .filter((d) => d.loanRequestId === loan.id)
          .map((d) => ({
            id: d.id,
            loanRequestId: d.loanRequestId,
            documentNumber: d.documentNumber,
            documentType:
              d.snapshotPayload?.documentType ||
              (d.documentNumber.startsWith('BA-KMB') ? 'PENGEMBALIAN' : 'PEMINJAMAN'),
            returnNumber: d.snapshotPayload?.returnNumber || null,
            revisionNumber: d.revisionNumber,
            isLatest: d.isLatest,
            issuedAt: d.issuedAt,
          })),
      }));

      res.json({ loans: enriched });
    } catch (err) {
      console.error('List loan trash error:', err);
      res.status(500).json({ error: 'Gagal memuat log peminjaman terhapus.' });
    }
  }
);

const bulkLoanIdsSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(200),
  reason: z.string().trim().max(300).optional(),
});

// --- Admin-only: Bulk Soft-Delete Loan Logs ---
router.post(
  '/bulk-delete',
  requireRole('ADMIN_KANTOR'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = bulkLoanIdsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Pilih minimal satu log peminjaman yang valid.' });
        return;
      }

      const uniqueIds = Array.from(new Set(parsed.data.ids));
      const reason = parsed.data.reason || null;
      const ip = getClientIp(req);

      const result = await db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(loanRequests)
          .where(and(inArray(loanRequests.id, uniqueIds), isNull(loanRequests.deletedAt)));

        if (rows.length === 0) {
          throw new Error('NOT_FOUND');
        }

        const blocked = rows.filter((l) => ACTIVE_CUSTODY_STATUSES.has(l.status));
        if (blocked.length > 0) {
          const nums = blocked.slice(0, 5).map((b) => b.requestNumber).join(', ');
          const err = new Error(
            `Log peminjaman ${nums}${blocked.length > 5 ? ` (+${blocked.length - 5} lainnya)` : ''} masih aktif dipinjam atau siap diambil. Selesaikan pengembalian atau batalkan terlebih dahulu.`
          );
          (err as any).code = 'ACTIVE_CUSTODY';
          throw err;
        }

        const now = new Date();
        await tx
          .update(loanRequests)
          .set({
            deletedAt: now,
            deletedById: req.user!.id,
            deleteReason: reason,
            updatedAt: now,
          })
          .where(inArray(loanRequests.id, rows.map((r) => r.id)));

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'LOAN_BULK_DELETE',
            entityType: 'loan_requests',
            description: `Menghapus ${rows.length} log peminjaman ke Log Peminjaman Terhapus.${reason ? ` Alasan: ${reason}` : ''}`,
            ipAddress: ip,
            afterData: {
              deletedCount: rows.length,
              reason,
              requestNumbers: rows.slice(0, 50).map((r) => r.requestNumber),
            },
          },
          tx
        );

        return { deletedCount: rows.length };
      });

      broadcastDataRefresh('loan:deleted');
      res.json({ success: true, ...result });
    } catch (err: any) {
      if (err?.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Log peminjaman tidak ditemukan atau sudah dihapus.' });
        return;
      }
      if (err?.code === 'ACTIVE_CUSTODY') {
        res.status(409).json({ error: err.message });
        return;
      }
      console.error('Bulk delete loan error:', err);
      res.status(500).json({ error: 'Gagal menghapus log peminjaman terpilih.' });
    }
  }
);

// --- Admin-only: Bulk Restore Soft-Deleted Loan Logs ---
router.post(
  '/bulk-restore',
  requireRole('ADMIN_KANTOR'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = bulkLoanIdsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Pilih minimal satu log peminjaman untuk dipulihkan.' });
        return;
      }

      const uniqueIds = Array.from(new Set(parsed.data.ids));
      const ip = getClientIp(req);

      const result = await db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(loanRequests)
          .where(and(inArray(loanRequests.id, uniqueIds), isNotNull(loanRequests.deletedAt)));

        if (rows.length === 0) {
          throw new Error('NOT_FOUND');
        }

        const now = new Date();
        await tx
          .update(loanRequests)
          .set({
            deletedAt: null,
            deletedById: null,
            deleteReason: null,
            updatedAt: now,
          })
          .where(inArray(loanRequests.id, rows.map((r) => r.id)));

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'LOAN_BULK_RESTORE',
            entityType: 'loan_requests',
            description: `Memulihkan ${rows.length} log peminjaman dari Log Peminjaman Terhapus.`,
            ipAddress: ip,
            afterData: {
              restoredCount: rows.length,
              requestNumbers: rows.slice(0, 50).map((r) => r.requestNumber),
            },
          },
          tx
        );

        return { restoredCount: rows.length };
      });

      broadcastDataRefresh('loan:restored');
      res.json({ success: true, ...result });
    } catch (err: any) {
      if (err?.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Log peminjaman terhapus tidak ditemukan.' });
        return;
      }
      console.error('Bulk restore loan error:', err);
      res.status(500).json({ error: 'Gagal memulihkan log peminjaman terpilih.' });
    }
  }
);

// --- Admin-only: Bulk Permanent Delete Loan Logs ---
router.post(
  '/bulk-permanent-delete',
  requireRole('ADMIN_KANTOR'),
  async (req: AuthRequest, res) => {
    try {
      const parsed = bulkLoanIdsSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Pilih minimal satu log peminjaman terhapus yang valid.' });
        return;
      }

      const uniqueIds = Array.from(new Set(parsed.data.ids));
      const ip = getClientIp(req);

      const outcome = await db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(loanRequests)
          .where(and(inArray(loanRequests.id, uniqueIds), isNotNull(loanRequests.deletedAt)));

        if (rows.length === 0) {
          throw new Error('NOT_FOUND');
        }

        const filePaths = await permanentlyDeleteLoans(tx, rows);

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'LOAN_BULK_PERMANENT_DELETE',
            entityType: 'loan_requests',
            description: `Menghapus permanen ${rows.length} log peminjaman beserta riwayat dokumennya dari database.`,
            ipAddress: ip,
            beforeData: {
              purgedCount: rows.length,
              requestNumbers: rows.slice(0, 50).map((r) => r.requestNumber),
            },
          },
          tx
        );

        return { purgedCount: rows.length, filePaths };
      });

      cleanupDocumentFiles(outcome.filePaths);
      broadcastDataRefresh('loan:purged');
      res.json({ success: true, purgedCount: outcome.purgedCount });
    } catch (err: any) {
      if (err?.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Log peminjaman terhapus tidak ditemukan.' });
        return;
      }
      if (err?.code === 'ACTIVE_CUSTODY') {
        res.status(409).json({ error: err.message });
        return;
      }
      console.error('Bulk permanent delete loan error:', err);
      res.status(500).json({ error: 'Gagal menghapus log peminjaman secara permanen.' });
    }
  }
);

// --- Loan Detail ---
router.get('/:id', async (req: AuthRequest, res) => {
  try {
    const loanId = String(req.params.id);
    const [loan] = await db
      .select()
      .from(loanRequests)
      .where(and(eq(loanRequests.id, loanId), isNull(loanRequests.deletedAt)))
      .limit(1);

    if (!loan) {
      res.status(404).json({ error: 'Permohonan peminjaman tidak ditemukan.' });
      return;
    }

    if (req.user!.roleCode === 'USER_PEMINJAM' && loan.borrowerId !== req.user!.id) {
      res.status(403).json({ error: 'Anda tidak berhak melihat permohonan peminjaman milik pengguna lain.' });
      return;
    }

    const items = await db
      .select()
      .from(loanItems)
      .where(eq(loanItems.loanRequestId, loanId));

    const transactions = await db
      .select({
        id: loanTransactions.id,
        action: loanTransactions.action,
        notes: loanTransactions.notes,
        createdAt: loanTransactions.createdAt,
        actorName: users.fullName,
        actorRole: users.roleCode,
      })
      .from(loanTransactions)
      .innerJoin(users, eq(loanTransactions.actorId, users.id))
      .where(eq(loanTransactions.loanRequestId, loanId))
      .orderBy(desc(loanTransactions.createdAt));

    const rawDocs = await db
      .select()
      .from(loanDocuments)
      .where(eq(loanDocuments.loanRequestId, loanId))
      .orderBy(desc(loanDocuments.issuedAt), desc(loanDocuments.revisionNumber));

    const documents = rawDocs.map((d) => ({
      ...d,
      documentType:
        d.snapshotPayload?.documentType ||
        (d.documentNumber.startsWith('BA-KMB') ? 'PENGEMBALIAN' : 'PEMINJAMAN'),
      returnNumber: d.snapshotPayload?.returnNumber || null,
    }));

    const returns = await db
      .select()
      .from(returnTransactions)
      .where(eq(returnTransactions.loanRequestId, loanId))
      .orderBy(desc(returnTransactions.createdAt));

    const retIds = returns.map((r) => r.id);
    const retItems =
      retIds.length > 0
        ? await db
            .select()
            .from(returnItems)
            .where(inArray(returnItems.returnTransactionId, retIds))
        : [];

    res.json({
      loan: {
        ...loan,
        items,
        transactions,
        documents,
        returns: returns.map((r) => ({
          ...r,
          items: retItems.filter((ri) => ri.returnTransactionId === r.id),
        })),
      },
    });
  } catch (err) {
    console.error('Get loan detail error:', err);
    res.status(500).json({ error: 'Gagal memuat detail peminjaman.' });
  }
});

const createLoanSchema = z.object({
  purpose: z.string().trim().min(3).max(500),
  plannedReturnDate: z.string().min(4),
  notes: z.string().trim().max(500).optional(),
  submitImmediately: z.boolean().default(false),
  items: z
    .array(
      z.object({
        archiveId: z.string().uuid(),
        linkedPairArchiveId: z.string().uuid().nullable().optional(),
      })
    )
    .min(1, 'Minimal pilih 1 arsip untuk dipinjam.'),
});

// --- Create Loan Request (Draft or Submitted) ---
router.post('/', async (req: AuthRequest, res) => {
  try {
    const parsed = createLoanSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Data permohonan tidak valid.', details: parsed.error.flatten() });
      return;
    }

    const data = parsed.data;
    const plannedDate = new Date(data.plannedReturnDate);
    if (Number.isNaN(plannedDate.getTime())) {
      res.status(400).json({ error: 'Tanggal rencana pengembalian tidak valid.' });
      return;
    }

    // Deduplicate archive IDs
    const uniqueArchiveIds = Array.from(new Set(data.items.map((i) => i.archiveId)));
    const ip = getClientIp(req);

    const createdLoan = await db.transaction(async (tx) => {
      const archiveRows = await tx
        .select()
        .from(archives)
        .where(and(inArray(archives.id, uniqueArchiveIds), isNull(archives.deletedAt)));

      if (archiveRows.length !== uniqueArchiveIds.length) {
        throw new Error('Sebagian arsip yang dipilih tidak ditemukan atau telah dinonaktifkan.');
      }

      for (const arch of archiveRows) {
        if (arch.status !== 'TERSEDIA') {
          throw new Error(
            `Arsip ${arch.kodeArsip} sedang tidak tersedia (Status: ${arch.status}).`
          );
        }
      }

      const categories = await tx.select().from(archiveCategories);
      const catNameMap = new Map(categories.map((c) => [c.code, c.name]));

      const requestNumber = await generateLoanRequestNumber(tx);
      const initialStatus = data.submitImmediately ? 'MENUNGGU_PERSETUJUAN' : 'DRAFT';
      const hasDemo = archiveRows.some((a) => a.isDemo);

      const [loan] = await tx
        .insert(loanRequests)
        .values({
          requestNumber,
          borrowerId: req.user!.id,
          borrowerName: req.user!.fullName,
          borrowerNip: req.user!.nip,
          borrowerJabatan: req.user!.jabatan,
          borrowerUnitKerja: req.user!.unitKerja,
          requestDate: new Date(),
          plannedReturnDate: plannedDate,
          purpose: data.purpose,
          notes: data.notes || null,
          status: initialStatus,
          isDemo: hasDemo,
        })
        .returning();

      const itemPairMap = new Map(data.items.map((i) => [i.archiveId, i.linkedPairArchiveId || null]));

      for (const arch of archiveRows) {
        await tx.insert(loanItems).values({
          loanRequestId: loan.id,
          archiveId: arch.id,
          linkedPairArchiveId: itemPairMap.get(arch.id) || null,
          itemStatus: 'DIMINTA',
          snapshotKodeArsip: arch.kodeArsip,
          snapshotCategoryCode: arch.categoryCode,
          snapshotCategoryName: catNameMap.get(arch.categoryCode) || arch.categoryCode,
          snapshotDesa: arch.desa,
          snapshotKecamatan: arch.kecamatan,
          snapshotPemegangHak: arch.namaPemegangHak,
          snapshotNomorHak: arch.nomorHak,
          snapshotNomorSu: arch.nomorSuratUkur,
          snapshotKeterangan: arch.keterangan,
        });
      }

      const createdNotifs: RealtimeNotificationPayload[] = [];
      if (data.submitImmediately) {
        await tx.insert(loanTransactions).values({
          loanRequestId: loan.id,
          action: 'SUBMITTED',
          actorId: req.user!.id,
          notes: `Permohonan diajukan dengan ${archiveRows.length} item arsip.`,
        });

        // Notify all active Petugas Arsip & Admin Kantor
        const officerList = await tx
          .select({ id: users.id })
          .from(users)
          .where(
            and(
              inArray(users.roleCode, ['PETUGAS_ARSIP', 'ADMIN_KANTOR']),
              eq(users.isActive, true),
              isNull(users.deletedAt)
            )
          );

        for (const p of officerList) {
          const [notif] = await tx
            .insert(notifications)
            .values({
              userId: p.id,
              title: 'Permohonan Peminjaman Baru',
              message: `${req.user!.fullName} mengajukan peminjaman ${requestNumber} (${archiveRows.length} arsip).`,
              type: 'INFO',
              relatedEntity: 'loan_requests',
              relatedId: loan.id,
            })
            .returning();
          createdNotifs.push(notif);
        }
      }

      await recordAuditLog(
        {
          userId: req.user!.id,
          userName: req.user!.fullName,
          userRole: req.user!.roleCode,
          action: data.submitImmediately ? 'LOAN_SUBMIT' : 'LOAN_DRAFT_CREATE',
          entityType: 'loan_requests',
          entityId: loan.id,
          description: `${
            data.submitImmediately ? 'Mengajukan permohonan' : 'Menyimpan draft'
          } peminjaman ${loan.requestNumber} (${archiveRows.length} arsip).`,
          ipAddress: ip,
          afterData: {
            requestNumber: loan.requestNumber,
            status: loan.status,
            archives: archiveRows.map((a) => a.kodeArsip),
          },
        },
        tx
      );

      return { loan, createdNotifs };
    });

    if (createdLoan.createdNotifs.length > 0) {
      pushNotificationsToUsers(createdLoan.createdNotifs);
      broadcastDataRefresh('loan:submitted');
    }

    res.status(201).json({ loan: createdLoan.loan });
  } catch (err: any) {
    console.error('Create loan error:', err);
    res.status(400).json({ error: err?.message || 'Gagal membuat permohonan peminjaman.' });
  }
});

// --- Update / Submit / Cancel Draft ---
const updateDraftSchema = z.object({
  purpose: z.string().trim().min(3).max(500).optional(),
  plannedReturnDate: z.string().optional(),
  notes: z.string().trim().max(500).nullable().optional(),
  items: z
    .array(
      z.object({
        archiveId: z.string().uuid(),
        linkedPairArchiveId: z.string().uuid().nullable().optional(),
      })
    )
    .min(1)
    .optional(),
  action: z.enum(['SAVE_DRAFT', 'SUBMIT', 'CANCEL']).default('SAVE_DRAFT'),
});

router.patch('/:id', async (req: AuthRequest, res) => {
  try {
    const loanId = String(req.params.id);
    const parsed = updateDraftSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Pembaruan permohonan tidak valid.' });
      return;
    }

    const data = parsed.data;
    const ip = getClientIp(req);

    const updated = await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(loanRequests)
        .where(and(eq(loanRequests.id, loanId), isNull(loanRequests.deletedAt)))
        .limit(1);

      if (!existing) throw new Error('Permohonan tidak ditemukan.');
      if (existing.borrowerId !== req.user!.id && req.user!.roleCode !== 'ADMIN_KANTOR') {
        throw new Error('Anda tidak memiliki izin mengubah permohonan ini.');
      }
      if (existing.status !== 'DRAFT') {
        throw new Error('Hanya permohonan berstatus Draft yang dapat diubah atau dibatalkan.');
      }

      if (data.action === 'CANCEL') {
        const [cancelled] = await tx
          .update(loanRequests)
          .set({ status: 'DIBATALKAN', updatedAt: new Date() })
          .where(eq(loanRequests.id, loanId))
          .returning();

        await tx
          .update(loanItems)
          .set({ itemStatus: 'DIBATALKAN', updatedAt: new Date() })
          .where(eq(loanItems.loanRequestId, loanId));

        await tx.insert(loanTransactions).values({
          loanRequestId: loanId,
          action: 'CANCELLED',
          actorId: req.user!.id,
          notes: 'Draft permohonan dibatalkan oleh peminjam.',
        });

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'LOAN_DRAFT_CANCEL',
            entityType: 'loan_requests',
            entityId: loanId,
            description: `Membatalkan draft ${existing.requestNumber}.`,
            ipAddress: ip,
          },
          tx
        );

        return { row: cancelled, createdNotifs: [] as RealtimeNotificationPayload[] };
      }

      if (data.items) {
        const uniqueIds = Array.from(new Set(data.items.map((i) => i.archiveId)));
        const archiveRows = await tx
          .select()
          .from(archives)
          .where(and(inArray(archives.id, uniqueIds), isNull(archives.deletedAt)));

        if (archiveRows.length !== uniqueIds.length) {
          throw new Error('Sebagian arsip tidak ditemukan.');
        }

        for (const arch of archiveRows) {
          if (arch.status !== 'TERSEDIA') {
            throw new Error(`Arsip ${arch.kodeArsip} sedang tidak tersedia (${arch.status}).`);
          }
        }

        const categories = await tx.select().from(archiveCategories);
        const catNameMap = new Map(categories.map((c) => [c.code, c.name]));
        const pairMap = new Map(data.items.map((i) => [i.archiveId, i.linkedPairArchiveId || null]));

        await tx.delete(loanItems).where(eq(loanItems.loanRequestId, loanId));
        for (const arch of archiveRows) {
          await tx.insert(loanItems).values({
            loanRequestId: loanId,
            archiveId: arch.id,
            linkedPairArchiveId: pairMap.get(arch.id) || null,
            itemStatus: 'DIMINTA',
            snapshotKodeArsip: arch.kodeArsip,
            snapshotCategoryCode: arch.categoryCode,
            snapshotCategoryName: catNameMap.get(arch.categoryCode) || arch.categoryCode,
            snapshotDesa: arch.desa,
            snapshotKecamatan: arch.kecamatan,
            snapshotPemegangHak: arch.namaPemegangHak,
            snapshotNomorHak: arch.nomorHak,
            snapshotNomorSu: arch.nomorSuratUkur,
            snapshotKeterangan: arch.keterangan,
          });
        }
      }

      const nextStatus = data.action === 'SUBMIT' ? 'MENUNGGU_PERSETUJUAN' : 'DRAFT';
      const [row] = await tx
        .update(loanRequests)
        .set({
          purpose: data.purpose ?? existing.purpose,
          plannedReturnDate: data.plannedReturnDate
            ? new Date(data.plannedReturnDate)
            : existing.plannedReturnDate,
          notes: data.notes !== undefined ? data.notes : existing.notes,
          status: nextStatus,
          requestDate: data.action === 'SUBMIT' ? new Date() : existing.requestDate,
          updatedAt: new Date(),
        })
        .where(eq(loanRequests.id, loanId))
        .returning();

      const createdNotifs: RealtimeNotificationPayload[] = [];
      if (data.action === 'SUBMIT') {
        const currentItems = await tx
          .select()
          .from(loanItems)
          .where(eq(loanItems.loanRequestId, loanId));

        for (const it of currentItems) {
          const [arch] = await tx
            .select()
            .from(archives)
            .where(and(eq(archives.id, it.archiveId), isNull(archives.deletedAt)))
            .limit(1);
          if (!arch || arch.status !== 'TERSEDIA') {
            throw new Error(`Arsip ${it.snapshotKodeArsip} tidak lagi tersedia untuk diajukan.`);
          }
        }

        await tx.insert(loanTransactions).values({
          loanRequestId: loanId,
          action: 'SUBMITTED',
          actorId: req.user!.id,
          notes: 'Draft permohonan diajukan untuk persetujuan Petugas Arsip.',
        });

        const officerList = await tx
          .select({ id: users.id })
          .from(users)
          .where(
            and(
              inArray(users.roleCode, ['PETUGAS_ARSIP', 'ADMIN_KANTOR']),
              eq(users.isActive, true),
              isNull(users.deletedAt)
            )
          );

        for (const p of officerList) {
          const [notif] = await tx
            .insert(notifications)
            .values({
              userId: p.id,
              title: 'Permohonan Peminjaman Baru',
              message: `${req.user!.fullName} mengajukan permohonan ${row.requestNumber} (${currentItems.length} arsip).`,
              type: 'INFO',
              relatedEntity: 'loan_requests',
              relatedId: row.id,
            })
            .returning();
          createdNotifs.push(notif);
        }

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'LOAN_SUBMIT',
            entityType: 'loan_requests',
            entityId: row.id,
            description: `Mengajukan permohonan peminjaman ${row.requestNumber}.`,
            ipAddress: ip,
          },
          tx
        );
      }

      return { row, createdNotifs };
    });

    if (updated.createdNotifs.length > 0) {
      pushNotificationsToUsers(updated.createdNotifs);
      broadcastDataRefresh('loan:submitted');
    }

    res.json({ loan: updated.row });
  } catch (err: any) {
    console.error('Update draft error:', err);
    res.status(400).json({ error: err?.message || 'Gagal memperbarui permohonan.' });
  }
});

// --- Approve Loan Request (ATOMIC ROW-LEVEL LOCKING + AUTO BERITA ACARA PDF) ---
router.post(
  '/:id/approve',
  requireRole('ADMIN_KANTOR', 'PETUGAS_ARSIP'),
  async (req: AuthRequest, res) => {
    try {
      const loanId = String(req.params.id);
      const approvalNotes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';
      const ip = getClientIp(req);
      const appUrl = `${req.protocol}://${req.get('host')}`;

      const result = await db.transaction(async (tx) => {
        // 1. Row-level lock on loan_requests row
        const lockedLoans = await tx
          .select()
          .from(loanRequests)
          .where(and(eq(loanRequests.id, loanId), isNull(loanRequests.deletedAt)))
          .for('update');

        const loan = lockedLoans[0];
        if (!loan) throw new Error('Permohonan tidak ditemukan.');
        if (loan.status !== 'MENUNGGU_PERSETUJUAN') {
          throw new Error(
            `Permohonan berstatus ${loan.status} dan tidak berada dalam antrean persetujuan.`
          );
        }

        const items = await tx
          .select()
          .from(loanItems)
          .where(eq(loanItems.loanRequestId, loanId));

        if (items.length === 0) {
          throw new Error('Permohonan tidak memiliki item arsip.');
        }

        // 2. Row-level lock on ALL requested archives (ordered by ID to avoid deadlocks)
        const archiveIds = items.map((i) => i.archiveId).sort();
        const lockedArchives = await tx
          .select()
          .from(archives)
          .where(inArray(archives.id, archiveIds))
          .orderBy(archives.id)
          .for('update');

        if (lockedArchives.length !== archiveIds.length) {
          throw new Error('Sebagian arsip tidak ditemukan.');
        }

        // 3. Re-validate availability under lock (prevents double booking!)
        for (const arch of lockedArchives) {
          if (arch.deletedAt) {
            throw new Error(`Arsip ${arch.kodeArsip} sudah dinonaktifkan.`);
          }
          if (arch.status !== 'TERSEDIA') {
            throw new Error(
              `Gagal menyetujui: Arsip ${arch.kodeArsip} saat ini berstatus ${arch.status} (kemungkinan sudah dipinjam/dipesan transaksi lain).`
            );
          }
        }

        // 4. Lock archives as DIPESAN (awaiting physical handover)
        await tx
          .update(archives)
          .set({ status: 'DIPESAN', updatedById: req.user!.id, updatedAt: new Date() })
          .where(inArray(archives.id, archiveIds));

        const approvedAt = new Date();
        const [updatedLoan] = await tx
          .update(loanRequests)
          .set({
            status: 'SIAP_DIAMBIL',
            approvedById: req.user!.id,
            approvedAt,
            updatedAt: approvedAt,
          })
          .where(eq(loanRequests.id, loanId))
          .returning();

        await tx
          .update(loanItems)
          .set({ itemStatus: 'SIAP_DIAMBIL', updatedAt: approvedAt })
          .where(eq(loanItems.loanRequestId, loanId));

        await tx.insert(loanTransactions).values({
          loanRequestId: loanId,
          action: 'APPROVED',
          actorId: req.user!.id,
          notes:
            approvalNotes ||
            'Permohonan disetujui, ketersediaan arsip dikunci (Siap Diambil), Berita Acara diterbitkan.',
        });

        // 5. Generate Berita Acara Snapshot & PDF
        const [settings] = await tx.select().from(officeSettings).limit(1);
        const docNumber = await generateBeritaAcaraNumber(tx);
        const verificationToken = crypto.randomUUID();

        const snapshot: BeritaAcaraSnapshot = {
          documentNumber: docNumber,
          revisionNumber: 1,
          requestNumber: loan.requestNumber,
          officeName: settings?.officeName || 'Instansi Pengelola Arsip',
          ministryName:
            settings?.ministryName ||
            'Sistem Informasi Peminjaman Arsip',
          officeAddress: settings?.officeAddress || '-',
          approvalDate: approvedAt.toISOString(),
          handoverDate: null,
          plannedReturnDate: loan.plannedReturnDate.toISOString(),
          borrower: {
            fullName: loan.borrowerName,
            nip: loan.borrowerNip,
            jabatan: loan.borrowerJabatan,
            unitKerja: loan.borrowerUnitKerja,
          },
          officer: {
            fullName: req.user!.fullName,
            nip: req.user!.nip,
            jabatan: req.user!.jabatan,
          },
          purpose: loan.purpose,
          items: items.map((it, idx) => ({
            no: idx + 1,
            jenisArsip: it.snapshotCategoryName,
            kodeArsip: it.snapshotKodeArsip,
            desa: it.snapshotDesa,
            kecamatan: it.snapshotKecamatan,
            namaPemegangHak: it.snapshotPemegangHak || '-',
            nomorHak: it.snapshotNomorHak || '-',
            nomorSuratUkur: it.snapshotNomorSu || '-',
            keterangan: it.snapshotKeterangan || '-',
          })),
        };

        const { filePath } = await saveBeritaAcaraPdfToFile(
          snapshot,
          verificationToken,
          process.env.APP_URL || appUrl
        );

        const [doc] = await tx
          .insert(loanDocuments)
          .values({
            loanRequestId: loanId,
            documentNumber: docNumber,
            revisionNumber: 1,
            verificationToken,
            snapshotPayload: snapshot,
            filePath,
            issuedById: req.user!.id,
            issuedAt: approvedAt,
            isLatest: true,
          })
          .returning();

        const [borrowerNotif] = await tx
          .insert(notifications)
          .values({
            userId: loan.borrowerId,
            title: 'Permohonan Peminjaman Disetujui',
            message: `Permohonan ${loan.requestNumber} disetujui dan siap diambil. Berita Acara ${docNumber} telah diterbitkan.`,
            type: 'SUCCESS',
            relatedEntity: 'loan_requests',
            relatedId: loanId,
          })
          .returning();

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'LOAN_APPROVE',
            entityType: 'loan_requests',
            entityId: loanId,
            description: `Menyetujui permohonan ${loan.requestNumber} dan menerbitkan Berita Acara ${docNumber}.`,
            ipAddress: ip,
            afterData: {
              status: 'SIAP_DIAMBIL',
              documentNumber: docNumber,
              lockedArchives: lockedArchives.map((a) => a.kodeArsip),
            },
          },
          tx
        );

        return { loan: updatedLoan, document: doc, borrowerNotif };
      });

      pushNotificationsToUsers([result.borrowerNotif]);
      broadcastDataRefresh('loan:approved');

      res.json({ loan: result.loan, document: result.document });
    } catch (err: any) {
      console.error('Approve loan error:', err);
      res.status(409).json({ error: err?.message || 'Gagal menyetujui permohonan.' });
    }
  }
);

// --- Reject Loan Request (Mandatory Reason) ---
router.post(
  '/:id/reject',
  requireRole('ADMIN_KANTOR', 'PETUGAS_ARSIP'),
  async (req: AuthRequest, res) => {
    try {
      const loanId = String(req.params.id);
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      if (reason.length < 3) {
        res.status(400).json({ error: 'Alasan penolakan wajib diisi minimal 3 karakter.' });
        return;
      }

      const ip = getClientIp(req);

      const updated = await db.transaction(async (tx) => {
        const [loan] = await tx
          .select()
          .from(loanRequests)
          .where(and(eq(loanRequests.id, loanId), isNull(loanRequests.deletedAt)))
          .for('update');

        if (!loan) throw new Error('Permohonan tidak ditemukan.');
        if (loan.status !== 'MENUNGGU_PERSETUJUAN') {
          throw new Error('Hanya permohonan Menunggu Persetujuan yang dapat ditolak.');
        }

        const now = new Date();
        const [row] = await tx
          .update(loanRequests)
          .set({
            status: 'DITOLAK',
            rejectedById: req.user!.id,
            rejectedAt: now,
            rejectionReason: reason,
            updatedAt: now,
          })
          .where(eq(loanRequests.id, loanId))
          .returning();

        await tx
          .update(loanItems)
          .set({ itemStatus: 'DITOLAK', updatedAt: now })
          .where(eq(loanItems.loanRequestId, loanId));

        await tx.insert(loanTransactions).values({
          loanRequestId: loanId,
          action: 'REJECTED',
          actorId: req.user!.id,
          notes: `Ditolak: ${reason}`,
        });

        const [borrowerNotif] = await tx
          .insert(notifications)
          .values({
            userId: loan.borrowerId,
            title: 'Permohonan Peminjaman Ditolak',
            message: `Permohonan ${loan.requestNumber} ditolak. Alasan: ${reason}`,
            type: 'ERROR',
            relatedEntity: 'loan_requests',
            relatedId: loanId,
          })
          .returning();

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'LOAN_REJECT',
            entityType: 'loan_requests',
            entityId: loanId,
            description: `Menolak permohonan ${loan.requestNumber}. Alasan: ${reason}`,
            ipAddress: ip,
          },
          tx
        );

        return { row, borrowerNotif };
      });

      pushNotificationsToUsers([updated.borrowerNotif]);
      broadcastDataRefresh('loan:rejected');

      res.json({ loan: updated.row });
    } catch (err: any) {
      console.error('Reject loan error:', err);
      res.status(400).json({ error: err?.message || 'Gagal menolak permohonan.' });
    }
  }
);

// --- Physical Handover (Separate from Approval!) ---
router.post(
  '/:id/handover',
  requireRole('ADMIN_KANTOR', 'PETUGAS_ARSIP'),
  async (req: AuthRequest, res) => {
    try {
      const loanId = String(req.params.id);
      const handoverNotes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : '';
      const ip = getClientIp(req);
      const appUrl = `${req.protocol}://${req.get('host')}`;

      const updated = await db.transaction(async (tx) => {
        const [loan] = await tx
          .select()
          .from(loanRequests)
          .where(and(eq(loanRequests.id, loanId), isNull(loanRequests.deletedAt)))
          .for('update');

        if (!loan) throw new Error('Permohonan tidak ditemukan.');
        if (loan.status !== 'SIAP_DIAMBIL' && loan.status !== 'DISETUJUI') {
          throw new Error(
            'Penyerahan fisik hanya dapat dilakukan untuk permohonan yang sudah disetujui / siap diambil.'
          );
        }

        const items = await tx
          .select()
          .from(loanItems)
          .where(eq(loanItems.loanRequestId, loanId));
        const archiveIds = items.map((i) => i.archiveId);

        const now = new Date();
        await tx
          .update(archives)
          .set({ status: 'DIPINJAM', updatedById: req.user!.id, updatedAt: now })
          .where(inArray(archives.id, archiveIds));

        await tx
          .update(loanItems)
          .set({ itemStatus: 'DIPINJAM', updatedAt: now })
          .where(eq(loanItems.loanRequestId, loanId));

        const [row] = await tx
          .update(loanRequests)
          .set({
            status: 'SEDANG_DIPINJAM',
            handedOverById: req.user!.id,
            handedOverAt: now,
            updatedAt: now,
          })
          .where(eq(loanRequests.id, loanId))
          .returning();

        await tx.insert(loanTransactions).values({
          loanRequestId: loanId,
          action: 'HANDED_OVER',
          actorId: req.user!.id,
          notes:
            handoverNotes || 'Arsip fisik telah diserahkan kepada peminjam.',
        });

        // Update latest Berita Acara Peminjaman handoverDate & regenerate PDF cleanly
        const [latestDoc] = await tx
          .select()
          .from(loanDocuments)
          .where(
            and(
              eq(loanDocuments.loanRequestId, loanId),
              eq(loanDocuments.isLatest, true),
              like(loanDocuments.documentNumber, 'BA-PJM/%')
            )
          )
          .limit(1);

        if (latestDoc) {
          const updatedSnapshot: BeritaAcaraSnapshot = {
            ...latestDoc.snapshotPayload,
            handoverDate: now.toISOString(),
            officer: {
              fullName: req.user!.fullName,
              nip: req.user!.nip,
              jabatan: req.user!.jabatan,
            },
          };
          const { filePath } = await saveBeritaAcaraPdfToFile(
            updatedSnapshot,
            latestDoc.verificationToken,
            process.env.APP_URL || appUrl
          );
          await tx
            .update(loanDocuments)
            .set({
              snapshotPayload: updatedSnapshot,
              filePath,
              updatedAt: now,
            })
            .where(eq(loanDocuments.id, latestDoc.id));
        }

        const [borrowerNotif] = await tx
          .insert(notifications)
          .values({
            userId: loan.borrowerId,
            title: 'Penyerahan Arsip Tercatat',
            message: `Arsip untuk permohonan ${loan.requestNumber} telah diserahkan. Mohon kembalikan sebelum ${loan.plannedReturnDate.toLocaleDateString('id-ID')}.`,
            type: 'INFO',
            relatedEntity: 'loan_requests',
            relatedId: loanId,
          })
          .returning();

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'LOAN_HANDOVER',
            entityType: 'loan_requests',
            entityId: loanId,
            description: `Mencatat penyerahan fisik arsip untuk ${loan.requestNumber}.`,
            ipAddress: ip,
            afterData: { status: 'SEDANG_DIPINJAM', handoverAt: now.toISOString() },
          },
          tx
        );

        return { row, borrowerNotif };
      });

      pushNotificationsToUsers([updated.borrowerNotif]);
      broadcastDataRefresh('loan:handover');

      res.json({ loan: updated.row });
    } catch (err: any) {
      console.error('Handover error:', err);
      res.status(400).json({ error: err?.message || 'Gagal mencatat serah terima.' });
    }
  }
);

// --- Revise Berita Acara (Preserves Revision History) ---
router.post(
  '/:id/documents/revise',
  requireRole('ADMIN_KANTOR', 'PETUGAS_ARSIP'),
  async (req: AuthRequest, res) => {
    try {
      const loanId = String(req.params.id);
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';
      if (reason.length < 3) {
        res.status(400).json({ error: 'Alasan revisi Berita Acara wajib diisi.' });
        return;
      }

      const appUrl = `${req.protocol}://${req.get('host')}`;
      const newDoc = await db.transaction(async (tx) => {
        const [loan] = await tx
          .select()
          .from(loanRequests)
          .where(and(eq(loanRequests.id, loanId), isNull(loanRequests.deletedAt)))
          .limit(1);
        if (!loan) throw new Error('Transaksi tidak ditemukan.');

        const [latestDoc] = await tx
          .select()
          .from(loanDocuments)
          .where(
            and(
              eq(loanDocuments.loanRequestId, loanId),
              eq(loanDocuments.isLatest, true),
              like(loanDocuments.documentNumber, 'BA-PJM/%')
            )
          )
          .limit(1);

        if (!latestDoc) throw new Error('Berita Acara belum pernah diterbitkan.');

        await tx
          .update(loanDocuments)
          .set({ isLatest: false, updatedAt: new Date() })
          .where(
            and(
              eq(loanDocuments.loanRequestId, loanId),
              like(loanDocuments.documentNumber, 'BA-PJM/%')
            )
          );

        const nextRev = latestDoc.revisionNumber + 1;
        const verificationToken = crypto.randomUUID();

        const newSnapshot: BeritaAcaraSnapshot = {
          ...latestDoc.snapshotPayload,
          revisionNumber: nextRev,
          plannedReturnDate: loan.plannedReturnDate.toISOString(),
          purpose: loan.purpose,
          officer: {
            fullName: req.user!.fullName,
            nip: req.user!.nip,
            jabatan: req.user!.jabatan,
          },
        };

        const { filePath } = await saveBeritaAcaraPdfToFile(
          newSnapshot,
          verificationToken,
          process.env.APP_URL || appUrl
        );

        const [inserted] = await tx
          .insert(loanDocuments)
          .values({
            loanRequestId: loanId,
            documentNumber: latestDoc.documentNumber,
            revisionNumber: nextRev,
            revisionReason: reason,
            verificationToken,
            snapshotPayload: newSnapshot,
            filePath,
            issuedById: req.user!.id,
            issuedAt: new Date(),
            isLatest: true,
          })
          .returning();

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'BERITA_ACARA_REVISE',
            entityType: 'loan_documents',
            entityId: inserted.id,
            description: `Menerbitkan revisi ke-${nextRev} Berita Acara ${inserted.documentNumber}. Alasan: ${reason}`,
            ipAddress: getClientIp(req),
          },
          tx
        );

        return inserted;
      });

      res.status(201).json({ document: newDoc });
    } catch (err: any) {
      console.error('Revise Berita Acara error:', err);
      res.status(400).json({ error: err?.message || 'Gagal merevisi Berita Acara.' });
    }
  }
);

// --- Preview / Download Berita Acara PDF ---
router.get('/:id/documents/:docId/pdf', async (req: AuthRequest, res) => {
  try {
    const loanId = String(req.params.id);
    const docId = String(req.params.docId);

    const [loan] = await db
      .select()
      .from(loanRequests)
      .where(and(eq(loanRequests.id, loanId), isNull(loanRequests.deletedAt)))
      .limit(1);

    if (!loan) {
      res.status(404).json({ error: 'Transaksi tidak ditemukan.' });
      return;
    }

    if (req.user!.roleCode === 'USER_PEMINJAM' && loan.borrowerId !== req.user!.id) {
      res.status(403).json({ error: 'Akses dokumen ditolak.' });
      return;
    }

    const [doc] = await db
      .select()
      .from(loanDocuments)
      .where(and(eq(loanDocuments.id, docId), eq(loanDocuments.loanRequestId, loanId)))
      .limit(1);

    if (!doc) {
      res.status(404).json({ error: 'Dokumen Berita Acara tidak ditemukan.' });
      return;
    }

    const appUrl = `${req.protocol}://${req.get('host')}`;
    const pdfBuffer = await generateBeritaAcaraPdfBuffer(
      doc.snapshotPayload,
      doc.verificationToken,
      process.env.APP_URL || appUrl
    );

    const download = req.query.download === '1';
    const safeFileName = `${doc.documentNumber.replace(/[^a-zA-Z0-9_-]/g, '_')}_rev${doc.revisionNumber}.pdf`;

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader(
      'Content-Disposition',
      `${download ? 'attachment' : 'inline'}; filename="${safeFileName}"`
    );
    res.send(pdfBuffer);
  } catch (err) {
    console.error('Get Berita Acara PDF error:', err);
    res.status(500).json({ error: 'Gagal memuat file PDF Berita Acara.' });
  }
});

// --- Request Return (Supports Partial Return per Item, e.g., BT first, SU later) ---
const returnRequestSchema = z.object({
  loanItemIds: z.array(z.string().uuid()).min(1, 'Pilih minimal 1 arsip untuk dikembalikan.'),
  notes: z.string().trim().max(500).optional(),
});

router.post('/:id/return-request', async (req: AuthRequest, res) => {
  try {
    const loanId = String(req.params.id);
    const parsed = returnRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Pilih minimal satu item arsip untuk dikembalikan.' });
      return;
    }

    const { loanItemIds, notes } = parsed.data;
    const ip = getClientIp(req);

    const retTx = await db.transaction(async (tx) => {
      const [loan] = await tx
        .select()
        .from(loanRequests)
        .where(and(eq(loanRequests.id, loanId), isNull(loanRequests.deletedAt)))
        .for('update');

      if (!loan) throw new Error('Transaksi peminjaman tidak ditemukan.');
      if (req.user!.roleCode === 'USER_PEMINJAM' && loan.borrowerId !== req.user!.id) {
        throw new Error('Anda hanya dapat mengajukan pengembalian untuk pinjaman Anda sendiri.');
      }

      if (loan.status !== 'SEDANG_DIPINJAM' && loan.status !== 'MENUNGGU_PENGEMBALIAN') {
        throw new Error('Status transaksi saat ini tidak memungkinkan pengajuan pengembalian.');
      }

      const targetItems = await tx
        .select()
        .from(loanItems)
        .where(and(eq(loanItems.loanRequestId, loanId), inArray(loanItems.id, loanItemIds)));

      if (targetItems.length !== loanItemIds.length) {
        throw new Error('Sebagian item arsip tidak valid.');
      }

      for (const it of targetItems) {
        if (it.itemStatus !== 'DIPINJAM') {
          throw new Error(
            `Arsip ${it.snapshotKodeArsip} tidak berstatus Sedang Dipinjam (Status: ${it.itemStatus}).`
          );
        }
      }

      const returnNumber = await generateReturnNumber(tx);
      const [createdRet] = await tx
        .insert(returnTransactions)
        .values({
          returnNumber,
          loanRequestId: loanId,
          requestedById: req.user!.id,
          status: 'MENUNGGU_PEMERIKSAAN',
          returnDate: new Date(),
          notes: notes || null,
        })
        .returning();

      for (const it of targetItems) {
        await tx.insert(returnItems).values({
          returnTransactionId: createdRet.id,
          loanItemId: it.id,
          archiveId: it.archiveId,
          condition: 'BAIK',
          completeness: 'LENGKAP',
        });
      }

      await tx
        .update(loanItems)
        .set({ itemStatus: 'MENUNGGU_PENGEMBALIAN', updatedAt: new Date() })
        .where(inArray(loanItems.id, loanItemIds));

      await tx
        .update(loanRequests)
        .set({ status: 'MENUNGGU_PENGEMBALIAN', updatedAt: new Date() })
        .where(eq(loanRequests.id, loanId));

      await tx.insert(loanTransactions).values({
        loanRequestId: loanId,
        action: 'RETURN_REQUESTED',
        actorId: req.user!.id,
        notes: `Pengajuan pengembalian ${returnNumber} untuk ${targetItems.length} item (${targetItems
          .map((i) => i.snapshotKodeArsip)
          .join(', ')}).`,
      });

      const officerList = await tx
        .select({ id: users.id })
        .from(users)
        .where(
          and(
            inArray(users.roleCode, ['PETUGAS_ARSIP', 'ADMIN_KANTOR']),
            eq(users.isActive, true),
            isNull(users.deletedAt)
          )
        );

      const createdNotifs: RealtimeNotificationPayload[] = [];
      for (const p of officerList) {
        const [notif] = await tx
          .insert(notifications)
          .values({
            userId: p.id,
            title: 'Pengajuan Pengembalian Arsip',
            message: `${loan.borrowerName} mengajukan pengembalian ${targetItems.length} arsip (${returnNumber}).`,
            type: 'INFO',
            relatedEntity: 'return_transactions',
            relatedId: createdRet.id,
          })
          .returning();
        createdNotifs.push(notif);
      }

      await recordAuditLog(
        {
          userId: req.user!.id,
          userName: req.user!.fullName,
          userRole: req.user!.roleCode,
          action: 'LOAN_RETURN_REQUEST',
          entityType: 'return_transactions',
          entityId: createdRet.id,
          description: `Mengajukan pengembalian ${returnNumber} untuk transaksi ${loan.requestNumber}.`,
          ipAddress: ip,
          afterData: { items: targetItems.map((i) => i.snapshotKodeArsip) },
        },
        tx
      );

      return { createdRet, createdNotifs };
    });

    if (retTx.createdNotifs.length > 0) {
      pushNotificationsToUsers(retTx.createdNotifs);
      broadcastDataRefresh('loan:return_requested');
    }

    res.status(201).json({ returnTransaction: retTx.createdRet });
  } catch (err: any) {
    console.error('Return request error:', err);
    res.status(400).json({ error: err?.message || 'Gagal mengajukan pengembalian.' });
  }
});

// --- Confirm Return Inspection (Petugas Arsip inspects condition per item) ---
const confirmReturnSchema = z.object({
  notes: z.string().trim().max(500).optional(),
  items: z
    .array(
      z.object({
        returnItemId: z.string().uuid(),
        condition: z.enum(['BAIK', 'BAIK_DENGAN_CATATAN', 'RUSAK', 'TIDAK_LENGKAP']),
        completeness: z.enum(['LENGKAP', 'TIDAK_LENGKAP']),
        notes: z.string().trim().max(400).optional(),
      })
    )
    .min(1),
});

router.post(
  '/returns/:returnId/confirm',
  requireRole('ADMIN_KANTOR', 'PETUGAS_ARSIP'),
  async (req: AuthRequest, res) => {
    try {
      const returnId = String(req.params.returnId);
      const parsed = confirmReturnSchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ error: 'Data pemeriksaan pengembalian tidak valid.' });
        return;
      }

      const ip = getClientIp(req);
      const appUrl = `${req.protocol}://${req.get('host')}`;

      const outcome = await db.transaction(async (tx) => {
        const [retTx] = await tx
          .select()
          .from(returnTransactions)
          .where(eq(returnTransactions.id, returnId))
          .for('update');

        if (!retTx) throw new Error('Transaksi pengembalian tidak ditemukan.');
        if (retTx.status !== 'MENUNGGU_PEMERIKSAAN') {
          throw new Error('Pengembalian ini sudah dikonfirmasi sebelumnya.');
        }

        const [loan] = await tx
          .select()
          .from(loanRequests)
          .where(and(eq(loanRequests.id, retTx.loanRequestId), isNull(loanRequests.deletedAt)))
          .for('update');

        if (!loan) throw new Error('Transaksi peminjaman terkait tidak ditemukan.');

        const existingRetItems = await tx
          .select()
          .from(returnItems)
          .where(eq(returnItems.returnTransactionId, returnId));

        const inputMap = new Map(parsed.data.items.map((i) => [i.returnItemId, i]));
        const now = new Date();

        for (const ri of existingRetItems) {
          const inspection = inputMap.get(ri.id);
          if (!inspection) {
            throw new Error('Semua item pada transaksi pengembalian wajib diperiksa.');
          }

          await tx
            .update(returnItems)
            .set({
              condition: inspection.condition,
              completeness: inspection.completeness,
              notes: inspection.notes || null,
              inspectedById: req.user!.id,
              inspectedAt: now,
              updatedAt: now,
            })
            .where(eq(returnItems.id, ri.id));

          await tx
            .update(loanItems)
            .set({
              itemStatus: 'DIKEMBALIKAN',
              returnedAt: now,
              returnCondition: inspection.condition,
              returnNotes: inspection.notes || null,
              updatedAt: now,
            })
            .where(eq(loanItems.id, ri.loanItemId));

          // Return archive to TERSEDIA so it can be borrowed again (condition recorded in history)
          await tx
            .update(archives)
            .set({
              status: 'TERSEDIA',
              updatedById: req.user!.id,
              updatedAt: now,
            })
            .where(eq(archives.id, ri.archiveId));
        }

        await tx
          .update(returnTransactions)
          .set({
            status: 'SELESAI',
            receivedById: req.user!.id,
            confirmedAt: now,
            notes: parsed.data.notes || retTx.notes,
            updatedAt: now,
          })
          .where(eq(returnTransactions.id, returnId));

        // Check if ALL items in this loan are now DIKEMBALIKAN
        const allLoanItems = await tx
          .select()
          .from(loanItems)
          .where(eq(loanItems.loanRequestId, loan.id));

        const remainingOut = allLoanItems.filter((it) => it.itemStatus !== 'DIKEMBALIKAN');
        const hasPendingOtherReturns = remainingOut.some(
          (it) => it.itemStatus === 'MENUNGGU_PENGEMBALIAN'
        );

        const nextLoanStatus =
          remainingOut.length === 0
            ? 'SELESAI'
            : hasPendingOtherReturns
              ? 'MENUNGGU_PENGEMBALIAN'
              : 'SEDANG_DIPINJAM';

        await tx
          .update(loanRequests)
          .set({
            status: nextLoanStatus,
            completedAt: remainingOut.length === 0 ? now : null,
            updatedAt: now,
          })
          .where(eq(loanRequests.id, loan.id));

        // Issue Berita Acara Pengembalian Arsip (BA-KMB/ARSIP/...)
        const [settings] = await tx.select().from(officeSettings).limit(1);
        const returnDocNumber = await generateBeritaAcaraReturnNumber(tx);
        const verificationToken = crypto.randomUUID();
        const loanItemMap = new Map(allLoanItems.map((li) => [li.id, li]));

        const returnSnapshot: BeritaAcaraSnapshot = {
          documentType: 'PENGEMBALIAN',
          documentNumber: returnDocNumber,
          revisionNumber: 1,
          requestNumber: loan.requestNumber,
          returnNumber: retTx.returnNumber,
          officeName: settings?.officeName || 'KANTOR PERTANAHAN KABUPATEN INDRAMAYU',
          ministryName:
            settings?.ministryName ||
            'KEMENTERIAN AGRARIA DAN TATA RUANG / BADAN PERTANAHAN NASIONAL',
          officeAddress: settings?.officeAddress || '-',
          approvalDate: (loan.approvedAt || loan.requestDate).toISOString(),
          handoverDate: loan.handedOverAt ? loan.handedOverAt.toISOString() : null,
          plannedReturnDate: loan.plannedReturnDate.toISOString(),
          returnDate: now.toISOString(),
          returnNotes: parsed.data.notes || retTx.notes || null,
          borrower: {
            fullName: loan.borrowerName,
            nip: loan.borrowerNip,
            jabatan: loan.borrowerJabatan,
            unitKerja: loan.borrowerUnitKerja,
          },
          officer: {
            fullName: req.user!.fullName,
            nip: req.user!.nip,
            jabatan: req.user!.jabatan,
          },
          purpose: loan.purpose,
          items: existingRetItems.map((ri, idx) => {
            const li = loanItemMap.get(ri.loanItemId);
            const insp = inputMap.get(ri.id);
            return {
              no: idx + 1,
              jenisArsip: li?.snapshotCategoryName || '-',
              kodeArsip: li?.snapshotKodeArsip || '-',
              desa: li?.snapshotDesa || '-',
              kecamatan: li?.snapshotKecamatan || '-',
              namaPemegangHak: li?.snapshotPemegangHak || '-',
              nomorHak: li?.snapshotNomorHak || '-',
              nomorSuratUkur: li?.snapshotNomorSu || '-',
              keterangan: insp?.notes || li?.snapshotKeterangan || '-',
              condition: insp?.condition || 'BAIK',
              completeness: insp?.completeness || 'LENGKAP',
            };
          }),
        };

        const { filePath } = await saveBeritaAcaraPdfToFile(
          returnSnapshot,
          verificationToken,
          process.env.APP_URL || appUrl
        );

        const [returnDoc] = await tx
          .insert(loanDocuments)
          .values({
            loanRequestId: loan.id,
            documentNumber: returnDocNumber,
            revisionNumber: 1,
            verificationToken,
            snapshotPayload: returnSnapshot,
            filePath,
            issuedById: req.user!.id,
            issuedAt: now,
            isLatest: true,
          })
          .returning();

        await tx.insert(loanTransactions).values({
          loanRequestId: loan.id,
          action: remainingOut.length === 0 ? 'FULL_RETURN' : 'PARTIAL_RETURN',
          actorId: req.user!.id,
          notes:
            remainingOut.length === 0
              ? `Seluruh arsip (${allLoanItems.length} item) telah dikembalikan dan diperiksa. Berita Acara Pengembalian ${returnDocNumber} diterbitkan.`
              : `Pengembalian sebagian (${existingRetItems.length} item) dikonfirmasi (${returnDocNumber}). Masih tersisa ${remainingOut.length} item dipinjam.`,
        });

        const [borrowerNotif] = await tx
          .insert(notifications)
          .values({
            userId: loan.borrowerId,
            title:
              remainingOut.length === 0
                ? 'Pengembalian Arsip Selesai'
                : 'Pengembalian Sebagian Dikonfirmasi',
            message:
              remainingOut.length === 0
                ? `Seluruh arsip untuk ${loan.requestNumber} telah diterima. Berita Acara Pengembalian ${returnDocNumber} telah diterbitkan.`
                : `${existingRetItems.length} item arsip dari ${loan.requestNumber} telah diterima (${returnDocNumber}). Sisa ${remainingOut.length} item masih aktif dipinjam.`,
            type: 'SUCCESS',
            relatedEntity: 'loan_requests',
            relatedId: loan.id,
          })
          .returning();

        // Also notify officers so all officer screens get an instant return-confirmed alert
        const otherOfficers = await tx
          .select({ id: users.id })
          .from(users)
          .where(
            and(
              inArray(users.roleCode, ['PETUGAS_ARSIP', 'ADMIN_KANTOR']),
              eq(users.isActive, true),
              isNull(users.deletedAt)
            )
          );

        const createdNotifs: RealtimeNotificationPayload[] = [borrowerNotif];
        for (const off of otherOfficers) {
          if (off.id === loan.borrowerId) continue;
          const [offNotif] = await tx
            .insert(notifications)
            .values({
              userId: off.id,
              title:
                remainingOut.length === 0
                  ? 'Pengembalian Arsip Diterima'
                  : 'Pengembalian Sebagian Diterima',
              message: `${existingRetItems.length} arsip (${loan.requestNumber} - ${loan.borrowerName}) telah dikembalikan (${returnDocNumber}).`,
              type: 'SUCCESS',
              relatedEntity: 'loan_requests',
              relatedId: loan.id,
            })
            .returning();
          createdNotifs.push(offNotif);
        }

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'LOAN_RETURN_CONFIRM',
            entityType: 'return_transactions',
            entityId: returnId,
            description: `Mengonfirmasi pengembalian ${retTx.returnNumber} (${existingRetItems.length} arsip) dan menerbitkan Berita Acara ${returnDocNumber}. Status transaksi: ${nextLoanStatus}.`,
            ipAddress: ip,
            afterData: {
              loanStatus: nextLoanStatus,
              remainingItems: remainingOut.length,
              returnDocumentNumber: returnDocNumber,
            },
          },
          tx
        );

        return {
          loanStatus: nextLoanStatus,
          remainingCount: remainingOut.length,
          document: {
            ...returnDoc,
            documentType: 'PENGEMBALIAN' as const,
            returnNumber: retTx.returnNumber,
          },
          createdNotifs,
        };
      });

      pushNotificationsToUsers(outcome.createdNotifs);
      broadcastDataRefresh('loan:return_confirmed');

      res.json({
        loanStatus: outcome.loanStatus,
        remainingCount: outcome.remainingCount,
        document: outcome.document,
      });
    } catch (err: any) {
      console.error('Confirm return error:', err);
      res.status(400).json({ error: err?.message || 'Gagal mengonfirmasi pengembalian.' });
    }
  }
);

// --- Admin-only: Soft-Delete Single Loan Log ---
router.delete(
  '/:id',
  requireRole('ADMIN_KANTOR'),
  async (req: AuthRequest, res) => {
    try {
      const loanId = String(req.params.id);
      const reason =
        typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 300) : null;
      const ip = getClientIp(req);

      await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(loanRequests)
          .where(and(eq(loanRequests.id, loanId), isNull(loanRequests.deletedAt)))
          .limit(1);

        if (!existing) {
          throw new Error('NOT_FOUND');
        }

        if (ACTIVE_CUSTODY_STATUSES.has(existing.status)) {
          throw new Error('ACTIVE_CUSTODY');
        }

        const now = new Date();
        await tx
          .update(loanRequests)
          .set({
            deletedAt: now,
            deletedById: req.user!.id,
            deleteReason: reason,
            updatedAt: now,
          })
          .where(eq(loanRequests.id, loanId));

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'LOAN_DELETE',
            entityType: 'loan_requests',
            entityId: loanId,
            description: `Menghapus log peminjaman ${existing.requestNumber} (${existing.borrowerName}) ke Log Peminjaman Terhapus.${reason ? ` Alasan: ${reason}` : ''}`,
            ipAddress: ip,
            beforeData: {
              requestNumber: existing.requestNumber,
              status: existing.status,
              borrowerName: existing.borrowerName,
            },
            afterData: { deletedAt: now.toISOString(), reason },
          },
          tx
        );
      });

      broadcastDataRefresh('loan:deleted');
      res.json({ success: true });
    } catch (err: any) {
      if (err?.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Log peminjaman tidak ditemukan.' });
        return;
      }
      if (err?.message === 'ACTIVE_CUSTODY') {
        res.status(409).json({
          error:
            'Log peminjaman yang masih aktif dipinjam atau siap diambil tidak dapat dihapus sebelum diselesaikan atau dibatalkan.',
        });
        return;
      }
      console.error('Delete loan error:', err);
      res.status(500).json({ error: 'Gagal menghapus log peminjaman.' });
    }
  }
);

// --- Admin-only: Restore Single Soft-Deleted Loan Log ---
router.post(
  '/:id/restore',
  requireRole('ADMIN_KANTOR'),
  async (req: AuthRequest, res) => {
    try {
      const loanId = String(req.params.id);
      const ip = getClientIp(req);

      const restored = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(loanRequests)
          .where(and(eq(loanRequests.id, loanId), isNotNull(loanRequests.deletedAt)))
          .limit(1);

        if (!existing) {
          throw new Error('NOT_FOUND');
        }

        const [row] = await tx
          .update(loanRequests)
          .set({
            deletedAt: null,
            deletedById: null,
            deleteReason: null,
            updatedAt: new Date(),
          })
          .where(eq(loanRequests.id, loanId))
          .returning();

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'LOAN_RESTORE',
            entityType: 'loan_requests',
            entityId: loanId,
            description: `Memulihkan log peminjaman ${existing.requestNumber} (${existing.borrowerName}) dari Log Peminjaman Terhapus.`,
            ipAddress: ip,
            beforeData: {
              deletedAt: existing.deletedAt,
              deleteReason: existing.deleteReason,
            },
            afterData: { status: existing.status },
          },
          tx
        );

        return row;
      });

      broadcastDataRefresh('loan:restored');
      res.json({ success: true, loan: restored });
    } catch (err: any) {
      if (err?.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Log peminjaman terhapus tidak ditemukan.' });
        return;
      }
      console.error('Restore loan error:', err);
      res.status(500).json({ error: 'Gagal memulihkan log peminjaman.' });
    }
  }
);

// --- Admin-only: Permanently Delete Single Loan Log ---
router.delete(
  '/:id/permanent',
  requireRole('ADMIN_KANTOR'),
  async (req: AuthRequest, res) => {
    try {
      const loanId = String(req.params.id);
      const ip = getClientIp(req);

      const filePaths = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select()
          .from(loanRequests)
          .where(and(eq(loanRequests.id, loanId), isNotNull(loanRequests.deletedAt)))
          .limit(1);

        if (!existing) {
          throw new Error('NOT_FOUND');
        }

        const paths = await permanentlyDeleteLoans(tx, [existing]);

        await recordAuditLog(
          {
            userId: req.user!.id,
            userName: req.user!.fullName,
            userRole: req.user!.roleCode,
            action: 'LOAN_PERMANENT_DELETE',
            entityType: 'loan_requests',
            entityId: loanId,
            description: `Menghapus permanen log peminjaman ${existing.requestNumber} (${existing.borrowerName}) beserta seluruh dokumen terkait.`,
            ipAddress: ip,
            beforeData: {
              requestNumber: existing.requestNumber,
              borrowerName: existing.borrowerName,
              status: existing.status,
            },
          },
          tx
        );

        return paths;
      });

      cleanupDocumentFiles(filePaths);
      broadcastDataRefresh('loan:purged');
      res.json({ success: true });
    } catch (err: any) {
      if (err?.message === 'NOT_FOUND') {
        res.status(404).json({ error: 'Log peminjaman terhapus tidak ditemukan.' });
        return;
      }
      if (err?.code === 'ACTIVE_CUSTODY') {
        res.status(409).json({ error: err.message });
        return;
      }
      console.error('Permanent delete loan error:', err);
      res.status(500).json({ error: 'Gagal menghapus log peminjaman secara permanen.' });
    }
  }
);

export default router;
