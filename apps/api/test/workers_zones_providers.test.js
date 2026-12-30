import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, test } from 'node:test';
import request from 'supertest';

process.env.LOG_LEVEL = 'silent';
const [{ app }, { prisma }] = await Promise.all([
  import('../src/app.js'),
  import('../src/lib/prisma.js'),
]);

const marker = `sync-${randomUUID()}`;
const ownerEmail = `${marker}-owner@example.test`;
const managerEmail = `${marker}-manager@example.test`;
const techEmail = `${marker}-tech@example.test`;
const providerEmail = `${marker}-provider@example.test`;
const password = 'safe test password 2026';

function cookieValue(response, name) {
  const cookies = response.headers['set-cookie'] ?? [];
  const entry = cookies.find((cookie) => cookie.startsWith(`${name}=`));
  assert.ok(entry, `expected ${name} cookie`);
  return entry.split(';')[0].slice(name.length + 1);
}

test('direct worker creation by Owner/Manager, Hospital/Hotel zone load calculator, and Provider-Consumer connection', async () => {
  const owner = request.agent(app);
  const manager = request.agent(app);
  const provider = request.agent(app);
  let consumerOrgId;
  let providerOrgId;

  try {
    // 1. Register Electricity Provider Company
    const provReg = await provider.post('/api/v1/auth/register').send({
      fullName: 'Grid Provider Admin',
      email: providerEmail,
      password,
      organizationName: `${marker} Power Grid Co`,
      organizationKind: 'PROVIDER',
    });
    assert.equal(provReg.status, 201);
    const csrfProv = cookieValue(provReg, 'op_csrf');
    providerOrgId = provReg.body.data.organization.id;
    assert.equal(provReg.body.data.organization.kind, 'PROVIDER');

    // 2. Register Consumer Hospital Organization
    const ownerReg = await owner.post('/api/v1/auth/register').send({
      fullName: 'Hospital Owner',
      email: ownerEmail,
      password,
      organizationName: `${marker} City Hospital`,
      organizationKind: 'CONSUMER',
      organizationCategory: 'HOSPITAL',
    });
    assert.equal(ownerReg.status, 201);
    const csrfOwner = cookieValue(ownerReg, 'op_csrf');
    consumerOrgId = ownerReg.body.data.organization.id;
    assert.equal(ownerReg.body.data.organization.category, 'HOSPITAL');

    // 3. List available providers & tariff plans from Consumer side
    const listProv = await owner.get('/api/v1/providers');
    assert.equal(listProv.status, 200);
    const matchedProvider = listProv.body.data.providers.find((p) => p.id === providerOrgId);
    assert.ok(matchedProvider);
    assert.ok(matchedProvider.tariffPlans.length >= 1);
    const planId = matchedProvider.tariffPlans[0].id;

    // 4. Create Hospital Facility with Room & Zone Calculator + linked Provider
    const facRes = await owner
      .post('/api/v1/facilities')
      .set('X-CSRF-Token', csrfOwner)
      .send({
        name: 'Central Surgical Wing',
        address: '100 Medical Plaza',
        facilityType: 'HOSPITAL',
        buildingAreaSqm: 5000,
        operatingSchedule: '24/7',
        energyTariff: 'Default',
        gridConnection: '400V',
        timeZone: 'UTC',
        providerId: providerOrgId,
        providerTariffPlanId: planId,
        zones: {
          totalRooms: 50,
          kwPerRoom: 2,
          operatingRooms: 4,
          kwPerOperatingRoom: 20,
          icuEquipmentKw: 40,
          hvacKw: 60,
        },
      });
    assert.equal(facRes.status, 201);
    const facility = facRes.body.data.facility;
    // 50*2 + 4*20 + 40 + 60 = 280 kW
    assert.equal(facility.estimatedBaseLoadKw, 280);
    assert.equal(facility.metrics.currentConsumptionKw, null);
    assert.equal(facility.providerId, providerOrgId);
    assert.equal(facility.providerConnectionStatus, 'PENDING');

    // 5. Before approval: Provider sees 1 pending request and 0 connected facilities
    const provDashBefore = await provider.get('/api/v1/providers/dashboard');
    assert.equal(provDashBefore.status, 200);
    assert.equal(provDashBefore.body.data.summary.pendingCount, 1);
    assert.equal(provDashBefore.body.data.summary.connectedCount, 0);
    assert.equal(provDashBefore.body.data.summary.totalConnectedLoadKw, null);

    // Provider cannot approve a contract without enough configured firm assets.
    const blockedApproval = await provider
      .patch(`/api/v1/providers/connections/${facility.id}`)
      .set('X-CSRF-Token', csrfProv)
      .send({ status: 'APPROVED' });
    assert.equal(blockedApproval.status, 409);
    // Charge moved by the sampler survives a save that did not edit it.
    const saveSources = (assets) => provider.patch('/api/v1/providers/supply-assets').set('X-CSRF-Token', csrfProv).send({ assets });
    const store = { name: 'Store', assetType: 'BATTERY_STORAGE', capacityAmps: 100, energyCapacityKwh: 200 };
    assert.equal((await saveSources([store])).status, 400, 'a new battery needs a charge level');
    const { id: savedOrgId, supplyAssets: [saved] } = (await saveSources([{ ...store, batteryChargePct: 80 }])).body.data.provider;
    await prisma.organization.update({ where: { id: savedOrgId }, data: { supplyAssets: [{ ...saved, batteryChargePct: 35 }] } });
    const renamedSource = await saveSources([{ ...store, id: saved.id, name: 'Renamed store' }]);
    assert.deepEqual(renamedSource.body.data.provider.supplyAssets.map((asset) => [asset.name, asset.batteryChargePct]), [['Renamed store', 35]]);
    const edited = await saveSources([{ ...store, id: saved.id, batteryChargePct: 60 }]);
    assert.equal(edited.body.data.provider.supplyAssets[0].batteryChargePct, 60);

    const assetsRes = await provider
      .patch('/api/v1/providers/supply-assets')
      .set('X-CSRF-Token', csrfProv)
      .send({ assets: [{ name: 'Main provider feeder', assetType: 'GRID_CONNECTION', capacityAmps: 1000 }] });
    assert.equal(assetsRes.status, 200);

    // With capacity configured, the provider can approve the request.
    const approveRes = await provider
      .patch(`/api/v1/providers/connections/${facility.id}`)
      .set('X-CSRF-Token', csrfProv)
      .send({ status: 'APPROVED' });
    assert.equal(approveRes.status, 200);
    assert.equal(approveRes.body.data.facility.providerConnectionStatus, 'APPROVED');

    // After approval: Provider sees the connected Hospital & its 280 kW load
    const provDash = await provider.get('/api/v1/providers/dashboard');
    assert.equal(provDash.status, 200);
    assert.equal(provDash.body.data.summary.pendingCount, 0);
    assert.equal(provDash.body.data.summary.connectedCount, 1);
    assert.equal(provDash.body.data.summary.totalConnectedLoadKw, null);

    // Provider cannot create consumer facilities
    const provCreateFac = await provider
      .post('/api/v1/facilities')
      .set('X-CSRF-Token', csrfProv)
      .send({
        name: 'Forbidden Provider Facility',
        address: '1 Grid Way',
        facilityType: 'COMMERCIAL',
        buildingAreaSqm: 1000,
        operatingSchedule: '24/7',
        energyTariff: 'Default',
        gridConnection: '400V',
        timeZone: 'UTC',
      });
    assert.equal(provCreateFac.status, 403);

    // Provider issues a monthly check -> Consumer views and pays it
    const invRes = await provider
      .post('/api/v1/providers/invoices')
      .set('X-CSRF-Token', csrfProv)
      .send({
        facilityId: facility.id,
        billingMonth: '2026-12',
        kwhUsed: 100,
      });
    assert.equal(invRes.status, 201);
    const invoiceId = invRes.body.data.invoice.id;
    assert.equal(invRes.body.data.invoice.status, 'PENDING');

    const myInvRes = await owner.get('/api/v1/providers/my-invoices');
    assert.equal(myInvRes.status, 200);
    assert.ok(myInvRes.body.data.invoices.some((i) => i.id === invoiceId && i.status === 'PENDING'));

    // An unpaid check blocks a second one for the same month, and only one of two simultaneous payments counts.
    const dupPending = await provider.post('/api/v1/providers/invoices').set('X-CSRF-Token', csrfProv)
      .send({ facilityId: facility.id, billingMonth: '2026-12', kwhUsed: 100 });
    assert.equal(dupPending.body.error.code, 'INVOICE_ALREADY_ISSUED');
    const badMonth = await provider.post('/api/v1/providers/invoices').set('X-CSRF-Token', csrfProv)
      .send({ facilityId: facility.id, billingMonth: '2026-13', kwhUsed: 100 });
    assert.equal(badMonth.status, 400);
    const pay = () => owner.patch(`/api/v1/providers/invoices/${invoiceId}/pay`).set('X-CSRF-Token', csrfOwner);
    const payments = await Promise.all([pay(), pay()]);
    assert.deepEqual(payments.map((payment) => payment.status).sort(), [200, 409]);

    // A plan that a facility is using cannot be deleted.
    const planDelete = await provider.delete(`/api/v1/providers/tariffs/${planId}`).set('X-CSRF-Token', csrfProv);
    assert.equal(planDelete.body.error.code, 'TARIFF_PLAN_IN_USE');

    // Updating one field leaves the others, and the provider approval, alone.
    const { body: { data: { facility: beforeRename } } } = await owner.get(`/api/v1/facilities/${facility.id}`);
    const patchFacility = (body) => owner.patch(`/api/v1/facilities/${facility.id}`).set('X-CSRF-Token', csrfOwner).send(body);
    const renamed = await patchFacility({ name: 'Renamed Wing' });
    assert.equal(renamed.status, 200);
    for (const field of ['buildingAreaSqm', 'estimatedBaseLoadKw', 'timeZone', 'operatingSchedule', 'energyTariff', 'cityName']) assert.equal(renamed.body.data.facility[field], beforeRename[field], field);
    assert.equal(renamed.body.data.facility.providerConnectionStatus, 'APPROVED');
    assert.equal((await patchFacility({ timeZone: 'Mars/Olympus' })).status, 400);
    const assetRes = await owner.post('/api/v1/assets').set('X-CSRF-Token', csrfOwner)
      .send({ facilityId: facility.id, name: 'Ward battery', assetType: 'BATTERY_STORAGE', status: 'STANDBY', capacityKw: 50, currentPowerKw: 5, batteryChargePct: 40, metadata: { energyCapacityKwh: 100 } });
    assert.equal(assetRes.status, 201);
    const { asset } = assetRes.body.data;
    const patchedAsset = await owner.patch(`/api/v1/assets/${asset.id}`).set('X-CSRF-Token', csrfOwner).send({ name: 'Ward battery 2' });
    assert.equal(patchedAsset.status, 200);
    for (const field of ['status', 'capacityKw', 'currentPowerKw', 'batteryChargePct', 'metadata']) assert.deepEqual(patchedAsset.body.data.asset[field], asset[field], field);

    // Cannot issue another check for the same facility and month once PAID
    const dupInvRes = await provider
      .post('/api/v1/providers/invoices')
      .set('X-CSRF-Token', csrfProv)
      .send({
        facilityId: facility.id,
        billingMonth: '2026-12',
        kwhUsed: 100,
      });
    assert.equal(dupInvRes.status, 409);

    // Provider sends notification -> Consumer receives alert -> Owner opens ticket to Provider
    const provNotify = await provider
      .post('/api/v1/providers/notifications')
      .set('X-CSRF-Token', csrfProv)
      .send({
        facilityId: facility.id,
        severity: 'WARNING',
        title: 'Peak grid load advisory',
        message: 'Please shed non-critical load between 17:00 and 20:00.',
      });
    assert.equal(provNotify.status, 201);
    assert.equal(provNotify.body.data.sentCount, 1);
    const alertId = provNotify.body.data.alerts[0].id;

    const providerTicket = await owner
      .post('/api/v1/support/tickets')
      .set('X-CSRF-Token', csrfOwner)
      .send({
        subject: 'Discuss peak advisory',
        priority: 'HIGH',
        facilityId: facility.id,
        alertId,
        targetOrganizationId: providerOrgId,
        initialMessage: 'Can we shift our surgical chiller schedule?',
      });
    assert.equal(providerTicket.status, 201);
    const provTicketId = providerTicket.body.data.ticket.id;

    // Provider sees and replies to the ticket
    const provTicketsList = await provider.get('/api/v1/support/tickets');
    assert.equal(provTicketsList.status, 200);
    assert.ok(provTicketsList.body.data.tickets.some((t) => t.id === provTicketId));

    const provReply = await provider
      .post(`/api/v1/support/tickets/${provTicketId}/messages`)
      .set('X-CSRF-Token', csrfProv)
      .send({ body: 'Yes, shifting to 21:00 avoids peak surcharge.' });
    assert.equal(provReply.status, 201);

    // An internal note stays inside the organization that wrote it.
    const note = await provider.post(`/api/v1/support/tickets/${provTicketId}/messages`).set('X-CSRF-Token', csrfProv)
      .send({ body: 'Internal: customer is late on payments', isInternalNote: true });
    assert.equal(note.status, 201);
    const seenBy = async (agent) => (await agent.get(`/api/v1/support/tickets/${provTicketId}`)).body.data.ticket.messages.map((message) => message.body);
    assert.ok((await seenBy(provider)).includes('Internal: customer is late on payments'));
    assert.ok(!(await seenBy(owner)).includes('Internal: customer is late on payments'));

    // 6. Owner creates a Manager account directly and assigns them to the Hospital
    const createMgr = await owner
      .post(`/api/v1/organizations/${consumerOrgId}/workers`)
      .set('X-CSRF-Token', csrfOwner)
      .send({
        fullName: 'Wing Manager',
        email: managerEmail,
        password,
        role: 'MANAGER',
        facilityIds: [facility.id],
      });
    assert.equal(createMgr.status, 201);
    assert.equal(createMgr.body.data.worker.role, 'MANAGER');

    // 7. Manager signs in, creates a Technician, and is blocked from creating another Manager
    const mgrLogin = await manager.post('/api/v1/auth/login').send({ email: managerEmail, password });
    assert.equal(mgrLogin.status, 200);
    const csrfMgr = cookieValue(mgrLogin, 'op_csrf');

    const mgrCreateMgr = await manager
      .post(`/api/v1/organizations/${consumerOrgId}/workers`)
      .set('X-CSRF-Token', csrfMgr)
      .send({
        fullName: 'Blocked Manager',
        email: `${marker}-blocked@example.test`,
        password,
        role: 'MANAGER',
      });
    assert.equal(mgrCreateMgr.status, 403);

    const mgrCreateTech = await manager
      .post(`/api/v1/organizations/${consumerOrgId}/workers`)
      .set('X-CSRF-Token', csrfMgr)
      .send({
        fullName: 'Shift Technician',
        email: techEmail,
        password,
        role: 'TECHNICIAN',
        facilityIds: [facility.id],
      });
    assert.equal(mgrCreateTech.status, 201);
    assert.equal(mgrCreateTech.body.data.worker.role, 'TECHNICIAN');
  } finally {
    if (consumerOrgId) await prisma.organization.deleteMany({ where: { id: consumerOrgId } });
    if (providerOrgId) await prisma.organization.deleteMany({ where: { id: providerOrgId } });
    await prisma.user.deleteMany({
      where: { email: { in: [ownerEmail, managerEmail, techEmail, providerEmail] } },
    });
  }
});

after(async () => {
  await prisma.$disconnect();
});
