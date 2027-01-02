import { logger } from '../lib/logger.js';
import { prisma } from '../lib/prisma.js';
import { broadcastOrgEvent } from '../lib/realtime.js';
import { createAlert } from './alertService.js';
import { energyBuckets } from './energyRollup.js';
import { hourlyRate, localParts } from './tariffs.js';

export const invoiceInclude = {
  provider: { select: { id: true, name: true } },
  consumerOrganization: { select: { id: true, name: true } },
  facility: { select: { id: true, name: true } },
};

// Only energy this provider supplied is billable. A meter that does not
// report provider energy is billed on the energy it bought.
export function billableUsage(facility, hours) {
  let kwh = 0;
  let amountUsd = 0;
  for (const row of hours) {
    const used = row.providerUnknownCount ? row.purchasedKwh : row.providerKwh;
    kwh += used;
    amountUsd += used * (hourlyRate(facility, row.start) ?? 0);
  }
  return { kwhUsed: Math.round(kwh), amountUsd: Math.round(amountUsd * 100) / 100 };
}

// The customer pays through the alert, so it must close when the check is paid, changed or voided.
export async function closeInvoiceAlerts(invoice, { userId = null, app = null } = {}) {
  const { count } = await prisma.alert.updateMany({
    where: { organizationId: invoice.consumerOrganizationId, status: { not: 'RESOLVED' }, metadata: { path: ['invoiceId'], equals: invoice.id } },
    data: { status: 'RESOLVED', isRead: true, resolvedById: userId, resolvedAt: new Date() },
  });
  if (count) broadcastOrgEvent(app, invoice.consumerOrganizationId, 'alert:updated', { facilityId: invoice.facilityId });
}

export const usd = (value) => `$${Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const TITLES = {
  NEW: (invoice) => `Monthly electricity check (${invoice.billingMonth}) from ${invoice.provider.name}`,
  UPDATED: (invoice) => `Updated monthly electricity check (${invoice.billingMonth}) from ${invoice.provider.name}`,
  REMINDER: (invoice) => `Reminder: unpaid electricity check (${invoice.billingMonth}) from ${invoice.provider.name}`,
};

export async function sendInvoiceAlert(invoice, kind, { userId = null, app = null } = {}) {
  await closeInvoiceAlerts(invoice, { userId, app });
  return createAlert({
    organizationId: invoice.consumerOrganizationId,
    facilityId: invoice.facilityId,
    category: 'BILLING',
    severity: kind === 'REMINDER' ? 'WARNING' : 'INFO',
    title: TITLES[kind](invoice),
    message: `Amount due: ${usd(invoice.amountUsd)} for ${invoice.kwhUsed.toLocaleString('en-US')} kWh at ${invoice.facility.name}.`,
    metadata: { invoiceId: invoice.id, fromProviderId: invoice.providerId },
    createdById: userId,
    app,
  });
}

export async function issueInvoice(data, { app = null } = {}) {
  const invoice = await prisma.providerInvoice.create({ data, include: invoiceInclude });
  await sendInvoiceAlert(invoice, 'NEW', { userId: data.issuedById ?? null, app });
  return invoice;
}

// Bills every approved customer for the month that just ended, in the facility's own time zone.
// A month that already has a check, even a voided one, is left to the provider.
// shortcut: a facility that changes provider during a month is billed only by the new one, add a closing check when that matters.
export async function issueMonthlyInvoices({ now = new Date(), app = null, providerIds = null } = {}) {
  const facilities = await prisma.facility.findMany({
    where: { providerConnectionStatus: 'APPROVED', providerId: providerIds ? { in: providerIds } : { not: null } },
    include: { providerTariffPlan: true },
  });
  const sent = new Map();
  for (const facility of facilities) {
    // One hour late, so the last readings of the month are saved.
    const [year, month] = localParts(new Date(now.getTime() - 3600_000), facility.timeZone).day.split('-').map(Number);
    const first = new Date(Date.UTC(year, month - 2, 1));
    const billingMonth = first.toISOString().slice(0, 7);
    const existing = await prisma.providerInvoice.findFirst({ where: { providerId: facility.providerId, facilityId: facility.id, billingMonth }, select: { id: true } });
    if (existing) continue;
    const hours = (await energyBuckets({
      facilityIds: [facility.id],
      since: new Date(first.getTime() - 86400_000),
      until: new Date(Date.UTC(year, month - 1, 2)),
    })).filter((row) => localParts(row.start, facility.timeZone).day.startsWith(billingMonth) && !(row.start < facility.providerReviewedAt));
    const usage = billableUsage(facility, hours);
    if (!(usage.kwhUsed > 0 && usage.amountUsd > 0)) continue;
    try {
      await issueInvoice({ providerId: facility.providerId, consumerOrganizationId: facility.organizationId, facilityId: facility.id, billingMonth, ...usage }, { app });
    } catch (error) {
      if (error.code === 'P2002') continue;
      throw error;
    }
    const key = `${facility.providerId} ${billingMonth}`;
    sent.set(key, (sent.get(key) ?? 0) + 1);
  }
  for (const [key, count] of sent) {
    const [organizationId, billingMonth] = key.split(' ');
    await createAlert({
      organizationId, category: 'BILLING', severity: 'INFO',
      title: `Monthly checks sent (${billingMonth})`,
      message: `${count} electricity checks were sent automatically to your connected facilities.`,
      app,
    });
  }
  if (sent.size) logger.info({ sent: Object.fromEntries(sent) }, 'Sent monthly electricity checks');
  return [...sent.values()].reduce((sum, count) => sum + count, 0);
}
