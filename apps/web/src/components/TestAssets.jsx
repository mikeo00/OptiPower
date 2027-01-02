import { useState } from 'react';
import { apiRequest } from '../lib/api.js';
import { EMPTY_ASSET_FORM, TYPE_META, assetCapacityText, assetChanges, assetConditionSummary, assetToForm, formToAsset, newAssetBody, statusTone, updatedAssetBody } from '../lib/assets.js';
import { AssetFields } from './AssetFields.jsx';
import { Badge, Button, Card, ConfirmDialog, DataTable, Modal } from './ui/index.jsx';

/**
 * A copy of the facility's assets to experiment with. `value` is { original, draft }.
 * Only "Copy to original assets" changes the saved inventory.
 */
export function TestAssets({ facilityId, facilityName, value, onChange, onReset, disabled, role, onNotify }) {
  const [form, setForm] = useState(EMPTY_ASSET_FORM);
  const [editing, setEditing] = useState(null);
  const [formOpen, setFormOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [copying, setCopying] = useState(false);
  const [error, setError] = useState('');
  const { original, draft } = value;
  const changes = assetChanges(original, draft);
  const changeCount = changes.added.length + changes.updated.length + changes.removed.length;
  const addedIds = new Set(changes.added.map((asset) => asset.id));
  const updatedIds = new Set(changes.updated.map((item) => item.asset.id));
  // The server lets only owners and managers delete assets.
  const cannotRemove = role === 'technician' && changes.removed.length > 0;
  const busy = disabled || copying;

  function openForm(asset) {
    setEditing(asset);
    setForm(asset ? assetToForm(asset) : EMPTY_ASSET_FORM);
    setFormOpen(true);
  }

  function save(event) {
    event.preventDefault();
    const edited = { ...(editing ?? { id: `test-${globalThis.crypto.randomUUID()}` }), ...formToAsset(form, editing, editing?.metadata) };
    onChange({ original, draft: editing ? draft.map((asset) => (asset.id === editing.id ? edited : asset)) : [...draft, edited] });
    setFormOpen(false);
  }

  async function copyToOriginal() {
    setConfirming(false);
    setCopying(true);
    setError('');
    // Each finished step is recorded, so after a failure the button continues with what is left.
    let saved = original;
    let copy = draft;
    try {
      const latest = new Map((await apiRequest(`/assets?facilityId=${encodeURIComponent(facilityId)}`)).assets.map((asset) => [asset.id, asset]));
      for (const item of changes.updated) {
        const current = latest.get(item.asset.id);
        if (!current) throw new Error(`${item.asset.name} no longer exists in the original assets. Remove it from the test copy and try again.`);
        await apiRequest(`/assets/${item.asset.id}`, { method: 'PATCH', body: updatedAssetBody(item, current.metadata) });
        saved = saved.map((asset) => (asset.id === item.asset.id ? item.asset : asset));
      }
      for (const asset of changes.added) {
        const created = (await apiRequest('/assets', { method: 'POST', body: newAssetBody(asset, facilityId) })).asset;
        saved = [...saved, created];
        copy = copy.map((item) => (item.id === asset.id ? created : item));
      }
      for (const asset of changes.removed) {
        if (latest.has(asset.id)) await apiRequest(`/assets/${asset.id}`, { method: 'DELETE' });
        saved = saved.filter((item) => item.id !== asset.id);
      }
      onNotify?.('The original assets now match the test assets.');
    } catch (cause) {
      setError(cause.message || 'Unable to copy the test assets.');
    } finally {
      onChange({ original: saved, draft: copy }, true);
      setCopying(false);
    }
  }

  const columns = [
    { key: 'name', label: 'Asset', render: (asset) => <span><strong>{asset.name}</strong>{addedIds.has(asset.id) ? <> <Badge tone="green">New</Badge></> : updatedIds.has(asset.id) ? <> <Badge tone="amber">Changed</Badge></> : null}</span> },
    { key: 'type', label: 'Type', render: (asset) => TYPE_META[asset.assetType]?.label ?? asset.assetType },
    { key: 'status', label: 'Status', render: (asset) => <Badge tone={statusTone(asset.status)}>{asset.status}</Badge> },
    { key: 'capacity', label: 'Configured capacity', render: assetCapacityText },
    { key: 'condition', label: 'Service / fuel / charge', render: assetConditionSummary },
    {
      key: 'actions', label: '', render: (asset) => <div className="facility-row-actions">
        <Button size="sm" variant="secondary" disabled={busy} onClick={() => openForm(asset)}>Edit</Button>
        <Button size="sm" variant="plain" disabled={busy} onClick={() => onChange({ original, draft: draft.filter((item) => item.id !== asset.id) })}>Remove</Button>
      </div>,
    },
  ];

  return (
    <Card className="widget-card">
      <h2 className="widget-card-title">Test assets</h2>
      <p className="widget-kpi-sub">This is a copy of the facility’s assets. Add, edit, or remove anything here to try it. The original assets stay the same until you copy the changes to them.</p>
      {error && <p role="alert" className="form-error">{error}</p>}
      <DataTable columns={columns} rows={draft} emptyTitle="No test assets" emptyDescription="Add an asset to test, or undo your changes to bring the original assets back." />
      <p className="widget-kpi-sub" aria-live="polite">{changeCount === 0 ? 'The test assets match the original assets.' : `Not copied yet: ${changes.updated.length} changed, ${changes.added.length} added, ${changes.removed.length} removed.`}</p>
      {cannotRemove && <p className="widget-kpi-sub">Only an owner or manager can remove original assets. Undo the removal to copy your other changes.</p>}
      <div className="modal-actions">
        <Button variant="secondary" disabled={busy} onClick={() => openForm(null)}>+ Add asset</Button>
        <Button variant="plain" disabled={busy} onClick={() => { setError(''); onReset(); }}>Undo all changes</Button>
        <Button variant="primary" disabled={busy || changeCount === 0 || cannotRemove} onClick={() => setConfirming(true)}>{copying ? 'Copying…' : 'Copy to original assets'}</Button>
      </div>

      <Modal open={formOpen} title={editing ? 'Edit test asset' : 'Add test asset'} description="This changes only the test copy." onClose={() => setFormOpen(false)}>
        <form className="facility-modal-form" onSubmit={save}>
          <AssetFields form={form} setForm={setForm} />
          <div className="modal-actions">
            <Button variant="secondary" onClick={() => setFormOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary">{editing ? 'Save changes' : 'Add asset'}</Button>
          </div>
        </form>
      </Modal>
      <ConfirmDialog
        open={confirming}
        title="Copy the test assets to the original?"
        description={`This changes the real inventory of ${facilityName}: ${changes.updated.length} changed, ${changes.added.length} added, ${changes.removed.length} removed. It cannot be undone.`}
        confirmLabel="Copy to original assets"
        onClose={() => setConfirming(false)}
        onConfirm={copyToOriginal}
      />
    </Card>
  );
}
