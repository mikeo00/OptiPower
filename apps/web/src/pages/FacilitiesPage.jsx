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

const TYPE_OPTIONS = [
  { value: 'FACTORY', label: 'Factory' },
  { value: 'HOTEL', label: 'Hotel' },
  { value: 'HOSPITAL', label: 'Hospital' },
  { value: 'COMMERCIAL', label: 'Commercial' },
  { value: 'INDUSTRIAL', label: 'Industrial' },
];

const EMPTY_FORM = {
  name: '',
  address: '',
  facilityType: 'COMMERCIAL',
  buildingAreaSqm: '2500',
  operatingSchedule: 'Mon–Fri, 08:00–18:00',
  energyTariff: 'Standard Commercial ($0.14/kWh)',
  gridConnection: '3-Phase 400V / 500 kVA',
  timeZone: 'UTC',
  latitude: '33.8938',
  longitude: '35.5018',
};

function formatType(type) {
  return type ? type.charAt(0) + type.slice(1).toLowerCase() : 'Commercial';
}

export function FacilitiesPage({ role, onNotify }) {
  const canManage = role === 'owner' || role === 'manager';
  const canDelete = role === 'owner';

  const [facilities, setFacilities] = useState([]);
  const [members, setMembers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [viewMode, setViewMode] = useState('cards');

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState('createdAt');
  const [order, setOrder] = useState('desc');

  const [formOpen, setFormOpen] = useState(false);
  const [editingFacility, setEditingFacility] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState(null);
  const [assignTarget, setAssignTarget] = useState(null);
  const [selectedAssignments, setSelectedAssignments] = useState({});
  const [selectedMapFacility, setSelectedMapFacility] = useState(null);

  const loadFacilities = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new globalThis.URLSearchParams({
        search,
        type: typeFilter,
        sort: sortBy,
        order,
      }).toString();
      const [facData, memberData] = await Promise.all([
        apiRequest(`/facilities?${params}`),
        apiRequest('/facilities/members'),
      ]);
      setFacilities(facData.facilities ?? []);
      setMembers(memberData.members ?? []);
      if (facData.facilities?.length && !selectedMapFacility) {
        setSelectedMapFacility(facData.facilities[0]);
      }
    } catch (cause) {
      setError(cause.message || 'Unable to load facilities.');
    } finally {
      setLoading(false);
    }
  }, [search, typeFilter, sortBy, order, selectedMapFacility]);

  useEffect(() => {
    loadFacilities();
  }, [loadFacilities]);

  function openCreateModal() {
    setEditingFacility(null);
    setForm(EMPTY_FORM);
    setFormOpen(true);
  }

  function openEditModal(facility) {
    setEditingFacility(facility);
    setForm({
      name: facility.name,
      address: facility.address || '',
      facilityType: facility.facilityType || 'COMMERCIAL',
      buildingAreaSqm: String(facility.buildingAreaSqm ?? 2500),
      operatingSchedule: facility.operatingSchedule || '24/7',
      energyTariff: facility.energyTariff || 'Standard Commercial ($0.14/kWh)',
      gridConnection: facility.gridConnection || '3-Phase 400V / 500 kVA',
      timeZone: facility.timeZone || 'UTC',
      latitude: facility.latitude != null ? String(facility.latitude) : '',
      longitude: facility.longitude != null ? String(facility.longitude) : '',
    });
    setFormOpen(true);
  }

  async function saveFacility(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        ...form,
        buildingAreaSqm: Number(form.buildingAreaSqm),
        latitude: form.latitude === '' ? null : Number(form.latitude),
        longitude: form.longitude === '' ? null : Number(form.longitude),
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

  async function confirmDelete() {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/facilities/${deleteTarget.id}`, { method: 'DELETE' });
      onNotify?.(`${deleteTarget.name} was deleted.`);
      setDeleteTarget(null);
      await loadFacilities();
    } catch (cause) {
      setError(cause.message || 'Unable to delete facility.');
    }
  }

  function openAssignModal(facility) {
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
      render: (fac) => `${fac.metrics?.currentConsumptionKw ?? 0} kW`,
    },
    {
      key: 'efficiency',
      label: 'Efficiency',
      render: (fac) => <Badge tone="green">{fac.metrics?.efficiencyScore ?? 80}/100</Badge>,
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
                  <div><span>Demand</span><strong>{selectedMapFacility.metrics?.currentConsumptionKw} kW</strong></div>
                  <div><span>Area</span><strong>{Number(selectedMapFacility.buildingAreaSqm).toLocaleString()} m²</strong></div>
                  <div><span>Efficiency</span><strong>{selectedMapFacility.metrics?.efficiencyScore}/100</strong></div>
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
                  <Badge tone="green">{formatType(fac.facilityType)}</Badge>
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
                <div><span>Demand</span><strong>{fac.metrics?.currentConsumptionKw ?? 0} kW</strong></div>
                <div><span>Area</span><strong>{Number(fac.buildingAreaSqm).toLocaleString()} m²</strong></div>
                <div><span>Efficiency</span><strong>{fac.metrics?.efficiencyScore ?? 80}/100</strong></div>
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

      <Modal
        open={formOpen}
        title={editingFacility ? 'Edit facility' : 'Create facility'}
        description="Configure facility metadata, operating schedule, tariff, and grid connection."
        onClose={() => setFormOpen(false)}
      >
        <form className="facility-modal-form" onSubmit={saveFacility}>
          <TextInput
            label="Facility name"
            required
            minLength={2}
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          />
          <TextInput
            label="Address"
            required
            minLength={2}
            value={form.address}
            onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
          />
          <div className="facility-form-row">
            <Select
              label="Facility type"
              value={form.facilityType}
              onChange={(e) => setForm((f) => ({ ...f, facilityType: e.target.value }))}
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
            <TextInput
              label="Operating schedule"
              required
              value={form.operatingSchedule}
              onChange={(e) => setForm((f) => ({ ...f, operatingSchedule: e.target.value }))}
            />
            <TextInput
              label="Time zone"
              required
              value={form.timeZone}
              onChange={(e) => setForm((f) => ({ ...f, timeZone: e.target.value }))}
            />
          </div>
          <TextInput
            label="Energy tariff"
            required
            value={form.energyTariff}
            onChange={(e) => setForm((f) => ({ ...f, energyTariff: e.target.value }))}
          />
          <TextInput
            label="Grid connection"
            required
            value={form.gridConnection}
            onChange={(e) => setForm((f) => ({ ...f, gridConnection: e.target.value }))}
          />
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

      <Modal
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
