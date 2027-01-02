import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { env } from '../config/env.js';
import { clearAuthCookies, refreshCookieName, setAccessCookie, setAuthCookies } from '../lib/authCookies.js';
import { dailyLimit } from '../lib/dailyLimit.js';
import { asyncHandler, errorBody, httpError, success } from '../lib/http.js';
import { logger } from '../lib/logger.js';
import { hashPassword, verifyPassword } from '../lib/passwords.js';
import { prisma } from '../lib/prisma.js';
import { createOpaqueToken, hashOpaqueToken } from '../lib/tokens.js';
import { sendAlertEmail } from '../services/emailService.js';
import { requireAuth, requireCsrf, requireSameOrigin } from '../middleware/auth.js';

export const authRouter = Router();

const registrationSchema = z.object({
  fullName: z.string().trim().min(2).max(80),
  email: z.email().trim().transform((value) => value.toLowerCase()),
  password: z.string().min(12).max(128),
  organizationName: z.string().trim().min(2).max(100).optional(),
  organizationKind: z.enum(['CONSUMER', 'PROVIDER']).optional().default('CONSUMER'),
  organizationCategory: z
    .enum([
      'GENERAL',
      'CIVILIAN_BUILDING',
      'COMMERCIAL_CENTER',
      'HOSPITAL',
      'HOTEL',
      'FACTORY',
      'INDUSTRIAL',
      'UTILITY_PROVIDER',
    ])
    .optional()
    .default('GENERAL'),
  invitationToken: z.string().min(20).optional(),
});
const loginSchema = z.object({ email: z.email().trim().transform((value) => value.toLowerCase()), password: z.string().min(1).max(128) });
const resetRequestSchema = z.object({ email: z.email().trim().transform((value) => value.toLowerCase()) });
function acceptResetRequest(req, _res, next) {
  req.body = resetRequestSchema.parse(req.body);
  next();
}
const resetSchema = z.object({ token: z.string().min(20), password: z.string().min(12).max(128) });
const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (_req, res) => res.status(429).json(errorBody(429, 'RATE_LIMITED', 'Too many account requests. Try again later.')),
});
const sessionLifetimeMs = env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000;

function refreshSessionPayload(userId, sessionId, organizationId, refreshToken, res) {
  setAuthCookies(res, { userId, sessionId, organizationId, refreshToken });
}

async function openSession({ userId, organizationId, res }) {
  const refreshToken = createOpaqueToken();
  const expiresAt = new Date(Date.now() + sessionLifetimeMs);
  const session = await prisma.session.create({
    data: { userId, activeOrganizationId: organizationId, tokenHash: hashOpaqueToken(refreshToken), expiresAt },
  });
  refreshSessionPayload(userId, session.id, organizationId, refreshToken, res);
  return session;
}

async function createUserAndOrganization(data, res) {
  const passwordHash = await hashPassword(data.password);
  const result = await prisma.$transaction(async (tx) => {
    // Someone who was removed from their last organization cannot sign in, so registering with the same password brings the account back.
    const removed = await tx.user.findFirst({ where: { email: data.email, memberships: { none: {} } } });
    const user = removed && await verifyPassword(data.password, removed.passwordHash)
      ? removed
      : await tx.user.create({ data: { email: data.email, fullName: data.fullName, passwordHash } });
    let organization;
    if (data.invitationToken) {
      const invitation = await tx.organizationInvitation.findUnique({ where: { tokenHash: hashOpaqueToken(data.invitationToken) } });
      if (!invitation || invitation.acceptedAt || invitation.revokedAt || invitation.expiresAt <= new Date() || invitation.email !== data.email) {
        throw httpError(400, 'INVITATION_INVALID', 'This invitation is invalid, expired, or intended for a different email address');
      }
      await tx.membership.create({ data: { userId: user.id, organizationId: invitation.organizationId, role: invitation.role } });
      await tx.organizationInvitation.update({ where: { id: invitation.id }, data: { acceptedAt: new Date() } });
      organization = await tx.organization.findUniqueOrThrow({ where: { id: invitation.organizationId } });
    } else {
      const kind = data.organizationKind ?? 'CONSUMER';
      const category = kind === 'PROVIDER' ? 'UTILITY_PROVIDER' : (data.organizationCategory ?? 'GENERAL');
      organization = await tx.organization.create({
        data: {
          name: data.organizationName || `${data.fullName}'s organization`,
          kind,
          category,
        },
      });
      await tx.membership.create({ data: { userId: user.id, organizationId: organization.id, role: 'OWNER' } });
      if (kind === 'PROVIDER') {
        await tx.providerTariffPlan.create({
          data: {
            organizationId: organization.id,
            name: 'Standard Grid TOU Plan',
            offPeakRate: 0.09,
            shoulderRate: 0.15,
            peakRate: 0.26,
            peakStartHour: 16,
            peakEndHour: 21,
            maxGridCapacityKw: 500,
            isDefault: true,
          },
        });
      }
    }
    return { user, organization };
  });
  await openSession({ userId: result.user.id, organizationId: result.organization.id, res });
  return result;
}

