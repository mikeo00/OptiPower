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
  EmptyState,
  Modal,
  Select,
  Skeleton,
  TextInput,
} from '../components/ui/index.jsx';
import { apiRequest } from '../lib/api.js';
import { money } from '../lib/format.js';
import { useLatestLoad, useSocketEvents } from '../lib/live.js';
import { useFacilitySelection } from '../lib/FacilityContext.jsx';
import { useLocale } from '../lib/LocaleContext.jsx';

const OBJECTIVE_OPTIONS = [
  { value: 'BALANCED', label: 'Balanced (Cost + Peak + Renewables)' },
  { value: 'MINIMIZE_COST', label: 'Minimize Energy Cost' },
  { value: 'PEAK_SHAVING', label: 'Peak Demand Shaving' },
  { value: 'MAXIMIZE_RENEWABLES', label: 'Maximize Renewable Utilization' },
];

const STATUS_TONE = {
  QUEUED: 'neutral',
  RUNNING: 'warning',
  COMPLETED: 'success',
  FAILED: 'danger',
  PENDING: 'warning',
  APPROVED: 'success',
  REJECTED: 'danger',
  AWAITING_REVIEW: 'warning',
  NEEDS_WORK: 'danger',
};

const STATUS_LABEL = {
  PENDING: 'TO DO',
  AWAITING_REVIEW: 'WAITING FOR MANAGER',
  NEEDS_WORK: 'CHANGES REQUESTED',
  COMPLETED: 'APPROVED',
};

const DEFAULT_CONFIG = {
  name: '24h Dispatch Optimization',
  objective: 'BALANCED',
  offPeakRate: '',
  shoulderRate: '',
  peakRate: '',
  peakStartHour: '16',
  peakEndHour: '21',
  maxGridImportKw: '',
  minBatterySocPct: '15',
  maxBatterySocPct: '95',
  allowGenerator: true,
  generatorCostPerKwh: '',
};

