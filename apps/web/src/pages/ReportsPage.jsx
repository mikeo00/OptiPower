import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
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
  DataTable,
  EmptyState,
  Modal,
  Select,
  Skeleton,
  TextInput,
} from '../components/ui/index.jsx';
import { apiDownload, apiRequest } from '../lib/api.js';
import { useSocketEvents } from '../lib/live.js';

const STATUS_TONE = { QUEUED: 'neutral', RUNNING: 'warning', COMPLETED: 'success', FAILED: 'danger' };

const SUMMARY_LABELS = {
  measurementCount: 'Saved measurements',
  totalConsumptionKwh: 'Total consumption (kWh)',
  totalCostUsd: 'Total cost (USD)',
  totalRenewableKwh: 'Solar energy (kWh)',
  totalCarbonKg: 'Carbon emissions (kg)',
  facilitiesCompared: 'Facilities compared',
  totalRuns: 'Forecast runs',
  totalForecastedKwh: 'Forecast energy (kWh)',
  totalForecastedCostUsd: 'Forecast cost (USD)',
  totalScenarios: 'Scenarios',
  totalEstimatedSavingsUsd: 'Estimated savings (USD)',
  avgPeakReductionKw: 'Average peak reduction (kW)',
};

export function ReportsPage({ role, onNotify }) {
  const canDeleteSchedule = role === 'owner' || role === 'manager';

  const [data, setData] = useState(null);
  const [selectedReportId, setSelectedReportId] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [creatingSchedule, setCreatingSchedule] = useState(false);
  const [exportingFormat, setExportingFormat] = useState('');
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [error, setError] = useState('');

  const today = new Date().toISOString().slice(0, 10);
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

  const [form, setForm] = useState({
    reportType: 'ENERGY_CONSUMPTION',
    facilityId: 'all',
    startDate: thirtyDaysAgo,
    endDate: today,
    title: '',
  });

  const [scheduleForm, setScheduleForm] = useState({
    name: 'Weekly Executive Energy Digest',
    reportType: 'ENERGY_CONSUMPTION',
    facilityId: 'all',
    frequency: 'WEEKLY',
    recipientEmail: '',
  });

  const loadReports = useCallback(async () => {
    setError('');
    try {
      const res = await apiRequest('/reports');
      setData(res);
      setSelectedReportId((prev) => {
        if (prev && res.reports?.some((r) => r.id === prev)) return prev;
        return res.reports?.[0]?.id ?? '';
      });
    } catch (cause) {
      setError(cause.message || 'Unable to load reports.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  useSocketEvents({
    'report:completed': (event) => {
      onNotify?.(`Report ready: ${event.title}`);
      loadReports();
    },
  });

  useEffect(() => {
    const hasPending = data?.reports?.some((r) => r.status === 'QUEUED' || r.status === 'RUNNING');
    if (!hasPending) return undefined;
    const timer = globalThis.setTimeout(() => loadReports(), 1500);
    return () => globalThis.clearTimeout(timer);
  }, [data, loadReports]);

  const activeReport = useMemo(
    () => data?.reports?.find((r) => r.id === selectedReportId) ?? data?.reports?.[0] ?? null,
    [data, selectedReportId]
  );

  async function generateReport(event) {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    try {
      const res = await apiRequest('/reports/generate', {
        method: 'POST',
        body: {
          title: form.title.trim() || undefined,
          reportType: form.reportType,
          facilityId: form.facilityId === 'all' ? null : form.facilityId,
          startDate: new Date(`${form.startDate}T00:00:00.000Z`).toISOString(),
          endDate: new Date(`${form.endDate}T23:59:59.999Z`).toISOString(),
        },
      });
      setSelectedReportId(res.report.id);
      onNotify?.(`Report queued (${res.queue.transport}).`);
      await loadReports();
    } catch (cause) {
      setError(cause.message || 'Unable to generate report.');
    } finally {
      setSubmitting(false);
    }
  }

  async function createSchedule(event) {
    event.preventDefault();
    if (creatingSchedule) return;
    setCreatingSchedule(true);
    setError('');
    try {
      await apiRequest('/reports/schedules', {
        method: 'POST',
        body: {
          name: scheduleForm.name,
          reportType: scheduleForm.reportType,
          facilityId: scheduleForm.facilityId === 'all' ? null : scheduleForm.facilityId,
          frequency: scheduleForm.frequency,
          recipientEmail: scheduleForm.recipientEmail.trim() || null,
        },
      });
      setScheduleOpen(false);
      onNotify?.('Report schedule created.');
      await loadReports();
    } catch (cause) {
      setError(cause.message || 'Unable to create schedule.');
    } finally {
      setCreatingSchedule(false);
    }
  }

  async function downloadExport(report, format) {
    setExportingFormat(format);
    setError('');
    try {
      await apiDownload(`/reports/${report.id}/export?format=${format}`, `optipower-${report.reportType.toLowerCase()}-${report.id}.${format}`);
    } catch (cause) {
      setError(cause.message || `Unable to export ${format.toUpperCase()} report.`);
    } finally {
      setExportingFormat('');
    }
  }

  async function runScheduleNow(scheduleId) {
    try {
      const res = await apiRequest(`/reports/schedules/${scheduleId}/run`, { method: 'POST' });
      setSelectedReportId(res.report.id);
      onNotify?.('Scheduled report queued.');
      await loadReports();
    } catch (cause) {
      setError(cause.message || 'Unable to run scheduled report.');
    }
  }

  async function deleteSchedule(scheduleId) {
    try {
      await apiRequest(`/reports/schedules/${scheduleId}`, { method: 'DELETE' });
      onNotify?.('Schedule removed.');
      await loadReports();
    } catch (cause) {
      setError(cause.message || 'Unable to delete schedule.');
    }
  }

  const reportTypeOptions = (data?.reportTypes ?? []).map((t) => ({ value: t, label: t.replace(/_/g, ' ') }));
  const facilityOptions = [
    { value: 'all', label: 'All facilities' },
    ...(data?.facilities ?? []).map((f) => ({ value: f.id, label: f.name })),
  ];

  const rows = Array.isArray(activeReport?.rows) ? activeReport.rows : [];
  const rowColumns = rows.length
    ? Object.keys(rows[0]).map((key) => ({ key, label: key, render: (r) => String(r[key] ?? '—') }))
    : [];

  return (
    <div className="module-page" style={{ display: 'grid', gap: 16 }}>
      <Card style={{ padding: 18 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <div>
            <Badge tone="success" dot>REPORTS & ANALYTICS</Badge>
            <h1 style={{ margin: '6px 0 4px', fontSize: 22 }}>Reports & Export Center</h1>
            <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13 }}>
              Asynchronous energy, cost, emissions, forecasting, and optimization reports with CSV/PDF export and recurring schedules.
            </p>
          </div>
          <Button variant="secondary" onClick={() => setScheduleOpen(true)}>Schedule recurring report</Button>
        </div>

        <form onSubmit={generateReport} style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 14, alignItems: 'flex-end' }}>
          <Select
            label="Report type"
            value={form.reportType}
            onChange={(e) => setForm({ ...form, reportType: e.target.value })}
            options={reportTypeOptions.length ? reportTypeOptions : [{ value: 'ENERGY_CONSUMPTION', label: 'ENERGY CONSUMPTION' }]}
          />
          <Select label="Facility" value={form.facilityId} onChange={(e) => setForm({ ...form, facilityId: e.target.value })} options={facilityOptions} />
          <TextInput label="Start date" type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
          <TextInput label="End date" type="date" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} />
          <TextInput label="Custom title (optional)" placeholder="Q4 Energy Audit" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} />
          <Button type="submit" variant="primary" disabled={submitting}>
            {submitting ? 'Queueing…' : 'Generate report'}
          </Button>
        </form>
        {error && <p className="form-error" role="alert" style={{ marginTop: 10 }}>{error}</p>}
      </Card>

      {loading ? (
        <Skeleton className="chart-skeleton" />
      ) : !activeReport ? (
        <Card style={{ padding: 24 }}>
          <EmptyState
            icon="reports"
            title="No reports generated yet"
            description="Choose a report type and date range above to generate a report from your stored facility data."
          />
        </Card>
      ) : (
        <>
          <Card style={{ padding: 16, display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
              <Badge tone={STATUS_TONE[activeReport.status] ?? 'neutral'}>{activeReport.status}</Badge>
              <Badge tone="muted">{activeReport.reportType.replace(/_/g, ' ')}</Badge>
              <strong>{activeReport.title}</strong>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>
                {activeReport.facility?.name ?? 'All facilities'} · {activeReport.startDate.slice(0, 10)} → {activeReport.endDate.slice(0, 10)}
              </span>
            </div>
            {activeReport.status === 'COMPLETED' && (
              <div style={{ display: 'flex', gap: 8 }}>
                <Button size="sm" variant="secondary" disabled={Boolean(exportingFormat)} onClick={() => downloadExport(activeReport, 'csv')}>
                  {exportingFormat === 'csv' ? 'Exporting…' : 'Export CSV'}
                </Button>
                <Button size="sm" variant="primary" disabled={Boolean(exportingFormat)} onClick={() => downloadExport(activeReport, 'pdf')}>
                  {exportingFormat === 'pdf' ? 'Exporting…' : 'Export PDF'}
                </Button>
              </div>
            )}
          </Card>

          {activeReport.summary && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 12 }}>
              {Object.entries(activeReport.summary).map(([key, value]) => (
                <Card key={key} style={{ padding: 14 }}>
                  <span style={{ fontSize: 12, color: 'var(--muted)' }}>{SUMMARY_LABELS[key] ?? key}</span>
                  <h2 style={{ margin: '6px 0 0', fontSize: 20 }}>{String(value ?? 'N/A')}</h2>
                </Card>
              ))}
            </div>
          )}

          {Array.isArray(activeReport.chartData) && activeReport.chartData.length > 0 && (
            <Card style={{ padding: 18 }}>
              <h3 style={{ margin: '0 0 12px' }}>Chart Summary</h3>
              <div style={{ width: '100%', height: 260 }}>
                <ResponsiveContainer>
                  <BarChart data={activeReport.chartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e5ece4" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="value" name="Primary metric" fill="#16a34a" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          )}

          {rowColumns.length > 0 && (
            <Card style={{ padding: 18 }}>
              <h3 style={{ margin: '0 0 12px' }}>Report Data Table</h3>
              <DataTable columns={rowColumns} rows={rows} />
            </Card>
          )}
        </>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 14 }}>
        <Card style={{ padding: 18 }}>
          <h3 style={{ margin: '0 0 12px' }}>Generated Reports</h3>
          <DataTable
            columns={[
              { key: 'title', label: 'Title', render: (r) => r.title },
              { key: 'status', label: 'Status', render: (r) => <Badge tone={STATUS_TONE[r.status] ?? 'neutral'}>{r.status}</Badge> },
              {
                key: 'action',
                label: '',
                render: (r) => (
                  <Button size="sm" variant={r.id === activeReport?.id ? 'primary' : 'plain'} onClick={() => setSelectedReportId(r.id)}>
                    {r.id === activeReport?.id ? 'Viewing' : 'View'}
                  </Button>
                ),
              },
            ]}
            rows={data?.reports ?? []}
          />
        </Card>

        <Card style={{ padding: 18 }}>
          <h3 style={{ margin: '0 0 12px' }}>Scheduled Reports</h3>
          <DataTable
            columns={[
              { key: 'name', label: 'Schedule', render: (s) => s.name },
              { key: 'freq', label: 'Frequency', render: (s) => <Badge tone="muted">{s.frequency}</Badge> },
              {
                key: 'actions',
                label: '',
                render: (s) => (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <Button size="sm" variant="secondary" onClick={() => runScheduleNow(s.id)}>Run now</Button>
                    {canDeleteSchedule && (
                      <Button size="sm" variant="plain" onClick={() => deleteSchedule(s.id)}>Delete</Button>
                    )}
                  </div>
                ),
              },
            ]}
            rows={data?.schedules ?? []}
          />
        </Card>
      </div>

      <Modal error={error} open={scheduleOpen} title="Schedule Recurring Report" onClose={() => setScheduleOpen(false)}>
        <form onSubmit={createSchedule} style={{ display: 'grid', gap: 12 }}>
          <TextInput label="Schedule name" required value={scheduleForm.name} onChange={(e) => setScheduleForm({ ...scheduleForm, name: e.target.value })} />
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <Select label="Report type" value={scheduleForm.reportType} onChange={(e) => setScheduleForm({ ...scheduleForm, reportType: e.target.value })} options={reportTypeOptions} />
            <Select
              label="Frequency"
              value={scheduleForm.frequency}
              onChange={(e) => setScheduleForm({ ...scheduleForm, frequency: e.target.value })}
              options={[
                { value: 'DAILY', label: 'Daily' },
                { value: 'WEEKLY', label: 'Weekly' },
                { value: 'MONTHLY', label: 'Monthly' },
              ]}
            />
          </div>
          <Select label="Facility" value={scheduleForm.facilityId} onChange={(e) => setScheduleForm({ ...scheduleForm, facilityId: e.target.value })} options={facilityOptions} />
          <TextInput label="Recipient email (optional)" type="email" value={scheduleForm.recipientEmail} onChange={(e) => setScheduleForm({ ...scheduleForm, recipientEmail: e.target.value })} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="secondary" onClick={() => setScheduleOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={creatingSchedule}>{creatingSchedule ? 'Saving…' : 'Save schedule'}</Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
