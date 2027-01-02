import { Link } from 'react-router-dom';
import { Icon } from '../components/Icon.jsx';
import { Card, EmptyState } from '../components/ui/index.jsx';

export function NotFoundPage() {
  return <Card className="not-found-card"><EmptyState icon="info" title="This page isn’t available" description="The address may have changed, or you may not have access to this workspace area." action={<Link to="/overview" className="text-link">Back to overview <Icon name="arrow" size={14}/></Link>} /></Card>;
}
