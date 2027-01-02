import { useCallback, useEffect, useState } from 'react';
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  DataTable,
  Modal,
  Select,
  Skeleton,
  TextInput,
} from '../components/ui/index.jsx';
import { apiRequest } from '../lib/api.js';
import { INVOICE_TONE, money, round1 } from '../lib/format.js';
import { usePolling, useSocketEvents } from '../lib/live.js';
import { useLocale } from '../lib/LocaleContext.jsx';

const PROVIDER_SOURCE_OPTIONS = [
  { value: 'GRID_CONNECTION', label: 'Public utility / grid connection' },
  { value: 'SOLAR_PANELS', label: 'Solar panels' },
  { value: 'DIESEL_GENERATOR', label: 'Diesel generator' },
  { value: 'NATURAL_GAS_GENERATOR', label: 'Gas generator' },
  { value: 'BATTERY_STORAGE', label: 'Battery storage' },
];

// Cities the provider serves come first, also when no facility is connected there yet.
function groupByCity(facilities, serviceCities) {
  const groups = new Map(serviceCities.map((city) => [city.toLocaleLowerCase(), { city, facilities: [] }]));
  for (const facility of facilities) {
    const city = facility.cityName?.split(',')[0].trim() || 'City not set';
    const key = city.toLocaleLowerCase();
    if (!groups.has(key)) groups.set(key, { city, facilities: [] });
    groups.get(key).facilities.push(facility);
  }
  return [...groups.values()];
}

