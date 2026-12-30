import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  Modal,
  Select,
  TextInput,
} from '../components/ui/index.jsx';
import { Icon } from '../components/Icon.jsx';
import { apiRequest } from '../lib/api.js';
import { useLatestLoad } from '../lib/live.js';
import { useLocale } from '../lib/LocaleContext.jsx';

const TYPE_OPTIONS = [
  { value: 'HOSPITAL', label: 'Hospital' },
  { value: 'HOTEL', label: 'Hotel' },
  { value: 'CIVILIAN', label: 'Civilian / Residential Building' },
  { value: 'COMMERCIAL', label: 'Commercial Center' },
  { value: 'FACTORY', label: 'Factory' },
  { value: 'INDUSTRIAL', label: 'Industrial' },
];

const SCHEDULE_OPTIONS = [
  { value: '24/7', label: '24 hours, every day' },
  { value: 'Weekdays 08:00-17:00', label: 'Weekdays, 08:00–17:00 (bank / office)' },
  { value: 'Daily 05:00-00:00', label: 'Daily, 05:00–00:00 (19 hours)' },
  { value: 'Daily 06:00-23:00', label: 'Daily, 06:00–23:00 (17 hours)' },
  { value: 'Daily 08:00-22:00', label: 'Daily, 08:00–22:00 (14 hours)' },
  { value: 'CUSTOM', label: 'Enter another schedule' },
];

function translateScheduleLabel(value) {
  return ({
    '24/7': '24 ساعة يومياً، طوال الأسبوع',
    'Weekdays 08:00-17:00': 'أيام الأسبوع، 08:00–17:00 (مصرف / مكتب)',
    'Daily 05:00-00:00': 'يومياً، 05:00–00:00 (19 ساعة)',
    'Daily 06:00-23:00': 'يومياً، 06:00–23:00 (17 ساعة)',
    'Daily 08:00-22:00': 'يومياً، 08:00–22:00 (14 ساعة)',
    CUSTOM: 'جدول مخصص',
  })[value] ?? value;
}

const DEFAULT_ZONES = {
  totalRooms: 40,
  operatingRooms: 4,
  kwPerRoom: 1.8,
  kwPerOperatingRoom: 18,
  icuEquipmentKw: 45,
  hvacKw: 65,
  guestRooms: 80,
  occupancyPct: 75,
  kitchenKw: 35,
  loungeKw: 22,
  laundryChillerKw: 48,
  unitsOrFloors: 12,
  kwPerUnit: 4.5,
  lightingKw: 18,
  elevatorsKw: 24,
};

const POWER_FACTOR_ASSUMPTION = 0.9;
function ampsToKw(amps, phase, voltage) {
  const phaseFactor = phase === 'THREE_PHASE' ? Math.sqrt(3) : 1;
  return (Math.max(0, Number(amps) || 0) * Math.max(1, Number(voltage) || 230) * phaseFactor * POWER_FACTOR_ASSUMPTION) / 1000;
}
function kwToAmps(kw, phase, voltage) {
  const phaseFactor = phase === 'THREE_PHASE' ? Math.sqrt(3) : 1;
  return Number(((Number(kw || 0) * 1000) / (Math.max(1, Number(voltage) || 230) * phaseFactor * POWER_FACTOR_ASSUMPTION)).toFixed(1));
}
function parseGridConnection(value = '') {
  return {
    supplyVoltageV: String(value).match(/([\d.]+)\s*V\b/i)?.[1] ?? '400',
    supplyPhase: /single[- ]phase/i.test(value) ? 'SINGLE_PHASE' : 'THREE_PHASE',
  };
}

function estimateZoneKw(type, z) {
  if (!z) return 0;
  if (type === 'HOSPITAL') {
    return Math.round(
      (Number(z.totalRooms || 0) * Number(z.kwPerRoom ?? 1.8) +
        Number(z.operatingRooms || 0) * Number(z.kwPerOperatingRoom ?? 18) +
        Number(z.icuEquipmentKw || 0) +
        Number(z.hvacKw || 0)) * 100
    ) / 100;
  }
  if (type === 'HOTEL') {
    return Math.round(
      (Number(z.guestRooms || 0) * (Number(z.occupancyPct ?? 75) / 100) * Number(z.kwPerRoom ?? 2.2) +
        Number(z.kitchenKw || 0) +
        Number(z.loungeKw || 0) +
        Number(z.laundryChillerKw || 0) +
        Number(z.hvacKw || 0)) * 100
    ) / 100;
  }
  return Math.round(
    (Number(z.unitsOrFloors || 0) * Number(z.kwPerUnit ?? 4.5) +
      Number(z.lightingKw || 0) +
      Number(z.elevatorsKw || 0) +
      Number(z.hvacKw || 0)) * 100
  ) / 100;
}

const EMPTY_FORM = {
  name: '',
  address: '',
  cityName: '',
  locationQuery: '',
  facilityType: 'COMMERCIAL',
  buildingAreaSqm: '',
  operatingSchedule: 'Weekdays 08:00-17:00',
  schedulePreset: 'Weekdays 08:00-17:00',
  customSchedule: '',
  energyTariff: '$0.56/kWh (Lebanon private generator reference, Nov 2026)',
  gridConnection: '',
  supplyPhase: 'THREE_PHASE',
  supplyVoltageV: '400',
  timeZone: '',
  latitude: '',
  longitude: '',
  providerId: '',
  providerTariffPlanId: '',
  useZoneCalculator: true,
  zones: DEFAULT_ZONES,
};

