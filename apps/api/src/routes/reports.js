import { Router } from 'express';
import { z } from 'zod';
import { asyncHandler, httpError } from '../lib/http.js';
import { enqueueJob, QUEUES } from '../lib/jobQueue.js';
import { buildReportPdfBuffer } from '../lib/pdfExport.js';
import { prisma } from '../lib/prisma.js';
import { facilityScope, requireAuth, requireCsrf, requireOrganization, requireRole } from '../middleware/auth.js';
import { nextReportRunAt, reportPeriodStart } from '../services/reportSchedule.js';
import { SUMMARY_LABELS } from '../services/reportService.js';

export const reportsRouter = Router();

const REPORT_TYPES = [
  'ENERGY_CONSUMPTION',
  'ENERGY_COST',
  'FACILITY_COMPARISON',
  'RENEWABLE_ENERGY',
  'CARBON_EMISSIONS',
  'FORECASTING',
  'OPTIMIZATION',
];

const generateSchema = z.object({
  title: z.string().trim().min(2).max(140).optional(),
  reportType: z.enum(REPORT_TYPES),
  facilityId: z.string().min(1).nullable().optional(),
  startDate: z.string().datetime().optional(),
  endDate: z.string().datetime().optional(),
});

const scheduleSchema = z.object({
  name: z.string().trim().min(2).max(120),
  reportType: z.enum(REPORT_TYPES),
  facilityId: z.string().min(1).nullable().optional(),
  frequency: z.enum(['DAILY', 'WEEKLY', 'MONTHLY']).default('WEEKLY'),
  recipientEmail: z.string().email().nullable().optional(),
});

reportsRouter.use(requireAuth, requireOrganization);

reportsRouter.get(
  '/',
  requireRole('OWNER', 'MANAGER', 'ANALYST'),
  asyncHandler(async (req, res) => {
    const [reports, schedules, facilities] = await Promise.all([
      prisma.report.findMany({
        where: { organizationId: req.tenant.organizationId },
        omit: { csvContent: true },
        include: { facility: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'desc' },
        take: 25,
      }),
      prisma.reportSchedule.findMany({
        where: { organizationId: req.tenant.organizationId },
        include: { facility: { select: { id: true, name: true } } },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.facility.findMany({
        where: facilityScope(req.tenant),
        select: { id: true, name: true },
        orderBy: { name: 'asc' },
      }),
    ]);

    res.json({
      success: true,
      data: { reports, schedules, facilities, reportTypes: REPORT_TYPES },
    });
  })
);

reportsRouter.get(
  '/:reportId',
  requireRole('OWNER', 'MANAGER', 'ANALYST'),
  asyncHandler(async (req, res) => {
    const report = await prisma.report.findFirst({
      where: { id: req.params.reportId, organizationId: req.tenant.organizationId },
      include: { facility: { select: { id: true, name: true } } },
    });
    if (!report) throw httpError(404, 'REPORT_NOT_FOUND', 'Report not found');
    res.json({ success: true, data: { report } });
  })
);

reportsRouter.post(
  '/generate',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'ANALYST'),
  asyncHandler(async (req, res) => {
    const parsed = generateSchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'INVALID_REPORT_REQUEST', parsed.error.issues[0]?.message || 'Provide valid report parameters');
    }

    const facilityId = parsed.data.facilityId && parsed.data.facilityId !== 'all' ? parsed.data.facilityId : null;
    if (facilityId) {
      const facility = await prisma.facility.findFirst({
        where: { id: facilityId, ...facilityScope(req.tenant) },
        select: { id: true },
      });
      if (!facility) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');
    }

    const endDate = parsed.data.endDate ? new Date(parsed.data.endDate) : new Date();
    const startDate = parsed.data.startDate
      ? new Date(parsed.data.startDate)
      : new Date(endDate.getTime() - 30 * 24 * 60 * 60 * 1000);

    if (startDate >= endDate) throw httpError(400, 'INVALID_REPORT_REQUEST', 'The start date must be before the end date');

    const report = await prisma.report.create({
      data: {
        organizationId: req.tenant.organizationId,
        facilityId,
        requestedById: req.auth.userId,
        title: parsed.data.title || `${parsed.data.reportType.split('_').map((word) => word[0] + word.slice(1).toLowerCase()).join(' ')} Report`,
        reportType: parsed.data.reportType,
        status: 'QUEUED',
        startDate,
        endDate,
      },
      include: { facility: { select: { id: true, name: true } } },
    });

    const queue = await enqueueJob(QUEUES.REPORTS, { reportId: report.id }, { app: req.app });
    res.status(202).json({ success: true, data: { report, queue } });
  })
);

