import { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { io } from 'socket.io-client';
import logo from '../assets/logo.png';
import { Icon } from '../components/Icon.jsx';
import { Badge, Button, Drawer, EmptyState, IconButton, Popover, Select, Skeleton } from '../components/ui/index.jsx';
import { navSections, routeDetails } from '../lib/navigation.js';
import { apiRequest } from '../lib/api.js';
import { FacilityContext } from '../lib/FacilityContext.jsx';
import { useLocale } from '../lib/LocaleContext.jsx';

const roleLabels = { OWNER: 'Owner', MANAGER: 'Manager', ANALYST: 'Analyst', TECHNICIAN: 'Technician', SUPPORT: 'Support' };

function initials(name = '') {
  return name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0].toUpperCase()).join('') || 'OP';
}

function readPreferences() {
  try { return JSON.parse(localStorage.getItem('optipower-preferences') || '{}'); }
  catch { return {}; }
}

export function AppShell({ children, session, onOrganizationChange, onLogout, switching }) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [desktopNavOpen, setDesktopNavOpen] = useState(true);
  const [assetsNavOpen, setAssetsNavOpen] = useState(false);
  const [serviceState, setServiceState] = useState('checking');
  const [preferences, setPreferences] = useState(readPreferences);
  const [facilities, setFacilities] = useState([]);
  const [facilitiesState, setFacilitiesState] = useState('loading');
  const [facilityId, setFacilityId] = useState('');
  const [inbox, setInbox] = useState({ alerts: [], unreadCount: 0 });
  const location = useLocation();
  const navigate = useNavigate();
  const { locale, setLocale, t } = useLocale();
  const organizations = session.organizations;
  const organization = organizations.find((item) => item.id === session.activeOrganizationId) ?? organizations[0];
  const route = routeDetails[location.pathname] ?? { title: 'Workspace module', icon: 'overview' };
  const role = organization?.role ?? session.role ?? 'SUPPORT';
  const itemsBySection = useMemo(() => navSections.map((section) => ({
    ...section,
    label: t(section.label),
    items: section.items.filter((item) =>
      item.roles.includes(role.toLowerCase()) &&
      (!item.providerOnly || organization?.kind === 'PROVIDER') &&
      (!item.consumerOnly || organization?.kind !== 'PROVIDER')
    ).map((item) => ({ ...item, label: t(item.label) })),
  })).filter((section) => section.items.length > 0), [role, organization?.kind, t]);
  const facility = facilities.find((item) => item.id === facilityId);

  function selectFacility(id) {
    setFacilityId(id);
    if (organization?.id) localStorage.setItem(`optipower-facility-${organization.id}`, id);
  }

  async function checkService() {
    setServiceState('checking');
    try {
      const response = await fetch('/api/v1/health');
      const body = await response.json();
      if (!response.ok || !body.success || body.data.database !== 'connected') throw new Error('Service unavailable');
      setServiceState('connected');
    } catch {
      setServiceState('unavailable');
    }
  }

  useEffect(() => { checkService(); }, []);
  useEffect(() => {
    const openAssetsNavigation = () => {
      if (window.matchMedia('(max-width: 860px)').matches) {
        document.body.classList.remove('assets-navigation-open');
        setMobileNavOpen(true);
      } else {
        document.body.classList.add('assets-navigation-open');
        setDesktopNavOpen(true);
        setAssetsNavOpen(true);
      }
    };
    window.addEventListener('optipower-open-assets-navigation', openAssetsNavigation);
    return () => window.removeEventListener('optipower-open-assets-navigation', openAssetsNavigation);
  }, []);
  useEffect(() => {
    if (location.pathname !== '/assets') {
      setAssetsNavOpen(false);
      document.body.classList.remove('assets-navigation-open');
    }
  }, [location.pathname]);
  useEffect(() => {
    const syncPreferences = (event) => setPreferences(event.detail ?? readPreferences());
    window.addEventListener('optipower-preferences-updated', syncPreferences);
    return () => window.removeEventListener('optipower-preferences-updated', syncPreferences);
  }, []);
  useEffect(() => {
    if (!organization?.id) return undefined;
    let cancelled = false;
    setFacilitiesState('loading');
    apiRequest(`/organizations/${organization.id}/facilities`).then((result) => {
      if (cancelled) return;
      const items = result.facilities;
      const savedId = localStorage.getItem(`optipower-facility-${organization.id}`);
      setFacilities(items);
      setFacilityId(savedId === 'all' ? 'all' : items.some((item) => item.id === savedId) ? savedId : items[0]?.id ?? 'all');
      setFacilitiesState('ready');
    }).catch(() => { if (!cancelled) { setFacilities([]); setFacilityId(''); setFacilitiesState('error'); } });
    return () => { cancelled = true; };
  }, [organization?.id]);

  useEffect(() => {
    if (!organization?.id) return undefined;
    let cancelled = false;
    const loadInbox = () => {
      apiRequest('/alerts?unreadOnly=true&limit=5')
        .then((res) => { if (!cancelled) setInbox({ alerts: res.alerts ?? [], unreadCount: res.unreadCount ?? 0 }); })
        .catch(() => {});
    };
    loadInbox();
    const socket = io({ withCredentials: true, reconnection: true, reconnectionDelay: 2000 });
    socket.on('alert:created', loadInbox);
    socket.on('alert:updated', loadInbox);
    const pollId = globalThis.setInterval(loadInbox, 30_000);
    return () => { cancelled = true; globalThis.clearInterval(pollId); socket.disconnect(); };
  }, [organization?.id]);

  async function chooseOrganization(event) {
    const id = event.target.value;
    if (!id || id === organization?.id) return;
    try { await onOrganizationChange(id); }
    catch { /* The session error is shown by the parent and existing context remains selected. */ }
  }

  function chooseFacility(event) {
    selectFacility(event.target.value);
  }

  const organizationOptions = organizations.map(({ id, name }) => ({ value: id, label: name }));
  const facilityOptions = facilities.length ? [{ value: 'all', label: 'All facilities' }, ...facilities.map(({ id, name }) => ({ value: id, label: name }))] : [{ value: '', label: facilitiesState === 'loading' ? 'Loading facilities…' : facilitiesState === 'error' ? 'Facilities unavailable' : 'No facilities yet', disabled: true }];

  return <div className={`app-frame ${desktopNavOpen ? '' : 'desktop-nav-closed'} ${assetsNavOpen ? 'assets-nav-open' : ''}`} data-density={preferences.density === 'compact' ? 'compact' : 'comfortable'}>
    {desktopNavOpen && <aside className="sidebar desktop-sidebar"><SidebarContent role={role} organization={organization} sections={itemsBySection} locale={locale} t={t} onNavigate={() => { setAssetsNavOpen(false); document.body.classList.remove('assets-navigation-open'); }} onCloseSidebar={() => { setDesktopNavOpen(false); setAssetsNavOpen(false); document.body.classList.remove('assets-navigation-open'); }} /></aside>}
    <div className="app-main">
      <header className="app-header">
        <IconButton label={desktopNavOpen ? 'Close navigation' : 'Open navigation'} className="desktop-nav-toggle" onClick={() => setDesktopNavOpen((open) => !open)}><Icon name="menu" /></IconButton>
        <IconButton label="Open navigation" className="mobile-menu-button" onClick={() => setMobileNavOpen(true)}><Icon name="menu" /></IconButton>
        <div className="breadcrumbs"><span className="breadcrumb-root">{t('Workspace')}</span><span className="breadcrumb-divider">/</span><strong>{t(route.title)}</strong></div>
        <div className="header-actions">
          <Badge tone="preview">{t('Secure workspace')}</Badge>
          <Select className="header-select language-select" aria-label={t('Language')} value={locale} onChange={(event) => setLocale(event.target.value)} options={[{ value: 'en', label: 'EN' }, { value: 'ar', label: 'عربي' }]} />
          <Select className="header-select organization-select" aria-label={t('Switch organization')} value={organization?.id ?? ''} onChange={chooseOrganization} disabled={switching || organizations.length < 2} options={organizationOptions} />
          <Select className="header-select facility-select" aria-label={t('Choose facility')} value={facilityId} onChange={chooseFacility} disabled={facilitiesState !== 'ready' || facilities.length === 0} options={facilityOptions} />
          <Popover label={t('Notifications')} icon={<Icon name="bell" />} badge={inbox.unreadCount > 0} className="notification-popover">{({ close }) => <>
            <div className="popover-title-row"><div><span className="overline">INBOX</span><h3>{t('Notifications')}</h3></div><Badge tone={inbox.unreadCount > 0 ? 'danger' : 'neutral'}>{inbox.unreadCount} {locale === 'ar' ? 'جديد' : 'new'}</Badge></div>
            {inbox.alerts.length ? (
              <div style={{ display: 'grid', gap: 8, margin: '8px 0' }}>
                {inbox.alerts.map((a) => (
                  <button key={a.id} type="button" style={{ textAlign: 'left', padding: '8px 10px', borderRadius: 8, border: '1px solid #edf0ec', background: '#fafcfa' }} onClick={() => { close(); navigate('/notifications'); }}>
                    <strong style={{ display: 'block', fontSize: 12 }}>{a.title}</strong>
                    <small style={{ color: 'var(--muted)' }}>{a.severity} · {a.facility?.name ?? 'Workspace'}</small>
                  </button>
                ))}
              </div>
            ) : (
              <EmptyState icon="notifications" title="You’re all caught up" description="New alerts and updates will appear here." />
            )}
            <button className="popover-footer-link" type="button" onClick={() => { close(); navigate('/notifications'); }}>View all notifications <Icon name="arrow" size={15} /></button>
          </>}</Popover>
          <Popover label="Account and session" icon={<span className="profile-avatar">{initials(session.user.fullName)}</span>} className="profile-popover">{({ close }) => <>
            <div className="profile-summary"><span className="profile-avatar profile-avatar-large">{initials(session.user.fullName)}</span><div><strong>{preferences.displayName || session.user.fullName}</strong><span>{session.user.email}</span></div></div>
            <div className="popover-divider" />
            <div className="account-role"><span>Role in this organization</span><Badge>{roleLabels[role] ?? role}</Badge></div>
            <button className="popover-footer-link" type="button" onClick={() => { close(); navigate('/settings'); }}>Account settings <Icon name="arrow" size={15} /></button>
            <button className="popover-footer-link signout-link" type="button" onClick={() => { close(); onLogout(); }}>{t('Sign out')} <Icon name="close" size={15} /></button>
          </>}</Popover>
        </div>
      </header>
      <main className="page-content">
        <div className="page-context"><div className="context-status"><Badge tone="muted" dot>{t('SECURE SESSION')}</Badge>{serviceState === 'checking' ? <span className="service-checking"><Skeleton className="status-skeleton" /> {t('Checking API and database')}</span> : <Badge tone={serviceState === 'connected' ? 'green' : 'amber'} dot>{t(serviceState === 'connected' ? 'API and database connected' : 'API or database unavailable')}</Badge>}{serviceState === 'unavailable' && <Button variant="plain" size="sm" onClick={checkService}>{locale === 'ar' ? 'إعادة المحاولة' : 'Retry'}</Button>}</div><span className="context-workspace">{organization?.name} <span className="context-divider">/</span> {facility?.name ?? (facilitiesState === 'ready' ? (locale === 'ar' ? 'لا توجد منشآت' : 'No facilities yet') : (locale === 'ar' ? 'جارٍ تحميل المنشآت…' : 'Loading facilities…'))}</span></div>
        <FacilityContext.Provider value={{ facilityId, setFacilityId: selectFacility }}>{children}</FacilityContext.Provider>
      </main>
    </div>
    <Drawer open={mobileNavOpen} title="Navigation" onClose={() => setMobileNavOpen(false)}>
      <div className="mobile-drawer-content"><div className="mobile-workspace-selectors"><Select label={t('Organization')} aria-label={t('Switch organization')} value={organization?.id ?? ''} onChange={chooseOrganization} disabled={switching || organizations.length < 2} options={organizationOptions} /><Select label={t('Facility')} aria-label={t('Choose facility')} value={facilityId} onChange={chooseFacility} disabled={facilitiesState !== 'ready' || facilities.length === 0} options={facilityOptions} /></div><SidebarContent role={role} organization={organization} sections={itemsBySection} onNavigate={() => setMobileNavOpen(false)} locale={locale} t={t} /></div>
    </Drawer>
  </div>;
}

