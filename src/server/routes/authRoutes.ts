import bcrypt from 'bcryptjs';
import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { and, eq, isNull, or } from 'drizzle-orm';
import { z } from 'zod';
import { db, describeDbError } from '../../db/index.ts';
import { officeSettings, refreshTokens, roles, users } from '../../db/schema.ts';
import {
  AuthRequest,
  getClientIp,
  hashToken,
  issueSessionTokens,
  recordAuditLog,
  requireAuth,
  RoleCode,
  verifyRefreshJwt,
} from '../auth.ts';
import { ensureBaseSeed } from '../seed.ts';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => getClientIp(req),
  validate: { xForwardedForHeader: false, ip: false },
  message: { error: 'Terlalu banyak percobaan login. Silakan coba beberapa menit lagi.' },
});

router.get('/bootstrap-status', async (_req, res) => {
  try {
    await ensureBaseSeed();
    const [admins, settingsRows] = await Promise.all([
      db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.roleCode, 'ADMIN_KANTOR'), isNull(users.deletedAt)))
        .limit(1),
      db.select().from(officeSettings).limit(1),
    ]);

    const settings = settingsRows[0];
    res.json({
      needsAdminSetup: admins.length === 0,
      officeIdentity: {
        officeName: settings?.officeName || 'Instansi Pengelola Arsip',
        ministryName: settings?.ministryName || 'Sistem Informasi Peminjaman Arsip',
        officeAddress: settings?.officeAddress || '',
      },
    });
  } catch (err) {
    console.error('Bootstrap status error:', err);
    res.status(500).json({ error: describeDbError(err) });
  }
});

const bootstrapSchema = z.object({
  username: z.string().trim().min(3).max(50),
  password: z.string().min(8).max(128),
  fullName: z.string().trim().min(2).max(120),
  nip: z.string().trim().min(5).max(40),
  jabatan: z.string().trim().min(2).max(100),
  unitKerja: z.string().trim().min(2).max(120),
  email: z.string().trim().email().optional().or(z.literal('')),
});

router.post('/bootstrap-admin', authLimiter, async (req, res) => {
  try {
    await ensureBaseSeed();
    const parsed = bootstrapSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Data akun admin tidak valid.', details: parsed.error.flatten() });
      return;
    }

    const data = parsed.data;
    const ip = getClientIp(req);

    const createdUser = await db.transaction(async (tx) => {
      const existingAdmin = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.roleCode, 'ADMIN_KANTOR'), isNull(users.deletedAt)))
        .limit(1);

      if (existingAdmin.length > 0) {
        throw new Error('ALREADY_BOOTSTRAPPED');
      }

      const [adminRole] = await tx
        .select()
        .from(roles)
        .where(eq(roles.code, 'ADMIN_KANTOR'))
        .limit(1);

      if (!adminRole) {
        throw new Error('Role ADMIN_KANTOR belum tersedia.');
      }

      const passwordHash = await bcrypt.hash(data.password, 12);

      const [inserted] = await tx
        .insert(users)
        .values({
          username: data.username.toLowerCase(),
          email: data.email ? data.email.toLowerCase() : null,
          passwordHash,
          fullName: data.fullName,
          nip: data.nip,
          jabatan: data.jabatan,
          unitKerja: data.unitKerja,
          roleId: adminRole.id,
          roleCode: 'ADMIN_KANTOR',
          isActive: true,
          isDemo: false,
        })
        .returning({
          id: users.id,
          username: users.username,
          fullName: users.fullName,
          nip: users.nip,
          jabatan: users.jabatan,
          unitKerja: users.unitKerja,
          roleCode: users.roleCode,
        });

      await recordAuditLog(
        {
          userId: inserted.id,
          userName: inserted.fullName,
          userRole: inserted.roleCode,
          action: 'ADMIN_BOOTSTRAP',
          entityType: 'users',
          entityId: inserted.id,
          description: `Aktivasi awal akun Admin Kantor: ${inserted.fullName} (${inserted.nip}).`,
          ipAddress: ip,
        },
        tx
      );

      return inserted;
    });

    const tokens = await issueSessionTokens(
      {
        ...createdUser,
        roleCode: createdUser.roleCode as RoleCode,
      },
      ip,
      req.headers['user-agent']
    );

    res.status(201).json({
      user: createdUser,
      ...tokens,
    });
  } catch (err: any) {
    if (err?.message === 'ALREADY_BOOTSTRAPPED') {
      res.status(403).json({
        error: 'Akun Admin Kantor sudah diaktivasi. Pendaftaran mandiri dinonaktifkan.',
      });
      return;
    }
    console.error('Bootstrap admin error:', err);
    res.status(500).json({ error: describeDbError(err) });
  }
});

