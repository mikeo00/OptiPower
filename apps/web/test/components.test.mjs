import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { demoDay, demoWeek } from '../src/lib/demoEnergy.js';
import { formatTime, money, round1 } from '../src/lib/format.js';
import { navSections } from '../src/lib/navigation.js';

test('navigation permissions enforce RBAC routes for each role', () => {
  const allItems = navSections.flatMap((s) => s.items);
  const supportPaths = allItems.filter((i) => i.roles.includes('support')).map((i) => i.path);
  assert.ok(supportPaths.includes('/support'));
  assert.ok(supportPaths.includes('/notifications'));
  assert.ok(!supportPaths.includes('/optimization'));
  assert.ok(!supportPaths.includes('/forecasting'));

  const analystPaths = allItems.filter((i) => i.roles.includes('analyst')).map((i) => i.path);
  assert.ok(analystPaths.includes('/forecasting'));
  assert.ok(analystPaths.includes('/reports'));
  assert.ok(analystPaths.includes('/optimization'));
});

test('UI components render accessible markup', async () => {
  const cacheDir = resolve(process.cwd(), 'node_modules/.cache');
  mkdirSync(cacheDir, { recursive: true });
  const outfile = resolve(cacheDir, 'ui-components-test.mjs');

  try {
    await build({
      entryPoints: [resolve(process.cwd(), 'src/components/ui/index.jsx')],
      bundle: true,
      format: 'esm',
      packages: 'external',
      jsx: 'automatic',
      outfile,
    });
    const { Badge, Button, Card, EmptyState, LocaleProvider } = await import(pathToFileURL(outfile).href);
    const html = renderToStaticMarkup(
      React.createElement(
        LocaleProvider,
        null,
        React.createElement(
          Card,
          null,
          React.createElement(Badge, { tone: 'success', dot: true }, 'ONLINE'),
          React.createElement(Button, { variant: 'primary' }, 'Run Forecast'),
          React.createElement(EmptyState, { title: 'No alerts', description: 'All systems nominal' })
        )
      )
    );
    assert.match(html, /ONLINE/);
    assert.match(html, /Run Forecast/);
    assert.match(html, /No alerts/);
  } finally {
    rmSync(outfile, { force: true });
  }
});

test('missing numbers stay missing and times use the facility time zone', () => {
  assert.equal(round1(null), null);
  assert.equal(round1(46.283950617), 46.3);
  assert.equal(money(null), 'N/A');
  assert.equal(money(0), '$0.00');
  assert.equal(formatTime('2026-12-29T22:30:00Z', 'Asia/Beirut'), '00:30');
  assert.equal(formatTime('2026-12-29T22:30:00Z', 'not/a-zone').length, 5);
});

test('home page demo data: sources add up to demand and the battery only shaves the evening peak', () => {
  const day = demoDay();
  day.forEach((hour, index) => {
    assert.ok(Math.abs(hour.solar + hour.battery + hour.grid - hour.demand) < 1e-9);
    assert.ok(hour.grid >= 0 && hour.batteryPct >= 19.999 && hour.batteryPct <= 100);
    assert.ok(hour.battery === 0 || (index >= 17 && index < 22));
  });
  assert.ok(day[16].batteryPct > 60 && day[17].battery > 0 && day[23].batteryPct < 21);
  assert.ok(demoWeek().every((item) => item.cost < item.costGridOnly));
});

test('copying test assets sends only what was edited', async () => {
  const { assetChanges, updatedAssetBody } = await import('../src/lib/assets.js');
  const battery = { id: 'b', name: 'Battery', assetType: 'BATTERY_STORAGE', status: 'ONLINE', capacityKw: 50, batteryChargePct: 60, metadata: { energyCapacityKwh: 100 } };
  const diesel = { id: 'd', name: 'Diesel', assetType: 'DIESEL_GENERATOR', status: 'ONLINE', capacityKw: 80, batteryChargePct: null, metadata: { fuelLevelLitres: 300 } };
  const same = assetChanges([battery, diesel], [battery, diesel]);
  assert.equal(same.added.length + same.updated.length + same.removed.length, 0);

  const bigger = { ...battery, capacityKw: 70, metadata: { energyCapacityKwh: 200 } };
  const changes = assetChanges([battery, diesel], [bigger, { ...diesel, id: 'test-1' }]);
  assert.deepEqual([changes.updated.length, changes.added[0].id, changes.removed[0].id], [1, 'test-1', 'd']);
  // The charge moved to 41% in the meantime and is not sent back; other saved details are kept.
  assert.deepEqual(updatedAssetBody(changes.updated[0], { energyCapacityKwh: 100, note: 'kept' }), { capacityKw: 70, metadata: { energyCapacityKwh: 200, note: 'kept' } });
});
