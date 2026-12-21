import { useCallback, useEffect, useMemo, useState } from 'react';
import { io } from 'socket.io-client';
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
};

const DEFAULT_CONFIG = {
  name: '24h Dispatch Optimization',
  objective: 'BALANCED',
  offPeakRate: '0.09',
  shoulderRate: '0.15',
  peakRate: '0.26',
  peakStartHour: '16',
  peakEndHour: '21',
  maxGridImportKw: '220',
  minBatterySocPct: '15',
  maxBatterySocPct: '95',
  allowGenerator: true,
  generatorCostPerKwh: '0.32',
};

export function OptimizationPage({ role, onNotify }) {
  const { t } = useLocale();
  const { facilityId: sharedFacilityId, setFacilityId: setSharedFacilityId } = useFacilitySelection();
  const canManage = role === 'owner' || role === 'manager';

  const [facilityId, setFacilityId] = useState(() => new globalThis.URLSearchParams(window.location.search).get('facilityId') || 'all');
  const [data, setData] = useState(null);
  const [selectedRunId, setSelectedRunId] = useState('');
  const [compareRunId, setCompareRunId] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [reviewingId, setReviewingId] = useState('');
  const [configOpen, setConfigOpen] = useState(false);
  const [config, setConfig] = useState(DEFAULT_CONFIG);
  const [error, setError] = useState('');

  useEffect(() => { if (sharedFacilityId && !new globalThis.URLSearchParams(window.location.search).has('facilityId')) setFacilityId(sharedFacilityId); }, [sharedFacilityId]);

  const loadOptimization = useCallback(async () => {
    setError('');
    try {
      const params = new globalThis.URLSearchParams({ facilityId }).toString();
      const res = await apiRequest(`/optimization?${params}`);
      setData(res);
      setSelectedRunId((prev) => {
        if (prev && res.runs?.some((r) => r.id === prev)) return prev;
        return res.runs?.[0]?.id ?? '';
      });
    } catch (cause) {
      setError(cause.message || 'Unable to load optimization runs.');
    } finally {
      setLoading(false);
    }
  }, [facilityId]);

  useEffect(() => {
    setLoading(true);
    loadOptimization();
  }, [loadOptimization]);

  useEffect(() => {
    const socket = io({
      withCredentials: true,
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1500,
    });
    socket.on('optimization:completed', (event) => {
      onNotify?.(`Optimization completed: $${event.estimatedSavingsUsd}/day estimated savings.`);
      loadOptimization();
    });
    return () => socket.disconnect();
  }, [loadOptimization, onNotify]);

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
    const targetFacilityId = facilityId !== 'all' ? facilityId : data?.facilities?.[0]?.id;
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
          offPeakRate: Number(config.offPeakRate),
          shoulderRate: Number(config.shoulderRate),
          peakRate: Number(config.peakRate),
          peakStartHour: Number(config.peakStartHour),
          peakEndHour: Number(config.peakEndHour),
          maxGridImportKw: Number(config.maxGridImportKw),
          minBatterySocPct: Number(config.minBatterySocPct),
          maxBatterySocPct: Number(config.maxBatterySocPct),
          allowGenerator: config.allowGenerator,
          generatorCostPerKwh: Number(config.generatorCostPerKwh),
        },
      });
      setSelectedRunId(res.run.id);
      setConfigOpen(false);
      onNotify?.(`Optimization job queued (${res.queue.transport}).`);
      await loadOptimization();
    } catch (cause) {
      setError(cause.message || 'Unable to queue optimization job.');
    } finally {
      setSubmitting(false);
    }
  }

  async function reviewRecommendation(recommendationId, status) {
    setReviewingId(recommendationId);
    try {
      await apiRequest(`/optimization/recommendations/${recommendationId}`, {
        method: 'PATCH',
        body: { status },
      });
      onNotify?.(`Recommendation ${status.toLowerCase()}.`);
      await loadOptimization();
    } catch (cause) {
      setError(cause.message || 'Unable to update recommendation status.');
    } finally {
      setReviewingId('');
    }
  }

  const facilityOptions = [
    { value: 'all', label: 'All facilities' },
    ...(data?.facilities ?? []).map((f) => ({ value: f.id, label: f.name })),
  ];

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
              Compares a rule-based 24-hour dispatch scenario with the measured baseline. Results are estimates and never control equipment.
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
            {canManage && (
              <>
                <Button variant="secondary" onClick={() => setConfigOpen(true)}>
                  Configure tariffs & constraints
                </Button>
                <Button variant="primary" disabled={submitting || !data?.facilities?.length} onClick={() => triggerOptimization()}>
                  {submitting ? 'Queueing…' : 'Run optimization'}
                </Button>
              </>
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
            icon="optimization"
            title="No optimization scenarios yet"
            description="A normal run requires at least 12 real, non-simulated readings from the last 7 days or a data-backed hourly forecast. Simulation Lab runs are available separately in development."
            action={canManage && data?.facilities?.length ? <Button variant="primary" onClick={() => setConfigOpen(true)}>Configure & run optimization</Button> : null}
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
                Demand: {activeRun.assumptions?.demandSource === 'LATEST_FORECAST' ? 'saved hourly forecast' : 'measured hourly pattern'} · Configured solar limit: {activeRun.assumptions?.solarCapacityKw ?? 0} kW · Modeled battery: {activeRun.assumptions?.batteryEnergyKwh ? `${activeRun.assumptions.batteryPowerKw} kW / ${activeRun.assumptions.batteryEnergyKwh} kWh` : 'none (battery energy capacity and charge must be entered in Assets)'}
              </span>
            </div>
            <span style={{ fontSize: 12, color: 'var(--muted)' }}>
              {activeRun.assumptions?.safetyNotice ?? 'Advisory schedule only — equipment is never controlled automatically.'}
            </span>
          </Card>
          {activeRun.status === 'FAILED' && activeRun.errorMessage && <Card className="dashboard-error-card" role="alert"><strong>Scenario could not be calculated:</strong> {activeRun.errorMessage}</Card>}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 12 }}>
            <Card style={{ padding: 16 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Current vs optimized cost</span>
              <h2 style={{ margin: '6px 0 2px', fontSize: 22 }}>
                ${activeRun.optimizedCostUsd ?? '—'} <small style={{ fontSize: 13, fontWeight: 500, color: 'var(--muted)' }}>/ ${activeRun.baselineCostUsd ?? '—'}</small>
              </h2>
              <small style={{ color: 'var(--muted)' }}>Daily optimized vs baseline energy cost</small>
            </Card>
            <Card style={{ padding: 16 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Expected daily savings</span>
              <h2 style={{ margin: '6px 0 2px', fontSize: 22, color: '#15803d' }}>
                ${activeRun.estimatedSavingsUsd ?? '0'} ({activeRun.estimatedSavingsPct ?? 0}%)
              </h2>
              <small style={{ color: 'var(--muted)' }}>Calculated from configured TOU tariffs</small>
            </Card>
            <Card style={{ padding: 16 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Peak demand reduction</span>
              <h2 style={{ margin: '6px 0 2px', fontSize: 22 }}>
                {activeRun.peakReductionKw ?? 0} kW
              </h2>
              <small style={{ color: 'var(--muted)' }}>
                {activeRun.baselinePeakKw ?? '—'} kW → {activeRun.optimizedPeakKw ?? '—'} kW grid peak
              </small>
            </Card>
            <Card style={{ padding: 16 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Renewable utilization</span>
              <h2 style={{ margin: '6px 0 2px', fontSize: 22 }}>
                {activeRun.renewableUtilizationPct ?? 0}%
              </h2>
              <small style={{ color: 'var(--muted)' }}>Share of demand served by on-site solar</small>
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
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          </Card>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 14 }}>
            <Card style={{ padding: 18 }}>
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
            </Card>

            <Card style={{ padding: 18 }}>
              <h3 style={{ margin: '0 0 12px' }}>Current vs Optimized Hourly Energy Cost ($)</h3>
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
                  <div><small style={{ color: 'var(--muted)' }}>Scenario A ({activeRun.objective})</small><p style={{ margin: '4px 0', fontWeight: 700 }}>${activeRun.optimizedCostUsd} · Save ${activeRun.estimatedSavingsUsd}</p></div>
                  <div><small style={{ color: 'var(--muted)' }}>Scenario B ({compareRun.objective})</small><p style={{ margin: '4px 0', fontWeight: 700 }}>${compareRun.optimizedCostUsd} · Save ${compareRun.estimatedSavingsUsd}</p></div>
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
                      <Badge tone={STATUS_TONE[rec.status] ?? 'neutral'}>{rec.status}</Badge>
                      <Badge tone="muted">{rec.category}</Badge>
                      <strong style={{ fontSize: 14 }}>{rec.title}</strong>
                    </div>
                    <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>{rec.rationale}</p>
                    <small style={{ color: 'var(--muted)' }}>
                      Guidance only; see the combined estimate above. {rec.reviewedBy ? `Reviewed by ${rec.reviewedBy.fullName}` : ''}
                    </small>
                  </div>
                  {canManage && (
                    <div style={{ display: 'flex', gap: 8 }}>
                      <Button
                        size="sm"
                        variant={rec.status === 'APPROVED' ? 'primary' : 'secondary'}
                        disabled={reviewingId === rec.id || rec.status === 'APPROVED'}
                        onClick={() => reviewRecommendation(rec.id, 'APPROVED')}
                      >
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="plain"
                        disabled={reviewingId === rec.id || rec.status === 'REJECTED'}
                        onClick={() => reviewRecommendation(rec.id, 'REJECTED')}
                      >
                        Reject
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </Card>
        </>
      )}

      <Modal
        open={configOpen}
        title="Configure Optimization Tariffs & Constraints"
        description="Adjust time-of-use electricity prices, battery reserve limits, and generator rules before running the optimizer."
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
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            <TextInput label="Off-peak ($/kWh)" type="number" step="0.01" min="0.01" value={config.offPeakRate} onChange={(e) => setConfig({ ...config, offPeakRate: e.target.value })} />
            <TextInput label="Shoulder ($/kWh)" type="number" step="0.01" min="0.01" value={config.shoulderRate} onChange={(e) => setConfig({ ...config, shoulderRate: e.target.value })} />
            <TextInput label="Peak ($/kWh)" type="number" step="0.01" min="0.01" value={config.peakRate} onChange={(e) => setConfig({ ...config, peakRate: e.target.value })} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8 }}>
            <TextInput label="Peak start hour (0-23)" type="number" min="0" max="23" value={config.peakStartHour} onChange={(e) => setConfig({ ...config, peakStartHour: e.target.value })} />
            <TextInput label="Peak end hour (0-23)" type="number" min="0" max="23" value={config.peakEndHour} onChange={(e) => setConfig({ ...config, peakEndHour: e.target.value })} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            <TextInput label="Max grid import (kW)" type="number" min="10" value={config.maxGridImportKw} onChange={(e) => setConfig({ ...config, maxGridImportKw: e.target.value })} />
            <TextInput label="Min battery SoC (%)" type="number" min="5" max="80" value={config.minBatterySocPct} onChange={(e) => setConfig({ ...config, minBatterySocPct: e.target.value })} />
            <TextInput label="Max battery SoC (%)" type="number" min="20" max="100" value={config.maxBatterySocPct} onChange={(e) => setConfig({ ...config, maxBatterySocPct: e.target.value })} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, alignItems: 'end' }}>
            <TextInput label="Generator cost ($/kWh)" type="number" step="0.01" min="0.05" value={config.generatorCostPerKwh} onChange={(e) => setConfig({ ...config, generatorCostPerKwh: e.target.value })} />
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, paddingBottom: 8 }}>
              <input
                type="checkbox"
                checked={config.allowGenerator}
                onChange={(e) => setConfig({ ...config, allowGenerator: e.target.checked })}
              />
              Allow backup generator dispatch
            </label>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 6 }}>
            <Button variant="secondary" onClick={() => setConfigOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={submitting}>
              {submitting ? 'Queueing…' : 'Run optimization'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
