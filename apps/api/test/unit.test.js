import assert from 'node:assert/strict';
import { test } from 'node:test';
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
    summaryLines: ['totalKwh: 100'],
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
