export function measurementSourceKwh(measurement) {
  const consumptionKwh = Math.max(0, Number(measurement.consumptionKwh || 0));
  const empty = { solarKwh: 0, batteryKwh: 0, generatorKwh: 0, gridKwh: 0, unattributedKwh: consumptionKwh };
  if (!measurement.sourceBreakdownComplete || consumptionKwh === 0) return empty;

  const demandKw = Math.max(0, Number(measurement.powerDemandKw || 0));
  if (demandKw === 0) return empty;
  const sourceKw = {
    solarKwh: Math.max(0, Number(measurement.solarUsedKw || 0)),
    batteryKwh: Math.max(0, Number(measurement.batteryDischargeKw || 0)),
    generatorKwh: Math.max(0, Number(measurement.generatorKw || 0)),
    gridKwh: Math.max(0, Number(measurement.gridImportKw || 0)),
  };
  const totalSourceKw = Object.values(sourceKw).reduce((sum, value) => sum + value, 0);
  if (totalSourceKw === 0) return empty;

  const scale = totalSourceKw > demandKw ? demandKw / totalSourceKw : 1;
  const energy = Object.fromEntries(Object.entries(sourceKw).map(([key, kw]) => [key, consumptionKwh * kw * scale / demandKw]));
  const attributedKwh = Object.values(energy).reduce((sum, value) => sum + value, 0);
  return { ...energy, unattributedKwh: Math.max(0, consumptionKwh - attributedKwh) };
}
