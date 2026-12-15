import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, httpError } from '../lib/http.js';
import { prisma } from '../lib/prisma.js';
import { broadcastOrgEvent } from '../lib/realtime.js';
import { requireAuth, requireCsrf, requireOrganization, requireRole } from '../middleware/auth.js';

export const supportRouter = Router();

const TICKET_STATUSES = ['OPEN', 'IN_PROGRESS', 'WAITING_ON_CUSTOMER', 'RESOLVED', 'CLOSED'];
const TICKET_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];

const createTicketSchema = z.object({
  subject: z.string().trim().min(3).max(160),
  category: z.string().trim().min(2).max(50).default('OPERATIONAL'),
  priority: z.enum(TICKET_PRIORITIES).default('MEDIUM'),
  facilityId: z.string().min(1).nullable().optional(),
  initialMessage: z.string().trim().min(2).max(2000),
});

const updateTicketSchema = z.object({
  status: z.enum(TICKET_STATUSES).optional(),
  priority: z.enum(TICKET_PRIORITIES).optional(),
  assignedToId: z.string().min(1).nullable().optional(),
});

const createMessageSchema = z.object({
  body: z.string().trim().min(1).max(2000),
  isInternalNote: z.boolean().optional().default(false),
});

supportRouter.use(requireAuth, requireOrganization);

supportRouter.get(
  '/tickets',
  requireRole('OWNER', 'MANAGER', 'ANALYST', 'TECHNICIAN', 'SUPPORT'),
  asyncHandler(async (req, res) => {
    const status = TICKET_STATUSES.includes(String(req.query.status)) ? String(req.query.status) : undefined;
    const priority = TICKET_PRIORITIES.includes(String(req.query.priority)) ? String(req.query.priority) : undefined;
    const canSeeInternal = ['OWNER', 'MANAGER', 'SUPPORT'].includes(req.tenant.role);

    const [tickets, members, facilities, operationalLogs] = await Promise.all([
      prisma.supportTicket.findMany({
        where: {
          organizationId: req.tenant.organizationId,
          ...(status ? { status } : {}),
          ...(priority ? { priority } : {}),
        },
        include: {
          facility: { select: { id: true, name: true } },
          createdBy: { select: { id: true, fullName: true, email: true } },
          assignedTo: { select: { id: true, fullName: true, email: true } },
          _count: { select: { messages: true } },
        },
        orderBy: { lastMessageAt: 'desc' },
        take: 40,
      }),
      prisma.membership.findMany({
        where: {
          organizationId: req.tenant.organizationId,
          role: { in: ['OWNER', 'MANAGER', 'SUPPORT'] },
        },
        include: { user: { select: { id: true, fullName: true, email: true } } },
      }),
      prisma.facility.findMany({
        where: { organizationId: req.tenant.organizationId },
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
      canSeeInternal
        ? prisma.alert.findMany({
            where: { organizationId: req.tenant.organizationId },
            select: {
              id: true,
              category: true,
              severity: true,
              status: true,
              title: true,
              createdAt: true,
              facility: { select: { name: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 10,
          })
        : Promise.resolve([]),
    ]);

    res.json({
      success: true,
      data: {
        tickets,
        agents: members.map((m) => ({ ...m.user, role: m.role })),
        facilities,
        operationalLogs,
      },
    });
  })
);

supportRouter.get(
  '/tickets/:ticketId',
  requireRole('OWNER', 'MANAGER', 'ANALYST', 'TECHNICIAN', 'SUPPORT'),
  asyncHandler(async (req, res) => {
    const canSeeInternal = ['OWNER', 'MANAGER', 'SUPPORT'].includes(req.tenant.role);
    const ticket = await prisma.supportTicket.findFirst({
      where: {
        id: req.params.ticketId,
        organizationId: req.tenant.organizationId,
      },
      include: {
        facility: { select: { id: true, name: true } },
        createdBy: { select: { id: true, fullName: true, email: true } },
        assignedTo: { select: { id: true, fullName: true, email: true } },
        messages: {
          where: canSeeInternal ? undefined : { isInternalNote: false },
          include: { sender: { select: { id: true, fullName: true, email: true } } },
          orderBy: { createdAt: 'asc' },
        },
      },
    });
    if (!ticket) throw httpError(404, 'TICKET_NOT_FOUND', 'Support ticket not found');

    res.json({ success: true, data: { ticket } });
  })
);

supportRouter.post(
  '/tickets',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'ANALYST', 'TECHNICIAN', 'SUPPORT'),
  asyncHandler(async (req, res) => {
    const parsed = createTicketSchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'INVALID_TICKET', parsed.error.issues[0]?.message || 'Provide valid ticket details');
    }

    const facilityId = parsed.data.facilityId && parsed.data.facilityId !== 'all' ? parsed.data.facilityId : null;
    if (facilityId) {
      const facility = await prisma.facility.findFirst({
        where: { id: facilityId, organizationId: req.tenant.organizationId },
        select: { id: true },
      });
      if (!facility) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');
    }

    const ticket = await prisma.supportTicket.create({
      data: {
        organizationId: req.tenant.organizationId,
        facilityId,
        createdById: req.auth.userId,
        subject: parsed.data.subject,
        category: parsed.data.category,
        priority: parsed.data.priority,
        messages: {
          create: {
            organizationId: req.tenant.organizationId,
            senderId: req.auth.userId,
            body: parsed.data.initialMessage,
            isInternalNote: false,
          },
        },
      },
      include: {
        facility: { select: { id: true, name: true } },
        createdBy: { select: { id: true, fullName: true, email: true } },
        assignedTo: { select: { id: true, fullName: true, email: true } },
        messages: {
          include: { sender: { select: { id: true, fullName: true, email: true } } },
          orderBy: { createdAt: 'asc' },
        },
      },
    });

    broadcastOrgEvent(req.app, req.tenant.organizationId, 'support:ticket_created', ticket);
    res.status(201).json({ success: true, data: { ticket } });
  })
);

supportRouter.patch(
  '/tickets/:ticketId',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'ANALYST', 'TECHNICIAN', 'SUPPORT'),
  asyncHandler(async (req, res) => {
    const parsed = updateTicketSchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'INVALID_TICKET_UPDATE', 'Provide valid ticket updates');
    }

    const existing = await prisma.supportTicket.findFirst({
      where: { id: req.params.ticketId, organizationId: req.tenant.organizationId },
    });
    if (!existing) throw httpError(404, 'TICKET_NOT_FOUND', 'Support ticket not found');

    const isStaff = ['OWNER', 'MANAGER', 'SUPPORT'].includes(req.tenant.role);
    if (!isStaff) {
      // Non-staff creators can only close or reopen their own ticket, not assign or change priority
      const onlyStatusChange =
        existing.createdById === req.auth.userId &&
        parsed.data.assignedToId === undefined &&
        parsed.data.priority === undefined &&
        (parsed.data.status === 'CLOSED' || parsed.data.status === 'OPEN');
      if (!onlyStatusChange) {
        throw httpError(403, 'ROLE_FORBIDDEN', 'Only support, managers, or owners can assign or update ticket workflow');
      }
    }

    if (parsed.data.assignedToId) {
      const member = await prisma.membership.findUnique({
        where: {
          userId_organizationId: {
            userId: parsed.data.assignedToId,
            organizationId: req.tenant.organizationId,
          },
        },
      });
      if (!member) throw httpError(404, 'ASSIGNEE_NOT_FOUND', 'Assignee is not a member of this organization');
    }

    const ticket = await prisma.supportTicket.update({
      where: { id: existing.id },
      data: {
        ...(parsed.data.status !== undefined ? { status: parsed.data.status } : {}),
        ...(parsed.data.priority !== undefined ? { priority: parsed.data.priority } : {}),
        ...(parsed.data.assignedToId !== undefined ? { assignedToId: parsed.data.assignedToId } : {}),
      },
      include: {
        facility: { select: { id: true, name: true } },
        createdBy: { select: { id: true, fullName: true, email: true } },
        assignedTo: { select: { id: true, fullName: true, email: true } },
      },
    });

    broadcastOrgEvent(req.app, req.tenant.organizationId, 'support:ticket_updated', ticket);
    res.json({ success: true, data: { ticket } });
  })
);

