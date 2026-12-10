import crypto from 'crypto';
import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { auditLogs, refreshTokens, users } from '../db/schema.ts';

export type RoleCode = 'ADMIN_KANTOR' | 'PETUGAS_ARSIP' | 'USER_PEMINJAM';

export interface AuthUserPayload {
  id: string;
  username: string;
  fullName: string;
  nip: string;
  jabatan: string;
  unitKerja: string;
  roleCode: RoleCode;
}

export interface AuthRequest extends Request {
  user?: AuthUserPayload;
}

const EPHEMERAL_FALLBACK = crypto.randomBytes(32).toString('hex');

function deriveDeterministicFallback(purpose: string): string {
  const seedMaterial =
    process.env.DATABASE_URL?.trim() ||
    process.env.SQL_PASSWORD?.trim() ||
    process.env.NETLIFY_SITE_ID?.trim() ||
    process.env.SITE_ID?.trim();
  if (seedMaterial) {
    return crypto
      .createHash('sha256')
      .update(`${purpose}:${seedMaterial}`)
      .digest('hex');
  }
  return crypto
    .createHash('sha256')
    .update(`${purpose}:${EPHEMERAL_FALLBACK}`)
    .digest('hex');
}

function getAccessSecret(): string {
  return process.env.JWT_SECRET?.trim() || deriveDeterministicFallback('access');
}

function getRefreshSecret(): string {
  return process.env.JWT_REFRESH_SECRET?.trim() || deriveDeterministicFallback('refresh');
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function signAccessToken(payload: AuthUserPayload): string {
  return jwt.sign(payload, getAccessSecret(), { expiresIn: '15m' });
}

export function signRefreshToken(userId: string): string {
  return jwt.sign({ sub: userId, jti: crypto.randomUUID() }, getRefreshSecret(), {
    expiresIn: '7d',
  });
}

export function verifyRefreshJwt(token: string): { sub: string; jti: string } {
  const decoded = jwt.verify(token, getRefreshSecret());
  if (typeof decoded === 'string' || !decoded.sub) {
    throw new Error('Token refresh tidak valid');
  }
  return { sub: decoded.sub, jti: String(decoded.jti || '') };
}

export async function issueSessionTokens(
  user: AuthUserPayload,
  ipAddress?: string,
  userAgent?: string
) {
  const accessToken = signAccessToken(user);
  const refreshToken = signRefreshToken(user.id);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

  await db.insert(refreshTokens).values({
    userId: user.id,
    tokenHash: hashToken(refreshToken),
    expiresAt,
    ipAddress: ipAddress || null,
    userAgent: userAgent ? userAgent.slice(0, 255) : null,
  });

  return { accessToken, refreshToken };
}

export function getClientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || req.ip || 'unknown';
}

export async function verifyAccessToken(token: string): Promise<AuthUserPayload | null> {
  try {
    const decoded = jwt.verify(token, getAccessSecret()) as AuthUserPayload;
    const [dbUser] = await db
      .select({
        id: users.id,
        username: users.username,
        fullName: users.fullName,
        nip: users.nip,
        jabatan: users.jabatan,
        unitKerja: users.unitKerja,
        roleCode: users.roleCode,
        isActive: users.isActive,
        deletedAt: users.deletedAt,
      })
      .from(users)
      .where(eq(users.id, decoded.id))
      .limit(1);

    if (!dbUser || !dbUser.isActive || dbUser.deletedAt) {
      return null;
    }

    return {
      id: dbUser.id,
      username: dbUser.username,
      fullName: dbUser.fullName,
      nip: dbUser.nip,
      jabatan: dbUser.jabatan,
      unitKerja: dbUser.unitKerja,
      roleCode: dbUser.roleCode as RoleCode,
    };
  } catch {
    return null;
  }
}

export async function requireAuth(
  req: AuthRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Sesi tidak ditemukan. Silakan login kembali.' });
    return;
  }

  const token = authHeader.slice(7).trim();
  const verified = await verifyAccessToken(token);
  if (!verified) {
    res.status(401).json({ error: 'Token sesi kedaluwarsa atau tidak valid.' });
    return;
  }

  req.user = verified;
  next();
}

export function requireRole(...allowedRoles: RoleCode[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: 'Autentikasi diperlukan.' });
      return;
    }
    if (!allowedRoles.includes(req.user.roleCode)) {
      res.status(403).json({
        error: 'Akses ditolak. Anda tidak memiliki hak akses untuk tindakan ini.',
      });
      return;
    }
    next();
  };
}

export interface AuditLogInput {
  userId?: string | null;
  userName: string;
  userRole?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  description: string;
  ipAddress?: string | null;
  beforeData?: Record<string, unknown> | null;
  afterData?: Record<string, unknown> | null;
}

export async function recordAuditLog(
  input: AuditLogInput,
  txDb: typeof db | Parameters<Parameters<typeof db.transaction>[0]>[0] = db
) {
  await txDb.insert(auditLogs).values({
    userId: input.userId || null,
    userName: input.userName,
    userRole: input.userRole || null,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId || null,
    description: input.description,
    ipAddress: input.ipAddress || null,
    beforeData: input.beforeData || null,
    afterData: input.afterData || null,
  });
}
