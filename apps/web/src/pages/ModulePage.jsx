import { Link, useLocation } from 'react-router-dom';
import { Icon } from '../components/Icon.jsx';
import { Badge, Button, Card, EmptyState } from '../components/ui/index.jsx';
import { navSections, routeDetails } from '../lib/navigation.js';

const descriptions = {
  '/facilities': ['Facility management', 'Create a clear picture of every site in your organization. Facility records and assignments will live here.'],
  '/monitoring': ['Energy monitoring', 'Track energy use and equipment activity as connected measurement sources become available.'],
  '/assets': ['Energy assets', 'Keep the energy systems at each facility organized and easy to understand.'],
  '/forecasting': ['Energy forecasting', 'Review facility-level forecasts alongside historical consumption when data is connected.'],
  '/optimization': ['Energy optimization', 'Explore explainable recommendations for cost, renewable utilization, and peak demand.'],
  '/reports': ['Reports and analytics', 'Bring facility performance and energy costs together in reports you can share.'],
  '/notifications': ['Notifications', 'Find operational alerts and updates for the facilities you can access.'],
  '/support': ['Support center', 'Find answers and get help managing your OptiPower workspace.'],
};

export function ModulePage({ role }) {
  const { pathname } = useLocation();
  const detail = descriptions[pathname];
  const route = routeDetails[pathname];
  if (!detail || !route) return <Card className="not-found-card"><EmptyState icon="info" title="This page isn’t available" description="The address may have changed, or you may not have access to this workspace area." action={<Link to="/" className="text-link">Back to overview <Icon name="arrow" size={14}/></Link>} /></Card>;
  const permission = navSections.flatMap((section) => section.items).find((item) => item.path === pathname);
  if (permission && !permission.roles.includes(role)) return <AccessRestrictedPage />;
  const [title, description] = detail;
  return <div className="module-page"><div className="module-heading"><div className="module-title-icon"><Icon name={route.icon} size={21}/></div><div><Badge tone="muted">WORKSPACE MODULE</Badge><h1>{title}</h1><p>{description}</p></div></div><Card className="module-empty-card"><EmptyState icon={route.icon} title={`${title} will appear here`} description="This workspace area is ready for setup. Connect your organization and facility information to begin." action={<Link to="/settings"><Button variant="secondary">Review workspace settings <Icon name="arrow" size={15}/></Button></Link>} /></Card></div>;
}

export function AccessRestrictedPage() {
  return <Card className="not-found-card"><EmptyState icon="info" title="This area isn’t in your preview role" description="Choose a different preview role from your profile menu, or return to an area available to you." action={<Link to="/" className="text-link">Back to overview <Icon name="arrow" size={14}/></Link>} /></Card>;
}
