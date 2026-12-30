import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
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
  Select,
} from '../components/ui/index.jsx';
import { apiRequest } from '../lib/api.js';
import { formatTime, round1 } from '../lib/format.js';
import { useLatestLoad, usePolling, useSocketEvents } from '../lib/live.js';
import { useFacilitySelection } from '../lib/FacilityContext.jsx';
import { useLocale } from '../lib/LocaleContext.jsx';

export function MonitoringPage({ onNotify }) {
  const { t } = useLocale();
  const navigate = useNavigate();
  const { facilityId: sharedFacilityId, setFacilityId: setSharedFacilityId } = useFacilitySelection();

  const [facilityId, setFacilityId] = useState(() => new globalThis.URLSearchParams(window.location.search).get('facilityId') || 'all');
  const [assetId, setAssetId] = useState('all');
  const [range, setRange] = useState('10m');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [socketState, setSocketState] = useState('connecting');

  useEffect(() => { if (sharedFacilityId && !new globalThis.URLSearchParams(window.location.search).has('facilityId')) setFacilityId(sharedFacilityId); }, [sharedFacilityId]);

  const [liveEstimate, setLiveEstimate] = useState(null);
  const [estimateLoading, setEstimateLoading] = useState(false);
  const [estimateError, setEstimateError] = useState('');

  const beginMonitoring = useLatestLoad();
  const loadMonitoring = useCallback(async () => {
    const isCurrent = beginMonitoring();
    setLoading(true);
    setError('');
    try {
      const params = new globalThis.URLSearchParams({ facilityId, assetId, range }).toString();
      const res = await apiRequest(`/monitoring/overview?${params}`);
      if (!isCurrent()) return;
      setData(res);
    } catch (cause) {
      if (isCurrent()) setError(cause.message || 'Unable to load energy monitoring data.');
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [facilityId, assetId, range, beginMonitoring]);

  useEffect(() => {
    loadMonitoring();
  }, [loadMonitoring]);

  usePolling(loadMonitoring, 10 * 60 * 1000);

  const estimateFacilityId = facilityId !== 'all' ? facilityId : data?.facilities?.[0]?.id ?? '';
  const beginLiveEstimate = useLatestLoad();
  const loadLiveEstimate = useCallback(async () => {
    const isCurrent = beginLiveEstimate();
    if (!estimateFacilityId) return;
    setEstimateLoading(true);
    setEstimateError('');
    try {
      const result = await apiRequest(`/weather/facilities/${estimateFacilityId}/estimate`);
      if (!isCurrent()) return;
      setLiveEstimate(result.estimate);
    } catch (cause) {
      if (isCurrent()) setEstimateError(cause.message || 'Unable to load a weather estimate.');
    } finally {
      if (isCurrent()) setEstimateLoading(false);
    }
  }, [estimateFacilityId, beginLiveEstimate]);

  useEffect(() => {
    loadLiveEstimate();
  }, [loadLiveEstimate]);
  usePolling(loadLiveEstimate, 10 * 60 * 1000);

  // One sampler pass sends an event per facility; reload once for the whole burst.
  const reloadTimer = useRef();
  useEffect(() => () => globalThis.clearTimeout(reloadTimer.current), []);
  useSocketEvents({
    connect: () => setSocketState('connected'),
    disconnect: () => setSocketState('reconnecting'),
    connect_error: () => setSocketState('offline'),
    'measurement:new': (measurement) => {
      if (facilityId !== 'all' && measurement.facilityId !== facilityId) return;
      if (assetId !== 'all' && measurement.assetId !== assetId) return;
      globalThis.clearTimeout(reloadTimer.current);
      reloadTimer.current = globalThis.setTimeout(loadMonitoring, 1000);
    },
    'alert:anomaly': (alert) => onNotify?.(`Anomaly detected: ${alert.reason}`),
  });

  const assetColumns = [
    { key: 'name', label: 'Asset' },
    { key: 'facility', label: 'Facility', render: (a) => a.facility?.name ?? '—' },
    { key: 'assetType', label: 'Type', render: (a) => a.assetType.replace(/_/g, ' ') },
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
    { key: 'power', label: 'Power / Capacity', render: (a) => `${round1(a.currentPowerKw)} / ${round1(a.capacityKw)} kW` },
  ];

  const chartZone = facilityId === 'all' ? undefined : data?.facilities?.find((item) => item.id === facilityId)?.timeZone;
  const chartTime = (value) => formatTime(value, chartZone, range === '7d');
  const chartKw = (value) => round1(value);
  const live = data?.live;
  const latest = live?.latest;
  const estimateFacility = data?.facilities?.find((item) => item.id === estimateFacilityId);
  return (
    <div className="facilities-page">
      <div className="dashboard-header">
        <div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <Badge tone={socketState === 'connected' ? 'green' : 'amber'} dot>
              {socketState === 'connected'
                ? 'REALTIME UPDATES CONNECTED'
                : socketState === 'reconnecting'
                  ? 'RECONNECTING…'
                  : 'POLLING / OFFLINE'}
            </Badge>
            <Badge tone="amber">{data?.live?.latest?.dataSource === 'MODELLED' ? 'SIMULATED FROM FACILITY CONFIGURATION' : 'METER DATA WHEN AVAILABLE'}</Badge>
            {live?.simulatedExcludedCount > 0 && <Badge tone="amber">{live.simulatedExcludedCount} SIMULATED READINGS EXCLUDED</Badge>}
          </div>
          <h1>{t('Energy Monitoring')}</h1>
          <p>{t('Review energy history and anomalies. Values are modelled from equipment and weather unless meter readings are submitted.')}</p>
        </div>
        {import.meta.env.DEV && <div className="dashboard-toolbar"><Button variant="secondary" onClick={() => navigate('/simulation-lab')}>Open Simulation Lab</Button></div>}
      </div>

      <Card className="dashboard-filters-card">
        <div className="dashboard-filters-grid">
          <Select
            label="Facility"
            value={facilityId}
            onChange={(e) => { setFacilityId(e.target.value); setSharedFacilityId(e.target.value); }}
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
            label={t('Time range')}
            value={range}
            onChange={(e) => setRange(e.target.value)}
            options={[
              { value: '10m', label: t('Last 10 minutes') },
              { value: '1h', label: t('Last 1 hour') },
              { value: '24h', label: t('Last 24 hours') },
              { value: '7d', label: t('Last 7 days') },
            ]}
          />
          <div style={{ display: 'flex', alignItems: 'flex-end' }}>
            <Button variant="secondary" onClick={loadMonitoring} style={{ width: '100%' }}>
              {t('Refresh telemetry')}
            </Button>
          </div>
        </div>
      </Card>

      <Card className="widget-card">
        <div className="widget-card-header">
          <div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}><Badge tone="neutral" dot>LIVE WEATHER ESTIMATE</Badge>{liveEstimate?.timeZone && <Badge tone="neutral">{liveEstimate.timeZone}</Badge>}</div>
            <h2 style={{ margin: '10px 0 4px' }}>{estimateFacility?.name || 'Facility'} · {liveEstimate?.cityName || 'Weather location'}</h2>
            <p className="widget-kpi-sub">Weather and inventory model, refreshed every 10 minutes. This is not a physical meter reading.{facilityId === 'all' ? ` This estimate is for ${estimateFacility?.name || 'the first listed facility'}; recorded totals below include all facilities.` : ' Recorded totals below are filtered to this facility.'}</p>
          </div>
          <Button variant="secondary" disabled={estimateLoading || !estimateFacilityId} onClick={loadLiveEstimate}>{estimateLoading ? 'Refreshing…' : 'Refresh weather estimate'}</Button>
        </div>
        {estimateError && <p className="form-error" role="alert">{estimateError}</p>}
        {liveEstimate?.available === false ? <div className="empty-state"><p>{liveEstimate.reason}</p><Button variant="secondary" onClick={() => navigate('/facilities')}>Set facility city</Button></div> : liveEstimate?.available && <>
          <div className="dashboard-grid" style={{ marginTop: 8 }}>
            <div className="widget-slot widget-slot-sm"><div className="widget-kpi"><span className="widget-card-title">Outside weather</span><strong className="widget-kpi-value">{liveEstimate.weather.temperatureC}°C</strong><span className="widget-kpi-sub">Cloud {liveEstimate.weather.cloudCoverPct}% · Solar radiation {Math.round(liveEstimate.weather.solarRadiationWm2)} W/m²</span></div></div>
            <div className="widget-slot widget-slot-sm"><div className="widget-kpi"><span className="widget-card-title">Estimated facility demand</span><strong className="widget-kpi-value">{liveEstimate.current.demandKw == null ? '—' : `${liveEstimate.current.demandKw.toFixed(1)} kW`}</strong><span className="widget-kpi-sub">{liveEstimate.current.demandBasis}</span></div></div>
            <div className="widget-slot widget-slot-sm"><div className="widget-kpi"><span className="widget-card-title">Solar output</span><strong className="widget-kpi-value">{liveEstimate.current.solarGenerationKw == null ? '—' : `${liveEstimate.current.solarGenerationKw.toFixed(1)} kW`}</strong><span className="widget-kpi-sub">Uses installed solar capacity and current radiation</span></div></div>
            <div className="widget-slot widget-slot-sm"><div className="widget-kpi"><span className="widget-card-title">Battery estimate</span><strong className="widget-kpi-value">{liveEstimate.current.batterySocPct == null ? 'Not modeled' : `${round1(liveEstimate.current.batterySocPct)}%`}</strong><span className="widget-kpi-sub">Projected from the inventory starting charge</span></div></div>
            <div className="widget-slot widget-slot-sm"><div className="widget-kpi"><span className="widget-card-title">Simulated meter counter</span><strong className="widget-kpi-value">{Number(data?.live?.meterCounterKwh || 0).toFixed(3)} kWh</strong><span className="widget-kpi-sub">Cumulative modeled energy since the first sample, {facilityId === 'all' ? 'all facilities' : 'this facility'}</span></div></div>
            <div className="widget-slot widget-slot-sm"><div className="widget-kpi"><span className="widget-card-title">Samples in selected period</span><strong className="widget-kpi-value">{data?.live?.measurementCount ?? 0}</strong><span className="widget-kpi-sub">One modeled meter sample every 10 minutes</span></div></div>
          </div>
          {liveEstimate.current.demandKw != null && <p className="widget-kpi-sub" style={{ marginTop: 12 }}>Dispatch order: available solar first, then charged batteries, facility generators, provider generators, and configured grid supply. Current: facility generator {liveEstimate.current.generatorKw?.toFixed(1)} kW · provider solar {liveEstimate.current.providerSolarKw?.toFixed(1)} kW · provider battery {liveEstimate.current.providerBatteryKw?.toFixed(1)} kW · provider generator {liveEstimate.current.providerGeneratorKw?.toFixed(1)} kW · provider grid {liveEstimate.current.providerGridImportKw?.toFixed(1)} kW · facility grid {liveEstimate.current.gridImportKw?.toFixed(1)} kW · unserved {liveEstimate.current.unservedKw?.toFixed(1)} kW</p>}
          {liveEstimate.current.unservedKw > 0 && <Badge tone="danger">Estimated shortfall: {liveEstimate.current.unservedKw.toFixed(1)} kW. Configured supply cannot cover modeled demand.</Badge>}
          <div className="widget-chart-box" style={{ marginTop: 12 }}><ResponsiveContainer width="100%" height="100%"><AreaChart data={liveEstimate.hourly}><CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0"/><XAxis dataKey="time" tickFormatter={(value) => value.slice(11, 16)} minTickGap={30}/><YAxis/><Tooltip/><Legend/><Area type="monotone" dataKey="demandKw" name="Estimated demand (kW)" stroke="#111827" fill="#d1d5db"/><Area type="monotone" dataKey="solarGenerationKw" name="Solar generation (kW)" stroke="#10b981" fill="#a7f3d0"/><Area type="monotone" dataKey="generatorKw" name="On-site generator (kW)" stroke="#f59e0b" fill="#fde68a"/><Area type="monotone" dataKey="providerSupplyKw" name="Approved provider supply (kW)" stroke="#8b5cf6" fill="#ddd6fe"/><Area type="monotone" dataKey="gridImportKw" name="Grid connection (kW)" stroke="#64748b" fill="#cbd5e1"/></AreaChart></ResponsiveContainer></div>
          <details style={{ marginTop: 10 }}><summary>How this estimate is made</summary><ul>{liveEstimate.assumptions.map((assumption) => <li key={assumption}>{assumption}</li>)}</ul><small>Weather source: {liveEstimate.weather.attribution}.</small></details>
        </>}
      </Card>

      {error && <Card className="dashboard-error-card" role="alert"><span>{error}</span></Card>}

      {loading && !data ? (
        <Card className="widget-card"><div className="skeleton" style={{ height: 220, borderRadius: 8 }} /></Card>
      ) : (
        <div className="dashboard-grid">
          <div className="widget-slot widget-slot-sm">
            <Card className="widget-card">
              <span className="widget-card-title">Facility power state</span>
              <div className="widget-kpi">
                {live?.powerState === 'POWER_UNAVAILABLE' ? <Badge tone="danger">MODELED POWER UNAVAILABLE</Badge>
                  : live?.powerState === 'PARTIAL_SUPPLY' ? <Badge tone="danger">MODELED PARTIAL SUPPLY</Badge>
                    : liveEstimate?.current?.unservedKw > 0.5 ? <Badge tone="amber">ESTIMATED SHORTFALL · waiting for saved sample</Badge>
                      : live?.powerState === 'SUPPLY_COVERS_DEMAND' ? <Badge tone="green">SUPPLY COVERS MODELED DEMAND</Badge>
                        : <Badge tone="neutral">WAITING FOR FIRST SAVED SAMPLE</Badge>}
                {live?.latest && <span className="widget-kpi-sub">Requested {Number(live.latestRequestedDemandKw || 0).toFixed(1)} kW · delivered {Number(live.latestServedDemandKw || 0).toFixed(1)} kW · unserved {Number(live.latestUnservedKw || 0).toFixed(1)} kW</span>}
                {live?.activePowerAlert && <span className="widget-kpi-sub">Critical outage alert: {live.activePowerAlert.status.toLowerCase()}</span>}
                {(live?.powerState === 'POWER_UNAVAILABLE' || live?.powerState === 'PARTIAL_SUPPLY' || live?.activePowerAlert) && <Button variant="secondary" size="sm" onClick={() => navigate('/notifications')}>View outage alert</Button>}
                <span className="widget-kpi-sub">This is a modeled supply state. The website does not switch any equipment on or off.</span>
              </div>
            </Card>
          </div>
          <div className="widget-slot widget-slot-sm">
            <Card className="widget-card">
              <span className="widget-card-title">Latest Recorded Demand</span>
              <div className="widget-kpi">
                <div className="widget-kpi-value">
                  {latest ? `${Number(latest.requestedDemandKw ?? latest.powerDemandKw).toFixed(1)} kW` : '—'}
                </div>
                <span className="widget-kpi-sub">
                  {latest ? `${latest.dataSource === 'MODELLED' ? 'Modeled demand' : latest.dataSource === 'SENSOR' ? 'Meter demand' : latest.dataSource} · delivered ${Number(latest.servedDemandKw ?? latest.powerDemandKw).toFixed(1)} kW` : 'Waiting for first sample'}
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
                  {latest?.batterySocPct != null ? `${round1(latest.batterySocPct)}%` : '—'}
                </div>
                <Badge tone={(data?.anomalies?.length ?? 0) > 0 ? 'amber' : 'green'}>
                  {data?.anomalies?.length ?? 0} anomalies
                </Badge>
              </div>
            </Card>
          </div>

          <div className="widget-slot widget-slot-md">
            <Card className="widget-card">
              <span className="widget-card-title">Recorded Power Demand History</span>
              {!(data?.history?.length) ? (
                <p className="widget-kpi-sub">No readings are recorded in this time range.</p>
              ) : (
                <div className="widget-chart-box">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={data.history}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="recordedAt" tickFormatter={chartTime} minTickGap={24} tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip labelFormatter={chartTime} formatter={chartKw} />
                      <Legend />
                      <Area type="monotone" dataKey="requestedDemandKw" name="Requested demand (kW)" stroke="#111827" fill="#d1d5db" />
                      <Area type="monotone" dataKey="servedDemandKw" name="Supply delivered (kW)" stroke="#059669" fill="#a7f3d0" />
                      <Area type="monotone" dataKey="unservedKw" name="Unserved demand (kW)" stroke="#dc2626" fill="#fecaca" />
                      <Area type="monotone" dataKey="renewableKw" name="Renewable (kW)" stroke="#0284c7" fill="#bae6fd" />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
          </div>

          <div className="widget-slot widget-slot-md">
            <Card className="widget-card">
              <span className="widget-card-title">Recorded Supply Sources</span>
              {!(data?.history?.length) ? (
                <p className="widget-kpi-sub">No source breakdown available yet.</p>
              ) : (
                <div className="widget-chart-box">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={data.history}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="recordedAt" tickFormatter={chartTime} minTickGap={24} tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip labelFormatter={chartTime} formatter={chartKw} />
                      <Legend />
                      {data.history.some((point) => point.sourceBreakdownComplete && point.solarUsedKw > 0) && <Bar dataKey="solarUsedKw" name="Solar used (kW)" stackId="src" fill="#10b981" />}
                      {data.history.some((point) => point.sourceBreakdownComplete && point.batteryDischargeKw > 0) && <Bar dataKey="batteryDischargeKw" name="Battery discharge (kW)" stackId="src" fill="#34d399" />}
                      {data.history.some((point) => point.sourceBreakdownComplete && point.generatorKw > 0) && <Bar dataKey="generatorKw" name="Generator (kW)" stackId="src" fill="#f59e0b" />}
                      {data.history.some((point) => point.sourceBreakdownComplete && point.gridImportKw > 0) && <Bar dataKey="gridImportKw" name="Grid import (kW)" stackId="src" fill="#64748b" />}
                      {data.history.some((point) => point.sourceUnknownKw > 0) && <Bar dataKey="sourceUnknownKw" name="Source not recorded (kW)" stackId="src" fill="#94a3b8" />}
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
              {data?.history?.some((point) => !point.sourceBreakdownComplete) && <p className="widget-kpi-sub">Some readings don’t identify their source. They are shown as unknown, not grid supply.</p>}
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
                      <Badge tone="amber">{a.dataSource === 'SENSOR' ? 'Meter reading' : a.dataSource || 'Recorded reading'}</Badge>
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


    </div>
  );
}
