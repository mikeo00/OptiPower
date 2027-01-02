import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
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
  EmptyState,
  Select,
  Skeleton,
} from '../components/ui/index.jsx';
import { apiRequest } from '../lib/api.js';
import { money } from '../lib/format.js';
import { useLatestLoad, useSocketEvents } from '../lib/live.js';
import { useFacilitySelection } from '../lib/FacilityContext.jsx';
import { useLocale } from '../lib/LocaleContext.jsx';

const ORIGIN_META = {
  MODEL: { label: 'Model prediction', tone: 'success' },
  BASELINE: { label: 'Baseline forecast', tone: 'neutral' },
  SIMULATED: { label: 'Simulated profile', tone: 'warning' },
};

const STATUS_TONE = {
  QUEUED: 'neutral',
  RUNNING: 'warning',
  COMPLETED: 'success',
  FAILED: 'danger',
};

function formatBucketLabel(iso, granularity) {
  const date = new Date(iso);
  if (granularity === 'DAILY') {
    return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
  }
  return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false, timeZone: 'UTC' });
}

export function ForecastingPage({ role, onNotify }) {
  const { t } = useLocale();
  const { facilityId: sharedFacilityId, setFacilityId: setSharedFacilityId } = useFacilitySelection();
  const canRun = role === 'owner' || role === 'manager' || role === 'analyst';

  const [facilityId, setFacilityId] = useState(() => new globalThis.URLSearchParams(window.location.search).get('facilityId') || 'all');
  const [granularity, setGranularity] = useState('TEN_MINUTES');
  const [algorithm, setAlgorithm] = useState('SEASONAL_MOVING_AVG');
  const [data, setData] = useState(null);
  const [selectedRunId, setSelectedRunId] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => { if (sharedFacilityId && !new globalThis.URLSearchParams(window.location.search).has('facilityId')) setFacilityId(sharedFacilityId); }, [sharedFacilityId]);

  const beginForecasts = useLatestLoad();
  const loadForecasts = useCallback(async () => {
    const isCurrent = beginForecasts();
    setError('');
    try {
      const params = new globalThis.URLSearchParams({ facilityId, granularity }).toString();
      const res = await apiRequest(`/forecasting?${params}`);
      if (!isCurrent()) return;
      setData(res);
      setSelectedRunId((prev) => {
        if (prev && res.runs?.some((r) => r.id === prev)) return prev;
        return res.runs?.[0]?.id ?? '';
      });
    } catch (cause) {
      if (isCurrent()) setError(cause.message || 'Unable to load forecasting data.');
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [facilityId, granularity, beginForecasts]);

  useEffect(() => {
    setLoading(true);
    loadForecasts();
  }, [loadForecasts]);

  useSocketEvents({
    'forecast:completed': (event) => {
      onNotify?.(`Forecast completed (${event.origin}): ${event.forecastedTotalKwh} kWh`);
      loadForecasts();
    },
  });

  const activeRun = useMemo(
    () => data?.runs?.find((r) => r.id === selectedRunId) ?? data?.runs?.[0] ?? null,
    [data, selectedRunId]
  );

  // Poll briefly if any visible run is still queued or running
  useEffect(() => {
    const hasPending = data?.runs?.some((r) => r.status === 'QUEUED' || r.status === 'RUNNING');
    if (!hasPending) return undefined;
    const timer = globalThis.setTimeout(() => {
      loadForecasts();
    }, 1500);
    return () => globalThis.clearTimeout(timer);
  }, [data, loadForecasts]);

  async function runForecast() {
    const targetFacilityId = facilityId !== 'all' ? facilityId : data?.facilities?.[0]?.id;
    if (!targetFacilityId) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await apiRequest('/forecasting/run', {
        method: 'POST',
        body: {
          facilityId: targetFacilityId,
          granularity,
          horizonCount: granularity === 'DAILY' ? 14 : granularity === 'TEN_MINUTES' ? 6 : 24,
          algorithm,
        },
      });
      setSelectedRunId(res.run.id);
      onNotify?.('Forecast started.', 'info');
      await loadForecasts();
    } catch (cause) {
      setError(cause.message || 'Unable to queue forecast job.');
    } finally {
      setSubmitting(false);
    }
  }

  async function reconcileRun() {
    if (!activeRun) return;
    setReconciling(true);
    try {
      const res = await apiRequest(`/forecasting/${activeRun.id}/reconcile`, { method: 'POST' });
      onNotify?.(`Reconciled ${res.matchedPoints} point(s) against actual measurements.`);
      await loadForecasts();
    } catch (cause) {
      setError(cause.message || 'Unable to reconcile forecast.');
    } finally {
      setReconciling(false);
    }
  }

  const combinedSeries = useMemo(() => {
    if (!activeRun) return [];
    const history = (activeRun.historicalSeries ?? []).map((h) => ({
      label: formatBucketLabel(h.timestamp, activeRun.granularity),
      actualKwh: h.actualKwh,
      predictedKwh: null,
      confidenceBand: null,
    }));
    const future = (activeRun.points ?? []).map((p) => ({
      label: formatBucketLabel(p.targetAt, activeRun.granularity),
      actualKwh: p.actualKwh ?? null,
      predictedKwh: p.predictedKwh,
      confidenceBand: [p.lowerBoundKwh, p.upperBoundKwh],
      predictedCostUsd: p.predictedCostUsd,
    }));
    return [...history, ...future];
  }, [activeRun]);

  const comparisonSeries = useMemo(() => {
    if (!activeRun) return [];
    const reconciled = (activeRun.points ?? [])
      .filter((p) => p.actualKwh != null)
      .map((p) => ({
        label: formatBucketLabel(p.targetAt, activeRun.granularity),
        actualKwh: p.actualKwh,
        predictedKwh: p.predictedKwh,
      }));
    if (reconciled.length) return reconciled;
    return (activeRun.assumptions?.backtestComparison ?? []).map((b) => ({
      label: formatBucketLabel(b.timestamp, activeRun.granularity),
      actualKwh: b.actualKwh,
      predictedKwh: b.predictedKwh,
    }));
  }, [activeRun]);

  const facilityOptions = [
    { value: 'all', label: 'All facilities' },
    ...(data?.facilities ?? []).map((f) => ({ value: f.id, label: f.name })),
  ];
  const algorithmOptions = (data?.algorithms ?? []).map((a) => ({ value: a.id, label: a.label }));
  const originMeta = ORIGIN_META[activeRun?.origin] ?? ORIGIN_META.BASELINE;

  return (
    <div className="module-page" style={{ display: 'grid', gap: 16 }}>
      <Card style={{ padding: 18 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <div>
            <Badge tone="warning" dot>SAVED HISTORY REQUIRED</Badge>
            <h1 style={{ margin: '6px 0 4px', fontSize: 22 }}>{t('Energy Consumption Forecasting')}</h1>
            <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13 }}>
              {t('Forecasts are trained on the saved history: meter readings where they exist, otherwise estimates modelled from equipment and weather.')}
            </p>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
            <Select
              label="Facility"
              value={facilityId}
              onChange={(e) => { setFacilityId(e.target.value); setSharedFacilityId(e.target.value); }}
              options={facilityOptions}
            />
            <Select
              label={t('Granularity')}
              value={granularity}
              onChange={(e) => setGranularity(e.target.value)}
              options={[
                { value: 'TEN_MINUTES', label: t('Every 10 minutes (next hour)') },
                { value: 'HOURLY', label: 'Hourly (24h)' },
                { value: 'DAILY', label: 'Daily (14d)' },
              ]}
            />
            <Select
              label="Algorithm"
              value={algorithm}
              onChange={(e) => setAlgorithm(e.target.value)}
              options={algorithmOptions.length ? algorithmOptions : [{ value: 'SEASONAL_MOVING_AVG', label: 'Seasonal Moving Average (Baseline)' }]}
            />
            {canRun && (
              <Button variant="primary" disabled={submitting || !data?.facilities?.length} onClick={runForecast}>
                {submitting ? t('Queueing…') : t('Run forecast job')}
              </Button>
            )}
          </div>
        </div>
        {error && <p className="form-error" role="alert" style={{ marginTop: 10 }}>{error}</p>}
      </Card>

      {loading ? (
        <div style={{ display: 'grid', gap: 12 }}>
          <Skeleton className="kpi-skeleton" />
          <Skeleton className="chart-skeleton" />
        </div>
      ) : !activeRun ? (
        <Card style={{ padding: 24 }}>
          <EmptyState
            icon="forecasting"
            title="No forecasts generated yet"
            description="No forecast is available. A new forecast needs enough saved history (metered or modelled) for the selected interval."
            action={canRun && data?.facilities?.length ? <Button variant="primary" onClick={runForecast}>Run first forecast</Button> : null}
          />
        </Card>
      ) : (
        <>
          <Card style={{ padding: 14, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <Badge tone={STATUS_TONE[activeRun.status] ?? 'neutral'}>{activeRun.status}</Badge>
              <Badge tone={originMeta.tone}>{originMeta.label}</Badge>
              <strong style={{ fontSize: 13 }}>{activeRun.facility?.name}</strong>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                {activeRun.algorithm} · {activeRun.granularity} ({activeRun.horizonCount} steps)
              </span>
            </div>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              {activeRun.assumptions?.note && (
                <span style={{ fontSize: 12, color: 'var(--muted)' }}>{activeRun.assumptions.note}</span>
              )}
              {canRun && activeRun.status === 'COMPLETED' && (
                <Button size="sm" variant="secondary" disabled={reconciling} onClick={reconcileRun}>
                  {reconciling ? 'Reconciling…' : 'Reconcile actuals'}
                </Button>
              )}
            </div>
          </Card>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
            <Card style={{ padding: 16 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Forecasted consumption</span>
              <h2 style={{ margin: '6px 0 2px', fontSize: 22 }}>{activeRun.forecastedTotalKwh ?? '—'} kWh</h2>
              <small style={{ color: 'var(--muted)' }}>Over next {activeRun.granularity === 'TEN_MINUTES' ? `${activeRun.horizonCount * 10} minutes` : `${activeRun.horizonCount} ${activeRun.granularity === 'DAILY' ? 'days' : 'hours'}`}</small>
            </Card>
            <Card style={{ padding: 16 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Forecasted peak demand</span>
              <h2 style={{ margin: '6px 0 2px', fontSize: 22 }}>{activeRun.forecastedPeakKw ?? '—'} kW</h2>
              <small style={{ color: 'var(--muted)' }}>Maximum predicted interval load</small>
            </Card>
            <Card style={{ padding: 16 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Forecasted energy cost</span>
              <h2 style={{ margin: '6px 0 2px', fontSize: 22 }}>{activeRun.forecastedCostUsd == null ? '—' : money(activeRun.forecastedCostUsd)}</h2>
              <small style={{ color: 'var(--muted)' }}>
                {activeRun.assumptions?.tariffRateUsdPerKwh == null ? 'Rate not recorded' : `At $${activeRun.assumptions.tariffRateUsdPerKwh}/kWh ${activeRun.assumptions.tariffIsDefault ? '(app default, this facility’s tariff has no price)' : 'average tariff'}`}{activeRun.assumptions?.purchasedSharePct != null && ` · ${activeRun.assumptions.purchasedSharePct}% of energy is bought`}
              </small>
            </Card>
            <Card style={{ padding: 16 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Forecasting error (MAPE / MAE)</span>
              <h2 style={{ margin: '6px 0 2px', fontSize: 22 }}>
                {activeRun.mapePct != null ? `${activeRun.mapePct}%` : 'N/A'}
              </h2>
              <small style={{ color: 'var(--muted)' }}>
                {activeRun.maeKwh != null ? `MAE: ${activeRun.maeKwh} kWh · RMSE: ${activeRun.rmseKwh} kWh` : 'Needs >= 6 historical buckets or reconciled actuals'}
              </small>
            </Card>
          </div>

          <Card style={{ padding: 18 }}>
            <h3 style={{ margin: '0 0 12px' }}>Historical vs Predicted Consumption & Confidence Interval</h3>
            <div style={{ width: '100%', height: 320 }}>
              <ResponsiveContainer>
                <ComposedChart data={combinedSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5ece4" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} unit=" kWh" />
                  <Tooltip />
                  <Legend />
                  <Area
                    type="monotone"
                    dataKey="confidenceBand"
                    name="Confidence interval"
                    stroke="none"
                    fill="#86efac"
                    fillOpacity={0.32}
                  />
                  <Line
                    type="monotone"
                    dataKey="actualKwh"
                    name="Historical actual (kWh)"
                    stroke="#1e293b"
                    strokeWidth={2}
                    dot={false}
                    connectNulls={false}
                  />
                  <Line
                    type="monotone"
                    dataKey="predictedKwh"
                    name="Predicted (kWh)"
                    stroke="#16a34a"
                    strokeWidth={2.5}
                    strokeDasharray="5 4"
                    dot={{ r: 2 }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 14 }}>
            <Card style={{ padding: 18 }}>
              <h3 style={{ margin: '0 0 12px' }}>Actual vs Predicted Comparison</h3>
              {comparisonSeries.length ? (
                <div style={{ width: '100%', height: 240 }}>
                  <ResponsiveContainer>
                    <BarChart data={comparisonSeries}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e5ece4" />
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="actualKwh" name="Actual (kWh)" fill="#334155" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="predictedKwh" name="Predicted (kWh)" fill="#22c55e" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <EmptyState
                  icon="forecasting"
                  title="No overlapping actuals yet"
                  description="Record measurements or run with at least 6 historical buckets to view backtest accuracy."
                />
              )}
            </Card>

            <Card style={{ padding: 18 }}>
              <h3 style={{ margin: '0 0 12px' }}>Recent Forecast Jobs</h3>
              <DataTable
                columns={[
                  { key: 'facility', label: 'Facility', render: (r) => r.facility?.name ?? '—' },
                  {
                    key: 'origin',
                    label: 'Origin',
                    render: (r) => {
                      const meta = ORIGIN_META[r.origin] ?? ORIGIN_META.BASELINE;
                      return <Badge tone={meta.tone}>{r.origin}</Badge>;
                    },
                  },
                  {
                    key: 'status',
                    label: 'Status',
                    render: (r) => <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>{r.status}</Badge>,
                  },
                  { key: 'total', label: 'Total', render: (r) => (r.forecastedTotalKwh != null ? `${r.forecastedTotalKwh} kWh` : '—') },
                  {
                    key: 'action',
                    label: '',
                    render: (r) => (
                      <Button size="sm" variant={r.id === activeRun.id ? 'primary' : 'plain'} onClick={() => setSelectedRunId(r.id)}>
                        {r.id === activeRun.id ? 'Viewing' : 'View'}
                      </Button>
                    ),
                  },
                ]}
                rows={data?.runs ?? []}
              />
            </Card>
          </div>
        </>
      )}
    </div>
  );
}
