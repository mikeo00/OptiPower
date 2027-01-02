import { round1 } from './format.js';

export const ASSET_CATALOG = [
  { type: 'GRID_CONNECTION', label: 'EDL / Utility Connection', short: 'GRID', tone: 'blue', defaultKw: 250 },
  { type: 'SOLAR_PANELS', label: 'Rooftop Solar Panels', short: 'SOLAR', tone: 'green', defaultKw: 120 },
  { type: 'BATTERY_STORAGE', label: 'Battery Storage', short: 'BESS', tone: 'teal', defaultKw: 80 },
  { type: 'DIESEL_GENERATOR', label: 'On-site Diesel Generator', short: 'GEN', tone: 'amber', defaultKw: 150 },
  { type: 'NATURAL_GAS_GENERATOR', label: 'Natural Gas Generator', short: 'GAS', tone: 'amber', defaultKw: 150 },
  { type: 'EQUIPMENT_LOAD', label: 'Equipment / Load', short: 'LOAD', tone: 'amber', defaultKw: 5 },
];

const LEGACY_ASSET_META = {
  MAIN_DISTRIBUTION: { type: 'MAIN_DISTRIBUTION', label: 'Main Distribution', short: 'MDB', tone: 'dark', defaultKw: 400 },
  ENERGY_METER: { type: 'ENERGY_METER', label: 'Energy Meter', short: 'MTR', tone: 'neutral', defaultKw: 0 },
  SMART_SENSOR: { type: 'SMART_SENSOR', label: 'Smart Sensor', short: 'SNS', tone: 'neutral', defaultKw: 0 },
};

export const STATUS_OPTIONS = [
  { value: 'ONLINE', label: 'Online' },
  { value: 'STANDBY', label: 'Standby' },
  { value: 'WARNING', label: 'Warning' },
  { value: 'FAULT', label: 'Fault' },
  { value: 'OFFLINE', label: 'Offline' },
];

export const TYPE_META = Object.fromEntries([...ASSET_CATALOG, ...Object.values(LEGACY_ASSET_META)].map((item) => [item.type, item]));

export function statusTone(status) {
  if (status === 'ONLINE') return 'green';
  if (status === 'WARNING' || status === 'STANDBY') return 'amber';
  return 'neutral';
}