supportRouter.post(
  '/tickets/:ticketId/messages',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'ANALYST', 'TECHNICIAN', 'SUPPORT'),
  asyncHandler(async (req, res) => {
    const parsed = createMessageSchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'INVALID_MESSAGE', 'Message cannot be empty');
    }

    const ticket = await prisma.supportTicket.findFirst({
      where: { id: req.params.ticketId, organizationId: req.tenant.organizationId },
    });
    if (!ticket) throw httpError(404, 'TICKET_NOT_FOUND', 'Support ticket not found');

    const isStaff = ['OWNER', 'MANAGER', 'SUPPORT'].includes(req.tenant.role);
    const isInternalNote = isStaff ? parsed.data.isInternalNote : false;

    const [message] = await prisma.$transaction([
      prisma.supportMessage.create({
        data: {
          organizationId: req.tenant.organizationId,
          ticketId: ticket.id,
          senderId: req.auth.userId,
          body: parsed.data.body,
          isInternalNote,
        },
        include: { sender: { select: { id: true, fullName: true, email: true } } },
      }),
      prisma.supportTicket.update({
        where: { id: ticket.id },
        data: { lastMessageAt: new Date() },
      }),
    ]);

    broadcastOrgEvent(req.app, req.tenant.organizationId, 'support:message', {
      ticketId: ticket.id,
      message,
    });

    res.status(201).json({ success: true, data: { message } });
  })
);
