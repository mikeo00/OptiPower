import assert from 'node:assert/strict';
import { after, test } from 'node:test';

process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
const { prisma } = await import('../src/lib/prisma.js');
const { createDemo } = await import('../src/demo.js');
const { verifyPassword } = await import('../src/lib/passwords.js');

const copy = { domain: 'demo-test.optipower.local', label: 'Demo test' };
const demoOrganizations = { memberships: { some: { user: { email: { endsWith: `@${copy.domain}` } } } } };
let bystander;

test('demo account: running it twice leaves one clean copy and other accounts alone', async () => {
  // The same name without a demo member is somebody else's organization.
  bystander = await prisma.organization.create({ data: { name: 'Cedar Hills Group (Demo test)' } });
  await createDemo('first-demo-password', copy);
  const { facilities } = await createDemo('second-demo-password', copy);

  assert.equal(await prisma.organization.count({ where: demoOrganizations }), 2);
  assert.ok(await prisma.organization.findUnique({ where: { id: bystander.id } }));
  const owner = await prisma.user.findUnique({ where: { email: `owner@${copy.domain}` } });
  assert.ok(await verifyPassword('second-demo-password', owner.passwordHash));

  for (const facility of facilities) {
    const { _count, _sum, _min, _max } = await prisma.energyMeasurement.aggregate({
      where: { facilityId: facility.id }, _count: true, _sum: { unservedKw: true, consumptionKwh: true }, _min: { batterySocPct: true }, _max: { batterySocPct: true, renewableKw: true },
    });
    assert.equal(_count, 30 * 144);
    assert.equal(_sum.unservedKw, 0, `${facility.name} is always supplied`);
    assert.ok(_sum.consumptionKwh > 0 && _max.renewableKw > 0);
    assert.ok(_max.batterySocPct - _min.batterySocPct > 10, `${facility.name} battery is used`);
  }
  for (const model of ['forecastRun', 'optimizationRun', 'report']) {
    const jobs = await prisma[model].findMany({ where: { organization: demoOrganizations }, select: { status: true, errorMessage: true } });
    assert.ok(jobs.length && jobs.every((job) => job.status === 'COMPLETED'), `${model}: ${JSON.stringify(jobs)}`);
  }
});

after(async () => {
  await prisma.organization.deleteMany({ where: { OR: [demoOrganizations, { id: bystander?.id ?? '' }] } });
  await prisma.user.deleteMany({ where: { email: { endsWith: `@${copy.domain}` } } });
  await prisma.$disconnect();
});
