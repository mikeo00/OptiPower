import { ASSET_CATALOG, STATUS_OPTIONS, TYPE_META } from '../lib/assets.js';
import { useLocale } from '../lib/LocaleContext.jsx';
import { Select, TextInput } from './ui/index.jsx';

/** The fields of one energy asset. Without `facilities`, the asset stays in its facility. */
export function AssetFields({ form, setForm, facilities }) {
  const { t, locale } = useLocale();
  return (
    <>
      {facilities && <Select
        label={t('Facility')}
        value={form.facilityId}
        onChange={(e) => setForm((f) => ({ ...f, facilityId: e.target.value }))}
        options={facilities.map((fac) => ({ value: fac.id, label: fac.name }))}
      />}
      <TextInput
        label={t('Asset name')}
        required
        minLength={2}
        value={form.name}
        onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
      />
      <p className="widget-kpi-sub">{locale === 'ar' ? 'للمعدات والأحمال، أدخل القدرة الكهربائية المعتادة. هذا تقدير للتخطيط وليس قراءة عدّاد. يمكن إضافة البطارية بشكل مستقل عن الألواح الشمسية.' : 'For equipment/load, enter its typical electrical draw in kW. This is an estimate for planning, not a meter reading. A battery can be added independently of solar.'}</p>
      <div className="facility-form-row">
        <Select
          label={t('Asset type')}
          value={form.assetType}
          onChange={(e) => setForm((f) => ({
            ...f,
            assetType: e.target.value,
            serviceLifeYears: f.serviceLifeYears === '25' && e.target.value === 'BATTERY_STORAGE' ? '10' : f.serviceLifeYears,
          }))}
          options={(ASSET_CATALOG.some((item) => item.type === form.assetType) ? ASSET_CATALOG : [...ASSET_CATALOG, TYPE_META[form.assetType]]).map((item) => ({ value: item.type, label: t(item.label) }))}
        />
        <Select
          label={t('Status')}
          value={form.status}
          onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}
          options={STATUS_OPTIONS}
        />
      </div>
      {form.assetType === 'SOLAR_PANELS' ? <>
        <div className="facility-form-row">
          <TextInput label={t('Number of panels')} type="number" min="1" step="1" required value={form.solarPanelCount} onChange={(e) => setForm((f) => ({ ...f, solarPanelCount: e.target.value }))} />
          <Select label={t('Panel rating')} value={form.solarPanelRatingKw} onChange={(e) => setForm((f) => ({ ...f, solarPanelRatingKw: e.target.value }))} options={[{ value: '0.55', label: '0.55 kW (550 W)' }, { value: '0.61', label: '0.61 kW (610 W)' }, { value: '0.73', label: '0.73 kW (730 W)' }]} />
        </div>
        <p className="widget-kpi-sub">{t('Configured solar capacity')}: {(Number(form.solarPanelCount || 0) * Number(form.solarPanelRatingKw || 0)).toFixed(2)} kW</p>
      </> : <div className="facility-form-row">
        <TextInput
          label={t('Capacity (kW)')}
          type="number"
          min={0}
          required
          value={form.capacityKw}
          onChange={(e) => setForm((f) => ({ ...f, capacityKw: e.target.value }))}
        />
        <TextInput
          label={t('Configured power (kW)')}
          type="number"
          required
          value={form.currentPowerKw}
          onChange={(e) => setForm((f) => ({ ...f, currentPowerKw: e.target.value }))}
        />
      </div>}
      {form.assetType === 'BATTERY_STORAGE' && (
        <div className="facility-form-row">
          <TextInput label={t('Battery charge (%)')} type="number" min={0} required max={100} value={form.batteryChargePct} onChange={(e) => setForm((f) => ({ ...f, batteryChargePct: e.target.value }))} />
          <TextInput label={t('Energy capacity (kWh)')} type="number" min={0.1} step="0.1" required value={form.batteryEnergyKwh} onChange={(e) => setForm((f) => ({ ...f, batteryEnergyKwh: e.target.value }))} />
        </div>
      )}
      {form.assetType === 'BATTERY_STORAGE' && <p className="widget-kpi-sub">{locale === 'ar' ? 'يمكن إضافة البطارية دون ألواح شمسية. تستطيع تغذية الأحمال ما دامت مشحونة؛ ويقدّر النظام شحنها من الطاقة الشمسية فقط حالياً.' : 'A battery can be added without solar. It can serve loads while charged; this estimate only models solar charging, so a battery with no solar keeps its entered charge unless live battery telemetry is connected.'}</p>}
      <div className="facility-form-row">
        <TextInput label={t('Commissioned date')} type="date" value={form.commissionedOn} onChange={(e) => setForm((f) => ({ ...f, commissionedOn: e.target.value }))} />
        <TextInput label={t('Expected service life (years)')} type="number" min="0.1" step="0.1" value={form.serviceLifeYears} onChange={(e) => setForm((f) => ({ ...f, serviceLifeYears: e.target.value }))} />
      </div>
      {['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(form.assetType) && <div className="facility-form-row">
        <TextInput label={t('Fuel tank capacity (L)')} type="number" min="0" step="1" value={form.fuelCapacityLitres} onChange={(e) => setForm((f) => ({ ...f, fuelCapacityLitres: e.target.value }))} />
        <TextInput label={t('Fuel remaining (L)')} type="number" min="0" step="1" value={form.fuelLevelLitres} onChange={(e) => setForm((f) => ({ ...f, fuelLevelLitres: e.target.value }))} />
        <TextInput label={t('Fuel use at full load (L/hour)')} type="number" min="0" step="0.1" value={form.fuelRateLitresPerHour} onChange={(e) => setForm((f) => ({ ...f, fuelRateLitresPerHour: e.target.value }))} />
      </div>}
      {form.assetType === 'EQUIPMENT_LOAD' && (
        <>
          <div className="facility-form-row">
            <Select label="Load category" value={form.loadCategory} onChange={(e) => setForm((f) => ({ ...f, loadCategory: e.target.value }))} options={[{ value: 'GENERAL', label: 'General equipment' }, { value: 'HVAC', label: 'HVAC / heating / cooling' }, { value: 'LIGHTING', label: 'Lighting' }]} />
            <TextInput label="Typical operating hours per day" type="number" min={0} max={24} step="0.5" required value={form.dailyOperatingHours} onChange={(e) => setForm((f) => ({ ...f, dailyOperatingHours: e.target.value }))} />
          </div>
          {form.loadCategory === 'HVAC' && <p className="widget-kpi-sub">The weather estimate will vary this load with outside temperature. Enter the equipment's electrical input rating, not its heating/cooling output rating.</p>}
        </>
      )}
    </>
  );
}
