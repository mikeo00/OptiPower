export function detectAnomaly(measurement, baselineKw = 150) {
  if (measurement.powerDemandKw > Math.max(50, baselineKw) * 1.45) {
    return {
      isAnomaly: true,
      anomalyReason: `Power demand spike (${measurement.powerDemandKw} kW exceeds 145% of baseline)`,
    };
  }
  if (
    typeof measurement.voltageV === 'number' &&
    (measurement.voltageV < 195 || measurement.voltageV > 440)
  ) {
    return {
      isAnomaly: true,
      anomalyReason: `Voltage out of nominal range (${measurement.voltageV} V)`,
    };
  }
  return { isAnomaly: false, anomalyReason: null };
}

export const telemetryProviders = {
  SENSOR: {
    key: 'SENSOR',
    label: 'Physical Sensor / Meter',
    normalize(raw) {
      return {
        dataSource: 'SENSOR',
        consumptionKwh: Number(raw.consumptionKwh),
        powerDemandKw: Number(raw.powerDemandKw),
        voltageV: raw.voltageV != null ? Number(raw.voltageV) : null,
        currentA: raw.currentA != null ? Number(raw.currentA) : null,
        renewableKw: Number(raw.renewableKw ?? 0),
        batterySocPct: raw.batterySocPct != null ? Number(raw.batterySocPct) : null,
        gridImportKw: Number(raw.gridImportKw ?? raw.powerDemandKw ?? 0),
        gridExportKw: Number(raw.gridExportKw ?? 0),
      };
    },
  },
  EXTERNAL_API: {
    key: 'EXTERNAL_API',
    label: 'External Utility / Inverter API',
    normalize(raw) {
      return {
        dataSource: 'EXTERNAL_API',
        consumptionKwh: Number(raw.consumptionKwh),
        powerDemandKw: Number(raw.powerDemandKw),
        voltageV: raw.voltageV != null ? Number(raw.voltageV) : null,
        currentA: raw.currentA != null ? Number(raw.currentA) : null,
        renewableKw: Number(raw.renewableKw ?? 0),
        batterySocPct: raw.batterySocPct != null ? Number(raw.batterySocPct) : null,
        gridImportKw: Number(raw.gridImportKw ?? 0),
        gridExportKw: Number(raw.gridExportKw ?? 0),
      };
    },
  },
  SIMULATED: {
    key: 'SIMULATED',
    label: 'Simulated Development Telemetry',
    generate({ facilityAreaSqm = 2500, spike = false } = {}) {
      const scale = Math.max(0.6, facilityAreaSqm / 2500);
      const baseDemand = Math.round((110 + Math.random() * 45) * scale);
      const powerDemandKw = spike ? Math.round(160 * scale * 1.65) : baseDemand;
      const renewableKw = Math.round(powerDemandKw * (0.25 + Math.random() * 0.2));
      const gridImportKw = Math.max(0, powerDemandKw - renewableKw);
      const gridExportKw = renewableKw > powerDemandKw ? renewableKw - powerDemandKw : 0;
      const consumptionKwh = Math.round((powerDemandKw / 4) * 100) / 100;
      return {
        dataSource: 'SIMULATED',
        consumptionKwh,
        powerDemandKw,
        voltageV: Math.round((228 + Math.random() * 6) * 10) / 10,
        currentA: Math.round((powerDemandKw * 1000) / 400 / 1.732),
        renewableKw,
        batterySocPct: Math.round(60 + Math.random() * 32),
        gridImportKw,
        gridExportKw,
      };
    },
  },
};