export function ProviderPage({ role, onNotify }) {
  const { t, locale } = useLocale();
  const canManage = role === 'owner' || role === 'manager';
  const isOwner = role === 'owner';

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [invoiceOpen, setInvoiceOpen] = useState(false);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [serviceCities, setServiceCities] = useState([]);
  const [serviceCitySearch, setServiceCitySearch] = useState('');
  const [serviceCityResults, setServiceCityResults] = useState([]);
  const [searchingCities, setSearchingCities] = useState(false);
  const [providerAssets, setProviderAssets] = useState([]);
  const [weatherEstimates, setWeatherEstimates] = useState({});

  const [form, setForm] = useState({
    name: '',
    offPeakRate: '0.09',
    shoulderRate: '0.15',
    peakRate: '0.26',
    peakStartHour: '16',
    peakEndHour: '21',
    maxGridCapacityAmps: '100',
    capacityPhase: 'THREE_PHASE',
    capacityVoltageV: '400',
  });

  // A check covers a month that has ended.
  const today = new Date();
  const lastMonth = new Date(Date.UTC(today.getFullYear(), today.getMonth() - 1, 1)).toISOString().slice(0, 7);
  const [editingInvoice, setEditingInvoice] = useState(null);
  const [invoiceForm, setInvoiceForm] = useState({
    facilityId: '',
    billingMonth: lastMonth,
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

  // Saving one form must not throw away unsaved edits in the other, so each save names the form to refresh.
  // 'none' is the quiet background refresh: it leaves the forms and any message on screen alone.
  const loadProvider = useCallback(async (refreshForm) => {
    const quiet = refreshForm === 'none';
    if (!quiet) setError('');
    try {
      const res = await apiRequest('/providers/dashboard');
      setData(res);
      if (refreshForm === 'all' || refreshForm === 'cities') setServiceCities(res.provider?.serviceCities ?? []);
      if (refreshForm === 'all' || refreshForm === 'assets') setProviderAssets(Array.isArray(res.provider?.supplyAssets) ? res.provider.supplyAssets.map((asset, index) => ({
        ...asset,
        ...(asset.batteryChargePct != null ? { batteryChargePct: round1(asset.batteryChargePct) } : {}),
        ...(asset.fuelLevelLitres != null ? { fuelLevelLitres: round1(asset.fuelLevelLitres) } : {}),
        ...(asset.assetType === 'SOLAR_PANELS' ? {
          panelRatingKw: asset.panelRatingKw ?? 0.55,
          panelCount: asset.panelCount ?? Math.max(1, Math.round(Number(asset.capacityKw || 0) / Number(asset.panelRatingKw || 0.55))),
        } : {}),
        loaded: asset,
        formKey: `provider-source-${index}`,
      })) : []);
      const estimateResults = await Promise.allSettled((res.connectedFacilities ?? []).map(async (facility) => ({
        facilityId: facility.id,
        estimate: (await apiRequest(`/weather/facilities/${facility.id}/estimate`)).estimate,
      })));
      setWeatherEstimates(Object.fromEntries(estimateResults.filter((result) => result.status === 'fulfilled').map((result) => [result.value.facilityId, result.value.estimate])));
    } catch (cause) {
      if (!quiet) setError(cause.message || 'Unable to load provider dashboard.');
    } finally {
      setLoading(false);
    }
  }, []);

  async function saveServiceAreas(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await apiRequest('/providers/service-areas', { method: 'PATCH', body: { cities: serviceCities } });
      onNotify?.('Provider service cities updated.');
      await loadProvider('cities');
    } catch (cause) {
      setError(cause.message || 'Unable to update provider service cities.');
    } finally {
      setSaving(false);
    }
  }

  async function searchServiceCities() {
    if (serviceCitySearch.trim().length < 2) return;
    setSearchingCities(true);
    try {
      const res = await apiRequest(`/weather/locations?q=${encodeURIComponent(serviceCitySearch.trim())}`);
      setServiceCityResults(res.locations ?? []);
    } catch (cause) {
      setError(cause.message || 'Unable to search cities.');
    } finally {
      setSearchingCities(false);
    }
  }

  function addServiceCity(location) {
    setServiceCities((current) => current.some((city) => city.toLocaleLowerCase() === location.name.toLocaleLowerCase()) ? current : [...current, location.name]);
    setServiceCityResults([]);
    setServiceCitySearch('');
  }

  async function saveProviderAssets(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      // Charge and fuel keep moving on the server, so they are sent only when edited here.
      const edited = (asset, loaded, level) => (loaded?.id || loaded?.name === asset.name) && loaded?.[level] != null && round1(loaded[level]) === asset[level] ? undefined : asset[level];
      const assets = providerAssets.map(({ formKey: _formKey, loaded, ...asset }) => ({
        ...asset,
        batteryChargePct: edited(asset, loaded, 'batteryChargePct'),
        fuelLevelLitres: edited(asset, loaded, 'fuelLevelLitres'),
        serviceLifeYears: Number(asset.serviceLifeYears ?? (asset.assetType === 'BATTERY_STORAGE' ? 10 : asset.assetType === 'GRID_CONNECTION' ? 30 : 25)),
      }));
      await apiRequest('/providers/supply-assets', { method: 'PATCH', body: { assets } });
      onNotify?.('Provider supply assets updated.');
      await loadProvider('assets');
    } catch (cause) {
      setError(cause.message || 'Unable to save provider supply assets.');
    } finally {
      setSaving(false);
    }
  }

  useEffect(() => {
    loadProvider('all');
  }, [loadProvider]);
  usePolling(() => loadProvider('none'), 60_000);
  useSocketEvents({ 'alert:created': () => loadProvider('none') });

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
          maxGridCapacityAmps: Number(form.maxGridCapacityAmps),
          capacityPhase: form.capacityPhase,
          capacityVoltageV: Number(form.capacityVoltageV),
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
        maxGridCapacityAmps: '100',
        capacityPhase: 'THREE_PHASE',
        capacityVoltageV: '400',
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
    setError('');
    setEditingInvoice(null);
    setInvoiceForm({
      facilityId: target?.id ?? '',
      billingMonth: lastMonth,
      kwhUsed: target?.estimatedMonthlyKwh ? String(target.estimatedMonthlyKwh) : '',
      amountUsd: target?.estimatedMonthlyBillUsd ? String(target.estimatedMonthlyBillUsd) : '',
      note: '',
    });
    setInvoiceOpen(true);
  }

  function openInvoiceEdit(invoice) {
    setError('');
    setEditingInvoice(invoice);
    setInvoiceForm({ facilityId: invoice.facilityId, billingMonth: invoice.billingMonth, kwhUsed: String(invoice.kwhUsed), amountUsd: String(invoice.amountUsd), note: invoice.note ?? '' });
    setInvoiceOpen(true);
  }

  async function changeInvoice(invoice, action, message) {
    try {
      await apiRequest(`/providers/invoices/${invoice.id}/${action}`, { method: 'POST' });
      onNotify?.(message);
      await loadProvider();
    } catch (cause) {
      setError(cause.message || 'Unable to update the monthly check.');
    }
  }

  async function issueInvoice(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      await apiRequest(editingInvoice ? `/providers/invoices/${editingInvoice.id}` : '/providers/invoices', {
        method: editingInvoice ? 'PATCH' : 'POST',
        body: {
          ...(editingInvoice ? {} : { facilityId: invoiceForm.facilityId, billingMonth: invoiceForm.billingMonth }),
          ...(invoiceForm.kwhUsed ? { kwhUsed: Number(invoiceForm.kwhUsed) } : {}),
          ...(invoiceForm.amountUsd ? { amountUsd: Number(invoiceForm.amountUsd) } : {}),
          note: invoiceForm.note,
        },
      });
      setInvoiceOpen(false);
      onNotify?.(editingInvoice ? 'Monthly check corrected and sent again.' : 'Monthly check issued to customer organization.');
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

  async function confirmPending() {
    const { run } = confirm;
    setConfirm(null);
    await run();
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
  const cities = groupByCity(connected, data?.provider?.serviceCities ?? []);
  const invoices = data?.invoices ?? [];
  const invoiceForMonth = (facilityId, month = lastMonth) =>
    invoices.find((inv) => inv.status !== 'VOID' && inv.facilityId === facilityId && inv.billingMonth === month);

  return (
    <div className="module-page" style={{ display: 'grid', gap: 16 }}>
      <Card style={{ padding: 18 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'flex-end', justifyContent: 'space-between' }}>
          <div>
            <Badge tone="green" dot>ELECTRICITY PROVIDER COMPANY</Badge>
            <h1 style={{ margin: '6px 0 4px', fontSize: 22 }}>Grid Supply & Monthly Billing</h1>
            <p style={{ margin: 0, color: 'var(--muted)', fontSize: 13 }}>
              Approve customer grid connections, see connected facilities in each city, send grid notifications, and issue monthly checks.
            </p>
          </div>
          {canManage && data && (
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
      ) : !data ? null : (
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
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Latest recorded connected facility load</span>
              <h2 style={{ margin: '6px 0 0', fontSize: 24 }}>{data?.summary?.totalConnectedLoadKw == null ? '—' : `${data.summary.totalConnectedLoadKw} kW`}</h2>
            </Card>
            <Card style={{ padding: 16 }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>Billed / Paid</span>
              <h2 style={{ margin: '6px 0 0', fontSize: 20 }}>
                ${data?.summary?.totalBilledUsd ?? 0} <small style={{ fontSize: 12, color: '#15803d' }}>({data?.summary?.totalPaidUsd ?? 0} paid)</small>
              </h2>
            </Card>
          </div>

          <Card style={{ padding: 16, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 12 }}>
            <div><span style={{ fontSize: 12, color: 'var(--muted)' }}>Declared firm 24/7 capacity</span><strong style={{ display: 'block', marginTop: 5 }}>{Number(data?.summary?.firmProviderCapacityKw ?? 0).toFixed(1)} kW</strong></div>
            <div><span style={{ fontSize: 12, color: 'var(--muted)' }}>Committed plan capacity</span><strong style={{ display: 'block', marginTop: 5 }}>{Number(data?.summary?.committedCapacityKw ?? 0).toFixed(1)} kW</strong></div>
            <div><span style={{ fontSize: 12, color: 'var(--muted)' }}>Available for new requests</span><strong style={{ display: 'block', marginTop: 5, color: Number(data?.summary?.availableCapacityKw ?? 0) > 0 ? '#2f713b' : '#b42318' }}>{Number(data?.summary?.availableCapacityKw ?? 0).toFixed(1)} kW</strong></div>
            <small style={{ color: 'var(--muted)', alignSelf: 'center' }}>Each approved facility reserves its full plan limit. Only available generators and grid count as firm 24/7 capacity; solar and batteries supplement supply but cannot guarantee it overnight.</small>
          </Card>

          <Card style={{ padding: 18 }}>
            <h3 style={{ margin: '0 0 6px' }}>{t('Connected facilities')}</h3>
            <p style={{ margin: '0 0 12px', color: 'var(--muted)', fontSize: 12 }}>{t('Open the provider view of customer meter readings, forecasts, and dispatch recommendations.')}</p>
            <DataTable
              columns={[
                { key: 'facility', label: 'Facility', render: (f) => <span><strong>{f.name}</strong><br /><small style={{ color: 'var(--muted)' }}>{f.organizationName} · {f.cityName || f.address || 'City not set'}</small></span> },
                { key: 'load', label: t('Latest load'), render: (f) => f.currentLoadKw == null ? t('Waiting for first sample') : <span>{f.currentLoadKw} kW<br /><small style={{ color: 'var(--muted)' }}>{f.currentLoadSource === 'MODELLED' ? 'Simulated from facility configuration' : 'Real meter reading'}</small></span> },
                { key: 'estimate', label: 'Weather-based estimate', render: (f) => {
                  const estimate = weatherEstimates[f.id];
                  if (!estimate?.available || estimate.current?.demandKw == null) return 'Unavailable: set city and facility load details';
                  const estimated24hKwh = estimate.hourly.reduce((total, point) => total + Number(point.demandKw || 0), 0);
                  const localSolar = Math.max(0, Number(estimate.current.solarGenerationKw ?? 0) - Number(estimate.current.providerSolarKw ?? 0));
                  return <span>{estimate.current.scheduleOpen === false ? t('Closed now (outside facility hours)') : `${estimate.current.demandKw.toFixed(1)} kW facility demand now`}<br /><small style={{ color: 'var(--muted)' }}>~{estimated24hKwh.toFixed(1)} kWh next 24h · model estimate</small><br /><small style={{ color: 'var(--muted)' }}>Facility solar {localSolar.toFixed(1)} kW · generator {Number(estimate.current.generatorKw ?? 0).toFixed(1)} kW<br />Provider solar {Number(estimate.current.providerSolarKw ?? 0).toFixed(1)} kW · battery {Number(estimate.current.providerBatteryKw ?? 0).toFixed(1)} kW · generator {Number(estimate.current.providerGeneratorKw ?? 0).toFixed(1)} kW · grid {Number(estimate.current.providerGridImportKw ?? 0).toFixed(1)} kW</small></span>;
                } },
                { key: 'tools', label: t('View'), render: (f) => <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}><a className="button button-secondary button-sm" href={`/monitoring?facilityId=${encodeURIComponent(f.id)}`}>{t('Monitoring')}</a><a className="button button-secondary button-sm" href={`/forecasting?facilityId=${encodeURIComponent(f.id)}`}>{t('Forecast')}</a><a className="button button-secondary button-sm" href={`/optimization?facilityId=${encodeURIComponent(f.id)}`}>{t('Optimize')}</a></div> },
              ]}
              rows={connected}
              emptyTitle={t('No connected facilities')}
              emptyDescription={t('Approved facilities will appear here.')}
            />
          </Card>

          {data?.pendingRequests?.length > 0 && (
            <Card style={{ padding: 18, borderLeft: '4px solid #d97706' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <h3 style={{ margin: 0 }}>Pending Connection Requests</h3>
                <Badge tone="warning">{data.pendingRequests.length} awaiting approval</Badge>
              </div>
              <DataTable
                columns={[
                  { key: 'org', label: 'Organization', render: (c) => <span><strong>{c.organizationName}</strong><br /><small style={{ color: 'var(--muted)' }}>{c.organizationCategory}</small></span> },
                  { key: 'fac', label: 'Facility', render: (c) => <span><strong>{c.name}</strong><br /><small style={{ color: 'var(--muted)' }}>{c.facilityType} · {c.cityName || c.address || 'City not set'} · estimated need {c.estimatedDemandAmps == null ? '—' : `${c.estimatedDemandAmps} A`}</small></span> },
                  { key: 'plan', label: 'Requested Plan', render: (c) => <Badge tone="muted">{c.tariffPlanName}</Badge> },
                  { key: 'load', label: 'Estimated request', render: (c) => `${Number(c.estimatedRequestKw || 0).toFixed(1)} kW${c.estimatedDemandAmps == null ? '' : ` · ${c.estimatedDemandAmps} A`}` },
                  {
                    key: 'decision',
                    label: '',
                    render: (c) => {
                      if (!canManage) return null;
                      const requestedKw = Number(c.estimatedRequestKw || c.planCapacityKw || 0);
                      const remainingKw = Number(data?.summary?.availableCapacityKw || 0);
                      const planKw = Number(c.planCapacityKw || 0);
                      const reservationKw = planKw > 0 ? planKw : requestedKw;
                      const providerCanServe = requestedKw <= planKw + 0.01 && reservationKw <= remainingKw + 0.01;
                      return <div style={{ display: 'grid', gap: 5, justifyItems: 'end' }}>
                        {!providerCanServe && <small style={{ color: '#b42318', maxWidth: 220, textAlign: 'right' }}>The plan reserves {reservationKw.toFixed(1)} kW; only {remainingKw.toFixed(1)} kW firm provider capacity is free. Add supply capacity, choose a smaller plan, or reject.</small>}
                        <div style={{ display: 'flex', gap: 8 }}>
                          <Button size="sm" variant="primary" disabled={!providerCanServe} onClick={() => reviewConnection(c.id, 'APPROVED')}>Accept</Button>
                          <Button size="sm" variant="plain" onClick={() => setConfirm({ title: 'Reject this request?', description: `${c.organizationName} will be told that ${c.name} cannot connect.`, label: 'Reject request', run: () => reviewConnection(c.id, 'REJECTED') })}>Reject</Button>
                        </div>
                      </div>;
                    },
                  },
                ]}
                rows={data.pendingRequests}
              />
            </Card>
          )}

          <Card style={{ padding: 18 }}>
            <h3 style={{ margin: '0 0 8px' }}>{t('Cities you serve')}</h3>
            <p style={{ margin: '0 0 12px', color: 'var(--muted)', fontSize: 12 }}>Find each city with the location lookup and add it to your coverage area. Facilities outside these cities will not see your provider in their selector.</p>
            <form onSubmit={saveServiceAreas} style={{ display: 'grid', gap: 10 }}>
              <div style={{ display: 'flex', gap: 8, alignItems: 'end', flexWrap: 'wrap' }}>
                <TextInput label={t('Search a city')} placeholder={locale === 'ar' ? 'بيروت' : 'Beirut'} value={serviceCitySearch} onChange={(e) => setServiceCitySearch(e.target.value)} style={{ flex: '1 1 260px' }} />
                <Button type="button" onClick={searchServiceCities} disabled={searchingCities || serviceCitySearch.trim().length < 2}>{searchingCities ? (locale === 'ar' ? 'جارٍ البحث…' : 'Searching…') : t('Find city')}</Button>
                <Button variant="primary" type="submit" disabled={saving}>{saving ? (locale === 'ar' ? 'جارٍ الحفظ…' : 'Saving…') : t('Save coverage')}</Button>
              </div>
              {serviceCityResults.length > 0 && <div style={{ display: 'grid', gap: 6 }}>{serviceCityResults.map((location) => <button key={`${location.name}-${location.latitude}-${location.longitude}`} type="button" className="button button-plain button-sm" onClick={() => addServiceCity(location)} style={{ justifyContent: 'flex-start' }}>{[location.name, location.admin1, location.country].filter(Boolean).join(', ')}</button>)}</div>}
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>{serviceCities.length ? serviceCities.map((city) => <button key={city} type="button" className="button button-plain button-sm" onClick={() => setServiceCities((current) => current.filter((item) => item !== city))} aria-label={`Remove ${city}`}>{city} ×</button>) : <small style={{ color: 'var(--muted)' }}>No cities selected. Facilities will not find this provider by location.</small>}</div>
            </form>
          </Card>

          <Card style={{ padding: 18 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <div><h3 style={{ margin: '0 0 4px' }}>{t('Provider supply assets')}</h3><p style={{ margin: 0, color: 'var(--muted)', fontSize: 12 }}>{locale === 'ar' ? 'أدرج المصادر التي يستطيع مزوّدك تشغيلها فعلياً. يتغير إنتاج الطاقة الشمسية مع الطقس.' : 'List sources your company can actually dispatch. Solar output follows facility weather; generators are only counted if listed here.'}</p></div>
              <Button onClick={() => setProviderAssets((current) => [...current, { formKey: `provider-source-${globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${current.length}`}`, name: `${locale === 'ar' ? 'مصدر' : 'Source'} ${current.length + 1}`, assetType: 'DIESEL_GENERATOR', status: 'ONLINE', capacityAmps: 100, phase: 'THREE_PHASE', voltageV: 400 }])}>{t('Add source')}</Button>
            </div>
            <form onSubmit={saveProviderAssets} style={{ display: 'grid', gap: 10, marginTop: 12 }}>
              {providerAssets.map((asset, index) => <div key={asset.formKey ?? `provider-source-${index}`} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 8, alignItems: 'end' }}>
                <TextInput label={t('Name')} value={asset.name ?? ''} onChange={(e) => setProviderAssets((current) => current.map((item, i) => i === index ? { ...item, name: e.target.value } : item))} />
                <Select label={t('Source type')} value={asset.assetType} options={PROVIDER_SOURCE_OPTIONS.map((option) => ({ ...option, label: t(option.label) }))} onChange={(e) => setProviderAssets((current) => current.map((item, i) => i === index ? { ...item, assetType: e.target.value } : item))} />
                <Select label={t('Status')} value={asset.status ?? 'ONLINE'} options={['ONLINE', 'OFFLINE', 'WARNING', 'FAULT', 'STANDBY'].map((status) => ({ value: status, label: t(status) }))} onChange={(e) => setProviderAssets((current) => current.map((item, i) => i === index ? { ...item, status: e.target.value } : item))} />
                {asset.assetType === 'SOLAR_PANELS' ? <>
                  <TextInput label={t('Number of panels')} type="number" min="1" step="1" value={asset.panelCount ?? ''} onChange={(e) => setProviderAssets((current) => current.map((item, i) => i === index ? { ...item, panelCount: Number(e.target.value) } : item))} />
                  <Select label={t('Panel rating')} value={String(asset.panelRatingKw ?? 0.55)} options={[{ value: '0.55', label: '0.55 kW (550 W)' }, { value: '0.61', label: '0.61 kW (610 W)' }, { value: '0.73', label: '0.73 kW (730 W)' }]} onChange={(e) => setProviderAssets((current) => current.map((item, i) => i === index ? { ...item, panelRatingKw: Number(e.target.value) } : item))} />
                  <span className="widget-kpi-sub">{t('Configured solar capacity')}: {(Number(asset.panelCount || 0) * Number(asset.panelRatingKw || 0)).toFixed(2)} kW</span>
                </> : <>
                  <TextInput label={t('Capacity (A)')} type="number" min="0.1" step="0.1" value={asset.capacityAmps ?? ''} onChange={(e) => setProviderAssets((current) => current.map((item, i) => i === index ? { ...item, capacityAmps: Number(e.target.value) } : item))} />
                  <Select label={t('Phase')} value={asset.phase ?? 'THREE_PHASE'} options={[{ value: 'SINGLE_PHASE', label: t('Single phase') }, { value: 'THREE_PHASE', label: t('Three phase') }]} onChange={(e) => setProviderAssets((current) => current.map((item, i) => i === index ? { ...item, phase: e.target.value } : item))} />
                  <TextInput label={t('Voltage (V)')} type="number" min="1" value={asset.voltageV ?? 400} onChange={(e) => setProviderAssets((current) => current.map((item, i) => i === index ? { ...item, voltageV: Number(e.target.value) } : item))} />
                </>}
                {asset.assetType === 'BATTERY_STORAGE' && <>
                  <TextInput label={t('Energy capacity (kWh)')} type="number" min="0.1" step="0.1" value={asset.energyCapacityKwh ?? ''} onChange={(e) => setProviderAssets((current) => current.map((item, i) => i === index ? { ...item, energyCapacityKwh: Number(e.target.value) } : item))} />
                  <TextInput label={t('Current charge (%)')} type="number" min="0" max="100" step="1" value={asset.batteryChargePct ?? ''} onChange={(e) => setProviderAssets((current) => current.map((item, i) => i === index ? { ...item, batteryChargePct: Number(e.target.value) } : item))} />
                </>}
                <TextInput label={t('Commissioned date')} type="date" value={asset.commissionedOn ?? ''} onChange={(e) => setProviderAssets((current) => current.map((item, i) => i === index ? { ...item, commissionedOn: e.target.value } : item))} />
                <TextInput label={t('Expected service life (years)')} type="number" min="0.1" step="0.1" value={asset.serviceLifeYears ?? (asset.assetType === 'BATTERY_STORAGE' ? 10 : asset.assetType === 'GRID_CONNECTION' ? 30 : 25)} onChange={(e) => setProviderAssets((current) => current.map((item, i) => i === index ? { ...item, serviceLifeYears: Number(e.target.value) } : item))} />
                {['DIESEL_GENERATOR', 'NATURAL_GAS_GENERATOR'].includes(asset.assetType) && <>
                  <TextInput label={t('Fuel tank capacity (L)')} type="number" min="0.1" step="1" value={asset.fuelCapacityLitres ?? ''} onChange={(e) => setProviderAssets((current) => current.map((item, i) => i === index ? { ...item, fuelCapacityLitres: Number(e.target.value) } : item))} />
                  <TextInput label={t('Fuel remaining (L)')} type="number" min="0" step="1" value={asset.fuelLevelLitres ?? ''} onChange={(e) => setProviderAssets((current) => current.map((item, i) => i === index ? { ...item, fuelLevelLitres: Number(e.target.value) } : item))} />
                  <TextInput label={t('Fuel use at full load (L/hour)')} type="number" min="0.1" step="0.1" value={asset.fuelRateLitresPerHour ?? ''} onChange={(e) => setProviderAssets((current) => current.map((item, i) => i === index ? { ...item, fuelRateLitresPerHour: Number(e.target.value) } : item))} />
                </>}
                <Button variant="plain" onClick={() => setProviderAssets((current) => current.filter((_, i) => i !== index))}>{t('Remove')}</Button>
              </div>)}
              <p style={{ margin: 0, color: 'var(--muted)', fontSize: 12 }}>{t('Enter provider battery energy capacity and current charge so the scenario can model its available energy. Shared supply is split between approved facilities in proportion to the capacity each one reserves.')}</p>
              <div><Button variant="primary" type="submit" disabled={saving}>{saving ? (locale === 'ar' ? 'جارٍ الحفظ…' : 'Saving…') : t('Save supply assets')}</Button></div>
            </form>
          </Card>

          <Card style={{ padding: 18 }}>
            <h3 style={{ margin: '0 0 12px' }}>Facilities by city</h3>
            {cities.length === 0 ? <p className="widget-kpi-sub">Add the cities you serve to see their facilities here.</p> : <div className="city-list">
              {cities.map(({ city, facilities }) => (
                <details key={city} className="city-group">
                  <summary><strong>{city}</strong><Badge tone={facilities.length ? 'green' : 'neutral'}>{facilities.length}</Badge></summary>
                  {facilities.length === 0 ? <p className="widget-kpi-sub">No connected facilities in this city yet.</p> : <ul>
                    {facilities.map((facility) => (
                      <li key={facility.id}>
                        <span><strong>{facility.name}</strong><small>{facility.organizationName}</small></span>
                        <Badge>{facility.facilityType}</Badge>
                        <span>{facility.tariffPlanName}</span>
                        <strong>{facility.currentLoadKw == null ? 'No recent reading' : `${facility.currentLoadKw} kW`}</strong>
                        <a className="text-link" href={`/monitoring?facilityId=${encodeURIComponent(facility.id)}`}>Monitoring</a>
                      </li>
                    ))}
                  </ul>}
                </details>
              ))}
            </div>}
          </Card>

          <Card style={{ padding: 18 }}>
            <h3 style={{ margin: '0 0 12px' }}>All Connected Consumer Facilities</h3>
            <DataTable
              columns={[
                { key: 'org', label: 'Organization', render: (c) => <span><strong>{c.organizationName}</strong><br /><small style={{ color: 'var(--muted)' }}>{c.organizationCategory}</small></span> },
                { key: 'fac', label: 'Facility', render: (c) => <span><strong>{c.name}</strong><br /><small style={{ color: 'var(--muted)' }}>{c.facilityType} · {c.cityName || c.address || 'City not set'} · estimated need {c.estimatedDemandAmps == null ? '—' : `${c.estimatedDemandAmps} A`}</small></span> },
                { key: 'plan', label: 'Tariff Plan', render: (c) => <Badge tone="muted">{c.tariffPlanName}</Badge> },
                { key: 'load', label: 'Latest recorded load', render: (c) => <strong>{c.currentLoadKw == null ? 'No recent reading' : `${c.currentLoadKw} kW`}</strong> },
                { key: 'bill', label: 'Last 30 Days', render: (c) => c.estimatedMonthlyKwh == null ? 'No recent meter data' : `${c.estimatedMonthlyKwh.toLocaleString()} kWh (${money(c.estimatedMonthlyBillUsd)})` },
                {
                  key: 'actions',
                  label: '',
                  render: (c) => canManage ? (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {invoiceForMonth(c.id) ? (
                        <Badge tone={INVOICE_TONE[invoiceForMonth(c.id).status]}>{invoiceForMonth(c.id).status} ({lastMonth})</Badge>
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
            <h3 style={{ margin: '0 0 6px' }}>Monthly Checks Issued to Organizations</h3>
            <p style={{ margin: '0 0 12px', color: 'var(--muted)', fontSize: 12 }}>On the first day of each month, every connected facility automatically gets a check for the month that ended. An owner or manager can correct, resend, or void it here.</p>
            <DataTable
              columns={[
                { key: 'org', label: 'Organization', render: (inv) => inv.consumerOrganization?.name ?? '—' },
                { key: 'fac', label: 'Facility', render: (inv) => inv.facility?.name ?? '—' },
                { key: 'month', label: 'Month', render: (inv) => inv.billingMonth },
                { key: 'kwh', label: 'Usage', render: (inv) => `${Number(inv.kwhUsed).toLocaleString()} kWh` },
                { key: 'amt', label: 'Amount', render: (inv) => <strong>{money(inv.amountUsd)}</strong> },
                {
                  key: 'status',
                  label: 'Status',
                  render: (inv) => <Badge tone={INVOICE_TONE[inv.status]}>{inv.status}</Badge>,
                },
                {
                  key: 'actions',
                  label: '',
                  render: (inv) => canManage && inv.status !== 'VOID' ? (
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {inv.status === 'PENDING' && <>
                        <Button size="sm" variant="secondary" onClick={() => openInvoiceEdit(inv)}>Edit</Button>
                        <Button size="sm" variant="secondary" onClick={() => changeInvoice(inv, 'resend', 'Reminder sent to the customer.')}>Resend</Button>
                      </>}
                      <Button size="sm" variant="plain" onClick={() => setConfirm({
                        title: 'Void this monthly check?',
                        description: inv.status === 'PAID'
                          ? 'It is already paid. Cancelling removes it from your totals but does not return any money. You can then issue a new check for this month.'
                          : 'The customer will be told that there is nothing to pay. You can then issue a new check for this month.',
                        label: 'Void check',
                        run: () => changeInvoice(inv, 'void', 'Monthly check cancelled.'),
                      })}>Void</Button>
                    </div>
                  ) : null,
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
                { key: 'cap', label: 'Contract limit', render: (p) => p.maxGridCapacityAmps ? `${p.maxGridCapacityAmps} A (${Number(p.maxGridCapacityKw).toFixed(1)} kW est.)` : `${p.maxGridCapacityKw} kW (legacy)` },
                { key: 'count', label: 'Connected Sites', render: (p) => p._count?.facilities ?? 0 },
                {
                  key: 'action',
                  label: '',
                  render: (p) => isOwner ? <Button size="sm" variant="plain" onClick={() => setConfirm({ title: 'Delete this tariff plan?', description: `${p.name} will be removed for good.`, label: 'Delete plan', run: () => deletePlan(p.id) })}>Delete</Button> : null,
                },
              ]}
              rows={data?.tariffPlans ?? []}
              emptyTitle="No tariff plans yet"
              emptyDescription="Create a tariff plan so consumer organizations can connect their facilities to your grid."
            />
          </Card>
        </>
      )}

      <ConfirmDialog open={Boolean(confirm)} title={confirm?.title} description={confirm?.description} confirmLabel={confirm?.label} onClose={() => setConfirm(null)} onConfirm={confirmPending} />

      <Modal error={error} open={modalOpen} title="Create Provider Tariff Plan" onClose={() => setModalOpen(false)}>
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
            <TextInput label="Contract limit (amps)" type="number" min="1" value={form.maxGridCapacityAmps} onChange={(e) => setForm({ ...form, maxGridCapacityAmps: e.target.value })} />
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <Select label="Contract phase" value={form.capacityPhase} onChange={(e) => setForm({ ...form, capacityPhase: e.target.value })} options={[{ value: 'SINGLE_PHASE', label: 'Single phase' }, { value: 'THREE_PHASE', label: 'Three phase' }]} />
            <TextInput label="Voltage (V)" type="number" min="1" value={form.capacityVoltageV} onChange={(e) => setForm({ ...form, capacityVoltageV: e.target.value })} />
          </div>
          <p style={{ margin: 0, color: 'var(--muted)', fontSize: 12 }}>This is the provider’s contracted maximum. Facility demand is estimated separately from its room, equipment, and HVAC configuration.</p>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="secondary" onClick={() => setModalOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={saving}>{saving ? 'Saving…' : 'Create plan'}</Button>
          </div>
        </form>
      </Modal>

      <Modal error={error} open={invoiceOpen} title={editingInvoice ? 'Edit Monthly Electricity Check' : 'Issue Monthly Electricity Check'} onClose={() => setInvoiceOpen(false)}>
        <form onSubmit={issueInvoice} style={{ display: 'grid', gap: 12 }}>
          <Select
            label="Connected facility"
            disabled={Boolean(editingInvoice)}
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
            disabled={Boolean(editingInvoice)}
            value={invoiceForm.billingMonth}
            onChange={(e) => setInvoiceForm({ ...invoiceForm, billingMonth: e.target.value })}
          />
          {!editingInvoice && invoiceForMonth(invoiceForm.facilityId, invoiceForm.billingMonth) && (
            <p className="form-error" role="alert">
              A monthly check for this facility and month ({invoiceForm.billingMonth}) has already been issued.
            </p>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
            <TextInput label="kWh used" type="number" step="0.1" min="0.1" required value={invoiceForm.kwhUsed} onChange={(e) => setInvoiceForm({ ...invoiceForm, kwhUsed: e.target.value })} />
            <TextInput label="Amount due ($)" type="number" step="0.01" min="0.01" required={Boolean(editingInvoice)} value={invoiceForm.amountUsd} onChange={(e) => setInvoiceForm({ ...invoiceForm, amountUsd: e.target.value })} />
          </div>
          <TextInput label="Note (optional)" value={invoiceForm.note} onChange={(e) => setInvoiceForm({ ...invoiceForm, note: e.target.value })} />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <Button variant="secondary" onClick={() => setInvoiceOpen(false)}>Cancel</Button>
            <Button type="submit" variant="primary" disabled={saving || (!editingInvoice && Boolean(invoiceForMonth(invoiceForm.facilityId, invoiceForm.billingMonth)))}>
              {editingInvoice ? (saving ? 'Saving…' : 'Save and send again') : saving ? 'Issuing…' : 'Issue check'}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal error={error} open={notifyOpen} title="Send Grid Notification to Customers" onClose={() => setNotifyOpen(false)}>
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
