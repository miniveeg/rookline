import type { ReactNode } from "react";

export function BrandMark({ size = 30 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" className="brand__mark">
      <rect width="64" height="64" rx="12" fill="#12352a" />
      <path d="M19 13h26v6l-5 4v8h6l4 6H14l4-6h6v-8l-5-4z" fill="#f4f6f1" />
      <path d="M16 40h32l3 7H13z" fill="#f4f6f1" />
      <rect x="11" y="50" width="42" height="6" rx="1.5" fill="#f2c94c" />
    </svg>
  );
}

export function AppHeader({
  onHome,
  children,
}: {
  onHome: () => void;
  children?: ReactNode;
}) {
  return (
    <header className="site-header">
      <div className="site-header__inner">
        <button type="button" className="brand" onClick={onHome} aria-label="Rookline home">
          <BrandMark />
          <span className="brand__word">Rookline</span>
        </button>
        {children ? <div className="site-header__right">{children}</div> : null}
      </div>
    </header>
  );
}
