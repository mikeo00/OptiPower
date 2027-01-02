import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  CartesianGrid,
  ComposedChart,
  Legend,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Badge, Button, Card, Select, TextInput } from '../components/ui/index.jsx';
import { TestAssets } from '../components/TestAssets.jsx';
import { apiRequest } from '../lib/api.js';
import { assetChanges } from '../lib/assets.js';
import { round1 } from '../lib/format.js';
import { useFacilitySelection } from '../lib/FacilityContext.jsx';

function localDateTimeInputValue(date = new Date()) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

// Only what the simulation needs; ids and dates of the saved records stay here.
const hasChanges = ({ original, draft }) => Object.values(assetChanges(original, draft)).some((list) => list.length > 0);
const toSimulated = ({ name, assetType, status, capacityKw, batteryChargePct, metadata }) => ({ name, assetType, status, capacityKw, batteryChargePct, metadata });

const controlRow = { display: 'grid', gridTemplateColumns: 'minmax(145px, 1fr) minmax(100px, 2fr) 70px', alignItems: 'center', gap: 12, margin: '14px 0' };

// Kept while the site is open, so the test assets survive a visit to the optimization page.
const drafts = new Map();
const NO_ASSETS = { original: [], draft: [] };

export function SimulationLabPage({ role, onNotify }) {
  const navigate = useNavigate();
  const { facilityId: sharedFacilityId } = useFacilitySelection();
  const stopRef = useRef(false);
  const [facilities, setFacilities] = useState([]);
  const [facilityId, setFacilityId] = useState('');
  const [testAssets, setTestAssets] = useState(NO_ASSETS);
  const assets = testAssets.draft;
  const [loadCount, setLoadCount] = useState(0);
  const [startAt, setStartAt] = useState(() => localDateTimeInputValue());
  const [durationHours, setDurationHours] = useState('6');
  const [intervalMinutes, setIntervalMinutes] = useState('15');
  const [sunPercent, setSunPercent] = useState(100);
  const [daylightHours, setDaylightHours] = useState(12);
  const [overrideDaylight, setOverrideDaylight] = useState(false);
  const [lightingKw, setLightingKw] = useState(12);
  const [hvacKw, setHvacKw] = useState(35);
  const [lightingEnabled, setLightingEnabled] = useState(true);
  const [hvacEnabled, setHvacEnabled] = useState(true);
  const [generatorEnabled, setGeneratorEnabled] = useState(true);
  const [rows, setRows] = useState([]);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [running, setRunning] = useState(false);
  const [optimizing, setOptimizing] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    apiRequest('/facilities').then((result) => {
      if (cancelled) return;
      const items = result.facilities ?? [];
      setFacilities(items);
      setFacilityId((current) => current || (items.some((item) => item.id === sharedFacilityId) ? sharedFacilityId : items[0]?.id ?? ''));
    }).catch((cause) => { if (!cancelled) setError(cause.message || 'Unable to load facilities.'); });
    return () => { cancelled = true; };
  }, [sharedFacilityId]);

  useEffect(() => {
    if (!facilityId) return;
    const draft = drafts.get(facilityId);
    setTestAssets(draft ?? NO_ASSETS);
    if (draft) return;
    let cancelled = false;
    apiRequest(`/assets?facilityId=${encodeURIComponent(facilityId)}`).then((result) => {
      if (!cancelled) setTestAssets({ original: result.assets ?? [], draft: result.assets ?? [] });
    }).catch((cause) => { if (!cancelled) setError(cause.message || 'Unable to load inventory.'); });
    return () => { cancelled = true; };
  }, [facilityId, loadCount]);

  // A finished run describes the assets it used, so changing them clears it.
  function changeTestAssets(next, keepRun = false) {
    if (hasChanges(next)) drafts.set(facilityId, next);
    else drafts.delete(facilityId);
    setTestAssets(next);
    if (!keepRun) clearRun();
  }

  function undoTestAssets() {
    drafts.delete(facilityId);
    clearRun();
    setLoadCount((count) => count + 1);
  }

  function clearRun() {
    setRows([]);
    setProgress({ done: 0, total: 0 });
  }


  const facility = facilities.find((item) => item.id === facilityId);
  const batteries = assets.filter((asset) => asset.assetType === 'BATTERY_STORAGE' && !['OFFLINE', 'FAULT', 'STANDBY'].includes(asset.status));

  async function runSimulation() {
    if (!facilityId || !startAt) return;
    stopRef.current = false;
    setRunning(true);
    setError('');
    setRows([]);
    const total = Math.min(96, Math.max(1, Math.round(Number(durationHours) * 60 / Number(intervalMinutes))));
    setProgress({ done: 0, total });
    // The first interval starts from the charge the server has saved for every connected battery.
    let batterySocPct = null;
    const start = new Date(startAt);
    const isChanged = hasChanges(testAssets);
    try {
      for (let index = 0; index < total; index += 1) {
        if (stopRef.current) break;
        const recordedAt = new Date(start.getTime() + index * Number(intervalMinutes) * 60_000);
        const result = await apiRequest('/monitoring/simulate', {
          method: 'POST',
          body: {
            facilityId,
            recordedAt: recordedAt.toISOString(),
            ...(isChanged ? { assets: assets.map(toSimulated) } : {}),
            controls: {
              solarMultiplier: Number(sunPercent) / 100,
              ...(overrideDaylight ? { daylightHours: Number(daylightHours) } : {}),
              lightingEnabled,
              lightingKw: Number(lightingKw),
              hvacEnabled,
              hvacKw: Number(hvacKw),
              generatorEnabled,
              intervalMinutes: Number(intervalMinutes),
              ...(batterySocPct == null ? {} : { batterySocPct }),
            },
          },
        });
        const measurement = result.measurement;
        batterySocPct = measurement.batterySocPct;
        setRows((current) => [...current, {
          id: measurement.id,
          label: new Date(measurement.recordedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
          demandKw: Number(result.requestedDemandKw ?? measurement.powerDemandKw),
          servedKw: round1(measurement.powerDemandKw),
          solarKw: round1(measurement.renewableKw),
          generatorKw: round1(measurement.generatorKw),
          gridKw: round1(measurement.gridImportKw),
          unservedKw: round1(result.unservedKw || 0),
          batterySocPct: measurement.batterySocPct,
        }]);
        setProgress({ done: index + 1, total });
        await new Promise((resolve) => globalThis.setTimeout(resolve, 35));
      }
    } catch (cause) {
      setError(cause.message || 'The simulation stopped because a sample could not be recorded.');
    } finally {
      setRunning(false);
    }
  }

  function stopSimulation() {
    stopRef.current = true;
  }

  async function runSandboxOptimization() {
    setOptimizing(true);
    setError('');
    try {
      await apiRequest('/optimization/run', {
        method: 'POST',
        body: {
          facilityId,
          name: `Simulation Lab · ${new Date(startAt).toLocaleString()}`,
          objective: 'BALANCED',
          includeSimulatedData: true,
          simulatedAssets: assets.map(toSimulated),
          simulatedMeasurementIds: rows.map((row) => row.id),
        },
      });
      navigate(`/optimization?facilityId=${encodeURIComponent(facilityId)}`);
    } catch (cause) {
      setError(cause.message || 'Unable to queue a sandbox optimization. Check that at least 12 simulated intervals completed.');
    } finally {
      setOptimizing(false);
    }
  }

  const latest = rows.at(-1);
  const generators = assets.filter((asset) => ['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(asset.assetType));
  const solar = assets.filter((asset) => asset.assetType === 'SOLAR_PANELS');
  // The same limits as the real 10-minute readings (facilityMeterSimulation.js).
  const outage = rows.find((row) => row.unservedKw > 0.5);
  const lowBattery = rows.find((row) => row.batterySocPct != null && row.batterySocPct < 20);
  const inputStyle = { width: '100%', accentColor: '#087f5b' };

  if (!import.meta.env.DEV) return <Card><h1>Simulation Lab unavailable</h1><p>This development tool is disabled outside local development.</p><Link to="/monitoring">Return to monitoring</Link></Card>;

  return (
    <div className="facilities-page">
      <div className="dashboard-header">
        <div>
          <Badge tone="amber" dot>DEVELOPMENT ONLY · SIMULATED DATA</Badge>
          <h1>Simulation Lab</h1>
          <p>Fast-forward a facility model and see how load, sunlight, storage, generator, and grid assumptions affect the readings.</p>
        </div>
        <div className="dashboard-toolbar"><Link to="/monitoring" className="button button-secondary">Back to monitoring</Link></div>
      </div>
      <Card className="dashboard-filters-card">
        <p><strong>Safe test environment:</strong> every sample is marked simulated, never controls physical equipment, and stays excluded from operational totals and real optimization jobs.</p>
      </Card>
      {error && <Card className="dashboard-error-card" role="alert">{error}</Card>}
      <div className="dashboard-grid">
        <div className="widget-slot widget-slot-md">
          <Card className="widget-card">
            <h2 className="widget-card-title">Choose the run</h2>
            <Select label="Facility model" value={facilityId} disabled={running} onChange={(event) => { clearRun(); setFacilityId(event.target.value); }} options={facilities.map((item) => ({ value: item.id, label: item.name }))} />
            <div className="facility-form-row" style={{ marginTop: 12 }}>
              <TextInput label="Start time (your local time)" type="datetime-local" value={startAt} onChange={(event) => setStartAt(event.target.value)} />
              <Select label="Each simulated interval" value={intervalMinutes} onChange={(event) => setIntervalMinutes(event.target.value)} options={[{ value: '15', label: '15 minutes' }, { value: '30', label: '30 minutes' }, { value: '60', label: '1 hour' }]} />
            </div>
            <TextInput label="Fast-forward this many hours (max 24)" type="number" min="1" max="24" value={durationHours} onChange={(event) => setDurationHours(event.target.value)} />
            <p className="widget-kpi-sub">Facility timezone: {facility?.timeZone || 'UTC'} · {solar.length} solar, {generators.length} generator, {batteries.length} battery records</p>
            <div className="modal-actions">
              {running ? <Button variant="secondary" onClick={stopSimulation}>Stop run</Button> : <Button variant="primary" disabled={!facilityId} onClick={runSimulation}>Run fast-forward</Button>}
              <Button variant="plain" disabled={running || rows.length === 0} onClick={clearRun}>Clear run</Button>
            </div>
            {progress.total > 0 && <p className="widget-kpi-sub">{running ? 'Simulating' : 'Run complete'}: {progress.done} / {progress.total} intervals</p>}
          </Card>
        </div>
        <div className="widget-slot widget-slot-md">
          <Card className="widget-card">
            <h2 className="widget-card-title">Change conditions</h2>
            <label style={controlRow}><span>Sun strength</span><input aria-label="Sun strength" type="range" min="0" max="100" value={sunPercent} onChange={(event) => setSunPercent(Number(event.target.value))} style={inputStyle} /><strong>{sunPercent}%</strong></label>
            <label><input type="checkbox" checked={overrideDaylight} onChange={(event) => setOverrideDaylight(event.target.checked)} /> Override seasonal daylight duration</label>
            <label style={{ ...controlRow, opacity: overrideDaylight ? 1 : 0.5 }}><span>Daylight duration</span><input aria-label="Daylight duration in hours" type="range" min="6" max="16" value={daylightHours} disabled={!overrideDaylight} onChange={(event) => setDaylightHours(Number(event.target.value))} style={inputStyle} /><strong>{overrideDaylight ? `${daylightHours} h` : 'Seasonal'}</strong></label>
            <label style={controlRow}><span>Lighting load</span><input aria-label="Lighting load kW" type="range" min="0" max="100" value={lightingKw} onChange={(event) => setLightingKw(Number(event.target.value))} style={inputStyle} /><strong>{lightingKw} kW</strong></label>
            <label style={controlRow}><span>HVAC load</span><input aria-label="HVAC load kW" type="range" min="0" max="150" value={hvacKw} onChange={(event) => setHvacKw(Number(event.target.value))} style={inputStyle} /><strong>{hvacKw} kW</strong></label>
            <div className="facility-form-row">
              <label><input type="checkbox" checked={lightingEnabled} onChange={(event) => setLightingEnabled(event.target.checked)} /> Lighting on</label>
              <label><input type="checkbox" checked={hvacEnabled} onChange={(event) => setHvacEnabled(event.target.checked)} /> HVAC on</label>
              <label><input type="checkbox" checked={generatorEnabled} onChange={(event) => setGeneratorEnabled(event.target.checked)} /> Generator available</label>
            </div>
            <p className="widget-kpi-sub">The run uses the test assets: solar, diesel or gas generator, battery, and grid connection assets. Grid import stays at zero unless a grid connection is configured; any demand left without a source is shown as unserved. Lighting and HVAC are extra simulated loads.</p>
          </Card>
        </div>
        <div className="widget-slot widget-slot-lg">
          <TestAssets key={facilityId} facilityId={facilityId} facilityName={facility?.name ?? ''} value={testAssets} onChange={changeTestAssets} onReset={undoTestAssets} disabled={running || optimizing || !facilityId} role={role} onNotify={onNotify} />
        </div>
        <div className="widget-slot widget-slot-lg">
          <Card className="widget-card">
            <h2 className="widget-card-title">Simulated power balance</h2>
            {rows.length ? <div className="widget-chart-box widget-chart-box-lg"><ResponsiveContainer width="100%" height="100%"><ComposedChart data={rows}><CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0"/><XAxis dataKey="label" minTickGap={36}/><YAxis yAxisId="power" label={{ value: 'Power (kW)', angle: -90, position: 'insideLeft' }}/><YAxis yAxisId="soc" orientation="right" domain={[0, 100]} label={{ value: 'Battery charge (%)', angle: 90, position: 'insideRight' }}/><Tooltip formatter={(value, name, item) => `${value} ${item.dataKey === 'batterySocPct' ? '%' : 'kW'}`}/><Legend/><Line yAxisId="power" type="monotone" dataKey="demandKw" name="Facility demand" stroke="#111827" dot={false}/><Line yAxisId="power" type="monotone" dataKey="servedKw" name="Supply delivered" stroke="#0f766e" dot={false}/><Line yAxisId="power" type="monotone" dataKey="solarKw" name="Solar output" stroke="#10b981" dot={false}/><Line yAxisId="power" type="monotone" dataKey="generatorKw" name="Generator" stroke="#f59e0b" dot={false}/><Line yAxisId="power" type="monotone" dataKey="gridKw" name="Grid import (configured only)" stroke="#64748b" dot={false}/><Line yAxisId="power" type="monotone" dataKey="unservedKw" name="Unserved demand" stroke="#dc2626" dot={false}/><Line yAxisId="soc" type="monotone" dataKey="batterySocPct" name="Battery charge" stroke="#0ea5e9" dot={false}/></ComposedChart></ResponsiveContainer></div> : <p className="widget-kpi-sub">Run the model to create a time series. No real equipment readings are changed.</p>}
            {latest && <div className="facility-form-row"><strong>Last interval: demand {latest.demandKw} kW</strong><span>Supply delivered {latest.servedKw} kW</span><span>Solar {latest.solarKw} kW</span><span>Generator {latest.generatorKw} kW</span><span>Grid import {latest.gridKw} kW</span><span>Unserved {latest.unservedKw} kW</span><span>Battery {latest.batterySocPct == null ? 'not modeled' : `${latest.batterySocPct}%`}</span></div>}
            {latest && !running && <div role="status" style={{ margin: '12px 0' }}>
              <strong>Alerts this run would cause in real use</strong>
              <ul style={{ margin: '6px 0 0', paddingInlineStart: 18, fontSize: 13 }}>
                {outage && <li>{`Power outage: first at ${outage.label}, short by ${outage.unservedKw} kW`}</li>}
                {lowBattery && <li>{`Battery low charge: first at ${lowBattery.label}, at ${lowBattery.batterySocPct}%`}</li>}
                {!outage && !lowBattery && <li>None. The supply covered the demand and no battery ran low.</li>}
              </ul>
              <p className="widget-kpi-sub">An alert that is still open is not sent again, so a battery that stays empty gives one alert, not one per reading.</p>
            </div>}
            {latest && <Badge tone={latest.unservedKw > 0.5 ? 'danger' : 'green'}>{latest.unservedKw > 0.5 ? 'MODELED OUTAGE · demand exceeds available supply' : 'MODELED SUPPLY COVERS DEMAND'}</Badge>}
            <p className="widget-kpi-sub">A modeled outage creates a critical notification for this facility only when the test assets match the original ones. The simulation does not switch off or control real equipment.</p>
            {role === 'owner' || role === 'manager' ? <div style={{ marginTop: 16, display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}><Button variant="primary" disabled={running || optimizing || rows.length < 12} onClick={runSandboxOptimization}>{optimizing ? 'Queueing sandbox optimizer…' : 'Test optimizer with these simulated intervals'}</Button><span className="widget-kpi-sub">Requires 12+ generated intervals. Opens an explicitly labeled sandbox result in Optimization.</span></div> : <p className="widget-kpi-sub">Organization owners and managers can run an optimizer check using at least 12 simulated intervals.</p>}
          </Card>
        </div>
      </div>
    </div>
  );
}
