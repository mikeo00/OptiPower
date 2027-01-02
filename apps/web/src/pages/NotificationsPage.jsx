import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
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
import { PayInvoiceDialog } from '../components/PayInvoiceDialog.jsx';
import { apiRequest } from '../lib/api.js';
import { useLatestLoad, usePolling, useSocketEvents } from '../lib/live.js';

const SEVERITY_TONE = { INFO: 'neutral', WARNING: 'warning', CRITICAL: 'danger' };
const STATUS_TONE = { OPEN: 'danger', ACKNOWLEDGED: 'warning', RESOLVED: 'success' };

export function NotificationsPage({ role, onNotify }) {
  const canManage = role === 'owner' || role === 'manager' || role === 'technician';
  const canAcknowledge = canManage || role === 'support';
  const isOwnerOrManager = role === 'owner' || role === 'manager';
  const navigate = useNavigate();

  const [statusFilter, setStatusFilter] = useState('all');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [facilityFilter, setFacilityFilter] = useState(() => new globalThis.URLSearchParams(window.location.search).get('facilityId') || 'all');
  const [unreadOnly, setUnreadOnly] = useState(false);

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [payTarget, setPayTarget] = useState(null);
  const [form, setForm] = useState({
    facilityId: '',
    category: 'HIGH_CONSUMPTION',
    severity: 'WARNING',
    title: '',
    message: '',
    emailRecipient: '',
  });

  const beginAlerts = useLatestLoad();
  const loadAlerts = useCallback(async () => {
    const isCurrent = beginAlerts();
    setError('');
    try {
      const params = new globalThis.URLSearchParams();
      if (statusFilter !== 'all') params.set('status', statusFilter);
      if (severityFilter !== 'all') params.set('severity', severityFilter);
      if (categoryFilter !== 'all') params.set('category', categoryFilter);
      if (facilityFilter !== 'all') params.set('facilityId', facilityFilter);
      if (unreadOnly) params.set('unreadOnly', 'true');
      const res = await apiRequest(`/alerts?${params.toString()}`);
      if (!isCurrent()) return;
      setData(res);
    } catch (cause) {
      if (isCurrent()) setError(cause.message || 'Unable to load notifications.');
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [statusFilter, severityFilter, categoryFilter, facilityFilter, unreadOnly, beginAlerts]);

  useEffect(() => {
    setLoading(true);
    loadAlerts();
  }, [loadAlerts]);

  useSocketEvents({ 'alert:created': loadAlerts, 'alert:updated': loadAlerts });
  usePolling(loadAlerts, 60_000);

  async function createNewAlert(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await apiRequest('/alerts', {
        method: 'POST',
        body: {
          facilityId: form.facilityId || null,
          category: form.category,
          severity: form.severity,
          title: form.title,
          message: form.message,
          emailRecipient: form.emailRecipient.trim() || null,
        },
      });
      setModalOpen(false);
      setForm({ facilityId: '', category: 'HIGH_CONSUMPTION', severity: 'WARNING', title: '', message: '', emailRecipient: '' });
      onNotify?.('Alert created.');
      await loadAlerts();
    } catch (cause) {
      setError(cause.message || 'Unable to create alert.');
    } finally {
      setSaving(false);
    }
  }

  async function updateAlert(alertId, action) {
    try {
      await apiRequest(`/alerts/${alertId}/${action}`, { method: 'PATCH' });
      onNotify?.(`Alert ${action === 'read' ? 'marked as read' : `${action}d`}.`);
      await loadAlerts();
    } catch (cause) {
      setError(cause.message || 'Unable to update alert.');
    }
  }

  async function markAllRead() {
    try {
      await apiRequest('/alerts/mark-all-read', { method: 'POST' });
      onNotify?.('All notifications marked as read.');
      await loadAlerts();
    } catch (cause) {
      setError(cause.message || 'Unable to mark notifications as read.');
    }
  }

  const facilityOptions = [
    { value: 'all', label: 'All facilities' },
    ...(data?.facilities ?? []).map((f) => ({ value: f.id, label: f.name })),
  ];
  const categoryOptions = [
    { value: 'all', label: 'All categories' },
    ...(data?.categories ?? []).map((c) => ({ value: c, label: c.replace(/_/g, ' ') })),
  ];

  return (
    <div className="module-page" style={{ display: 'grid', gap: 16 }}>
      <Card style={{ padding: 18 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <div>
            <Badge tone="warning" dot>ALERT MANAGEMENT</Badge>
            <h1 style={{ margin: '6px 0 4px', fontSize: 22 }}>
              Notifications & Alerts {data?.unreadCount > 0 && <Badge tone="danger">{data.unreadCount} unread</Badge>}
            </h1>
            <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13 }}>
              Real-time operational alerts, equipment warnings, and external email delivery tracking.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {data?.unreadCount > 0 && (
              <Button variant="secondary" onClick={markAllRead}>Mark all read</Button>
            )}
            {canManage && (
              <Button variant="primary" onClick={() => setModalOpen(true)}>Create alert</Button>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 14, alignItems: 'flex-end' }}>
          <Select
            label="Status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            options={[
              { value: 'all', label: 'All statuses' },
              { value: 'OPEN', label: 'Open' },
              { value: 'ACKNOWLEDGED', label: 'Acknowledged' },
              { value: 'RESOLVED', label: 'Resolved' },
            ]}
          />
          <Select
            label="Severity"
            value={severityFilter}
            onChange={(e) => setSeverityFilter(e.target.value)}
            options={[
              { value: 'all', label: 'All severities' },
              { value: 'CRITICAL', label: 'Critical' },
              { value: 'WARNING', label: 'Warning' },
              { value: 'INFO', label: 'Info' },
            ]}
          />
          <Select label="Category" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value)} options={categoryOptions} />
          <Select label="Facility" value={facilityFilter} onChange={(e) => setFacilityFilter(e.target.value)} options={facilityOptions} />
          <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, paddingBottom: 8 }}>
            <input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} />
            Unread only
          </label>
        </div>
        {error && <p className="form-error" role="alert" style={{ marginTop: 10 }}>{error}</p>}
      </Card>

      {loading ? (
        <div style={{ display: 'grid', gap: 10 }}>
          <Skeleton className="kpi-skeleton" />
          <Skeleton className="kpi-skeleton" />
        </div>
      ) : !(data?.alerts?.length) ? (
        <Card style={{ padding: 24 }}>
          <EmptyState
            icon="notifications"
            title="No matching alerts"
            description="Operational alerts from telemetry anomalies, equipment faults, or manual triggers will appear here in real time."
          />
        </Card>
      ) : (
        <div style={{ display: 'grid', gap: 10 }}>
          {data.alerts.map((alert) => (
            <Card
              key={alert.id}
              style={{
                padding: 16,
                borderLeft: alert.isRead ? '3px solid #cbd5e1' : '4px solid #16a34a',
                display: 'flex',
                flexWrap: 'wrap',
                gap: 12,
                alignItems: 'center',
                justifyContent: 'space-between',
              }}
            >
              <div style={{ flex: '1 1 460px', display: 'grid', gap: 5 }}>
                <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                  <Badge tone={SEVERITY_TONE[alert.severity] ?? 'neutral'}>{alert.severity}</Badge>
                  <Badge tone={STATUS_TONE[alert.status] ?? 'neutral'}>{alert.status}</Badge>
                  <Badge tone="muted">{alert.category.replace(/_/g, ' ')}</Badge>
                  {!alert.isRead && <Badge tone="success">NEW</Badge>}
                  <strong style={{ fontSize: 14 }}>{alert.title}</strong>
                </div>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>{alert.message}</p>
                <small style={{ color: 'var(--muted)' }}>
                  {alert.facility?.name ?? 'Organization-wide'}
                  {alert.asset ? ` · ${alert.asset.name}` : ''}
                  {' · '}
                  {new Date(alert.createdAt).toLocaleString()}
                  {alert.emailRecipient ? ` · Email (${alert.emailRecipient}): ${alert.emailStatus}` : ''}
                  {alert.emailError ? ` (${alert.emailError})` : ''}
                </small>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {!alert.isRead && (
                  <Button size="sm" variant="plain" onClick={() => updateAlert(alert.id, 'read')}>Mark read</Button>
                )}
                {isOwnerOrManager && alert.metadata?.invoiceId && alert.status !== 'RESOLVED' && (
                  <Button size="sm" variant="primary" onClick={() => setPayTarget({ id: alert.metadata.invoiceId, description: alert.message })}>Pay</Button>
                )}
                {canAcknowledge && !alert.metadata?.invoiceId && alert.status === 'OPEN' && (
                  <Button size="sm" variant="secondary" onClick={() => updateAlert(alert.id, 'acknowledge')}>Acknowledge</Button>
                )}
                {canManage && !alert.metadata?.invoiceId && alert.status !== 'RESOLVED' && (
                  <Button size="sm" variant="primary" onClick={() => updateAlert(alert.id, 'resolve')}>Resolve</Button>
                )}
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    navigate('/support', {
                      state: {
                        prefillTicket: {
                          subject: `Action: ${alert.title}`,
                          category: 'OPERATIONAL',
                          priority: alert.severity === 'CRITICAL' ? 'URGENT' : 'HIGH',
                          facilityId: alert.facilityId ?? '',
                          alertId: alert.id,
                          initialMessage: `Escalated from alert: ${alert.message}`,
                        },
                      },
                    })
                  }
                >
                  Open ticket to member
                </Button>
                {isOwnerOrManager && (alert.metadata?.fromProviderId || (alert.facility?.providerConnectionStatus === 'APPROVED' && alert.facility?.providerId)) && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() =>
                      navigate('/support', {
                        state: {
                          prefillTicket: {
                            subject: `Provider inquiry: ${alert.title}`,
                            category: 'OPERATIONAL',
                            priority: alert.severity === 'CRITICAL' ? 'URGENT' : 'HIGH',
                            facilityId: alert.facilityId ?? '',
                            alertId: alert.id,
                            targetOrganizationId: alert.metadata?.fromProviderId ?? alert.facility?.providerId,
                            initialMessage: `Regarding alert: ${alert.message}`,
                          },
                        },
                      })
                    }
                  >
                    Discuss with provider
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      <PayInvoiceDialog invoice={payTarget} onClose={() => setPayTarget(null)} onPaid={() => { onNotify?.('Monthly check paid.'); loadAlerts(); }} onError={setError} />

      <Modal error={error}
        open={modalOpen}
        title="Create Operational Alert"
        description="Log an alert for a facility or asset and optionally notify an email recipient."
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={createNewAlert} style={{ display: 'grid', gap: 12 }}>
          <Select
            label="Facility (optional)"
            value={form.facilityId}
            onChange={(e) => setForm({ ...form, facilityId: e.target.value })}
            options={[{ value: '', label: 'Organization-wide' }, ...(data?.facilities ?? []).map((f) => ({ value: f.id, label: f.name }))]}
          />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <Select
              label="Category"
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              options={(data?.categories ?? []).map((c) => ({ value: c, label: c.replace(/_/g, ' ') }))}
            />
            <Select
              label="Severity"
              value={form.severity}
              onChange={(e) => setForm({ ...form, severity: e.target.value })}
              options={[
                { value: 'INFO', label: 'Info' },
                { value: 'WARNING', label: 'Warning' },
                { value: 'CRITICAL', label: 'Critical' },
              ]}
            />
          </div>
          <TextInput label="Title" required value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <TextInput label="Message" required value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
          <TextInput
            label="Email notification recipient (optional)"
            type="email"
            placeholder="ops@company.com"
            value={form.emailRecipient}
            onChange={(e) => setForm({ ...form, emailRecipient: e.target.value })}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={saving}>{saving ? 'Creating…' : 'Create alert'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
