import { useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import { ApiError, apiRequest } from '../lib/api.js';
import { LanguageButton } from '../components/LanguageButton.jsx';
import { LogoMark } from '../components/LogoMark.jsx';
import { Icon } from '../components/Icon.jsx';
import { Badge, Button, Card, Select, TextInput } from '../components/ui/index.jsx';

const NAV_LINKS = [
  { to: '/#product', label: 'Product' },
  { to: '/#solutions', label: 'Solutions' },
  { to: '/#features', label: 'Features' },
  { to: '/about', label: 'About' },
];

const FOOTER_LINKS = [
  { title: 'Product', links: [['/#product', 'Platform'], ['/#features', 'Features'], ['/#how-it-works', 'How It Works'], ['/#analytics', 'Analytics']] },
  { title: 'Solutions', links: ['Factories', 'Hotels', 'Hospitals', 'Commercial buildings'].map((label) => ['/#solutions', label]) },
  { title: 'Company', links: [['/about', 'About'], ['/contact', 'Contact'], ['/privacy', 'Privacy']] },
];

export function PublicLayout({ children }) {
  const { session } = useAuth();
  const { pathname } = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);
  const closeMenu = () => setMobileOpen(false);
  const links = NAV_LINKS.map(({ to, label }) => <Link key={label} to={to} className="pub-nav-link" aria-current={pathname === to ? 'page' : undefined} onClick={closeMenu}>{label}</Link>);
  const actions = session
    ? <Link to="/overview" className="button button-primary">Open Workspace</Link>
    : <><Link to="/login" className="button button-plain">Sign In</Link><Link to="/register" className="button button-primary">Get Started</Link></>;

  return (
    <div className="pub-shell">
      <header className="pub-nav-wrap on-navy">
        <div className="pub-nav">
          <Link className="pub-logo" to="/" onClick={closeMenu}><LogoMark /> OptiPower</Link>
          <nav className="pub-nav-links" aria-label="Primary navigation">{links}</nav>
          <div className="pub-nav-actions"><LanguageButton />{actions}</div>
          <button type="button" className="pub-mobile-toggle" aria-label={mobileOpen ? 'Close menu' : 'Open menu'} aria-expanded={mobileOpen} onClick={() => setMobileOpen((open) => !open)}>
            <Icon name={mobileOpen ? 'close' : 'menu'} size={22} />
          </button>
        </div>
        {mobileOpen && <nav className="pub-mobile-menu" aria-label="Primary navigation">{links}<div><LanguageButton />{actions}</div></nav>}
      </header>

      <main className="pub-main">{children}</main>

      <footer className="pub-footer on-navy">
        <div className="pub-container">
          <div className="pub-footer-brand">
            <Link className="pub-logo" to="/"><LogoMark /> OptiPower</Link>
            <p>Energy management for factories, hotels, hospitals and commercial buildings.</p>
          </div>
          {FOOTER_LINKS.map(({ title, links: items }) => (
            <nav key={title} aria-label={title}><h2>{title}</h2><ul>{items.map(([to, label]) => <li key={label}><Link to={to}>{label}</Link></li>)}</ul></nav>
          ))}
          <p className="pub-copyright">© {new Date().getFullYear()} OptiPower. All rights reserved.</p>
        </div>
      </footer>
    </div>
  );
}

