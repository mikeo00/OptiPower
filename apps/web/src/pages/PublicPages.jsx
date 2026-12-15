import { useEffect, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import { Icon } from '../components/Icon.jsx';
import { Badge, Button, Card, IconButton, Select, TextInput } from '../components/ui/index.jsx';

const FEATURES = [
  {
    icon: 'monitoring',
    title: 'Real-Time Telemetry & Anomalies',
    description: 'Stream live kW demand, voltage, solar generation, and battery SoC via Socket.IO with automatic spike detection.',
  },
  {
    icon: 'assets',
    title: 'Interactive Energy Diagrams',
    description: 'Drag, connect, and inspect grid feeds, solar arrays, batteries, and generators on a live React Flow canvas.',
  },
  {
    icon: 'forecasting',
    title: 'Pluggable Load Forecasting',
    description: 'Asynchronous hourly and daily consumption forecasts with confidence intervals, backtest MAPE, and transparent model origins.',
  },
  {
    icon: 'optimization',
    title: '24h Dispatch Optimization',
    description: 'Optimize battery arbitrage, peak shaving, and TOU tariffs with explainable recommendations and human approval.',
  },
  {
    icon: 'notifications',
    title: 'Multi-Channel Alerting',
    description: 'Severity-ranked operational alerts with acknowledgement workflows, inbox badges, and resilient email delivery.',
  },
  {
    icon: 'reports',
    title: 'CSV/PDF Reports & Live Support',
    description: 'Generate scheduled energy, cost, and carbon reports in CSV/PDF and collaborate in tenant-isolated support chat.',
  },
];

const SPECIALTIES = [
  {
    key: 'factories',
    label: 'Factories',
    headline: 'Peak demand shaving & 3-phase load balancing',
    summary: 'Eliminate costly utility demand charges across heavy production shifts without interrupting assembly lines.',
    bullets: [
      'Detect abnormal motor/feeder spikes in real time',
      'Schedule battery discharge during peak manufacturing tariffs',
      'Compare energy intensity per square meter across plants',
    ],
    metricLabel: 'Typical peak reduction',
    metricValue: '18–26%',
  },
  {
    key: 'hotels',
    label: 'Hotels',
    headline: '24/7 hospitality comfort at lower utility cost',
    summary: 'Align HVAC, chillers, and rooftop solar with occupancy cycles and time-of-use electricity rates.',
    bullets: [
      'Hourly & 14-day consumption forecasts for seasonal planning',
      'Automated overnight off-peak battery pre-charging',
      'Executive monthly cost & carbon reports for ownership groups',
    ],
    metricLabel: 'Off-peak arbitrage savings',
    metricValue: '14–22%',
  },
  {
    key: 'hospitals',
    label: 'Hospitals',
    headline: 'Critical power resilience & backup readiness',
    summary: 'Monitor main distribution, battery reserves, and diesel generators continuously with zero black-box automation.',
    bullets: [
      'Instant alerts when battery SoC drops below reserve thresholds',
      'Generator dispatch cost modeling and readiness tracking',
      'Strict role-based access and full audit trail compliance',
    ],
    metricLabel: 'Advisory reserve safety',
    metricValue: '100% Human-Approved',
  },
  {
    key: 'commercial',
    label: 'Commercial Buildings',
    headline: 'Solar self-consumption & portfolio benchmarking',
    summary: 'Unify office towers and retail campuses into one multi-tenant workspace with customizable KPI dashboards.',
    bullets: [
      'Drag-and-drop widget layouts saved per user',
      'Facility-by-facility cost and efficiency comparison',
      'Scheduled weekly PDF digests for property managers',
    ],
    metricLabel: 'Solar utilization lift',
    metricValue: '+31%',
  },
  {
    key: 'industrial',
    label: 'Industrial Facilities',
    headline: 'Multi-site telemetry, forecasting & carbon accounting',
    summary: 'Scale across regional distribution centers with RabbitMQ background workers and OpenAPI integrations.',
    bullets: [
      'Sensor, external inverter API, and simulation data providers',
      'CO2e emissions tracking and exportable compliance tables',
      'Dedicated Support role with scoped operational log visibility',
    ],
    metricLabel: 'API & Worker latency',
    metricValue: '< 150 ms',
  },
];

function PublicLayout({ children }) {
  const { session } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className="pub-shell">
      <header className="pub-nav-wrap">
        <div className="pub-nav">
          <Link className="brand" to="/home" onClick={() => setMobileOpen(false)}>
            <span className="brand-mark"><Icon name="bolt" size={18} strokeWidth={2.1} /></span>
            <span>OptiPower</span>
          </Link>

          <nav className="pub-nav-links" aria-label="Primary navigation">
            <NavLink to="/home" className={({ isActive }) => `pub-nav-link ${isActive ? 'pub-nav-link-active' : ''}`}>Home</NavLink>
            <a href="/home#features" className="pub-nav-link">Features</a>
            <a href="/home#specialties" className="pub-nav-link">Specialties</a>
            <NavLink to="/about" className={({ isActive }) => `pub-nav-link ${isActive ? 'pub-nav-link-active' : ''}`}>About</NavLink>
            <NavLink to="/privacy" className={({ isActive }) => `pub-nav-link ${isActive ? 'pub-nav-link-active' : ''}`}>Privacy</NavLink>
            <NavLink to="/contact" className={({ isActive }) => `pub-nav-link ${isActive ? 'pub-nav-link-active' : ''}`}>Contact</NavLink>
          </nav>

          <div className="pub-nav-actions">
            {session ? (
              <Link to="/" className="button button-primary">Open Workspace <Icon name="arrow" size={15} /></Link>
            ) : (
              <>
                <Link to="/login" className="button button-plain">Sign in</Link>
                <Link to="/register" className="button button-primary">Get started <Icon name="arrow" size={15} /></Link>
              </>
            )}
          </div>

          <IconButton
            label={mobileOpen ? 'Close menu' : 'Open menu'}
            className="pub-mobile-toggle"
            onClick={() => setMobileOpen((v) => !v)}
          >
            <Icon name={mobileOpen ? 'close' : 'menu'} size={20} />
          </IconButton>
        </div>

        {mobileOpen && (
          <div className="pub-mobile-menu">
            <Link className="pub-nav-link" to="/home" onClick={() => setMobileOpen(false)}>Home</Link>
            <a className="pub-nav-link" href="/home#features" onClick={() => setMobileOpen(false)}>Features</a>
            <a className="pub-nav-link" href="/home#specialties" onClick={() => setMobileOpen(false)}>Specialties</a>
            <Link className="pub-nav-link" to="/about" onClick={() => setMobileOpen(false)}>About</Link>
            <Link className="pub-nav-link" to="/privacy" onClick={() => setMobileOpen(false)}>Privacy Policy</Link>
            <Link className="pub-nav-link" to="/contact" onClick={() => setMobileOpen(false)}>Contact</Link>
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              {session ? (
                <Link to="/" className="button button-primary" style={{ flex: 1 }} onClick={() => setMobileOpen(false)}>Open Workspace</Link>
              ) : (
                <>
                  <Link to="/login" className="button button-secondary" style={{ flex: 1 }} onClick={() => setMobileOpen(false)}>Sign in</Link>
                  <Link to="/register" className="button button-primary" style={{ flex: 1 }} onClick={() => setMobileOpen(false)}>Get started</Link>
                </>
              )}
            </div>
          </div>
        )}
      </header>

      <main className="pub-main">{children}</main>

      <footer className="pub-footer">
        <div className="pub-container">
          <div className="pub-footer-grid">
            <div>
              <Link className="brand" to="/home" style={{ color: '#fff', padding: 0, marginBottom: 10 }}>
                <span className="brand-mark"><Icon name="bolt" size={18} strokeWidth={2.1} /></span>
                <span>OptiPower</span>
              </Link>
              <p style={{ fontSize: 12, lineHeight: 1.65, maxWidth: 290, margin: 0 }}>
                Multi-tenant energy monitoring, forecasting, and advisory optimization built for factories, hospitals, hotels, and commercial portfolios.
              </p>
            </div>
            <div>
              <h4>Platform</h4>
              <ul>
                <li><a href="/home#features">Features</a></li>
                <li><a href="/home#specialties">Industry Specialties</a></li>
                <li><Link to="/register">Create Workspace</Link></li>
                <li><a href="/api/v1/docs" target="_blank" rel="noreferrer">API Docs (Swagger)</a></li>
              </ul>
            </div>
            <div>
              <h4>Company</h4>
              <ul>
                <li><Link to="/about">About OptiPower</Link></li>
                <li><Link to="/contact">Contact & Demo</Link></li>
                <li><Link to="/login">Sign In</Link></li>
              </ul>
            </div>
            <div>
              <h4>Legal & Trust</h4>
              <ul>
                <li><Link to="/privacy">Privacy Policy</Link></li>
                <li><Link to="/privacy#security">Security & Isolation</Link></li>
                <li><Link to="/privacy#cookies">Cookies & Sessions</Link></li>
              </ul>
            </div>
          </div>
          <div className="pub-footer-bottom">
            <span>© {new Date().getFullYear()} OptiPower Energy Systems. All rights reserved.</span>
            <span>Multi-Tenant · RBAC Enforced · Advisory-First Control</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

export function PublicHomePage() {
  const { session } = useAuth();
  const [activeSpecialty, setActiveSpecialty] = useState('factories');
  const [tick, setTick] = useState(0);

  useEffect(() => {
    const id = globalThis.setInterval(() => setTick((t) => (t + 1) % 100), 2200);
    return () => globalThis.clearInterval(id);
  }, []);

  const solarKw = 68 + (tick % 7) * 2;
  const batterySoc = 74 + (tick % 5);
  const gridKw = 112 - (tick % 4) * 3;
  const savingsUsd = (142.5 + (tick % 6) * 1.4).toFixed(2);
  const specialty = SPECIALTIES.find((s) => s.key === activeSpecialty) ?? SPECIALTIES[0];

  return (
    <PublicLayout>
      <section className="pub-hero">
        <div className="pub-hero-grid-bg" aria-hidden="true" />
        <div className="pub-orb pub-orb-1" aria-hidden="true" />
        <div className="pub-orb pub-orb-2" aria-hidden="true" />
        <div className="pub-container pub-hero-inner">
          <div>
            <Badge tone="green" dot>INTELLIGENT ENERGY MANAGEMENT</Badge>
            <h1 className="pub-hero-title">
              Monitor, forecast, and <span>optimize every kilowatt.</span>
            </h1>
            <p className="pub-hero-sub">
              OptiPower unifies facility telemetry, interactive energy-flow diagrams, load forecasting, and tariff-aware battery optimization in one secure multi-tenant platform.
            </p>
            <div className="pub-hero-cta">
              <Link to={session ? '/' : '/register'} className="button button-primary pub-btn-lg">
                {session ? 'Go to Dashboard' : 'Start Free Workspace'} <Icon name="arrow" size={16} />
              </Link>
              <a href="#features" className="button button-secondary pub-btn-lg">
                Explore Features
              </a>
            </div>
          </div>

          <div className="pub-stage" aria-label="Live energy flow preview">
            <div className="pub-stage-header">
              <div>
                <Badge tone="green" dot>LIVE TELEMETRY PREVIEW</Badge>
                <strong style={{ display: 'block', marginTop: 4, fontSize: 14 }}>Northstar Plant · Main Microgrid</strong>
              </div>
              <Badge tone="muted">SIMULATED</Badge>
            </div>
            <div className="pub-stage-nodes">
              <div className="pub-node-card">
                <span style={{ fontSize: 11, color: 'var(--muted)' }}>Solar Array</span>
                <strong>PV Generation</strong>
                <span className="pub-node-metric">{solarKw} kW</span>
                <div className="pub-flow-bar"><i /></div>
              </div>
              <div className="pub-node-card">
                <span style={{ fontSize: 11, color: 'var(--muted)' }}>Battery Storage</span>
                <strong>BESS Reserve</strong>
                <span className="pub-node-metric">{batterySoc}% SoC</span>
                <div className="pub-flow-bar"><i style={{ animationDelay: '0.6s' }} /></div>
              </div>
              <div className="pub-node-card">
                <span style={{ fontSize: 11, color: 'var(--muted)' }}>Utility Grid</span>
                <strong>Net Import</strong>
                <span className="pub-node-metric">{gridKw} kW</span>
                <div className="pub-flow-bar"><i style={{ animationDelay: '1.1s' }} /></div>
              </div>
              <div className="pub-node-card">
                <span style={{ fontSize: 11, color: 'var(--muted)' }}>Optimizer</span>
                <strong>Projected Savings</strong>
                <span className="pub-node-metric" style={{ color: '#15803d' }}>${savingsUsd}/d</span>
                <div className="pub-flow-bar"><i style={{ animationDelay: '1.5s' }} /></div>
              </div>
            </div>
            <div className="pub-stage-footer">
              <span>Advisory schedule · Peak shaving active</span>
              <Link to="/contact" style={{ color: '#24513a', fontWeight: 700 }}>Request live demo →</Link>
            </div>
          </div>
        </div>
      </section>

      <section className="pub-stats-band">
        <div className="pub-container pub-stats-grid">
          <div><div className="pub-stat-val">5 Roles</div><div className="pub-stat-lbl">Backend-enforced RBAC</div></div>
          <div><div className="pub-stat-val">24h / 14d</div><div className="pub-stat-lbl">Async load forecasting</div></div>
          <div><div className="pub-stat-val">7 Reports</div><div className="pub-stat-lbl">CSV & PDF exports</div></div>
          <div><div className="pub-stat-val">100%</div><div className="pub-stat-lbl">Tenant-isolated data</div></div>
        </div>
      </section>

      <section id="features" className="pub-section">
        <div className="pub-container">
          <div className="pub-section-head">
            <Badge tone="green">CORE CAPABILITIES</Badge>
            <h2>Everything energy teams need, built as one cohesive platform</h2>
            <p>From real-time meter ingestion and React Flow diagrams to RabbitMQ-backed forecasting and CSV/PDF reporting.</p>
          </div>
          <div className="pub-feature-grid">
            {FEATURES.map((feat) => (
              <article key={feat.title} className="pub-feature-card">
                <div className="pub-feature-icon"><Icon name={feat.icon} size={22} /></div>
                <h3>{feat.title}</h3>
                <p>{feat.description}</p>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section id="specialties" className="pub-section pub-section-alt">
        <div className="pub-container">
          <div className="pub-section-head">
            <Badge tone="green">INDUSTRY SPECIALTIES</Badge>
            <h2>Tailored for high-impact commercial and industrial sites</h2>
            <p>Select a sector below to see how OptiPower adapts to your operational constraints and tariff structure.</p>
          </div>

          <div className="pub-specialty-tabs" role="tablist" aria-label="Industry specialties">
            {SPECIALTIES.map((item) => (
              <button
                key={item.key}
                type="button"
                role="tab"
                aria-selected={activeSpecialty === item.key}
                className={`pub-specialty-tab ${activeSpecialty === item.key ? 'pub-specialty-tab-active' : ''}`}
                onClick={() => setActiveSpecialty(item.key)}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="pub-specialty-panel" key={specialty.key}>
            <div>
              <Badge tone="muted">{specialty.label.toUpperCase()}</Badge>
              <h3 style={{ font: '800 24px/1.2 var(--heading)', margin: '10px 0 8px', color: '#1d2e23' }}>{specialty.headline}</h3>
              <p style={{ margin: 0, fontSize: 14, lineHeight: 1.65, color: '#5c6c61' }}>{specialty.summary}</p>
              <ul className="pub-specialty-list">
                {specialty.bullets.map((b) => (
                  <li key={b}><Icon name="checkCircle" size={16} /> <span>{b}</span></li>
                ))}
              </ul>
            </div>
            <Card style={{ padding: 24, display: 'grid', gap: 12, background: '#fff' }}>
              <span style={{ fontSize: 12, color: 'var(--muted)' }}>{specialty.metricLabel}</span>
              <div style={{ font: '800 34px var(--heading)', color: '#24513a' }}>{specialty.metricValue}</div>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--muted)', lineHeight: 1.6 }}>
                Backed by explicit tariff assumptions, facility asset capacities, and human-approved optimization schedules.
              </p>
              <Link to="/register" className="button button-primary" style={{ justifySelf: 'start' }}>
                Configure for {specialty.label} <Icon name="arrow" size={15} />
              </Link>
            </Card>
          </div>
        </div>
      </section>

      <section className="pub-section">
        <div className="pub-container">
          <div className="pub-cta-banner">
            <div>
              <h2>Ready to take control of your facility energy costs?</h2>
              <p>Create your organization workspace in seconds or reach out to our engineering team for a guided walkthrough.</p>
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <Link to="/register" className="button button-secondary pub-btn-lg" style={{ color: '#1d2e23' }}>Create Free Account</Link>
              <Link to="/contact" className="button button-plain pub-btn-lg" style={{ color: '#fff', borderColor: 'rgba(255,255,255,.35)', border: '1px solid rgba(255,255,255,.35)' }}>Contact Us</Link>
            </div>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}

export function AboutPage() {
  return (
    <PublicLayout>
      <section className="pub-section">
        <div className="pub-container" style={{ maxWidth: 940, display: 'grid', gap: 28 }}>
          <div>
            <Badge tone="green" dot>ABOUT OPTIPOWER</Badge>
            <h1 style={{ font: '800 38px/1.12 var(--heading)', letterSpacing: '-1.3px', margin: '12px 0 12px', color: '#1b2e22' }}>
              Built for clarity, reliability, and real-world energy savings.
            </h1>
            <p style={{ fontSize: 15, lineHeight: 1.75, color: '#5c6b61', margin: 0 }}>
              OptiPower started with a straightforward goal: give facility managers, energy analysts, and engineering teams a single, honest workspace to understand how power flows through their sites—without black-box predictions or risky automated hardware overrides.
            </p>
          </div>

          <Card style={{ padding: 26, display: 'grid', gap: 12, background: '#fff' }}>
            <Badge tone="muted">ABOUT THE CREATOR & PHILOSOPHY</Badge>
            <h2 style={{ margin: '4px 0', fontSize: 22 }}>Engineering-first energy intelligence</h2>
            <p style={{ margin: 0, fontSize: 14, lineHeight: 1.7, color: '#5c6b61' }}>
              We designed OptiPower as a maintainable modular monolith—combining React, Vite, Recharts, and React Flow on the frontend with Express, PostgreSQL, Prisma, Socket.IO, and RabbitMQ on the backend. Every forecast clearly states whether it is a statistical baseline, a smoothing model, or a simulated profile, and every optimization recommendation requires explicit human approval.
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
        </div>
      </section>
    </PublicLayout>
  );
}

export function ContactPage() {
  const [form, setForm] = useState({ name: '', email: '', organization: '', facilityType: 'FACTORY', message: '' });
  const [submitted, setSubmitted] = useState(false);

  function handleSubmit(event) {
    event.preventDefault();
    setSubmitted(true);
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
                Have questions about multi-site onboarding, sensor integrations, or enterprise optimization? Send us a note and our team will respond within one business day.
              </p>
            </div>

            <Card style={{ padding: 18, display: 'grid', gap: 10 }}>
              <div><strong style={{ fontSize: 13 }}>Engineering & Onboarding</strong><p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--muted)' }}>hello@optipower.local</p></div>
              <div><strong style={{ fontSize: 13 }}>Security & Privacy</strong><p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--muted)' }}>security@optipower.local</p></div>
              <div><strong style={{ fontSize: 13 }}>Existing Customers</strong><p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--muted)' }}>Sign in and open <Link to="/support" style={{ color: '#24513a', fontWeight: 600 }}>Live Support Chat</Link> inside your workspace.</p></div>
            </Card>
          </div>

          <Card style={{ padding: 24 }}>
            {submitted ? (
              <div style={{ display: 'grid', gap: 12, textAlign: 'center', padding: '20px 8px' }}>
                <span className="empty-state-icon" style={{ margin: '0 auto' }}><Icon name="checkCircle" size={24} /></span>
                <h2 style={{ margin: 0, fontSize: 20 }}>Message received</h2>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--muted)', lineHeight: 1.6 }}>
                  Thanks, <strong>{form.name}</strong>! We’ve logged your inquiry for <strong>{form.organization || 'your facility'}</strong> and will reply to <strong>{form.email}</strong> shortly.
                </p>
                <Button variant="secondary" onClick={() => { setSubmitted(false); setForm({ name: '', email: '', organization: '', facilityType: 'FACTORY', message: '' }); }}>
                  Send another message
                </Button>
              </div>
            ) : (
              <form onSubmit={handleSubmit} style={{ display: 'grid', gap: 14 }}>
                <h2 style={{ margin: 0, fontSize: 18 }}>Send a message</h2>
                <TextInput label="Your name" required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
                <TextInput label="Work email" type="email" required value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                  <TextInput label="Organization" value={form.organization} onChange={(e) => setForm({ ...form, organization: e.target.value })} />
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
                    style={{ height: 'auto', padding: '10px' }}
                    value={form.message}
                    onChange={(e) => setForm({ ...form, message: e.target.value })}
                  />
                </label>
                <Button type="submit" variant="primary" style={{ height: 42 }}>
                  Send message <Icon name="arrow" size={15} />
                </Button>
              </form>
            )}
          </Card>
        </div>
      </section>
    </PublicLayout>
  );
}
