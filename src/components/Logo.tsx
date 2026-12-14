// Logo Coteo : un « C » anis sur encre marine, avec un point (le « o ») dans l'ouverture
export function Logo({ size = 40, plain }: { size?: number; plain?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true" className="logo">
      {!plain && <rect width="512" height="512" rx="116" fill="#13233a" />}
      <g transform="translate(18 0)">
        <path d="M 334 174 A 128 128 0 1 0 334 338" fill="none" stroke="#cfea4c" strokeWidth="72" strokeLinecap="round" />
        <circle cx="370" cy="256" r="34" fill="#cfea4c" />
      </g>
    </svg>
  );
}
