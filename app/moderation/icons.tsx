const DIRECTIONS = {
  left: "15 18 9 12 15 6",
  right: "9 18 15 12 9 6",
  up: "18 15 12 9 6 15",
  down: "6 9 12 15 18 9",
} as const;

const STROKE = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 2.2,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
} as const;

export function ChevronIcon({
  direction,
  size = 24,
  className = "",
}: {
  direction: keyof typeof DIRECTIONS;
  size?: number;
  className?: string;
}) {
  return (
    <svg {...STROKE} width={size} height={size} className={`shrink-0 ${className}`}>
      <polyline points={DIRECTIONS[direction]} />
    </svg>
  );
}

export function CheckIcon() {
  return (
    <svg {...STROKE} width={24} height={24} className="shrink-0">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

export function AlertIcon() {
  return (
    <svg {...STROKE} width={18} height={18} className="shrink-0">
      <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <line x1="12" y1="9" x2="12" y2="13" />
      <line x1="12" y1="17" x2="12.01" y2="17" />
    </svg>
  );
}
