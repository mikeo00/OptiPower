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

const ASSET_CATALOG = [
  { type: 'GRID_CONNECTION', label: 'Grid Connection', short: 'GRID', tone: 'blue', defaultKw: 250 },
  { type: 'SOLAR_PANELS', label: 'Solar Panels', short: 'SOLAR', tone: 'green', defaultKw: 120 },
  { type: 'BATTERY_STORAGE', label: 'Battery Storage', short: 'BESS', tone: 'teal', defaultKw: 80 },
  { type: 'DIESEL_GENERATOR', label: 'Diesel Generator', short: 'GEN', tone: 'amber', defaultKw: 150 },
  { type: 'MAIN_DISTRIBUTION', label: 'Main Distribution', short: 'MDB', tone: 'dark', defaultKw: 400 },
  { type: 'ENERGY_METER', label: 'Energy Meter', short: 'MTR', tone: 'neutral', defaultKw: 0 },
  { type: 'SMART_SENSOR', label: 'Smart Sensor', short: 'SNS', tone: 'neutral', defaultKw: 0 },
];

const STATUS_OPTIONS = [
  { value: 'ONLINE', label: 'Online' },
  { value: 'STANDBY', label: 'Standby' },
  { value: 'WARNING', label: 'Warning' },
  { value: 'FAULT', label: 'Fault' },
  { value: 'OFFLINE', label: 'Offline' },
];

const TYPE_META = Object.fromEntries(ASSET_CATALOG.map((item) => [item.type, item]));

