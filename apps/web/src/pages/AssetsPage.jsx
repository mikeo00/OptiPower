import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Background,
  Controls,
  Handle,
  MiniMap,
  Position,
  ReactFlow,
  ReactFlowProvider,
  addEdge,
  useEdgesState,
  useNodesState,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import {
  Area,
  AreaChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  Modal,
  Select,
  Tabs,
  TextInput,
} from '../components/ui/index.jsx';
import { apiRequest } from '../lib/api.js';
import { formatTime, round1 } from '../lib/format.js';
import { useFacilitySelection } from '../lib/FacilityContext.jsx';
import { useLatestLoad, usePolling } from '../lib/live.js';
import { useLocale } from '../lib/LocaleContext.jsx';

const ASSET_CATALOG = [
  { type: 'GRID_CONNECTION', label: 'EDL / Utility Connection', short: 'GRID', tone: 'blue', defaultKw: 250 },
  { type: 'SOLAR_PANELS', label: 'Rooftop Solar Panels', short: 'SOLAR', tone: 'green', defaultKw: 120 },
  { type: 'BATTERY_STORAGE', label: 'Battery Storage', short: 'BESS', tone: 'teal', defaultKw: 80 },
  { type: 'DIESEL_GENERATOR', label: 'On-site Diesel Generator', short: 'GEN', tone: 'amber', defaultKw: 150 },
  { type: 'NATURAL_GAS_GENERATOR', label: 'Natural Gas Generator', short: 'GAS', tone: 'amber', defaultKw: 150 },
  { type: 'EQUIPMENT_LOAD', label: 'Equipment / Load', short: 'LOAD', tone: 'amber', defaultKw: 5 },
];

const LEGACY_ASSET_META = {
  MAIN_DISTRIBUTION: { type: 'MAIN_DISTRIBUTION', label: 'Main Distribution', short: 'MDB', tone: 'dark', defaultKw: 400 },
  ENERGY_METER: { type: 'ENERGY_METER', label: 'Energy Meter', short: 'MTR', tone: 'neutral', defaultKw: 0 },
  SMART_SENSOR: { type: 'SMART_SENSOR', label: 'Smart Sensor', short: 'SNS', tone: 'neutral', defaultKw: 0 },
};

const STATUS_OPTIONS = [
  { value: 'ONLINE', label: 'Online' },
  { value: 'STANDBY', label: 'Standby' },
  { value: 'WARNING', label: 'Warning' },
  { value: 'FAULT', label: 'Fault' },
  { value: 'OFFLINE', label: 'Offline' },
];

const TYPE_META = Object.fromEntries([...ASSET_CATALOG, ...Object.values(LEGACY_ASSET_META)].map((item) => [item.type, item]));

function statusTone(status) {
  if (status === 'ONLINE') return 'green';
  if (status === 'WARNING' || status === 'STANDBY') return 'amber';
  return 'neutral';
}