function formatType(type) {
  return type ? type.charAt(0) + type.slice(1).toLowerCase() : 'Commercial';
}

export function FacilitiesPage({ role, onNotify }) {
  const { t, locale } = useLocale();
  const canManage = role === 'owner' || role === 'manager';
  const canDelete = role === 'owner';

  const [facilities, setFacilities] = useState([]);
  const [members, setMembers] = useState([]);
  const [providers, setProviders] = useState([]);
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [payTarget, setPayTarget] = useState(null);
  const [paying, setPaying] = useState(false);
  const [viewMode, setViewMode] = useState('cards');

  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('createdAt');
  const [order, setOrder] = useState('desc');

  const [formOpen, setFormOpen] = useState(false);
  const [editingFacility, setEditingFacility] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [locationResults, setLocationResults] = useState([]);
  const [searchingLocations, setSearchingLocations] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [assignTarget, setAssignTarget] = useState(null);
  const [selectedAssignments, setSelectedAssignments] = useState({});
  const [selectedMapFacility, setSelectedMapFacility] = useState(null);

  const beginFacilities = useLatestLoad();
  const loadFacilities = useCallback(async () => {
    const isCurrent = beginFacilities();
    setError('');
    try {
      const params = new globalThis.URLSearchParams({
        search: appliedSearch,
        type: typeFilter,
        sort: sortBy,
        order,
      }).toString();
      const { facilities: found = [] } = await apiRequest(`/facilities?${params}`);
      if (!isCurrent()) return;
      setFacilities(found);
      setSelectedMapFacility((prev) => found.find((item) => item.id === prev?.id) ?? found[0] ?? null);
    } catch (cause) {
      if (isCurrent()) setError(cause.message || 'Unable to load facilities.');
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [appliedSearch, typeFilter, sortBy, order, beginFacilities]);

  useEffect(() => {
    loadFacilities();
  }, [loadFacilities]);

  useEffect(() => {
    const timer = globalThis.setTimeout(() => setAppliedSearch(search), 300);
    return () => globalThis.clearTimeout(timer);
  }, [search]);

  const loadInvoices = useCallback(() => apiRequest('/providers/my-invoices')
    .then((result) => setInvoices(result.invoices ?? []))
    .catch((cause) => setError(cause.message || 'Unable to load provider checks.')), []);

  useEffect(() => {
    apiRequest('/facilities/members').then((result) => setMembers(result.members ?? [])).catch((cause) => setError(cause.message || 'Unable to load team members.'));
    apiRequest('/providers').then((result) => setProviders(result.providers ?? [])).catch((cause) => setError(cause.message || 'Unable to load providers.'));
    loadInvoices();
  }, [loadInvoices]);

  function openCreateModal() {
    setError('');
    setEditingFacility(null);
    setForm(EMPTY_FORM);
    setLocationResults([]);
    setFormOpen(true);
  }

  function openEditModal(facility) {
    setError('');
    const connection = parseGridConnection(facility.gridConnection || '');
    setEditingFacility(facility);
    setForm({
      name: facility.name,
      address: facility.address || '',
      cityName: facility.cityName || '',
      locationQuery: facility.cityName || '',
      facilityType: facility.facilityType || 'COMMERCIAL',
      buildingAreaSqm: String(facility.buildingAreaSqm ?? 2500),
      operatingSchedule: facility.operatingSchedule || '24/7',
      schedulePreset: SCHEDULE_OPTIONS.some((item) => item.value === facility.operatingSchedule) ? facility.operatingSchedule : 'CUSTOM',
      customSchedule: SCHEDULE_OPTIONS.some((item) => item.value === facility.operatingSchedule) ? '' : facility.operatingSchedule,
      energyTariff: facility.energyTariff || '$0.56/kWh (Lebanon private generator reference, Nov 2026)',
      gridConnection: facility.gridConnection || '',
      ...connection,
      timeZone: facility.timeZone || 'UTC',
      latitude: facility.latitude != null ? String(facility.latitude) : '',
      longitude: facility.longitude != null ? String(facility.longitude) : '',
      providerId: facility.providerId ?? '',
      providerTariffPlanId: facility.providerTariffPlanId ?? '',
      useZoneCalculator: Boolean(facility.zones),
      zones: { ...DEFAULT_ZONES, ...(facility.zones || {}) },
    });
    setLocationResults([]);
    setFormOpen(true);
  }

  async function searchCity() {
    setSearchingLocations(true);
    setError('');
    try {
      const result = await apiRequest(`/weather/locations?q=${encodeURIComponent(form.locationQuery)}`);
      setLocationResults(result.locations ?? []);
      if (!result.locations?.length) setError('No matching city found. Try a nearby larger town or city.');
    } catch (cause) {
      setError(cause.message || 'Unable to search cities right now.');
    } finally {
      setSearchingLocations(false);
    }
  }

  function selectCity(location) {
    const cityName = [location.name, location.admin1, location.country].filter(Boolean).join(', ');
    setForm((current) => ({ ...current, cityName, locationQuery: cityName, latitude: String(location.latitude), longitude: String(location.longitude), timeZone: location.timeZone }));
    setLocationResults([]);
  }

  async function saveFacility(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      if (!form.cityName || !form.locationQuery.trim() || form.latitude === '' || form.longitude === '') {
        setError('Search for and select the facility city so its weather and time zone are known.');
        setSaving(false);
        return;
      }
      const { useZoneCalculator, schedulePreset, customSchedule, locationQuery, ...restForm } = form;
      void locationQuery;
      const payload = {
        ...restForm,
        operatingSchedule: schedulePreset === 'CUSTOM' ? customSchedule : schedulePreset,
        buildingAreaSqm: Number(form.buildingAreaSqm),
        latitude: form.latitude === '' ? null : Number(form.latitude),
        longitude: form.longitude === '' ? null : Number(form.longitude),
        providerId: form.providerId || null,
        providerTariffPlanId: form.providerTariffPlanId || null,
        gridConnection: useZoneCalculator
          ? `Estimated building demand ${kwToAmps(estimateZoneKw(form.facilityType, form.zones), form.supplyPhase, form.supplyVoltageV).toFixed(1)} A / ${form.supplyPhase === 'THREE_PHASE' ? 'three-phase' : 'single-phase'} / ${form.supplyVoltageV} V / approx. ${estimateZoneKw(form.facilityType, form.zones).toFixed(1)} kW`
          : 'Building demand not configured',
        zones: useZoneCalculator ? form.zones : null,
      };
      if (editingFacility) {
        await apiRequest(`/facilities/${editingFacility.id}`, { method: 'PATCH', body: payload });
        onNotify?.('Facility updated.');
      } else {
        await apiRequest('/facilities', { method: 'POST', body: payload });
        onNotify?.('Facility created.');
      }
      setFormOpen(false);
      await loadFacilities();
    } catch (cause) {
      setError(cause.message || 'Unable to save facility.');
    } finally {
      setSaving(false);
    }
  }

  async function payInvoice() {
    if (!payTarget || paying) return;
    setPaying(true);
    try {
      await apiRequest(`/providers/invoices/${payTarget.id}/pay`, { method: 'PATCH' });
      onNotify?.('Monthly check marked as paid.');
    } catch (cause) {
      setError(cause.message || 'Unable to pay monthly check.');
    } finally {
      setPayTarget(null);
      setPaying(false);
      await loadInvoices();
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/facilities/${deleteTarget.id}`, { method: 'DELETE' });
      onNotify?.(`${deleteTarget.name} was deleted.`);
      setDeleteTarget(null);
      await loadFacilities();
    } catch (cause) {
      setDeleteTarget(null);
      setError(cause.message || 'Unable to delete facility.');
    }
  }

  function openAssignModal(facility) {
    setError('');
    const initial = {};
    for (const a of facility.assignments ?? []) {
      initial[a.userId] = a.role;
    }
    setSelectedAssignments(initial);
    setAssignTarget(facility);
  }

  async function saveAssignments(event) {
    event.preventDefault();
    if (!assignTarget) return;
    setSaving(true);
    try {
      const assignments = Object.entries(selectedAssignments)
        .filter(([, assignedRole]) => assignedRole === 'MANAGER' || assignedRole === 'TECHNICIAN')
        .map(([userId, assignedRole]) => ({ userId, role: assignedRole }));

      await apiRequest(`/facilities/${assignTarget.id}/assignments`, {
        method: 'PUT',
        body: { assignments },
      });
      onNotify?.(`Team assignments updated for ${assignTarget.name}.`);
      setAssignTarget(null);
      await loadFacilities();
    } catch (cause) {
      setError(cause.message || 'Unable to update assignments.');
    } finally {
      setSaving(false);
    }
  }

  const facilityCity = String(form.cityName || '').split(',')[0].trim().toLocaleLowerCase();
  const matchingProviders = providers.filter((provider) => {
    const isListedForCity = facilityCity && provider.serviceCities?.some((city) => city.trim().toLocaleLowerCase() === facilityCity);
    const isCurrentAssignment = editingFacility?.providerId === provider.id;
    return Boolean(isListedForCity || isCurrentAssignment);
  });
  const facilityDemandKw = form.useZoneCalculator ? estimateZoneKw(form.facilityType, form.zones) : null;
  const facilityDemandAmps = facilityDemandKw == null ? null : kwToAmps(facilityDemandKw, form.supplyPhase, form.supplyVoltageV);

  const tableColumns = [
    {
      key: 'name',
      label: 'Facility',
      render: (fac) => (
        <div className="member-person">
          <Link to={`/facilities/${fac.id}`} style={{ fontWeight: 600, color: '#24513a' }}>
            {fac.name}
          </Link>
          <small>{fac.address}</small>
        </div>
      ),
    },
    {
      key: 'type',
      label: 'Type',
      render: (fac) => <Badge tone="neutral">{formatType(fac.facilityType)}</Badge>,
    },
    {
      key: 'area',
      label: 'Area',
      render: (fac) => `${Number(fac.buildingAreaSqm).toLocaleString()} m²`,
    },
    {
      key: 'demand',
      label: 'Current Demand',
      render: (fac) => fac.metrics?.currentConsumptionKw == null ? 'No recent reading' : `${fac.metrics.currentConsumptionKw} kW`,
    },
    {
      key: 'efficiency',
      label: 'Efficiency',
      render: () => <Badge tone="neutral">Not rated</Badge>,
    },
    {
      key: 'actions',
      label: '',
      render: (fac) => (
        <div className="facility-row-actions">
          <Link to={`/facilities/${fac.id}`}>
            <Button size="sm" variant="secondary">Dashboard</Button>
          </Link>
          {canManage && (
            <Button size="sm" variant="plain" onClick={() => openAssignModal(fac)}>
              Team
            </Button>
          )}
          {canManage && (
            <Button size="sm" variant="plain" onClick={() => openEditModal(fac)}>
              Edit
            </Button>
          )}
          {canDelete && (
            <Button size="sm" variant="plain" onClick={() => setDeleteTarget(fac)}>
              Delete
            </Button>
          )}
        </div>
      ),
    },
  ];

  const mappedFacilities = facilities.filter(
    (f) => typeof f.latitude === 'number' && typeof f.longitude === 'number'
  );

  return (
    <div className="facilities-page">
      <div className="dashboard-header">
        <div>
          <Badge tone="green" dot>FACILITY PORTFOLIO</Badge>
          <h1>Facilities</h1>
          <p>Manage sites, tariffs, grid connections, team assignments, and facility dashboards.</p>
        </div>
        <div className="dashboard-toolbar">
          <div className="view-switcher" role="group" aria-label="Facility view mode">
            <Button
              size="sm"
              variant={viewMode === 'cards' ? 'primary' : 'secondary'}
              onClick={() => setViewMode('cards')}
            >
              Cards
            </Button>
            <Button
              size="sm"
              variant={viewMode === 'table' ? 'primary' : 'secondary'}
              onClick={() => setViewMode('table')}
            >
              Table
            </Button>
            <Button
              size="sm"
              variant={viewMode === 'map' ? 'primary' : 'secondary'}
              onClick={() => setViewMode('map')}
            >
              Map
            </Button>
          </div>
          {canManage && (
            <Button variant="primary" onClick={openCreateModal}>
              + Add facility
            </Button>
          )}
        </div>
      </div>

      <Card className="dashboard-filters-card">
        <div className="dashboard-filters-grid">
          <TextInput
            label="Search facilities"
            placeholder="Search by name or address…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Select
            label="Facility type"
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            options={[{ value: 'ALL', label: 'All types' }, ...TYPE_OPTIONS]}
          />
          <Select
            label="Sort by"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            options={[
              { value: 'createdAt', label: 'Date added' },
              { value: 'name', label: 'Facility name' },
              { value: 'area', label: 'Building area' },
            ]}
          />
          <Select
            label="Order"
            value={order}
            onChange={(e) => setOrder(e.target.value)}
            options={[
              { value: 'desc', label: 'Descending' },
              { value: 'asc', label: 'Ascending' },
            ]}
          />
        </div>
      </Card>

      {error && (
        <Card className="dashboard-error-card" role="alert">
          <span>{error}</span>
          <Button size="sm" variant="secondary" onClick={loadFacilities}>Retry</Button>
        </Card>
      )}

      {loading ? (
        <div className="facility-cards-grid">
          {Array.from({ length: 3 }).map((_, idx) => (
            <Card key={idx} className="facility-card">
              <div className="skeleton" style={{ height: 140, borderRadius: 8 }} />
            </Card>
          ))}
        </div>
      ) : facilities.length === 0 ? (
        <Card className="widget-card">
          <div className="empty-state">
            <span className="empty-state-icon"><Icon name="facilities" size={18} /></span>
            <h3>No facilities found</h3>
            <p>Create your first facility or adjust your search and type filters.</p>
            {canManage && (
              <Button variant="primary" onClick={openCreateModal} style={{ marginTop: 14 }}>
                + Add facility
              </Button>
            )}
          </div>
        </Card>
      ) : viewMode === 'table' ? (
        <DataTable columns={tableColumns} rows={facilities} />
      ) : viewMode === 'map' ? (
        <div className="facility-map-layout">
          <Card className="facility-map-canvas">
            <div className="facility-map-grid" />
            {mappedFacilities.length === 0 ? (
              <div className="empty-state">
                <h3>No coordinates available</h3>
                <p>Add latitude and longitude to facilities to plot them on the portfolio map.</p>
              </div>
            ) : (
              mappedFacilities.map((fac) => {
                const leftPct = Math.min(92, Math.max(8, ((fac.longitude + 180) / 360) * 100));
                const topPct = Math.min(88, Math.max(12, ((90 - fac.latitude) / 180) * 100));
                const active = selectedMapFacility?.id === fac.id;
                return (
                  <button
                    key={fac.id}
                    type="button"
                    className={`facility-map-pin ${active ? 'facility-map-pin-active' : ''}`}
                    style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                    onClick={() => setSelectedMapFacility(fac)}
                  >
                    <span className="facility-pin-dot" />
                    <span className="facility-pin-label">{fac.name}</span>
                  </button>
                );
              })
            )}
          </Card>
          <Card className="facility-map-sidebar">
            {selectedMapFacility ? (
              <div className="facility-map-detail">
                <Badge tone="green">{formatType(selectedMapFacility.facilityType)}</Badge>
                <h3>{selectedMapFacility.name}</h3>
                <p>{selectedMapFacility.address}</p>
                <div className="facility-meta-list">
                  <div><span>Latest recorded demand</span><strong>{selectedMapFacility.metrics?.currentConsumptionKw == null ? '—' : `${selectedMapFacility.metrics.currentConsumptionKw} kW`}</strong></div>
                  <div><span>Area</span><strong>{Number(selectedMapFacility.buildingAreaSqm).toLocaleString()} m²</strong></div>
                  <div><span>Efficiency</span><strong>Not rated</strong></div>
                  <div><span>Coordinates</span><strong>{selectedMapFacility.latitude ?? '—'}, {selectedMapFacility.longitude ?? '—'}</strong></div>
                </div>
                <Link to={`/facilities/${selectedMapFacility.id}`}>
                  <Button variant="primary" style={{ width: '100%' }}>Open facility dashboard</Button>
                </Link>
              </div>
            ) : (
              <p className="widget-kpi-sub">Select a pin on the map to inspect a facility.</p>
            )}
          </Card>
        </div>
      ) : (
        <div className="facility-cards-grid">
          {facilities.map((fac) => (
            <Card key={fac.id} className="facility-card">
              <div className="facility-card-top">
                <div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 4 }}>
                    <Badge tone="green">{formatType(fac.facilityType)}</Badge>
                    {fac.providerConnectionStatus === 'PENDING' && <Badge tone="amber">Provider approval pending</Badge>}
                    {fac.providerConnectionStatus === 'APPROVED' && <Badge tone="success">Provider connected</Badge>}
                    {fac.providerConnectionStatus === 'REJECTED' && <Badge tone="danger">Provider declined</Badge>}
                  </div>
                  <h3>
                    <Link to={`/facilities/${fac.id}`}>{fac.name}</Link>
                  </h3>
                  <p className="facility-address">{fac.address}</p>
                </div>
                <Badge tone={fac.metrics?.activeAlerts > 0 ? 'amber' : 'neutral'}>
                  {fac.metrics?.activeAlerts ?? 0} alerts
                </Badge>
              </div>
              <div className="facility-meta-list">
                <div><span>Latest recorded demand</span><strong>{fac.metrics?.currentConsumptionKw == null ? '—' : `${fac.metrics.currentConsumptionKw} kW`}</strong></div>
                <div><span>Area</span><strong>{Number(fac.buildingAreaSqm).toLocaleString()} m²</strong></div>
                <div><span>Efficiency</span><strong>Not rated</strong></div>
                <div><span>Team</span><strong>{fac.assignments?.length ?? 0} assigned</strong></div>
              </div>
              <div className="facility-card-actions">
                <Link to={`/facilities/${fac.id}`}>
                  <Button size="sm" variant="primary">Open dashboard</Button>
                </Link>
                {canManage && (
                  <Button size="sm" variant="secondary" onClick={() => openAssignModal(fac)}>
                    Assign team
                  </Button>
                )}
                {canManage && (
                  <Button size="sm" variant="plain" onClick={() => openEditModal(fac)}>
                    Edit
                  </Button>
                )}
                {canDelete && (
                  <Button size="sm" variant="plain" onClick={() => setDeleteTarget(fac)}>
                    Delete
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {invoices.length > 0 && (
        <Card style={{ padding: 18, marginTop: 16 }}>
          <h3 style={{ margin: '0 0 10px' }}>Provider Monthly Electricity Checks</h3>
          <DataTable
            columns={[
              { key: 'prov', label: 'Provider', render: (inv) => inv.provider?.name ?? '—' },
              { key: 'fac', label: 'Facility', render: (inv) => inv.facility?.name ?? '—' },
              { key: 'month', label: 'Month', render: (inv) => inv.billingMonth },
              { key: 'kwh', label: 'Usage', render: (inv) => `${Number(inv.kwhUsed).toLocaleString()} kWh` },
              { key: 'amt', label: 'Amount', render: (inv) => <strong>${inv.amountUsd}</strong> },
              {
                key: 'status',
                label: 'Status',
                render: (inv) => <Badge tone={inv.status === 'PAID' ? 'success' : 'warning'}>{inv.status}</Badge>,
              },
              {
                key: 'pay',
                label: '',
                render: (inv) =>
                  canManage && inv.status === 'PENDING' ? (
                    <Button size="sm" variant="primary" onClick={() => setPayTarget(inv)}>Mark as paid</Button>
                  ) : null,
              },
            ]}
            rows={invoices}
          />
        </Card>
      )}

      <Modal error={error}
        open={formOpen}
        title={editingFacility ? t('Edit facility') : t('Create facility')}
        description="Set the location and opening hours used for weather and time-based estimates, plus the facility's service details."
        onClose={() => setFormOpen(false)}
      >
        <form className="facility-modal-form" onSubmit={saveFacility}>
          <TextInput
            label={locale === 'ar' ? 'اسم المنشأة' : 'Facility name'}
            required
            minLength={2}
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          />
          <TextInput
            label={locale === 'ar' ? 'العنوان' : 'Address'}
            required
            minLength={2}
            value={form.address}
            onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
          />
          <div className="facility-form-row">
            <TextInput label={locale === 'ar' ? 'ابحث عن مدينة أو بلدة' : 'Find city / town'} required value={form.locationQuery} onChange={(e) => { setForm((f) => ({ ...f, locationQuery: e.target.value, cityName: '', latitude: '', longitude: '' })); setLocationResults([]); }} />
            <Button type="button" variant="secondary" disabled={searchingLocations || form.locationQuery.trim().length < 2} onClick={searchCity}>{searchingLocations ? 'Searching…' : 'Find city'}</Button>
          </div>
          {locationResults.length > 0 && <div className="facility-location-results">{locationResults.map((location) => <button type="button" key={location.id} onClick={() => selectCity(location)}>{[location.name, location.admin1, location.country].filter(Boolean).join(', ')}<small>{location.timeZone}</small></button>)}</div>}
          {form.cityName && <p className="widget-kpi-sub">Weather location selected: <strong>{form.cityName}</strong> · time zone {form.timeZone}</p>}
          <div className="facility-form-row">
            <Select
              label={t('Facility type')}
              value={form.facilityType}
              onChange={(e) => {
                const schedule = e.target.value === 'HOSPITAL' || e.target.value === 'CIVILIAN' ? '24/7' : e.target.value === 'HOTEL' ? 'Daily 05:00-00:00' : 'Weekdays 08:00-17:00';
                setForm((f) => ({ ...f, facilityType: e.target.value, schedulePreset: schedule }));
              }}
              options={TYPE_OPTIONS}
            />
            <TextInput
              label="Building area (m²)"
              type="number"
              min={1}
              required
              value={form.buildingAreaSqm}
              onChange={(e) => setForm((f) => ({ ...f, buildingAreaSqm: e.target.value }))}
            />
          </div>
          <div className="facility-form-row">
            <Select label={t('Operating hours')} value={form.schedulePreset} onChange={(e) => setForm((f) => ({ ...f, schedulePreset: e.target.value }))} options={SCHEDULE_OPTIONS.map((item) => ({ ...item, label: locale === 'ar' ? translateScheduleLabel(item.value) : item.label }))} />
            <TextInput
              label={t('Time zone')}
              required
              disabled
              value={form.timeZone}
              onChange={(e) => setForm((f) => ({ ...f, timeZone: e.target.value }))}
            />
          </div>
          {form.schedulePreset === 'CUSTOM' && <TextInput label="Custom schedule (example: Daily 07:00-02:00 or Weekdays 08:30-16:30)" required value={form.customSchedule} onChange={(e) => setForm((f) => ({ ...f, customSchedule: e.target.value }))} />}
          <p className="widget-kpi-sub">Hours affect the live demand estimate. Hospitals are usually 24/7; offices often use weekdays; hotels can use a long daily schedule. This is the building's operating window, not proof that every device runs continuously.</p>
          <TextInput
            label={t('Energy tariff (Lebanon private generator reference)')}
            required
            value={form.energyTariff}
            onChange={(e) => setForm((f) => ({ ...f, energyTariff: e.target.value }))}
          />
          <p className="widget-kpi-sub">Default reference: $0.56/kWh, based on Lebanon's November 2026 metered private-generator tariff. This is an estimate input, not an EDL tariff or your provider's confirmed price. Update it from the actual bill when known.</p>
          <div className="facility-form-row">
            <Select label="Phase" value={form.supplyPhase} onChange={(e) => setForm((f) => ({ ...f, supplyPhase: e.target.value }))} options={[{ value: 'SINGLE_PHASE', label: 'Single phase' }, { value: 'THREE_PHASE', label: 'Three phase' }]} />
            <TextInput label="Voltage (V)" type="number" min={1} step="1" value={form.supplyVoltageV} onChange={(e) => setForm((f) => ({ ...f, supplyVoltageV: e.target.value }))} />
          </div>
          <p className="widget-kpi-sub">Estimated building demand: {facilityDemandAmps == null ? 'not configured' : `about ${facilityDemandAmps.toLocaleString()} A (${facilityDemandKw.toFixed(1)} kW)`}. This is calculated from the room/zone entries below using your phase, voltage, and an assumed 0.9 power factor. The provider sets the contracted supply limit.</p>
          <div className="facility-form-row">
              <Select
                label={`Provider${form.cityName ? ` serving ${form.cityName.split(',')[0]}` : ' (optional)'}`}
                value={form.providerId}
                onChange={(e) => {
                  const pId = e.target.value;
                  const prov = providers.find((p) => p.id === pId);
                  const defaultPlan = prov?.tariffPlans?.[0]?.id ?? '';
                  setForm((f) => ({ ...f, providerId: pId, providerTariffPlanId: defaultPlan }));
                }}
                options={[
                  { value: '', label: 'Self-managed / No linked provider' },
                  ...matchingProviders.map((p) => ({ value: p.id, label: `${p.name}${p.serviceCities?.some((city) => city.trim().toLocaleLowerCase() === facilityCity) ? '' : ' · current assignment outside coverage'}` })),
                ]}
              />
              <Select
                label={t('Provider Tariff Plan')}
                value={form.providerTariffPlanId}
                disabled={!form.providerId}
                onChange={(e) => setForm((f) => ({ ...f, providerTariffPlanId: e.target.value }))}
                options={[
                  { value: '', label: 'Select tariff plan…' },
                  ...(providers.find((p) => p.id === form.providerId)?.tariffPlans ?? []).map((tp) => ({
                    value: tp.id,
                    label: `${tp.name} · ${tp.maxGridCapacityAmps ? `${tp.maxGridCapacityAmps} A` : `${tp.maxGridCapacityKw} kW`} ($${tp.offPeakRate}/$${tp.shoulderRate}/$${tp.peakRate})`,
                  })),
                ]}
              />
              {form.providerId && (
                <small style={{ gridColumn: '1 / -1', color: 'var(--muted)', fontSize: 11 }}>
                  {locale === 'ar' ? 'اختيار المزوّد يرسل طلب اتصال. تُفعّل التعرفة والسعة بعد موافقة المزوّد.' : 'Selecting a provider submits a connection request. Provider rates and grid capacity activate once the provider accepts.'}
                </small>
              )}
          </div>
          {facilityCity && matchingProviders.length === 0 && <p className="widget-kpi-sub">No provider has listed service in {form.cityName.split(',')[0]}. Ask a provider to add this city in its service coverage settings.</p>}
          {!facilityCity && <p className="widget-kpi-sub">Select the facility city above to find providers that serve it.</p>}
          <div style={{ border: '1px solid #e4ebe2', borderRadius: 10, padding: 12, background: '#fafcfa', display: 'grid', gap: 10 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 700 }}>
                <input
                  type="checkbox"
                  checked={form.useZoneCalculator}
                  onChange={(e) => setForm((f) => ({ ...f, useZoneCalculator: e.target.checked }))}
                />
                Room & Zone Electricity Load Calculator
              </label>
              {form.useZoneCalculator && (
                <Badge tone="green">Est. {estimateZoneKw(form.facilityType, form.zones)} kW</Badge>
              )}
            </div>
            {form.useZoneCalculator && form.facilityType === 'HOSPITAL' && (
              <div className="facility-form-row">
                <TextInput label="Total patient rooms" type="number" min={0} value={form.zones.totalRooms} onChange={(e) => setForm((f) => ({ ...f, zones: { ...f.zones, totalRooms: Number(e.target.value) } }))} />
                <TextInput label="Operating rooms (OR)" type="number" min={0} value={form.zones.operatingRooms} onChange={(e) => setForm((f) => ({ ...f, zones: { ...f.zones, operatingRooms: Number(e.target.value) } }))} />
                <TextInput label="Amps per room (approx.)" type="number" step="0.1" min={0} value={kwToAmps(form.zones.kwPerRoom, form.supplyPhase, form.supplyVoltageV)} onChange={(e) => setForm((f) => ({ ...f, zones: { ...f.zones, kwPerRoom: ampsToKw(e.target.value, f.supplyPhase, f.supplyVoltageV) } }))} />
                <TextInput label="Amps per operating room (approx.)" type="number" step="0.1" min={0} value={kwToAmps(form.zones.kwPerOperatingRoom, form.supplyPhase, form.supplyVoltageV)} onChange={(e) => setForm((f) => ({ ...f, zones: { ...f.zones, kwPerOperatingRoom: ampsToKw(e.target.value, f.supplyPhase, f.supplyVoltageV) } }))} />
                <TextInput label="ICU & imaging (A, approx.)" type="number" min={0} value={kwToAmps(form.zones.icuEquipmentKw, form.supplyPhase, form.supplyVoltageV)} onChange={(e) => setForm((f) => ({ ...f, zones: { ...f.zones, icuEquipmentKw: ampsToKw(e.target.value, f.supplyPhase, f.supplyVoltageV) } }))} />
                <TextInput label="HVAC & sterilization (A, approx.)" type="number" min={0} value={kwToAmps(form.zones.hvacKw, form.supplyPhase, form.supplyVoltageV)} onChange={(e) => setForm((f) => ({ ...f, zones: { ...f.zones, hvacKw: ampsToKw(e.target.value, f.supplyPhase, f.supplyVoltageV) } }))} />
              </div>
            )}
            {form.useZoneCalculator && form.facilityType === 'HOTEL' && (
              <div className="facility-form-row">
                <TextInput label="Guest rooms" type="number" min={0} value={form.zones.guestRooms} onChange={(e) => setForm((f) => ({ ...f, zones: { ...f.zones, guestRooms: Number(e.target.value) } }))} />
                <TextInput label="Occupancy (%)" type="number" min={0} max={100} value={form.zones.occupancyPct} onChange={(e) => setForm((f) => ({ ...f, zones: { ...f.zones, occupancyPct: Number(e.target.value) } }))} />
                <TextInput label="Amps per occupied room (approx.)" type="number" step="0.1" min={0} value={kwToAmps(form.zones.kwPerRoom, form.supplyPhase, form.supplyVoltageV)} onChange={(e) => setForm((f) => ({ ...f, zones: { ...f.zones, kwPerRoom: ampsToKw(e.target.value, f.supplyPhase, f.supplyVoltageV) } }))} />
                <TextInput label="Kitchen & dining (A, approx.)" type="number" min={0} value={kwToAmps(form.zones.kitchenKw, form.supplyPhase, form.supplyVoltageV)} onChange={(e) => setForm((f) => ({ ...f, zones: { ...f.zones, kitchenKw: ampsToKw(e.target.value, f.supplyPhase, f.supplyVoltageV) } }))} />
                <TextInput label="Lounge & lobby (A, approx.)" type="number" min={0} value={kwToAmps(form.zones.loungeKw, form.supplyPhase, form.supplyVoltageV)} onChange={(e) => setForm((f) => ({ ...f, zones: { ...f.zones, loungeKw: ampsToKw(e.target.value, f.supplyPhase, f.supplyVoltageV) } }))} />
                <TextInput label="Laundry & chillers (A, approx.)" type="number" min={0} value={kwToAmps(form.zones.laundryChillerKw, form.supplyPhase, form.supplyVoltageV)} onChange={(e) => setForm((f) => ({ ...f, zones: { ...f.zones, laundryChillerKw: ampsToKw(e.target.value, f.supplyPhase, f.supplyVoltageV) } }))} />
              </div>
            )}
            {form.useZoneCalculator && form.facilityType !== 'HOSPITAL' && form.facilityType !== 'HOTEL' && (
              <div className="facility-form-row">
                <TextInput label="Units / floors / bays" type="number" min={0} value={form.zones.unitsOrFloors} onChange={(e) => setForm((f) => ({ ...f, zones: { ...f.zones, unitsOrFloors: Number(e.target.value) } }))} />
                <TextInput label="Amps per unit/floor (approx.)" type="number" step="0.1" min={0} value={kwToAmps(form.zones.kwPerUnit, form.supplyPhase, form.supplyVoltageV)} onChange={(e) => setForm((f) => ({ ...f, zones: { ...f.zones, kwPerUnit: ampsToKw(e.target.value, f.supplyPhase, f.supplyVoltageV) } }))} />
                <TextInput label="Lighting (A, approx.)" type="number" min={0} value={kwToAmps(form.zones.lightingKw, form.supplyPhase, form.supplyVoltageV)} onChange={(e) => setForm((f) => ({ ...f, zones: { ...f.zones, lightingKw: ampsToKw(e.target.value, f.supplyPhase, f.supplyVoltageV) } }))} />
                <TextInput label="Elevators / equipment (A, approx.)" type="number" min={0} value={kwToAmps(form.zones.elevatorsKw, form.supplyPhase, form.supplyVoltageV)} onChange={(e) => setForm((f) => ({ ...f, zones: { ...f.zones, elevatorsKw: ampsToKw(e.target.value, f.supplyPhase, f.supplyVoltageV) } }))} />
                <TextInput label="HVAC / cooling (A, approx.)" type="number" min={0} value={kwToAmps(form.zones.hvacKw, form.supplyPhase, form.supplyVoltageV)} onChange={(e) => setForm((f) => ({ ...f, zones: { ...f.zones, hvacKw: ampsToKw(e.target.value, f.supplyPhase, f.supplyVoltageV) } }))} />
              </div>
            )}
          </div>
          <div className="facility-form-row">
            <TextInput
              label="Latitude (optional)"
              type="number"
              step="any"
              value={form.latitude}
              onChange={(e) => setForm((f) => ({ ...f, latitude: e.target.value }))}
            />
            <TextInput
              label="Longitude (optional)"
              type="number"
              step="any"
              value={form.longitude}
              onChange={(e) => setForm((f) => ({ ...f, longitude: e.target.value }))}
            />
          </div>
          <div className="modal-actions">
            <Button variant="secondary" onClick={() => setFormOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving…' : editingFacility ? 'Save changes' : 'Create facility'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal error={error}
        open={Boolean(assignTarget)}
        title={`Assign team — ${assignTarget?.name ?? ''}`}
        description="Assign organization managers and technicians responsible for this facility."
        onClose={() => setAssignTarget(null)}
      >
        <form className="facility-modal-form" onSubmit={saveAssignments}>
          {members.length === 0 ? (
            <p className="widget-kpi-sub">No eligible managers or technicians in this organization.</p>
          ) : (
            <div className="assign-list">
              {members.map((m) => (
                <div key={m.userId} className="assign-row">
                  <div className="member-person">
                    <strong>{m.fullName}</strong>
                    <small>{m.email} · {m.orgRole}</small>
                  </div>
                  <Select
                    value={selectedAssignments[m.userId] ?? ''}
                    onChange={(e) =>
                      setSelectedAssignments((prev) => ({ ...prev, [m.userId]: e.target.value }))
                    }
                    options={[
                      { value: '', label: 'Unassigned' },
                      { value: 'MANAGER', label: 'Manager' },
                      { value: 'TECHNICIAN', label: 'Technician' },
                    ]}
                  />
                </div>
              ))}
            </div>
          )}
          <div className="modal-actions">
            <Button variant="secondary" onClick={() => setAssignTarget(null)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving…' : 'Save assignments'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(payTarget)}
        title="Mark this check as paid?"
        description={payTarget ? `$${payTarget.amountUsd} to ${payTarget.provider?.name ?? 'the provider'} for ${payTarget.facility?.name ?? 'this facility'} (${payTarget.billingMonth}). OptiPower records the payment but does not move any money.` : ''}
        confirmLabel="Mark as paid"
        onClose={() => setPayTarget(null)}
        onConfirm={payInvoice}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete facility?"
        description={
          deleteTarget
            ? `Permanently delete ${deleteTarget.name}? This action cannot be undone.`
            : ''
        }
        confirmLabel="Delete facility"
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
