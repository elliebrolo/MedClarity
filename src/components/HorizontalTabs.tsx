import type { LucideIcon } from 'lucide-react';
import { useRef } from 'react';

export interface HorizontalTabItem<T extends string> {
  id: T;
  label: string;
  icon?: LucideIcon;
  disabled?: boolean;
}

interface HorizontalTabsProps<T extends string> {
  idPrefix: string;
  ariaLabel: string;
  items: ReadonlyArray<HorizontalTabItem<T>>;
  activeId: T;
  onChange: (id: T) => void;
  size?: 'default' | 'compact';
  className?: string;
  leadingLabel?: string;
}

export function HorizontalTabs<T extends string>({
  idPrefix,
  ariaLabel,
  items,
  activeId,
  onChange,
  size = 'default',
  className = '',
  leadingLabel,
}: HorizontalTabsProps<T>) {
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    const enabledIndices = items
      .map((item, idx) => (item.disabled ? -1 : idx))
      .filter((idx) => idx !== -1);

    if (enabledIndices.length === 0) return;

    const pos = enabledIndices.indexOf(currentIndex);
    let nextIndex: number | null = null;

    if (e.key === 'ArrowRight') {
      nextIndex = enabledIndices[(pos + 1) % enabledIndices.length];
    } else if (e.key === 'ArrowLeft') {
      nextIndex = enabledIndices[(pos - 1 + enabledIndices.length) % enabledIndices.length];
    } else if (e.key === 'Home') {
      nextIndex = enabledIndices[0];
    } else if (e.key === 'End') {
      nextIndex = enabledIndices[enabledIndices.length - 1];
    }

    if (nextIndex !== null) {
      e.preventDefault();
      const target = items[nextIndex];
      if (target && !target.disabled) {
        onChange(target.id);
        tabRefs.current[nextIndex]?.focus();
      }
    }
  };

  const tabPaddingClass =
    size === 'compact'
      ? 'min-h-[38px] px-0.5 pb-2.5 pt-1 text-xs'
      : 'min-h-[42px] px-0.5 pb-3 pt-1 text-sm';

  const tabList = (
    <div
      role="tablist"
      aria-label={ariaLabel}
      aria-orientation="horizontal"
      className={`flex items-center overflow-x-auto ${
        size === 'compact' ? 'gap-5' : 'gap-7'
      } ${leadingLabel ? '' : `shadow-[inset_0_-1px_0_0_#e2e8f0] ${className}`}`}
    >
      {items.map((item, idx) => {
        const isActive = item.id === activeId;
        const Icon = item.icon;
        return (
          <button
            key={item.id}
            ref={(el) => {
              tabRefs.current[idx] = el;
            }}
            id={`${idPrefix}-tab-${item.id}`}
            type="button"
            role="tab"
            disabled={item.disabled}
            aria-selected={isActive}
            aria-controls={`${idPrefix}-panel-${item.id}`}
            tabIndex={isActive ? 0 : -1}
            onClick={() => onChange(item.id)}
            onKeyDown={(e) => handleKeyDown(e, idx)}
            className={`group relative inline-flex shrink-0 items-center gap-2 border-b-2 bg-transparent whitespace-nowrap transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#0F766E] disabled:cursor-not-allowed disabled:opacity-50 ${tabPaddingClass} ${
              isActive
                ? 'border-[#0F766E] font-bold text-[#0F766E]'
                : 'border-transparent font-medium text-slate-500 hover:border-slate-300 hover:text-slate-800'
            }`}
          >
            {Icon && (
              <Icon
                className={`h-4 w-4 shrink-0 transition-colors ${
                  isActive ? 'text-[#0F766E]' : 'text-slate-400 group-hover:text-slate-600'
                }`}
                aria-hidden="true"
              />
            )}
            <span>{item.label}</span>
          </button>
        );
      })}
    </div>
  );

  if (leadingLabel) {
    return (
      <div
        className={`flex flex-wrap items-end justify-between gap-x-6 gap-y-2 shadow-[inset_0_-1px_0_0_#e2e8f0] ${className}`}
      >
        <span className="pb-2.5 text-xs font-medium text-slate-500">{leadingLabel}</span>
        {tabList}
      </div>
    );
  }

  return tabList;
}
