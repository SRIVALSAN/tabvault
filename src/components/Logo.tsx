export function Logo({ size = 24 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <rect x="1" y="1" width="30" height="30" rx="8" fill="var(--accent)" />
      <rect x="7" y="9" width="18" height="4" rx="2" fill="#fff" opacity="0.55" />
      <rect x="7" y="15" width="18" height="4" rx="2" fill="#fff" opacity="0.8" />
      <rect x="7" y="21" width="18" height="4" rx="2" fill="#fff" />
    </svg>
  );
}