const loginSchema = z.object({
  identifier: z.string().trim().min(1),
  password: z.string().min(1),
});

router.post('/login', authLimiter, async (req, res) => {
  try {
    await ensureBaseSeed();
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Username/NIP dan kata sandi wajib diisi.' });
      return;
    }

    const { identifier, password } = parsed.data;
    const ip = getClientIp(req);

    const [user] = await db
      .select()
      .from(users)
      .where(
        and(
          isNull(users.deletedAt),
          or(
            eq(users.username, identifier.toLowerCase()),
            eq(users.nip, identifier),
            eq(users.email, identifier.toLowerCase())
          )
        )
      )
      .limit(1);

    if (!user) {
      res.status(401).json({ error: 'Username/NIP atau kata sandi salah.' });
      return;
    }

    if (!user.isActive) {
      res.status(403).json({ error: 'Akun Anda sedang dinonaktifkan. Hubungi Admin Kantor.' });
      return;
    }

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) {
      res.status(401).json({ error: 'Username/NIP atau kata sandi salah.' });
      return;
    }

    await db
      .update(users)
      .set({ lastLoginAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, user.id));

    const payload = {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      nip: user.nip,
      jabatan: user.jabatan,
      unitKerja: user.unitKerja,
      roleCode: user.roleCode as RoleCode,
    };

    const tokens = await issueSessionTokens(payload, ip, req.headers['user-agent']);

    await recordAuditLog({
      userId: user.id,
      userName: user.fullName,
      userRole: user.roleCode,
      action: 'LOGIN',
      entityType: 'auth',
      entityId: user.id,
      description: `Pengguna ${user.fullName} (${user.roleCode}) berhasil login.`,
      ipAddress: ip,
    });

    res.json({
      user: {
        ...payload,
        email: user.email,
        phone: user.phone,
        photoUrl: user.photoUrl || null,
        isDemo: user.isDemo,
      },
      ...tokens,
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: describeDbError(err) });
  }
});

router.post('/refresh', async (req, res) => {
  try {
    const refreshToken = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : '';
    if (!refreshToken) {
      res.status(401).json({ error: 'Refresh token tidak ditemukan.' });
      return;
    }

    const decoded = verifyRefreshJwt(refreshToken);
    const tokenHash = hashToken(refreshToken);

    const [stored] = await db
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, tokenHash))
      .limit(1);

    if (!stored || stored.revokedAt || stored.expiresAt < new Date()) {
      res.status(401).json({ error: 'Sesi refresh tidak valid atau telah berakhir.' });
      return;
    }

    const [user] = await db
      .select()
      .from(users)
      .where(and(eq(users.id, decoded.sub), isNull(users.deletedAt)))
      .limit(1);

    if (!user || !user.isActive) {
      res.status(401).json({ error: 'Akun tidak aktif.' });
      return;
    }

    // Rotate refresh token
    await db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(eq(refreshTokens.id, stored.id));

    const payload = {
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      nip: user.nip,
      jabatan: user.jabatan,
      unitKerja: user.unitKerja,
      roleCode: user.roleCode as RoleCode,
    };

    const tokens = await issueSessionTokens(
      payload,
      getClientIp(req),
      req.headers['user-agent']
    );

    res.json({
      user: {
        ...payload,
        email: user.email,
        phone: user.phone,
        photoUrl: user.photoUrl || null,
        isDemo: user.isDemo,
      },
      ...tokens,
    });
  } catch (err: any) {
    if (err?.name === 'JsonWebTokenError' || err?.name === 'TokenExpiredError') {
      res.status(401).json({ error: 'Gagal memperbarui sesi.' });
      return;
    }
    console.error('Refresh token error:', err);
    res.status(500).json({ error: describeDbError(err) });
  }
});

