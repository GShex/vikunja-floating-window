import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  FloatingPortal,
  autoUpdate,
  flip,
  offset,
  shift,
  size,
  useFloating,
} from '@floating-ui/react';
import { fetch } from '@tauri-apps/plugin-http';
import { MapPin, Search, X } from 'lucide-react';
import { WeatherConfig } from '../../types/widget';
import {
  ChinaLocationItem,
  findChinaLocationByConfig,
  searchChinaLocations,
} from '../../utils/chinaLocations';

interface WeatherLocationSearchProps {
  config: WeatherConfig;
  onSelect: (next: WeatherConfig) => void;
  inlineDropdown?: boolean;
  floatingPlacement?: 'top-start' | 'bottom-start';
  onDropdownExpandChange?: (expanded: boolean, neededExtraBottom: number) => void;
  dropdownReady?: boolean;
  placeholder?: string;
  listMaxHeightClass?: string;
}

interface SearchOption {
  key: string;
  displayName: string;
  subtitle: string;
  local?: ChinaLocationItem;
  remote?: {
    name: string;
    admin1: string;
    country: string;
    lat: number;
    lon: number;
  };
}

function formatCurrentDisplay(config: WeatherConfig): string {
  const city = (config.cityName || '').trim();
  if (!city) return '';
  const matched = findChinaLocationByConfig(config);
  if (matched) {
    return `${matched.displayName} · ${matched.subtitle.replace(' · ', ' ')}`;
  }
  const prov = (config.provinceName || '').trim();
  const parent = (config.parentCityName || '').trim();
  if (prov && parent && parent !== prov && parent !== city) {
    return `${city} · ${prov} ${parent}`;
  }
  if (prov && prov !== city) {
    return `${city} · ${prov}`;
  }
  return city;
}