reportsRouter.get(
  '/:reportId/export',
  requireRole('OWNER', 'MANAGER', 'ANALYST'),
  asyncHandler(async (req, res) => {
    const report = await prisma.report.findFirst({
      where: { id: req.params.reportId, organizationId: req.tenant.organizationId },
      include: { facility: { select: { name: true } } },
    });
    if (!report) throw httpError(404, 'REPORT_NOT_FOUND', 'Report not found');
    if (report.status === 'FAILED') throw httpError(409, 'REPORT_FAILED', 'This report failed. Generate it again.');
    if (report.status !== 'COMPLETED') throw httpError(409, 'REPORT_NOT_READY', 'Report is still processing');

    const format = req.query.format === 'pdf' ? 'pdf' : 'csv';
    const slug = report.reportType.toLowerCase();

    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="optipower-${slug}-${report.id}.csv"`);
      res.send(report.csvContent || '');
      return;
    }

    const rows = Array.isArray(report.rows) ? report.rows : [];
    const columns = rows.length ? Object.keys(rows[0]) : [];
    const pdfBuffer = buildReportPdfBuffer({
      title: report.title,
      subtitle: `Scope: ${report.facility?.name ?? 'All facilities'} | Period: ${report.startDate.toISOString().slice(0, 10)} to ${report.endDate.toISOString().slice(0, 10)}`,
      summary: Object.entries(report.summary ?? {}).map(([key, value]) => [SUMMARY_LABELS[key] ?? key, value]),
      columns,
      rows,
    });

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="optipower-${slug}-${report.id}.pdf"`);
    res.send(pdfBuffer);
  })
);

reportsRouter.post(
  '/schedules',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'ANALYST'),
  asyncHandler(async (req, res) => {
    const parsed = scheduleSchema.safeParse(req.body);
    if (!parsed.success) {
      throw httpError(400, 'INVALID_SCHEDULE', parsed.error.issues[0]?.message || 'Provide valid schedule details');
    }

    const facilityId = parsed.data.facilityId && parsed.data.facilityId !== 'all' ? parsed.data.facilityId : null;
    if (facilityId) {
      const facility = await prisma.facility.findFirst({
        where: { id: facilityId, ...facilityScope(req.tenant) },
        select: { id: true },
      });
      if (!facility) throw httpError(404, 'FACILITY_NOT_FOUND', 'Facility not found');
    }

    const schedule = await prisma.reportSchedule.create({
      data: {
        organizationId: req.tenant.organizationId,
        facilityId,
        createdById: req.auth.userId,
        name: parsed.data.name,
        reportType: parsed.data.reportType,
        frequency: parsed.data.frequency,
        recipientEmail: parsed.data.recipientEmail ?? null,
        nextRunAt: nextReportRunAt(parsed.data.frequency),
      },
      include: { facility: { select: { id: true, name: true } } },
    });

    res.status(201).json({ success: true, data: { schedule } });
  })
);

reportsRouter.post(
  '/schedules/:scheduleId/run',
  requireCsrf,
  requireRole('OWNER', 'MANAGER', 'ANALYST'),
  asyncHandler(async (req, res) => {
    const schedule = await prisma.reportSchedule.findFirst({
      where: { id: req.params.scheduleId, organizationId: req.tenant.organizationId },
    });
    if (!schedule) throw httpError(404, 'SCHEDULE_NOT_FOUND', 'Report schedule not found');

    const endDate = new Date();
    const startDate = reportPeriodStart(schedule.frequency, endDate);

    const report = await prisma.report.create({
      data: {
        organizationId: req.tenant.organizationId,
        facilityId: schedule.facilityId,
        requestedById: req.auth.userId,
        title: `${schedule.name} (Scheduled)`,
        reportType: schedule.reportType,
        status: 'QUEUED',
        startDate,
        endDate,
      },
      include: { facility: { select: { id: true, name: true } } },
    });

    await prisma.reportSchedule.update({
      where: { id: schedule.id },
      data: { lastRunAt: new Date(), nextRunAt: nextReportRunAt(schedule.frequency) },
    });

    const queue = await enqueueJob(QUEUES.REPORTS, { reportId: report.id, recipientEmail: schedule.recipientEmail }, { app: req.app });
    res.status(202).json({ success: true, data: { report, queue } });
  })
);

reportsRouter.delete(
  '/schedules/:scheduleId',
  requireCsrf,
  requireRole('OWNER', 'MANAGER'),
  asyncHandler(async (req, res) => {
    const existing = await prisma.reportSchedule.findFirst({
      where: { id: req.params.scheduleId, organizationId: req.tenant.organizationId },
    });
    if (!existing) throw httpError(404, 'SCHEDULE_NOT_FOUND', 'Report schedule not found');

    await prisma.reportSchedule.delete({ where: { id: existing.id } });
    res.json({ success: true, data: { deletedId: existing.id } });
  })
);
