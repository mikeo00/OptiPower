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
        generatorKw: Number(raw.generatorKw ?? 0),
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
        generatorKw: Number(raw.generatorKw ?? 0),
        batterySocPct: raw.batterySocPct != null ? Number(raw.batterySocPct) : null,
        gridImportKw: Number(raw.gridImportKw ?? 0),
        gridExportKw: Number(raw.gridExportKw ?? 0),
      };
    },
  },
  SIMULATED: {
    key: 'SIMULATED',
    label: 'Simulated Development Telemetry',
    generate({
      facilityAreaSqm = 2500, spike = false, estimatedLoadKw = null, supply = [], hour = new Date().getUTCHours(),
      minute = 0, dayOfYear = 172, solarMultiplier = 1, daylightHoursOverride = null, extraLoadKw = 0, generatorEnabled = true,
      batteryEnergyKwh = 0, batteryPowerKw = 0, batterySocPct = null, intervalHours = 0.25,
    } = {}) {
      const scale = Math.max(0.6, facilityAreaSqm / 2500);
      const baseDemand = estimatedLoadKw == null
        ? Math.round((110 + Math.random() * 45) * scale + Math.max(0, extraLoadKw))
        : Math.max(0, Math.round(estimatedLoadKw * (0.85 + Math.random() * 0.3) + Math.max(0, extraLoadKw)));
      const powerDemandKw = spike ? Math.round(baseDemand * 1.65) : baseDemand;
      const solarCapacityKw = supply.filter((asset) => asset.assetType === 'SOLAR_PANELS' && asset.status !== 'OFFLINE' && asset.status !== 'FAULT')
        .reduce((sum, asset) => sum + Math.max(0, asset.capacityKw), 0);
      const seasonalDaylightHours = 12 + 2.5 * Math.cos(((dayOfYear - 172) / 365) * Math.PI * 2);
      const daylightHours = daylightHoursOverride == null ? seasonalDaylightHours : Math.min(16, Math.max(6, Number(daylightHoursOverride)));
      const sunrise = 12 - daylightHours / 2;
      const daylightProgress = (hour + minute / 60 - sunrise) / daylightHours;
      const solarProfile = daylightProgress >= 0 && daylightProgress <= 1 ? Math.sin(daylightProgress * Math.PI) : 0;
      const solarAvailableKw = solarCapacityKw * Math.max(0, solarProfile) * Math.min(2, Math.max(0, solarMultiplier)) * (0.78 + Math.random() * 0.18);
      const solarToLoadKw = Math.min(powerDemandKw, solarAvailableKw);
      let remainingDemandKw = Math.max(0, powerDemandKw - solarToLoadKw);
      let updatedBatterySocPct = batteryEnergyKwh > 0 ? Math.min(100, Math.max(0, batterySocPct ?? 50)) : null;
      let batteryPower = 0;
      let remainingSolarKw = Math.max(0, solarAvailableKw - solarToLoadKw);
      if (batteryEnergyKwh > 0 && batteryPowerKw > 0 && updatedBatterySocPct != null) {
        const energyStoredKwh = batteryEnergyKwh * updatedBatterySocPct / 100;
        if (remainingDemandKw > 0) {
          batteryPower = Math.min(remainingDemandKw, batteryPowerKw, energyStoredKwh * 0.9 / intervalHours);
          updatedBatterySocPct = Math.max(0, updatedBatterySocPct - batteryPower * intervalHours / 0.9 / batteryEnergyKwh * 100);
          remainingDemandKw -= batteryPower;
        } else if (remainingSolarKw > 0) {
          const availableRoomKw = (batteryEnergyKwh - energyStoredKwh) / (intervalHours * 0.9);
          batteryPower = -Math.min(remainingSolarKw, batteryPowerKw, Math.max(0, availableRoomKw));
          updatedBatterySocPct = Math.min(100, updatedBatterySocPct + (-batteryPower) * intervalHours * 0.9 / batteryEnergyKwh * 100);
          remainingSolarKw -= -batteryPower;
        }
      }
      const renewableKw = Math.round(solarAvailableKw);
      const generatorCapacityKw = generatorEnabled ? supply.filter((asset) => asset.assetType === 'DIESEL_GENERATOR' && asset.status === 'ONLINE')
        .reduce((sum, asset) => sum + Math.max(0, asset.capacityKw), 0) : 0;
      const generatorKw = Math.round(Math.min(generatorCapacityKw, remainingDemandKw));
      const gridImportKw = Math.max(0, remainingDemandKw - generatorKw);
      const gridExportKw = Math.max(0, remainingSolarKw);
      const consumptionKwh = Math.round((powerDemandKw * intervalHours) * 100) / 100;
      return {
        dataSource: 'SIMULATED',
        consumptionKwh,
        powerDemandKw,
        voltageV: Math.round((228 + Math.random() * 6) * 10) / 10,
        currentA: Math.round((powerDemandKw * 1000) / 400 / 1.732),
        renewableKw,
        generatorKw,
        batterySocPct: updatedBatterySocPct == null ? null : Math.round(updatedBatterySocPct * 10) / 10,
        gridImportKw,
        gridExportKw,
      };
    },
  },
};
