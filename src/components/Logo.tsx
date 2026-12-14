// Logo Betsy : un « B » anis sur encre marine
export function Logo({ size = 40, plain }: { size?: number; plain?: boolean }) {
  return (
    <svg width={size} height={size} viewBox="0 0 512 512" aria-hidden="true" className="logo">
      {!plain && <rect width="512" height="512" rx="116" fill="#13233a" />}
      <g transform="translate(-12 0)">
        <path d="M 188 140 V 372 H 298 A 58 58 0 0 0 298 256 H 188 M 188 140 H 268 A 58 58 0 0 1 268 256" fill="none" stroke="#cfea4c" strokeWidth="54" strokeLinecap="round" strokeLinejoin="round" />
      </g>
    </svg>
  );
}