export function AboutPage() {
  return (
    <PublicLayout>
      <section className="pub-section">
        <div className="pub-container" style={{ maxWidth: 940, display: 'grid', gap: 28 }}>
          <div>
            <Badge tone="green" dot>ABOUT OPTIPOWER</Badge>
            <h1 style={{ font: '800 38px/1.12 var(--heading)', letterSpacing: '-1.3px', margin: '12px 0 12px' }}>
              Built for clarity, reliability, and real-world energy savings.
            </h1>
            <p style={{ fontSize: 15, lineHeight: 1.75, color: '#5c6b61', margin: 0 }}>
              OptiPower started with a straightforward goal: give facility managers, energy analysts, and engineering teams a single, honest workspace to understand how power flows through their sites—without black-box predictions or risky automated hardware overrides.
            </p>
          </div>

          <Card style={{ padding: 26, display: 'grid', gap: 12, background: '#fff' }}>
            <div><Badge tone="muted">ABOUT THE CREATOR & PHILOSOPHY</Badge></div>
            <h2 style={{ margin: '4px 0', fontSize: 22 }}>Engineering-first energy intelligence</h2>
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.7, color: '#5c6b61' }}>
              The workspace records facility and asset details, builds baseline or smoothing forecasts from historical readings, and estimates advisory dispatch scenarios. It does not verify readings against devices or control equipment.
            </p>
          </Card>

          <div className="pub-feature-grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))' }}>
            <Card style={{ padding: 20 }}>
              <h3 style={{ margin: '0 0 8px' }}>Strict Tenant Isolation</h3>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)', lineHeight: 1.6 }}>
                Every facility, meter reading, forecast, alert, report, and support ticket is scoped to your organization at both middleware and database layers.
              </p>
            </Card>
            <Card style={{ padding: 20 }}>
              <h3 style={{ margin: '0 0 8px' }}>Explainable Optimization</h3>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)', lineHeight: 1.6 }}>
                Savings estimates are always paired with stated tariff assumptions, battery reserve limits, and peak-shaving rationale.
              </p>
            </Card>
            <Card style={{ padding: 20 }}>
              <h3 style={{ margin: '0 0 8px' }}>Open & Auditable</h3>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)', lineHeight: 1.6 }}>
                Full OpenAPI 3.0 documentation, structured Pino logs, CSV/PDF exports, and immutable audit trails for critical actions.
              </p>
            </Card>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}

export function PrivacyPage() {
  return (
    <PublicLayout>
      <section className="pub-section">
        <div className="pub-container" style={{ maxWidth: 860, display: 'grid', gap: 20 }}>
          <div>
            <Badge tone="green" dot>LEGAL & COMPLIANCE</Badge>
            <h1 style={{ font: '800 36px/1.15 var(--heading)', letterSpacing: '-1px', margin: '12px 0 8px' }}>
              Privacy & Security Policy
            </h1>
            <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)' }}>Effective Date: December 15, 2026</p>
          </div>

          <Card style={{ padding: 22, display: 'grid', gap: 8 }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>1. Data We Collect</h2>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.7, color: '#5c6b61' }}>
              OptiPower collects account details (name, work email, hashed password), organization membership records, facility metadata, energy asset configurations, telemetry measurements, and support conversation history solely to operate your workspace.
            </p>
          </Card>

          <Card id="security" style={{ padding: 22, display: 'grid', gap: 8 }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>2. Multi-Tenant Isolation & Security</h2>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.7, color: '#5c6b61' }}>
              All tenant data is logically isolated by organization ID and enforced by centralized authentication, RBAC, Helmet security headers, rate limiting, and Zod schema validation. Passwords are salted and hashed; refresh tokens are rotated and revocable.
            </p>
          </Card>

          <Card id="cookies" style={{ padding: 22, display: 'grid', gap: 8 }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>3. Cookies & CSRF Protection</h2>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.7, color: '#5c6b61' }}>
              We use essential HTTP-only cookies for session authentication (`op_access`, `op_refresh`) and a double-submit CSRF token (`op_csrf`) to protect state-changing requests. We do not sell or share your telemetry with third-party advertisers.
            </p>
          </Card>

          <Card style={{ padding: 22, display: 'grid', gap: 8 }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>4. Data Export & Deletion Rights</h2>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.7, color: '#5c6b61' }}>
              Authorized users can export energy, cost, emissions, forecasting, and optimization reports in CSV or PDF format at any time. To request full organization data removal or ask privacy questions, please reach out via our{' '}
              <Link to="/contact" style={{ color: '#24513a', fontWeight: 700 }}>Contact page</Link>.
            </p>
          </Card>

          <Card style={{ padding: 22, display: 'grid', gap: 8 }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>5. Error Reporting</h2>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.7, color: '#5c6b61' }}>
              When something fails, technical details such as the error, the page address, loading times and approximate location are sent to Sentry, our error reporting provider, and stored in the EU. We do not include passwords, cookies or form contents.
            </p>
          </Card>

          <Card style={{ padding: 22, display: 'grid', gap: 8 }}>
            <h2 style={{ margin: 0, fontSize: 18 }}>6. Email Delivery</h2>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.7, color: '#5c6b61' }}>
              Contact messages, password reset links, alerts and scheduled reports are delivered by Resend, our email provider. It receives the recipient's address and the content of the email.
            </p>
          </Card>
        </div>
      </section>
    </PublicLayout>
  );
}