export function OptimizationPage({ role, onNotify }) {
  const { t } = useLocale();
  const { facilityId: sharedFacilityId, setFacilityId: setSharedFacilityId } = useFacilitySelection();
  const canManage = role === 'owner' || role === 'manager';
  const canRun = canManage || role === 'analyst';
  const isTechnician = role === 'technician';

  const [facilityId, setFacilityId] = useState(() => new globalThis.URLSearchParams(window.location.search).get('facilityId') || 'all');
  const [data, setData] = useState(null);
  const [selectedRunId, setSelectedRunId] = useState('');
  const [compareRunId, setCompareRunId] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [reviewingId, setReviewingId] = useState('');
  const [reviewTarget, setReviewTarget] = useState(null);
  const [reviewNote, setReviewNote] = useState('');
  const [configOpen, setConfigOpen] = useState(false);
  const [config, setConfig] = useState(DEFAULT_CONFIG);
  const [error, setError] = useState('');

  useEffect(() => { if (sharedFacilityId && !new globalThis.URLSearchParams(window.location.search).has('facilityId')) setFacilityId(sharedFacilityId); }, [sharedFacilityId]);

  const beginOptimization = useLatestLoad();
  const loadOptimization = useCallback(async () => {
    const isCurrent = beginOptimization();
    setError('');
    try {
      const params = new globalThis.URLSearchParams({ facilityId }).toString();
      const res = await apiRequest(`/optimization?${params}`);
      if (!isCurrent()) return;
      setData(res);
      setSelectedRunId((prev) => {
        if (prev && res.runs?.some((r) => r.id === prev)) return prev;
        return res.runs?.[0]?.id ?? '';
      });
    } catch (cause) {
      if (isCurrent()) setError(cause.message || 'Unable to load optimization runs.');
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [facilityId, beginOptimization]);

  useEffect(() => {
    setLoading(true);
    loadOptimization();
  }, [loadOptimization]);

  useSocketEvents({
    'optimization:completed': (event) => {
      onNotify?.(event.estimatedSavingsUsd == null ? 'Optimization completed.' : `Optimization completed: ${money(event.estimatedSavingsUsd)}/day estimated savings.`);
      loadOptimization();
    },
  });

  useEffect(() => {
    const hasPending = data?.runs?.some((r) => r.status === 'QUEUED' || r.status === 'RUNNING');
    if (!hasPending) return undefined;
    const timer = globalThis.setTimeout(() => loadOptimization(), 1500);
    return () => globalThis.clearTimeout(timer);
  }, [data, loadOptimization]);

  const activeRun = useMemo(
    () => data?.runs?.find((r) => r.id === selectedRunId) ?? data?.runs?.[0] ?? null,
    [data, selectedRunId]
  );

  const compareRun = useMemo(
    () => data?.runs?.find((r) => r.id === compareRunId && r.id !== activeRun?.id) ?? null,
    [data, compareRunId, activeRun]
  );

  async function triggerOptimization(event) {
    event?.preventDefault();
    const targetFacilityId = facilityId !== 'all'
      ? facilityId
      : data?.facilities?.find((facility) => facility.canOptimize)?.id;
    if (!targetFacilityId) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await apiRequest('/optimization/run', {
        method: 'POST',
        body: {
          facilityId: targetFacilityId,
          name: config.name,
          objective: config.objective,
          offPeakRate: config.offPeakRate === '' ? undefined : Number(config.offPeakRate),
          shoulderRate: config.shoulderRate === '' ? undefined : Number(config.shoulderRate),
          peakRate: config.peakRate === '' ? undefined : Number(config.peakRate),
          peakStartHour: Number(config.peakStartHour),
          peakEndHour: Number(config.peakEndHour),
          maxGridImportKw: config.maxGridImportKw === '' ? undefined : Number(config.maxGridImportKw),
          minBatterySocPct: Number(config.minBatterySocPct),
          maxBatterySocPct: Number(config.maxBatterySocPct),
          allowGenerator: config.allowGenerator,
          generatorCostPerKwh: config.generatorCostPerKwh === '' ? undefined : Number(config.generatorCostPerKwh),
        },
      });
      setSelectedRunId(res.run.id);
      setConfigOpen(false);
      onNotify?.('Optimization started.', 'info');
      await loadOptimization();
    } catch (cause) {
      setError(cause.message || 'Unable to queue optimization job.');
    } finally {
      setSubmitting(false);
    }
  }

  function openReview(recommendationId, status) {
    setReviewNote('');
    setReviewTarget({ recommendationId, status });
  }

  async function reviewRecommendation(event) {
    event.preventDefault();
    if (!reviewTarget) return;
    const { recommendationId, status } = reviewTarget;
    setReviewingId(recommendationId);
    try {
      await apiRequest(`/optimization/recommendations/${recommendationId}`, {
        method: 'PATCH',
        body: { status, reviewNote: reviewNote.trim() },
      });
      const message = status === 'AWAITING_REVIEW'
        ? 'Work submitted for manager review.'
        : status === 'COMPLETED'
          ? 'Work approved.'
          : status === 'NEEDS_WORK'
            ? 'Work returned to the technician.'
            : 'Recommendation dismissed.';
      onNotify?.(message);
      setReviewTarget(null);
      await loadOptimization();
    } catch (cause) {
      setError(cause.message || 'Unable to update recommendation status.');
    } finally {
      setReviewingId('');
    }
  }

  const facilityOptions = [
    { value: 'all', label: 'All facilities' },
    ...(data?.facilities ?? []).map((f) => ({ value: f.id, label: f.canOptimize ? f.name : `${f.name} · unavailable` })),
  ];
  const selectedFacility = facilityId === 'all'
    ? null
    : data?.facilities?.find((facility) => facility.id === facilityId);
  const hasOptimizableFacility = (data?.facilities ?? []).some((facility) => facility.canOptimize);
  const optimizerFacility = selectedFacility?.canOptimize
    ? selectedFacility
    : data?.facilities?.find((facility) => facility.canOptimize);
  const optimizerAssetTypes = new Set(optimizerFacility?.optimizationAssetTypes ?? []);
  const hasGridAsset = optimizerAssetTypes.has('GRID_CONNECTION');
  const hasBatteryAsset = optimizerAssetTypes.has('BATTERY_STORAGE');
  const hasGeneratorAsset = optimizerAssetTypes.has('DIESEL_GENERATOR') || optimizerAssetTypes.has('NATURAL_GAS_GENERATOR');

  const runOptions = (data?.runs ?? []).map((r) => ({
    value: r.id,
    label: `${r.name} · ${r.facility?.name ?? ''} (${r.objective})`,
  }));

  const schedule = Array.isArray(activeRun?.schedule) ? activeRun.schedule : [];

  return (
    <div className="module-page" style={{ display: 'grid', gap: 16 }}>
      <Card style={{ padding: 18 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <div>
            <Badge tone="warning" dot>ADVISORY SCENARIO ESTIMATES</Badge>
            <h1 style={{ margin: '6px 0 4px', fontSize: 22 }}>{t('Dispatch Scenario Analysis')}</h1>
            <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13 }}>
              Builds an estimate-only 24-hour plan from saved usage and the assets this facility actually has. It never switches equipment. With no grid connection, it will not suggest a grid limit.
            </p>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'flex-end' }}>
            <Select
              label="Facility"
              value={facilityId}
              onChange={(e) => { setFacilityId(e.target.value); setSharedFacilityId(e.target.value); }}
              options={facilityOptions}
            />
            {runOptions.length > 0 && (
              <Select
                label="Scenario run"
                value={activeRun?.id ?? ''}
                onChange={(e) => setSelectedRunId(e.target.value)}
                options={runOptions}
              />
            )}
            {canRun && (
              <>
                <Button variant="secondary" disabled={!hasOptimizableFacility || selectedFacility?.canOptimize === false} onClick={() => setConfigOpen(true)}>
                  Configure tariffs & constraints
                </Button>
                <Button variant="primary" disabled={submitting || !hasOptimizableFacility || selectedFacility?.canOptimize === false} onClick={() => triggerOptimization()}>
                  {submitting ? 'Queueing…' : 'Run optimization'}
                </Button>
              </>
            )}
          </div>
        </div>
        {error && <p className="form-error" role="alert" style={{ marginTop: 10 }}>{error}</p>}
        {selectedFacility?.canOptimize === false && (
          <p role="status" style={{ margin: '12px 0 0', padding: 12, borderRadius: 8, background: '#f4f6f2', color: 'var(--muted)' }}>
            {selectedFacility.optimizationReason} The provider manages its shared power assets.
          </p>
        )}
        {facilityId === 'all' && !hasOptimizableFacility && (data?.facilities?.length ?? 0) > 0 && (
          <p role="status" style={{ margin: '12px 0 0', padding: 12, borderRadius: 8, background: '#f4f6f2', color: 'var(--muted)' }}>
            {data.facilities[0].optimizationReason} The provider should run optimization for its shared supply assets.
          </p>
        )}
      </Card>

      {loading ? (
        <div style={{ display: 'grid', gap: 12 }}>
          <Skeleton className="kpi-skeleton" />
          <Skeleton className="chart-skeleton" />
        </div>
      ) : !activeRun ? (
        <Card style={{ padding: 24 }}>
          <EmptyState
            icon="optimization"
            title="No optimization scenarios yet"
            description="A run needs at least 12 saved meter samples from the last 7 days or a completed hourly forecast. Samples are labelled with their source so modeled readings are not confused with physical meter readings."
            action={canRun && hasOptimizableFacility && selectedFacility?.canOptimize !== false ? <Button variant="primary" onClick={() => setConfigOpen(true)}>Configure & run optimization</Button> : null}
          />
        </Card>
      ) : (
        <>
          <Card style={{ padding: 14, display: 'flex', flexWrap: 'wrap', gap: 10, alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
              <Badge tone={STATUS_TONE[activeRun.status] ?? 'neutral'}>{activeRun.status}</Badge>
              <Badge tone="neutral">{activeRun.objective}</Badge>
              {activeRun.assumptions?.simulationMode && <Badge tone="amber">SIMULATION SANDBOX · NOT OPERATIONAL</Badge>}
              <strong>{activeRun.facility?.name}</strong>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                Demand pattern: {String(activeRun.assumptions?.demandSource ?? '').startsWith('LATEST_FORECAST') ? 'saved hourly forecast' : 'saved meter samples'} ({(activeRun.assumptions?.measurementSources ?? []).join(', ') || 'unknown source'}) · Sources: {(activeRun.assumptions?.availableAssetTypes ?? []).join(', ') || 'none'} · Grid: {activeRun.assumptions?.gridAvailable ? `${activeRun.assumptions.gridImportLimitKw} kW limit` : 'not configured'}
              </span>
            </div>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>
              {activeRun.assumptions?.safetyNotice ?? 'Advisory schedule only — equipment is never controlled automatically.'}
            </span>
          </Card>
          {activeRun.status === 'FAILED' && activeRun.errorMessage && <Card className="dashboard-error-card" role="alert"><strong>Scenario could not be calculated:</strong> {activeRun.errorMessage}</Card>}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
            <Card style={{ padding: 16 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Scenario cost: baseline vs optimized</span>
              <h2 style={{ margin: '6px 0 2px', fontSize: 22 }}>
                {activeRun.optimizedCostUsd == null ? '—' : money(activeRun.optimizedCostUsd)} <small style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)' }}>/ {activeRun.baselineCostUsd == null ? '—' : `$${activeRun.baselineCostUsd}`}</small>
              </h2>
              <small style={{ color: 'var(--muted)' }}>24-hour estimate using this scenario's rates</small>
            </Card>
            <Card style={{ padding: 16 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Expected daily savings</span>
              <h2 style={{ margin: '6px 0 2px', fontSize: 22, color: '#15803d' }}>
                {activeRun.estimatedSavingsUsd == null ? 'Unavailable' : `${money(activeRun.estimatedSavingsUsd)} (${activeRun.estimatedSavingsPct ?? 0}%)`}
              </h2>
              <small style={{ color: 'var(--muted)' }}>{activeRun.estimatedSavingsUsd == null ? 'Enter real tariff rates and generator cost to calculate money.' : 'Estimated difference, not a guaranteed bill saving'}</small>
            </Card>
            <Card style={{ padding: 16 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Grid peak reduction</span>
              {activeRun.assumptions?.gridAvailable ? <><h2 style={{ margin: '6px 0 2px', fontSize: 22 }}>{activeRun.peakReductionKw ?? 0} kW</h2><small style={{ color: 'var(--muted)' }}>{activeRun.baselinePeakKw ?? '—'} kW → {activeRun.optimizedPeakKw ?? '—'} kW</small></> : <><h2 style={{ margin: '6px 0 2px', fontSize: 18 }}>No grid connection</h2><small style={{ color: 'var(--muted)' }}>Grid peak reduction does not apply.</small></>}
            </Card>
            <Card style={{ padding: 16 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Renewable utilization</span>
              <h2 style={{ margin: '6px 0 2px', fontSize: 22 }}>
                {activeRun.renewableUtilizationPct ?? 0}%
              </h2>
              <small style={{ color: 'var(--muted)' }}>Share of demand served by on-site solar</small>
            </Card>
            <Card style={{ padding: 16 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Estimated unmet demand</span>
              <h2 style={{ margin: '6px 0 2px', fontSize: 22 }}>{Number(activeRun.assumptions?.optimizedUnservedKwh ?? 0).toFixed(1)} kWh</h2>
              <small style={{ color: 'var(--muted)' }}>Load available sources cannot serve in this scenario</small>
            </Card>
          </div>

          <Card style={{ padding: 18 }}>
            <h3 style={{ margin: '0 0 12px' }}>Recommended 24h Operating Schedule (kW)</h3>
            <div style={{ width: '100%', height: 320 }}>
              <ResponsiveContainer>
                <ComposedChart data={schedule}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5ece4" />
                  <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                  <YAxis tick={{ fontSize: 11 }} unit=" kW" />
                  <Tooltip />
                  <Legend />
                  <Area type="monotone" dataKey="solarKw" name="Solar (kW)" fill="#fde68a" stroke="#d97706" fillOpacity={0.5} />
                  <Bar dataKey="optimizedGridKw" name="Optimized Grid Import (kW)" fill="#16a34a" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="generatorKw" name="Generator (kW)" fill="#64748b" radius={[3, 3, 0, 0]} />
                  <Line type="monotone" dataKey="demandKw" name="Facility Demand (kW)" stroke="#0f172a" strokeWidth={2} dot={false} />
                  <Line type="monotone" dataKey="unservedKw" name="Unserved Load (kW)" stroke="#dc2626" strokeWidth={2} dot={false} />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 14 }}>
            {Number(activeRun.assumptions?.batteryPowerKw ?? 0) > 0 && <Card style={{ padding: 18 }}>
              <h3 style={{ margin: '0 0 12px' }}>Battery Charging Schedule & State of Charge</h3>
              <div style={{ width: '100%', height: 250 }}>
                <ResponsiveContainer>
                  <ComposedChart data={schedule}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5ece4" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                    <YAxis yAxisId="kw" tick={{ fontSize: 11 }} unit=" kW" />
                    <YAxis yAxisId="soc" orientation="right" domain={[0, 100]} tick={{ fontSize: 11 }} unit="%" />
                    <Tooltip />
                    <Legend />
                    <Bar yAxisId="kw" dataKey="batteryActionKw" name="Charge (+) / Discharge (-) kW" fill="#0d9488" radius={[3, 3, 0, 0]} />
                    <Line yAxisId="soc" type="monotone" dataKey="batterySocPct" name="Battery SoC (%)" stroke="#15803d" strokeWidth={2.5} dot={false} />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </Card>}

            <Card style={{ padding: 18 }}>
              <h3 style={{ margin: '0 0 12px' }}>Baseline vs Optimized Hourly Scenario Cost ($)</h3>
              <div style={{ width: '100%', height: 250 }}>
                <ResponsiveContainer>
                  <BarChart data={schedule}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5ece4" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} unit="$" />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="baselineCostUsd" name="Baseline Cost ($)" fill="#94a3b8" radius={[3, 3, 0, 0]} />
                    <Bar dataKey="optimizedCostUsd" name="Optimized Cost ($)" fill="#16a34a" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          {data?.runs?.length > 1 && (
            <Card style={{ padding: 18 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <h3 style={{ margin: 0 }}>Scenario Comparison</h3>
                <Select
                  label="Compare with"
                  value={compareRunId}
                  onChange={(e) => setCompareRunId(e.target.value)}
                  options={[
                    { value: '', label: 'Select another scenario…' },
                    ...data.runs
                      .filter((r) => r.id !== activeRun.id)
                      .map((r) => ({ value: r.id, label: `${r.name} (${r.objective})` })),
                  ]}
                />
              </div>
              {compareRun ? (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
                  <div><small style={{ color: 'var(--muted)' }}>Scenario A ({activeRun.objective})</small><p style={{ margin: '4px 0', fontWeight: 700 }}>{money(activeRun.optimizedCostUsd)} · Save {money(activeRun.estimatedSavingsUsd)}</p></div>
                  <div><small style={{ color: 'var(--muted)' }}>Scenario B ({compareRun.objective})</small><p style={{ margin: '4px 0', fontWeight: 700 }}>{money(compareRun.optimizedCostUsd)} · Save {money(compareRun.estimatedSavingsUsd)}</p></div>
                  <div><small style={{ color: 'var(--muted)' }}>Peak Demand (A vs B)</small><p style={{ margin: '4px 0', fontWeight: 700 }}>{activeRun.optimizedPeakKw} kW vs {compareRun.optimizedPeakKw} kW</p></div>
                  <div><small style={{ color: 'var(--muted)' }}>Renewables (A vs B)</small><p style={{ margin: '4px 0', fontWeight: 700 }}>{activeRun.renewableUtilizationPct}% vs {compareRun.renewableUtilizationPct}%</p></div>
                </div>
              ) : (
                <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>Select a second optimization run above to compare cost, peak demand, and renewable utilization side by side.</p>
              )}
            </Card>
          )}

          <Card style={{ padding: 18 }}>
            <h3 style={{ margin: '0 0 12px' }}>Explainable Recommendations</h3>
            <div style={{ display: 'grid', gap: 10 }}>
              {(activeRun.recommendations ?? []).length === 0 && (
                <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13 }}>
                  No useful action was found for the assets and data in this run. Optimization did not change any equipment.
                </p>
              )}
              {(activeRun.recommendations ?? []).map((rec) => (
                <div
                  key={rec.id}
                  style={{
                    border: '1px solid #e4ebe2',
                    borderRadius: 10,
                    padding: 14,
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: 12,
                    alignItems: 'center',
                    justifyContent: 'space-between',
                  }}
                >
                  <div style={{ flex: '1 1 420px', display: 'grid', gap: 4 }}>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                      <Badge tone={STATUS_TONE[rec.status] ?? 'neutral'}>{STATUS_LABEL[rec.status] ?? rec.status}</Badge>
                      <Badge tone="muted">{rec.category}</Badge>
                      <strong style={{ fontSize: 14 }}>{rec.title}</strong>
                    </div>
                    <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>{rec.rationale}</p>
                    {rec.estimatedSavingsUsd > 0 && <strong style={{ fontSize: 13, color: 'var(--success, #15803d)' }}>{`Worth about ${money(rec.estimatedSavingsUsd)} a day`}</strong>}
                    <small style={{ color: 'var(--muted)' }}>
                      {rec.status === 'AWAITING_REVIEW'
                        ? 'A technician says this work is done. An owner or manager must inspect it before approving.'
                        : rec.status === 'COMPLETED'
                          ? 'An owner or manager approved the completed work.'
                          : rec.status === 'NEEDS_WORK'
                            ? 'The manager asked for more work. See the review note and submit again when fixed.'
                            : rec.category.startsWith('UPGRADE_') ? 'This is an investment idea. Compare its daily value with a supplier quote before deciding. Ideas are calculated one by one, so their values do not add up.'
                            : 'A technician should carry out this suggestion outside the website, then submit a short work summary. Running optimization never applies it.'}
                      {rec.workSummary ? ` Technician report: ${rec.workSummary}.` : ''}
                      {rec.reviewNote ? ` Manager note: ${rec.reviewNote}.` : ''} {rec.reviewedBy ? `Updated by ${rec.reviewedBy.fullName}.` : ''}
                    </small>
                  </div>
                  {isTechnician && activeRun.canSubmitWork && ['PENDING', 'NEEDS_WORK'].includes(rec.status) && (
                    <Button size="sm" variant="primary" disabled={reviewingId === rec.id} onClick={() => openReview(rec.id, 'AWAITING_REVIEW')}>
                      Submit work for review
                    </Button>
                  )}
                  {canManage && rec.status === 'AWAITING_REVIEW' && (
                    <div style={{ display: 'flex', gap: 8 }}>
                      <Button
                        size="sm"
                        variant="primary"
                        disabled={reviewingId === rec.id}
                        onClick={() => openReview(rec.id, 'COMPLETED')}
                      >
                        Approve work
                      </Button>
                      <Button
                        size="sm"
                        variant="plain"
                        disabled={reviewingId === rec.id}
                        onClick={() => openReview(rec.id, 'NEEDS_WORK')}
                      >
                        Send back
                      </Button>
                    </div>
                  )}
                  {canManage && ['PENDING', 'NEEDS_WORK'].includes(rec.status) && (
                    <Button size="sm" variant="plain" disabled={reviewingId === rec.id} onClick={() => openReview(rec.id, 'REJECTED')}>
                      Dismiss suggestion
                    </Button>
                  )}
                </div>
              ))}
            </div>
          </Card>
        </>
      )}

      <Modal error={error}
        open={configOpen}
        title="Configure Optimization Scenario"
        description="Only settings for the selected facility’s assets are shown. These values change the estimate, not the equipment."
        onClose={() => setConfigOpen(false)}
      >
        <form onSubmit={triggerOptimization} style={{ display: 'grid', gap: 12 }}>
          <TextInput
            label="Scenario name"
            required
            value={config.name}
            onChange={(e) => setConfig({ ...config, name: e.target.value })}
          />
          <Select
            label="Optimization objective"
            value={config.objective}
            onChange={(e) => setConfig({ ...config, objective: e.target.value })}
            options={OBJECTIVE_OPTIONS}
          />
          {hasGridAsset && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            <TextInput label="Off-peak ($/kWh)" type="number" step="0.01" min="0.01" value={config.offPeakRate} onChange={(e) => setConfig({ ...config, offPeakRate: e.target.value })} />
            <TextInput label="Shoulder ($/kWh)" type="number" step="0.01" min="0.01" value={config.shoulderRate} onChange={(e) => setConfig({ ...config, shoulderRate: e.target.value })} />
            <TextInput label="Peak ($/kWh)" type="number" step="0.01" min="0.01" value={config.peakRate} onChange={(e) => setConfig({ ...config, peakRate: e.target.value })} />
          </div>}
          {hasGridAsset && <small style={{ color: 'var(--muted)' }}>Leave these blank if you do not have the provider tariff or bill. Without rates, the optimizer will omit cost and price-based savings.</small>}
          {hasGridAsset && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
            <TextInput label="Peak start hour (0-23)" type="number" min="0" max="23" value={config.peakStartHour} onChange={(e) => setConfig({ ...config, peakStartHour: e.target.value })} />
            <TextInput label="Peak end hour (0-23)" type="number" min="0" max="23" value={config.peakEndHour} onChange={(e) => setConfig({ ...config, peakEndHour: e.target.value })} />
          </div>}
          {hasGridAsset && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            <TextInput label="Max grid import (kW, optional)" type="number" min="10" value={config.maxGridImportKw} onChange={(e) => setConfig({ ...config, maxGridImportKw: e.target.value })} />
          </div>}
          {hasBatteryAsset && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
            <TextInput label="Min battery SoC (%)" type="number" min="5" max="80" value={config.minBatterySocPct} onChange={(e) => setConfig({ ...config, minBatterySocPct: e.target.value })} />
            <TextInput label="Max battery SoC (%)" type="number" min="20" max="100" value={config.maxBatterySocPct} onChange={(e) => setConfig({ ...config, maxBatterySocPct: e.target.value })} />
          </div>}
          {hasGeneratorAsset && <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, alignItems: 'end' }}>
            <div><TextInput label="Generator cost ($/kWh)" type="number" step="0.01" min="0.01" value={config.generatorCostPerKwh} onChange={(e) => setConfig({ ...config, generatorCostPerKwh: e.target.value })} /><small style={{ color: 'var(--muted)' }}>Leave blank if you do not know fuel and maintenance cost. Cost savings will then be hidden.</small></div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, paddingBottom: 8 }}>
              <input
                type="checkbox"
                checked={config.allowGenerator}
                onChange={(e) => setConfig({ ...config, allowGenerator: e.target.checked })}
              />
              Allow backup generator dispatch
            </label>
          </div>}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
            <Button variant="secondary" onClick={() => setConfigOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={submitting}>
              {submitting ? 'Queueing…' : 'Run optimization'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal error={error}
        open={Boolean(reviewTarget)}
        title={reviewTarget?.status === 'AWAITING_REVIEW'
          ? 'Submit completed work'
          : reviewTarget?.status === 'COMPLETED'
            ? 'Approve completed work'
            : reviewTarget?.status === 'NEEDS_WORK'
              ? 'Send work back to technician'
              : 'Dismiss suggestion'}
        description={reviewTarget?.status === 'AWAITING_REVIEW'
          ? 'Describe what you changed and how you checked it. The manager will review this note before approving.'
          : reviewTarget?.status === 'COMPLETED'
            ? 'Approve only after you have checked that the technician completed the work correctly.'
            : reviewTarget?.status === 'NEEDS_WORK'
              ? 'Explain what is missing or incorrect so the technician knows what to fix.'
              : 'This will close the suggestion without claiming that the work was completed.'}
        onClose={() => setReviewTarget(null)}
      >
        <form onSubmit={reviewRecommendation} style={{ display: 'grid', gap: 12 }}>
          <label style={{ display: 'grid', gap: 6, fontSize: 13, color: 'var(--muted)' }}>
            {reviewTarget?.status === 'AWAITING_REVIEW' ? 'Work summary and check performed' : reviewTarget?.status === 'NEEDS_WORK' ? 'What needs to be fixed' : 'Review note (optional)'}
            <textarea
              value={reviewNote}
              onChange={(event) => setReviewNote(event.target.value)}
              maxLength={400}
              required={['AWAITING_REVIEW', 'NEEDS_WORK'].includes(reviewTarget?.status)}
              rows={4}
              style={{ width: '100%', padding: 10, border: '1px solid var(--border, #d8e2d5)', borderRadius: 8, font: 'inherit', resize: 'vertical' }}
            />
          </label>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="secondary" onClick={() => setReviewTarget(null)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={Boolean(reviewingId) || (['AWAITING_REVIEW', 'NEEDS_WORK'].includes(reviewTarget?.status) && reviewNote.trim().length < 3)}>
              {reviewTarget?.status === 'AWAITING_REVIEW' ? 'Send to manager' : reviewTarget?.status === 'COMPLETED' ? 'Approve' : reviewTarget?.status === 'NEEDS_WORK' ? 'Send back' : 'Dismiss suggestion'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
