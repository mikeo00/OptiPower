import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { env } from '../config/env.js';
import { setAccessCookie } from '../lib/authCookies.js';
import { asyncHandler, httpError, success } from '../lib/http.js';
import { prisma } from '../lib/prisma.js';
import { createOpaqueToken, hashOpaqueToken } from '../lib/tokens.js';
import { requireAuth, requireCsrf, requireOrganization, requireRole } from '../middleware/auth.js';

export const organizationRouter = Router();

const organizationSchema = z.object({ name: z.string().trim().min(2).max(100) });
const facilitySchema = z.object({ name: z.string().trim().min(2).max(100) });
const invitationSchema = z.object({ email: z.email().trim().transform((value) => value.toLowerCase()), role: z.enum(['OWNER', 'MANAGER', 'ANALYST', 'TECHNICIAN', 'SUPPORT']) });
const roleSchema = z.object({ role: z.enum(['OWNER', 'MANAGER', 'ANALYST', 'TECHNICIAN', 'SUPPORT']) });

organizationRouter.use(requireAuth);

organizationRouter.get('/', asyncHandler(async (req, res) => {
  const memberships = await prisma.membership.findMany({
    where: { userId: req.auth.userId },
    orderBy: { createdAt: 'asc' },
    include: { organization: { select: { id: true, name: true } } },
  });
  return success(res, { organizations: memberships.map(({ organization, role }) => ({ ...organization, role })) });
}));

organizationRouter.post('/', requireCsrf, asyncHandler(async (req, res) => {
  const { name } = organizationSchema.parse(req.body);
  const organization = await prisma.$transaction(async (tx) => {
    const created = await tx.organization.create({ data: { name } });
    await tx.membership.create({ data: { userId: req.auth.userId, organizationId: created.id, role: 'OWNER' } });
    await tx.session.update({ where: { id: req.auth.sessionId }, data: { activeOrganizationId: created.id } });
    return created;
  });
  setAccessCookie(res, { userId: req.auth.userId, sessionId: req.auth.sessionId, organizationId: organization.id });
  return success(res, { organization: { ...organization, role: 'OWNER' } }, 201);
}));

organizationRouter.post('/invitations/accept', requireCsrf, asyncHandler(async (req, res) => {
  const { token } = z.object({ token: z.string().min(20) }).parse(req.body);
  const tokenHash = hashOpaqueToken(token);
  const now = new Date();
  const result = await prisma.$transaction(async (tx) => {
    const invitation = await tx.organizationInvitation.findUnique({
      where: { tokenHash },
      include: { organization: { select: { id: true, name: true } } },
    });
    if (!invitation || invitation.revokedAt || invitation.acceptedAt || invitation.expiresAt <= now || invitation.email !== req.auth.email) {
      throw httpError(400, 'INVITATION_INVALID', 'This invitation is invalid, expired, or intended for a different email address');
    }
    const claimed = await tx.organizationInvitation.updateMany({ where: { id: invitation.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } }, data: { acceptedAt: now } });
    if (claimed.count !== 1) throw httpError(400, 'INVITATION_ALREADY_USED', 'This invitation has already been used');
    const membership = await tx.membership.create({ data: { userId: req.auth.userId, organizationId: invitation.organizationId, role: invitation.role } });
    await tx.session.update({ where: { id: req.auth.sessionId }, data: { activeOrganizationId: invitation.organizationId } });
    return { organization: invitation.organization, role: membership.role };
  });
  setAccessCookie(res, { userId: req.auth.userId, sessionId: req.auth.sessionId, organizationId: result.organization.id });
  return success(res, { organization: { ...result.organization, role: result.role } });
}));

organizationRouter.get('/:organizationId', requireOrganization, asyncHandler(async (req, res) => {
  const organization = await prisma.organization.findUnique({ where: { id: req.tenant.organizationId } });
  if (!organization) throw httpError(404, 'ORGANIZATION_NOT_FOUND', 'Organization not found');
  return success(res, { organization: { ...organization, role: req.tenant.role } });
}));

organizationRouter.patch('/:organizationId', requireCsrf, requireOrganization, requireRole('OWNER'), asyncHandler(async (req, res) => {
  const { name } = organizationSchema.parse(req.body);
  const organization = await prisma.organization.update({ where: { id: req.tenant.organizationId }, data: { name } });
  return success(res, { organization: { ...organization, role: req.tenant.role } });
}));

organizationRouter.get('/:organizationId/facilities', requireOrganization, asyncHandler(async (req, res) => {
  const facilities = await prisma.facility.findMany({ where: { organizationId: req.tenant.organizationId }, orderBy: { name: 'asc' } });
  return success(res, { facilities });
}));

