import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  FloatingPortal,
  autoUpdate,
  flip,
  offset,
  shift,
  size,
  useDismiss,
  useFloating,
  useInteractions,
} from '@floating-ui/react';
import { Check, ChevronDown } from 'lucide-react';

export interface CustomSelectOption {
  value: string;
  label: string;
}

interface CustomSelectProps {
  value: string;
  options: CustomSelectOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
  menuClassName?: string;
  compact?: boolean;
  disabled?: boolean;
  align?: 'start' | 'end';
}

export const CustomSelect: React.FC<CustomSelectProps> = ({
  value,
  options,
  onChange,
  placeholder = '请选择',
  className = '',
  menuClassName = '',
  compact = false,
  disabled = false,
  align = 'start',
}) => {
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const selectedIndex = useMemo(
    () => options.findIndex((o) => o.value === value),
    [options, value],
  );
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: (next) => {
      if (disabled) return;
      setOpen(next);
    },
    strategy: 'fixed',
    placement: align === 'end' ? 'bottom-end' : 'bottom-start',
    middleware: [
      offset(4),
      flip({ padding: 8, fallbackStrategy: 'bestFit' }),
      shift({ padding: 8, crossAxis: true }),
      size({
        padding: 8,
        apply({ rects, availableHeight, elements }) {
          Object.assign(elements.floating.style, {
            minWidth: `${Math.max(rects.reference.width, 84)}px`,
            maxHeight: `${Math.max(96, Math.min(224, availableHeight - 8))}px`,
          });
        },
      }),
    ],
    whileElementsMounted: autoUpdate,
  });

  const { getReferenceProps, getFloatingProps } = useInteractions([useDismiss(context)]);

  useEffect(() => {
    if (!open) return;
    const initialIdx = selectedIndex >= 0 ? selectedIndex : 0;
    setActiveIndex(initialIdx);
    const rafId = window.requestAnimationFrame(() => {
      const target = optionRefs.current[initialIdx];
      target?.scrollIntoView({ block: 'nearest' });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [open, selectedIndex]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);

  const setFloatingRef = (node: HTMLDivElement | null) => {
    menuRef.current = node;
    refs.setFloating(node);
  };

  const handleSelect = (nextValue: string) => {
    onChange(nextValue);
    setOpen(false);
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) =>
        options.length === 0 ? -1 : (prev + 1 + options.length) % options.length,
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        options.length === 0 ? -1 : (prev - 1 + options.length) % options.length,
      );
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      const item = options[activeIndex];
      if (item) handleSelect(item.value);
    }
  };

  const paddingClass = compact ? 'px-2 py-0.5' : 'px-2 py-1';

  return (
    <>
      <button
        ref={refs.setReference}
        {...getReferenceProps({
          onKeyDown: handleKeyDown,
        })}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          if (!disabled) setOpen((v) => !v);
        }}
        className={`flex min-w-0 items-center justify-between gap-1.5 rounded-md border border-white/15 bg-slate-900/90 text-left text-[11px] text-slate-100 outline-none transition hover:border-white/30 disabled:cursor-not-allowed disabled:opacity-50 ${paddingClass} ${className}`}
      >
        <span className={`min-w-0 flex-1 truncate ${selectedOption ? '' : 'text-slate-400'}`}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={`h-3 w-3 shrink-0 text-slate-400 transition-transform duration-150 ${
            open ? 'rotate-180 text-slate-200' : ''
          }`}
        />
      </button>

      {open && (
        <FloatingPortal>
          <div
            ref={setFloatingRef}
            data-custom-select-menu="true"
            role="listbox"
            style={floatingStyles}
            {...getFloatingProps()}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className={`widget-glass-popover widget-scroll z-[130] overflow-y-auto rounded-lg p-1 text-[11px] text-slate-100 select-none ${menuClassName}`}
          >
            {options.length === 0 ? (
              <div className="px-2 py-1.5 text-center text-[10.5px] text-slate-400">
                暂无选项
              </div>
            ) : (
              options.map((opt, idx) => {
                const isSelected = opt.value === value;
                const isActive = idx === activeIndex;
                return (
                  <button
                    key={opt.value}
                    ref={(el) => {
                      optionRefs.current[idx] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onClick={() => handleSelect(opt.value)}
                    className={`flex w-full items-center justify-between gap-2 rounded border px-2 py-1 text-left transition ${
                      isSelected
                        ? 'accent-soft-active font-medium'
                        : isActive
                          ? 'border-transparent bg-white/10 text-white'
                          : 'border-transparent text-slate-200 hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    <span className="min-w-0 flex-1 truncate">{opt.label}</span>
                    {isSelected && <Check className="h-3 w-3 shrink-0" />}
                  </button>
                );
              })
            )}
          </div>
        </FloatingPortal>
      )}
    </>
  );
};
