import React, { useEffect, useRef, useState } from 'react';
import {
  disable as disableAutostart,
  enable as enableAutostart,
  isEnabled as isAutostartEnabled,
} from '@tauri-apps/plugin-autostart';
import { invoke } from '@tauri-apps/api/core';
import {
  CalendarCheck2,
  CalendarDays,
  CloudSun,
  Download,
  ExternalLink,
  LayoutPanelTop,
  Magnet,
  PanelLeftClose,
  Power,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import dayjs from 'dayjs';
import {
  DEFAULT_GENERAL_CONFIG,
  EdgeHideSuppressMode,
  GeneralConfig,
  WeatherConfig,
  WeatherProviderId,
  WidgetInstanceConfig,
  getWidgetDisplayLabel,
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
import { TimePickerField } from '../editor/DateTimePickerPopover';
import { checkForUpdates, useUpdateStore } from '../../services/updateService';

interface GeneralSettingsModalProps {
  generalConfig: GeneralConfig;
  widgets?: WidgetInstanceConfig[];
  weatherConfig: WeatherConfig;
  defaultReminderOffsets: number[];
  editorWidth: number;
  editorHeight: number;
  editorTitleWrap: boolean;
  onUpdateGeneralConfig: (next: GeneralConfig) => void;
  onUpdateWeatherConfig: (next: WeatherConfig) => void;
  onUpdateDefaultReminders: (offsets: number[]) => void;
  onUpdateWidget?: (widget: WidgetInstanceConfig) => void;
  onUpdateEditorPrefs: (prefs: {
    editorWidth: number;
    editorHeight: number;
    editorTitleWrap: boolean;
  }) => void;
  highlightProjectColorSyncSeq?: number;
  onConsumeProjectColorSyncHighlight?: () => void;
}

const PRIORITY_OPTIONS = [
  { value: 0, label: '无' },
  { value: 1, label: '低' },
  { value: 2, label: '中' },
  { value: 3, label: '高' },
  { value: 4, label: '紧急' },
  { value: 5, label: '立即' },
];

const QUICK_DUE_TIMES = [
  { label: '09:00', value: '09:00' },
  { label: '12:00', value: '12:00' },
  { label: '15:00', value: '15:00' },
  { label: '18:00', value: '18:00' },
  { label: '21:00', value: '21:00' },
];

const DEFAULT_REMINDER_OPTIONS = [
  { label: '准时', period: 0 },
  { label: '提前5分', period: -300 },
  { label: '提前15分', period: -900 },
  { label: '提前30分', period: -1800 },
  { label: '提前1小时', period: -3600 },
  { label: '提前1天', period: -86400 },
];

const EDGE_HIDE_SUPPRESS_OPTIONS: {
  id: EdgeHideSuppressMode;
  label: string;
  title: string;
}[] = [
  { id: 'none', label: '关闭', title: '任意场景下鼠标贴边均可弹出' },
  {
    id: 'fullscreen',
    label: '仅全屏',
    title: '仅在全屏视频、游戏、浏览器 F11 等全屏场景下不弹出',
  },
  {
    id: 'maximized',
    label: '全屏及最大化',
    title: '全屏或任意页面窗口展开最大化时均不弹出',
  },
];

export const GeneralSettingsModal: React.FC<GeneralSettingsModalProps> = ({
  generalConfig,
  widgets = [],
  weatherConfig,
  defaultReminderOffsets,
  editorWidth,
  editorHeight,
  editorTitleWrap,
  onUpdateGeneralConfig,
  onUpdateWeatherConfig,
  onUpdateDefaultReminders,
  onUpdateWidget,
  onUpdateEditorPrefs,
  highlightProjectColorSyncSeq = 0,
  onConsumeProjectColorSyncHighlight,
}) => {
  const projectColorSyncRowRef = useRef<HTMLDivElement | null>(null);
  const [pulseProjectColorSync, setPulseProjectColorSync] = useState(false);
  const onConsumeHighlightRef = useRef(onConsumeProjectColorSyncHighlight);
  onConsumeHighlightRef.current = onConsumeProjectColorSyncHighlight;
  const pulseTimersRef = useRef<number[]>([]);
  const [autostart, setAutostart] = useState(false);
  const [autostartError, setAutostartError] = useState<string | null>(null);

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
  const updateState = useUpdateStore();

  useEffect(() => {
    isAutostartEnabled().then(setAutostart).catch(() => {});
  }, []);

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

  useEffect(() => {
    return () => {
      for (const id of pulseTimersRef.current) {
        window.clearTimeout(id);
      }
      pulseTimersRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (!highlightProjectColorSyncSeq) return;
    for (const id of pulseTimersRef.current) {
      window.clearTimeout(id);
    }
    pulseTimersRef.current = [];
    setPulseProjectColorSync(false);
    const rafId = window.requestAnimationFrame(() => {
      projectColorSyncRowRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    });
    const startTimer = window.setTimeout(() => {
      onConsumeHighlightRef.current?.();
      setPulseProjectColorSync(true);
    }, 220);
    const resetTimer = window.setTimeout(() => {
      setPulseProjectColorSync(false);
    }, 1600);
    pulseTimersRef.current = [startTimer, resetTimer];
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [highlightProjectColorSyncSeq]);

  const matchedPreset = HOLIDAY_SUBSCRIPTION_PRESETS.find(
    (p) => p.url === subUrlDraft.trim(),
  );
  const dayCount = Object.keys(holidayData.days || {}).length;
  const yearRangeText =
    holidayData.coveredYears.length > 0
      ? `${holidayData.coveredYears[0]}~${holidayData.coveredYears[holidayData.coveredYears.length - 1]}`
      : '离线内置算法';

  const toggleWidgetWeather = (target: WidgetInstanceConfig) => {
    if (!onUpdateWidget) return;
    const shown = weatherConfig.enabled && (target.showWeather ?? true);
    const nextShow = !shown;
    onUpdateWidget({ ...target, showWeather: nextShow });
    if (nextShow && !weatherConfig.enabled) {
      const nextGlobal = { ...weatherConfig, enabled: true };
      onUpdateWeatherConfig(nextGlobal);
      refreshWeather(nextGlobal, false).catch(() => {});
    }
  };

  const calendarWidgets = widgets.filter((w) => w.viewMode !== 'today');

  const handleToggleAutostart = async (checked: boolean) => {
    setAutostartError(null);
    try {
      if (checked) {
        await enableAutostart();
      } else {
        await disableAutostart();
      }
      setAutostart(checked);
    } catch (err) {
      setAutostartError(err instanceof Error ? err.message : '设置开机自启失败');
    }
  };

  return (
    <div className="space-y-4 text-xs text-slate-100 select-none">
      {/* 1. 开机自动启动（最顶部） */}
      <div className="space-y-2 rounded-lg border border-white/10 bg-white/5 p-3">
        <label className="flex cursor-pointer items-center justify-between">
          <div className="flex items-center gap-2">
            <Power className="h-4 w-4 accent-text" />
            <span className="font-medium text-slate-100">开机自动启动</span>
          </div>
          <input
            type="checkbox"
            checked={autostart}
            onChange={(e) => handleToggleAutostart(e.target.checked)}
            className="h-4 w-4 cursor-pointer"
          />
        </label>

        {autostartError && (
          <div className="flex items-center gap-1.5 rounded bg-rose-500/15 px-2 py-1 text-[10.5px] text-rose-200">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            <span>{autostartError}</span>
          </div>
        )}
      </div>

      {/* 2. 窗口停靠与磁吸 */}
      <div className="space-y-3 rounded-lg border border-white/10 bg-white/5 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
            <PanelLeftClose className="h-3.5 w-3.5 accent-text" />
            窗口停靠与磁吸
          </div>
          <button
            type="button"
            onClick={() =>
              onUpdateGeneralConfig({
                ...generalConfig,
                edgeHideEnabled: DEFAULT_GENERAL_CONFIG.edgeHideEnabled,
                edgePeekWidth: DEFAULT_GENERAL_CONFIG.edgePeekWidth,
                edgeHideDelayMs: DEFAULT_GENERAL_CONFIG.edgeHideDelayMs,
                edgeHideOnOutsideClick: DEFAULT_GENERAL_CONFIG.edgeHideOnOutsideClick,
                edgeHideSuppressInFullscreen: DEFAULT_GENERAL_CONFIG.edgeHideSuppressInFullscreen,
                edgeHideSuppressMode: DEFAULT_GENERAL_CONFIG.edgeHideSuppressMode,
                magneticSnapEnabled: DEFAULT_GENERAL_CONFIG.magneticSnapEnabled,
                magneticSnapThreshold: DEFAULT_GENERAL_CONFIG.magneticSnapThreshold,
                magneticSnapGap: DEFAULT_GENERAL_CONFIG.magneticSnapGap,
              })
            }
            className="text-[10px] text-slate-400 hover:text-white"
          >
            恢复默认
          </button>
        </div>

        {/* 贴边隐藏 */}
        <div className="space-y-2 rounded-md border border-white/10 bg-white/5 p-2.5">
          <label className="flex cursor-pointer items-center justify-between">
            <span className="font-medium text-slate-100">贴边自动隐藏</span>
            <input
              type="checkbox"
              checked={generalConfig.edgeHideEnabled}
              onChange={(e) =>
                onUpdateGeneralConfig({
                  ...generalConfig,
                  edgeHideEnabled: e.target.checked,
                })
              }
              className="h-4 w-4 shrink-0 cursor-pointer"
            />
          </label>

          {generalConfig.edgeHideEnabled && (
            <div className="space-y-2.5 border-t border-white/10 pt-2">
              <div>
                <div className="mb-1 flex justify-between text-[10.5px]">
                  <span>收起后保留宽度</span>
                  <span className="font-mono text-slate-300">
                    {generalConfig.edgePeekWidth} px
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={15}
                  step={1}
                  value={Math.min(15, Math.max(0, generalConfig.edgePeekWidth ?? 6))}
                  onChange={(e) =>
                    onUpdateGeneralConfig({
                      ...generalConfig,
                      edgePeekWidth: Number(e.target.value),
                    })
                  }
                  className="w-full cursor-pointer"
                />
              </div>

              <div>
                <div className="mb-1 flex justify-between text-[10.5px]">
                  <span>弹出后暂留时间</span>
                  <span className="font-mono text-slate-300">
                    {generalConfig.edgeHideDelayMs < 1000
                      ? `${generalConfig.edgeHideDelayMs} ms`
                      : `${(generalConfig.edgeHideDelayMs / 1000).toFixed(1).replace(/\.0$/, '')} 秒`}
                  </span>
                </div>
                <input
                  type="range"
                  min={200}
                  max={30000}
                  step={100}
                  value={Math.min(30000, Math.max(200, generalConfig.edgeHideDelayMs))}
                  onChange={(e) =>
                    onUpdateGeneralConfig({
                      ...generalConfig,
                      edgeHideDelayMs: Number(e.target.value),
                    })
                  }
                  className="w-full cursor-pointer"
                />
                <div className="mt-1.5 flex flex-wrap gap-1">
                  {[
                    { label: '0.3秒', ms: 300 },
                    { label: '0.5秒', ms: 500 },
                    { label: '1秒', ms: 1000 },
                    { label: '3秒', ms: 3000 },
                    { label: '5秒', ms: 5000 },
                    { label: '10秒', ms: 10000 },
                    { label: '30秒', ms: 30000 },
                  ].map((opt) => {
                    const active = generalConfig.edgeHideDelayMs === opt.ms;
                    return (
                      <button
                        key={opt.ms}
                        type="button"
                        onClick={() =>
                          onUpdateGeneralConfig({
                            ...generalConfig,
                            edgeHideDelayMs: opt.ms,
                          })
                        }
                        className={`rounded-full px-2 py-0.5 text-[10px] transition ${
                          active
                            ? 'accent-solid-btn font-semibold'
                            : 'bg-white/10 text-slate-300 hover:bg-white/20'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="flex cursor-pointer items-center justify-between border-t border-white/10 pt-2">
                <span className="text-[11px] text-slate-200">暂留期间点击桌面其他部分收回</span>
                <input
                  type="checkbox"
                  checked={generalConfig.edgeHideOnOutsideClick ?? true}
                  onChange={(e) =>
                    onUpdateGeneralConfig({
                      ...generalConfig,
                      edgeHideOnOutsideClick: e.target.checked,
                    })
                  }
                  className="h-4 w-4 shrink-0 cursor-pointer"
                />
              </label>

              <div className="space-y-1.5 border-t border-white/10 pt-2">
                <div className="text-[11px] text-slate-200">前台防误触不弹出</div>
                <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-white/5 p-1">
                  {EDGE_HIDE_SUPPRESS_OPTIONS.map((opt) => {
                    const activeMode: EdgeHideSuppressMode =
                      generalConfig.edgeHideSuppressMode ??
                      (generalConfig.edgeHideSuppressInFullscreen === false
                        ? 'none'
                        : 'fullscreen');
                    const active = activeMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        title={opt.title}
                        onClick={() =>
                          onUpdateGeneralConfig({
                            ...generalConfig,
                            edgeHideSuppressMode: opt.id,
                            edgeHideSuppressInFullscreen: opt.id !== 'none',
                          })
                        }
                        className={`rounded border py-1 text-[10.5px] transition ${
                          active
                            ? 'accent-soft-active font-medium'
                            : 'border-transparent text-slate-400 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* 多浮窗磁吸对齐 */}
        <div className="space-y-2 rounded-md border border-white/10 bg-white/5 p-2.5">
          <label className="flex cursor-pointer items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Magnet className="h-3.5 w-3.5 shrink-0 accent-text" />
              <span className="font-medium text-slate-100">窗口磁吸对齐</span>
            </div>
            <input
              type="checkbox"
              checked={generalConfig.magneticSnapEnabled}
              onChange={(e) =>
                onUpdateGeneralConfig({
                  ...generalConfig,
                  magneticSnapEnabled: e.target.checked,
                })
              }
              className="h-4 w-4 shrink-0 cursor-pointer"
            />
          </label>

          {generalConfig.magneticSnapEnabled && (
            <div className="grid grid-cols-2 gap-3 border-t border-white/10 pt-2">
              <div>
                <div className="mb-1 flex justify-between text-[10.5px]">
                  <span>吸附距离</span>
                  <span className="font-mono text-slate-300">
                    {generalConfig.magneticSnapThreshold} px
                  </span>
                </div>
                <input
                  type="range"
                  min={6}
                  max={28}
                  step={1}
                  value={generalConfig.magneticSnapThreshold}
                  onChange={(e) =>
                    onUpdateGeneralConfig({
                      ...generalConfig,
                      magneticSnapThreshold: Number(e.target.value),
                    })
                  }
                  className="w-full cursor-pointer"
                />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[10.5px]">
                  <span>吸附间距</span>
                  <span className="font-mono text-slate-300">
                    {generalConfig.magneticSnapGap} px
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={16}
                  step={1}
                  value={generalConfig.magneticSnapGap}
                  onChange={(e) =>
                    onUpdateGeneralConfig({
                      ...generalConfig,
                      magneticSnapGap: Number(e.target.value),
                    })
                  }
                  className="w-full cursor-pointer"
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 3. 日历显示与数据源（起始日 + 农历节假日 + 天气） */}
      <div className="space-y-3 rounded-lg border border-white/10 bg-white/5 p-3">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
          <CalendarDays className="h-3.5 w-3.5 accent-text" />
          日历显示与数据源
        </div>

        {/* 周视图每周起始日 */}
        <div className="flex items-center justify-between gap-2 rounded-md border border-white/10 bg-white/5 px-2.5 py-2">
          <span className="text-[11px] text-slate-200">周视图每周起始日</span>
          <div className="grid grid-cols-2 gap-1 rounded-md bg-white/5 p-0.5">
            <button
              type="button"
              onClick={() =>
                onUpdateGeneralConfig({
                  ...generalConfig,
                  weekStartDay: 'monday',
                })
              }
              className={`rounded border px-3 py-1 text-[11px] transition ${
                generalConfig.weekStartDay !== 'sunday'
                  ? 'accent-soft-active font-medium'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              周一
            </button>
            <button
              type="button"
              onClick={() =>
                onUpdateGeneralConfig({
                  ...generalConfig,
                  weekStartDay: 'sunday',
                })
              }
              className={`rounded border px-3 py-1 text-[11px] transition ${
                generalConfig.weekStartDay === 'sunday'
                  ? 'accent-soft-active font-medium'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              周日
            </button>
          </div>
        </div>

        {/* 月视图每周起始日 */}
        <div className="flex items-center justify-between gap-2 rounded-md border border-white/10 bg-white/5 px-2.5 py-2">
          <span className="text-[11px] text-slate-200">月视图每周起始日</span>
          <div className="grid grid-cols-2 gap-1 rounded-md bg-white/5 p-0.5">
            <button
              type="button"
              onClick={() =>
                onUpdateGeneralConfig({
                  ...generalConfig,
                  monthWeekStartDay: 'monday',
                })
              }
              className={`rounded border px-3 py-1 text-[11px] transition ${
                generalConfig.monthWeekStartDay !== 'sunday'
                  ? 'accent-soft-active font-medium'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              周一
            </button>
            <button
              type="button"
              onClick={() =>
                onUpdateGeneralConfig({
                  ...generalConfig,
                  monthWeekStartDay: 'sunday',
                })
              }
              className={`rounded border px-3 py-1 text-[11px] transition ${
                generalConfig.monthWeekStartDay === 'sunday'
                  ? 'accent-soft-active font-medium'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              周日
            </button>
          </div>
        </div>

        {/* 项目配色同步 */}
        <div
          ref={projectColorSyncRowRef}
          onAnimationEnd={(e) => {
            if (e.animationName === 'accent-focus-pulse') {
              setPulseProjectColorSync(false);
            }
          }}
          className={`flex items-center justify-between gap-2 rounded-md border border-white/10 bg-white/5 px-2.5 py-2 ${
            pulseProjectColorSync ? 'accent-focus-pulse' : ''
          }`}
        >
          <span className="text-[11px] text-slate-200">项目配色同步</span>
          <div className="grid grid-cols-2 gap-1 rounded-md bg-white/5 p-0.5">
            <button
              type="button"
              title="仅拉取 Vikunja 项目配色，在「项目筛选与配色」中修改颜色仅保存在本地，不写回服务端"
              onClick={() =>
                onUpdateGeneralConfig({
                  ...generalConfig,
                  projectColorSyncMode: 'one_way',
                })
              }
              className={`rounded border px-3 py-1 text-[11px] transition ${
                generalConfig.projectColorSyncMode !== 'two_way'
                  ? 'accent-soft-active font-medium'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              单向
            </button>
            <button
              type="button"
              title="双向同步 Vikunja 项目配色，仅在使用项目配色时生效，修改颜色会写回服务端"
              onClick={() =>
                onUpdateGeneralConfig({
                  ...generalConfig,
                  projectColorSyncMode: 'two_way',
                })
              }
              className={`rounded border px-3 py-1 text-[11px] transition ${
                generalConfig.projectColorSyncMode === 'two_way'
                  ? 'accent-soft-active font-medium'
                  : 'border-transparent text-slate-400 hover:text-white'
              }`}
            >
              双向
            </button>
          </div>
        </div>

        {/* 农历、节气与节假日 */}
        <div className="space-y-2.5 rounded-md border border-white/10 bg-white/5 p-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
            <CalendarCheck2 className="h-3.5 w-3.5 accent-text" />
            农历、节气与节假日
          </div>

          {onUpdateWidget && calendarWidgets.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {calendarWidgets.map((w) => {
                const shown = w.showChineseCalendar;
                return (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => onUpdateWidget({ ...w, showChineseCalendar: !shown })}
                    className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] transition ${
                      shown
                        ? 'accent-soft-active font-medium'
                        : 'border-white/10 bg-white/5 text-slate-400 hover:bg-white/10 hover:text-slate-200'
                    }`}
                  >
                    <span>{getWidgetDisplayLabel(w, widgets)}</span>
                    <span className="text-[10px] opacity-80">{shown ? '开启' : '关闭'}</span>
                  </button>
                );
              })}
            </div>
          )}

          <label
            className="flex cursor-pointer items-center justify-between pt-0.5"
            title="仅对已开启「农历、节气与节假日」的视图生效"
          >
            <span className="text-[11px] text-slate-200">显示常见传统/公历节日</span>
            <input
              type="checkbox"
              checked={Boolean(generalConfig.showCommonFestivals)}
              onChange={(e) =>
                onUpdateGeneralConfig({
                  ...generalConfig,
                  showCommonFestivals: e.target.checked,
                })
              }
              className="h-4 w-4 shrink-0 cursor-pointer"
            />
          </label>

          <div className="space-y-2 border-t border-white/10 pt-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-300">节假日订阅源</span>
              <span className="shrink-0 text-[10px] text-emerald-300">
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

        {/* 天气显示 */}
        <div className="space-y-2.5 rounded-md border border-white/10 bg-white/5 p-2.5">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
            <CloudSun className="h-3.5 w-3.5 accent-text" />
            天气显示
          </div>

          {onUpdateWidget && widgets.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {widgets.map((w) => {
                const shown = weatherConfig.enabled && (w.showWeather ?? true);
                const labelText = getWidgetDisplayLabel(w, widgets);
                return (
                  <button
                    key={w.id}
                    type="button"
                    onClick={() => toggleWidgetWeather(w)}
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
            <div className="space-y-2 border-t border-white/10 pt-2">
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
      </div>

      {/* 4. 事项创建与编辑框（输入条详情 + 新建默认值 + 编辑框尺寸） */}
      <div className="space-y-3 rounded-lg border border-white/10 bg-white/5 p-3">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
          <LayoutPanelTop className="h-3.5 w-3.5 accent-text" />
          事项创建与编辑框
        </div>

        <label className="flex cursor-pointer items-center justify-between rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5">
          <span className="text-[11px]">顶部输入条默认展开详情</span>
          <input
            type="checkbox"
            checked={Boolean(generalConfig.quickAddOpenDetails)}
            onChange={(e) =>
              onUpdateGeneralConfig({
                ...generalConfig,
                quickAddOpenDetails: e.target.checked,
              })
            }
            className="h-4 w-4 cursor-pointer"
          />
        </label>

        {/* 新建事项默认到期时间 */}
        <div className="space-y-1.5 border-t border-white/10 pt-2.5">
          <div className="text-[11px] text-slate-300">新建事项默认到期时间</div>
          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_DUE_TIMES.map((opt) => {
              const active = generalConfig.defaultDueTime === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() =>
                    onUpdateGeneralConfig({
                      ...generalConfig,
                      defaultDueTime: active ? '' : opt.value,
                    })
                  }
                  className={`rounded-full px-2 py-0.5 text-[10.5px] transition ${
                    active
                      ? 'accent-solid-btn font-semibold'
                      : 'bg-white/10 text-slate-300 hover:bg-white/20'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
            <div className="w-36">
              <TimePickerField
                value={
                  generalConfig.defaultDueTime === '23:59' ||
                  generalConfig.defaultDueTime === '00:00'
                    ? ''
                    : generalConfig.defaultDueTime
                }
                onChange={(hhmm) =>
                  onUpdateGeneralConfig({
                    ...generalConfig,
                    defaultDueTime: hhmm,
                  })
                }
                placeholder="自定义时间"
              />
            </div>
          </div>
        </div>

        {/* 新建事项默认提醒 */}
        <div className="space-y-1.5 border-t border-white/10 pt-2.5">
          <div className="text-[11px] text-slate-300">新建事项默认提醒</div>
          <div className="flex flex-wrap gap-1.5">
            {DEFAULT_REMINDER_OPTIONS.map((opt) => {
              const active = defaultReminderOffsets.includes(opt.period);
              return (
                <button
                  key={opt.period}
                  type="button"
                  onClick={() => {
                    const next = active
                      ? defaultReminderOffsets.filter((v) => v !== opt.period)
                      : [...defaultReminderOffsets, opt.period];
                    onUpdateDefaultReminders(next);
                  }}
                  className={`rounded-full px-2.5 py-0.5 text-[10.5px] transition ${
                    active
                      ? 'accent-solid-btn font-semibold'
                      : 'bg-white/10 text-slate-300 hover:bg-white/20'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 新建事项默认优先级 */}
        <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2.5">
          <span className="shrink-0 text-[11px] text-slate-300">新建事项默认优先级</span>
          <div className="flex flex-wrap justify-end gap-1">
            {PRIORITY_OPTIONS.map((p) => (
              <button
                key={p.value}
                type="button"
                onClick={() =>
                  onUpdateGeneralConfig({
                    ...generalConfig,
                    defaultPriority: p.value,
                  })
                }
                className={`rounded px-2 py-0.5 text-[10.5px] transition ${
                  generalConfig.defaultPriority === p.value
                    ? 'accent-solid-btn font-semibold'
                    : 'bg-white/10 text-slate-300 hover:bg-white/20'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {/* 编辑框尺寸与标题换行 */}
        <div className="space-y-2.5 border-t border-white/10 pt-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-300">编辑框默认尺寸</span>
            <button
              type="button"
              onClick={() =>
                onUpdateEditorPrefs({
                  editorWidth: 400,
                  editorHeight: 600,
                  editorTitleWrap: true,
                })
              }
              className="text-[10px] text-slate-400 hover:text-white"
            >
              恢复默认尺寸
            </button>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <div className="mb-1 flex justify-between text-[11px]">
                <span>编辑框默认宽度</span>
                <span className="font-mono text-slate-300">{editorWidth} px</span>
              </div>
              <input
                type="range"
                min={300}
                max={540}
                step={4}
                value={editorWidth}
                onChange={(e) =>
                  onUpdateEditorPrefs({
                    editorWidth: Number(e.target.value),
                    editorHeight,
                    editorTitleWrap,
                  })
                }
                className="w-full cursor-pointer"
              />
            </div>
            <div>
              <div className="mb-1 flex justify-between text-[11px]">
                <span>编辑框默认高度</span>
                <span className="font-mono text-slate-300">{editorHeight} px</span>
              </div>
              <input
                type="range"
                min={360}
                max={760}
                step={10}
                value={editorHeight}
                onChange={(e) =>
                  onUpdateEditorPrefs({
                    editorWidth,
                    editorHeight: Number(e.target.value),
                    editorTitleWrap,
                  })
                }
                className="w-full cursor-pointer"
              />
            </div>
          </div>
        </div>

        <label className="flex cursor-pointer items-center justify-between rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5">
          <span className="text-[11px]">编辑框标题自动换行</span>
          <input
            type="checkbox"
            checked={editorTitleWrap}
            onChange={(e) =>
              onUpdateEditorPrefs({
                editorWidth,
                editorHeight,
                editorTitleWrap: e.target.checked,
              })
            }
            className="h-4 w-4 cursor-pointer"
          />
        </label>
      </div>

      {/* 5. 应用更新（最底部） */}
      <div className="space-y-2.5 rounded-lg border border-white/10 bg-white/5 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
            <Download className="h-3.5 w-3.5 accent-text" />
            应用更新
          </div>
          <span className="font-mono text-[10.5px] text-slate-400">
            当前版本 v{updateState.currentVersion}
          </span>
        </div>

        <label className="flex cursor-pointer items-center justify-between rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5">
          <span className="text-[11px]">启动时自动检测更新</span>
          <input
            type="checkbox"
            checked={generalConfig.autoCheckUpdates ?? true}
            onChange={(e) =>
              onUpdateGeneralConfig({
                ...generalConfig,
                autoCheckUpdates: e.target.checked,
              })
            }
            className="h-4 w-4 cursor-pointer"
          />
        </label>

        <div className="flex items-center justify-between gap-2 text-[10.5px]">
          <span className="truncate text-slate-400" title={updateState.error || undefined}>
            {updateState.checking
              ? '正在检查更新...'
              : updateState.error
                ? `检查失败：${updateState.error}`
                : updateState.hasUpdate && updateState.latestVersion
                  ? `发现新版本 v${updateState.latestVersion}`
                  : updateState.lastCheckedAt
                    ? `已是最新版本（${dayjs(updateState.lastCheckedAt).format('HH:mm')} 检查）`
                    : '从 GitHub Releases 检查更新'}
          </span>

          <div className="flex shrink-0 items-center gap-1.5">
            {updateState.hasUpdate && (
              <button
                type="button"
                onClick={() =>
                  invoke('open_external_url', {
                    url: updateState.downloadUrl || updateState.releaseUrl,
                  }).catch(console.error)
                }
                className="accent-solid-btn flex items-center gap-1 rounded-md px-2.5 py-1 text-[10.5px] font-semibold"
              >
                <ExternalLink className="h-3 w-3" />
                前往下载
              </button>
            )}
            <button
              type="button"
              disabled={updateState.checking}
              onClick={() => checkForUpdates(true).catch(() => {})}
              className="flex items-center gap-1 rounded-md border border-white/15 bg-white/10 px-2.5 py-1 text-[10.5px] text-slate-200 transition hover:bg-white/20 disabled:opacity-60"
            >
              <RefreshCw className={`h-3 w-3 ${updateState.checking ? 'animate-spin' : ''}`} />
              检查更新
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
