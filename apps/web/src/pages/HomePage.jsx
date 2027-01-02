import { Suspense, lazy, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext.jsx';
import { DashboardPreview } from '../components/home/DashboardPreview.jsx';
import { Icon } from '../components/Icon.jsx';
import { PublicLayout } from './PublicPages.jsx';

// The chart library is large, so it is downloaded after the rest of the page is on screen.
const AnalyticsPreview = lazy(() => import('../components/home/AnalyticsPreview.jsx').then((module) => ({ default: module.AnalyticsPreview })));

const SOURCES = [
  { icon: 'grid', title: 'Grid', text: 'Monitor electricity imported from the utility.' },
  { icon: 'solar', title: 'Solar', text: 'Track renewable energy production.' },
  { icon: 'battery', title: 'Battery', text: 'Monitor storage and discharge.' },
  { icon: 'generator', title: 'Generators', text: 'Manage backup power availability.' },
];

const SOLUTIONS = [
  { title: 'Factories', text: 'Plan production loads around tariffs and backup supply.' },
  { title: 'Hotels', text: 'Follow guest and cooling demand across the whole day.' },
  { title: 'Hospitals', text: 'Know how much backup power is available before you need it.' },
  { title: 'Commercial buildings', text: 'Compare energy use and cost across every site.' },
];

const FEATURES = [
  { icon: 'monitoring', title: 'Energy Monitoring', text: 'Follow consumption and production for every asset, from your own meters or estimated from your setup and local weather.' },
  { icon: 'optimization', title: 'Intelligent Optimization', text: 'Identify opportunities to reduce energy costs through smarter energy distribution.' },
  { icon: 'forecasting', title: 'Predictive Analytics', text: 'Analyze historical consumption patterns and forecast future energy demand.' },
  { icon: 'cost', title: 'Energy Cost Management', text: 'Track electricity expenses and identify cost-saving opportunities.' },
  { icon: 'facilities', title: 'Infrastructure Management', text: 'Manage multiple facilities and their energy assets from one centralized platform.' },
  { icon: 'notifications', title: 'Smart Alerts', text: 'Receive notifications about abnormal consumption, equipment issues, and power interruptions.' },
];

const STEPS = [
  { title: 'Describe Your Infrastructure', text: 'Add your facilities and energy assets. No hardware is needed to start.' },
  { title: 'Monitor and Analyze', text: 'See metered or estimated energy data, updated every 10 minutes.' },
  { title: 'Optimize and Save', text: 'Use intelligent insights to improve efficiency and reduce costs.' },
];

export function HomePage() {
  const { session } = useAuth();
  const { hash, key } = useLocation();
  const start = session ? '/overview' : '/register';

  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView();
    else globalThis.scrollTo(0, 0);
  }, [hash, key]);

  return (
    <PublicLayout>
      <section className="home-hero on-navy">
        <div className="pub-container">
          <div className="home-intro">
            <h1>Take Control of Your Energy. <span>Optimize Every Watt.</span></h1>
            <p>An intelligent energy management platform that helps businesses monitor their infrastructure, optimize consumption, and reduce operational energy costs.</p>
            <div className="home-actions">
              <Link to={start} className="button button-primary pub-btn-lg">{session ? 'Open Workspace' : 'Get Started'}</Link>
              <Link to="/#analytics" className="button button-secondary pub-btn-lg">Explore Platform</Link>
            </div>
          </div>
          <DashboardPreview />
        </div>
      </section>

      <section id="product" className="home-section home-white">
        <div className="pub-container">
          <h2>One Platform. Your Entire Energy Infrastructure.</h2>
          <div className="bus">
            <ul className="bus-sources">
              {SOURCES.map(({ icon, title, text }) => <li key={title}><Icon name={icon} size={46} strokeWidth={1.25} /><h3>{title}</h3><p>{text}</p></li>)}
            </ul>
            <div className="bus-bar"><span>OptiPower</span></div>
            <ul className="bus-loads" id="solutions">
              {SOLUTIONS.map(({ title, text }) => <li key={title}><h3>{title}</h3><p>{text}</p></li>)}
            </ul>
          </div>
        </div>
      </section>

      <section id="features" className="home-section">
        <div className="pub-container">
          <h2>Everything You Need to Manage Energy Smarter.</h2>
          <ul className="home-features">
            {FEATURES.map(({ icon, title, text }) => <li key={title}><Icon name={icon} size={24} /><h3>{title}</h3><p>{text}</p></li>)}
          </ul>
        </div>
      </section>

      <section id="how-it-works" className="home-section home-white">
        <div className="pub-container">
          <h2>How It Works</h2>
          <ol className="home-steps">
            {STEPS.map(({ title, text }, index) => <li key={title}><span>{`0${index + 1}`}</span><h3>{title}</h3><p>{text}</p></li>)}
          </ol>
        </div>
      </section>

      <section id="analytics" className="home-section">
        <div className="pub-container">
          <div className="home-heading">
            <h2>See where your energy and money go.</h2>
            <p>Illustrative demo data for a sample plant. These are not results from a real customer.</p>
          </div>
          <Suspense fallback={<div className="analytics-loading" />}><AnalyticsPreview /></Suspense>
        </div>
      </section>

      <section className="home-end on-navy">
        <div className="pub-container">
          <div>
            <h2>Your Energy Infrastructure Deserves Better.</h2>
            <p>Start making smarter energy decisions with a unified platform built for modern businesses.</p>
          </div>
          <Link to={start} className="button button-primary pub-btn-lg">{session ? 'Open Workspace' : 'Get Started Today'}</Link>
        </div>
      </section>
    </PublicLayout>
  );
}
