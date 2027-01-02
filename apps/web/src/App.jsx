import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './auth/AuthContext.jsx';
import { AppShell } from './layout/AppShell.jsx';
import { AboutPage, ContactPage, PrivacyPage } from './pages/PublicPages.jsx';
import { NotFoundPage } from './pages/NotFoundPage.jsx';
import { AcceptInvitationPage, ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage } from './pages/AuthPages.jsx';
import { Button, Card, IconButton, Skeleton, TextInput } from './components/ui/index.jsx';
import { Icon } from './components/Icon.jsx';
import { apiRequest } from './lib/api.js';
import { LocaleProvider } from './lib/LocaleContext.jsx';

// Each page is its own download, so visitors do not fetch charts and diagrams they never open.
const page = (load, name) => lazy(() => load().then((module) => ({ default: module[name] })));
const HomePage = page(() => import('./pages/HomePage.jsx'), 'HomePage');
const OverviewPage = page(() => import('./pages/OverviewPage.jsx'), 'OverviewPage');
const SettingsPage = page(() => import('./pages/SettingsPage.jsx'), 'SettingsPage');
const FacilitiesPage = page(() => import('./pages/FacilitiesPage.jsx'), 'FacilitiesPage');
const FacilityDetailPage = page(() => import('./pages/FacilityDetailPage.jsx'), 'FacilityDetailPage');
const AssetsPage = page(() => import('./pages/AssetsPage.jsx'), 'AssetsPage');
const MonitoringPage = page(() => import('./pages/MonitoringPage.jsx'), 'MonitoringPage');
const SimulationLabPage = page(() => import('./pages/SimulationLabPage.jsx'), 'SimulationLabPage');
const ForecastingPage = page(() => import('./pages/ForecastingPage.jsx'), 'ForecastingPage');
const OptimizationPage = page(() => import('./pages/OptimizationPage.jsx'), 'OptimizationPage');
const NotificationsPage = page(() => import('./pages/NotificationsPage.jsx'), 'NotificationsPage');
const ReportsPage = page(() => import('./pages/ReportsPage.jsx'), 'ReportsPage');
const SupportPage = page(() => import('./pages/SupportPage.jsx'), 'SupportPage');
const ProviderPage = page(() => import('./pages/ProviderPage.jsx'), 'ProviderPage');

export default function App() {
  return <LocaleProvider><AppRoutes /></LocaleProvider>;
}

function AppRoutes() {
  const { session, loading } = useAuth();
  const location = useLocation();
  if (loading) return <main className="auth-loading"><span className="skeleton auth-loading-mark"/><span>Checking your secure session…</span></main>;

  return <Suspense fallback={null}><Routes>
    <Route path="/" element={<HomePage/>}/>
    <Route path="/home" element={<Navigate to={{ pathname: '/', hash: location.hash }} replace/>}/>
    <Route path="/about" element={<AboutPage/>}/>
    <Route path="/privacy" element={<PrivacyPage/>}/>
    <Route path="/contact" element={<ContactPage/>}/>
    <Route path="/login" element={<LoginPage/>}/>
    <Route path="/register" element={<RegisterPage/>}/>
    <Route path="/forgot-password" element={<ForgotPasswordPage/>}/>
    <Route path="/reset-password" element={<ResetPasswordPage/>}/>
    <Route path="/accept-invitation" element={<AcceptInvitationPage/>}/>
    <Route path="*" element={session ? <AuthenticatedApp/> : <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace/>}/>
  </Routes></Suspense>;
}