router.post('/logout', requireAuth, async (req: AuthRequest, res) => {
  try {
    const refreshToken = typeof req.body?.refreshToken === 'string' ? req.body.refreshToken : '';
    if (refreshToken) {
      await db
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(eq(refreshTokens.tokenHash, hashToken(refreshToken)));
    }

    if (req.user) {
      await recordAuditLog({
        userId: req.user.id,
        userName: req.user.fullName,
        userRole: req.user.roleCode,
        action: 'LOGOUT',
        entityType: 'auth',
        entityId: req.user.id,
        description: `Pengguna ${req.user.fullName} logout dari sistem.`,
        ipAddress: getClientIp(req),
      });
    }

    res.json({ success: true });
  } catch (err) {
    console.error('Logout error:', err);
    res.status(500).json({ error: 'Gagal memproses logout.' });
  }
});

router.get('/me', requireAuth, async (req: AuthRequest, res) => {
  try {
    const [user] = await db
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
      })
      .from(users)
      .where(eq(users.id, req.user!.id))
      .limit(1);

    res.json({ user });
  } catch (err) {
    console.error('Fetch me error:', err);
    res.status(500).json({ error: 'Gagal mengambil profil pengguna.' });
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

const profileUpdateSchema = z.object({
  email: z.string().trim().email().optional().or(z.literal('')),
  phone: z.string().trim().max(30).optional().or(z.literal('')),
  photoUrl: safePhotoUrlSchema,
  currentPassword: z.string().optional(),
  newPassword: z.string().min(8).max(128).optional(),
});

router.patch('/profile', requireAuth, async (req: AuthRequest, res) => {
  try {
    const parsed = profileUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Input profil tidak valid.' });
      return;
    }

    const { email, phone, photoUrl, currentPassword, newPassword } = parsed.data;
    const [current] = await db
      .select()
      .from(users)
      .where(eq(users.id, req.user!.id))
      .limit(1);

    if (!current) {
      res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
      return;
    }

    const updateValues: Record<string, unknown> = {
      updatedAt: new Date(),
    };

    if (email !== undefined) {
      updateValues.email = email ? email.toLowerCase() : null;
    }
    if (phone !== undefined) {
      updateValues.phone = phone || null;
    }
    if (photoUrl !== undefined) {
      updateValues.photoUrl = photoUrl || null;
    }

    if (newPassword) {
      if (!currentPassword) {
        res.status(400).json({ error: 'Kata sandi saat ini wajib diisi untuk mengganti kata sandi.' });
        return;
      }
      const ok = await bcrypt.compare(currentPassword, current.passwordHash);
      if (!ok) {
        res.status(400).json({ error: 'Kata sandi saat ini tidak sesuai.' });
        return;
      }
      updateValues.passwordHash = await bcrypt.hash(newPassword, 12);
    }

    await db.update(users).set(updateValues).where(eq(users.id, current.id));

    await recordAuditLog({
      userId: req.user!.id,
      userName: req.user!.fullName,
      userRole: req.user!.roleCode,
      action: 'PROFILE_UPDATE',
      entityType: 'users',
      entityId: current.id,
      description: `Pengguna ${current.fullName} memperbarui profil akun.`,
      ipAddress: getClientIp(req),
      beforeData: { email: current.email, phone: current.phone, hasPhoto: Boolean(current.photoUrl) },
      afterData: {
        email: updateValues.email !== undefined ? updateValues.email : current.email,
        phone: updateValues.phone !== undefined ? updateValues.phone : current.phone,
        hasPhoto:
          updateValues.photoUrl !== undefined
            ? Boolean(updateValues.photoUrl)
            : Boolean(current.photoUrl),
        passwordChanged: Boolean(newPassword),
      },
    });

    res.json({
      success: true,
      photoUrl:
        updateValues.photoUrl !== undefined
          ? (updateValues.photoUrl as string | null)
          : current.photoUrl,
    });
  } catch (err) {
    console.error('Profile update error:', err);
    res.status(500).json({ error: 'Gagal memperbarui profil.' });
  }
});

export default router;
