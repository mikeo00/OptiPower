import assert from 'node:assert/strict';
import { test } from 'node:test';
import { batteryHoldsPeak } from '../src/services/optimizationEngine.js';
import { upgradeAdvice } from '../src/services/upgradeAdvice.js';
import { detectAnomaly, telemetryProviders } from '../src/services/telemetryProviders.js';
import { aggregateMeasurements, parseTariffRate } from '../src/services/forecastingEngine.js';
import { buildReportPdfBuffer } from '../src/lib/pdfExport.js';

test('detectAnomaly flags power spikes and out-of-range voltage', () => {
  const normal = detectAnomaly({ powerDemandKw: 120, voltageV: 230 }, 100);
  assert.equal(normal.isAnomaly, false);

  const spike = detectAnomaly({ powerDemandKw: 200, voltageV: 230 }, 100);
  assert.equal(spike.isAnomaly, true);
  assert.match(spike.anomalyReason, /145%/);

  const lowVoltage = detectAnomaly({ powerDemandKw: 100, voltageV: 180 }, 100);
  assert.equal(lowVoltage.isAnomaly, true);
  assert.match(lowVoltage.anomalyReason, /Voltage/);
});

test('telemetryProviders.SIMULATED.generate tags dataSource as SIMULATED', () => {
  const sample = telemetryProviders.SIMULATED.generate({
    facilityAreaSqm: 2500,
    spike: false,
    supply: [{ assetType: 'DIESEL_GENERATOR', capacityKw: 200, status: 'ONLINE' }],
  });
  assert.equal(sample.dataSource, 'SIMULATED');
  assert.ok(sample.consumptionKwh > 0);
  assert.ok(sample.powerDemandKw > 0);
});

test('parseTariffRate extracts $/kWh rate and falls back to Lebanon tariff', () => {
  assert.equal(parseTariffRate('Industrial ($0.19/kWh)'), 0.19);
  assert.equal(parseTariffRate('Standard Commercial'), 0.56);
});

test('aggregateMeasurements groups readings into hourly buckets', () => {
  const buckets = aggregateMeasurements(
    [
      { recordedAt: '2026-12-15T10:05:00Z', consumptionKwh: 20, powerDemandKw: 80, dataSource: 'SENSOR' },
      { recordedAt: '2026-12-15T10:35:00Z', consumptionKwh: 30, powerDemandKw: 100, dataSource: 'SENSOR' },
      { recordedAt: '2026-12-15T11:10:00Z', consumptionKwh: 25, powerDemandKw: 90, dataSource: 'SENSOR' },
    ],
    'HOURLY'
  );
  assert.equal(buckets.length, 2);
  assert.equal(buckets[0].actualKwh, 50);
  assert.equal(buckets[0].actualDemandKw, 90);
});

test('buildReportPdfBuffer produces a valid PDF 1.4 buffer', () => {
  const buf = buildReportPdfBuffer({
    title: 'OptiPower Test Report',
    subtitle: 'Unit test subtitle',
    summary: [['Total (kWh)', 100]],
    columns: ['Date', 'kWh'],
    rows: [{ Date: '2026-12-15', kWh: 100 }],
  });
  const text = buf.toString('utf8');
  assert.ok(text.startsWith('%PDF-1.4'));
  assert.ok(text.includes('%%EOF'));
});

test('a report longer than one page keeps every row in the PDF', () => {
  const rows = Array.from({ length: 150 }, (_, index) => ({ Row: `row-${index}` }));
  const pdf = buildReportPdfBuffer({ title: 'Long', subtitle: 'Report', columns: ['Row'], rows }).toString('latin1');
  assert.ok((pdf.match(/\/Type \/Page\b/g) ?? []).length > 1);
  assert.ok(rows.every((row) => pdf.includes(`(${row.Row})`)));
});

test('sensor readings without a grid value do not get classified as grid imports', () => {
  const normalized = telemetryProviders.SENSOR.normalize({ consumptionKwh: 10, powerDemandKw: 60 });
  assert.equal(normalized.gridImportKw, 0);
  assert.equal(normalized.sourceBreakdownComplete, false);
});

test('peak shaving only targets a grid level the battery can hold through the last peak hour', () => {
  const netDemand = Array.from({ length: 24 }, (_, hour) => (hour >= 16 ? 200 + hour : 50));
  const battery = { startKwh: 300, minKwh: 50, maxKwh: 300, chargeKw: 0, dischargeKw: 100 };
  const noCharge = () => 0;
  // 225 kWh can be delivered; holding 191 kW needs about 228 kWh, holding 192 kW needs 220 kWh.
  assert.equal(batteryHoldsPeak(191, netDemand, battery, noCharge), false);
  assert.equal(batteryHoldsPeak(192, netDemand, battery, noCharge), true);
  // More energy does not help when the battery power is too small for the highest hour.
  assert.equal(batteryHoldsPeak(192, netDemand, { ...battery, dischargeKw: 20 }, noCharge), false);
});