export function assetConditionSummary(asset) {
  const details = [];
  const metadata = asset.metadata ?? {};
  if (metadata.commissionedOn && Number(metadata.serviceLifeYears) > 0) {
    const expiry = new Date(metadata.commissionedOn);
    expiry.setFullYear(expiry.getFullYear() + Number(metadata.serviceLifeYears));
    const days = Math.ceil((expiry.getTime() - Date.now()) / 86400000);
    details.push(days <= 0 ? 'Service life reached' : `${days} days to service-life date`);
  }
  if (['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(asset.assetType) && metadata.fuelLevelLitres != null) {
    const percent = metadata.fuelCapacityLitres > 0 ? Math.round(Number(metadata.fuelLevelLitres) / Number(metadata.fuelCapacityLitres) * 100) : null;
    details.push(`${round1(metadata.fuelLevelLitres)} L${percent == null ? '' : ` (${percent}%)`}`);
  }
  if (['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(asset.assetType) && (metadata.fuelLevelLitres == null || !(Number(metadata.fuelRateLitresPerHour) > 0))) details.push('Fuel use not tracked');
  if (asset.assetType === 'BATTERY_STORAGE' && asset.batteryChargePct != null) details.push(`${round1(asset.batteryChargePct)}% charge`);
  return details.join(' · ') || 'No service or fuel details';
}

export function assetCapacityText(asset) {
  const capacity = Math.round(Number(asset.capacityKw || 0) * 100) / 100;
  return asset.assetType === 'SOLAR_PANELS' && asset.metadata?.panelCount && asset.metadata?.panelRatingKw
    ? `${asset.metadata.panelCount} × ${asset.metadata.panelRatingKw} kW = ${capacity} kW`
    : `${capacity} kW`;
}

export const EMPTY_ASSET_FORM = {
  facilityId: '',
  name: '',
  assetType: 'SOLAR_PANELS',
  status: 'ONLINE',
  capacityKw: '',
  solarPanelCount: '1',
  solarPanelRatingKw: '0.55',
  currentPowerKw: '',
  batteryChargePct: '',
  batteryEnergyKwh: '',
  commissionedOn: '',
  serviceLifeYears: '25',
  fuelCapacityLitres: '',
  fuelLevelLitres: '',
  fuelRateLitresPerHour: '',
  dailyOperatingHours: '8',
  loadCategory: 'GENERAL',
};

export function assetToForm(asset) {
  return {
    facilityId: asset.facilityId,
    name: asset.name,
    assetType: asset.assetType,
    status: asset.status,
    capacityKw: String(asset.capacityKw),
    solarPanelCount: String(asset.metadata?.panelCount ?? Math.max(1, Math.round(Number(asset.capacityKw || 0) / Number(asset.metadata?.panelRatingKw || 0.55)))),
    solarPanelRatingKw: String(asset.metadata?.panelRatingKw ?? '0.55'),
    currentPowerKw: String(asset.currentPowerKw),
    batteryChargePct: asset.batteryChargePct != null ? String(round1(asset.batteryChargePct)) : '',
    batteryEnergyKwh: asset.metadata?.energyCapacityKwh != null ? String(asset.metadata.energyCapacityKwh) : '',
    commissionedOn: asset.metadata?.commissionedOn ?? '',
    serviceLifeYears: String(asset.metadata?.serviceLifeYears ?? (asset.assetType === 'BATTERY_STORAGE' ? 10 : 25)),
    fuelCapacityLitres: asset.metadata?.fuelCapacityLitres != null ? String(asset.metadata.fuelCapacityLitres) : '',
    fuelLevelLitres: asset.metadata?.fuelLevelLitres != null ? String(round1(asset.metadata.fuelLevelLitres)) : '',
    fuelRateLitresPerHour: asset.metadata?.fuelRateLitresPerHour != null ? String(asset.metadata.fuelRateLitresPerHour) : '',
    dailyOperatingHours: asset.metadata?.dailyOperatingHours != null ? String(asset.metadata.dailyOperatingHours) : '8',
    loadCategory: asset.metadata?.loadCategory ?? 'GENERAL',
  };
}

/** existing is the asset being edited, or null for a new one. */
export function formToAsset(form, existing = null, latestMetadata = null) {
  const isGenerator = ['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(form.assetType);
  const asNumber = (value) => value === '' ? undefined : Number(value);
  // Charge and fuel move on their own. Send them only when edited, so a rename does not turn them back.
  const chargeEdited = !existing || form.batteryChargePct !== String(round1(existing.batteryChargePct));
  const fuelEdited = !existing || form.fuelLevelLitres !== String(round1(existing.metadata?.fuelLevelLitres));
  return {
    facilityId: form.facilityId,
    name: form.name,
    assetType: form.assetType,
    status: form.status,
    capacityKw: form.assetType === 'SOLAR_PANELS' ? Math.round(Number(form.solarPanelCount) * Number(form.solarPanelRatingKw) * 100) / 100 : Number(form.capacityKw),
    ...(form.assetType === 'SOLAR_PANELS' ? { panelCount: Number(form.solarPanelCount), panelRatingKw: Number(form.solarPanelRatingKw) } : {}),
    currentPowerKw: form.assetType === 'SOLAR_PANELS' ? 0 : Number(form.currentPowerKw),
    ...(form.assetType !== 'BATTERY_STORAGE' ? { batteryChargePct: null } : chargeEdited ? { batteryChargePct: Number(form.batteryChargePct) } : {}),
    metadata: {
      ...(latestMetadata ?? {}),
      commissionedOn: form.commissionedOn || undefined,
      serviceLifeYears: asNumber(form.serviceLifeYears),
      ...(isGenerator ? { fuelCapacityLitres: asNumber(form.fuelCapacityLitres), fuelRateLitresPerHour: asNumber(form.fuelRateLitresPerHour) } : {}),
      ...(isGenerator && fuelEdited ? { fuelLevelLitres: asNumber(form.fuelLevelLitres) } : {}),
      ...(form.assetType === 'SOLAR_PANELS' ? { panelCount: Number(form.solarPanelCount), panelRatingKw: Number(form.solarPanelRatingKw) } : {}),
      ...(form.assetType === 'BATTERY_STORAGE' && form.batteryEnergyKwh !== '' ? { energyCapacityKwh: Number(form.batteryEnergyKwh) } : {}),
      ...(form.assetType === 'EQUIPMENT_LOAD' ? { dailyOperatingHours: Number(form.dailyOperatingHours) } : {}),
      ...(form.assetType === 'EQUIPMENT_LOAD' ? { loadCategory: form.loadCategory } : {}),
    },
  };
}

const TOP_FIELDS = ['name', 'assetType', 'status', 'capacityKw', 'currentPowerKw', 'batteryChargePct'];
const changedKeys = (before, after) => [...new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})])]
  .filter((key) => JSON.stringify(before?.[key] ?? null) !== JSON.stringify(after?.[key] ?? null));
const pick = (source, keys) => Object.fromEntries(keys.map((key) => [key, source?.[key]]));
const solarFields = (asset) => (asset.assetType === 'SOLAR_PANELS' ? pick(asset.metadata, ['panelCount', 'panelRatingKw']) : {});

/** What has to change in the original assets to match the test copy. Only edited values count, because charge and fuel also move on their own. */
export function assetChanges(original, draft) {
  const before = new Map(original.map((asset) => [asset.id, asset]));
  const kept = new Set(draft.map((asset) => asset.id));
  return {
    added: draft.filter((asset) => !before.has(asset.id)),
    updated: draft.filter((asset) => before.has(asset.id)).map((asset) => ({
      asset,
      fields: changedKeys(before.get(asset.id), asset).filter((key) => TOP_FIELDS.includes(key)),
      metadataKeys: changedKeys(before.get(asset.id).metadata, asset.metadata),
    })).filter((item) => item.fields.length || item.metadataKeys.length),
    removed: original.filter((asset) => !kept.has(asset.id)),
  };
}

export const newAssetBody = (asset, facilityId) => ({ facilityId, ...pick(asset, [...TOP_FIELDS, 'metadata']), ...solarFields(asset) });

export const updatedAssetBody = ({ asset, fields, metadataKeys }, latestMetadata) => ({
  ...pick(asset, fields),
  ...(metadataKeys.length ? { metadata: { ...(latestMetadata ?? {}), ...pick(asset.metadata, metadataKeys) } } : {}),
  ...solarFields(asset),
});
