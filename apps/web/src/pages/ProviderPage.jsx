import { useCallback, useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  DataTable,
  Modal,
  Select,
  Skeleton,
  TextInput,
} from '../components/ui/index.jsx';
import { apiRequest } from '../lib/api.js';

function spreadMapPositions(items) {
  if (!items.length) return [];
  const cols = Math.max(2, Math.ceil(Math.sqrt(items.length)));
  const rows = Math.ceil(items.length / cols);
  return items.map((item, idx) => {
    const col = idx % cols;
    const row = Math.floor(idx / cols);
    const leftPct = Math.round(16 + ((col + 0.5) / cols) * 68);
    const topPct = Math.round(18 + ((row + 0.5) / rows) * 64);
    return { ...item, leftPct, topPct };
  });
}

export function ProviderPage({ role, onNotify }) {
  const canManage = role === 'owner' || role === 'manager';
  const isOwner = role === 'owner';

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [saving, setSaving] = useState(false);

  const [form, setForm] = useState({
    name: '',
    offPeakRate: '0.09',
    shoulderRate: '0.15',
    peakRate: '0.26',
    peakStartHour: '16',
    peakEndHour: '21',
    maxGridCapacityKw: '500',
  });

  const currentMonth = new Date().toISOString().slice(0, 7);
  const [invoiceForm, setInvoiceForm] = useState({
    facilityId: '',
    billingMonth: currentMonth,
    kwhUsed: '',
    amountUsd: '',
    note: '',
  });

  const [notifyForm, setNotifyForm] = useState({
    facilityId: 'all',
    severity: 'WARNING',
    title: '',
    message: '',
  });

  const loadProvider = useCallback(async () => {
    setError('');
    try {
      const res = await apiRequest('/providers/dashboard');
      setData(res);
    } catch (cause) {
      setError(cause.message || 'Unable to load provider dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProvider();
  }, [loadProvider]);

  async function createPlan(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await apiRequest('/providers/tariffs', {
        method: 'POST',
        body: {
          name: form.name,
          offPeakRate: Number(form.offPeakRate),
          shoulderRate: Number(form.shoulderRate),
          peakRate: Number(form.peakRate),
          peakStartHour: Number(form.peakStartHour),
          peakEndHour: Number(form.peakEndHour),
          maxGridCapacityKw: Number(form.maxGridCapacityKw),
        },
      });
      setModalOpen(false);
      setForm({
        name: '',
        offPeakRate: '0.09',
        shoulderRate: '0.15',
        peakRate: '0.26',
        peakStartHour: '16',
        peakEndHour: '21',
        maxGridCapacityKw: '500',
      });
      onNotify?.('Provider tariff plan created.');
      await loadProvider();
    } catch (cause) {
      setError(cause.message || 'Unable to create tariff plan.');
    } finally {
      setSaving(false);
    }
  }

  async function reviewConnection(facilityId, status) {
    try {
      await apiRequest(`/providers/connections/${facilityId}`, {
        method: 'PATCH',
        body: { status },
      });
      onNotify?.(status === 'APPROVED' ? 'Connection request accepted.' : 'Connection request rejected.');
      await loadProvider();
    } catch (cause) {
      setError(cause.message || 'Unable to update connection request.');
    }
  }

  function openInvoiceModal(facility = null) {
    const target = facility ?? data?.connectedFacilities?.[0];
    setInvoiceForm({
      facilityId: target?.id ?? '',
      billingMonth: currentMonth,
      kwhUsed: target?.estimatedMonthlyKwh ? String(target.estimatedMonthlyKwh) : '',
      amountUsd: target?.estimatedMonthlyBillUsd ? String(target.estimatedMonthlyBillUsd) : '',
      note: '',
    });
    setInvoiceOpen(true);
  }

  async function issueInvoice(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await apiRequest('/providers/invoices', {
        method: 'POST',
        body: {
          facilityId: invoiceForm.facilityId,
          billingMonth: invoiceForm.billingMonth,
          ...(invoiceForm.kwhUsed ? { kwhUsed: Number(invoiceForm.kwhUsed) } : {}),
          ...(invoiceForm.amountUsd ? { amountUsd: Number(invoiceForm.amountUsd) } : {}),
          note: invoiceForm.note,
        },
      });
      setInvoiceOpen(false);
      onNotify?.('Monthly check issued to customer organization.');
      await loadProvider();
    } catch (cause) {
      setError(cause.message || 'Unable to issue monthly check.');
    } finally {
      setSaving(false);
    }
  }

  async function sendGridNotification(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const res = await apiRequest('/providers/notifications', {
        method: 'POST',
        body: notifyForm,
      });
      setNotifyOpen(false);
      setNotifyForm({ facilityId: 'all', severity: 'WARNING', title: '', message: '' });
      onNotify?.(`Notification sent to ${res.sentCount} connected facility(ies).`);
    } catch (cause) {
      setError(cause.message || 'Unable to send notification.');
    } finally {
      setSaving(false);
    }
  }

  async function deletePlan(planId) {
    try {
      await apiRequest(`/providers/tariffs/${planId}`, { method: 'DELETE' });
      onNotify?.('Tariff plan removed.');
      await loadProvider();
    } catch (cause) {
      setError(cause.message || 'Unable to delete tariff plan.');
    }
  }

  const connected = data?.connectedFacilities ?? [];
  const mapPins = spreadMapPositions(connected);
  const invoices = data?.invoices ?? [];
  const isPaidForMonth = (facilityId, month = currentMonth) =>
    invoices.some((inv) => inv.facilityId === facilityId && inv.billingMonth === month && inv.status === 'PAID');

  return (
    <div className="module-page" style={{ display: 'grid', gap: 16 }}>
      <Card style={{ padding: 18 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <div>
            <Badge tone="green" dot>ELECTRICITY PROVIDER COMPANY</Badge>
            <h1 style={{ margin: '6px 0 4px', fontSize: 22 }}>Grid Supply, Map & Monthly Billing</h1>
            <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13 }}>
              Approve customer grid connections, view connected organizations on the grid map, send grid notifications, and issue monthly checks.
            </p>
          </div>
          {canManage && !error && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {connected.length > 0 && (
                <>
                  <Button variant="secondary" onClick={() => setNotifyOpen(true)}>Send notification</Button>
                  <Button variant="secondary" onClick={() => openInvoiceModal()}>Issue monthly check</Button>
                </>
              )}
              <Button variant="primary" onClick={() => setModalOpen(true)}>New tariff plan</Button>
            </div>
          )}
        </div>
        {error && <p className="form-error" role="alert" style={{ marginTop: 10 }}>{error}</p>}
      </Card>

      {loading ? (
        <Skeleton className="chart-skeleton" />
      ) : error ? null : (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
            <Card style={{ padding: 16 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Pending requests</span>
              <h2 style={{ margin: '6px 0 0', fontSize: 24 }}>{data?.summary?.pendingCount ?? 0}</h2>
            </Card>
            <Card style={{ padding: 16 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Connected facilities</span>
              <h2 style={{ margin: '6px 0 0', fontSize: 24 }}>{data?.summary?.connectedCount ?? 0}</h2>
            </Card>
            <Card style={{ padding: 16 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Latest recorded grid load</span>
              <h2 style={{ margin: '6px 0 0', fontSize: 24 }}>{data?.summary?.totalGridLoadKw == null ? '—' : `${data.summary.totalGridLoadKw} kW`}</h2>
            </Card>
            <Card style={{ padding: 16 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Billed / Paid</span>
              <h2 style={{ margin: '6px 0 0', fontSize: 20 }}>
                ${data?.summary?.totalBilledUsd ?? 0} <small style={{ fontSize: 12, color: '#15803d' }}>({data?.summary?.totalPaidUsd ?? 0} paid)</small>
              </h2>
            </Card>
          </div>

          {data?.pendingRequests?.length > 0 && (
            <Card style={{ padding: 18, borderLeft: '4px solid #d97706' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <h3 style={{ margin: 0 }}>Pending Connection Requests</h3>
                <Badge tone="warning">{data.pendingRequests.length} awaiting approval</Badge>
              </div>
              <DataTable
                columns={[
                  { key: 'org', label: 'Organization', render: (c) => <span><strong>{c.organizationName}</strong><br /><small style={{ color: 'var(--muted)' }}>{c.organizationCategory}</small></span> },
                  { key: 'fac', label: 'Facility', render: (c) => `${c.name} (${c.facilityType})` },
                  { key: 'plan', label: 'Requested Plan', render: (c) => <Badge tone="muted">{c.tariffPlanName}</Badge> },
                  { key: 'load', label: 'Latest recorded load', render: (c) => c.currentLoadKw == null ? 'No recent meter data' : `${c.currentLoadKw} kW` },
                  {
                    key: 'decision',
                    label: '',
                    render: (c) => canManage ? (
                      <div style={{ display: 'flex', gap: 8 }}>
                        <Button size="sm" variant="primary" onClick={() => reviewConnection(c.id, 'APPROVED')}>Accept</Button>
                        <Button size="sm" variant="plain" onClick={() => reviewConnection(c.id, 'REJECTED')}>Reject</Button>
                      </div>
                    ) : null,
                  },
                ]}
                rows={data.pendingRequests}
              />
            </Card>
          )}

          <Card style={{ padding: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 style={{ margin: 0 }}>Connected Grid Map (Visual Overview)</h3>
              <Badge tone="muted">{connected.length} connected site(s)</Badge>
            </div>
            <div className="facility-map-canvas" style={{ minHeight: 320, borderRadius: 12, border: '1px solid #e4ebe2' }}>
              <div className="facility-map-grid" />
              {mapPins.length === 0 ? (
                <div className="empty-state">
                  <h3>No connected facilities on the grid map</h3>
                  <p>Accept a consumer organization’s connection request to display their facility on the grid map.</p>
                </div>
              ) : (
                mapPins.map((fac) => (
                  <div
                    key={fac.id}
                    className="facility-map-pin"
                    style={{ left: `${fac.leftPct}%`, top: `${fac.topPct}%`, cursor: 'default' }}
                  >
                    <span className="facility-pin-dot" />
                    <span className="facility-pin-label">
                      {fac.name} · {fac.currentLoadKw == null ? 'No recent reading' : `${fac.currentLoadKw} kW`} <small style={{ color: 'var(--muted)', fontWeight: 500 }}>({fac.organizationName})</small>
                    </span>
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card style={{ padding: 18 }}>
            <h3 style={{ margin: '0 0 12px' }}>All Connected Consumer Facilities</h3>
            <DataTable
              columns={[
                { key: 'org', label: 'Organization', render: (c) => <span><strong>{c.organizationName}</strong><br /><small style={{ color: 'var(--muted)' }}>{c.organizationCategory}</small></span> },
                { key: 'fac', label: 'Facility', render: (c) => <span><strong>{c.name}</strong><br /><small style={{ color: 'var(--muted)' }}>{c.facilityType} · {c.address || '—'}</small></span> },
                { key: 'plan', label: 'Tariff Plan', render: (c) => <Badge tone="muted">{c.tariffPlanName}</Badge> },
                { key: 'load', label: 'Latest recorded load', render: (c) => <strong>{c.currentLoadKw == null ? 'No recent reading' : `${c.currentLoadKw} kW`}</strong> },
                { key: 'bill', label: 'Last 30 Days', render: (c) => c.estimatedMonthlyKwh == null ? 'No recent meter data' : `${c.estimatedMonthlyKwh.toLocaleString()} kWh ($${c.estimatedMonthlyBillUsd})` },
                {
                  key: 'actions',
                  label: '',
                  render: (c) => canManage ? (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {isPaidForMonth(c.id) ? (
                        <Badge tone="success">Paid ({currentMonth})</Badge>
                      ) : (
                        <Button size="sm" variant="primary" onClick={() => openInvoiceModal(c)}>Issue check</Button>
                      )}
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setNotifyForm({ facilityId: c.id, severity: 'WARNING', title: '', message: '' });
                          setNotifyOpen(true);
                        }}
                      >
                        Notify
                      </Button>
                    </div>
                  ) : null,
                },
              ]}
              rows={connected}
              emptyTitle="No connected facilities yet"
              emptyDescription="Once you accept a connection request, all connected facilities and billing controls appear here."
            />
          </Card>

          <Card style={{ padding: 18 }}>
            <h3 style={{ margin: '0 0 12px' }}>Monthly Checks Issued to Organizations</h3>
            <DataTable
              columns={[
                { key: 'org', label: 'Organization', render: (inv) => inv.consumerOrganization?.name ?? '—' },
                { key: 'fac', label: 'Facility', render: (inv) => inv.facility?.name ?? '—' },
                { key: 'month', label: 'Month', render: (inv) => inv.billingMonth },
                { key: 'kwh', label: 'Usage', render: (inv) => `${Number(inv.kwhUsed).toLocaleString()} kWh` },
                { key: 'amt', label: 'Amount', render: (inv) => <strong>${inv.amountUsd}</strong> },
                {
                  key: 'status',
                  label: 'Status',
                  render: (inv) => <Badge tone={inv.status === 'PAID' ? 'success' : 'warning'}>{inv.status}</Badge>,
                },
              ]}
              rows={invoices}
              emptyTitle="No monthly checks issued yet"
              emptyDescription="Issue a monthly electricity check to any approved connected facility."
            />
          </Card>

          <Card style={{ padding: 18 }}>
            <h3 style={{ margin: '0 0 12px' }}>Published TOU Tariff Plans</h3>
            <DataTable
              columns={[
                { key: 'name', label: 'Plan Name', render: (p) => <strong>{p.name}</strong> },
                { key: 'rates', label: 'Off-Peak / Shoulder / Peak', render: (p) => `$${p.offPeakRate} / $${p.shoulderRate} / $${p.peakRate} per kWh` },
                { key: 'window', label: 'Peak Window', render: (p) => `${String(p.peakStartHour).padStart(2, '0')}:00–${String(p.peakEndHour).padStart(2, '0')}:00` },
                { key: 'cap', label: 'Max Capacity', render: (p) => `${p.maxGridCapacityKw} kW` },
                { key: 'count', label: 'Connected Sites', render: (p) => p._count?.facilities ?? 0 },
                {
                  key: 'action',
                  label: '',
                  render: (p) => isOwner ? <Button size="sm" variant="plain" onClick={() => deletePlan(p.id)}>Delete</Button> : null,
                },
              ]}
              rows={data?.tariffPlans ?? []}
              emptyTitle="No tariff plans yet"
              emptyDescription="Create a tariff plan so consumer organizations can connect their facilities to your grid."
            />
          </Card>
        </>
      )}

      <Modal open={modalOpen} title="Create Provider Tariff Plan" onClose={() => setModalOpen(false)}>
        <form onSubmit={createPlan} style={{ display: 'grid', gap: 12 }}>
          <TextInput label="Plan name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            <TextInput label="Off-peak ($/kWh)" type="number" step="0.01" min="0.01" value={form.offPeakRate} onChange={(e) => setForm({ ...form, offPeakRate: e.target.value })} />
            <TextInput label="Shoulder ($/kWh)" type="number" step="0.01" min="0.01" value={form.shoulderRate} onChange={(e) => setForm({ ...form, shoulderRate: e.target.value })} />
            <TextInput label="Peak ($/kWh)" type="number" step="0.01" min="0.01" value={form.peakRate} onChange={(e) => setForm({ ...form, peakRate: e.target.value })} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
            <TextInput label="Peak start hr" type="number" min="0" max="23" value={form.peakStartHour} onChange={(e) => setForm({ ...form, peakStartHour: e.target.value })} />
            <TextInput label="Peak end hr" type="number" min="0" max="23" value={form.peakEndHour} onChange={(e) => setForm({ ...form, peakEndHour: e.target.value })} />
            <TextInput label="Max capacity (kW)" type="number" min="10" value={form.maxGridCapacityKw} onChange={(e) => setForm({ ...form, maxGridCapacityKw: e.target.value })} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={saving}>{saving ? 'Saving…' : 'Create plan'}</Button>
          </div>
        </form>
      </Modal>

      <Modal open={invoiceOpen} title="Issue Monthly Electricity Check" onClose={() => setInvoiceOpen(false)}>
        <form onSubmit={issueInvoice} style={{ display: 'grid', gap: 12 }}>
          <Select
            label="Connected facility"
            value={invoiceForm.facilityId}
            onChange={(e) => {
              const fac = connected.find((c) => c.id === e.target.value);
              setInvoiceForm({
                ...invoiceForm,
                facilityId: e.target.value,
                kwhUsed: fac?.estimatedMonthlyKwh ? String(fac.estimatedMonthlyKwh) : '',
                amountUsd: fac?.estimatedMonthlyBillUsd ? String(fac.estimatedMonthlyBillUsd) : '',
              });
            }}
            options={connected.map((c) => ({ value: c.id, label: `${c.organizationName} — ${c.name}` }))}
          />
          <TextInput
            label="Billing month (YYYY-MM)"
            required
            value={invoiceForm.billingMonth}
            onChange={(e) => setInvoiceForm({ ...invoiceForm, billingMonth: e.target.value })}
          />
          {isPaidForMonth(invoiceForm.facilityId, invoiceForm.billingMonth) && (
            <p className="form-error" role="alert">
              A monthly check for this facility and month ({invoiceForm.billingMonth}) has already been paid.
            </p>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <TextInput label="kWh used" type="number" step="0.1" min="0.1" required value={invoiceForm.kwhUsed} onChange={(e) => setInvoiceForm({ ...invoiceForm, kwhUsed: e.target.value })} />
            <TextInput label="Amount due ($)" type="number" step="0.01" value={invoiceForm.amountUsd} onChange={(e) => setInvoiceForm({ ...invoiceForm, amountUsd: e.target.value })} />
          </div>
          <TextInput label="Note (optional)" value={invoiceForm.note} onChange={(e) => setInvoiceForm({ ...invoiceForm, note: e.target.value })} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="secondary" onClick={() => setInvoiceOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={saving || isPaidForMonth(invoiceForm.facilityId, invoiceForm.billingMonth)}>
              {saving ? 'Issuing…' : 'Issue check'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal open={notifyOpen} title="Send Grid Notification to Customers" onClose={() => setNotifyOpen(false)}>
        <form onSubmit={sendGridNotification} style={{ display: 'grid', gap: 12 }}>
          <Select
            label="Target facility"
            value={notifyForm.facilityId}
            onChange={(e) => setNotifyForm({ ...notifyForm, facilityId: e.target.value })}
            options={[
              { value: 'all', label: 'All connected facilities' },
              ...connected.map((c) => ({ value: c.id, label: `${c.organizationName} — ${c.name}` })),
            ]}
          />
          <Select
            label="Severity"
            value={notifyForm.severity}
            onChange={(e) => setNotifyForm({ ...notifyForm, severity: e.target.value })}
            options={[
              { value: 'INFO', label: 'Info' },
              { value: 'WARNING', label: 'Warning' },
              { value: 'CRITICAL', label: 'Critical' },
            ]}
          />
          <TextInput label="Title" required value={notifyForm.title} onChange={(e) => setNotifyForm({ ...notifyForm, title: e.target.value })} />
          <TextInput label="Message" required value={notifyForm.message} onChange={(e) => setNotifyForm({ ...notifyForm, message: e.target.value })} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="secondary" onClick={() => setNotifyOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={saving}>{saving ? 'Sending…' : 'Send notification'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
