import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import request from 'supertest';

process.env.LOG_LEVEL = 'silent';
const [{ app }, { prisma }] = await Promise.all([
  import('../src/app.js'),
  import('../src/lib/prisma.js'),
]);

const marker = `m9-11-${randomUUID()}`;
const ownerEmail = `${marker}-owner@example.test`;
const outsiderEmail = `${marker}-outsider@example.test`;
const password = 'safe test password 2026';

function cookieValue(response, name) {
  const cookies = response.headers['set-cookie'] ?? [];
  const entry = cookies.find((cookie) => cookie.startsWith(`${name}=`));
  assert.ok(entry, `expected ${name} cookie`);
  return entry.split(';')[0].slice(name.length + 1);
}

async function waitForReportCompletion(agent, reportId) {
  for (let i = 0; i < 30; i += 1) {
    const res = await agent.get(`/api/v1/reports/${reportId}`);
    if (res.body?.data?.report?.status === 'COMPLETED' || res.body?.data?.report?.status === 'FAILED') {
      return res.body.data.report;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('Report did not complete in time');
}

test('M9 alerts, M10 reports & CSV/PDF exports, and M11 support tickets & messages with tenant isolation', async () => {
  const owner = request.agent(app);
  const outsider = request.agent(app);
  let orgAId;
  let orgBId;

  try {
    const regA = await owner.post('/api/v1/auth/register').send({
      fullName: 'Ops Owner A',
      email: ownerEmail,
      password,
      organizationName: `${marker} Org A`,
    });
    assert.equal(regA.status, 201);
    const csrfA = cookieValue(regA, 'op_csrf');

    const regB = await outsider.post('/api/v1/auth/register').send({
      fullName: 'Ops Owner B',
      email: outsiderEmail,
      password,
      organizationName: `${marker} Org B`,
    });
    assert.equal(regB.status, 201);
    const csrfB = cookieValue(regB, 'op_csrf');

    const facRes = await owner
      .post('/api/v1/facilities')
      .set('X-CSRF-Token', csrfA)
      .send({
        name: 'East Hub',
        address: '900 Ops Ave',
        facilityType: 'INDUSTRIAL',
        buildingAreaSqm: 2500,
        operatingSchedule: '24/7',
        energyTariff: 'Industrial ($0.15/kWh)',
        gridConnection: '400V / 500 kVA',
        timeZone: 'UTC',
      });
    assert.equal(facRes.status, 201);
    const facilityId = facRes.body.data.facility.id;
    orgAId = facRes.body.data.facility.organizationId;

    const facBRes = await outsider
      .post('/api/v1/facilities')
      .set('X-CSRF-Token', csrfB)
      .send({
        name: 'Org B Site',
        address: '100 Outsider Rd',
        facilityType: 'COMMERCIAL',
        buildingAreaSqm: 2000,
        operatingSchedule: '24/7',
        energyTariff: 'Commercial ($0.14/kWh)',
        gridConnection: '400V / 400 kVA',
        timeZone: 'UTC',
      });
    assert.equal(facBRes.status, 201);
    orgBId = facBRes.body.data.facility.organizationId;

    // --- Milestone 9: Alerts + Email graceful handling + Read/Ack/Resolve ---
    const alertRes = await owner
      .post('/api/v1/alerts')
      .set('X-CSRF-Token', csrfA)
      .send({
        facilityId,
        category: 'HIGH_CONSUMPTION',
        severity: 'CRITICAL',
        title: 'Main feeder overload',
        message: 'Consumption exceeded threshold by 35%',
        emailRecipient: 'alerts@example.test',
      });
    assert.equal(alertRes.status, 201);
    const alertId = alertRes.body.data.alert.id;
    assert.equal(alertRes.body.data.alert.emailStatus, 'SKIPPED');

    const ackRes = await owner
      .patch(`/api/v1/alerts/${alertId}/acknowledge`)
      .set('X-CSRF-Token', csrfA);
    assert.equal(ackRes.status, 200);
    assert.equal(ackRes.body.data.alert.status, 'ACKNOWLEDGED');
    assert.equal(ackRes.body.data.alert.isRead, true);

    const resolveRes = await owner
      .patch(`/api/v1/alerts/${alertId}/resolve`)
      .set('X-CSRF-Token', csrfA);
    assert.equal(resolveRes.status, 200);
    assert.equal(resolveRes.body.data.alert.status, 'RESOLVED');

    const crossAlert = await outsider
      .patch(`/api/v1/alerts/${alertId}/resolve`)
      .set('X-CSRF-Token', csrfB);
    assert.equal(crossAlert.status, 404);

    // --- Milestone 10: Reports + CSV/PDF Export + Schedules ---
    await owner
      .post('/api/v1/monitoring/measurements')
      .set('X-CSRF-Token', csrfA)
      .send({
        facilityId,
        dataSource: 'SENSOR',
        consumptionKwh: 45,
        powerDemandKw: 140,
        renewableKw: 30,
        gridImportKw: 110,
      });

    const genReportRes = await owner
      .post('/api/v1/reports/generate')
      .set('X-CSRF-Token', csrfA)
      .send({
        reportType: 'ENERGY_CONSUMPTION',
        facilityId,
        title: 'Monthly Consumption Audit',
      });
    assert.equal(genReportRes.status, 202);
    const report = await waitForReportCompletion(owner, genReportRes.body.data.report.id);
    assert.equal(report.status, 'COMPLETED');
    assert.ok(report.summary.totalConsumptionKwh >= 45);

    const csvRes = await owner.get(`/api/v1/reports/${report.id}/export?format=csv`);
    assert.equal(csvRes.status, 200);
    assert.match(csvRes.text, /Consumption kWh/);

    const pdfRes = await owner.get(`/api/v1/reports/${report.id}/export?format=pdf`);
    assert.equal(pdfRes.status, 200);
    assert.equal(pdfRes.headers['content-type'], 'application/pdf');
    assert.ok(pdfRes.body.toString('utf8').startsWith('%PDF-1.4'));

    const schedRes = await owner
      .post('/api/v1/reports/schedules')
      .set('X-CSRF-Token', csrfA)
      .send({
        name: 'Weekly Cost Digest',
        reportType: 'ENERGY_COST',
        frequency: 'WEEKLY',
      });
    assert.equal(schedRes.status, 201);

    const crossReport = await outsider.get(`/api/v1/reports/${report.id}`);
    assert.equal(crossReport.status, 404);

    // --- Milestone 11: Support Tickets & Chat ---
    const ticketRes = await owner
      .post('/api/v1/support/tickets')
      .set('X-CSRF-Token', csrfA)
      .send({
        subject: 'Meter gateway intermittent',
        category: 'TELEMETRY',
        priority: 'HIGH',
        facilityId,
        initialMessage: 'Gateway dropped 2 packets this morning.',
      });
    assert.equal(ticketRes.status, 201);
    const ticketId = ticketRes.body.data.ticket.id;

    const msgRes = await owner
      .post(`/api/v1/support/tickets/${ticketId}/messages`)
      .set('X-CSRF-Token', csrfA)
      .send({ body: 'Checking firmware logs now.', isInternalNote: true });
    assert.equal(msgRes.status, 201);
    assert.equal(msgRes.body.data.message.isInternalNote, true);

    const statusRes = await owner
      .patch(`/api/v1/support/tickets/${ticketId}`)
      .set('X-CSRF-Token', csrfA)
      .send({ status: 'IN_PROGRESS' });
    assert.equal(statusRes.status, 200);
    assert.equal(statusRes.body.data.ticket.status, 'IN_PROGRESS');

    const crossTicket = await outsider.get(`/api/v1/support/tickets/${ticketId}`);
    assert.equal(crossTicket.status, 404);
  } finally {
    if (orgAId) await prisma.organization.deleteMany({ where: { id: orgAId } });
    if (orgBId) await prisma.organization.deleteMany({ where: { id: orgBId } });
    await prisma.user.deleteMany({ where: { email: { in: [ownerEmail, outsiderEmail] } } });
  }
});

after(async () => {
  await prisma.$disconnect();
});