async function getMemberships(userId) {
  return prisma.membership.findMany({
    where: { userId },
    orderBy: { createdAt: 'asc' },
    include: { organization: { select: { id: true, name: true, kind: true, category: true } } },
  });
}

const sameOrigin = (req, res, next) => requireSameOrigin(req, res, next);

authRouter.post('/register', sameOrigin, limiter, asyncHandler(async (req, res) => {
  const data = registrationSchema.parse(req.body);
  const created = await createUserAndOrganization(data, res);
  return success(res, { user: { id: created.user.id, email: created.user.email, fullName: created.user.fullName }, organization: created.organization }, 201);
}));

authRouter.post('/login', sameOrigin, limiter, asyncHandler(async (req, res) => {
  const data = loginSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email: data.email } });
  const valid = user ? await verifyPassword(data.password, user.passwordHash) : (await hashPassword(data.password), false);
  if (!user || !valid) throw httpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  const memberships = await getMemberships(user.id);
  // An account without an organization has nothing to open, unless an invitation is waiting for it.
  if (!memberships.length && !await prisma.organizationInvitation.findFirst({ where: { email: user.email, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true } })) {
    throw httpError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect');
  }
  const organizationId = memberships[0]?.organizationId ?? null;
  await openSession({ userId: user.id, organizationId, res });
  return success(res, { user: { id: user.id, email: user.email, fullName: user.fullName } });
}));

authRouter.post('/refresh', requireCsrf, asyncHandler(async (req, res) => {
  const currentToken = req.cookies?.[refreshCookieName];
  if (!currentToken) throw httpError(401, 'SESSION_EXPIRED', 'Your session has expired');
  const currentHash = hashOpaqueToken(currentToken);
  const session = await prisma.session.findUnique({ where: { tokenHash: currentHash } });
  if (!session || session.revokedAt || session.expiresAt <= new Date()) {
    clearAuthCookies(res);
    throw httpError(401, 'SESSION_EXPIRED', 'Your session has expired');
  }
  const replacementToken = createOpaqueToken();
  const now = new Date();
  const changed = await prisma.session.updateMany({
    where: { id: session.id, tokenHash: currentHash, revokedAt: null, expiresAt: { gt: now } },
    data: { tokenHash: hashOpaqueToken(replacementToken), lastUsedAt: now },
  });
  if (changed.count !== 1) {
    clearAuthCookies(res);
    throw httpError(401, 'SESSION_REUSED', 'This session token has already been rotated');
  }
  refreshSessionPayload(session.userId, session.id, session.activeOrganizationId, replacementToken, res);
  return success(res, { refreshed: true });
}));

authRouter.post('/logout', requireCsrf, asyncHandler(async (req, res) => {
  const token = req.cookies?.[refreshCookieName];
  if (token) await prisma.session.updateMany({ where: { tokenHash: hashOpaqueToken(token), revokedAt: null }, data: { revokedAt: new Date() } });
  clearAuthCookies(res);
  return success(res, { loggedOut: true });
}));