function AuthenticatedApp() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [toast, setToast] = useState(null);
  const notify = useCallback((message, tone = 'success') => setToast({ message, tone }), []);
  const notifyError = useCallback((message) => notify(message, 'error'), [notify]);
  const [switching, setSwitching] = useState(false);
  const organizations = auth.session.organizations;

  useEffect(() => {
    if (organizations.length && !auth.session.activeOrganizationId) {
      auth.switchOrganization(organizations[0].id).catch((error) => notifyError(error.message));
    }
  }, [auth.session.activeOrganizationId, auth.switchOrganization, organizations, notifyError]);

  useEffect(() => {
    if (!toast) return undefined;
    const timer = globalThis.setTimeout(() => setToast(null), 4000);
    return () => globalThis.clearTimeout(timer);
  }, [toast]);

  async function switchOrganization(id) {
    setSwitching(true);
    try { await auth.switchOrganization(id); notify('Organization switched.'); }
    catch (error) { notifyError(error.message); }
    finally { setSwitching(false); }
  }

  async function logout() {
    try { await auth.signOut(); }
    catch { notify('Your local session was cleared.', 'info'); }
    navigate('/login', { replace: true });
  }

  if (!organizations.length) return <OrganizationSetup onCreated={auth.reload} onNotify={notify} onLeave={logout}/>;
  if (!auth.session.activeOrganizationId) return <main className="auth-loading"><span className="skeleton auth-loading-mark"/><span>Opening your organization…</span></main>;

  const role = (auth.session.role || 'support').toLowerCase();
  return <>
    <AppShell key={auth.session.activeOrganizationId} session={auth.session} onOrganizationChange={switchOrganization} onLogout={logout} switching={switching}>
      <Suspense fallback={<Skeleton className="chart-skeleton"/>}><Routes>
        <Route path="/overview" element={<OverviewPage onNotify={notify}/>}/>
        <Route path="/facilities" element={<FacilitiesPage role={role} onNotify={notify}/>}/>
        <Route path="/facilities/:facilityId" element={<FacilityDetailPage role={role} onNotify={notify}/>}/>
        <Route path="/assets" element={<AssetsPage role={role} onNotify={notify}/>}/>
        <Route path="/monitoring" element={<MonitoringPage role={role} onNotify={notify}/>}/>
        <Route path="/simulation-lab" element={import.meta.env.DEV && ['owner', 'manager', 'technician'].includes(role) ? <SimulationLabPage role={role} onNotify={notify}/> : <Navigate to="/monitoring" replace/>}/>
        <Route path="/forecasting" element={<ForecastingPage role={role} onNotify={notify}/>}/>
        <Route path="/optimization" element={<OptimizationPage role={role} onNotify={notify}/>}/>
        <Route path="/notifications" element={<NotificationsPage role={role} onNotify={notify}/>}/>
        <Route path="/reports" element={<ReportsPage role={role} onNotify={notify}/>}/>
        <Route path="/support" element={<SupportPage role={role} onNotify={notify}/>}/>
        <Route path="/provider" element={<ProviderPage role={role} onNotify={notify}/>}/>
        <Route path="/settings" element={<SettingsPage session={auth.session} onSessionChanged={auth.reload} onNotify={notify}/>}/>
        <Route path="*" element={<NotFoundPage/>}/>
      </Routes></Suspense>
    </AppShell>
    <div className="toast-stack" role="status" aria-live="polite">{toast && <div key={toast.message} className={`toast toast-${toast.tone}`}><Icon name={toast.tone === 'success' ? 'checkCircle' : 'info'} size={20}/><span>{toast.message}</span><IconButton label="Dismiss" onClick={() => setToast(null)}><Icon name="close" size={16}/></IconButton></div>}</div>
  </>;
}

function OrganizationSetup({ onCreated, onNotify, onLeave }) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  async function create(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try { await apiRequest('/organizations', { method: 'POST', body: { name } }); await onCreated(); onNotify('Organization created.'); }
    catch (cause) { setError(cause.message); }
    finally { setSaving(false); }
  }
  return <main className="organization-setup"><Card><span className="setup-icon"><Icon name="facilities" size={23}/></span><h1>Create an organization</h1><p>Your account isn’t part of an organization yet. Create one to start your OptiPower workspace.</p><form onSubmit={create}><TextInput label="Organization name" minLength={2} maxLength={100} required value={name} onChange={(event) => setName(event.target.value)}/>{error && <p className="form-error" role="alert">{error}</p>}<Button type="submit" variant="primary" disabled={saving}>{saving ? 'Creating…' : 'Create organization'} <Icon name="arrow" size={16}/></Button><Button variant="plain" onClick={onLeave}>Back to sign in</Button></form></Card></main>;
}
