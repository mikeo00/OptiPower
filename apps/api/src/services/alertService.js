import { prisma } from '../lib/prisma.js';
import { broadcastOrgEvent } from '../lib/realtime.js';
import { sendAlertEmail } from './emailService.js';

export async function createAlert({
  organizationId,
  facilityId = null,
  assetId = null,
  category,
  severity = 'WARNING',
  title,
  message,
  metadata = null,
  createdById = null,
  emailRecipient = null,
  app = null,
}) {
  let alert = await prisma.alert.create({
    data: {
      organizationId,
      facilityId,
      assetId,
      category,
      severity,
      title,
      message,
      metadata,
      createdById,
      emailRecipient,
      emailStatus: emailRecipient ? 'PENDING' : 'SKIPPED',
    },
    include: {
      facility: { select: { id: true, name: true } },
      asset: { select: { id: true, name: true, assetType: true } },
    },
  });

  if (emailRecipient) {
    const delivery = await sendAlertEmail({
      to: emailRecipient,
      subject: `[OptiPower ${severity}] ${title}`,
      text: `${message}\n\nCategory: ${category}\nFacility: ${alert.facility?.name ?? 'Organization-wide'}`,
      metadata: { alertId: alert.id, organizationId, category, severity },
    });

    alert = await prisma.alert.update({
      where: { id: alert.id },
      data: {
        emailStatus: delivery.status,
        emailError: delivery.error,
        emailSentAt: delivery.status === 'SENT' ? new Date() : null,
      },
      include: {
        facility: { select: { id: true, name: true } },
        asset: { select: { id: true, name: true, assetType: true } },
      },
    });
  }

  broadcastOrgEvent(app, organizationId, 'alert:created', alert);
  return alert;
}

export async function createPowerOutageAlert({
  organizationId,
  facilityId,
  demandKw,
  unservedKw,
  recordedAt = new Date(),
  createdById = null,
  app = null,
}) {
  const activeAlert = await prisma.alert.findFirst({
    where: { organizationId, facilityId, category: 'POWER_OUTAGE', status: { in: ['OPEN', 'ACKNOWLEDGED'] } },
    select: { id: true },
  });
  if (activeAlert) return activeAlert;
  return createAlert({
    organizationId,
    facilityId,
    category: 'POWER_OUTAGE',
    severity: 'CRITICAL',
    title: 'Facility power outage',
    message: `Available modeled supply could not cover ${Number(unservedKw).toFixed(1)} kW of the facility’s ${Number(demandKw).toFixed(1)} kW demand at ${new Date(recordedAt).toLocaleString()}. Review the configured sources and equipment status.`,
    metadata: { demandKw, unservedKw, recordedAt: new Date(recordedAt).toISOString(), modeled: true },
    createdById,
    app,
  });
}