function SidebarContent({ role, organization, sections, onNavigate, onCloseSidebar, locale, t }) {
  return <div className="sidebar-inner">
    <Link className="brand" to="/" onClick={onNavigate}><img className="brand-image" src={logo} alt="" /><span>OptiPower</span></Link>
    {onCloseSidebar && <IconButton className="sidebar-close-button" label={t('Close navigation')} onClick={onCloseSidebar}><Icon name="close" size={16} /></IconButton>}
    <div className="sidebar-workspace"><span className="workspace-monogram">{initials(organization?.name)}</span><span><strong>{organization?.name ?? t('Organization')}</strong><small>{localeText(t, 'Organization workspace', 'مساحة عمل المؤسسة', locale)}</small></span></div>
    <nav className="side-nav" aria-label={localeText(t, 'Main navigation', 'القائمة الرئيسية', locale)}>
      {sections.map((section) => <div className="nav-section" key={section.label}><p className="nav-section-label">{section.label}</p>{section.items.map((item) => <NavLink key={item.path} to={item.path} end={item.path === '/'} onClick={onNavigate} className={({ isActive }) => `nav-item ${isActive ? 'nav-item-active' : ''}`}><Icon name={item.icon} size={18} /><span>{item.label}</span></NavLink>)}</div>)}
    </nav>
    <div className="sidebar-bottom"><div className="role-chip"><span className="role-indicator" /><span>{localeText(t, 'Organization role', 'دور المؤسسة', locale)}</span><strong>{roleLabels[role] ?? role}</strong></div><div className="sidebar-help-card"><span className="help-icon"><Icon name="support" size={17} /></span><strong>{localeText(t, 'Need a hand?', 'هل تحتاج إلى مساعدة؟', locale)}</strong><span>{localeText(t, 'Visit the support center.', 'تفضّل بزيارة مركز الدعم.', locale)}</span><Link to="/support" onClick={onNavigate}>{localeText(t, 'Get support', 'احصل على الدعم', locale)} <Icon name="arrow" size={13} /></Link></div><p className="sidebar-version">OPTIPOWER <span>·</span> {localeText(t, 'SECURE WORKSPACE', 'مساحة عمل آمنة', locale)}</p></div>
  </div>;
}

function localeText(t, english, arabic, locale) { return locale === 'ar' ? (t(english) === english ? arabic : t(english)) : english; }
