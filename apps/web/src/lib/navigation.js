export const roleLabels = { owner: 'Owner', manager: 'Manager', analyst: 'Analyst', technician: 'Technician', support: 'Support' };

export const navSections = [
  { label: 'Workspace', items: [
    { label: 'Overview', path: '/', icon: 'overview', roles: ['owner', 'manager', 'analyst', 'technician', 'support'] },
    { label: 'Facilities', path: '/facilities', icon: 'facilities', roles: ['owner', 'manager', 'analyst', 'technician', 'support'], consumerOnly: true },
    { label: 'Energy monitoring', path: '/monitoring', icon: 'monitoring', roles: ['owner', 'manager', 'analyst', 'technician'] },
    { label: 'Assets', path: '/assets', icon: 'assets', roles: ['owner', 'manager', 'analyst', 'technician'], consumerOnly: true },
    { label: 'Forecasting', path: '/forecasting', icon: 'forecasting', roles: ['owner', 'manager', 'analyst'] },
    { label: 'Optimization', path: '/optimization', icon: 'optimization', roles: ['owner', 'manager'] },
    { label: 'Provider grid', path: '/provider', icon: 'bolt', roles: ['owner', 'manager', 'analyst', 'technician'], providerOnly: true },
  ] },
  { label: 'Insights', items: [
    { label: 'Reports', path: '/reports', icon: 'reports', roles: ['owner', 'manager', 'analyst'] },
    { label: 'Notifications', path: '/notifications', icon: 'notifications', roles: ['owner', 'manager', 'technician', 'support'] },
  ] },
  { label: 'Help', items: [
    { label: 'Support', path: '/support', icon: 'support', roles: ['owner', 'manager', 'analyst', 'technician', 'support'] },
    { label: 'Settings', path: '/settings', icon: 'settings', roles: ['owner', 'manager', 'analyst', 'technician', 'support'] },
  ] },
];

export const routeDetails = {
  ...Object.fromEntries(navSections.flatMap((section) => section.items.map((item) => [item.path, { title: item.label, icon: item.icon }]))),
  '/simulation-lab': { title: 'Simulation Lab', icon: 'monitoring' },
};

export const previewOrganizations = [
  { id: 'northstar', name: 'Northstar Group', facilities: ['Riverton Plant', 'East Distribution Center', 'North Campus'] },
  { id: 'harbor', name: 'Harbor & Pine', facilities: ['Seaport Hotel', 'Pinecrest Hotel'] },
  { id: 'solstice', name: 'Solstice Health', facilities: ['Central Hospital', 'West Care Center'] },
];
