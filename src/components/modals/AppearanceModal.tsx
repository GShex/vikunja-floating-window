import React, { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  CalendarCheck2,
  Check,
  CloudSun,
  Palette,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Type,
} from 'lucide-react';
import dayjs from 'dayjs';
import {
  ACCENT_SWATCHES,
  BackdropEffect,
  CustomThemePreset,
  DEFAULT_THEME,
  THEME_PRESETS,
  WeatherConfig,
  WidgetInstanceConfig,
  WidgetThemeConfig,
  normalizeBackdrop,
} from '../../types/widget';
import {
  HOLIDAY_SUBSCRIPTION_PRESETS,
  refreshHolidaySubscription,
  updateHolidaySubscriptionSettings,
  useHolidayStore,
} from '../../services/holidaySubscription';
import {
  WEATHER_PROVIDER_PRESETS,
  WeatherCity,
  fetchWeatherCitiesByProvince,
  fetchWeatherProvinces,
  refreshWeather,
  useWeatherStore,
} from '../../services/weatherService';
import { WeatherProviderId } from '../../types/widget';

interface AppearanceModalProps {
  globalTheme: WidgetThemeConfig;
  widget?: WidgetInstanceConfig | null;
  widgets?: WidgetInstanceConfig[];
  customPresets?: CustomThemePreset[];
  weatherConfig: WeatherConfig;
  onUpdateWeatherConfig: (next: WeatherConfig) => void;
  onPreviewGlobalTheme: (theme: WidgetThemeConfig) => void;
  onUpdateGlobalTheme: (theme: WidgetThemeConfig) => void;
  onPreviewWidget?: (widget: WidgetInstanceConfig) => void;
  onUpdateWidget?: (widget: WidgetInstanceConfig) => void;
}

const BACKDROP_OPTIONS: { value: BackdropEffect; label: string }[] = [
  {
    value: 'transparent',
    label: '透明 / 半透明',
  },
  {
    value: 'acrylic',
    label: '亚克力',
  },
];

const BADGE_SWATCHES = ['#F8FAFC', '#FCD34D', '#86EFAC', '#93C5FD', '#FDA4AF', '#E9D5FF'];