test('upgrade advice sizes equipment from the hours that were not covered well', () => {
  const day = (change) => Array.from({ length: 24 }, (_, hour) => ({
    hour, demandKw: 100, solarKw: 0, optimizedGridKw: 100, generatorKw: 0, unservedKw: 0, batteryActionKw: 0, batterySocPct: 0, tariffRate: 0.2, ...change(hour),
  }));
  const site = { solarCapacityKw: 0, solarReadingsComplete: true, buildingAreaSqm: 1007, batteryEnergyKwh: 0, batteryPowerKw: 0, gridImportLimitKw: 100, minBatterySocPct: 15, offPeakRate: 0, peakRate: 0, allowGenerator: true, generators: [], idleGenerators: [] };
  const only = (rows, change, category) => upgradeAdvice(rows, { ...site, ...change }).filter((item) => item.category === category);

  const short = day(() => ({ optimizedGridKw: 50, unservedKw: 50 }));
  assert.match(only(short, {}, 'UPGRADE_GENERATOR')[0].title, /Add a generator of about 60 kW/);
  assert.match(only(short, { idleGenerators: [{ name: 'Old diesel', capacityKw: 80 }] }, 'GENERATOR_AVAILABILITY')[0].title, /Old diesel/);
  const two = day(() => ({ optimizedGridKw: 30, generatorKw: 70 }));
  const generators = [{ name: 'A', capacityKw: 40 }, { name: 'B', capacityKw: 40 }];
  assert.match(only(two, { generators }, 'UPGRADE_GENERATOR')[0].title, /Replace 2 generators with one of about 85 kW/);
  assert.equal(only(two, { generators: [{ name: 'A', capacityKw: 90 }] }, 'UPGRADE_GENERATOR').length, 0, 'one generator that copes stays');

  assert.ok(only(day(() => ({})), {}, 'UPGRADE_SOLAR')[0].estimatedSavingsUsd > 0);
  assert.equal(only(day(() => ({})), { solarOff: true }, 'UPGRADE_SOLAR').length, 0, 'switched-off panels are not a reason to buy more');
  // A few dark readings once suggested 1580 panels for a 1007 m² building.
  const dark = day((hour) => (hour > 12 && hour < 16 ? { demandKw: 200, optimizedGridKw: 198, solarKw: 1.6 } : { demandKw: 200, optimizedGridKw: 200 }));
  const [, panels] = only(dark, { solarCapacityKw: 6, solarReadingsComplete: false }, 'UPGRADE_SOLAR')[0].title.match(/about (\d+) solar/);
  assert.ok(panels > 0 && panels * 2.6 <= 1007 * 0.6, `${panels} panels fit on the roof`);
  const priced = day((hour) => ({ tariffRate: hour >= 16 && hour < 21 ? 0.28 : 0.12 }));
  const [, kwh] = only(priced, { offPeakRate: 0.12, peakRate: 0.28, gridImportLimitKw: 500 }, 'UPGRADE_BATTERY')[0].title.match(/about (\d+) kWh/);
  assert.ok(kwh <= 200, 'a new battery holds at most two hours of the highest demand');
  const sunny = day((hour) => (hour > 8 && hour < 16 ? { solarKw: 180, optimizedGridKw: 0 } : {}));
  assert.match(only(sunny, { solarCapacityKw: 200 }, 'UPGRADE_BATTERY')[0].rationale, /560 kWh of solar/);
  assert.equal(only(sunny, { solarCapacityKw: 200 }, 'UPGRADE_SOLAR').length, 0, 'no more panels when solar is already wasted');
});

test('a simulated generator that is big enough leaves nothing unserved', () => {
  const supply = [{ assetType: 'DIESEL_GENERATOR', status: 'ONLINE', capacityKw: 1500 }, { assetType: 'SOLAR_PANELS', status: 'ONLINE', capacityKw: 6 }];
  for (let hour = 0; hour < 24; hour += 1) {
    assert.equal(telemetryProviders.SIMULATED.generate({ supply, hour, batteryEnergyKwh: 0.4, batteryPowerKw: 3, batterySocPct: 0, intervalHours: 1 }).unservedKw, 0);
  }
  assert.ok(telemetryProviders.SIMULATED.generate({ supply: [{ ...supply[0], capacityKw: 20 }], hour: 1 }).unservedKw > 0.5, 'a real shortage still shows');
});
