import fs from 'fs';
import os from 'os';
import path from 'path';
import { Router } from 'express';
import { and, desc, eq, ilike, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import {
  archiveCategories,
  archiveRelations,
  archives,
  auditLogs,
  documentSequences,
  loanDocuments,
  loanItems,
  loanRequests,
  loanTransactions,
  notifications,
  officeSettings,
  returnItems,
  returnTransactions,
  roles,
  users,
} from '../../db/schema.ts';
import {
  AuthRequest,
  getClientIp,
  recordAuditLog,
  requireAuth,
  requireRole,
} from '../auth.ts';
import { clearDemoData, seedDemoData } from '../seed.ts';

const router = Router();
router.use(requireAuth);
router.use(requireRole('ADMIN_KANTOR'));

const IS_SERVERLESS = Boolean(
  process.env.NETLIFY || process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.VERCEL
);
const BASE_BACKUP_DIR = process.env.BACKUP_DIR?.trim()
  ? path.resolve(process.cwd(), process.env.BACKUP_DIR.trim())
  : IS_SERVERLESS
    ? path.join(os.tmpdir(), 'arsip-manis-backups')
    : path.resolve(process.cwd(), './data/backups');

function ensureBackupDir(): string {
  if (!fs.existsSync(BASE_BACKUP_DIR)) {
    fs.mkdirSync(BASE_BACKUP_DIR, { recursive: true });
  }
  return BASE_BACKUP_DIR;
}

function resolveSafeBackupPath(fileName: string): string {
  const dir = ensureBackupDir();
  const safeName = path.basename(fileName);
  const resolved = path.resolve(dir, safeName);
  if (!resolved.startsWith(dir + path.sep)) {
    throw new Error('Nama file backup tidak valid.');
  }
  return resolved;
}

// --- Audit Trail ---
router.get('/audit-logs', async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));
    const offset = (page - 1) * limit;

    const action = typeof req.query.action === 'string' ? req.query.action : '';
    const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';

    const conds = [];
    if (action && action !== 'ALL') conds.push(eq(auditLogs.action, action));
    if (search) conds.push(ilike(auditLogs.description, `%${search}%`));

    const whereClause = conds.length > 0 ? and(...conds) : undefined;

    const [{ total }] = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(auditLogs)
      .where(whereClause);

    const logs = await db
      .select()
      .from(auditLogs)
      .where(whereClause)
      .orderBy(desc(auditLogs.createdAt))
      .limit(limit)
      .offset(offset);

    res.json({
      logs,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    });
  } catch (err) {
    console.error('Audit logs error:', err);
    res.status(500).json({ error: 'Gagal memuat audit trail.' });
  }
});

// --- Office Settings ---
router.get('/settings', async (_req, res) => {
  try {
    const [settings] = await db.select().from(officeSettings).limit(1);
    const [{ demoArchiveCount }] = await db
      .select({ demoArchiveCount: sql<number>`count(*)::int` })
      .from(archives)
      .where(eq(archives.isDemo, true));
    const [{ demoUserCount }] = await db
      .select({ demoUserCount: sql<number>`count(*)::int` })
      .from(users)
      .where(eq(users.isDemo, true));

    res.json({
      settings,
      hasDemoData: demoArchiveCount > 0 || demoUserCount > 0,
      demoStats: { archives: demoArchiveCount, users: demoUserCount },
    });
  } catch (err) {
    console.error('Get settings error:', err);
    res.status(500).json({ error: 'Gagal memuat pengaturan kantor.' });
  }
});

const settingsUpdateSchema = z.object({
  officeName: z.string().trim().min(3).max(200),
  ministryName: z.string().trim().min(3).max(250),
  officeAddress: z.string().trim().min(5).max(300),
  officePhone: z.string().trim().max(50).optional(),
  officeEmail: z.string().trim().max(120).optional(),
  headOfArchiveName: z.string().trim().max(150).optional(),
  headOfArchiveNip: z.string().trim().max(50).optional(),
  defaultLoanDays: z.number().int().min(1).max(90),
  backupScheduleCron: z.string().trim().min(5).max(50),
  backupRetentionDays: z.number().int().min(1).max(365),
});

router.patch('/settings', async (req: AuthRequest, res) => {
  try {
    const parsed = settingsUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Data pengaturan kantor tidak valid.' });
      return;
    }

    const [existing] = await db.select().from(officeSettings).limit(1);
    if (!existing) {
      res.status(404).json({ error: 'Pengaturan belum diinisialisasi.' });
      return;
    }

    const [updated] = await db
      .update(officeSettings)
      .set({
        ...parsed.data,
        updatedById: req.user!.id,
        updatedAt: new Date(),
      })
      .where(eq(officeSettings.id, existing.id))
      .returning();

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleCode,
      action: 'SETTINGS_UPDATE',
      entityType: 'office_settings',
      entityId: updated.id,
      description: 'Admin memperbarui pengaturan instansi dan kebijakan backup.',
      ipAddress: getClientIp(req),
      beforeData: existing as unknown as Record<string, unknown>,
      afterData: updated as unknown as Record<string, unknown>,
    });

    res.json({ settings: updated });
  } catch (err) {
    console.error('Update settings error:', err);
    res.status(500).json({ error: 'Gagal menyimpan pengaturan.' });
  }
});