export const AppearanceModal: React.FC<AppearanceModalProps> = ({
  globalTheme,
  widget,
  widgets = [],
  customPresets = [],
  weatherConfig,
  onUpdateWeatherConfig,
  onPreviewGlobalTheme,
  onUpdateGlobalTheme,
  onPreviewWidget,
  onUpdateWidget,
}) => {
  const isCustomForWidget = Boolean(widget && !widget.useGlobalTheme);
  const externalRaw: WidgetThemeConfig =
    isCustomForWidget && widget?.customTheme
      ? { ...DEFAULT_THEME, ...globalTheme, ...widget.customTheme }
      : { ...DEFAULT_THEME, ...globalTheme };
  const externalBackdrop = normalizeBackdrop(externalRaw.backdrop);
  const externalTheme: WidgetThemeConfig = {
    ...DEFAULT_THEME,
    ...externalRaw,
    backdrop: externalBackdrop,
    blurIntensity:
      externalRaw.blurIntensity ?? (externalBackdrop === 'acrylic' ? 65 : 0),
  };

  const [localTheme, setLocalTheme] = useState<WidgetThemeConfig>(externalTheme);
  const isDraggingRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const latestDraftRef = useRef<WidgetThemeConfig>(externalTheme);
  const commitTimerRef = useRef<number | null>(null);
  const [newPresetName, setNewPresetName] = useState('');

  useEffect(() => {
    if (!isDraggingRef.current) {
      setLocalTheme(externalTheme);
      latestDraftRef.current = externalTheme;
    }
  }, [
    externalTheme.backdrop,
    externalTheme.tintColor,
    externalTheme.tintOpacity,
    externalTheme.textColor,
    externalTheme.textShadow,
    externalTheme.gridLineOpacity,
    externalTheme.accentColor,
    externalTheme.taskBarOpacity,
    externalTheme.fontScale,
    externalTheme.blurIntensity,
    externalTheme.dateFontSize,
    externalTheme.taskFontSize,
    externalTheme.defaultTaskColor,
    externalTheme.restBadgeColor,
    externalTheme.workBadgeColor,
    externalTheme.taskTextOpacity,
    externalTheme.taskTextColor,
    isCustomForWidget,
    widget?.id,
  ]);

  const holidayData = useHolidayStore((s) => s.data);
  const holidayUpdating = useHolidayStore((s) => s.updating);
  const holidayError = useHolidayStore((s) => s.error);
  const [subUrlDraft, setSubUrlDraft] = useState(holidayData.subscriptionUrl);

  const weather = useWeatherStore((s) => s.weather);
  const weatherLoading = useWeatherStore((s) => s.loading);
  const weatherError = useWeatherStore((s) => s.error);
  const provinces = useWeatherStore((s) => s.provinces);
  const [cities, setCities] = useState<WeatherCity[]>([]);
  const [selectedProvince, setSelectedProvince] = useState(weatherConfig.provinceCode || '');

  useEffect(() => {
    setSubUrlDraft(holidayData.subscriptionUrl);
  }, [holidayData.subscriptionUrl]);

  useEffect(() => {
    if (weatherConfig.provinceCode) {
      setSelectedProvince(weatherConfig.provinceCode);
    }
  }, [weatherConfig.provinceCode]);

  useEffect(() => {
    if (!weatherConfig.autoLocate && weatherConfig.enabled) {
      fetchWeatherProvinces()
        .then((list) => {
          if (!selectedProvince && list.length > 0) {
            setSelectedProvince(list[0].code);
          }
        })
        .catch(() => {});
    }
  }, [weatherConfig.autoLocate, weatherConfig.enabled, selectedProvince]);

  useEffect(() => {
    if (!weatherConfig.autoLocate && selectedProvince) {
      fetchWeatherCitiesByProvince(selectedProvince)
        .then(setCities)
        .catch(() => {});
    }
  }, [weatherConfig.autoLocate, selectedProvince]);

  const matchedPreset = HOLIDAY_SUBSCRIPTION_PRESETS.find(
    (p) => p.url === subUrlDraft.trim(),
  );
  const dayCount = Object.keys(holidayData.days || {}).length;
  const yearRangeText =
    holidayData.coveredYears.length > 0
      ? `${holidayData.coveredYears[0]}~${holidayData.coveredYears[holidayData.coveredYears.length - 1]}`
      : '离线内置算法';

  const dispatchPreview = (next: WidgetThemeConfig) => {
    if (isCustomForWidget && widget && onPreviewWidget) {
      onPreviewWidget({ ...widget, customTheme: next });
    } else {
      onPreviewGlobalTheme(next);
    }
  };

  const dispatchPersist = (next: WidgetThemeConfig) => {
    if (isCustomForWidget && widget && onUpdateWidget) {
      onUpdateWidget({ ...widget, customTheme: next });
    } else {
      onUpdateGlobalTheme(next);
    }
  };

  const commitImmediate = (patch: Partial<WidgetThemeConfig>) => {
    const next = { ...localTheme, ...patch };
    latestDraftRef.current = next;
    setLocalTheme(next);
    dispatchPersist(next);
  };

  const handleSliderInput = (patch: Partial<WidgetThemeConfig>) => {
    isDraggingRef.current = true;
    const next = { ...latestDraftRef.current, ...patch };
    latestDraftRef.current = next;
    setLocalTheme(next);

    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        dispatchPreview(latestDraftRef.current);
      });
    }

    if (commitTimerRef.current) window.clearTimeout(commitTimerRef.current);
    commitTimerRef.current = window.setTimeout(() => {
      isDraggingRef.current = false;
      dispatchPersist(latestDraftRef.current);
    }, 260);
  };

  const handleSliderRelease = () => {
    if (commitTimerRef.current) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    if (isDraggingRef.current) {
      isDraggingRef.current = false;
      dispatchPersist(latestDraftRef.current);
    }
  };

  const handleSelectBackdrop = (nextBackdrop: BackdropEffect) => {
    if (nextBackdrop === 'acrylic') {
      commitImmediate({
        backdrop: nextBackdrop,
        blurIntensity: localTheme.blurIntensity >= 10 ? localTheme.blurIntensity : 65,
      });
    } else {
      commitImmediate({ backdrop: nextBackdrop });
    }
  };

  const handleSaveCustomPreset = () => {
    const name = newPresetName.trim();
    if (!name) return;
    const preset: CustomThemePreset = {
      id: `custom-${Date.now()}`,
      name,
      theme: localTheme,
    };
    invoke('save_custom_theme_preset', { preset })
      .then(() => setNewPresetName(''))
      .catch(console.error);
  };

  const handleDeleteCustomPreset = (presetId: string) => {
    invoke('delete_custom_theme_preset', { presetId }).catch(console.error);
  };

  const isSameTheme = (a: WidgetThemeConfig, b: WidgetThemeConfig) =>
    a.backdrop === b.backdrop &&
    a.tintColor.toLowerCase() === b.tintColor.toLowerCase() &&
    a.tintOpacity === b.tintOpacity &&
    a.blurIntensity === b.blurIntensity &&
    a.accentColor.toLowerCase() === b.accentColor.toLowerCase() &&
    (a.defaultTaskColor || a.accentColor).toLowerCase() ===
      (b.defaultTaskColor || b.accentColor).toLowerCase();

  return (
    <div className="space-y-4 text-xs text-slate-100 select-none">
      {widget && onUpdateWidget && (
        <label className="flex cursor-pointer items-center justify-between rounded-lg border border-white/10 bg-white/5 px-3 py-2">
          <span className="font-medium text-slate-100">当前浮窗使用独立外观</span>
          <input
            type="checkbox"
            checked={!widget.useGlobalTheme}
            onChange={(e) =>
              onUpdateWidget({
                ...widget,
                useGlobalTheme: !e.target.checked,
                customTheme: e.target.checked ? localTheme : null,
              })
            }
            className="h-4 w-4 cursor-pointer"
          />
        </label>
      )}

      {/* 1. 预设主题与自定义主题列表 */}
      <div className="space-y-2 rounded-lg border border-white/10 bg-white/5 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
            <Sparkles className="h-3.5 w-3.5 accent-text" />
            主题预设
          </div>
          <span className="text-[10px] text-slate-400">
            {THEME_PRESETS.length + customPresets.length} 套
          </span>
        </div>

        <div className="widget-scroll max-h-44 space-y-1.5 overflow-y-auto pr-1">
          {customPresets.map((cp) => {
            const active = isSameTheme(localTheme, cp.theme);
            return (
              <div
                key={cp.id}
                onClick={() => commitImmediate({ ...DEFAULT_THEME, ...cp.theme })}
                className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-2 transition ${
                  active
                    ? 'accent-soft-active'
                    : 'border-white/10 bg-white/5 hover:bg-white/10'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-white/25"
                    style={{ backgroundColor: cp.theme.tintColor }}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: cp.theme.accentColor }}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium">
                      <span className="truncate">{cp.name}</span>
                      <span className="rounded bg-white/15 px-1 py-0.2 text-[9px] text-slate-200">
                        自定义
                      </span>
                    </div>
                    <div className="truncate text-[10px] text-slate-400">
                      {cp.theme.backdrop === 'acrylic' ? '亚克力' : '透明'} · 不透明{' '}
                      {cp.theme.tintOpacity}% · 模糊 {cp.theme.blurIntensity}%
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {active && <Check className="h-3.5 w-3.5 accent-text" />}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteCustomPreset(cp.id);
                    }}
                    className="rounded p-1 text-rose-300 hover:bg-rose-500/20"
                    title="删除自定义主题"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}

          {THEME_PRESETS.map((preset) => {
            const active = isSameTheme(localTheme, preset.theme);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => commitImmediate(preset.theme)}
                className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition ${
                  active
                    ? 'accent-soft-active'
                    : 'border-white/10 bg-white/5 hover:bg-white/10'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-white/25"
                    style={{ backgroundColor: preset.theme.tintColor }}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: preset.theme.accentColor }}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-[11px] font-medium">{preset.name}</div>
                    <div className="truncate text-[10px] text-slate-400">
                      {preset.description}
                    </div>
                  </div>
                </div>
                {active && <Check className="h-3.5 w-3.5 shrink-0 accent-text" />}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 pt-1">
          <input
            type="text"
            value={newPresetName}
            onChange={(e) => setNewPresetName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSaveCustomPreset();
              }
            }}
            placeholder="输入主题名称"
            className="flex-1 rounded-md border border-white/15 bg-slate-900/80 px-2.5 py-1 text-[11px] text-white outline-none focus:border-white/40"
          />
          <button
            type="button"
            onClick={handleSaveCustomPreset}
            className="accent-solid-btn flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold"
          >
            <Plus className="h-3 w-3" /> 保存
          </button>
        </div>
      </div>

      {/* 2. 主题强调色 */}
      <div className="space-y-2 rounded-lg border border-white/10 bg-white/5 p-3">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-slate-200">主题色</span>
          <span className="font-mono text-[10px] text-slate-300">
            {localTheme.accentColor.toUpperCase()}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {ACCENT_SWATCHES.map((sw) => {
            const active = localTheme.accentColor.toLowerCase() === sw.hex.toLowerCase();
            return (
              <button
                key={sw.hex}
                type="button"
                onClick={() => commitImmediate({ accentColor: sw.hex })}
                title={sw.label}
                style={{ backgroundColor: sw.hex }}
                className={`h-5 w-5 rounded-full border transition ${
                  active ? 'scale-110 border-white ring-2 ring-white/50' : 'border-white/30'
                }`}
              />
            );
          })}
          <label className="ml-auto flex cursor-pointer items-center gap-1.5 rounded border border-white/15 bg-white/5 px-2 py-0.5 text-[10.5px]">
            <input
              type="color"
              value={localTheme.accentColor}
              onChange={(e) => commitImmediate({ accentColor: e.target.value })}
              className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
            />
            自定义
          </label>
        </div>
      </div>

      {/* 3. 窗口材质与背景 */}
      <div className="space-y-3 rounded-lg border border-white/10 bg-white/5 p-3">
        <div className="text-[11px] font-medium text-slate-200">窗口材质与背景</div>
        <div className="grid grid-cols-2 gap-2">
          {BACKDROP_OPTIONS.map((opt) => {
            const active = localTheme.backdrop === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => handleSelectBackdrop(opt.value)}
                className={`rounded-lg border px-2.5 py-2 text-center text-[11px] font-medium transition ${
                  active
                    ? 'accent-soft-active'
                    : 'border-white/10 bg-white/5 hover:bg-white/10'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-2.5">
          <label className="flex items-center justify-between rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5">
            <span className="text-[11px] text-slate-300">
              {localTheme.backdrop === 'acrylic' ? '亚克力底色' : '背景底色'}
            </span>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] text-slate-300">
                {localTheme.tintColor.toUpperCase()}
              </span>
              <input
                type="color"
                value={localTheme.tintColor}
                onChange={(e) => commitImmediate({ tintColor: e.target.value })}
                className="h-5 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
              />
            </div>
          </label>

          <label className="flex items-center justify-between rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5">
            <span className="text-[11px] text-slate-300">文字颜色</span>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] text-slate-300">
                {localTheme.textColor.toUpperCase()}
              </span>
              <input
                type="color"
                value={localTheme.textColor}
                onChange={(e) => commitImmediate({ textColor: e.target.value })}
                className="h-5 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
              />
            </div>
          </label>
        </div>

        <div>
          <div className="mb-1 flex justify-between text-[11px]">
            <span>背景不透明度</span>
            <span className="font-mono text-slate-300">{localTheme.tintOpacity}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={localTheme.tintOpacity}
            onChange={(e) => handleSliderInput({ tintOpacity: Number(e.target.value) })}
            onPointerUp={handleSliderRelease}
            onKeyUp={handleSliderRelease}
            className="w-full cursor-pointer"
          />
        </div>

        <div>
          <div className="mb-1 flex justify-between text-[11px]">
            <span>背景模糊度</span>
            <span className="font-mono text-slate-300">{localTheme.blurIntensity}%</span>
          </div>
          <input
            type="range"
            min={localTheme.backdrop === 'acrylic' ? 5 : 0}
            max={100}
            value={
              localTheme.backdrop === 'acrylic'
                ? Math.max(5, localTheme.blurIntensity)
                : localTheme.blurIntensity
            }
            onChange={(e) => handleSliderInput({ blurIntensity: Number(e.target.value) })}
            onPointerUp={handleSliderRelease}
            onKeyUp={handleSliderRelease}
            className="w-full cursor-pointer"
          />
        </div>

        <div>
          <div className="mb-1 flex justify-between text-[11px]">
            <span>网格线不透明度</span>
            <span className="font-mono text-slate-300">{localTheme.gridLineOpacity}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={40}
            value={localTheme.gridLineOpacity}
            onChange={(e) => handleSliderInput({ gridLineOpacity: Number(e.target.value) })}
            onPointerUp={handleSliderRelease}
            onKeyUp={handleSliderRelease}
            className="w-full cursor-pointer"
          />
        </div>

        <label className="flex cursor-pointer items-center justify-between rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5">
          <span className="text-[11px]">文字阴影</span>
          <input
            type="checkbox"
            checked={localTheme.textShadow}
            onChange={(e) => commitImmediate({ textShadow: e.target.checked })}
            className="h-4 w-4 cursor-pointer"
          />
        </label>
      </div>

      {/* 4. 待办横条样式 */}
      <div className="space-y-2.5 rounded-lg border border-white/10 bg-white/5 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
            <Palette className="h-3.5 w-3.5 accent-text" />
            待办横条样式
          </div>
          <button
            type="button"
            onClick={() => commitImmediate({ defaultTaskColor: localTheme.accentColor })}
            className="text-[10px] text-slate-400 hover:text-white"
          >
            跟随主题色
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {ACCENT_SWATCHES.map((sw) => {
            const active =
              (localTheme.defaultTaskColor || '').toLowerCase() === sw.hex.toLowerCase();
            return (
              <button
                key={sw.hex}
                type="button"
                onClick={() => commitImmediate({ defaultTaskColor: sw.hex })}
                title={sw.label}
                style={{ backgroundColor: sw.hex }}
                className={`h-4 w-4 rounded-full border transition ${
                  active ? 'scale-110 border-white ring-2 ring-white/50' : 'border-white/30'
                }`}
              />
            );
          })}
          <label className="ml-auto flex cursor-pointer items-center gap-1.5 rounded border border-white/15 bg-white/5 px-2 py-0.5 text-[10.5px]">
            <input
              type="color"
              value={localTheme.defaultTaskColor || DEFAULT_THEME.defaultTaskColor}
              onChange={(e) => commitImmediate({ defaultTaskColor: e.target.value })}
              className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
            />
            {localTheme.defaultTaskColor.toUpperCase()}
          </label>
        </div>

        <div>
          <div className="mb-1 flex justify-between text-[11px]">
            <span>横条背景不透明度</span>
            <span className="font-mono text-slate-300">{localTheme.taskBarOpacity}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={localTheme.taskBarOpacity}
            onChange={(e) => handleSliderInput({ taskBarOpacity: Number(e.target.value) })}
            onPointerUp={handleSliderRelease}
            onKeyUp={handleSliderRelease}
            className="w-full cursor-pointer"
          />
        </div>

        <div>
          <div className="mb-1 flex justify-between text-[11px]">
            <span>横条文字不透明度</span>
            <span className="font-mono text-slate-300">
              {localTheme.taskTextOpacity ?? 100}%
            </span>
          </div>
          <input
            type="range"
            min={20}
            max={100}
            value={localTheme.taskTextOpacity ?? 100}
            onChange={(e) => handleSliderInput({ taskTextOpacity: Number(e.target.value) })}
            onPointerUp={handleSliderRelease}
            onKeyUp={handleSliderRelease}
            className="w-full cursor-pointer"
          />
        </div>

        <div className="flex items-center justify-between rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5">
          <span className="text-[11px] text-slate-300">横条文字颜色</span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => commitImmediate({ taskTextColor: '' })}
              className={`rounded border px-2 py-0.5 text-[10.5px] transition ${
                !localTheme.taskTextColor
                  ? 'accent-soft-active font-medium'
                  : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
              }`}
            >
              自动
            </button>
            <label className="flex cursor-pointer items-center gap-1 rounded border border-white/15 bg-white/5 px-1.5 py-0.5 text-[10.5px]">
              <input
                type="color"
                value={localTheme.taskTextColor || '#FFFFFF'}
                onChange={(e) => commitImmediate({ taskTextColor: e.target.value })}
                className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
              />
              <span>{localTheme.taskTextColor ? localTheme.taskTextColor.toUpperCase() : '自选'}</span>
            </label>
          </div>
        </div>
      </div>

      {/* 5. 字体大小 */}
      <div className="space-y-2.5 rounded-lg border border-white/10 bg-white/5 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
            <Type className="h-3.5 w-3.5 accent-text" />
            字体大小
          </div>
          <button
            type="button"
            onClick={() =>
              commitImmediate({ fontScale: 100, dateFontSize: 12, taskFontSize: 11 })
            }
            className="text-[10px] text-slate-400 hover:text-white"
          >
            恢复默认
          </button>
        </div>

        <div>
          <div className="mb-1 flex justify-between text-[11px]">
            <span>界面字号缩放</span>
            <span className="font-mono text-slate-300">{localTheme.fontScale}%</span>
          </div>
          <input
            type="range"
            min={85}
            max={130}
            step={1}
            value={localTheme.fontScale}
            onChange={(e) => handleSliderInput({ fontScale: Number(e.target.value) })}
            onPointerUp={handleSliderRelease}
            onKeyUp={handleSliderRelease}
            className="w-full cursor-pointer"
          />
        </div>

        <div>
          <div className="mb-1 flex justify-between text-[11px]">
            <span>日期与农历字号</span>
            <span className="font-mono text-slate-300">{localTheme.dateFontSize} px</span>
          </div>
          <input
            type="range"
            min={9}
            max={18}
            step={1}
            value={localTheme.dateFontSize}
            onChange={(e) => handleSliderInput({ dateFontSize: Number(e.target.value) })}
            onPointerUp={handleSliderRelease}
            onKeyUp={handleSliderRelease}
            className="w-full cursor-pointer"
          />
        </div>

        <div>
          <div className="mb-1 flex justify-between text-[11px]">
            <span>待办事项字号</span>
            <span className="font-mono text-slate-300">{localTheme.taskFontSize} px</span>
          </div>
          <input
            type="range"
            min={9}
            max={16}
            step={1}
            value={localTheme.taskFontSize}
            onChange={(e) => handleSliderInput({ taskFontSize: Number(e.target.value) })}
            onPointerUp={handleSliderRelease}
            onKeyUp={handleSliderRelease}
            className="w-full cursor-pointer"
          />
        </div>
      </div>

      {/* 6. 天气显示设置 */}
      <div className="space-y-2.5 rounded-lg border border-white/10 bg-white/5 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
            <CloudSun className="h-3.5 w-3.5 accent-text" />
            天气显示
          </div>
        </div>

        {onUpdateWidget && widgets.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {widgets.map((w, idx) => {
              const modeLabel =
                w.viewMode === 'month' ? '月视图' : w.viewMode === 'week' ? '周视图' : '今日视图';
              const shown = weatherConfig.enabled && (w.showWeather ?? true);
              const labelText = widgets.length > 1 ? `${modeLabel} #${idx + 1}` : modeLabel;
              return (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => {
                    const nextShow = !shown;
                    onUpdateWidget({ ...w, showWeather: nextShow });
                    if (nextShow && !weatherConfig.enabled) {
                      const nextGlobal = { ...weatherConfig, enabled: true };
                      onUpdateWeatherConfig(nextGlobal);
                      refreshWeather(nextGlobal, false).catch(() => {});
                    }
                  }}
                  className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] transition ${
                    shown
                      ? 'accent-soft-active font-medium'
                      : 'border-white/10 bg-white/5 text-slate-400 hover:bg-white/10 hover:text-slate-200'
                  }`}
                >
                  <span>{labelText}</span>
                  <span className="text-[10px] opacity-80">{shown ? '开启' : '关闭'}</span>
                </button>
              );
            })}
          </div>
        )}

        {weatherConfig.enabled && (widgets.length === 0 || widgets.some((w) => w.showWeather ?? true)) && (
          <div className="space-y-2 pt-0.5">
            <div className="flex items-center justify-between gap-2">
              <span className="shrink-0 text-[11px] text-slate-300">数据源</span>
              <select
                value={weatherConfig.provider || 'nmc'}
                onChange={(e) => {
                  const next: WeatherConfig = {
                    ...weatherConfig,
                    provider: e.target.value as WeatherProviderId,
                  };
                  onUpdateWeatherConfig(next);
                  refreshWeather(next, true).catch(() => {});
                }}
                className="flex-1 rounded-md border border-white/15 bg-slate-900/90 px-2 py-1 text-[11px] text-slate-100 outline-none"
              >
                {WEATHER_PROVIDER_PRESETS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center justify-between gap-2">
              <div className="grid flex-1 grid-cols-2 gap-1.5 rounded-lg bg-white/5 p-1">
                <button
                  type="button"
                  onClick={() => {
                    const next = { ...weatherConfig, autoLocate: true };
                    onUpdateWeatherConfig(next);
                    refreshWeather(next, true).catch(() => {});
                  }}
                  className={`rounded border py-1 text-[11px] transition ${
                    weatherConfig.autoLocate
                      ? 'accent-soft-active font-medium'
                      : 'border-transparent text-slate-400 hover:text-white'
                  }`}
                >
                  自动定位
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onUpdateWeatherConfig({ ...weatherConfig, autoLocate: false })
                  }
                  className={`rounded border py-1 text-[11px] transition ${
                    !weatherConfig.autoLocate
                      ? 'accent-soft-active font-medium'
                      : 'border-transparent text-slate-400 hover:text-white'
                  }`}
                >
                  手动选择
                </button>
              </div>
              <button
                type="button"
                onClick={() => refreshWeather(weatherConfig, true).catch(() => {})}
                className="accent-solid-btn flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1.5 text-[10.5px] font-semibold"
              >
                <RefreshCw className={`h-3 w-3 ${weatherLoading ? 'animate-spin' : ''}`} />
                刷新
              </button>
            </div>

            {!weatherConfig.autoLocate && (
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={selectedProvince}
                  onChange={(e) => setSelectedProvince(e.target.value)}
                  className="rounded-md border border-white/15 bg-slate-900/90 px-2 py-1.5 text-[11px] text-white outline-none"
                >
                  <option value="">选择省/直辖市</option>
                  {provinces.map((p) => (
                    <option key={p.code} value={p.code}>
                      {p.name}
                    </option>
                  ))}
                </select>
                <select
                  value={weatherConfig.stationCode}
                  onChange={(e) => {
                    const found = cities.find((c) => c.code === e.target.value);
                    if (!found) return;
                    const next: WeatherConfig = {
                      ...weatherConfig,
                      autoLocate: false,
                      provinceCode: selectedProvince,
                      stationCode: found.code,
                      cityName: found.city,
                    };
                    onUpdateWeatherConfig(next);
                    refreshWeather(next, true).catch(() => {});
                  }}
                  className="rounded-md border border-white/15 bg-slate-900/90 px-2 py-1.5 text-[11px] text-white outline-none"
                >
                  <option value="">选择城市/区县</option>
                  {cities.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.city}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex items-center justify-between text-[10.5px] text-slate-400">
              <span>
                {weather
                  ? `${weather.province ? `${weather.province} · ` : ''}${weather.cityName} ${weather.liveTemp ?? '--'}°C ${weather.liveText}`
                  : '等待更新...'}
              </span>
              {weather?.updatedAt && (
                <span>{dayjs(weather.updatedAt).format('HH:mm')} 更新</span>
              )}
            </div>
            {weatherError && (
              <div className="rounded bg-rose-500/15 px-2 py-1 text-[10px] text-rose-200">
                天气获取失败：{weatherError}
              </div>
            )}
          </div>
        )}
      </div>

      {/* 8. 本土日历、休/班标签配色与节假日订阅 */}
      <div className="space-y-2.5">
        {widget && onUpdateWidget && (
          <label className="flex cursor-pointer items-center justify-between rounded-lg border border-white/10 bg-white/5 px-3 py-2">
            <span className="font-medium">显示农历、节气与休/班</span>
            <input
              type="checkbox"
              checked={widget.showChineseCalendar}
              onChange={(e) =>
                onUpdateWidget({
                  ...widget,
                  showChineseCalendar: e.target.checked,
                })
              }
              className="h-4 w-4 cursor-pointer"
            />
          </label>
        )}

        {/* 休 / 班 标签背景色 */}
        <div className="space-y-2 rounded-lg border border-white/10 bg-white/5 p-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-200">休 / 班 标签颜色</span>
            <button
              type="button"
              onClick={() =>
                commitImmediate({
                  restBadgeColor: DEFAULT_THEME.restBadgeColor,
                  workBadgeColor: DEFAULT_THEME.workBadgeColor,
                })
              }
              className="text-[10px] text-slate-400 hover:text-white"
            >
              恢复默认
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1.5 rounded-md border border-white/10 bg-white/5 p-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[11px]">
                  <span
                    className="inline-flex h-4 w-4 items-center justify-center rounded-[2px] text-[9px] font-bold text-slate-900"
                    style={{ backgroundColor: localTheme.restBadgeColor }}
                  >
                    休
                  </span>
                  休 标签
                </span>
                <input
                  type="color"
                  value={localTheme.restBadgeColor}
                  onChange={(e) => commitImmediate({ restBadgeColor: e.target.value })}
                  className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0"
                />
              </div>
              <div className="flex gap-1">
                {BADGE_SWATCHES.map((hex) => (
                  <button
                    key={`rest-${hex}`}
                    type="button"
                    onClick={() => commitImmediate({ restBadgeColor: hex })}
                    style={{ backgroundColor: hex }}
                    className={`h-3.5 w-3.5 rounded-sm border ${
                      localTheme.restBadgeColor.toLowerCase() === hex.toLowerCase()
                        ? 'scale-110 border-white'
                        : 'border-white/30'
                    }`}
                  />
                ))}
              </div>
            </div>

            <div className="space-y-1.5 rounded-md border border-white/10 bg-white/5 p-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[11px]">
                  <span
                    className="inline-flex h-4 w-4 items-center justify-center rounded-[2px] text-[9px] font-bold text-slate-900"
                    style={{ backgroundColor: localTheme.workBadgeColor }}
                  >
                    班
                  </span>
                  班 标签
                </span>
                <input
                  type="color"
                  value={localTheme.workBadgeColor}
                  onChange={(e) => commitImmediate({ workBadgeColor: e.target.value })}
                  className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0"
                />
              </div>
              <div className="flex gap-1">
                {BADGE_SWATCHES.map((hex) => (
                  <button
                    key={`work-${hex}`}
                    type="button"
                    onClick={() => commitImmediate({ workBadgeColor: hex })}
                    style={{ backgroundColor: hex }}
                    className={`h-3.5 w-3.5 rounded-sm border ${
                      localTheme.workBadgeColor.toLowerCase() === hex.toLowerCase()
                        ? 'scale-110 border-white'
                        : 'border-white/30'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* 节假日订阅源 */}
        <div className="space-y-2 rounded-lg border border-white/10 bg-white/5 p-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-medium text-slate-100">
              <CalendarCheck2 className="h-3.5 w-3.5 accent-text" />
              节假日订阅源
            </div>
            <span className="text-[10px] text-emerald-300">
              {dayCount > 0 ? `已缓存 ${dayCount} 天 (${yearRangeText})` : '离线模式'}
            </span>
          </div>

          <select
            value={matchedPreset ? matchedPreset.id : 'custom'}
            onChange={(e) => {
              const found = HOLIDAY_SUBSCRIPTION_PRESETS.find((p) => p.id === e.target.value);
              if (found) {
                setSubUrlDraft(found.url);
                refreshHolidaySubscription(found.url, holidayData.autoUpdate).catch(() => {});
              }
            }}
            className="w-full rounded-md border border-white/15 bg-slate-900/90 px-2 py-1.5 text-[11px] text-slate-100 outline-none"
          >
            {HOLIDAY_SUBSCRIPTION_PRESETS.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
            <option value="custom">自定义订阅链接</option>
          </select>

          <div className="flex items-center gap-1.5">
            <input
              type="text"
              value={subUrlDraft}
              onChange={(e) => setSubUrlDraft(e.target.value)}
              placeholder="输入 .ics 或 .json 订阅地址"
              className="flex-1 rounded-md border border-white/15 bg-slate-900/80 px-2 py-1 text-[10.5px] text-white outline-none focus:border-white/40"
            />
            <button
              type="button"
              disabled={holidayUpdating}
              onClick={() => {
                refreshHolidaySubscription(subUrlDraft, holidayData.autoUpdate).catch(() => {});
              }}
              className="accent-solid-btn flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1 text-[10.5px] font-semibold disabled:opacity-60"
            >
              <RefreshCw className={`h-3 w-3 ${holidayUpdating ? 'animate-spin' : ''}`} />
              {holidayUpdating ? '更新中' : '更新'}
            </button>
          </div>

          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <label className="flex cursor-pointer items-center gap-1.5">
              <input
                type="checkbox"
                checked={holidayData.autoUpdate}
                onChange={(e) => {
                  updateHolidaySubscriptionSettings(subUrlDraft, e.target.checked).catch(
                    () => {},
                  );
                }}
                className="h-3.5 w-3.5"
              />
              <span>自动更新</span>
            </label>
            <span>
              {holidayData.lastUpdatedAt
                ? `上次同步：${dayjs(holidayData.lastUpdatedAt).format('MM-DD HH:mm')}`
                : '未同步'}
            </span>
          </div>

          {holidayError && (
            <div className="rounded bg-rose-500/15 px-2 py-1 text-[10px] text-rose-200">
              订阅拉取失败：{holidayError}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
