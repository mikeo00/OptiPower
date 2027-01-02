import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  rectSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  Brush,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Badge, Button, Card, Select } from '../components/ui/index.jsx';
import { Icon } from '../components/Icon.jsx';
import { apiRequest } from '../lib/api.js';
import { money } from '../lib/format.js';
import { useFacilitySelection } from '../lib/FacilityContext.jsx';
import { useLatestLoad } from '../lib/live.js';

const WIDGET_META = {
  'kpi-total-consumption': { title: 'Total Energy Consumption', category: 'KPI' },
  'kpi-current-demand': { title: 'Latest Recorded Demand', category: 'KPI' },
  'kpi-energy-cost': { title: 'Energy Costs', category: 'KPI' },
  'kpi-renewable-share': { title: 'Renewable Contribution', category: 'KPI' },
  'kpi-grid-dependency': { title: 'Grid Dependency', category: 'KPI' },
  'kpi-battery-charge': { title: 'Battery Charge Level', category: 'KPI' },
  'kpi-carbon-emissions': { title: 'Carbon Emissions', category: 'KPI' },
  'kpi-active-alerts': { title: 'Active Alerts', category: 'KPI' },
  'kpi-efficiency-score': { title: 'Energy Efficiency Score', category: 'KPI' },
  'kpi-predicted-consumption': { title: 'Predicted Consumption', category: 'KPI' },
  'chart-consumption-trend': { title: 'Energy Consumption Trend', category: 'Chart' },
  'chart-renewable-vs-grid': { title: 'Energy by Supply Source', category: 'Chart' },
  'chart-forecast-comparison': { title: 'Historical vs Predicted', category: 'Chart' },
  'chart-cost-trend': { title: 'Energy Cost Trends', category: 'Chart' },
  'chart-facility-comparison': { title: 'Facility Comparisons', category: 'Chart' },
};

const SIZE_CYCLE = { sm: 'md', md: 'lg', lg: 'sm' };

function SortableWidget({ widget, editMode, onResize, onRemove, children }) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: widget.id,
    disabled: !editMode,
  });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.72 : 1,
  };

  return (
    <div ref={setNodeRef} style={style} className={`widget-slot widget-slot-${widget.size}`}>
      <Card className="widget-card">
        <div className="widget-card-header">
          <div className="widget-card-title-row">
            {editMode && (
              <button
                type="button"
                className="widget-drag-handle"
                aria-label={`Drag ${WIDGET_META[widget.type]?.title ?? widget.type}`}
                {...attributes}
                {...listeners}
              >
                ⋮⋮
              </button>
            )}
            <span className="widget-card-title">
              {WIDGET_META[widget.type]?.title ?? widget.type}
            </span>
          </div>
          {editMode && (
            <div className="widget-card-actions">
              <Button
                size="sm"
                variant="plain"
                onClick={() => onResize(widget.id)}
                title="Resize widget"
              >
                {widget.size.toUpperCase()}
              </Button>
              <Button
                size="sm"
                variant="plain"
                onClick={() => onRemove(widget.id)}
                title="Hide widget"
              >
                ✕
              </Button>
            </div>
          )}
        </div>
        <div className="widget-card-body">{children}</div>
      </Card>
    </div>
  );
}

