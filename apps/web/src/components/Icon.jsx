const paths = {
  overview: <><rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="5" rx="1.5"/><rect x="13" y="10" width="8" height="11" rx="1.5"/><rect x="3" y="13" width="8" height="8" rx="1.5"/></>,
  facilities: <><path d="M3 21h18M5 21V7l7-4 7 4v14M9 21v-6h6v6M8 9h.01M12 9h.01M16 9h.01"/></>,
  monitoring: <><path d="M3 12h4l3-8 4 16 3-8h4M3 21h18"/></>,
  assets: <><rect x="3" y="4" width="8" height="7" rx="1.5"/><rect x="13" y="13" width="8" height="7" rx="1.5"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/></>,
  forecasting: <><path d="M3 17 9 11l4 4 8-9M15 6h6v6M3 21h18"/></>,
  optimization: <><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.64 5.64l2.12 2.12m8.48 8.48 2.12 2.12m0-12.72-2.12 2.12m-8.48 8.48-2.12 2.12"/><circle cx="12" cy="12" r="4"/></>,
  reports: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h8"/></>,
  notifications: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></>,
  support: <><path d="M4 14v-3a8 8 0 0 1 16 0v3M4 14a2 2 0 0 0 2 2h1v-5H6a2 2 0 0 0-2 2Zm16 0a2 2 0 0 1-2 2h-1v-5h1a2 2 0 0 1 2 2ZM12 20h2"/></>,
  settings: <><circle cx="12" cy="12" r="3"/><path d="m19.4 15 1.5 1.1-1.5 2.4-1.7-.6a8 8 0 0 1-1.7 1l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.7-1l-1.7.6-1.4-2.4L7.3 15a8 8 0 0 1 0-2l-1.4-1.1 1.4-2.4 1.7.6a8 8 0 0 1 1.7-1l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.7 1l1.7-.6 1.4 2.4-1.4 1.1a8 8 0 0 1-.1 2Z"/></>,
  grid: <path d="M8.5 21 11 3h2l2.5 18M5 7.5h14M6.5 11.5h11M9.6 13l5 4M14.4 13l-5 4M5 7.5V9m14-1.500V9"/>,
  solar: <><path d="M5.500 9.500h13l2.500 8H3zM12 9.500v8M4.300 13.500h15.400M12 17.500V21M9 21h6"/><path d="M12 2.500v1.500M7.500 4l1 1.200M16.500 4l-1 1.200"/></>,
  battery: <><rect x="3" y="7" width="16" height="10" rx="1.500"/><path d="M21.500 10.500v3M6.500 10v4M9.500 10v4M12.500 10v4"/></>,
  generator: <><rect x="2.500" y="9" width="19" height="9" rx="1"/><path d="M5 18v2.500M19 18v2.500M17 9V5h2.500M5.500 12h4M5.500 15h4M15 11l-2 2.700h3L14 16.300"/></>,
  cost: <><circle cx="12" cy="12" r="9"/><path d="M14.800 9.200c-.5-1-1.500-1.500-2.800-1.500-1.600 0-2.700.8-2.700 2.100 0 3 5.600 1.400 5.600 4.400 0 1.300-1.200 2.100-2.900 2.100-1.500 0-2.600-.6-3-1.700M12 6v12"/></>,
  chevron: <path d="m7 10 5 5 5-5"/>, arrow: <path d="M5 12h14m-6-6 6 6-6 6"/>, menu: <path d="M4 7h16M4 12h16M4 17h16"/>, close: <path d="m18 6-12 12M6 6l12 12"/>,
  bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4"/></>,
  checkCircle: <><circle cx="12" cy="12" r="9"/><path d="m8 12 2.5 2.5L16 9"/></>, info: <><circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/></>,
  spark: <><path d="m12 3 1.9 5.8L20 11l-6.1 2.2L12 19l-2-5.8L4 11l6-2.2L12 3Z"/><path d="m19 14 1.1 2.4L22 17l-1.9.6L19 20l-.9-2.4L16 17l2.1-.6L19 14Z"/></>, bolt: <path d="m13 2-3 9h7L9 22l2-9H5l8-11Z"/>,
};

export function Icon({ name, size = 20, strokeWidth = 1.7, className = '' }) {
  return <svg aria-hidden="true" className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round">{paths[name] ?? paths.info}</svg>;
}