export const WeatherLocationSearch: React.FC<WeatherLocationSearchProps> = ({
  config,
  onSelect,
  inlineDropdown = true,
  floatingPlacement = 'top-start',
  onDropdownExpandChange,
  dropdownReady,
  placeholder = '搜索城市或区县（如：丹东、振兴）',
  listMaxHeightClass = 'max-h-44',
}) => {
  const [editing, setEditing] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [remoteResults, setRemoteResults] = useState<SearchOption[]>([]);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const inputWrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const floatingRef = useRef<HTMLDivElement | null>(null);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const remoteSeqRef = useRef(0);
  const onExpandRef = useRef(onDropdownExpandChange);
  onExpandRef.current = onDropdownExpandChange;

  const currentSummary = useMemo(() => formatCurrentDisplay(config), [config]);

  const localOptions = useMemo<SearchOption[]>(() => {
    if (!editing) return [];
    const q = query.trim();
    if (!q) return [];
    return searchChinaLocations(q, 30).map((item) => ({
      key: `cn:${item.code9}:${item.displayName}`,
      displayName: item.displayName,
      subtitle: item.subtitle,
      local: item,
    }));
  }, [editing, query]);

  useEffect(() => {
    const q = query.trim();
    if (!editing || config.provider !== 'open_meteo' || q.length < 2 || localOptions.length >= 5) {
      setRemoteResults([]);
      setRemoteLoading(false);
      return;
    }

    const seq = ++remoteSeqRef.current;
    setRemoteLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const resp = await fetch(
          `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=zh`,
          { method: 'GET', connectTimeout: 6000 },
        );
        if (!resp.ok || seq !== remoteSeqRef.current) return;
        const data = (await resp.json()) as {
          results?: {
            id?: number;
            name?: string;
            admin1?: string;
            country?: string;
            latitude?: number;
            longitude?: number;
          }[];
        };
        if (seq !== remoteSeqRef.current) return;
        const list = Array.isArray(data?.results) ? data.results : [];
        const mapped: SearchOption[] = [];
        for (const r of list) {
          if (!r?.name || !Number.isFinite(Number(r.latitude)) || !Number.isFinite(Number(r.longitude))) {
            continue;
          }
          const sub = [r.country, r.admin1].filter(Boolean).join(' · ') || '海外地区';
          mapped.push({
            key: `om:${r.id ?? `${r.name}_${r.latitude}_${r.longitude}`}`,
            displayName: r.name,
            subtitle: sub,
            remote: {
              name: r.name,
              admin1: r.admin1 || '',
              country: r.country || '',
              lat: Number(r.latitude),
              lon: Number(r.longitude),
            },
          });
        }
        setRemoteResults(mapped);
      } catch {
        if (seq === remoteSeqRef.current) {
          setRemoteResults([]);
        }
      } finally {
        if (seq === remoteSeqRef.current) {
          setRemoteLoading(false);
        }
      }
    }, 300);

    return () => {
      window.clearTimeout(timer);
    };
  }, [editing, query, config.provider, localOptions.length]);

  const combinedOptions = useMemo(() => {
    if (!remoteResults.length) return localOptions;
    const seen = new Set(localOptions.map((o) => `${o.displayName}|${o.subtitle}`));
    const extra = remoteResults.filter((o) => !seen.has(`${o.displayName}|${o.subtitle}`));
    return [...localOptions, ...extra];
  }, [localOptions, remoteResults]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, combinedOptions.length]);

  useEffect(() => {
    if (!editing || activeIndex < 0) return;
    optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [editing, activeIndex]);

  useEffect(() => {
    if (!editing) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!containerRef.current?.contains(target) && !floatingRef.current?.contains(target)) {
        setEditing(false);
        setQuery('');
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [editing]);

  const commitOption = (opt: SearchOption) => {
    if (opt.local) {
      const item = opt.local;
      onSelect({
        ...config,
        autoLocate: false,
        stationCode: item.code9,
        provinceCode: '',
        cityName: item.displayName,
        provinceName: item.province,
        parentCityName: item.city,
        districtShort: item.isCity ? '' : item.shortName,
        latitude: item.lat,
        longitude: item.lon,
      });
    } else if (opt.remote) {
      const r = opt.remote;
      onSelect({
        ...config,
        autoLocate: false,
        stationCode: '',
        provinceCode: '',
        cityName: r.name,
        provinceName: r.admin1 || r.country,
        parentCityName: r.name,
        districtShort: '',
        latitude: r.lat,
        longitude: r.lon,
      });
    }
    setEditing(false);
    setQuery('');
    inputRef.current?.blur();
  };

  const showList = editing && query.trim().length > 0;
  const usesExternalExpand = !inlineDropdown && Boolean(onDropdownExpandChange);
  const isPortalReady = usesExternalExpand ? Boolean(dropdownReady) : true;

  useLayoutEffect(() => {
    if (!usesExternalExpand) return;
    if (showList) {
      const inputRect = inputWrapperRef.current?.getBoundingClientRect();
      const cardEl = inputWrapperRef.current?.closest('.widget-glass-popover') as HTMLElement | null;
      const cardBottom = cardEl ? cardEl.getBoundingClientRect().bottom : window.innerHeight;
      const inCardBelow = inputRect ? Math.max(0, cardBottom - inputRect.bottom) : 0;
      const neededExtra = Math.max(16, Math.ceil(232 - inCardBelow));
      onExpandRef.current?.(true, neededExtra);
    } else {
      onExpandRef.current?.(false, 0);
    }
  }, [usesExternalExpand, showList]);

  useEffect(() => {
    return () => {
      if (usesExternalExpand) {
        onExpandRef.current?.(false, 0);
      }
    };
  }, [usesExternalExpand]);

  const lockDownward = useMemo(() => {
    if (inlineDropdown || floatingPlacement !== 'bottom-start' || !showList || !isPortalReady) {
      return false;
    }
    const inputRect = inputWrapperRef.current?.getBoundingClientRect();
    const spaceBelow = inputRect ? window.innerHeight - inputRect.bottom - 12 : 200;
    return spaceBelow >= 92;
  }, [inlineDropdown, floatingPlacement, showList, isPortalReady]);

  const effectivePlacement: 'top-start' | 'bottom-start' =
    !inlineDropdown && floatingPlacement === 'bottom-start' && showList && isPortalReady && !lockDownward
      ? 'top-start'
      : floatingPlacement;

  const floatingMiddleware = useMemo(() => {
    const base = [offset(6)];
    if (!lockDownward) {
      base.push(flip({ padding: 10, fallbackStrategy: 'bestFit' }));
    }
    base.push(
      shift({ padding: 10, crossAxis: true }),
      size({
        padding: 10,
        apply({ rects, availableHeight, elements }) {
          Object.assign(elements.floating.style, {
            width: `${rects.reference.width}px`,
            maxHeight: `${Math.max(88, Math.min(212, availableHeight - 10))}px`,
          });
        },
      }),
    );
    return base;
  }, [lockDownward]);

  const { refs, floatingStyles } = useFloating({
    open: !inlineDropdown && showList && isPortalReady,
    strategy: 'fixed',
    placement: effectivePlacement,
    middleware: floatingMiddleware,
    whileElementsMounted: autoUpdate,
  });

  const setReferenceRef = (node: HTMLDivElement | null) => {
    inputWrapperRef.current = node;
    refs.setReference(node);
  };

  const setFloatingRef = (node: HTMLDivElement | null) => {
    floatingRef.current = node;
    refs.setFloating(node);
  };

  const dropdownContent =
    combinedOptions.length > 0 ? (
      combinedOptions.map((opt, idx) => {
        const active = idx === activeIndex;
        return (
          <button
            key={opt.key}
            ref={(el) => {
              optionRefs.current[idx] = el;
            }}
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onMouseEnter={() => setActiveIndex(idx)}
            onClick={() => commitOption(opt)}
            className={`flex w-full items-center justify-between gap-2 rounded px-2 py-1.5 text-left transition ${
              active ? 'bg-white/15 text-white' : 'text-slate-200 hover:bg-white/10'
            }`}
          >
            <span className="flex min-w-0 items-center gap-1.5 font-medium">
              <MapPin className="h-3 w-3 shrink-0 text-slate-400" />
              <span className="truncate">{opt.displayName}</span>
            </span>
            <span className="shrink-0 text-[10px] text-slate-400">{opt.subtitle}</span>
          </button>
        );
      })
    ) : remoteLoading ? (
      <div className="px-2 py-2 text-center text-[10.5px] text-slate-400">
        正在搜索更多地区...
      </div>
    ) : (
      <div className="px-2 py-2 text-center text-[10.5px] text-slate-400">
        未找到匹配地区，可尝试输入城市名或拼音
      </div>
    );

  return (
    <div ref={containerRef} className="relative space-y-1.5">
      <div ref={setReferenceRef} className="relative flex items-center">
        <Search className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-slate-400" />
        <input
          ref={inputRef}
          type="text"
          value={editing ? query : currentSummary}
          onFocus={() => {
            if (!editing) {
              setEditing(true);
              setQuery('');
            }
          }}
          onChange={(e) => {
            if (!editing) setEditing(true);
            setQuery(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              e.nativeEvent.stopPropagation();
              setEditing(false);
              setQuery('');
              inputRef.current?.blur();
            } else if (e.key === 'ArrowDown' && combinedOptions.length > 0) {
              e.preventDefault();
              setActiveIndex((prev) => (prev + 1) % combinedOptions.length);
            } else if (e.key === 'ArrowUp' && combinedOptions.length > 0) {
              e.preventDefault();
              setActiveIndex((prev) => (prev - 1 + combinedOptions.length) % combinedOptions.length);
            } else if (e.key === 'Enter' && showList && combinedOptions[activeIndex]) {
              e.preventDefault();
              commitOption(combinedOptions[activeIndex]);
            }
          }}
          placeholder={editing ? placeholder : currentSummary ? '' : placeholder}
          className="w-full rounded-md border border-white/15 bg-slate-900/90 py-1.5 pl-7 pr-7 text-[11px] text-slate-100 placeholder:text-slate-400 outline-none transition focus:border-white/40"
        />
        {(editing ? query.length > 0 : Boolean(currentSummary)) && (
          <button
            type="button"
            tabIndex={-1}
            title={editing ? '清空输入' : '重新搜索'}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setEditing(true);
              setQuery('');
              inputRef.current?.focus();
            }}
            className="absolute right-1.5 rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>

      {showList &&
        (inlineDropdown ? (
          <div
            className={`relative widget-scroll ${listMaxHeightClass} overflow-y-auto rounded-lg border border-white/15 bg-slate-950/95 p-1 text-[11px] shadow-lg`}
          >
            {dropdownContent}
          </div>
        ) : (
          isPortalReady && (
            <FloatingPortal>
              <div
                ref={setFloatingRef}
                style={floatingStyles}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                className="widget-scroll z-[130] overflow-y-auto rounded-lg border border-white/20 bg-[rgba(22,26,31,0.98)] p-1 text-[11px] text-slate-100 shadow-[0_6px_16px_rgba(0,0,0,0.48)] select-none"
              >
                {dropdownContent}
              </div>
            </FloatingPortal>
          )
        ))}
    </div>
  );
};