const EMPTY_MESSAGE = { name: '', email: '', organization: '', facilityType: 'FACTORY', message: '', website: '' };

export function ContactPage() {
  const [form, setForm] = useState(EMPTY_MESSAGE);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  async function handleSubmit(event) {
    event.preventDefault();
    setError('');
    setSending(true);
    try {
      await apiRequest('/contact', { method: 'POST', body: form }, false);
      setSubmitted(true);
    } catch (cause) { setError(cause instanceof ApiError ? cause.message : 'Your message could not be sent. Try again later.'); }
    finally { setSending(false); }
  }

  return (
    <PublicLayout>
      <section className="pub-section">
        <div className="pub-container" style={{ maxWidth: 980, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 24, alignItems: 'start' }}>
          <div style={{ display: 'grid', gap: 16 }}>
            <div>
              <Badge tone="green" dot>GET IN TOUCH</Badge>
              <h1 style={{ font: '800 36px/1.15 var(--heading)', letterSpacing: '-1px', margin: '12px 0 8px' }}>
                Contact OptiPower
              </h1>
              <p style={{ margin: 0, fontSize: 14, lineHeight: 1.7, color: '#5c6b61' }}>
                Have questions about multi-site onboarding, sensor integrations, or enterprise optimization? Send us a message and we will reply by email.
              </p>
            </div>

            <Card style={{ padding: 18, display: 'grid', gap: 10 }}>
              <div><strong style={{ fontSize: 13 }}>Existing Customers</strong><p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--muted)' }}>Sign in and open <Link to="/support" style={{ color: '#24513a', fontWeight: 600 }}>Live Support Chat</Link> inside your workspace.</p></div>
            </Card>
          </div>

          <Card style={{ padding: 24 }}>
            {submitted ? (
              <div style={{ display: 'grid', gap: 12, textAlign: 'center', padding: '20px 8px' }}>
                <span className="empty-state-icon" style={{ margin: '0 auto' }}><Icon name="checkCircle" size={24} /></span>
                <h2 style={{ margin: 0, fontSize: 20 }}>Message sent</h2>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)', lineHeight: 1.6 }}>
                  Thank you. We will reply to the email address you entered.
                </p>
                <Button variant="secondary" onClick={() => { setSubmitted(false); setForm(EMPTY_MESSAGE); }}>
                  Write another message
                </Button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} style={{ display: 'grid', gap: 14 }}>
                <h2 style={{ margin: 0, fontSize: 18 }}>Send a message</h2>
                {error && <div className="form-error" role="alert">{error}</div>}
                <TextInput label="Your name" minLength={2} maxLength={80} required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                <TextInput label="Work email" maxLength={254} type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <TextInput label="Organization" maxLength={100} value={form.organization} onChange={(e) => setForm({ ...form, organization: e.target.value })} />
                  <Select
                    label="Primary facility type"
                    value={form.facilityType}
                    onChange={(e) => setForm({ ...form, facilityType: e.target.value })}
                    options={[
                      { value: 'FACTORY', label: 'Factory' },
                      { value: 'HOTEL', label: 'Hotel' },
                      { value: 'HOSPITAL', label: 'Hospital' },
                      { value: 'COMMERCIAL', label: 'Commercial Building' },
                      { value: 'INDUSTRIAL', label: 'Industrial Facility' },
                    ]}
                  />
                </div>
                <label className="field">
                  <span className="field-label">How can we help?</span>
                  <textarea
                    className="text-input"
                    required
                    rows={4}
                    maxLength={4000}
                    style={{ height: 'auto', padding: '10px' }}
                    value={form.message}
                    onChange={(e) => setForm({ ...form, message: e.target.value })}
                  />
                </label>
                <div hidden>
                  <TextInput label="Leave this empty" tabIndex={-1} autoComplete="off" value={form.website} onChange={(e) => setForm({ ...form, website: e.target.value })} />
                </div>
                <p style={{ margin: 0, fontSize: 12, color: 'var(--muted)' }}>You can send up to 2 messages a day.</p>
                <Button type="submit" variant="primary" style={{ height: 42 }} disabled={sending}>
                  {sending ? 'Sending…' : 'Send message'} <Icon name="arrow" size={15} />
                </Button>
              </form>
            )}
          </Card>
        </div>
      </section>
    </PublicLayout>
  );
}
