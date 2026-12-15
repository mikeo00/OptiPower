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