authRouter.get('/me', requireAuth, asyncHandler(async (req, res) => {
  const memberships = await getMemberships(req.auth.userId);
  const active = memberships.find((membership) => membership.organizationId === req.auth.organizationId) ?? null;
  return success(res, {
    user: { id: req.auth.userId, email: req.auth.email, fullName: req.auth.fullName },
    organizations: memberships.map((membership) => ({ ...membership.organization, role: membership.role })),
    activeOrganizationId: req.auth.organizationId,
    role: active?.role ?? null,
  });
}));

// The limit is the same for unknown addresses, so it does not reveal which accounts exist.
authRouter.post('/password-reset/request', sameOrigin, limiter, acceptResetRequest, ...dailyLimit(3, 'You can ask for a password reset 3 times a day. Try again tomorrow.'), asyncHandler(async (req, res) => {
  const { email } = req.body;
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  let resetToken;
  if (user) {
    resetToken = randomBytes(32).toString('base64url');
    const now = new Date();
    await prisma.$transaction([
      prisma.passwordReset.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } }),
      prisma.passwordReset.create({ data: { userId: user.id, tokenHash: hashOpaqueToken(resetToken), expiresAt: new Date(now.getTime() + 30 * 60 * 1000) } }),
    ]);
  }
  const data = { message: 'If the account exists, password reset instructions are ready.' };
  const byEmail = env.NODE_ENV === 'production' || env.RESEND_API_KEY;
  if (resetToken && !byEmail) data.resetToken = resetToken;
  if (resetToken && byEmail) {
    // Not awaited: a slower reply would reveal that the account exists.
    sendAlertEmail({
      to: email,
      template: { id: 'password-reset', variables: { RESET_LINK: `${env.WEB_ORIGIN}/reset-password?token=${encodeURIComponent(resetToken)}` } },
    }).then(({ status, error }) => {
      if (status !== 'SENT') logger.error({ status, error }, 'Password reset email was not sent');
    });
  }
  return success(res, data);
}));

authRouter.post('/password-reset/complete', sameOrigin, limiter, asyncHandler(async (req, res) => {
  const { token, password } = resetSchema.parse(req.body);
  const tokenHash = hashOpaqueToken(token);
  const reset = await prisma.passwordReset.findUnique({ where: { tokenHash } });
  const now = new Date();
  if (!reset || reset.usedAt || reset.expiresAt <= now) throw httpError(400, 'RESET_TOKEN_INVALID', 'This password reset link is invalid or expired');
  const passwordHash = await hashPassword(password);
  await prisma.$transaction(async (tx) => {
    const claimed = await tx.passwordReset.updateMany({ where: { id: reset.id, usedAt: null, expiresAt: { gt: now } }, data: { usedAt: now } });
    if (claimed.count !== 1) throw httpError(400, 'RESET_TOKEN_INVALID', 'This password reset link is invalid or expired');
    await tx.user.update({ where: { id: reset.userId }, data: { passwordHash } });
    await tx.passwordReset.updateMany({ where: { userId: reset.userId, usedAt: null }, data: { usedAt: now } });
    await tx.session.updateMany({ where: { userId: reset.userId, revokedAt: null }, data: { revokedAt: now } });
  });
  clearAuthCookies(res);
  return success(res, { passwordChanged: true });
}));

authRouter.post('/organizations/:organizationId/switch', requireAuth, requireCsrf, asyncHandler(async (req, res) => {
  const schema = z.object({ organizationId: z.cuid() });
  const { organizationId } = schema.parse(req.body);
  const membership = await prisma.membership.findUnique({
    where: { userId_organizationId: { userId: req.auth.userId, organizationId } },
    include: { organization: { select: { id: true, name: true } } },
  });
  if (!membership || membership.organizationId !== req.params.organizationId) throw httpError(403, 'TENANT_ACCESS_DENIED', 'You do not have access to this organization');
  await prisma.session.update({ where: { id: req.auth.sessionId }, data: { activeOrganizationId: organizationId } });
  setAccessCookie(res, { userId: req.auth.userId, sessionId: req.auth.sessionId, organizationId });
  return success(res, { organization: { ...membership.organization, role: membership.role } });
}));