export function OverviewPage({ onNotify }) {
  const { facilityId: sharedFacilityId, setFacilityId: setSharedFacilityId } = useFacilitySelection();
  const [filters, setFilters] = useState({
    facilityId: 'all',
    dateRange: '7d',
    period: 'daily',
    source: 'all',
  });
  const [compareMode, setCompareMode] = useState(true);
  const [hiddenSeries, setHiddenSeries] = useState({});
  const [overview, setOverview] = useState(null);
  const [estimateTotals, setEstimateTotals] = useState(null);
  const [widgets, setWidgets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [editMode, setEditMode] = useState(false);
  const [savingLayout, setSavingLayout] = useState(false);
  const [showAddPanel, setShowAddPanel] = useState(false);

  useEffect(() => {
    if (sharedFacilityId) setFilters((current) => current.facilityId === sharedFacilityId ? current : { ...current, facilityId: sharedFacilityId });
  }, [sharedFacilityId]);

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 6 } }));

  const beginDashboard = useLatestLoad();
  const loadDashboard = useCallback(async () => {
    const isCurrent = beginDashboard();
    setLoading(true);
    setError('');
    try {
      const params = new globalThis.URLSearchParams(filters).toString();
      const result = await apiRequest(`/dashboard/overview?${params}`);
      if (!isCurrent()) return;
      setOverview(result);
    } catch (cause) {
      if (isCurrent()) setError(cause.message || 'Unable to load dashboard data.');
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [filters, beginDashboard]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const loadLayout = useCallback(() => apiRequest('/dashboard/layout')
    .then((result) => setWidgets(result.widgets ?? []))
    .catch((cause) => setError(cause.message || 'Unable to load the dashboard layout.')), []);
  useEffect(() => { loadLayout(); }, [loadLayout]);

  // Estimates depend on the facility only, not on the date or source filters.
  useEffect(() => {
    let cancelled = false;
    apiRequest(`/weather/estimate-totals?facilityId=${encodeURIComponent(filters.facilityId)}`)
      .catch(() => ({ totals: null }))
      .then(({ totals }) => { if (!cancelled) setEstimateTotals(totals); });
    return () => { cancelled = true; };
  }, [filters.facilityId]);

  const visibleWidgets = useMemo(() => widgets.filter((w) => w.visible), [widgets]);
  const hiddenWidgets = useMemo(() => widgets.filter((w) => !w.visible), [widgets]);

  function handleDragEnd(event) {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    setWidgets((current) => {
      const oldIndex = current.findIndex((w) => w.id === active.id);
      const newIndex = current.findIndex((w) => w.id === over.id);
      return arrayMove(current, oldIndex, newIndex);
    });
  }

  function handleResize(id) {
    setWidgets((current) =>
      current.map((w) => (w.id === id ? { ...w, size: SIZE_CYCLE[w.size] ?? 'md' } : w))
    );
  }

  function handleRemove(id) {
    setWidgets((current) => current.map((w) => (w.id === id ? { ...w, visible: false } : w)));
  }

  function handleAdd(id) {
    setWidgets((current) => current.map((w) => (w.id === id ? { ...w, visible: true } : w)));
  }

  async function saveLayout() {
    setSavingLayout(true);
    try {
      const data = await apiRequest('/dashboard/layout', { method: 'PUT', body: { widgets } });
      setWidgets(data.widgets);
      setEditMode(false);
      setShowAddPanel(false);
      onNotify?.('Dashboard layout saved.');
    } catch (cause) {
      setError(cause.message || 'Failed to save layout.');
    } finally {
      setSavingLayout(false);
    }
  }

  async function restoreDefaultLayout() {
    setSavingLayout(true);
    try {
      const data = await apiRequest('/dashboard/layout', { method: 'DELETE' });
      setWidgets(data.widgets);
      setEditMode(false);
      setShowAddPanel(false);
      onNotify?.('Default dashboard layout restored.');
    } catch (cause) {
      setError(cause.message || 'Failed to restore default layout.');
    } finally {
      setSavingLayout(false);
    }
  }

  function toggleSeries(dataKey) {
    setHiddenSeries((prev) => ({ ...prev, [dataKey]: !prev[dataKey] }));
  }

  function renderWidgetContent(widget) {
    if (!overview) return null;
    const { kpis, series } = overview;

    switch (widget.type) {
      case 'kpi-total-consumption':
        return (
          <div className="widget-kpi">
            <div className="widget-kpi-value">
              {overview.dataAvailable ? `${kpis.totalConsumptionKwh.toLocaleString()} kWh` : '—'}
            </div>
              <span className="widget-kpi-sub">{overview.meterDataAvailable ? 'Real meter readings in selected period' : overview.modelledDataAvailable ? 'Simulated from facility settings, schedule, and weather' : 'Waiting for a modelled sample or real meter'}</span>
          </div>
        );
      case 'kpi-current-demand':
        return (
          <div className="widget-kpi">
            <div className="widget-kpi-value">{kpis.currentDemandKw == null ? '—' : `${kpis.currentDemandKw} kW`}</div>
            <span className="widget-kpi-sub">Peak: {kpis.peakDemandKw == null ? '—' : `${kpis.peakDemandKw} kW`}</span>
          </div>
        );
      case 'kpi-energy-cost':
        return (
          <div className="widget-kpi">
            <div className="widget-kpi-value">
              {kpis.energyCostUsd == null ? '—' : money(kpis.energyCostUsd)}
            </div>
              <span className="widget-kpi-sub">{overview.meterDataAvailable ? 'Measured kWh × configured tariff' : 'Estimated from modeled kWh and configured tariff'}</span>
          </div>
        );
      case 'kpi-renewable-share':
        return (
          <div className="widget-kpi">
            <div className="widget-kpi-value widget-kpi-value-accent">{kpis.renewableSharePct == null ? '—' : `${kpis.renewableSharePct}%`}</div>
            <span className="widget-kpi-sub">
              Solar: {kpis.solarKwh.toLocaleString()} kWh
            </span>
          </div>
        );
      case 'kpi-grid-dependency':
        return (
          <div className="widget-kpi">
            <div className="widget-kpi-value">{kpis.gridDependencyPct == null ? '—' : `${kpis.gridDependencyPct}%`}</div>
            <span className="widget-kpi-sub">
              Grid: {kpis.gridKwh.toLocaleString()} kWh · Generator: {(kpis.generatorKwh ?? 0).toLocaleString()} kWh
            </span>
          </div>
        );
      case 'kpi-battery-charge':
        return (
          <div className="widget-kpi">
            <div className="widget-kpi-value">{kpis.batteryChargePct == null ? '—' : `${kpis.batteryChargePct}%`}</div>
            <Badge tone={kpis.batteryStatus === 'Charging' ? 'green' : 'amber'}>
              {kpis.batteryStatus}
            </Badge>
          </div>
        );
      case 'kpi-carbon-emissions':
        return (
          <div className="widget-kpi">
            <div className="widget-kpi-value">
              {kpis.carbonEmissionsKg == null ? '—' : `${kpis.carbonEmissionsKg.toLocaleString()} kg`}
            </div>
              <span className="widget-kpi-sub">Estimated from grid import</span>
          </div>
        );
      case 'kpi-active-alerts':
        return (
          <div className="widget-kpi">
            <div className="widget-kpi-value">{kpis.activeAlerts}</div>
            <span className="widget-kpi-sub">
              {kpis.criticalAlerts} critical · {kpis.warningAlerts} warning
            </span>
          </div>
        );
      case 'kpi-efficiency-score':
        return (
          <div className="widget-kpi">
            <div className="widget-kpi-value widget-kpi-value-accent">{kpis.efficiencyScore == null ? '—' : `${kpis.efficiencyScore}/100`}</div>
            <span className="widget-kpi-sub">No validated efficiency rating</span>
          </div>
        );
      case 'kpi-predicted-consumption':
        return (
          <div className="widget-kpi">
            <div className="widget-kpi-value">
              {kpis.predictedConsumptionKwh == null ? '—' : `${kpis.predictedConsumptionKwh.toLocaleString()} kWh`}
            </div>
            <span className="widget-kpi-sub">
              {kpis.predictedConsumptionKwh == null ? 'No saved forecast for this period' : 'From the latest saved forecasts'}
            </span>
          </div>
        );
      case 'chart-consumption-trend':
        return (
          <div className="widget-chart-box widget-chart-box-lg">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series.consumption}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Legend onClick={(e) => toggleSeries(e.dataKey)} />
                <Area
                  type="monotone"
                  dataKey="totalKwh"
                  name="Actual (kWh)"
                  stroke="#059669"
                  fill="#a7f3d0"
                  hide={Boolean(hiddenSeries.totalKwh)}
                />
                {compareMode && (
                  <Area
                    type="monotone"
                    dataKey="predictedKwh"
                    name="Predicted (kWh)"
                    stroke="#0284c7"
                    fill="#bae6fd"
                    hide={Boolean(hiddenSeries.predictedKwh)}
                  />
                )}
                <Brush dataKey="label" height={22} stroke="#059669" />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        );
      case 'chart-renewable-vs-grid':
        return (
          <div className="widget-chart-box">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={series.consumption}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Legend onClick={(e) => toggleSeries(e.dataKey)} />
                {series.consumption.some((point) => point.solarKwh > 0) && <Bar
                  dataKey="solarKwh"
                  name="Solar (kWh)"
                  stackId="energy"
                  fill="#10b981"
                  hide={Boolean(hiddenSeries.solarKwh)}
                />}
                {series.consumption.some((point) => point.batteryKwh > 0) && <Bar
                  dataKey="batteryKwh"
                  name="Battery (kWh)"
                  stackId="energy"
                  fill="#34d399"
                  hide={Boolean(hiddenSeries.batteryKwh)}
                />}
                {series.consumption.some((point) => point.generatorKwh > 0) && <Bar
                  dataKey="generatorKwh"
                  name="Generator (kWh)"
                  stackId="energy"
                  fill="#f59e0b"
                  hide={Boolean(hiddenSeries.generatorKwh)}
                />}
                {series.consumption.some((point) => point.gridKwh > 0) && <Bar
                  dataKey="gridKwh"
                  name="Grid (kWh)"
                  stackId="energy"
                  fill="#64748b"
                  hide={Boolean(hiddenSeries.gridKwh)}
                />}
                {series.consumption.some((point) => point.unattributedKwh > 0) && <Bar
                  dataKey="unattributedKwh"
                  name="Source not recorded (kWh)"
                  stackId="energy"
                  fill="#94a3b8"
                  hide={Boolean(hiddenSeries.unattributedKwh)}
                />}
              </BarChart>
            </ResponsiveContainer>
            {kpis.unattributedKwh > 0 && <p className="widget-kpi-sub">Some readings don’t say which source supplied the power. That energy is shown as unallocated and isn’t counted as grid.</p>}
          </div>
        );
      case 'chart-forecast-comparison':
        return (
          <div className="widget-chart-box">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={series.consumption}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Legend onClick={(e) => toggleSeries(e.dataKey)} />
                <Line
                  type="monotone"
                  dataKey="totalKwh"
                  name="Historical (kWh)"
                  stroke="#0f172a"
                  strokeWidth={2}
                  dot={false}
                  hide={Boolean(hiddenSeries.totalKwh)}
                />
                <Line
                  type="monotone"
                  dataKey="predictedKwh"
                  name="Predicted (kWh)"
                  stroke="#059669"
                  strokeDasharray="5 5"
                  strokeWidth={2}
                  dot={false}
                  hide={Boolean(hiddenSeries.predictedKwh)}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        );
      case 'chart-cost-trend':
        return (
          <div className="widget-chart-box">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={series.consumption}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="label" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Legend />
                <Area
                  type="monotone"
                  dataKey="costUsd"
                  name="Energy Cost ($)"
                  stroke="#0284c7"
                  fill="#e0f2fe"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        );
      case 'chart-facility-comparison':
        return series.facilityComparison.length === 0 ? (
          <p className="widget-kpi-sub">
            No facilities configured yet. Add a facility to compare consumption.
          </p>
        ) : (
          <div className="widget-chart-box">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={series.facilityComparison}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="facilityName" tick={{ fontSize: 12 }} />
                <YAxis tick={{ fontSize: 12 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="consumptionKwh" name="Consumption (kWh)" fill="#059669" />
                <Bar dataKey="renewablePct" name="Renewable (%)" fill="#0284c7" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        );
      default:
        return null;
    }
  }

  return (
    <div className="dashboard-page">
      <div className="dashboard-header">
        <div>
          <Badge tone="neutral">{overview?.meterDataAvailable ? 'METER READINGS' : 'MODELED FROM FACILITY SETUP'}</Badge>
          <h1>Energy Overview</h1>
          <p>
            Recorded consumption, estimated source contribution, and data-backed forecasts where history is available.
          </p>
        </div>
        <div className="dashboard-toolbar">
          <Button
            variant={compareMode ? 'primary' : 'secondary'}
            size="sm"
            onClick={() => setCompareMode((v) => !v)}
          >
            {compareMode ? 'Comparison: On' : 'Comparison: Off'}
          </Button>
          {!editMode ? (
            <Button variant="secondary" size="sm" onClick={() => setEditMode(true)}>
              Customize layout
            </Button>
          ) : (
            <>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => setShowAddPanel((v) => !v)}
              >
                Add widget ({hiddenWidgets.length})
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={savingLayout}
                onClick={restoreDefaultLayout}
              >
                Restore default
              </Button>
              <Button
                variant="primary"
                size="sm"
                disabled={savingLayout}
                onClick={saveLayout}
              >
                {savingLayout ? 'Saving…' : 'Save layout'}
              </Button>
            </>
          )}
        </div>
      </div>

      {estimateTotals?.facilityCount > 0 && <Card className="dashboard-filters-card"><div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, flexWrap: 'wrap', alignItems: 'center' }}><div><strong>Weather and facility estimate{estimateTotals.facilityCount > 1 ? ` · ${estimateTotals.estimatedCount} of ${estimateTotals.facilityCount} facilities` : ''}</strong><p className="widget-kpi-sub" style={{ margin: '5px 0 0' }}>Calculated from facility load details, operating schedule, live weather, installed assets, and provider/grid access. This is modeled usage, not a meter reading.</p></div><div style={{ display: 'flex', gap: 28 }}><div><small className="widget-kpi-sub">Estimated demand now</small><strong style={{ display: 'block' }}>{estimateTotals.allClosed ? 'Closed now (outside facility hours)' : estimateTotals.demandKw == null ? '—' : `${estimateTotals.demandKw.toFixed(1)} kW`}</strong></div><div><small className="widget-kpi-sub">Estimated next 24 hours</small><strong style={{ display: 'block' }}>{estimateTotals.next24hKwh == null ? '—' : `${estimateTotals.next24hKwh.toFixed(1)} kWh`}</strong></div></div></div></Card>}

      <Card className="dashboard-filters-card">
        <div className="dashboard-filters-grid">
          <Select
            label="Facility"
            value={filters.facilityId}
            onChange={(e) => { setSharedFacilityId(e.target.value); setFilters((f) => ({ ...f, facilityId: e.target.value })); }}
            options={[
              { value: 'all', label: 'All facilities' },
              ...(overview?.facilities ?? []).map((fac) => ({
                value: fac.id,
                label: fac.name,
              })),
            ]}
          />
          <Select
            label="Date range"
            value={filters.dateRange}
            onChange={(e) => setFilters((f) => ({ ...f, dateRange: e.target.value }))}
            options={[
              { value: '24h', label: 'Last 24 hours' },
              { value: '7d', label: 'Last 7 days' },
              { value: '30d', label: 'Last 30 days' },
              { value: '90d', label: 'Last 90 days' },
            ]}
          />
          <Select
            label="Time period"
            value={filters.period}
            onChange={(e) => setFilters((f) => ({ ...f, period: e.target.value }))}
            options={[
              { value: 'hourly', label: 'Hourly' },
              { value: 'daily', label: 'Daily' },
              { value: 'weekly', label: 'Weekly' },
              { value: 'monthly', label: 'Monthly' },
            ]}
          />
          <Select
            label="Energy source"
            value={filters.source}
            onChange={(e) => setFilters((f) => ({ ...f, source: e.target.value }))}
            options={[
              { value: 'all', label: 'All sources' },
              { value: 'grid', label: 'Electricity grid' },
              { value: 'solar', label: 'Solar panels' },
            ]}
          />
        </div>
      </Card>

      {showAddPanel && editMode && (
        <Card className="dashboard-add-panel">
          <strong className="dashboard-add-panel-title">Hidden widgets</strong>
          {hiddenWidgets.length === 0 ? (
            <p className="widget-kpi-sub">All widgets are currently visible.</p>
          ) : (
            <div className="dashboard-add-chips">
              {hiddenWidgets.map((w) => (
                <Button key={w.id} size="sm" variant="secondary" onClick={() => handleAdd(w.id)}>
                  + {WIDGET_META[w.type]?.title ?? w.type}
                </Button>
              ))}
            </div>
          )}
        </Card>
      )}

      {error && (
        <Card className="dashboard-error-card" role="alert">
          <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Icon name="info" size={16} />
            {error}
          </span>
          <Button size="sm" variant="secondary" onClick={() => { loadDashboard(); loadLayout(); }}>
            Retry
          </Button>
        </Card>
      )}

      {loading && !overview ? (
        <div className="dashboard-grid">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="widget-slot widget-slot-sm">
              <Card className="widget-card">
                <div className="skeleton" style={{ height: 76, borderRadius: 7 }} />
              </Card>
            </div>
          ))}
        </div>
      ) : visibleWidgets.length === 0 ? (
        <Card className="widget-card">
          <div className="empty-state">
            <h3>No widgets visible</h3>
            <p>Restore the default layout or add widgets back to your dashboard.</p>
            <Button size="sm" variant="primary" onClick={restoreDefaultLayout} style={{ marginTop: 12 }}>
              Restore default layout
            </Button>
          </div>
        </Card>
      ) : (
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
          <SortableContext items={visibleWidgets.map((w) => w.id)} strategy={rectSortingStrategy}>
            <div className="dashboard-grid">
              {visibleWidgets.map((widget) => (
                <SortableWidget
                  key={widget.id}
                  widget={widget}
                  editMode={editMode}
                  onResize={handleResize}
                  onRemove={handleRemove}
                >
                  {renderWidgetContent(widget)}
                </SortableWidget>
              ))}
            </div>
          </SortableContext>
        </DndContext>
      )}
    </div>
  );
}
