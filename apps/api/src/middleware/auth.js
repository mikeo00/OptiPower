import { timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';
import { asyncHandler, httpError } from '../lib/http.js';
import { accessCookieName, csrfCookieName } from '../lib/authCookies.js';
import { prisma } from '../lib/prisma.js';
import { verifyAccessToken } from '../lib/tokens.js';

export const requireAuth = asyncHandler(async (req, _res, next) => {
  const authorization = req.get('authorization') ?? '';
  const bearer = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  const token = bearer ?? req.cookies?.[accessCookieName];
  const claims = token ? verifyAccessToken(token) : null;
  if (!claims) throw httpError(401, 'UNAUTHENTICATED', 'Sign in to continue');

  const session = await prisma.session.findFirst({
    where: { id: claims.sid, userId: claims.sub, revokedAt: null, expiresAt: { gt: new Date() } },
    include: { user: { select: { id: true, email: true, fullName: true } } },
  });
  if (!session || session.activeOrganizationId !== claims.oid) throw httpError(401, 'SESSION_EXPIRED', 'Your session has expired');

  req.auth = {
    userId: session.user.id,
    email: session.user.email,
    fullName: session.user.fullName,
    sessionId: session.id,
    organizationId: session.activeOrganizationId,
    source: bearer ? 'bearer' : 'cookie',
  };
  next();
});

export const requireSameOrigin = (req, _res, next) => {
  const origin = req.get('origin');
  if (origin && origin !== env.WEB_ORIGIN) return next(httpError(403, 'INVALID_ORIGIN', 'Request origin is not allowed'));
  if (req.get('sec-fetch-site') === 'cross-site') return next(httpError(403, 'INVALID_ORIGIN', 'Cross-site requests are not allowed'));
  return next();
};

export const requireCsrf = (req, res, next) => {
  requireSameOrigin(req, res, (originError) => {
    if (originError) return next(originError);
    if (req.auth?.source === 'bearer' && !req.cookies?.[accessCookieName]) return next();
    const cookieToken = req.cookies?.[csrfCookieName];
    const headerToken = req.get('x-csrf-token');
    if (typeof cookieToken !== 'string' || typeof headerToken !== 'string') return next(httpError(403, 'CSRF_VALIDATION_FAILED', 'Request verification failed'));
    const expected = Buffer.from(cookieToken);
    const received = Buffer.from(headerToken);
    if (expected.length !== received.length || !timingSafeEqual(expected, received)) return next(httpError(403, 'CSRF_VALIDATION_FAILED', 'Request verification failed'));
    return next();
  });
};

export const requireOrganization = asyncHandler(async (req, _res, next) => {
  const organizationId = req.auth?.organizationId;
  if (!organizationId) {
    if (req.params.organizationId) throw httpError(403, 'TENANT_ACCESS_DENIED', 'You do not have access to this organization');
    throw httpError(400, 'NO_ACTIVE_ORGANIZATION', 'Choose an organization first');
  }
  if (req.params.organizationId && req.params.organizationId !== organizationId) throw httpError(403, 'TENANT_ACCESS_DENIED', 'You do not have access to this organization');
  const membership = await prisma.membership.findUnique({
    where: { userId_organizationId: { userId: req.auth.userId, organizationId } },
    select: { id: true, role: true, organization: { select: { kind: true } } },
  });
  if (!membership) throw httpError(403, 'TENANT_ACCESS_DENIED', 'You do not have access to this organization');
  req.tenant = { organizationId, role: membership.role, membershipId: membership.id, kind: membership.organization.kind };
  next();
});

// A provider reads its approved customers' facilities; any other organization reads its own.
export function facilityScope(tenant) {
  return tenant.kind === 'PROVIDER'
    ? { providerId: tenant.organizationId, providerConnectionStatus: 'APPROVED' }
    : { organizationId: tenant.organizationId };
}

export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.tenant || !roles.includes(req.tenant.role)) return next(httpError(403, 'ROLE_FORBIDDEN', 'Your organization role cannot perform this action'));
    return next();
  };
}
