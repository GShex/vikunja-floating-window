import React, { useEffect, useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Check, ChevronDown, ChevronUp, RotateCcw, Search, X } from 'lucide-react';

interface FontFamilySelectorProps {
  label: string;
  value: string;
  emptyLabel: string;
  onChange: (next: string) => void;
}

const PINNED_COMMON_FONTS = [
  'Microsoft YaHei UI',
  'Microsoft YaHei',
  'DengXian',
  'SimHei',
  'KaiTi',
  'FangSong',
  'SimSun',
  'HarmonyOS Sans SC',
  'MiSans',
  'Alibaba PuHuiTi',
  'Source Han Sans SC',
  'Noto Sans SC',
  'LXGW WenKai',
  'PingFang SC',
  'Segoe UI',
  'Cascadia Code',
  'JetBrains Mono',
  'Consolas',
  'Arial',
  'Georgia',
];

let cachedFontsPromise: Promise<string[]> | null = null;

function loadSystemFonts(): Promise<string[]> {
  if (!cachedFontsPromise) {
    cachedFontsPromise = invoke<string[]>('list_system_fonts').catch(() => []);
  }
  return cachedFontsPromise;
}

export const FontFamilySelector: React.FC<FontFamilySelectorProps> = ({
  label,
  value,
  emptyLabel,
  onChange,
}) => {
  const [open, setOpen] = useState(false);
  const [fonts, setFonts] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (open) {
      setQuery('');
    }
  }, [open]);

  useEffect(() => {
    if (!open || fonts.length > 0) return;
    setLoading(true);
    loadSystemFonts()
      .then((list) => setFonts(list))
      .finally(() => setLoading(false));
  }, [open, fonts.length]);

  const { recommendedList, filteredList } = useMemo(() => {
    const q = query.trim().toLowerCase();
    const installedSet = new Set(fonts.map((f) => f.toLowerCase()));
    const recommended = PINNED_COMMON_FONTS.filter(
      (name) =>
        (fonts.length === 0 || installedSet.has(name.toLowerCase())) &&
        (!q || name.toLowerCase().includes(q)),
    );
    const recommendedLower = new Set(recommended.map((r) => r.toLowerCase()));
    const rest = fonts.filter(
      (name) =>
        !recommendedLower.has(name.toLowerCase()) &&
        (!q || name.toLowerCase().includes(q)),
    );
    return { recommendedList: recommended, filteredList: rest };
  }, [fonts, query]);

  const currentDisplay = value.trim() ? value.trim() : emptyLabel;
  const firstMatch = recommendedList[0] ?? filteredList[0];

  return (
    <div className="space-y-1.5 rounded-md border border-white/10 bg-white/5 p-2">
      <div className="flex items-center justify-between gap-2">
        <span className="shrink-0 text-[11px] text-slate-300">{label}</span>
        <div className="flex min-w-0 items-center gap-1">
          {value.trim() && (
            <button
              type="button"
              onClick={() => onChange('')}
              className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
              title={`重置为${emptyLabel}`}
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            className="flex min-w-0 max-w-[185px] items-center gap-1.5 rounded border border-white/15 bg-slate-900/70 px-2 py-1 text-[11px] text-slate-100 hover:border-white/30"
          >
            <span
              className="truncate"
              style={
                value.trim()
                  ? { fontFamily: `'${value.trim()}', sans-serif` }
                  : undefined
              }
            >
              {currentDisplay}
            </span>
            {open ? (
              <ChevronUp className="h-3 w-3 shrink-0 opacity-75" />
            ) : (
              <ChevronDown className="h-3 w-3 shrink-0 opacity-75" />
            )}
          </button>
        </div>
      </div>

      {open && (
        <div className="space-y-1.5 border-t border-white/10 pt-2">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && firstMatch) {
                  e.preventDefault();
                  onChange(firstMatch);
                  setOpen(false);
                }
              }}
              placeholder="搜索系统字体"
              className="w-full rounded border border-white/15 bg-slate-900/80 py-1 pl-6 pr-6 text-[11px] text-white outline-none focus:border-white/40"
            />
            {query.length > 0 && (
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setQuery('')}
                className="absolute right-1.5 rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
                title="清空搜索"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="widget-scroll max-h-40 space-y-0.5 overflow-y-auto pr-0.5">
            <button
              type="button"
              onClick={() => {
                onChange('');
                setOpen(false);
              }}
              className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-[11px] transition ${
                !value.trim()
                  ? 'accent-soft-active border font-medium'
                  : 'border border-transparent text-slate-200 hover:bg-white/10'
              }`}
            >
              <span>{emptyLabel}</span>
              {!value.trim() && <Check className="h-3 w-3 shrink-0" />}
            </button>

            {recommendedList.map((fontName) => {
              const active = value.trim().toLowerCase() === fontName.toLowerCase();
              return (
                <button
                  key={`rec-${fontName}`}
                  type="button"
                  onClick={() => {
                    onChange(fontName);
                    setOpen(false);
                  }}
                  style={{ fontFamily: `'${fontName}', sans-serif` }}
                  className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-[11px] transition ${
                    active
                      ? 'accent-soft-active border font-medium'
                      : 'border border-transparent text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <span className="truncate">{fontName}</span>
                  {active && <Check className="h-3 w-3 shrink-0" />}
                </button>
              );
            })}

            {recommendedList.length > 0 && filteredList.length > 0 && (
              <div className="my-1 border-t border-white/10" />
            )}

            {loading && fonts.length === 0 && (
              <div className="px-2 py-1.5 text-[10.5px] text-slate-400">
                正在读取系统字体...
              </div>
            )}

            {filteredList.map((fontName) => {
              const active = value.trim().toLowerCase() === fontName.toLowerCase();
              return (
                <button
                  key={fontName}
                  type="button"
                  onClick={() => {
                    onChange(fontName);
                    setOpen(false);
                  }}
                  style={{ fontFamily: `'${fontName}', sans-serif` }}
                  className={`flex w-full items-center justify-between rounded px-2 py-1 text-left text-[11px] transition ${
                    active
                      ? 'accent-soft-active border font-medium'
                      : 'border border-transparent text-slate-200 hover:bg-white/10'
                  }`}
                >
                  <span className="truncate">{fontName}</span>
                  {active && <Check className="h-3 w-3 shrink-0" />}
                </button>
              );
            })}

            {!loading && recommendedList.length === 0 && filteredList.length === 0 && (
              <div className="px-2 py-1.5 text-[10.5px] text-slate-400">
                无匹配的系统字体
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
