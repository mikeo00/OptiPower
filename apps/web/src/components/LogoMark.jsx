// The electrical symbol for a power source: a circle around one AC wave.
export function LogoMark({ size = 28 }) {
  return (
    <svg className="logo-mark" width={size} height={size} viewBox="0 0 32 32" fill="none" strokeWidth="3" strokeLinecap="round" aria-hidden="true">
      <circle cx="16" cy="16" r="13" stroke="currentColor" />
      <path d="M9 16c1.6-6 5.4-6 7 0s5.4 6 7 0" className="logo-wave" />
    </svg>
  );
}
