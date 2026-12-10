import bcrypt from 'bcryptjs';
import { Router } from 'express';
import { asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../db/index.ts';
import { refreshTokens, roles, users } from '../../db/schema.ts';
import { AuthRequest, getClientIp, recordAuditLog, requireAuth, requireRole } from '../auth.ts';

const router = Router();

router.use(requireAuth);

router.get('/', requireRole('ADMIN_KANTOR', 'PETUGAS_ARSIP'), async (_req, res) => {
  try {
    const list = await db
      .select({
        id: users.id,
        username: users.username,
        email: users.email,
        fullName: users.fullName,
        nip: users.nip,
        jabatan: users.jabatan,
        unitKerja: users.unitKerja,
        phone: users.phone,
        photoUrl: users.photoUrl,
        roleCode: users.roleCode,
        isActive: users.isActive,
        isDemo: users.isDemo,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(isNull(users.deletedAt))
      .orderBy(asc(users.fullName));

    res.json({ users: list });
  } catch (err) {
    console.error('List users error:', err);
    res.status(500).json({ error: 'Gagal mengambil daftar pengguna.' });
  }
});

const safePhotoUrlSchema = z
  .string()
  .max(1_500_000, 'Ukuran foto terlalu besar (maksimal ~1 MB).')
  .refine(
    (v) =>
      v === '' ||
      /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(v),
    'Format foto tidak valid. Gunakan gambar JPG, PNG, atau WebP.'
  )
  .nullable()
  .optional();

const createUserSchema = z.object({
  username: z.string().trim().min(3).max(50),
  password: z.string().min(8).max(128),
  fullName: z.string().trim().min(2).max(120),
  nip: z.string().trim().min(5).max(40),
  jabatan: z.string().trim().min(2).max(100),
  unitKerja: z.string().trim().min(2).max(120),
  email: z.string().trim().email().optional().or(z.literal('')),
  phone: z.string().trim().max(30).optional().or(z.literal('')),
  photoUrl: safePhotoUrlSchema,
  roleCode: z.enum(['ADMIN_KANTOR', 'PETUGAS_ARSIP', 'USER_PEMINJAM']),
});

router.post('/', requireRole('ADMIN_KANTOR'), async (req: AuthRequest, res) => {
  try {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Data pengguna baru tidak valid.', details: parsed.error.flatten() });
      return;
    }

    const data = parsed.data;
    const [roleRow] = await db
      .select()
      .from(roles)
      .where(eq(roles.code, data.roleCode))
      .limit(1);

    if (!roleRow) {
      res.status(400).json({ error: 'Role tidak ditemukan.' });
      return;
    }

    const passwordHash = await bcrypt.hash(data.password, 12);

    const [created] = await db
      .insert(users)
      .values({
        username: data.username.toLowerCase(),
        email: data.email ? data.email.toLowerCase() : null,
        passwordHash,
        fullName: data.fullName,
        nip: data.nip,
        jabatan: data.jabatan,
        unitKerja: data.unitKerja,
        phone: data.phone || null,
        photoUrl: data.photoUrl || null,
        roleId: roleRow.id,
        roleCode: data.roleCode,
        isActive: true,
        isDemo: false,
      })
      .returning({
        id: users.id,
        username: users.username,
        email: users.email,
        fullName: users.fullName,
        nip: users.nip,
        jabatan: users.jabatan,
        unitKerja: users.unitKerja,
        phone: users.phone,
        photoUrl: users.photoUrl,
        roleCode: users.roleCode,
        isActive: users.isActive,
        createdAt: users.createdAt,
      });

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleCode,
      action: 'USER_CREATE',
      entityType: 'users',
      entityId: created.id,
      description: `Admin membuat akun baru: ${created.fullName} (${created.roleCode}).`,
      ipAddress: getClientIp(req),
      afterData: {
        username: created.username,
        fullName: created.fullName,
        nip: created.nip,
        roleCode: created.roleCode,
      },
    });

    res.status(201).json({ user: created });
  } catch (err: any) {
    if (err?.code === '23505') {
      res.status(409).json({ error: 'Username, NIP, atau Email sudah terdaftar.' });
      return;
    }
    console.error('Create user error:', err);
    res.status(500).json({ error: 'Gagal membuat akun pengguna.' });
  }
});