function assetConditionSummary(asset) {
  const details = [];
  const metadata = asset.metadata ?? {};
  if (metadata.commissionedOn && Number(metadata.serviceLifeYears) > 0) {
    const expiry = new Date(metadata.commissionedOn);
    expiry.setFullYear(expiry.getFullYear() + Number(metadata.serviceLifeYears));
    const days = Math.ceil((expiry.getTime() - Date.now()) / 86400000);
    details.push(days <= 0 ? 'Service life reached' : `${days} days to service-life date`);
  }
  if (['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(asset.assetType) && metadata.fuelLevelLitres != null) {
    const percent = metadata.fuelCapacityLitres > 0 ? Math.round(Number(metadata.fuelLevelLitres) / Number(metadata.fuelCapacityLitres) * 100) : null;
    details.push(`${round1(metadata.fuelLevelLitres)} L${percent == null ? '' : ` (${percent}%)`}`);
  }
  if (['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(asset.assetType) && (metadata.fuelLevelLitres == null || !(Number(metadata.fuelRateLitresPerHour) > 0))) details.push('Fuel use not tracked');
  if (asset.assetType === 'BATTERY_STORAGE' && asset.batteryChargePct != null) details.push(`${round1(asset.batteryChargePct)}% charge`);
  return details.join(' · ') || 'No service or fuel details';
}

function EnergyAssetNode({ data, selected }) {
  const meta = TYPE_META[data.assetType] ?? { short: 'AST', tone: 'neutral', label: 'Asset' };
  const inactive = data.status === 'OFFLINE' || data.status === 'FAULT';
  const warning = data.status === 'WARNING';

  return (
    <div
      className={`flow-node flow-node-${meta.tone} ${selected ? 'flow-node-selected' : ''} ${inactive ? 'flow-node-inactive' : ''} ${warning ? 'flow-node-warning' : ''}`}
    >
      <Handle type="target" position={Position.Left} className="flow-handle" />
      <div className="flow-node-top">
        <span className="flow-node-tag">{meta.short}</span>
        <Badge tone={statusTone(data.status)}>{data.status}</Badge>
      </div>
      <div className="flow-node-title">{data.label}</div>
      <div className="flow-node-metrics">
        {data.assetType === 'SOLAR_PANELS' ? <>
          <span>Configured {Number(data.capacityKw || 0)} kW</span>
          <small>panel nameplate capacity</small>
        </> : <>
          <span>Configured {Number(data.currentPowerKw || 0)} kW</span>
          <small>/ {Number(data.capacityKw || 0)} kW cap</small>
        </>}
      </div>
      {data.assetType === 'BATTERY_STORAGE' && (
        <div className="flow-battery-bar" title={`Charge: ${round1(data.batteryChargePct ?? 0)}%`}>
          <div style={{ width: `${Math.min(100, Math.max(0, data.batteryChargePct ?? 0))}%` }} />
        </div>
      )}
      <Handle type="source" position={Position.Right} className="flow-handle" />
    </div>
  );
}

const nodeTypes = { energyAsset: EnergyAssetNode };

function decorateEdge(edge, nodes) {
  const sourceNode = nodes.find((n) => n.id === edge.source);
  const power = Number(sourceNode?.data?.currentPowerKw ?? 0);
  const active =
    sourceNode &&
    sourceNode.data?.status !== 'OFFLINE' &&
    sourceNode.data?.status !== 'FAULT' &&
    power > 0;

  return {
    ...edge,
    animated: Boolean(active),
    label: active ? `${power} kW →` : 'Inactive',
    style: {
      stroke: active ? '#2f7a4d' : '#94a3b8',
      strokeWidth: active ? 2.4 : 1.5,
      strokeDasharray: active ? undefined : '5 5',
    },
  };
}

function DiagramCanvas({ facilityId, facilities, assets, canEdit, onNotify, onOpenInventory, onFacilityChange }) {
  const wrapperRef = useRef(null);
  const { screenToFlowPosition } = useReactFlow();
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [selectedNodeId, setSelectedNodeId] = useState(null);
  const [sidePanelOpen, setSidePanelOpen] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const beginDiagram = useLatestLoad();
  const loadDiagram = useCallback(async () => {
    const isCurrent = beginDiagram();
    if (!facilityId) return;
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest(`/assets/diagrams/${facilityId}`);
      if (!isCurrent()) return;
      const savedNodes = result.diagram?.nodes ?? [];
      const savedById = new Map(savedNodes.map((node) => [node.id, node]));
      const loadedNodes = (result.assets ?? []).map((asset, index) => ({
        id: asset.id,
        type: 'energyAsset',
        position: savedById.get(asset.id)?.position ?? { x: 180 + (index % 3) * 260, y: 130 + Math.floor(index / 3) * 190 },
        data: { assetId: asset.id, label: asset.name, assetType: asset.assetType, status: asset.status, capacityKw: asset.capacityKw, currentPowerKw: asset.currentPowerKw, batteryChargePct: asset.batteryChargePct, diagramOnly: false },
      }));
      const inventoryIds = new Set(loadedNodes.map((node) => node.id));
      const diagramSymbols = savedNodes.filter((node) => !inventoryIds.has(node.id)).map((node) => ({ ...node, type: 'energyAsset', data: { ...node.data, diagramOnly: true } }));
      const allNodes = [...loadedNodes, ...diagramSymbols];
      const nodeIds = new Set(allNodes.map((node) => node.id));
      const loadedEdges = (result.diagram?.edges ?? []).filter((edge) => nodeIds.has(edge.source) && nodeIds.has(edge.target));
      setNodes(allNodes);
      setEdges(loadedEdges.map((e) => decorateEdge(e, allNodes)));
      setSelectedNodeId(null);
    } catch (cause) {
      if (isCurrent()) setError(cause.message || 'Unable to load energy diagram.');
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [facilityId, setNodes, setEdges, beginDiagram]);

  useEffect(() => {
    loadDiagram();
  }, [loadDiagram]);

  // Inventory nodes follow the live asset values; positions and map-only symbols keep unsaved edits.
  useEffect(() => {
    const byId = new Map(assets.map((asset) => [asset.id, asset]));
    setNodes((current) => current.map((node) => {
      const asset = !node.data.diagramOnly && byId.get(node.id);
      if (!asset || (asset.batteryChargePct === node.data.batteryChargePct && asset.status === node.data.status)) return node;
      return { ...node, data: { ...node.data, batteryChargePct: asset.batteryChargePct, status: asset.status } };
    }));
  }, [assets, setNodes]);

  useEffect(() => {
    setEdges((current) => current.map((e) => decorateEdge(e, nodes)));
  }, [nodes, setEdges]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? null,
    [nodes, selectedNodeId]
  );

  const onConnect = useCallback(
    (connection) => {
      if (!canEdit) return;
      setEdges((eds) => addEdge(decorateEdge({ ...connection, id: `e-${Date.now()}` }, nodes), eds));
    },
    [canEdit, nodes, setEdges]
  );

  function addNodeAt(asset, position) {
    if (!canEdit) return;
    const newNode = {
      id: asset.id,
      type: 'energyAsset',
      position,
      data: {
        assetId: asset.id,
        label: asset.name,
        assetType: asset.assetType,
        status: asset.status,
        capacityKw: asset.capacityKw,
        currentPowerKw: asset.currentPowerKw,
        batteryChargePct: asset.batteryChargePct,
        diagramOnly: false,
      },
    };
    setNodes((nds) => nds.some((node) => node.id === asset.id) ? nds : [...nds, newNode]);
    setSelectedNodeId(asset.id);
  }

  function addCatalogNode(assetType, position) {
    if (!canEdit) return;
    const meta = TYPE_META[assetType];
    const id = `diagram-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    setNodes((current) => [...current, {
      id,
      type: 'energyAsset',
      position,
      data: { label: meta.label, assetType, status: 'ONLINE', capacityKw: meta.defaultKw, currentPowerKw: Math.round(meta.defaultKw * 0.6), batteryChargePct: assetType === 'BATTERY_STORAGE' ? 78 : null, diagramOnly: true },
    }]);
    setSelectedNodeId(id);
  }

  function onDrop(event) {
    event.preventDefault();
    const plainValue = event.dataTransfer.getData('text/plain');
    const assetType = event.dataTransfer.getData('application/optipower-asset-type') || (plainValue.startsWith('type:') ? plainValue.slice(5) : '');
    if (TYPE_META[assetType]) {
      addCatalogNode(assetType, screenToFlowPosition({ x: event.clientX, y: event.clientY }));
      return;
    }
    const assetId = event.dataTransfer.getData('application/optipower-asset') || (plainValue.startsWith('asset:') ? plainValue.slice(6) : '');
    const asset = assets.find((item) => item.id === assetId);
    if (!asset) return;
    const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    addNodeAt(asset, position);
  }

  function updateSelectedData(patch) {
    if (!selectedNodeId || !canEdit) return;
    setNodes((current) => current.map((node) => node.id === selectedNodeId ? { ...node, data: { ...node.data, ...patch } } : node));
  }

  function deleteSelectedNode() {
    if (!selectedNodeId || !canEdit) return;
    setNodes((nds) => nds.filter((n) => n.id !== selectedNodeId));
    setEdges((eds) => eds.filter((e) => e.source !== selectedNodeId && e.target !== selectedNodeId));
    setSelectedNodeId(null);
  }

  async function saveDiagram() {
    setSaving(true);
    setError('');
    try {
      const payload = {
        nodes: nodes.map((n) => ({
          id: n.id,
          type: n.type,
          position: n.position,
          data: n.data,
        })),
        edges: edges.map((e) => ({
          id: e.id,
          source: e.source,
          target: e.target,
          animated: e.animated,
          label: e.label,
        })),
      };
      await apiRequest(`/assets/diagrams/${facilityId}`, { method: 'PUT', body: payload });
      onNotify?.('Energy diagram saved.');
    } catch (cause) {
      setError(cause.message || 'Unable to save diagram.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className={`diagram-workspace ${sidePanelOpen ? 'diagram-tools-open' : ''}`}>
      <Card className="diagram-palette">
        <div className="diagram-drawer-heading"><div><span className="widget-card-title">Asset library</span><p className="widget-kpi-sub">Drag a component onto the map. Library items are diagram symbols with starter settings, not live equipment.</p></div><Button variant="plain" size="sm" onClick={() => setSidePanelOpen(false)}>Close</Button></div>
        <div className="diagram-palette-list">
          {ASSET_CATALOG.map((item) => (
            <button key={item.type} type="button" className="diagram-palette-item" draggable={canEdit}
              onDragStart={(event) => { event.dataTransfer.setData('application/optipower-asset-type', item.type); event.dataTransfer.setData('text/plain', `type:${item.type}`); event.dataTransfer.effectAllowed = 'copy'; }}
              onClick={() => addCatalogNode(item.type, { x: 300 + nodes.length * 28, y: 180 + nodes.length * 22 })} disabled={!canEdit}>
              <Badge tone="neutral">{item.short}</Badge><span>{item.label}</span>
            </button>
          ))}
        </div>
        <div className="diagram-drawer-divider" />
        <span className="widget-card-title">Facility inventory</span>
        <p className="widget-kpi-sub">Saved equipment records. Drag one to link it to this diagram.</p>
        <div className="diagram-palette-list">
          {assets.filter((asset) => !nodes.some((node) => node.id === asset.id)).map((asset) => (
            <button
              key={asset.id}
              type="button"
              className="diagram-palette-item"
              draggable={canEdit}
              onDragStart={(e) => {
                e.dataTransfer.setData('application/optipower-asset', asset.id);
                e.dataTransfer.setData('text/plain', `asset:${asset.id}`);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onClick={() => addNodeAt(asset, { x: 180 + nodes.length * 25, y: 120 + nodes.length * 20 })}
              disabled={!canEdit}
            >
              <Badge tone="neutral">{TYPE_META[asset.assetType]?.short ?? 'AST'}</Badge>
              <span>{asset.name}</span>
            </button>
          ))}
        </div>
        <div className="diagram-palette-actions">
          <Button variant="secondary" size="sm" onClick={loadDiagram} disabled={loading}>
            Reload
          </Button>
          {canEdit && (
            <Button variant="primary" size="sm" onClick={saveDiagram} disabled={saving}>
              {saving ? 'Saving…' : 'Save diagram'}
            </Button>
          )}
        </div>
      </Card>

      <Card className="diagram-canvas-card" ref={wrapperRef}>
        <div className="diagram-map-toolbar">
          <div className="diagram-toolbar-left"><Button variant="secondary" size="sm" onClick={() => window.dispatchEvent(new globalThis.Event('optipower-open-assets-navigation'))}>☰ Main menu</Button><strong>Energy flow map</strong><Select aria-label="Choose facility" value={facilityId} onChange={(event) => onFacilityChange(event.target.value)} options={facilities.map((facility) => ({ value: facility.id, label: facility.name }))} /></div>
          <div className="diagram-map-actions">
            <Button variant="secondary" size="sm" onClick={onOpenInventory}>Inventory</Button>
            <Button variant="secondary" size="sm" onClick={() => setSidePanelOpen((open) => !open)}>{sidePanelOpen ? 'Hide assets' : 'Show assets'}</Button>
            <Button variant="secondary" size="sm" onClick={loadDiagram} disabled={loading}>Reload</Button>
            {canEdit && <Button variant="primary" size="sm" onClick={saveDiagram} disabled={saving}>{saving ? 'Saving…' : 'Save map'}</Button>}
          </div>
        </div>
        {error && <div className="form-error" role="alert">{error}</div>}
        {loading ? (
          <div className="skeleton" style={{ height: '100%', minHeight: 460, borderRadius: 8 }} />
        ) : (
          <div
            className="diagram-flow-wrap"
            onDragOver={(e) => {
              e.preventDefault();
              e.dataTransfer.dropEffect = 'move';
            }}
            onDrop={onDrop}
          >
            <ReactFlow
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              nodesDraggable={canEdit}
              onNodesChange={canEdit ? onNodesChange : undefined}
              onEdgesChange={canEdit ? onEdgesChange : undefined}
              onConnect={onConnect}
              onNodeClick={(_, node) => setSelectedNodeId(node.id)}
              onPaneClick={() => setSelectedNodeId(null)}
              deleteKeyCode={canEdit ? ['Backspace', 'Delete'] : null}
              fitView
              fitViewOptions={{ padding: 0.32, minZoom: 0.12, maxZoom: 0.72 }}
            >
              <Background gap={20} color="#dbe3da" />
              <Controls />
              <MiniMap nodeStrokeWidth={2} />
            </ReactFlow>
          </div>
        )}
      </Card>

      <Card className="diagram-inspector">
        <span className="widget-card-title">Node Inspector</span>
        {!selectedNode ? (
          <p className="widget-kpi-sub" style={{ marginTop: 8 }}>
            Select an item on the map to inspect its settings.
          </p>
        ) : (
          <div className="facility-modal-form" style={{ marginTop: 10 }}>
            <p><strong>{selectedNode.data.label}</strong><br/><span className="widget-kpi-sub">{selectedNode.data.assetType}</span></p>
            {selectedNode.data.diagramOnly && canEdit ? <>
              <TextInput label="Component name" value={selectedNode.data.label} onChange={(event) => updateSelectedData({ label: event.target.value })} />
              <Select label="Status" value={selectedNode.data.status} onChange={(event) => updateSelectedData({ status: event.target.value })} options={STATUS_OPTIONS} />
              <TextInput label="Configured capacity (kW)" type="number" min={0} value={String(selectedNode.data.capacityKw ?? 0)} onChange={(event) => updateSelectedData({ capacityKw: Number(event.target.value) })} />
              <TextInput label="Configured power (kW)" type="number" value={String(selectedNode.data.currentPowerKw ?? 0)} onChange={(event) => updateSelectedData({ currentPowerKw: Number(event.target.value) })} />
              {selectedNode.data.assetType === 'BATTERY_STORAGE' && <TextInput label="Charge level (%)" type="number" min={0} max={100} value={String(round1(selectedNode.data.batteryChargePct ?? 0))} onChange={(event) => updateSelectedData({ batteryChargePct: Number(event.target.value) })} />}
              <small className="widget-kpi-sub">Map symbol only. It does not create or control physical equipment.</small>
            </> : <><p>Status: {selectedNode.data.status}<br/>Configured capacity: {selectedNode.data.capacityKw} kW<br/>Configured power: {selectedNode.data.currentPowerKw} kW</p><small className="widget-kpi-sub">Inventory settings, not live readings.</small></>}
            {canEdit && (
              <Button variant="secondary" size="sm" onClick={deleteSelectedNode}>
                Remove node from diagram
              </Button>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

const EMPTY_ASSET_FORM = {
  facilityId: '',
  name: '',
  assetType: 'SOLAR_PANELS',
  status: 'ONLINE',
  capacityKw: '',
  solarPanelCount: '1',
  solarPanelRatingKw: '0.55',
  currentPowerKw: '',
  batteryChargePct: '',
  batteryEnergyKwh: '',
  commissionedOn: '',
  serviceLifeYears: '25',
  fuelCapacityLitres: '',
  fuelLevelLitres: '',
  fuelRateLitresPerHour: '',
  dailyOperatingHours: '8',
  loadCategory: 'GENERAL',
};

export function AssetsPage({ role, onNotify }) {
  const { t, locale } = useLocale();
  const { facilityId: sharedFacilityId, setFacilityId: setSharedFacilityId } = useFacilitySelection();
  const canEdit = role === 'owner' || role === 'manager' || role === 'analyst' || role === 'technician';
  const canManageInventory = role === 'owner' || role === 'manager' || role === 'technician';
  const canDelete = role === 'owner' || role === 'manager';

  const [tab, setTab] = useState('diagram');
  const [facilities, setFacilities] = useState([]);
  const [selectedFacilityId, setSelectedFacilityId] = useState('');
  const [assets, setAssets] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [formOpen, setFormOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState(null);
  const [form, setForm] = useState(EMPTY_ASSET_FORM);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [historyAsset, setHistoryAsset] = useState(null);
  const [historyData, setHistoryData] = useState([]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [facRes, assetRes] = await Promise.all([
        apiRequest('/facilities'),
        apiRequest('/assets'),
      ]);
      const facList = facRes.facilities ?? [];
      setFacilities(facList);
      setAssets(assetRes.assets ?? []);
      setSelectedFacilityId((current) => current || facList[0]?.id || '');
    } catch (cause) {
      setError(cause.message || 'Unable to load energy assets.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Charge, fuel and status change every 10 minutes. Refresh quietly, so open forms stay as they are.
  usePolling(async () => {
    try { setAssets((await apiRequest('/assets')).assets ?? []); } catch { /* The next refresh tries again. */ }
  }, 60_000);

  useEffect(() => {
    if (sharedFacilityId && sharedFacilityId !== 'all' && facilities.some((facility) => facility.id === sharedFacilityId)) {
      setSelectedFacilityId(sharedFacilityId);
    }
  }, [sharedFacilityId, facilities]);

  function openCreateAsset() {
    setError('');
    setEditingAsset(null);
    setForm({
      ...EMPTY_ASSET_FORM,
      facilityId: selectedFacilityId || facilities[0]?.id || '',
    });
    setFormOpen(true);
  }

  function openEditAsset(asset) {
    setError('');
    setEditingAsset(asset);
    setForm({
      facilityId: asset.facilityId,
      name: asset.name,
      assetType: asset.assetType,
      status: asset.status,
      capacityKw: String(asset.capacityKw),
      solarPanelCount: String(asset.metadata?.panelCount ?? Math.max(1, Math.round(Number(asset.capacityKw || 0) / Number(asset.metadata?.panelRatingKw || 0.55)))),
      solarPanelRatingKw: String(asset.metadata?.panelRatingKw ?? '0.55'),
      currentPowerKw: String(asset.currentPowerKw),
      batteryChargePct: asset.batteryChargePct != null ? String(round1(asset.batteryChargePct)) : '',
      batteryEnergyKwh: asset.metadata?.energyCapacityKwh != null ? String(asset.metadata.energyCapacityKwh) : '',
      commissionedOn: asset.metadata?.commissionedOn ?? '',
      serviceLifeYears: String(asset.metadata?.serviceLifeYears ?? (asset.assetType === 'BATTERY_STORAGE' ? 10 : 25)),
      fuelCapacityLitres: asset.metadata?.fuelCapacityLitres != null ? String(asset.metadata.fuelCapacityLitres) : '',
      fuelLevelLitres: asset.metadata?.fuelLevelLitres != null ? String(round1(asset.metadata.fuelLevelLitres)) : '',
      fuelRateLitresPerHour: asset.metadata?.fuelRateLitresPerHour != null ? String(asset.metadata.fuelRateLitresPerHour) : '',
      dailyOperatingHours: asset.metadata?.dailyOperatingHours != null ? String(asset.metadata.dailyOperatingHours) : '8',
      loadCategory: asset.metadata?.loadCategory ?? 'GENERAL',
    });
    setFormOpen(true);
  }

  async function saveAsset(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const isGenerator = ['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(form.assetType);
      const asNumber = (value) => value === '' ? undefined : Number(value);
      // Charge and fuel move on their own. Send them only when edited, so a rename does not turn them back.
      const chargeEdited = !editingAsset || form.batteryChargePct !== String(round1(editingAsset.batteryChargePct));
      const fuelEdited = !editingAsset || form.fuelLevelLitres !== String(round1(editingAsset.metadata?.fuelLevelLitres));
      const latestMetadata = editingAsset ? (await apiRequest(`/assets/${editingAsset.id}`)).asset.metadata : null;
      const payload = {
        facilityId: form.facilityId,
        name: form.name,
        assetType: form.assetType,
        status: form.status,
        capacityKw: form.assetType === 'SOLAR_PANELS' ? Number(form.solarPanelCount) * Number(form.solarPanelRatingKw) : Number(form.capacityKw),
        ...(form.assetType === 'SOLAR_PANELS' ? { panelCount: Number(form.solarPanelCount), panelRatingKw: Number(form.solarPanelRatingKw) } : {}),
        currentPowerKw: form.assetType === 'SOLAR_PANELS' ? 0 : Number(form.currentPowerKw),
        ...(form.assetType !== 'BATTERY_STORAGE' ? { batteryChargePct: null } : chargeEdited ? { batteryChargePct: Number(form.batteryChargePct) } : {}),
        metadata: {
          ...(latestMetadata ?? {}),
          commissionedOn: form.commissionedOn || undefined,
          serviceLifeYears: asNumber(form.serviceLifeYears),
          ...(isGenerator ? { fuelCapacityLitres: asNumber(form.fuelCapacityLitres), fuelRateLitresPerHour: asNumber(form.fuelRateLitresPerHour) } : {}),
          ...(isGenerator && fuelEdited ? { fuelLevelLitres: asNumber(form.fuelLevelLitres) } : {}),
          ...(form.assetType === 'SOLAR_PANELS' ? { panelCount: Number(form.solarPanelCount), panelRatingKw: Number(form.solarPanelRatingKw) } : {}),
          ...(form.assetType === 'BATTERY_STORAGE' && form.batteryEnergyKwh !== '' ? { energyCapacityKwh: Number(form.batteryEnergyKwh) } : {}),
          ...(form.assetType === 'EQUIPMENT_LOAD' ? { dailyOperatingHours: Number(form.dailyOperatingHours) } : {}),
          ...(form.assetType === 'EQUIPMENT_LOAD' ? { loadCategory: form.loadCategory } : {}),
        },
      };
      if (editingAsset) {
        await apiRequest(`/assets/${editingAsset.id}`, { method: 'PATCH', body: payload });
        onNotify?.('Energy asset updated.');
      } else {
        await apiRequest('/assets', { method: 'POST', body: payload });
        onNotify?.('Energy asset added.');
      }
      setFormOpen(false);
      await loadAll();
    } catch (cause) {
      setError(cause.message || 'Unable to save asset.');
    } finally {
      setSaving(false);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    try {
      await apiRequest(`/assets/${deleteTarget.id}`, { method: 'DELETE' });
      onNotify?.(`${deleteTarget.name} removed.`);
      setDeleteTarget(null);
      await loadAll();
    } catch (cause) {
      setDeleteTarget(null);
      setError(cause.message || 'Unable to remove asset.');
    }
  }

  async function openHistory(asset) {
    setHistoryAsset(asset);
    try {
      const res = await apiRequest(`/assets/${asset.id}`);
      setHistoryData(res.history ?? []);
    } catch {
      setHistoryData([]);
    }
  }

  const assetColumns = [
    { key: 'name', label: 'Asset' },
    { key: 'facility', label: 'Facility', render: (a) => a.facility?.name ?? '—' },
    { key: 'type', label: 'Type', render: (a) => TYPE_META[a.assetType]?.label ?? a.assetType },
    {
      key: 'status',
      label: 'Status',
      render: (a) => <Badge tone={statusTone(a.status)}>{a.status}</Badge>,
    },
    {
      key: 'power',
      label: 'Configured capacity',
      render: (a) => a.assetType === 'SOLAR_PANELS' && a.metadata?.panelCount && a.metadata?.panelRatingKw
        ? `${a.metadata.panelCount} × ${a.metadata.panelRatingKw} kW = ${Number(a.capacityKw || 0)} kW`
        : `${Number(a.capacityKw || 0)} kW`,
    },
    { key: 'condition', label: 'Service / fuel / charge', render: (a) => assetConditionSummary(a) },
    {
      key: 'actions',
      label: '',
      render: (a) => (
        <div className="facility-row-actions">
          <Button size="sm" variant="secondary" onClick={() => openHistory(a)}>History</Button>
          {canManageInventory && <Button size="sm" variant="plain" onClick={() => openEditAsset(a)}>Edit</Button>}
          {canDelete && <Button size="sm" variant="plain" onClick={() => setDeleteTarget(a)}>Delete</Button>}
        </div>
      ),
    },
  ];
  const historyTime = (value) => formatTime(value, facilities.find((item) => item.id === historyAsset?.facilityId)?.timeZone, true);
  const facilityAssets = assets.filter((asset) => asset.facilityId === selectedFacilityId);

  return (
    <div className="facilities-page">
      <div className="dashboard-header">
        <div>
          <Badge tone="green" dot>ENERGY INFRASTRUCTURE</Badge>
          <h1>Energy Assets & Diagrams</h1>
          <p>Configure physical assets and design interactive facility energy flow diagrams.</p>
        </div>
        <div className="dashboard-toolbar">
          {facilities.length > 0 && (
            <Select
              value={selectedFacilityId}
              onChange={(e) => { setSelectedFacilityId(e.target.value); setSharedFacilityId(e.target.value); }}
              options={facilities.map((f) => ({ value: f.id, label: f.name }))}
            />
          )}
          {canManageInventory && (
            <Button variant="primary" onClick={openCreateAsset} disabled={!facilities.length}>
              + Add asset
            </Button>
          )}
        </div>
      </div>

      <Card className="assets-tabs-card">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'diagram', label: 'Interactive Energy Diagram' },
            { value: 'inventory', label: `Asset Inventory (${facilityAssets.length})` },
          ]}
        />
      </Card>

      {error && <Card className="dashboard-error-card" role="alert"><span>{error}</span></Card>}

      {loading ? (
        <Card className="widget-card"><div className="skeleton" style={{ height: 260, borderRadius: 8 }} /></Card>
      ) : !facilities.length ? (
        <Card className="widget-card">
          <div className="empty-state">
            <h3>No facilities yet</h3>
            <p>Create a facility first to attach energy assets and design its energy diagram.</p>
          </div>
        </Card>
      ) : tab === 'diagram' ? (
        <ReactFlowProvider>
          <DiagramCanvas facilityId={selectedFacilityId} facilities={facilities} assets={assets.filter((asset) => asset.facilityId === selectedFacilityId)} canEdit={canEdit} onNotify={onNotify} onOpenInventory={() => setTab('inventory')} onFacilityChange={(id) => { setSelectedFacilityId(id); setSharedFacilityId(id); }} />
        </ReactFlowProvider>
      ) : (
        <DataTable
          columns={assetColumns}
          rows={facilityAssets}
          emptyTitle="No energy assets yet"
          emptyDescription="Add solar panels, batteries, generators, equipment, or grid connections to track them here."
        />
      )}

      <Modal error={error}
        open={formOpen}
        title={editingAsset ? t('Edit energy asset') : t('Add energy asset')}
        description="This creates an inventory record. Status and power values are not synchronized with equipment unless readings are ingested."
        onClose={() => setFormOpen(false)}
      >
        <form className="facility-modal-form" onSubmit={saveAsset}>
          <Select
            label={t('Facility')}
            value={form.facilityId}
            onChange={(e) => setForm((f) => ({ ...f, facilityId: e.target.value }))}
            options={facilities.map((fac) => ({ value: fac.id, label: fac.name }))}
          />
          <TextInput
            label={t('Asset name')}
            required
            minLength={2}
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          />
          <p className="widget-kpi-sub">{locale === 'ar' ? 'للمعدات والأحمال، أدخل القدرة الكهربائية المعتادة. هذا تقدير للتخطيط وليس قراءة عدّاد. يمكن إضافة البطارية بشكل مستقل عن الألواح الشمسية.' : 'For equipment/load, enter its typical electrical draw in kW. This is an estimate for planning, not a meter reading. A battery can be added independently of solar.'}</p>
          <div className="facility-form-row">
            <Select
              label={t('Asset type')}
              value={form.assetType}
              onChange={(e) => setForm((f) => ({
                ...f,
                assetType: e.target.value,
                serviceLifeYears: f.serviceLifeYears === '25' && e.target.value === 'BATTERY_STORAGE' ? '10' : f.serviceLifeYears,
              }))}
              options={(ASSET_CATALOG.some((item) => item.type === form.assetType) ? ASSET_CATALOG : [...ASSET_CATALOG, TYPE_META[form.assetType]]).map((item) => ({ value: item.type, label: t(item.label) }))}
            />
            <Select
              label={t('Status')}
              value={form.status}
              onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}
              options={STATUS_OPTIONS}
            />
          </div>
          {form.assetType === 'SOLAR_PANELS' ? <>
            <div className="facility-form-row">
              <TextInput label={t('Number of panels')} type="number" min="1" step="1" required value={form.solarPanelCount} onChange={(e) => setForm((f) => ({ ...f, solarPanelCount: e.target.value }))} />
              <Select label={t('Panel rating')} value={form.solarPanelRatingKw} onChange={(e) => setForm((f) => ({ ...f, solarPanelRatingKw: e.target.value }))} options={[{ value: '0.55', label: '0.55 kW (550 W)' }, { value: '0.61', label: '0.61 kW (610 W)' }, { value: '0.73', label: '0.73 kW (730 W)' }]} />
            </div>
            <p className="widget-kpi-sub">{t('Configured solar capacity')}: {(Number(form.solarPanelCount || 0) * Number(form.solarPanelRatingKw || 0)).toFixed(2)} kW</p>
          </> : <div className="facility-form-row">
            <TextInput
              label={t('Capacity (kW)')}
              type="number"
              min={0}
              required
              value={form.capacityKw}
              onChange={(e) => setForm((f) => ({ ...f, capacityKw: e.target.value }))}
            />
            <TextInput
              label={t('Configured power (kW)')}
              type="number"
              required
              value={form.currentPowerKw}
              onChange={(e) => setForm((f) => ({ ...f, currentPowerKw: e.target.value }))}
            />
          </div>}
          {form.assetType === 'BATTERY_STORAGE' && (
            <div className="facility-form-row">
              <TextInput label={t('Battery charge (%)')} type="number" min={0} required max={100} value={form.batteryChargePct} onChange={(e) => setForm((f) => ({ ...f, batteryChargePct: e.target.value }))} />
              <TextInput label={t('Energy capacity (kWh)')} type="number" min={0.1} step="0.1" required value={form.batteryEnergyKwh} onChange={(e) => setForm((f) => ({ ...f, batteryEnergyKwh: e.target.value }))} />
            </div>
          )}
          {form.assetType === 'BATTERY_STORAGE' && <p className="widget-kpi-sub">{locale === 'ar' ? 'يمكن إضافة البطارية دون ألواح شمسية. تستطيع تغذية الأحمال ما دامت مشحونة؛ ويقدّر النظام شحنها من الطاقة الشمسية فقط حالياً.' : 'A battery can be added without solar. It can serve loads while charged; this estimate only models solar charging, so a battery with no solar keeps its entered charge unless live battery telemetry is connected.'}</p>}
          <div className="facility-form-row">
            <TextInput label={t('Commissioned date')} type="date" value={form.commissionedOn} onChange={(e) => setForm((f) => ({ ...f, commissionedOn: e.target.value }))} />
            <TextInput label={t('Expected service life (years)')} type="number" min="0.1" step="0.1" value={form.serviceLifeYears} onChange={(e) => setForm((f) => ({ ...f, serviceLifeYears: e.target.value }))} />
          </div>
          {['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(form.assetType) && <div className="facility-form-row">
            <TextInput label={t('Fuel tank capacity (L)')} type="number" min="0" step="1" value={form.fuelCapacityLitres} onChange={(e) => setForm((f) => ({ ...f, fuelCapacityLitres: e.target.value }))} />
            <TextInput label={t('Fuel remaining (L)')} type="number" min="0" step="1" value={form.fuelLevelLitres} onChange={(e) => setForm((f) => ({ ...f, fuelLevelLitres: e.target.value }))} />
            <TextInput label={t('Fuel use at full load (L/hour)')} type="number" min="0" step="0.1" value={form.fuelRateLitresPerHour} onChange={(e) => setForm((f) => ({ ...f, fuelRateLitresPerHour: e.target.value }))} />
          </div>}
          {form.assetType === 'EQUIPMENT_LOAD' && (
            <>
              <div className="facility-form-row">
                <Select label="Load category" value={form.loadCategory} onChange={(e) => setForm((f) => ({ ...f, loadCategory: e.target.value }))} options={[{ value: 'GENERAL', label: 'General equipment' }, { value: 'HVAC', label: 'HVAC / heating / cooling' }, { value: 'LIGHTING', label: 'Lighting' }]} />
                <TextInput label="Typical operating hours per day" type="number" min={0} max={24} step="0.5" required value={form.dailyOperatingHours} onChange={(e) => setForm((f) => ({ ...f, dailyOperatingHours: e.target.value }))} />
              </div>
              {form.loadCategory === 'HVAC' && <p className="widget-kpi-sub">The weather estimate will vary this load with outside temperature. Enter the equipment's electrical input rating, not its heating/cooling output rating.</p>}
            </>
          )}
          <div className="modal-actions">
            <Button variant="secondary" onClick={() => setFormOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving…' : editingAsset ? 'Save changes' : 'Add asset'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal error={error}
        open={Boolean(historyAsset)}
        title={`Historical Performance — ${historyAsset?.name ?? ''}`}
        description="Recorded meter readings associated with this asset. Values submitted by users are not device-verified."
        onClose={() => setHistoryAsset(null)}
      >
        {historyData.length ? <div className="widget-chart-box">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={historyData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="label" tickFormatter={historyTime} minTickGap={24} tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <Tooltip labelFormatter={historyTime} />
              <Area type="monotone" dataKey="powerKw" name="Recorded demand (kW)" stroke="#059669" fill="#a7f3d0" />
            </AreaChart>
          </ResponsiveContainer>
        </div> : <p className="widget-kpi-sub">No meter readings are associated with this asset yet.</p>}
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Remove asset?"
        description={deleteTarget ? `Remove ${deleteTarget.name} from inventory?` : ''}
        confirmLabel="Remove asset"
        onClose={() => setDeleteTarget(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
