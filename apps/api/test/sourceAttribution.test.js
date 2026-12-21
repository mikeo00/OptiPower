import assert from 'node:assert/strict';
import { test } from 'node:test';
import { measurementSourceKwh } from '../src/services/sourceAttribution.js';
import { telemetryProviders } from '../src/services/telemetryProviders.js';

test('sensor readings without a grid value do not get classified as grid imports', () => {
  const normalized = telemetryProviders.SENSOR.normalize({ consumptionKwh: 10, powerDemandKw: 60 });
  assert.equal(normalized.gridImportKw, 0);
  assert.equal(normalized.sourceBreakdownComplete, false);
});

test('unattributed history is never presented as grid energy', () => {
  assert.deepEqual(measurementSourceKwh({ consumptionKwh: 12, powerDemandKw: 0, gridImportKw: 12 }), {
    solarKwh: 0,
    batteryKwh: 0,
    generatorKwh: 0,
    gridKwh: 0,
    unattributedKwh: 12,
  });
});

test('complete generator-only source data produces no grid energy', () => {
  assert.deepEqual(measurementSourceKwh({
    consumptionKwh: 20,
    powerDemandKw: 120,
    sourceBreakdownComplete: true,
    solarUsedKw: 0,
    batteryDischargeKw: 0,
    generatorKw: 120,
    gridImportKw: 0,
  }), {
    solarKwh: 0,
    batteryKwh: 0,
    generatorKwh: 20,
    gridKwh: 0,
    unattributedKwh: 0,
  });
});

test('complete source data includes battery supply and keeps unserved load out of consumption', () => {
  const sources = measurementSourceKwh({
    consumptionKwh: 10,
    powerDemandKw: 60,
    sourceBreakdownComplete: true,
    solarUsedKw: 30,
    batteryDischargeKw: 15,
    generatorKw: 15,
    gridImportKw: 0,
  });
  assert.equal(sources.solarKwh, 5);
  assert.equal(sources.batteryKwh, 2.5);
  assert.equal(sources.generatorKwh, 2.5);
  assert.equal(sources.gridKwh, 0);
  assert.equal(sources.unattributedKwh, 0);
});

test('source values are capped to delivered power and residual consumption remains unattributed', () => {
  const sources = measurementSourceKwh({
    consumptionKwh: 10,
    powerDemandKw: 40,
    sourceBreakdownComplete: true,
    solarUsedKw: 10,
    batteryDischargeKw: 0,
    generatorKw: 10,
    gridImportKw: 10,
  });
  assert.equal(sources.solarKwh, 2.5);
  assert.equal(sources.generatorKwh, 2.5);
  assert.equal(sources.gridKwh, 2.5);
  assert.equal(sources.unattributedKwh, 2.5);
});