organizationRouter.post('/:organizationId/facilities', requireCsrf, requireOrganization, requireRole('OWNER', 'MANAGER'), asyncHandler(async (req, res) => {
  const { name } = facilitySchema.parse(req.body);
  const facility = await prisma.facility.create({ data: { organizationId: req.tenant.organizationId, name } });
  return success(res, { facility }, 201);
}));

organizationRouter.get('/:organizationId/members', requireOrganization, requireRole('OWNER'), asyncHandler(async (req, res) => {
  const members = await prisma.membership.findMany({
    where: { organizationId: req.tenant.organizationId },
    orderBy: { createdAt: 'asc' },
    include: { user: { select: { id: true, email: true, fullName: true } } },
  });
  return success(res, { members: members.map(({ id, role, createdAt, user }) => ({ id, role, createdAt, user })) });
}));

organizationRouter.patch('/:organizationId/members/:userId', requireCsrf, requireOrganization, requireRole('OWNER'), asyncHandler(async (req, res) => {
  const { role } = roleSchema.parse(req.body);
  const updated = await prisma.$transaction(async (tx) => {
    const membership = await tx.membership.findUnique({ where: { userId_organizationId: { userId: req.params.userId, organizationId: req.tenant.organizationId } } });
    if (!membership) throw httpError(404, 'MEMBER_NOT_FOUND', 'Organization member not found');
    if (membership.role === 'OWNER' && role !== 'OWNER') {
      const ownerCount = await tx.membership.count({ where: { organizationId: req.tenant.organizationId, role: 'OWNER' } });
      if (ownerCount <= 1) throw httpError(409, 'LAST_OWNER', 'An organization must keep at least one owner');
    }
    return tx.membership.update({ where: { id: membership.id }, data: { role } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  return success(res, { membership: updated });
}));

organizationRouter.delete('/:organizationId/members/:userId', requireCsrf, requireOrganization, requireRole('OWNER'), asyncHandler(async (req, res) => {
  await prisma.$transaction(async (tx) => {
    const membership = await tx.membership.findUnique({ where: { userId_organizationId: { userId: req.params.userId, organizationId: req.tenant.organizationId } } });
    if (!membership) throw httpError(404, 'MEMBER_NOT_FOUND', 'Organization member not found');
    if (membership.role === 'OWNER') {
      const ownerCount = await tx.membership.count({ where: { organizationId: req.tenant.organizationId, role: 'OWNER' } });
      if (ownerCount <= 1) throw httpError(409, 'LAST_OWNER', 'An organization must keep at least one owner');
    }
    await tx.session.updateMany({ where: { userId: req.params.userId, activeOrganizationId: req.tenant.organizationId }, data: { activeOrganizationId: null } });
    await tx.membership.delete({ where: { id: membership.id } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  return success(res, { removed: true });
}));

organizationRouter.get('/:organizationId/invitations', requireOrganization, requireRole('OWNER'), asyncHandler(async (req, res) => {
  const invitations = await prisma.organizationInvitation.findMany({
    where: { organizationId: req.tenant.organizationId },
    orderBy: { createdAt: 'desc' },
    select: { id: true, email: true, role: true, expiresAt: true, acceptedAt: true, revokedAt: true, createdAt: true },
  });
  return success(res, { invitations });
}));

organizationRouter.post('/:organizationId/invitations', requireCsrf, requireOrganization, requireRole('OWNER'), asyncHandler(async (req, res) => {
  const { email, role } = invitationSchema.parse(req.body);
  const pendingInvite = await prisma.organizationInvitation.findFirst({
    where: { organizationId: req.tenant.organizationId, email, acceptedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true },
  });
  if (pendingInvite) throw httpError(409, 'INVITATION_PENDING', 'A pending invitation already exists for this email address');
  const existingUser = await prisma.user.findUnique({ where: { email }, select: { id: true } });
  if (existingUser) {
    const existingMembership = await prisma.membership.findUnique({ where: { userId_organizationId: { userId: existingUser.id, organizationId: req.tenant.organizationId } } });
    if (existingMembership) throw httpError(409, 'ALREADY_A_MEMBER', 'This person is already an organization member');
  }
  const token = createOpaqueToken();
  const invitation = await prisma.organizationInvitation.create({
    data: {
      email,
      role,
      organizationId: req.tenant.organizationId,
      invitedById: req.auth.userId,
      tokenHash: hashOpaqueToken(token),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
    select: { id: true, email: true, role: true, expiresAt: true, createdAt: true },
  });
  return success(res, { invitation, invitationToken: token, acceptUrl: `${env.WEB_ORIGIN}/accept-invitation?token=${encodeURIComponent(token)}` }, 201);
}));
