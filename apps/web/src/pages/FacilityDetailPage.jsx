import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  Area,
  AreaChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Badge, Button, Card, DataTable } from '../components/ui/index.jsx';
import { apiRequest } from '../lib/api.js';
import { formatTime, money } from '../lib/format.js';
import { usePolling, useSocketEvents } from '../lib/live.js';
import { PayInvoiceDialog } from '../components/PayInvoiceDialog.jsx';

const ALERT_TONE = { critical: 'danger', warning: 'warning', info: 'neutral' };

export function FacilityDetailPage({ role, onNotify }) {
  const { facilityId } = useParams();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [payTarget, setPayTarget] = useState(null);

  const loadFacility = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest(`/facilities/${facilityId}`);
      setData(result);
    } catch (cause) {
      setError(cause.message || 'Unable to load facility dashboard.');
    } finally {
      setLoading(false);
    }
  }, [facilityId]);

  useEffect(() => {
    loadFacility();
  }, [loadFacility]);

  // New readings and alerts appear without a reload. A failed refresh keeps what is on screen.
  const refresh = () => apiRequest(`/facilities/${facilityId}`).then(setData).catch(() => {});
  useSocketEvents({ 'alert:created': refresh, 'alert:updated': refresh });
  usePolling(refresh, 60_000);

  if (loading) {
    return (
      <div className="facilities-page">
        <Card className="widget-card">
          <div className="skeleton" style={{ height: 180, borderRadius: 8 }} />
        </Card>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="facilities-page">
        <Card className="dashboard-error-card" role="alert">
          <span>{error || 'Facility not found.'}</span>
          <Link to="/facilities">
            <Button size="sm" variant="secondary">Back to facilities</Button>
          </Link>
        </Card>
      </div>
    );
  }

  const { facility, dashboard } = data;
  const { metrics, history, forecasts, assets, alerts, efficiencyIndicators, forecastGranularity } = dashboard;
  const forecastTime = (value) => formatTime(value, facility.timeZone, true);

  const assetColumns = [
    { key: 'name', label: 'Asset' },
    { key: 'type', label: 'Type', render: (asset) => asset.type.replace(/_/g, ' ') },
    { key: 'capacity', label: 'Capacity' },
    {
      key: 'status',
      label: 'Status',
      render: (asset) => (
        <Badge tone={asset.status === 'ONLINE' ? 'green' : 'amber'}>
          {asset.status}
        </Badge>
      ),
    },
    { key: 'output', label: 'Latest recorded output', render: (asset) => asset.outputKw == null ? '—' : `${asset.outputKw} kW` },
  ];

  return (
    <div className="facilities-page">
      <div className="dashboard-header">
        <div>
          <Link to="/facilities" className="text-link">← Back to facilities</Link>
          <h1>{facility.name}</h1>
          <p>{facility.address} · {facility.facilityType} · {facility.timeZone}</p>
        </div>
        <Badge tone="neutral">Efficiency rating unavailable</Badge>
      </div>
      <Card className={`facility-alerts-card ${alerts.length ? 'has-alerts' : ''}`}>
        <div className="facility-alerts-heading">
          <h2>Active Alerts <Badge tone={alerts.length ? 'danger' : 'success'}>{alerts.length}</Badge></h2>
          <Link className="text-link" to={`/notifications?facilityId=${encodeURIComponent(facility.id)}`}>Manage alerts</Link>
        </div>
        {alerts.length === 0 ? <p className="widget-kpi-sub">No active alerts for this facility.</p> : <div className="facility-alerts-list">
          {alerts.map((alert) => (
            <div key={alert.id} className="facility-alert-item">
              <Badge tone={ALERT_TONE[alert.severity]}>{alert.severity}</Badge>
              <span><strong>{alert.title}</strong><br/>{alert.message}</span>
              <small>{formatTime(alert.timestamp, facility.timeZone, true)}</small>
              {alert.invoiceId && ['owner', 'manager'].includes(role) && <Button size="sm" variant="primary" onClick={() => setPayTarget({ id: alert.invoiceId, description: alert.message })}>Pay</Button>}
            </div>
          ))}
        </div>}
      </Card>
      <PayInvoiceDialog invoice={payTarget} onClose={() => setPayTarget(null)} onPaid={() => { onNotify?.('Monthly check paid.'); refresh(); }} onError={(message) => { onNotify?.(message, 'error'); refresh(); }} />
      <Card className="dashboard-filters-card"><p className="widget-kpi-sub">Readings are modeled from this facility’s setup and local weather until a real meter sends data. A dash means there is not enough data for that figure.</p></Card>

      <div className="dashboard-grid">
        <div className="widget-slot widget-slot-sm">
          <Card className="widget-card">
            <span className="widget-card-title">Current Consumption</span>
            <div className="widget-kpi">
              <div className="widget-kpi-value">{metrics.currentConsumptionKw == null ? '—' : `${metrics.currentConsumptionKw} kW`}</div>
              <span className="widget-kpi-sub">{metrics.dailyKwh == null ? 'No reading today' : `${metrics.dailyKwh.toLocaleString()} kWh today`}</span>
            </div>
          </Card>
        </div>
        <div className="widget-slot widget-slot-sm">
          <Card className="widget-card">
            <span className="widget-card-title">Recorded 30-Day Cost Estimate</span>
            <div className="widget-kpi">
              <div className="widget-kpi-value">{metrics.monthlyCostUsd == null ? '—' : money(metrics.monthlyCostUsd)}</div>
              <span className="widget-kpi-sub">{facility.energyTariff}</span>
            </div>
          </Card>
        </div>
        <div className="widget-slot widget-slot-sm">
          <Card className="widget-card">
            <span className="widget-card-title">Efficiency & EUI</span>
            <div className="widget-kpi">
              <div className="widget-kpi-value widget-kpi-value-accent">—</div>
              <span className="widget-kpi-sub">Efficiency, EUI, and power factor need validated meter data.</span>
            </div>
          </Card>
        </div>
        <div className="widget-slot widget-slot-sm">
          <Card className="widget-card">
            <span className="widget-card-title">Active Alerts</span>
            <div className="widget-kpi">
              <div className="widget-kpi-value">{alerts.length}</div>
              <span className="widget-kpi-sub">{efficiencyIndicators.renewableSharePct == null ? 'Renewable share unavailable' : `${efficiencyIndicators.renewableSharePct}% renewable, from recorded readings`}</span>
            </div>
          </Card>
        </div>

        <div className="widget-slot widget-slot-md">
          <Card className="widget-card">
            <span className="widget-card-title">14-Day Consumption History</span>
            {history.length ? <div className="widget-chart-box">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={history}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} />
                  <Tooltip />
                  <Legend />
                  <Area type="monotone" dataKey="consumptionKwh" name="Total (kWh)" stroke="#059669" fill="#a7f3d0" />
                  {history.some((point) => point.solarKwh > 0) && <Area type="monotone" dataKey="solarKwh" name="Solar (kWh)" stroke="#0284c7" fill="#bae6fd" />}
                  {history.some((point) => point.batteryKwh > 0) && <Area type="monotone" dataKey="batteryKwh" name="Battery (kWh)" stroke="#34d399" fill="#a7f3d0" />}
                  {history.some((point) => point.generatorKwh > 0) && <Area type="monotone" dataKey="generatorKwh" name="Generator (kWh)" stroke="#f59e0b" fill="#fde68a" />}
                  {history.some((point) => point.gridKwh > 0) && <Area type="monotone" dataKey="gridKwh" name="Grid (kWh)" stroke="#64748b" fill="#cbd5e1" />}
                  {history.some((point) => point.unattributedKwh > 0) && <Area type="monotone" dataKey="unattributedKwh" name="Source not recorded (kWh)" stroke="#94a3b8" fill="#e2e8f0" />}
                </AreaChart>
              </ResponsiveContainer>
            </div> : <p className="widget-kpi-sub">No recorded readings in the last 14 days.</p>}
          </Card>
        </div>

        <div className="widget-slot widget-slot-md">
          <Card className="widget-card">
            <span className="widget-card-title">Latest {forecastGranularity ? `${forecastGranularity.toLowerCase()} ` : ''}energy forecast</span>
            {forecasts.length ? <div className="widget-chart-box">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={forecasts}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="targetAt" tickFormatter={forecastTime} minTickGap={24} tick={{ fontSize: 12 }} />
                  <YAxis tick={{ fontSize: 12 }} />
                  <Tooltip labelFormatter={forecastTime} />
                  <Legend />
                  <Line type="monotone" dataKey="predictedKwh" name="Predicted (kWh)" stroke="#059669" strokeWidth={2} />
                  <Line type="monotone" dataKey="upperBoundKwh" name="Upper Bound" stroke="#94a3b8" strokeDasharray="4 4" dot={false} />
                  <Line type="monotone" dataKey="lowerBoundKwh" name="Lower Bound" stroke="#94a3b8" strokeDasharray="4 4" dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div> : <p className="widget-kpi-sub">No data-backed forecast is available for this facility.</p>}
          </Card>
        </div>

        <div className="widget-slot widget-slot-md">
          <Card className="widget-card">
            <span className="widget-card-title">Energy Assets</span>
            <DataTable columns={assetColumns} rows={assets} />
          </Card>
        </div>

        <div className="widget-slot widget-slot-md">
          <Card className="widget-card">
            <span className="widget-card-title">Facility Profile</span>
            <div className="facility-meta-list">
              <div><span>Building Area</span><strong>{Number(facility.buildingAreaSqm).toLocaleString()} m²</strong></div>
              <div><span>Schedule</span><strong>{facility.operatingSchedule}</strong></div>
              <div><span>Grid Connection</span><strong>{facility.gridConnection}</strong></div>
              <div><span>Assigned Team</span><strong>{facility.assignments?.length ?? 0} members</strong></div>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}