// --- Demo Data Management (Load & Clear) ---
router.post('/demo/seed', async (req: AuthRequest, res) => {
  try {
    const demoPassword =
      typeof req.body?.demoPassword === 'string' && req.body.demoPassword.length >= 8
        ? req.body.demoPassword
        : '';

    if (!demoPassword) {
      res.status(400).json({
        error: 'Masukkan kata sandi pengujian (minimal 8 karakter) untuk akun demo.',
      });
      return;
    }

    const result = await seedDemoData(req.user!, demoPassword, getClientIp(req));
    res.status(201).json(result);
  } catch (err: any) {
    console.error('Demo seed error:', err);
    res.status(400).json({ error: err?.message || 'Gagal memuat data demo.' });
  }
});

router.post('/demo/clear', async (req: AuthRequest, res) => {
  try {
    const result = await clearDemoData(req.user!, getClientIp(req));
    res.json(result);
  } catch (err: any) {
    console.error('Demo clear error:', err);
    res.status(500).json({ error: err?.message || 'Gagal menghapus data demo.' });
  }
});

// --- Backup Management ---
router.get('/backups', async (_req, res) => {
  try {
    const dir = ensureBackupDir();
    const files = fs
      .readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((name) => {
        const stat = fs.statSync(path.join(dir, name));
        return {
          fileName: name,
          sizeBytes: stat.size,
          createdAt: stat.mtime.toISOString(),
        };
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const [settings] = await db.select().from(officeSettings).limit(1);
    res.json({
      backups: files,
      lastBackupAt: settings?.lastBackupAt || null,
      lastBackupStatus: settings?.lastBackupStatus || null,
      lastBackupMessage: settings?.lastBackupMessage || null,
    });
  } catch (err) {
    console.error('List backups error:', err);
    res.status(500).json({ error: 'Gagal memuat daftar backup.' });
  }
});

router.post('/backups/trigger', async (req: AuthRequest, res) => {
  const dir = ensureBackupDir();
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const fileName = `sipar_backup_${timestamp}.json`;

  try {
    const payload = {
      exportedAt: new Date().toISOString(),
      exportedBy: req.user!.fullName,
      version: '1.0',
      data: {
        roles: await db.select().from(roles),
        users: await db.select().from(users),
        archiveCategories: await db.select().from(archiveCategories),
        archives: await db.select().from(archives),
        archiveRelations: await db.select().from(archiveRelations),
        documentSequences: await db.select().from(documentSequences),
        loanRequests: await db.select().from(loanRequests),
        loanItems: await db.select().from(loanItems),
        loanTransactions: await db.select().from(loanTransactions),
        returnTransactions: await db.select().from(returnTransactions),
        returnItems: await db.select().from(returnItems),
        loanDocuments: await db.select().from(loanDocuments),
        officeSettings: await db.select().from(officeSettings),
      },
    };

    const targetPath = resolveSafeBackupPath(fileName);
    fs.writeFileSync(targetPath, JSON.stringify(payload, null, 2), 'utf-8');
    const stat = fs.statSync(targetPath);

    await db.update(officeSettings).set({
      lastBackupAt: new Date(),
      lastBackupStatus: 'BERHASIL',
      lastBackupMessage: `Backup manual ${fileName} berhasil disimpan (${stat.size} bytes). Simpan salinan di lokasi terpisah.`,
      updatedAt: new Date(),
    });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleCode,
      action: 'BACKUP_CREATE',
      entityType: 'system',
      description: `Membuat backup database manual: ${fileName}.`,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      backup: {
        fileName,
        sizeBytes: stat.size,
        createdAt: stat.mtime.toISOString(),
      },
      backupDir: dir,
    });
  } catch (err: any) {
    console.error('Manual backup error:', err);
    await db.update(officeSettings).set({
      lastBackupAt: new Date(),
      lastBackupStatus: 'GAGAL',
      lastBackupMessage: err?.message || 'Backup database gagal.',
      updatedAt: new Date(),
    });
    await db.insert(notifications).values({
      userId: req.user!.id,
      title: 'Backup Database Gagal',
      message: `Backup manual gagal dijalankan: ${err?.message || 'Kesalahan sistem'}`,
      type: 'ERROR',
      relatedEntity: 'system',
    });
    res.status(500).json({ error: 'Gagal membuat backup database.' });
  }
});

router.get('/backups/:fileName/download', async (req, res) => {
  try {
    const fileName = String(req.params.fileName);
    const safePath = resolveSafeBackupPath(fileName);
    if (!fs.existsSync(safePath)) {
      res.status(404).json({ error: 'File backup tidak ditemukan.' });
      return;
    }
    res.download(safePath, path.basename(safePath));
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'File backup tidak valid.' });
  }
});

export default router;
