import { useCallback, useEffect, useState } from 'react';
import { io } from 'socket.io-client';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Badge,
  Button,
  Card,
  DataTable,
  Modal,
  Select,
  TextInput,
} from '../components/ui/index.jsx';
import { apiRequest } from '../lib/api.js';

const EMPTY_FORM = {
  facilityId: '',
  assetId: '',
  dataSource: 'SENSOR',
  consumptionKwh: '32.5',
  powerDemandKw: '130',
  voltageV: '231',
  currentA: '188',
  renewableKw: '42',
  batterySocPct: '78',
  gridImportKw: '88',
  gridExportKw: '0',
};

export function MonitoringPage({ role, onNotify }) {
  const canIngest = role === 'owner' || role === 'manager' || role === 'technician';

  const [facilityId, setFacilityId] = useState('all');
  const [assetId, setAssetId] = useState('all');
  const [range, setRange] = useState('24h');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [socketState, setSocketState] = useState('connecting');

  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const loadMonitoring = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = new globalThis.URLSearchParams({ facilityId, assetId, range }).toString();
      const res = await apiRequest(`/monitoring/overview?${params}`);
      setData(res);
    } catch (cause) {
      setError(cause.message || 'Unable to load energy monitoring data.');
    } finally {
      setLoading(false);
    }
  }, [facilityId, assetId, range]);

  useEffect(() => {
    loadMonitoring();
  }, [loadMonitoring]);

  useEffect(() => {
    const socket = io({
      withCredentials: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1500,
    });

    socket.on('connect', () => setSocketState('connected'));
    socket.on('disconnect', () => setSocketState('reconnecting'));
    socket.on('connect_error', () => setSocketState('offline'));
    socket.on('measurement:new', (measurement) => {
      if (facilityId !== 'all' && measurement.facilityId !== facilityId) return;
      if (assetId !== 'all' && measurement.assetId !== assetId) return;
      loadMonitoring();
    });
    socket.on('alert:anomaly', (alert) => {
      onNotify?.(`Anomaly detected: ${alert.reason}`);
    });

    return () => {
      socket.disconnect();
    };
  }, [facilityId, assetId, loadMonitoring, onNotify]);

  async function simulateReading(spike = false) {
    const targetFacilityId =
      facilityId !== 'all' ? facilityId : data?.facilities?.[0]?.id;
    if (!targetFacilityId) return;
    try {
      await apiRequest('/monitoring/simulate', {
        method: 'POST',
        body: { facilityId: targetFacilityId, spike },
      });
      onNotify?.(spike ? 'Simulated anomaly spike recorded.' : 'Simulated telemetry point recorded.');
    } catch (cause) {
      setError(cause.message || 'Unable to simulate telemetry.');
    }
  }

  async function recordMeasurement(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await apiRequest('/monitoring/measurements', {
        method: 'POST',
        body: {
          ...form,
          assetId: form.assetId || null,
          consumptionKwh: Number(form.consumptionKwh),
          powerDemandKw: Number(form.powerDemandKw),
          voltageV: form.voltageV === '' ? null : Number(form.voltageV),
          currentA: form.currentA === '' ? null : Number(form.currentA),
          renewableKw: Number(form.renewableKw),
          batterySocPct: form.batterySocPct === '' ? null : Number(form.batterySocPct),
          gridImportKw: Number(form.gridImportKw),
          gridExportKw: Number(form.gridExportKw),
        },
      });
      setModalOpen(false);
      onNotify?.('Measurement recorded.');
    } catch (cause) {
      setError(cause.message || 'Unable to record measurement.');
    } finally {
      setSaving(false);
    }
  }

  function openRecordModal() {
    setForm({
      ...EMPTY_FORM,
      facilityId: facilityId !== 'all' ? facilityId : data?.facilities?.[0]?.id ?? '',
    });
    setModalOpen(true);
  }

  const assetColumns = [
    { key: 'name', label: 'Asset' },
    { key: 'facility', label: 'Facility', render: (a) => a.facility?.name ?? '—' },
    { key: 'type', label: 'Type' },
    {
      key: 'status',
      label: 'Health / Connection',
      render: (a) =>
        a.status === 'OFFLINE' || a.status === 'FAULT' ? (
          <Badge tone="neutral">DISCONNECTED ({a.status})</Badge>
        ) : a.status === 'WARNING' ? (
          <Badge tone="amber">WARNING</Badge>
        ) : (
          <Badge tone="green">{a.status}</Badge>
        ),
    },
    { key: 'power', label: 'Power / Capacity', render: (a) => `${a.currentPowerKw} / ${a.capacityKw} kW` },
  ];

  const live = data?.live;
  const latest = live?.latest;

  return (
    <div className="facilities-page">
      <div className="dashboard-header">
        <div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <Badge tone={socketState === 'connected' ? 'green' : 'amber'} dot>
              {socketState === 'connected'
                ? 'SOCKET.IO LIVE'
                : socketState === 'reconnecting'
                  ? 'RECONNECTING…'
                  : 'POLLING / OFFLINE'}
            </Badge>
            {live?.hasSimulatedData && (
              <Badge tone="amber">INCLUDES SIMULATED DATA</Badge>
            )}
          </div>
          <h1>Energy Monitoring</h1>
          <p>Live power demand, voltage/current telemetry, source breakdown, and anomaly detection.</p>
        </div>
        {canIngest && (
          <div className="dashboard-toolbar">
            <Button
              size="sm"
              variant="secondary"
              disabled={!data?.facilities?.length}
              onClick={() => simulateReading(false)}
            >
              Simulate tick
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!data?.facilities?.length}
              onClick={() => simulateReading(true)}
            >
              Simulate spike
            </Button>
            <Button
              variant="primary"
              disabled={!data?.facilities?.length}
              onClick={openRecordModal}
            >
              + Record measurement
            </Button>
          </div>
        )}
      </div>

      <Card className="dashboard-filters-card">
        <div className="dashboard-filters-grid">
          <Select
            label="Facility"
            value={facilityId}
            onChange={(e) => setFacilityId(e.target.value)}
            options={[
              { value: 'all', label: 'All facilities' },
              ...(data?.facilities ?? []).map((f) => ({ value: f.id, label: f.name })),
            ]}
          />
          <Select
            label="Asset"
            value={assetId}
            onChange={(e) => setAssetId(e.target.value)}
            options={[
              { value: 'all', label: 'All assets' },
              ...(data?.assets ?? []).map((a) => ({ value: a.id, label: a.name })),
            ]}
          />
          <Select
            label="Time range"
            value={range}
            onChange={(e) => setRange(e.target.value)}
            options={[
              { value: '1h', label: 'Last 1 hour' },
              { value: '24h', label: 'Last 24 hours' },
              { value: '7d', label: 'Last 7 days' },
            ]}
          />
          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            <Button variant="secondary" onClick={loadMonitoring} style={{ width: '100%' }}>
              Refresh telemetry
            </Button>
          </div>
        </div>
      </Card>

      {error && <Card className="dashboard-error-card" role="alert"><span>{error}</span></Card>}

      {loading && !data ? (
        <Card className="widget-card"><div className="skeleton" style={{ height: 220, borderRadius: 8 }} /></Card>
      ) : (
        <div className="dashboard-grid">
          <div className="widget-slot widget-slot-sm">
            <Card className="widget-card">
              <span className="widget-card-title">Live Demand</span>
              <div className="widget-kpi">
                <div className="widget-kpi-value">
                  {latest ? `${latest.powerDemandKw} kW` : '—'}
                </div>
                <span className="widget-kpi-sub">
                  {latest ? `Source: ${latest.dataSource}` : 'No telemetry recorded yet'}
                </span>
              </div>
            </Card>
          </div>
          <div className="widget-slot widget-slot-sm">
            <Card className="widget-card">
              <span className="widget-card-title">Total Consumption ({range})</span>
              <div className="widget-kpi">
                <div className="widget-kpi-value">
                  {(live?.totalConsumptionKwh ?? 0).toLocaleString()} kWh
                </div>
                <span className="widget-kpi-sub">
                  Avg demand: {live?.avgDemandKw ?? 0} kW
                </span>
              </div>
            </Card>
          </div>
          <div className="widget-slot widget-slot-sm">
            <Card className="widget-card">
              <span className="widget-card-title">Voltage / Current</span>
              <div className="widget-kpi">
                <div className="widget-kpi-value">
                  {latest?.voltageV != null ? `${latest.voltageV} V` : '—'}
                </div>
                <span className="widget-kpi-sub">
                  {latest?.currentA != null ? `${latest.currentA} A` : 'No phase current'}
                </span>
              </div>
            </Card>
          </div>
          <div className="widget-slot widget-slot-sm">
            <Card className="widget-card">
              <span className="widget-card-title">Battery SoC / Anomalies</span>
              <div className="widget-kpi">
                <div className="widget-kpi-value widget-kpi-value-accent">
                  {latest?.batterySocPct != null ? `${latest.batterySocPct}%` : '—'}
                </div>
                <Badge tone={(data?.anomalies?.length ?? 0) > 0 ? 'amber' : 'green'}>
                  {data?.anomalies?.length ?? 0} anomalies
                </Badge>
              </div>
            </Card>
          </div>

          <div className="widget-slot widget-slot-md">
            <Card className="widget-card">
              <span className="widget-card-title">Live & Historical Power Demand</span>
              {!(data?.history?.length) ? (
                <p className="widget-kpi-sub">Record or simulate a measurement to view live demand trends.</p>
              ) : (
                <div className="widget-chart-box">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.history}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend />
                      <Area type="monotone" dataKey="powerDemandKw" name="Demand (kW)" stroke="#059669" fill="#a7f3d0" />
                      <Area type="monotone" dataKey="renewableKw" name="Renewable (kW)" stroke="#0284c7" fill="#bae6fd" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
          </div>

          <div className="widget-slot widget-slot-md">
            <Card className="widget-card">
              <span className="widget-card-title">Grid Import vs Renewable Breakdown</span>
              {!(data?.history?.length) ? (
                <p className="widget-kpi-sub">No source breakdown available yet.</p>
              ) : (
                <div className="widget-chart-box">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.history}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="gridImportKw" name="Grid Import (kW)" stackId="src" fill="#64748b" />
                      <Bar dataKey="renewableKw" name="Renewable (kW)" stackId="src" fill="#10b981" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
          </div>

          <div className="widget-slot widget-slot-md">
            <Card className="widget-card">
              <span className="widget-card-title">Asset-Level Monitoring</span>
              <DataTable
                columns={assetColumns}
                rows={data?.assets ?? []}
                emptyTitle="No assets registered"
                emptyDescription="Add assets in the Energy Assets module to monitor their health."
              />
            </Card>
          </div>

          <div className="widget-slot widget-slot-md">
            <Card className="widget-card">
              <span className="widget-card-title">Abnormal Consumption Detection</span>
              {!(data?.anomalies?.length) ? (
                <p className="widget-kpi-sub">No abnormal consumption spikes or voltage faults detected.</p>
              ) : (
                <div className="facility-alerts-list">
                  {data.anomalies.map((a) => (
                    <div key={a.id} className="facility-alert-item">
                      <Badge tone="amber">{a.dataSource}</Badge>
                      <span>{a.anomalyReason} ({a.facility?.name})</span>
                      <small>{new Date(a.recordedAt).toLocaleTimeString()}</small>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      <Modal
        open={modalOpen}
        title="Record energy measurement"
        description="Ingest a measurement from a physical sensor or external API."
        onClose={() => setModalOpen(false)}
      >
        <form className="facility-modal-form" onSubmit={recordMeasurement}>
          <Select
            label="Facility"
            value={form.facilityId}
            onChange={(e) => setForm((f) => ({ ...f, facilityId: e.target.value }))}
            options={(data?.facilities ?? []).map((f) => ({ value: f.id, label: f.name }))}
          />
          <Select
            label="Data source"
            value={form.dataSource}
            onChange={(e) => setForm((f) => ({ ...f, dataSource: e.target.value }))}
            options={[
              { value: 'SENSOR', label: 'Physical Sensor / Meter' },
              { value: 'EXTERNAL_API', label: 'External Energy API' },
              { value: 'SIMULATED', label: 'Simulated' },
            ]}
          />
          <div className="facility-form-row">
            <TextInput
              label="Consumption (kWh)"
              type="number"
              step="any"
              min={0}
              required
              value={form.consumptionKwh}
              onChange={(e) => setForm((f) => ({ ...f, consumptionKwh: e.target.value }))}
            />
            <TextInput
              label="Power demand (kW)"
              type="number"
              step="any"
              min={0}
              required
              value={form.powerDemandKw}
              onChange={(e) => setForm((f) => ({ ...f, powerDemandKw: e.target.value }))}
            />
          </div>
          <div className="facility-form-row">
            <TextInput
              label="Voltage (V)"
              type="number"
              step="any"
              value={form.voltageV}
              onChange={(e) => setForm((f) => ({ ...f, voltageV: e.target.value }))}
            />
            <TextInput
              label="Current (A)"
              type="number"
              step="any"
              value={form.currentA}
              onChange={(e) => setForm((f) => ({ ...f, currentA: e.target.value }))}
            />
          </div>
          <div className="facility-form-row">
            <TextInput
              label="Renewable (kW)"
              type="number"
              step="any"
              min={0}
              value={form.renewableKw}
              onChange={(e) => setForm((f) => ({ ...f, renewableKw: e.target.value }))}
            />
            <TextInput
              label="Battery SoC (%)"
              type="number"
              min={0}
              max={100}
              value={form.batterySocPct}
              onChange={(e) => setForm((f) => ({ ...f, batterySocPct: e.target.value }))}
            />
          </div>
          <div className="modal-actions">
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Recording…' : 'Record measurement'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
