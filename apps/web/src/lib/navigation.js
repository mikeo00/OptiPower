export const roleLabels = { owner: 'Owner', manager: 'Manager', analyst: 'Analyst', technician: 'Technician', support: 'Support' };

export const roleDescriptions = {
  owner: 'Full control: organization, members, facilities, payments, and everything below.',
  manager: 'Runs the facilities: adds sites, pays electricity checks, approves work, and adds analysts and technicians.',
  analyst: 'Studies the energy: runs forecasts, optimization scenarios, and reports. Cannot change equipment or close alerts.',
  technician: 'Looks after the equipment: updates assets and the energy diagram, resolves alerts, and submits finished work.',
  support: 'Helps the team: assigns and prioritizes support tickets, writes internal notes, acknowledges alerts, and sees the activity log.',
};

export const navSections = [
  { label: 'Workspace', items: [
    { label: 'Overview', path: '/overview', icon: 'overview', roles: ['owner', 'manager', 'analyst', 'technician', 'support'] },
    { label: 'Facilities', path: '/facilities', icon: 'facilities', roles: ['owner', 'manager', 'analyst', 'technician', 'support'], consumerOnly: true },
    { label: 'Energy monitoring', path: '/monitoring', icon: 'monitoring', roles: ['owner', 'manager', 'analyst', 'technician'] },
    { label: 'Assets', path: '/assets', icon: 'assets', roles: ['owner', 'manager', 'analyst', 'technician'], consumerOnly: true },
    { label: 'Forecasting', path: '/forecasting', icon: 'forecasting', roles: ['owner', 'manager', 'analyst'] },
    { label: 'Optimization', path: '/optimization', icon: 'optimization', roles: ['owner', 'manager', 'analyst', 'technician'] },
    { label: 'Provider grid', path: '/provider', icon: 'bolt', roles: ['owner', 'manager', 'analyst', 'technician'], providerOnly: true },
  ] },
  { label: 'Insights', items: [
    { label: 'Reports', path: '/reports', icon: 'reports', roles: ['owner', 'manager', 'analyst'] },
    { label: 'Notifications', path: '/notifications', icon: 'notifications', roles: ['owner', 'manager', 'analyst', 'technician', 'support'] },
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
