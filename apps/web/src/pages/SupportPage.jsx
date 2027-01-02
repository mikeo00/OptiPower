import { useCallback, useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import {
  Badge,
  Button,
  Card,
  DataTable,
  EmptyState,
  Modal,
  Select,
  Skeleton,
  TextInput,
} from '../components/ui/index.jsx';
import { apiRequest } from '../lib/api.js';
import { useLatestLoad, useSocketEvents } from '../lib/live.js';

const STATUS_TONE = {
  OPEN: 'danger',
  IN_PROGRESS: 'warning',
  WAITING_ON_CUSTOMER: 'neutral',
  RESOLVED: 'success',
  CLOSED: 'muted',
};

const PRIORITY_TONE = { LOW: 'muted', MEDIUM: 'neutral', HIGH: 'warning', URGENT: 'danger' };

export function SupportPage({ role, onNotify }) {
  const isStaff = role === 'owner' || role === 'manager' || role === 'support';
  const isOwnerOrManager = role === 'owner' || role === 'manager';
  const location = useLocation();

  const [statusFilter, setStatusFilter] = useState('all');
  const [data, setData] = useState(null);
  const [selectedTicketId, setSelectedTicketId] = useState('');
  const [activeTicket, setActiveTicket] = useState(null);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [replyBody, setReplyBody] = useState('');
  const [isInternalNote, setIsInternalNote] = useState(false);
  const [creatingTicket, setCreatingTicket] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');

  const [activity, setActivity] = useState([]);
  useEffect(() => {
    if (isStaff) apiRequest('/audit-logs?limit=20').then((result) => setActivity(result.logs ?? [])).catch((cause) => setError(cause.message));
  }, [isStaff]);

  const [ticketForm, setTicketForm] = useState({
    subject: '',
    category: 'OPERATIONAL',
    priority: 'MEDIUM',
    facilityId: '',
    assignedToId: '',
    targetOrganizationId: '',
    alertId: '',
    initialMessage: '',
  });

  useEffect(() => {
    const prefill = location.state?.prefillTicket;
    if (!prefill) return;
    setTicketForm({
      subject: prefill.subject ?? '',
      category: prefill.category ?? 'OPERATIONAL',
      priority: prefill.priority ?? 'MEDIUM',
      facilityId: prefill.facilityId ?? '',
      assignedToId: prefill.assignedToId ?? '',
      targetOrganizationId: prefill.targetOrganizationId ?? '',
      alertId: prefill.alertId ?? '',
      initialMessage: prefill.initialMessage ?? '',
    });
    setModalOpen(true);
  }, [location.state]);

  const beginTickets = useLatestLoad();
  const loadTickets = useCallback(async () => {
    const isCurrent = beginTickets();
    setError('');
    try {
      const params = statusFilter !== 'all' ? `?status=${statusFilter}` : '';
      const res = await apiRequest(`/support/tickets${params}`);
      if (!isCurrent()) return;
      setData(res);
      setSelectedTicketId((prev) => {
        if (prev && res.tickets?.some((t) => t.id === prev)) return prev;
        return res.tickets?.[0]?.id ?? '';
      });
    } catch (cause) {
      if (isCurrent()) setError(cause.message || 'Unable to load support tickets.');
    } finally {
      if (isCurrent()) setLoading(false);
    }
  }, [statusFilter, beginTickets]);

  const beginTicketDetail = useLatestLoad();
  const loadTicketDetail = useCallback(async (ticketId) => {
    const isCurrent = beginTicketDetail();
    if (!ticketId) {
      setActiveTicket(null);
      return;
    }
    try {
      const res = await apiRequest(`/support/tickets/${ticketId}`);
      if (!isCurrent()) return;
      setActiveTicket(res.ticket);
    } catch (cause) {
      if (isCurrent()) setError(cause.message || 'Unable to load ticket conversation.');
    }
  }, [beginTicketDetail]);

  useEffect(() => {
    setLoading(true);
    loadTickets();
  }, [loadTickets]);

  useEffect(() => {
    loadTicketDetail(selectedTicketId);
  }, [selectedTicketId, loadTicketDetail]);

  useSocketEvents({
    'support:ticket_created': () => loadTickets(),
    'support:ticket_updated': (ticket) => {
      loadTickets();
      if (ticket.id === selectedTicketId) loadTicketDetail(ticket.id);
    },
    'support:message': (payload) => {
      loadTickets();
      if (payload.ticketId === selectedTicketId) loadTicketDetail(payload.ticketId);
    },
  });

  async function createTicket(event) {
    event.preventDefault();
    if (creatingTicket) return;
    setCreatingTicket(true);
    setError('');
    try {
      const res = await apiRequest('/support/tickets', {
        method: 'POST',
        body: {
          subject: ticketForm.subject,
          category: ticketForm.category,
          priority: ticketForm.priority,
          facilityId: ticketForm.facilityId || null,
          assignedToId: ticketForm.assignedToId || null,
          targetOrganizationId: ticketForm.targetOrganizationId || null,
          alertId: ticketForm.alertId || null,
          initialMessage: ticketForm.initialMessage,
        },
      });
      setModalOpen(false);
      setTicketForm({
        subject: '',
        category: 'OPERATIONAL',
        priority: 'MEDIUM',
        facilityId: '',
        assignedToId: '',
        targetOrganizationId: '',
        alertId: '',
        initialMessage: '',
      });
      setSelectedTicketId(res.ticket.id);
      onNotify?.('Support ticket created.');
      await loadTickets();
    } catch (cause) {
      setError(cause.message || 'Unable to create ticket.');
    } finally {
      setCreatingTicket(false);
    }
  }

  async function updateTicket(patch) {
    if (!activeTicket) return;
    try {
      await apiRequest(`/support/tickets/${activeTicket.id}`, {
        method: 'PATCH',
        body: patch,
      });
      onNotify?.('Ticket updated.');
      await loadTickets();
      await loadTicketDetail(activeTicket.id);
    } catch (cause) {
      setError(cause.message || 'Unable to update ticket.');
    }
  }

  async function sendMessage(event) {
    event.preventDefault();
    if (!activeTicket || !replyBody.trim()) return;
    setSending(true);
    try {
      await apiRequest(`/support/tickets/${activeTicket.id}/messages`, {
        method: 'POST',
        body: { body: replyBody.trim(), isInternalNote },
      });
      setReplyBody('');
      setIsInternalNote(false);
      await loadTicketDetail(activeTicket.id);
    } catch (cause) {
      setError(cause.message || 'Unable to send message.');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="module-page" style={{ display: 'grid', gap: 16 }}>
      <Card style={{ padding: 18 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <div>
            <Badge tone="success" dot>SUPPORT & OPERATIONS</Badge>
            <h1 style={{ margin: '6px 0 4px', fontSize: 22 }}>Support Center & Live Chat</h1>
            <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13 }}>
              Tenant-isolated support tickets, real-time messaging, assignment tracking, and operational alert logs.
            </p>
          </div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end' }}>
            <Select
              label="Filter status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              options={[
                { value: 'all', label: 'All tickets' },
                { value: 'OPEN', label: 'Open' },
                { value: 'IN_PROGRESS', label: 'In Progress' },
                { value: 'WAITING_ON_CUSTOMER', label: 'Waiting on Customer' },
                { value: 'RESOLVED', label: 'Resolved' },
                { value: 'CLOSED', label: 'Closed' },
              ]}
            />
            <Button variant="primary" onClick={() => setModalOpen(true)}>New support ticket</Button>
          </div>
        </div>
        {error && <p className="form-error" role="alert" style={{ marginTop: 10 }}>{error}</p>}
      </Card>

      {loading ? (
        <Skeleton className="chart-skeleton" />
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(280px, 1fr) minmax(380px, 2fr)', gap: 14, alignItems: 'start' }}>
          <Card style={{ padding: 14, display: 'grid', gap: 8 }}>
            <h3 style={{ margin: '0 0 4px', fontSize: 15 }}>Tickets ({data?.tickets?.length ?? 0})</h3>
            {!(data?.tickets?.length) ? (
              <EmptyState icon="support" title="No support tickets" description="Create a ticket to start a conversation with support." />
            ) : (
              data.tickets.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setSelectedTicketId(t.id)}
                  style={{
                    textAlign: 'left',
                    padding: 12,
                    borderRadius: 10,
                    border: t.id === selectedTicketId ? '1.5px solid #24513a' : '1px solid #e4ebe2',
                    background: t.id === selectedTicketId ? '#f2f7f0' : '#fff',
                    display: 'grid',
                    gap: 4,
                  }}
                >
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    <Badge tone={STATUS_TONE[t.status] ?? 'neutral'}>{t.status.replace(/_/g, ' ')}</Badge>
                    <Badge tone={PRIORITY_TONE[t.priority] ?? 'neutral'}>{t.priority}</Badge>
                    {t.targetOrganization && <Badge tone="green">To: {t.targetOrganization.name}</Badge>}
                  </div>
                  <strong style={{ fontSize: 13 }}>{t.subject}</strong>
                  <small style={{ color: 'var(--muted)' }}>
                    {t.facility?.name ?? 'Workspace'} · {t._count?.messages ?? 0} msg(s)
                    {t.assignedTo ? ` · Assigned: ${t.assignedTo.fullName}` : ''}
                  </small>
                </button>
              ))
            )}
          </Card>

          <Card style={{ padding: 18, display: 'grid', gap: 14 }}>
            {!activeTicket ? (
              <EmptyState icon="support" title="Select a ticket" description="Choose a ticket from the list to view conversation history." />
            ) : (
              <>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid #edf0ec', paddingBottom: 12 }}>
                  <div>
                    <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 4 }}>
                      <Badge tone={STATUS_TONE[activeTicket.status] ?? 'neutral'}>{activeTicket.status}</Badge>
                      <Badge tone={PRIORITY_TONE[activeTicket.priority] ?? 'neutral'}>{activeTicket.priority}</Badge>
                      <Badge tone="muted">{activeTicket.category}</Badge>
                    </div>
                    <h2 style={{ margin: '4px 0', fontSize: 18 }}>{activeTicket.subject}</h2>
                    <small style={{ color: 'var(--muted)' }}>
                      Opened by {activeTicket.createdBy?.fullName} · {activeTicket.facility?.name ?? 'Organization-wide'}
                    </small>
                  </div>
                  {isStaff && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <Select
                        label="Status"
                        value={activeTicket.status}
                        onChange={(e) => updateTicket({ status: e.target.value })}
                        options={[
                          { value: 'OPEN', label: 'Open' },
                          { value: 'IN_PROGRESS', label: 'In Progress' },
                          { value: 'WAITING_ON_CUSTOMER', label: 'Waiting on Customer' },
                          { value: 'RESOLVED', label: 'Resolved' },
                          { value: 'CLOSED', label: 'Closed' },
                        ]}
                      />
                      <Select
                        label="Assign to"
                        value={activeTicket.assignedToId ?? ''}
                        onChange={(e) => updateTicket({ assignedToId: e.target.value || null })}
                        options={[
                          { value: '', label: 'Unassigned' },
                          ...(data?.agents ?? []).map((a) => ({ value: a.id, label: `${a.fullName} (${a.role})` })),
                        ]}
                      />
                    </div>
                  )}
                </div>

                <div style={{ display: 'grid', gap: 10, maxHeight: 340, overflowY: 'auto', paddingRight: 4 }}>
                  {(activeTicket.messages ?? []).map((msg) => (
                    <div
                      key={msg.id}
                      style={{
                        padding: 12,
                        borderRadius: 10,
                        border: msg.isInternalNote ? '1px dashed #d97706' : '1px solid #e4ebe2',
                        background: msg.isInternalNote ? '#fffbeb' : '#fafcfa',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                        <strong style={{ fontSize: 12 }}>
                          {msg.sender?.fullName} {msg.isInternalNote && <Badge tone="warning">Internal Note</Badge>}
                        </strong>
                        <small style={{ color: 'var(--muted)' }}>{new Date(msg.createdAt).toLocaleString()}</small>
                      </div>
                      <p style={{ margin: 0, fontSize: 13 }}>{msg.body}</p>
                    </div>
                  ))}
                </div>

                <form onSubmit={sendMessage} style={{ display: 'grid', gap: 8, borderTop: '1px solid #edf0ec', paddingTop: 12 }}>
                  <TextInput
                    label="Reply"
                    placeholder="Write a message…"
                    value={replyBody}
                    onChange={(e) => setReplyBody(e.target.value)}
                  />
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    {isStaff ? (
                      <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                        <input type="checkbox" checked={isInternalNote} onChange={(e) => setIsInternalNote(e.target.checked)} />
                        Internal staff note
                      </label>
                    ) : <span />}
                    <Button type="submit" variant="primary" disabled={sending || !replyBody.trim()}>
                      {sending ? 'Sending…' : 'Send message'}
                    </Button>
                  </div>
                </form>
              </>
            )}
          </Card>
        </div>
      )}

      {isStaff && activity.length > 0 && (
        <Card style={{ padding: 18 }}>
          <h3 style={{ margin: '0 0 10px' }}>Activity log</h3>
          <DataTable
            columns={[
              { key: 'action', label: 'Action', render: (log) => <strong>{log.action.replaceAll('_', ' ')}</strong> },
              { key: 'user', label: 'Person', render: (log) => log.user?.fullName ?? 'System' },
              { key: 'time', label: 'Time', render: (log) => new Date(log.createdAt).toLocaleString() },
            ]}
            rows={activity}
          />
        </Card>
      )}

      {isStaff && data?.operationalLogs?.length > 0 && (
        <Card style={{ padding: 18 }}>
          <h3 style={{ margin: '0 0 10px' }}>Recent Operational Logs & Alerts</h3>
          <div style={{ display: 'grid', gap: 6 }}>
            {data.operationalLogs.map((log) => (
              <div key={log.id} style={{ display: 'flex', gap: 10, alignItems: 'center', fontSize: 12, padding: '6px 0', borderBottom: '1px solid #f1f5f9' }}>
                <Badge tone={log.severity === 'CRITICAL' ? 'danger' : 'warning'}>{log.severity}</Badge>
                <strong>{log.title}</strong>
                <span style={{ color: 'var(--muted)' }}>{log.facility?.name ?? 'Org'} · {log.status}</span>
                <small style={{ marginLeft: 'auto', color: 'var(--muted)' }}>{new Date(log.createdAt).toLocaleString()}</small>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Modal error={error} open={modalOpen} title="New Support Ticket" onClose={() => setModalOpen(false)}>
        <form onSubmit={createTicket} style={{ display: 'grid', gap: 12 }}>
          <TextInput label="Subject" required value={ticketForm.subject} onChange={(e) => setTicketForm({ ...ticketForm, subject: e.target.value })} />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <Select
              label="Category"
              value={ticketForm.category}
              onChange={(e) => setTicketForm({ ...ticketForm, category: e.target.value })}
              options={[
                { value: 'OPERATIONAL', label: 'Operational' },
                { value: 'TELEMETRY', label: 'Telemetry / Sensors' },
                { value: 'FORECASTING', label: 'Forecasting / Optimization' },
                { value: 'BILLING', label: 'Billing & Access' },
              ]}
            />
            <Select
              label="Priority"
              value={ticketForm.priority}
              onChange={(e) => setTicketForm({ ...ticketForm, priority: e.target.value })}
              options={[
                { value: 'LOW', label: 'Low' },
                { value: 'MEDIUM', label: 'Medium' },
                { value: 'HIGH', label: 'High' },
                { value: 'URGENT', label: 'Urgent' },
              ]}
            />
          </div>
          <Select
            label="Related facility (optional)"
            value={ticketForm.facilityId}
            onChange={(e) => setTicketForm({ ...ticketForm, facilityId: e.target.value })}
            options={[{ value: '', label: 'Organization-wide' }, ...(data?.facilities ?? []).map((f) => ({ value: f.id, label: f.name }))]}
          />
          <Select
            label="Assign to member (optional)"
            value={ticketForm.assignedToId}
            onChange={(e) => setTicketForm({ ...ticketForm, assignedToId: e.target.value })}
            options={[
              { value: '', label: 'Unassigned' },
              ...(data?.agents ?? []).map((a) => ({ value: a.id, label: `${a.fullName} (${a.role})` })),
            ]}
          />
          {isOwnerOrManager && data?.providers?.length > 0 && (
            <Select
              label="Send ticket to (optional Provider)"
              value={ticketForm.targetOrganizationId}
              onChange={(e) => setTicketForm({ ...ticketForm, targetOrganizationId: e.target.value })}
              options={[
                { value: '', label: 'Internal team only' },
                ...data.providers.map((p) => ({ value: p.id, label: `Provider: ${p.name}` })),
              ]}
            />
          )}
          <TextInput label="Message" required value={ticketForm.initialMessage} onChange={(e) => setTicketForm({ ...ticketForm, initialMessage: e.target.value })} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={creatingTicket}>{creatingTicket ? 'Submitting…' : 'Submit ticket'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
