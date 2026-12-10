import { Router } from 'express';
import { and, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { db } from '../../db/index.ts';
import {
  archives,
  loanRequests,
  notifications,
  returnTransactions,
  users,
} from '../../db/schema.ts';
import { AuthRequest, requireAuth } from '../auth.ts';

const router = Router();
router.use(requireAuth);

router.get('/stats', async (req: AuthRequest, res) => {
  try {
    const role = req.user!.roleCode;
    const userId = req.user!.id;

    // Archive breakdown (relevant to Admin & Petugas)
    const archiveRows = await db
      .select({
        categoryCode: archives.categoryCode,
        status: archives.status,
        count: sql<number>`count(*)::int`,
      })
      .from(archives)
      .where(isNull(archives.deletedAt))
      .groupBy(archives.categoryCode, archives.status);

    let totalArchives = 0;
    let totalBT = 0;
    let totalSU = 0;
    let totalWarkah = 0;
    let totalCustom = 0;
    let availableArchives = 0;
    let loanedArchives = 0;

    for (const row of archiveRows) {
      totalArchives += row.count;
      if (row.categoryCode === 'BT') totalBT += row.count;
      else if (row.categoryCode === 'SU') totalSU += row.count;
      else if (row.categoryCode === 'WARKAH') totalWarkah += row.count;
      else totalCustom += row.count;

      if (row.status === 'TERSEDIA') availableArchives += row.count;
      if (row.status === 'DIPINJAM' || row.status === 'DIPESAN') loanedArchives += row.count;
    }

    // Loan status counts (excluding soft-deleted loan logs)
    const loanBaseCondition =
      role === 'USER_PEMINJAM'
        ? and(eq(loanRequests.borrowerId, userId), isNull(loanRequests.deletedAt))
        : isNull(loanRequests.deletedAt);

    const loanRows = await db
      .select({
        status: loanRequests.status,
        count: sql<number>`count(*)::int`,
      })
      .from(loanRequests)
      .where(loanBaseCondition)
      .groupBy(loanRequests.status);

    const statusMap: Record<string, number> = {};
    let totalLoans = 0;
    for (const row of loanRows) {
      statusMap[row.status] = row.count;
      if (row.status !== 'DRAFT' && row.status !== 'DIBATALKAN') {
        totalLoans += row.count;
      }
    }

    const overdueCondition = and(
      isNull(loanRequests.deletedAt),
      inArray(loanRequests.status, ['SEDANG_DIPINJAM', 'MENUNGGU_PENGEMBALIAN']),
      sql`${loanRequests.plannedReturnDate} < NOW()`,
      ...(role === 'USER_PEMINJAM' ? [eq(loanRequests.borrowerId, userId)] : [])
    );

    const [{ overdueCount }] = await db
      .select({ overdueCount: sql<number>`count(*)::int` })
      .from(loanRequests)
      .where(overdueCondition);

    const [{ pendingReturnCount }] = await db
      .select({ pendingReturnCount: sql<number>`count(*)::int` })
      .from(returnTransactions)
      .innerJoin(loanRequests, eq(returnTransactions.loanRequestId, loanRequests.id))
      .where(
        and(
          eq(returnTransactions.status, 'MENUNGGU_PEMERIKSAAN'),
          isNull(loanRequests.deletedAt)
        )
      );

    const [{ userCount }] = await db
      .select({ userCount: sql<number>`count(*)::int` })
      .from(users)
      .where(and(eq(users.isActive, true), isNull(users.deletedAt)));

    // Monthly loan trend for last 6 months
    const monthlyTrend = await db.execute<{ month: string; count: number }>(sql`
      SELECT TO_CHAR(DATE_TRUNC('month', request_date), 'YYYY-MM') AS month,
             COUNT(*)::int AS count
      FROM loan_requests
      WHERE deleted_at IS NULL
        AND status NOT IN ('DRAFT', 'DIBATALKAN')
        AND request_date >= NOW() - INTERVAL '6 months'
        ${role === 'USER_PEMINJAM' ? sql`AND borrower_id = ${userId}` : sql``}
      GROUP BY DATE_TRUNC('month', request_date)
      ORDER BY month ASC
    `);

    const recentLoans = await db
      .select()
      .from(loanRequests)
      .where(loanBaseCondition)
      .orderBy(desc(loanRequests.createdAt))
      .limit(6);

    res.json({
      role,
      archives: {
        total: totalArchives,
        totalBT,
        totalSU,
        totalWarkah,
        totalCustom,
        available: availableArchives,
        loaned: loanedArchives,
      },
      loans: {
        total: totalLoans,
        draft: statusMap['DRAFT'] || 0,
        waitingApproval: statusMap['MENUNGGU_PERSETUJUAN'] || 0,
        approved: (statusMap['DISETUJUI'] || 0) + (statusMap['SIAP_DIAMBIL'] || 0),
        active:
          (statusMap['SEDANG_DIPINJAM'] || 0) + (statusMap['MENUNGGU_PENGEMBALIAN'] || 0),
        completed: statusMap['SELESAI'] || 0,
        rejected: statusMap['DITOLAK'] || 0,
        overdue: overdueCount || 0,
        pendingReturnInspection: pendingReturnCount || 0,
      },
      userCount,
      monthlyTrend: monthlyTrend.rows,
      recentLoans,
    });
  } catch (err) {
    console.error('Dashboard stats error:', err);
    res.status(500).json({ error: 'Gagal memuat statistik dashboard.' });
  }
});

router.get('/notifications', async (req: AuthRequest, res) => {
  try {
    const list = await db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, req.user!.id))
      .orderBy(desc(notifications.createdAt))
      .limit(30);

    res.json({ notifications: list });
  } catch (err) {
    console.error('Notifications error:', err);
    res.status(500).json({ error: 'Gagal memuat notifikasi.' });
  }
});

router.patch('/notifications/:id/read', async (req: AuthRequest, res) => {
  try {
    const id = String(req.params.id);
    if (id === 'all') {
      await db
        .update(notifications)
        .set({ isRead: true })
        .where(eq(notifications.userId, req.user!.id));
    } else {
      await db
        .update(notifications)
        .set({ isRead: true })
        .where(and(eq(notifications.id, id), eq(notifications.userId, req.user!.id)));
    }
    res.json({ success: true });
  } catch (err) {
    console.error('Read notification error:', err);
    res.status(500).json({ error: 'Gagal menandai notifikasi.' });
  }
});

export default router;
