export function HMark({ className = 'h-8 w-8' }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" fill="none" aria-hidden className={className}>
      <defs>
        <linearGradient id="hmark-grad" x1="4" y1="4" x2="28" y2="28" gradientUnits="userSpaceOnUse">
          <stop stopColor="#7cf0ae" />
          <stop offset="1" stopColor="#1fa864" />
        </linearGradient>
        <linearGradient id="hmark-glow" x1="16" y1="6" x2="16" y2="26" gradientUnits="userSpaceOnUse">
          <stop stopColor="#eafff2" />
          <stop offset="1" stopColor="#8ff5b8" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="30" height="30" rx="9" fill="url(#hmark-grad)" />
      <path
        d="M10.5 8.5v15M21.5 8.5v15M10.5 16h11"
        stroke="#052b17"
        strokeOpacity="0.85"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M10.5 8.5v15M21.5 8.5v15M10.5 16h11"
        stroke="url(#hmark-glow)"
        strokeWidth="1.4"
        strokeLinecap="round"
        opacity="0.9"
      />
      <circle cx="21.5" cy="16" r="2.6" fill="#eafff2" stroke="#052b17" strokeOpacity="0.7" strokeWidth="1.2" />
      <circle cx="21.5" cy="16" r="0.9" fill="#1fa864" />
    </svg>
  );
}

export function Wordmark() {
  return (
    <span className="flex items-center gap-2.5">
      <HMark />
      <span className="whitespace-nowrap font-display text-sm font-bold tracking-tight sm:text-lg">IamHujju</span>
    </span>
  );
}
