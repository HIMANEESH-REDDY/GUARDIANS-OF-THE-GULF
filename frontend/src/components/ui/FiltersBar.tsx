import type { ReactNode } from 'react';

interface FiltersBarProps {
  search?: string;
  onSearchChange?: (val: string) => void;
  searchPlaceholder?: string;
  children?: ReactNode;
}

export function FiltersBar({
  search,
  onSearchChange,
  searchPlaceholder = 'Filter records…',
  children,
}: FiltersBarProps) {
  return (
    <div className="os-filters-bar">
      {onSearchChange !== undefined && (
        <input
          type="search"
          className="os-filter-search"
          value={search ?? ''}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder={searchPlaceholder}
          aria-label={searchPlaceholder}
        />
      )}
      <div className="os-filter-controls">{children}</div>
    </div>
  );
}
