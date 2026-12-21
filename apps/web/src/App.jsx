import { useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './auth/AuthContext.jsx';
import { AppShell } from './layout/AppShell.jsx';
import { OverviewPage } from './pages/OverviewPage.jsx';
import { SettingsPage } from './pages/SettingsPage.jsx';
import { FacilitiesPage } from './pages/FacilitiesPage.jsx';
import { FacilityDetailPage } from './pages/FacilityDetailPage.jsx';
import { AssetsPage } from './pages/AssetsPage.jsx';
import { MonitoringPage } from './pages/MonitoringPage.jsx';
import { SimulationLabPage } from './pages/SimulationLabPage.jsx';
import { ForecastingPage } from './pages/ForecastingPage.jsx';
import { OptimizationPage } from './pages/OptimizationPage.jsx';
import { NotificationsPage } from './pages/NotificationsPage.jsx';
import { ReportsPage } from './pages/ReportsPage.jsx';
import { SupportPage } from './pages/SupportPage.jsx';
import { ProviderPage } from './pages/ProviderPage.jsx';
import { AboutPage, ContactPage, PrivacyPage, PublicHomePage } from './pages/PublicPages.jsx';
import { ModulePage } from './pages/ModulePage.jsx';
import { AcceptInvitationPage, ForgotPasswordPage, LoginPage, RegisterPage, ResetPasswordPage } from './pages/AuthPages.jsx';
import { Button, Card, TextInput } from './components/ui/index.jsx';
import { Icon } from './components/Icon.jsx';
import { apiRequest } from './lib/api.js';
import { LocaleProvider } from './lib/LocaleContext.jsx';

export default function App() {
  return <LocaleProvider><AppRoutes /></LocaleProvider>;
}

function AppRoutes() {
  const { session, loading } = useAuth();
  const location = useLocation();
  if (loading) return <main className="auth-loading"><span className="skeleton auth-loading-mark"/><span>Checking your secure session…</span></main>;

  return <Routes>
    <Route path="/home" element={<PublicHomePage/>}/>
    <Route path="/about" element={<AboutPage/>}/>
    <Route path="/privacy" element={<PrivacyPage/>}/>
    <Route path="/contact" element={<ContactPage/>}/>
    <Route path="/login" element={<LoginPage/>}/>
    <Route path="/register" element={<RegisterPage/>}/>
    <Route path="/forgot-password" element={<ForgotPasswordPage/>}/>
    <Route path="/reset-password" element={<ResetPasswordPage/>}/>
    <Route path="/accept-invitation" element={<AcceptInvitationPage/>}/>
    <Route path="/" element={session ? <AuthenticatedApp/> : <PublicHomePage/>}/>
    <Route path="*" element={session ? <AuthenticatedApp/> : <Navigate to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`} replace/>}/>
  </Routes>;
}

function AuthenticatedApp() {
  const auth = useAuth();
  const navigate = useNavigate();
  const [toast, setToast] = useState('');
  const [switching, setSwitching] = useState(false);
  const organizations = auth.session.organizations;

  useEffect(() => {
    if (organizations.length && !auth.session.activeOrganizationId) {
      auth.switchOrganization(organizations[0].id).catch((error) => setToast(error.message));
    }
  }, [auth.session.activeOrganizationId, auth.switchOrganization, organizations]);

  async function switchOrganization(id) {
    setSwitching(true);
    try { await auth.switchOrganization(id); setToast('Organization switched.'); }
    catch (error) { setToast(error.message); }
    finally { setSwitching(false); }
  }

  async function logout() {
    try { await auth.signOut(); }
    catch { setToast('Your local session was cleared.'); }
    navigate('/login', { replace: true });
  }

  if (!organizations.length) return <OrganizationSetup onCreated={auth.reload} onNotify={setToast}/>;
  if (!auth.session.activeOrganizationId) return <main className="auth-loading"><span className="skeleton auth-loading-mark"/><span>Opening your organization…</span></main>;

  const role = (auth.session.role || 'support').toLowerCase();
  return <>
    <AppShell session={auth.session} onOrganizationChange={switchOrganization} onLogout={logout} onNotify={setToast} switching={switching}>
      <Routes>
        <Route path="/" element={<OverviewPage onNotify={setToast}/>}/>
        <Route path="/facilities" element={<FacilitiesPage role={role} onNotify={setToast}/>}/>
        <Route path="/facilities/:facilityId" element={<FacilityDetailPage/>}/>
        <Route path="/assets" element={<AssetsPage role={role} onNotify={setToast}/>}/>
        <Route path="/monitoring" element={<MonitoringPage role={role} onNotify={setToast}/>}/>
        <Route path="/simulation-lab" element={import.meta.env.DEV && ['owner', 'manager', 'technician'].includes(role) ? <SimulationLabPage role={role}/> : <Navigate to="/monitoring" replace/>}/>
        <Route path="/forecasting" element={<ForecastingPage role={role} onNotify={setToast}/>}/>
        <Route path="/optimization" element={<OptimizationPage role={role} onNotify={setToast}/>}/>
        <Route path="/notifications" element={<NotificationsPage role={role} onNotify={setToast}/>}/>
        <Route path="/reports" element={<ReportsPage role={role} onNotify={setToast}/>}/>
        <Route path="/support" element={<SupportPage role={role} onNotify={setToast}/>}/>
        <Route path="/provider" element={<ProviderPage role={role} onNotify={setToast}/>}/>
        <Route path="/settings" element={<SettingsPage session={auth.session} onSessionChanged={auth.reload} onNotify={setToast}/>}/>
        <Route path="*" element={<ModulePage role={role}/>}/>
      </Routes>
    </AppShell>
    {toast && <div className="toast-stack"><div className="toast" role="status" aria-live="polite"><Icon name="info" size={18}/><span>{toast}</span><Button variant="plain" size="sm" onClick={() => setToast('')}>Dismiss</Button></div></div>}
  </>;
}

function OrganizationSetup({ onCreated, onNotify }) {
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
  return <main className="organization-setup"><Card><span className="setup-icon"><Icon name="facilities" size={23}/></span><h1>Create an organization</h1><p>Your account isn’t part of an organization yet. Create one to start your OptiPower workspace.</p><form onSubmit={create}><TextInput label="Organization name" minLength={2} maxLength={100} required value={name} onChange={(event) => setName(event.target.value)}/>{error && <p className="form-error" role="alert">{error}</p>}<Button type="submit" variant="primary" disabled={saving}>{saving ? 'Creating…' : 'Create organization'} <Icon name="arrow" size={16}/></Button></form></Card></main>;
}