function statusTone(status) {
  if (status === 'ONLINE') return 'green';
  if (status === 'WARNING' || status === 'STANDBY') return 'amber';
  return 'neutral';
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
        <span>{Number(data.currentPowerKw || 0)} kW</span>
        <small>/ {Number(data.capacityKw || 0)} kW cap</small>
      </div>
      {data.assetType === 'BATTERY_STORAGE' && (
        <div className="flow-battery-bar" title={`Charge: ${data.batteryChargePct ?? 0}%`}>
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

function DiagramCanvas({ facilityId, canEdit, onNotify }) {
  const wrapperRef = useRef(null);
  const { screenToFlowPosition } = useReactFlow();
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [selectedNodeId, setSelectedNodeId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const loadDiagram = useCallback(async () => {
    if (!facilityId) return;
    setLoading(true);
    setError('');
    try {
      const result = await apiRequest(`/assets/diagrams/${facilityId}`);
      const loadedNodes = result.diagram?.nodes ?? [];
      const loadedEdges = result.diagram?.edges ?? [];
      setNodes(loadedNodes);
      setEdges(loadedEdges.map((e) => decorateEdge(e, loadedNodes)));
      setSelectedNodeId(null);
    } catch (cause) {
      setError(cause.message || 'Unable to load energy diagram.');
    } finally {
      setLoading(false);
    }
  }, [facilityId, setNodes, setEdges]);

  useEffect(() => {
    loadDiagram();
  }, [loadDiagram]);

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

  function addNodeAt(assetType, position) {
    if (!canEdit) return;
    const meta = TYPE_META[assetType];
    const id = `node-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    const newNode = {
      id,
      type: 'energyAsset',
      position,
      data: {
        label: meta.label,
        assetType,
        status: 'ONLINE',
        capacityKw: meta.defaultKw,
        currentPowerKw: Math.round(meta.defaultKw * 0.6),
        batteryChargePct: assetType === 'BATTERY_STORAGE' ? 78 : null,
      },
    };
    setNodes((nds) => [...nds, newNode]);
    setSelectedNodeId(id);
  }

  function onDrop(event) {
    event.preventDefault();
    const assetType = event.dataTransfer.getData('application/optipower-asset');
    if (!assetType) return;
    const position = screenToFlowPosition({ x: event.clientX, y: event.clientY });
    addNodeAt(assetType, position);
  }

  function updateSelectedData(patch) {
    if (!selectedNodeId) return;
    setNodes((nds) =>
      nds.map((n) => (n.id === selectedNodeId ? { ...n, data: { ...n.data, ...patch } } : n))
    );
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
    <div className="diagram-workspace">
      <Card className="diagram-palette">
        <span className="widget-card-title">Components</span>
        <p className="widget-kpi-sub">Drag onto canvas or click to add</p>
        <div className="diagram-palette-list">
          {ASSET_CATALOG.map((item) => (
            <button
              key={item.type}
              type="button"
              className="diagram-palette-item"
              draggable={canEdit}
              onDragStart={(e) => {
                e.dataTransfer.setData('application/optipower-asset', item.type);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onClick={() => addNodeAt(item.type, { x: 180 + nodes.length * 25, y: 120 + nodes.length * 20 })}
              disabled={!canEdit}
            >
              <Badge tone="neutral">{item.short}</Badge>
              <span>{item.label}</span>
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
              onNodesChange={canEdit ? onNodesChange : undefined}
              onEdgesChange={canEdit ? onEdgesChange : undefined}
              onConnect={onConnect}
              onNodeClick={(_, node) => setSelectedNodeId(node.id)}
              onPaneClick={() => setSelectedNodeId(null)}
              deleteKeyCode={canEdit ? ['Backspace', 'Delete'] : null}
              fitView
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
            Select a node on the canvas to configure its properties, capacity, status, or power flow.
          </p>
        ) : (
          <div className="facility-modal-form" style={{ marginTop: 10 }}>
            <TextInput
              label="Asset label"
              disabled={!canEdit}
              value={selectedNode.data.label ?? ''}
              onChange={(e) => updateSelectedData({ label: e.target.value })}
            />
            <Select
              label="Status"
              disabled={!canEdit}
              value={selectedNode.data.status ?? 'ONLINE'}
              onChange={(e) => updateSelectedData({ status: e.target.value })}
              options={STATUS_OPTIONS}
            />
            <TextInput
              label="Capacity (kW)"
              type="number"
              min={0}
              disabled={!canEdit}
              value={String(selectedNode.data.capacityKw ?? 0)}
              onChange={(e) => updateSelectedData({ capacityKw: Number(e.target.value) })}
            />
            <TextInput
              label="Current power (kW)"
              type="number"
              disabled={!canEdit}
              value={String(selectedNode.data.currentPowerKw ?? 0)}
              onChange={(e) => updateSelectedData({ currentPowerKw: Number(e.target.value) })}
            />
            {selectedNode.data.assetType === 'BATTERY_STORAGE' && (
              <TextInput
                label="Battery charge (%)"
                type="number"
                min={0}
                max={100}
                disabled={!canEdit}
                value={String(selectedNode.data.batteryChargePct ?? 0)}
                onChange={(e) => updateSelectedData({ batteryChargePct: Number(e.target.value) })}
              />
            )}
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
  capacityKw: '100',
  currentPowerKw: '65',
  batteryChargePct: '80',
};

export function AssetsPage({ role, onNotify }) {
  const canEdit = role === 'owner' || role === 'manager' || role === 'technician';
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
      if (facList.length && !selectedFacilityId) {
        setSelectedFacilityId(facList[0].id);
      }
    } catch (cause) {
      setError(cause.message || 'Unable to load energy assets.');
    } finally {
      setLoading(false);
    }
  }, [selectedFacilityId]);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  function openCreateAsset() {
    setEditingAsset(null);
    setForm({
      ...EMPTY_ASSET_FORM,
      facilityId: selectedFacilityId || facilities[0]?.id || '',
    });
    setFormOpen(true);
  }

  function openEditAsset(asset) {
    setEditingAsset(asset);
    setForm({
      facilityId: asset.facilityId,
      name: asset.name,
      assetType: asset.assetType,
      status: asset.status,
      capacityKw: String(asset.capacityKw),
      currentPowerKw: String(asset.currentPowerKw),
      batteryChargePct: asset.batteryChargePct != null ? String(asset.batteryChargePct) : '80',
    });
    setFormOpen(true);
  }

  async function saveAsset(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        facilityId: form.facilityId,
        name: form.name,
        assetType: form.assetType,
        status: form.status,
        capacityKw: Number(form.capacityKw),
        currentPowerKw: Number(form.currentPowerKw),
        batteryChargePct:
          form.assetType === 'BATTERY_STORAGE' ? Number(form.batteryChargePct) : null,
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
    { key: 'power', label: 'Power / Capacity', render: (a) => `${a.currentPowerKw} / ${a.capacityKw} kW` },
    {
      key: 'actions',
      label: '',
      render: (a) => (
        <div className="facility-row-actions">
          <Button size="sm" variant="secondary" onClick={() => openHistory(a)}>History</Button>
          {canEdit && <Button size="sm" variant="plain" onClick={() => openEditAsset(a)}>Edit</Button>}
          {canDelete && <Button size="sm" variant="plain" onClick={() => setDeleteTarget(a)}>Delete</Button>}
        </div>
      ),
    },
  ];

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
              onChange={(e) => setSelectedFacilityId(e.target.value)}
              options={facilities.map((f) => ({ value: f.id, label: f.name }))}
            />
          )}
          {canEdit && (
            <Button variant="primary" onClick={openCreateAsset} disabled={!facilities.length}>
              + Add asset
            </Button>
          )}
        </div>
      </div>

      <Card>
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'diagram', label: 'Interactive Energy Diagram' },
            { value: 'inventory', label: `Asset Inventory (${assets.length})` },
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
          <DiagramCanvas facilityId={selectedFacilityId} canEdit={canEdit} onNotify={onNotify} />
        </ReactFlowProvider>
      ) : (
        <DataTable
          columns={assetColumns}
          rows={assets}
          emptyTitle="No energy assets yet"
          emptyDescription="Add solar panels, batteries, meters, or grid connections to track them here."
        />
      )}

      <Modal
        open={formOpen}
        title={editingAsset ? 'Edit energy asset' : 'Add energy asset'}
        description="Configure asset capacity, status, and facility assignment."
        onClose={() => setFormOpen(false)}
      >
        <form className="facility-modal-form" onSubmit={saveAsset}>
          <Select
            label="Facility"
            value={form.facilityId}
            onChange={(e) => setForm((f) => ({ ...f, facilityId: e.target.value }))}
            options={facilities.map((fac) => ({ value: fac.id, label: fac.name }))}
          />
          <TextInput
            label="Asset name"
            required
            minLength={2}
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
          />
          <div className="facility-form-row">
            <Select
              label="Asset type"
              value={form.assetType}
              onChange={(e) => setForm((f) => ({ ...f, assetType: e.target.value }))}
              options={ASSET_CATALOG.map((item) => ({ value: item.type, label: item.label }))}
            />
            <Select
              label="Status"
              value={form.status}
              onChange={(e) => setForm((f) => ({ ...f, status: e.target.value }))}
              options={STATUS_OPTIONS}
            />
          </div>
          <div className="facility-form-row">
            <TextInput
              label="Capacity (kW)"
              type="number"
              min={0}
              required
              value={form.capacityKw}
              onChange={(e) => setForm((f) => ({ ...f, capacityKw: e.target.value }))}
            />
            <TextInput
              label="Current power (kW)"
              type="number"
              required
              value={form.currentPowerKw}
              onChange={(e) => setForm((f) => ({ ...f, currentPowerKw: e.target.value }))}
            />
          </div>
          {form.assetType === 'BATTERY_STORAGE' && (
            <TextInput
              label="Battery charge (%)"
              type="number"
              min={0}
              max={100}
              value={form.batteryChargePct}
              onChange={(e) => setForm((f) => ({ ...f, batteryChargePct: e.target.value }))}
            />
          )}
          <div className="modal-actions">
            <Button variant="secondary" onClick={() => setFormOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={saving}>
              {saving ? 'Saving…' : editingAsset ? 'Save changes' : 'Add asset'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(historyAsset)}
        title={`Historical Performance — ${historyAsset?.name ?? ''}`}
        description="Power output (kW) vs configured capacity."
        onClose={() => setHistoryAsset(null)}
      >
        <div className="widget-chart-box">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={historyData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
              <XAxis dataKey="label" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} />
              <Tooltip />
              <Area type="monotone" dataKey="powerKw" name="Power (kW)" stroke="#059669" fill="#a7f3d0" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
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