const updateUserSchema = z.object({
  fullName: z.string().trim().min(2).max(120).optional(),
  nip: z.string().trim().min(5).max(40).optional(),
  jabatan: z.string().trim().min(2).max(100).optional(),
  unitKerja: z.string().trim().min(2).max(120).optional(),
  email: z.string().trim().email().optional().or(z.literal('')),
  phone: z.string().trim().max(30).optional().or(z.literal('')),
  photoUrl: safePhotoUrlSchema,
  roleCode: z.enum(['ADMIN_KANTOR', 'PETUGAS_ARSIP', 'USER_PEMINJAM']).optional(),
  isActive: z.boolean().optional(),
  newPassword: z.string().min(8).max(128).optional().or(z.literal('')),
});

router.patch('/:id', requireRole('ADMIN_KANTOR'), async (req: AuthRequest, res) => {
  try {
    const userId = String(req.params.id);
    const parsed = updateUserSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Data pembaruan pengguna tidak valid.' });
      return;
    }

    const [existing] = await db
      .select()
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);

    if (!existing || existing.deletedAt) {
      res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
      return;
    }

    if (existing.id === req.user!.id && parsed.data.isActive === false) {
      res.status(400).json({ error: 'Anda tidak dapat menonaktifkan akun Anda sendiri.' });
      return;
    }

    const updates: Record<string, unknown> = {
      updatedAt: new Date(),
    };

    if (parsed.data.fullName !== undefined) updates.fullName = parsed.data.fullName;
    if (parsed.data.nip !== undefined) updates.nip = parsed.data.nip;
    if (parsed.data.jabatan !== undefined) updates.jabatan = parsed.data.jabatan;
    if (parsed.data.unitKerja !== undefined) updates.unitKerja = parsed.data.unitKerja;
    if (parsed.data.email !== undefined) updates.email = parsed.data.email ? parsed.data.email.toLowerCase() : null;
    if (parsed.data.phone !== undefined) updates.phone = parsed.data.phone || null;
    if (parsed.data.photoUrl !== undefined) updates.photoUrl = parsed.data.photoUrl || null;
    if (parsed.data.isActive !== undefined) updates.isActive = parsed.data.isActive;

    if (parsed.data.roleCode && parsed.data.roleCode !== existing.roleCode) {
      const [roleRow] = await db
        .select()
        .from(roles)
        .where(eq(roles.code, parsed.data.roleCode))
        .limit(1);
      if (!roleRow) {
        res.status(400).json({ error: 'Role tidak valid.' });
        return;
      }
      updates.roleId = roleRow.id;
      updates.roleCode = parsed.data.roleCode;
    }

    if (parsed.data.newPassword) {
      updates.passwordHash = await bcrypt.hash(parsed.data.newPassword, 12);
    }

    const [updated] = await db
      .update(users)
      .set(updates)
      .where(eq(users.id, userId))
      .returning({
        id: users.id,
        username: users.username,
        email: users.email,
        fullName: users.fullName,
        nip: users.nip,
        jabatan: users.jabatan,
        unitKerja: users.unitKerja,
        phone: users.phone,
        photoUrl: users.photoUrl,
        roleCode: users.roleCode,
        isActive: users.isActive,
      });

    // If deactivated, revoke all refresh tokens
    if (parsed.data.isActive === false) {
      await db
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(eq(refreshTokens.userId, userId));
    }

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleCode,
      action: 'USER_UPDATE',
      entityType: 'users',
      entityId: userId,
      description: `Admin memperbarui data pengguna ${updated.fullName}.`,
      ipAddress: getClientIp(req),
      beforeData: {
        fullName: existing.fullName,
        nip: existing.nip,
        jabatan: existing.jabatan,
        unitKerja: existing.unitKerja,
        roleCode: existing.roleCode,
        isActive: existing.isActive,
      },
      afterData: {
        fullName: updated.fullName,
        nip: updated.nip,
        jabatan: updated.jabatan,
        unitKerja: updated.unitKerja,
        roleCode: updated.roleCode,
        isActive: updated.isActive,
        passwordReset: Boolean(parsed.data.newPassword),
      },
    });

    res.json({ user: updated });
  } catch (err: any) {
    if (err?.code === '23505') {
      res.status(409).json({ error: 'NIP atau Email sudah digunakan oleh pengguna lain.' });
      return;
    }
    console.error('Update user error:', err);
    res.status(500).json({ error: 'Gagal memperbarui data pengguna.' });
  }
});

export default router;
