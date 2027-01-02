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
        solarUsedKw: raw.solarUsedKw != null ? Number(raw.solarUsedKw) : null,
        generatorKw: Number(raw.generatorKw ?? 0),
        batteryDischargeKw: raw.batteryDischargeKw != null ? Number(raw.batteryDischargeKw) : null,
        sourceBreakdownComplete: Boolean(raw.sourceBreakdownComplete),
        batterySocPct: raw.batterySocPct != null ? Number(raw.batterySocPct) : null,
        gridImportKw: Number(raw.gridImportKw ?? 0),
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
        solarUsedKw: raw.solarUsedKw != null ? Number(raw.solarUsedKw) : null,
        generatorKw: Number(raw.generatorKw ?? 0),
        batteryDischargeKw: raw.batteryDischargeKw != null ? Number(raw.batteryDischargeKw) : null,
        sourceBreakdownComplete: Boolean(raw.sourceBreakdownComplete),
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
      facilityAreaSqm = 2500, spike = false, minSpikeKw = 0, estimatedLoadKw = null, supply = [], hour = new Date().getUTCHours(),
      minute = 0, dayOfYear = 172, solarMultiplier = 1, daylightHoursOverride = null, extraLoadKw = 0, generatorEnabled = true,
      batteryEnergyKwh = 0, batteryPowerKw = 0, batterySocPct = null, intervalHours = 0.25, gridAvailable = true,
    } = {}) {
      const scale = Math.max(0.6, facilityAreaSqm / 2500);
      const baseDemand = estimatedLoadKw == null
        ? Math.round((110 + Math.random() * 45) * scale + Math.max(0, extraLoadKw))
        : Math.max(0, Math.round(estimatedLoadKw * (0.85 + Math.random() * 0.3) + Math.max(0, extraLoadKw)));
      const powerDemandKw = spike ? Math.max(Math.round(baseDemand * 1.65), minSpikeKw) : baseDemand;
      const solarCapacityKw = supply.filter((asset) => asset.assetType === 'SOLAR_PANELS' && !['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status))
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
      const renewableKw = Math.round(solarAvailableKw * 10) / 10;
      const generatorCapacityKw = generatorEnabled ? supply.filter((asset) =>
        ['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(asset.assetType) &&
        !['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status) &&
        (asset.fuelLevelLitres == null || Number(asset.fuelLevelLitres) > 0))
        .reduce((sum, asset) => sum + Math.max(0, asset.capacityKw), 0) : 0;
      // Round only what is reported: rounding the supply first would show a shortage that does not exist.
      const generatorKw = Math.min(generatorCapacityKw, remainingDemandKw);
      const remainingAfterGeneratorKw = Math.max(0, remainingDemandKw - generatorKw);
      const gridCapacityKw = gridAvailable
        ? supply.filter((asset) => asset.assetType === 'GRID_CONNECTION' && !['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status))
          .reduce((sum, asset) => sum + Math.max(0, Number(asset.capacityKw || 0)), 0)
        : 0;
      const gridImportKw = Math.min(remainingAfterGeneratorKw, gridCapacityKw);
      const unservedKw = Math.max(0, remainingAfterGeneratorKw - gridImportKw);
      const gridExportKw = Math.max(0, remainingSolarKw);
      const servedDemandKw = Math.max(0, powerDemandKw - unservedKw);
      const consumptionKwh = Math.round((servedDemandKw * intervalHours) * 100) / 100;
      return {
        dataSource: 'SIMULATED',
        consumptionKwh,
        powerDemandKw,
        solarUsedKw: Math.round(solarToLoadKw * 10) / 10,
        batteryDischargeKw: Math.round(Math.max(0, batteryPower) * 10) / 10,
        sourceBreakdownComplete: true,
        voltageV: Math.round((228 + Math.random() * 6) * 10) / 10,
        currentA: Math.round((servedDemandKw * 1000) / 400 / 1.732),
        renewableKw,
        generatorKw: Math.round(generatorKw * 10) / 10,
        batterySocPct: updatedBatterySocPct == null ? null : Math.round(updatedBatterySocPct * 10) / 10,
        gridImportKw,
        gridExportKw,
        unservedKw,
      };
    },
  },
};
