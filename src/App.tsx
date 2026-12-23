import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragStartEvent,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import { EyeOff, X } from 'lucide-react';
import {
  DEFAULT_GENERAL_CONFIG,
  DEFAULT_NOTIFICATION_CONFIG,
  DEFAULT_THEME,
  DEFAULT_WEATHER_CONFIG,
  DockStatePayload,
  GeneralConfig,
  NotificationConfig,
  PersistedLayoutState,
  ProjectColorSyncMode,
  ReminderAlertPayload,
  TaskColorMode,
  WeatherConfig,
  WeekStartDay,
  resolveEffectiveTheme,
  resolveScopedProjectColors,
  WidgetInstanceConfig,
  WidgetThemeConfig,
} from './types/widget';
import {
  VIKUNJA_EMPTY_DATE,
  VikunjaTask,
  parseVikunjaDate,
} from './types/vikunja';
import {
  initSyncBridge,
  optimisticCreateTask,
  optimisticDeleteTask,
  optimisticUpdateTask,
  pickDefaultProjectId,
  showSyncToast,
  updateVikunjaProjectColor,
  useSyncStore,
} from './services/syncEngine';
import { initHolidaySubscriptionBridge } from './services/holidaySubscription';
import { initWeatherBridge, refreshWeather, setLiveWeatherConfig } from './services/weatherService';
import { initUpdateBridge } from './services/updateService';
import {
  filterTasksForWidget,
  getTaskFontOpticalStyle,
  getTaskSpanRange,
  getWeekStartDayjs,
  resolveProjectColor,
  resolveTaskBarStyle,
  resolveTaskColor,
} from './utils/calendarGrid';
import { AppearanceModal } from './components/modals/AppearanceModal';
import { AuthModal } from './components/modals/AuthModal';
import { GeneralSettingsModal } from './components/modals/GeneralSettingsModal';
import { NotificationSettingsModal } from './components/modals/NotificationSettingsModal';
import { ReminderPopupWindow } from './components/modals/ReminderPopupWindow';
import { WidgetHeader } from './components/layout/WidgetHeader';
import { HeaderMenuPopover } from './components/layout/HeaderMenuPopover';
import { WeatherPopover } from './components/layout/WeatherPopover';
import { PeriodPickerPopover } from './components/layout/PeriodPickerPopover';
import { QuickAddBar } from './components/layout/QuickAddBar';
import { ProjectFilterPopover } from './components/layout/ProjectFilterPopover';
import { WidgetBackdrop } from './components/layout/WidgetBackdrop';
import { MonthView } from './components/views/MonthView';
import { WeekView } from './components/views/WeekView';
import { TodayView } from './components/views/TodayView';
import {
  TaskEditorTarget,
  TaskPopoverEditor,
} from './components/editor/TaskPopoverEditor';

dayjs.extend(isoWeek);

function parseHexRgb(hex: string): [number, number, number] {
  const cleaned = hex.trim().replace('#', '');
  if (cleaned.length === 6) {
    return [
      parseInt(cleaned.slice(0, 2), 16) || 0,
      parseInt(cleaned.slice(2, 4), 16) || 0,
      parseInt(cleaned.slice(4, 6), 16) || 0,
    ];
  }
  if (cleaned.length === 3) {
    return [
      parseInt(cleaned[0] + cleaned[0], 16) || 0,
      parseInt(cleaned[1] + cleaned[1], 16) || 0,
      parseInt(cleaned[2] + cleaned[2], 16) || 0,
    ];
  }
  return [244, 194, 215];
}

function hexToRgbaString(hex: string, alphaPercent: number): string {
  const [r, g, b] = parseHexRgb(hex);
  const a = Math.max(0, Math.min(1, alphaPercent / 100));
  return `rgba(${r}, ${g}, ${b}, ${a.toFixed(3)})`;
}

const DEFAULT_FONT_STACK =
  "'Segoe UI', 'Microsoft YaHei UI', 'PingFang SC', system-ui, sans-serif";

function buildFontFamilyCss(custom?: string): string {
  const trimmed = (custom || '').trim().replace(/["']/g, '');
  if (!trimmed) return DEFAULT_FONT_STACK;
  return `'${trimmed}', ${DEFAULT_FONT_STACK}`;
}

function getQueryParams(): { windowLabel: string; tab: string } {
  const params = new URLSearchParams(window.location.search);
  let fallbackLabel = 'widget-month-default';
  try {
    fallbackLabel = getCurrentWindow().label || fallbackLabel;
  } catch {
    // ignore
  }
  return {
    windowLabel: params.get('windowLabel') || fallbackLabel,
    tab: params.get('tab') || 'appearance',
  };
}

function shiftIsoDateToTargetDay(rawIso: string, targetDateKey: string): string {
  const parsed = parseVikunjaDate(rawIso);
  if (!parsed) {
    return dayjs(`${targetDateKey}T00:00:00`).toISOString();
  }
  const orig = dayjs(parsed);
  const target = dayjs(targetDateKey);
  return target
    .hour(orig.hour())
    .minute(orig.minute())
    .second(orig.second())
    .toISOString();
}

interface SettingsContextPayload {
  tab: string;
  targetWidgetId?: string | null;
}

interface EditorWindowPayload {
  sourceWidgetId: string;
  mode: 'create' | 'edit';
  task?: VikunjaTask | null;
  initialDateKey?: string | null;
  initialTitle?: string | null;
  defaultProjectId: number;
  anchorRightX: number;
  anchorLeftX: number;
  anchorY: number;
  requestId?: number;
}

type FilterPopoverKind =
  | 'filter'
  | 'menu'
  | 'weather'
  | 'period'
  | 'close_prompt'
  | 'quickadd_project';

interface FilterWindowPayload {
  sourceWidgetId: string;
  kind?: FilterPopoverKind;
  align?: 'left' | 'right';
  anchorLeftX?: number;
  anchorRightX: number;
  anchorBottomY: number;
  anchorTopY: number;
  isCompactHeader?: boolean;
  hasSnappedNeighbor?: boolean;
  anchorDateIso?: string | null;
  widgetCount?: number;
  requestId?: number;
  boundsPrepared?: boolean;
}

interface PeriodActionEvent {
  widgetId: string;
  action: 'select' | 'today';
  dateIso?: string;
}

interface ShowToastEvent {
  widgetId: string;
  message: string;
}

function measurePopoverContentHeight(el: HTMLElement | null): number | null {
  if (!el) return null;
  const raw = Math.max(el.offsetHeight, el.scrollHeight);
  const h = Math.ceil(raw + 4);
  return h >= 44 ? h : null;
}

const AutoSizingPopoverShell: React.FC<{
  resetKey: string;
  requestId: number;
  kind: FilterPopoverKind;
  active: boolean;
  contentRef: React.RefObject<HTMLDivElement | null>;
  extraBottom?: number;
  onExtraBottomApplied?: (appliedExtra: number, requestedExtra: number) => void;
  children: React.ReactNode;
}> = ({
  resetKey,
  requestId,
  kind,
  active,
  contentRef,
  extraBottom = 0,
  onExtraBottomApplied,
  children,
}) => {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [lockedCardHeight, setLockedCardHeight] = useState<number | null>(null);
  const onAppliedRef = useRef(onExtraBottomApplied);
  onAppliedRef.current = onExtraBottomApplied;

  useEffect(() => {
    setLockedCardHeight(null);
  }, [resetKey, active]);

  useLayoutEffect(() => {
    if (!active || extraBottom <= 0) return;
    setLockedCardHeight((prev) => {
      if (prev !== null) return prev;
      return cardRef.current?.offsetHeight || measurePopoverContentHeight(contentRef.current);
    });
  }, [active, extraBottom, contentRef]);

  useEffect(() => {
    if (!active || requestId <= 0) return;
    const el = contentRef.current;
    if (!el) return;
    let cancelled = false;
    let raf = 0;
    let settleRaf = 0;
    const report = () => {
      const h = measurePopoverContentHeight(el);
      if (h !== null) {
        if (extraBottom > 0) {
          setLockedCardHeight((prev) =>
            prev !== null && Math.abs(h - prev) <= 1 ? prev : h,
          );
        }
        invoke<number>('resize_filter_popover', {
          requestId,
          kind,
          height: h,
          extraBottom,
        })
          .then((applied) => {
            if (cancelled) return;
            if (settleRaf) window.cancelAnimationFrame(settleRaf);
            settleRaf = window.requestAnimationFrame(() => {
              if (cancelled) return;
              if (extraBottom <= 0) {
                setLockedCardHeight(null);
              }
              onAppliedRef.current?.(typeof applied === 'number' ? applied : 0, extraBottom);
            });
          })
          .catch(() => {
            if (cancelled) return;
            if (extraBottom <= 0) {
              setLockedCardHeight(null);
            }
            onAppliedRef.current?.(0, extraBottom);
          });
      }
    };
    report();
    const ro = new ResizeObserver(() => {
      if (raf) window.cancelAnimationFrame(raf);
      raf = window.requestAnimationFrame(report);
    });
    ro.observe(el);
    return () => {
      cancelled = true;
      if (raf) window.cancelAnimationFrame(raf);
      if (settleRaf) window.cancelAnimationFrame(settleRaf);
      ro.disconnect();
    };
  }, [resetKey, requestId, kind, active, extraBottom, contentRef]);

  return (
    <div className="h-full w-full">
      <div
        ref={cardRef}
        style={
          lockedCardHeight !== null
            ? { height: `${lockedCardHeight}px`, maxHeight: '100%' }
            : undefined
        }
        className={`widget-glass-popover widget-glass-popover-standalone widget-scroll-hairline w-full overflow-y-auto rounded-xl ${
          lockedCardHeight !== null ? '' : 'h-full'
        }`}
      >
        <div ref={contentRef}>{children}</div>
      </div>
    </div>
  );
};

type FilterPhase = 'hidden' | 'preparing' | 'visible' | 'closing';
type EditorPhase = 'hidden' | 'preparing' | 'visible' | 'closing';

interface FilterPopoverWindowProps {
  filterContext: FilterWindowPayload | null;
  phase: FilterPhase;
  onPhaseChange: (next: FilterPhase) => void;
  widgets: WidgetInstanceConfig[];
  globalTheme: WidgetThemeConfig;
  projects: ReturnType<typeof useSyncStore.getState>['snapshot']['projects'];
  projectColors: Record<string, string>;
  unifiedProjectColors: Record<string, string>;
  weatherConfig: WeatherConfig;
  generalConfig: GeneralConfig;
  weekStartDay: WeekStartDay;
  onUpdateScopedProjectColors: (
    targetWidget: WidgetInstanceConfig | null | undefined,
    mode: TaskColorMode,
    next: Record<string, string>,
  ) => void;
  onUpdateServerProjectColor: (projectId: number, hex: string) => Promise<unknown>;
  onUpdateGeneralConfig: (next: GeneralConfig) => void;
  onUpdateWeatherConfig: (next: WeatherConfig) => void;
  onPreviewWidget: (next: WidgetInstanceConfig) => void;
  onUpdateWidget: (next: WidgetInstanceConfig) => void;
}

const FilterPopoverWindow: React.FC<FilterPopoverWindowProps> = ({
  filterContext,
  phase,
  onPhaseChange,
  widgets,
  globalTheme,
  projects,
  projectColors,
  unifiedProjectColors,
  weatherConfig,
  generalConfig,
  weekStartDay,
  onUpdateScopedProjectColors,
  onUpdateServerProjectColor,
  onUpdateGeneralConfig,
  onUpdateWeatherConfig,
  onPreviewWidget,
  onUpdateWidget,
}) => {
  const contentRef = useRef<HTMLDivElement | null>(null);
  const [weatherExtraBottom, setWeatherExtraBottom] = useState(0);
  const [weatherDropdownReady, setWeatherDropdownReady] = useState(false);
  const filterTargetWidget =
    widgets.find((w) => w.id === filterContext?.sourceWidgetId) || widgets[0] || null;
  const kind: FilterPopoverKind = filterContext?.kind || 'filter';
  const requestId = filterContext?.requestId ?? 0;
  const boundsPrepared = Boolean(filterContext?.boundsPrepared);

  useEffect(() => {
    if (kind !== 'weather' || phase === 'hidden') {
      setWeatherExtraBottom(0);
      setWeatherDropdownReady(false);
    } else {
      setWeatherExtraBottom(0);
      setWeatherDropdownReady(false);
    }
  }, [requestId, kind, phase === 'hidden']);

  useLayoutEffect(() => {
    if (phase !== 'preparing' || !filterTargetWidget || requestId <= 0) {
      return;
    }
    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;
    let raf3 = 0;

    const nextFrame = () =>
      new Promise<void>((resolve) => {
        raf1 = window.requestAnimationFrame(() => resolve());
      });

    const scheduleReveal = () => {
      raf2 = window.requestAnimationFrame(() => {
        if (cancelled) return;
        raf3 = window.requestAnimationFrame(() => {
          if (!cancelled) onPhaseChange('visible');
        });
      });
    };

    const measureHeight = (): number | null => {
      if (kind === 'filter') return null;
      return measurePopoverContentHeight(contentRef.current);
    };

    if (boundsPrepared) {
      const measured = measureHeight();
      invoke<boolean>('commit_filter_popover_ready', {
        requestId,
        height: measured,
      })
        .then(() => {
          if (!cancelled) scheduleReveal();
        })
        .catch(() => {
          if (!cancelled) scheduleReveal();
        });
    } else {
      (async () => {
        await nextFrame();
        if (cancelled) return;
        await invoke('prepare_filter_popover_bounds', { requestId }).catch(() => {});
        if (cancelled) return;
        await new Promise<void>((resolve) => {
          raf2 = window.requestAnimationFrame(() => resolve());
        });
        if (cancelled) return;
        const measured = measureHeight();
        await invoke<boolean>('commit_filter_popover_ready', {
          requestId,
          height: measured,
        }).catch(() => false);
        if (cancelled) return;
        scheduleReveal();
      })();
    }

    return () => {
      cancelled = true;
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
      if (raf3) window.cancelAnimationFrame(raf3);
    };
  }, [requestId, kind, boundsPrepared, Boolean(filterTargetWidget), phase === 'preparing']);

  if (phase === 'hidden' || !filterContext || !filterTargetWidget) {
    return <div className="h-full w-full p-0" />;
  }

  const filterTheme = resolveEffectiveTheme(globalTheme, filterTargetWidget);
  const closePopover = () => {
    invoke('close_filter_popover').catch(console.error);
  };
  const defaultTaskColor = filterTheme.defaultTaskColor || filterTheme.accentColor;
  const filterColorMode: TaskColorMode =
    filterTheme.taskColorMode === 'unified' ? 'unified' : 'project';
  const filterSyncMode: ProjectColorSyncMode =
    generalConfig.projectColorSyncMode === 'two_way' ? 'two_way' : 'one_way';
  const filterProjectColors = resolveScopedProjectColors(
    { projectColors, unifiedProjectColors },
    filterTargetWidget,
    filterColorMode,
    filterSyncMode,
  );
  const resetKey = `${requestId}:${kind}:${filterTargetWidget.id}:${filterContext.anchorDateIso || ''}:${
    filterContext.isCompactHeader ? '1' : '0'
  }:${filterContext.hasSnappedNeighbor ? '1' : '0'}`;

  let content: React.ReactNode;
  if (kind === 'filter') {
    content = (
      <ProjectFilterPopover
        standaloneWindow
        projects={projects}
        projectColors={filterProjectColors}
        defaultTaskColor={defaultTaskColor}
        taskColorMode={filterColorMode}
        projectColorSyncMode={filterSyncMode}
        widget={filterTargetWidget}
        weatherGlobalEnabled={weatherConfig.enabled}
        quickAddOpenDetails={Boolean(generalConfig.quickAddOpenDetails)}
        taskFontSize={filterTheme.taskFontSize || 12}
        onUpdateProjectColors={(next) =>
          onUpdateScopedProjectColors(filterTargetWidget, filterColorMode, next)
        }
        onUpdateServerProjectColor={onUpdateServerProjectColor}
        onToggleQuickAddOpenDetails={(enabled) =>
          onUpdateGeneralConfig({ ...generalConfig, quickAddOpenDetails: enabled })
        }
        onEnsureWeatherFetch={() => {
          if (!weatherConfig.enabled) {
            onUpdateWeatherConfig({ ...weatherConfig, enabled: true });
          } else {
            refreshWeather(weatherConfig, false).catch(() => {});
          }
        }}
        onPreviewWidget={onPreviewWidget}
        onUpdateWidget={onUpdateWidget}
        onClose={closePopover}
      />
    );
  } else if (kind === 'weather') {
    content = (
      <AutoSizingPopoverShell
        resetKey={resetKey}
        requestId={requestId}
        kind={kind}
        active={phase === 'visible'}
        contentRef={contentRef}
        extraBottom={weatherExtraBottom}
        onExtraBottomApplied={(_applied, requested) => {
          setWeatherDropdownReady(requested > 0);
        }}
      >
        <WeatherPopover
          standaloneWindow
          config={weatherConfig}
          onUpdateConfig={onUpdateWeatherConfig}
          onHideWidgetWeather={() => {
            onUpdateWidget({ ...filterTargetWidget, showWeather: false });
          }}
          onSearchExpandChange={(expanded, neededExtra) => {
            if (!expanded) {
              setWeatherDropdownReady(false);
              setWeatherExtraBottom(0);
            } else {
              setWeatherDropdownReady(false);
              setWeatherExtraBottom(neededExtra);
            }
          }}
          searchDropdownReady={weatherDropdownReady}
          onClose={closePopover}
        />
      </AutoSizingPopoverShell>
    );
  } else if (kind === 'menu') {
    content = (
      <AutoSizingPopoverShell
        resetKey={resetKey}
        requestId={requestId}
        kind={kind}
        active={phase === 'visible'}
        contentRef={contentRef}
      >
        <HeaderMenuPopover
          widget={filterTargetWidget}
          isCompactHeader={Boolean(filterContext.isCompactHeader)}
          hasSnappedNeighbor={Boolean(filterContext.hasSnappedNeighbor)}
          onUpdateWidget={onUpdateWidget}
          onTogglePinned={(nextPinned) => {
            onUpdateWidget({ ...filterTargetWidget, pinnedToDesktop: nextPinned });
            emit<ShowToastEvent>('widget:show-toast', {
              widgetId: filterTargetWidget.id,
              message: nextPinned ? '已锁定到桌面' : '已解锁窗口',
            }).catch(() => {});
          }}
          onToggleWidgetEdgeHide={(enabled) => {
            onUpdateWidget({ ...filterTargetWidget, edgeHideEnabled: enabled });
            emit<ShowToastEvent>('widget:show-toast', {
              widgetId: filterTargetWidget.id,
              message: filterTargetWidget.snapGroupId
                ? enabled
                  ? '已同步开启绑定组贴边自动隐藏'
                  : '已同步关闭绑定组贴边自动隐藏'
                : enabled
                  ? '已开启贴边自动隐藏'
                  : '已关闭贴边自动隐藏',
            }).catch(() => {});
          }}
          onToggleSnapBind={() => {
            if (filterTargetWidget.snapGroupId) {
              invoke('unbind_widget_group', { widgetId: filterTargetWidget.id })
                .then(() =>
                  emit<ShowToastEvent>('widget:show-toast', {
                    widgetId: filterTargetWidget.id,
                    message: '已解除视图绑定',
                  }),
                )
                .catch((err) =>
                  emit<ShowToastEvent>('widget:show-toast', {
                    widgetId: filterTargetWidget.id,
                    message: String(err),
                  }),
                );
            } else {
              invoke<string[]>('bind_snapped_widgets', { widgetId: filterTargetWidget.id })
                .then(() =>
                  emit<ShowToastEvent>('widget:show-toast', {
                    widgetId: filterTargetWidget.id,
                    message: '已绑定吸附视图，贴边隐藏将同步',
                  }),
                )
                .catch((err) =>
                  emit<ShowToastEvent>('widget:show-toast', {
                    widgetId: filterTargetWidget.id,
                    message: String(err),
                  }),
                );
            }
          }}
          onCreateWidget={(mode) => {
            invoke('create_widget_window', { viewMode: mode }).catch(console.error);
          }}
          onOpenSettings={(tab) => {
            invoke('open_settings', {
              tab,
              targetWidgetId: filterTargetWidget.id,
            }).catch(console.error);
          }}
          onClose={closePopover}
        />
      </AutoSizingPopoverShell>
    );
  } else if (kind === 'period') {
    const targetAnchor = filterContext.anchorDateIso
      ? new Date(filterContext.anchorDateIso)
      : new Date();
    content = (
      <AutoSizingPopoverShell
        resetKey={resetKey}
        requestId={requestId}
        kind={kind}
        active={phase === 'visible'}
        contentRef={contentRef}
      >
        <PeriodPickerPopover
          standaloneWindow
          viewMode={filterTargetWidget.viewMode}
          anchorDate={targetAnchor}
          weekStartDay={weekStartDay}
          onSelectDate={(nextDate) => {
            emit<PeriodActionEvent>('widget:period-action', {
              widgetId: filterTargetWidget.id,
              action: 'select',
              dateIso: nextDate.toISOString(),
            }).catch(() => {});
          }}
          onGoToday={() => {
            emit<PeriodActionEvent>('widget:period-action', {
              widgetId: filterTargetWidget.id,
              action: 'today',
            }).catch(() => {});
          }}
          onClose={closePopover}
        />
      </AutoSizingPopoverShell>
    );
  } else if (kind === 'close_prompt') {
    content = (
      <AutoSizingPopoverShell
        resetKey={resetKey}
        requestId={requestId}
        kind={kind}
        active={phase === 'visible'}
        contentRef={contentRef}
      >
        <div className="w-full p-1.5 text-xs text-slate-100 select-none">
          <button
            type="button"
            onClick={() => {
              closePopover();
              invoke('hide_widget_window', { widgetId: filterTargetWidget.id }).catch(
                console.error,
              );
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 hover:bg-white/10"
          >
            <EyeOff className="h-3.5 w-3.5 text-slate-300" /> 仅隐藏到托盘
          </button>
          <button
            type="button"
            onClick={() => {
              closePopover();
              invoke('close_widget_window', { widgetId: filterTargetWidget.id }).catch(
                console.error,
              );
            }}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-rose-300 hover:bg-rose-500/20"
          >
            <X className="h-3.5 w-3.5" /> 彻底关闭此浮窗
          </button>
        </div>
      </AutoSizingPopoverShell>
    );
  } else {
    const activeProjects = projects.filter((p) => !p.is_archived);
    const defaultProjId = pickDefaultProjectId(
      projects,
      filterTargetWidget.defaultCreateProjectId ?? null,
    );
    content = (
      <AutoSizingPopoverShell
        resetKey={resetKey}
        requestId={requestId}
        kind={kind}
        active={phase === 'visible'}
        contentRef={contentRef}
      >
        <div className="w-full p-1.5 text-xs text-slate-100 select-none">
          {activeProjects.length === 0 ? (
            <div className="px-2 py-2 text-center text-[11px] text-slate-400">暂无可用项目</div>
          ) : (
            activeProjects.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  onUpdateWidget({
                    ...filterTargetWidget,
                    defaultCreateProjectId: p.id,
                  });
                  closePopover();
                }}
                className={`flex w-full items-center gap-2 rounded border px-2 py-1 text-left hover:bg-white/10 ${
                  p.id === defaultProjId ? 'accent-soft-active' : 'border-transparent'
                }`}
              >
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{
                    backgroundColor:
                      resolveProjectColor(
                        p,
                        filterProjectColors,
                        defaultTaskColor,
                        filterColorMode,
                      ) ||
                      defaultTaskColor ||
                      'var(--widget-accent)',
                  }}
                />
                <span className="truncate">{p.title}</span>
              </button>
            ))
          )}
        </div>
      </AutoSizingPopoverShell>
    );
  }

  const wrapperClass =
    phase === 'visible'
      ? 'h-full w-full origin-center p-0 will-change-[opacity,transform] transition-[opacity,transform] duration-[175ms] ease-out opacity-100 scale-100'
      : phase === 'closing'
        ? 'pointer-events-none h-full w-full origin-center p-0 will-change-[opacity,transform] transition-[opacity,transform] duration-[140ms] ease-in opacity-0 scale-[0.97]'
        : 'pointer-events-none h-full w-full origin-center p-0 transition-none opacity-0 scale-[0.97]';

  return <div className={wrapperClass}>{content}</div>;
};

async function computeLogicalAnchor(el: HTMLElement): Promise<{
  anchorRightX: number;
  anchorLeftX: number;
  anchorY: number;
  requestId?: number;
}> {
  try {
    const win = getCurrentWindow();
    const [pos, scale] = await Promise.all([win.outerPosition(), win.scaleFactor()]);
    const sf = scale || 1;
    const winLeft = pos.x / sf;
    const winTop = pos.y / sf;
    const rect = el.getBoundingClientRect();
    return {
      anchorRightX: winLeft + rect.right,
      anchorLeftX: winLeft + rect.left,
      anchorY: winTop + rect.top,
    };
  } catch {
    return { anchorRightX: 460, anchorLeftX: 300, anchorY: 160 };
  }
}

type SettingsTabId = 'appearance' | 'general' | 'notifications' | 'auth';

function normalizeSettingsTab(raw?: string | null): SettingsTabId {
  if (raw === 'auth') return 'auth';
  if (raw === 'general') return 'general';
  if (raw === 'notifications') return 'notifications';
  return 'appearance';
}

export const App: React.FC = () => {
  const { windowLabel, tab: initialTab } = useMemo(() => getQueryParams(), []);
  const isSettingsWindow = windowLabel === 'vikunja-settings';
  const isEditorWindow = windowLabel === 'vikunja-task-editor';
  const isFilterWindow = windowLabel === 'vikunja-filter-popover';
  const isReminderWindow = windowLabel === 'vikunja-reminder-popup';

  const [layout, setLayout] = useState<PersistedLayoutState>({
    globalTheme: DEFAULT_THEME,
    widgets: [],
    editorWidth: 400,
    editorHeight: 600,
    editorTitleWrap: true,
    weatherConfig: DEFAULT_WEATHER_CONFIG,
    generalConfig: DEFAULT_GENERAL_CONFIG,
    notificationConfig: DEFAULT_NOTIFICATION_CONFIG,
    projectColors: {},
    unifiedProjectColors: {},
  });
  const [settingsTab, setSettingsTab] = useState<SettingsTabId>(() =>
    normalizeSettingsTab(initialTab),
  );
  const [settingsTargetWidgetId, setSettingsTargetWidgetId] = useState<string | null>(null);
  const [highlightProjectColorSyncSeq, setHighlightProjectColorSyncSeq] = useState(0);
  const [filterContext, setFilterContext] = useState<FilterWindowPayload | null>(null);
  const [filterPhase, setFilterPhase] = useState<FilterPhase>('hidden');
  const [filterHideSeq, setFilterHideSeq] = useState<number | null>(null);
  const filterContextRef = useRef<FilterWindowPayload | null>(null);
  filterContextRef.current = filterContext;
  const [editorPhase, setEditorPhase] = useState<EditorPhase>('hidden');
  const [editorRequestId, setEditorRequestId] = useState(0);
  const [editorHideSeq, setEditorHideSeq] = useState<number | null>(null);
  const editorRequestIdRef = useRef(0);
  editorRequestIdRef.current = editorRequestId;
  const [activeReminders, setActiveReminders] = useState<ReminderAlertPayload[]>([]);
  const [reminderCloseSeq, setReminderCloseSeq] = useState<number | null>(null);
  const [dockState, setDockState] = useState<DockStatePayload>({
    widgetId: windowLabel,
    edge: null,
    collapsed: false,
  });
  const [suppressDockTransition, setSuppressDockTransition] = useState(false);

  useEffect(() => {
    setSuppressDockTransition(true);
    const timer = window.setTimeout(() => setSuppressDockTransition(false), 260);
    return () => window.clearTimeout(timer);
  }, [dockState.collapsed]);

  const [anchorDate, setAnchorDate] = useState<Date>(() => new Date());
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);
  const [editorTarget, setEditorTarget] = useState<TaskEditorTarget | null>(null);
  const [draggingTask, setDraggingTask] = useState<VikunjaTask | null>(null);
  const [draggingSize, setDraggingSize] = useState<{ width: number; height: number } | null>(null);

  const snapshot = useSyncStore((s) => s.snapshot);
  const authMeta = useSyncStore((s) => s.authMeta);
  const toastMessage = useSyncStore((s) => s.toastMessage);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 6 },
    }),
  );

  const weatherConfig = useMemo(
    () => layout.weatherConfig || DEFAULT_WEATHER_CONFIG,
    [layout.weatherConfig],
  );
  const generalConfig = useMemo(
    () => layout.generalConfig || DEFAULT_GENERAL_CONFIG,
    [layout.generalConfig],
  );
  const notificationConfig = useMemo(
    () => layout.notificationConfig || DEFAULT_NOTIFICATION_CONFIG,
    [layout.notificationConfig],
  );
  const projectColors = useMemo(
    () => layout.projectColors || {},
    [layout.projectColors],
  );
  const unifiedProjectColors = useMemo(
    () => layout.unifiedProjectColors || {},
    [layout.unifiedProjectColors],
  );
  const projectColorSyncMode: ProjectColorSyncMode =
    generalConfig.projectColorSyncMode === 'two_way' ? 'two_way' : 'one_way';
  const editorWidth = layout.editorWidth ?? 400;
  const editorHeight = layout.editorHeight ?? 600;
  const editorTitleWrap = layout.editorTitleWrap ?? true;

  useEffect(() => {
    let cleanupSync: (() => void) | undefined;
    let cleanupHoliday: (() => void) | undefined;
    let cleanupWeather: (() => void) | undefined;
    let cleanupUpdate: (() => void) | undefined;
    const isAuxPopoverWindow = isEditorWindow || isFilterWindow || isReminderWindow;
    const isWidgetWindow = !isSettingsWindow && !isAuxPopoverWindow;

    initSyncBridge(windowLabel, { isAuxWindow: isAuxPopoverWindow })
      .then((fn): Promise<[(() => void) | undefined, (() => void) | undefined, (() => void) | undefined]> => {
        cleanupSync = fn;
        if (isEditorWindow || isReminderWindow) {
          return Promise.resolve([undefined, undefined, undefined]);
        }
        if (isFilterWindow) {
          return Promise.all([
            Promise.resolve(undefined),
            initWeatherBridge(false),
            Promise.resolve(undefined),
          ]);
        }
        const leader = useSyncStore.getState().isLeader;
        return Promise.all([
          initHolidaySubscriptionBridge(leader),
          initWeatherBridge(leader),
          initUpdateBridge(leader),
        ]);
      })
      .then(([hFn, wFn, uFn]) => {
        cleanupHoliday = hFn;
        cleanupWeather = wFn;
        cleanupUpdate = uFn;
      })
      .catch(console.error);

    const layoutPromise = invoke<PersistedLayoutState>('get_layout_state');
    const dockPromise = isWidgetWindow
      ? invoke<DockStatePayload>('get_widget_dock_state', { widgetId: windowLabel }).catch(() => null)
      : Promise.resolve(null);

    Promise.all([layoutPromise, dockPromise])
      .then(([data, initialDock]) => {
        if (initialDock && initialDock.widgetId === windowLabel) {
          setDockState(initialDock);
        }
        setLayout(data);
        if (!isEditorWindow && !isReminderWindow && data?.weatherConfig) {
          setLiveWeatherConfig(data.weatherConfig);
        }
      })
      .catch(console.error);

    if (isSettingsWindow) {
      invoke<SettingsContextPayload>('get_settings_context')
        .then((ctx) => {
          setSettingsTab(normalizeSettingsTab(ctx.tab));
          setSettingsTargetWidgetId(ctx.targetWidgetId ?? null);
        })
        .catch(console.error);
    }

    if (isEditorWindow) {
      invoke<EditorWindowPayload | null>('get_editor_context')
        .then((ctx) => {
          if (!ctx) return;
          setEditorHideSeq(null);
          setEditorRequestId(ctx.requestId || 0);
          setEditorPhase('preparing');
          setEditorTarget({
            mode: ctx.mode,
            task: ctx.task || undefined,
            initialDateKey: ctx.initialDateKey || undefined,
            initialTitle: ctx.initialTitle || undefined,
            defaultProjectId: ctx.defaultProjectId,
            anchorEl: null,
          });
        })
        .catch(console.error);
    }

    if (isFilterWindow) {
      invoke<FilterWindowPayload | null>('get_filter_context')
        .then((ctx) => {
          if (ctx) {
            setFilterHideSeq(null);
            setFilterPhase('preparing');
            setFilterContext(ctx);
          }
        })
        .catch(console.error);
    }

    if (isReminderWindow) {
      invoke<ReminderAlertPayload[]>('get_active_reminders')
        .then((list) => {
          if (Array.isArray(list)) setActiveReminders(list);
        })
        .catch(console.error);
    }

    const unlistenLayout = listen<PersistedLayoutState>('widget:layout-updated', (event) => {
      setLayout(event.payload);
      if (!isEditorWindow && !isReminderWindow && event.payload?.weatherConfig) {
        setLiveWeatherConfig(event.payload.weatherConfig);
      }
    });
    const unlistenDock = isWidgetWindow
      ? listen<DockStatePayload>('widget:dock-state', (event) => {
          if (event.payload.widgetId === windowLabel) {
            setDockState(event.payload);
          }
        })
      : null;
    const unlistenPeriodAction = isWidgetWindow
      ? listen<PeriodActionEvent>('widget:period-action', (event) => {
          if (event.payload.widgetId !== windowLabel) return;
          if (event.payload.action === 'today') {
            setAnchorDate(new Date());
            setSelectedDateKey(null);
          } else if (event.payload.action === 'select' && event.payload.dateIso) {
            setAnchorDate(new Date(event.payload.dateIso));
            setSelectedDateKey(null);
          }
        })
      : null;
    const unlistenToastEvent = isWidgetWindow
      ? listen<ShowToastEvent>('widget:show-toast', (event) => {
          if (event.payload.widgetId === windowLabel && event.payload.message) {
            showSyncToast(event.payload.message);
          }
        })
      : null;
    const unlistenEditor = listen<EditorWindowPayload>('editor:open-target', (event) => {
      if (!isEditorWindow) return;
      const ctx = event.payload;
      setEditorHideSeq(null);
      setEditorRequestId(ctx.requestId || 0);
      setEditorPhase('preparing');
      setEditorTarget({
        mode: ctx.mode,
        task: ctx.task || undefined,
        initialDateKey: ctx.initialDateKey || undefined,
        initialTitle: ctx.initialTitle || undefined,
        defaultProjectId: ctx.defaultProjectId,
        anchorEl: null,
      });
    });
    const unlistenEditorHide = isEditorWindow
      ? listen<number>('editor:begin-hide', (event) => {
          setEditorHideSeq(event.payload);
          setEditorPhase('closing');
        })
      : null;
    const unlistenEditorForceShow = isEditorWindow
      ? listen<number>('editor:force-show', (event) => {
          if (editorRequestIdRef.current === event.payload) {
            setEditorPhase('visible');
          }
        })
      : null;
    const unlistenFilter = listen<FilterWindowPayload>('filter:open-target', (event) => {
      if (!isFilterWindow) return;
      setFilterHideSeq(null);
      setFilterPhase('preparing');
      setFilterContext(event.payload);
    });
    const unlistenFilterBeginHide = isFilterWindow
      ? listen<number>('filter:begin-hide', (event) => {
          setFilterHideSeq(event.payload);
          setFilterPhase('closing');
        })
      : null;
    const unlistenFilterForceShow = isFilterWindow
      ? listen<number>('filter:force-show', (event) => {
          if (filterContextRef.current?.requestId === event.payload) {
            setFilterPhase('visible');
          }
        })
      : null;
    const unlistenReminder = isReminderWindow
      ? listen<ReminderAlertPayload[]>('reminder:alerts-updated', (event) => {
          if (Array.isArray(event.payload)) {
            setReminderCloseSeq(null);
            setActiveReminders(event.payload);
          }
        })
      : null;
    const unlistenReminderClose = isReminderWindow
      ? listen<number>('reminder:begin-close', (event) => {
          setReminderCloseSeq(event.payload);
        })
      : null;
    const unlistenTab = listen<SettingsContextPayload | string>(
      'settings:switch-tab',
      (event) => {
        if (typeof event.payload === 'string') {
          setSettingsTab(normalizeSettingsTab(event.payload));
        } else {
          setSettingsTab(normalizeSettingsTab(event.payload.tab));
          if (event.payload.targetWidgetId !== undefined) {
            setSettingsTargetWidgetId(event.payload.targetWidgetId ?? null);
          }
        }
      },
    );

    return () => {
      cleanupSync?.();
      cleanupHoliday?.();
      cleanupWeather?.();
      cleanupUpdate?.();
      unlistenLayout.then((fn) => fn());
      unlistenDock?.then((fn) => fn());
      unlistenPeriodAction?.then((fn) => fn());
      unlistenToastEvent?.then((fn) => fn());
      unlistenEditor.then((fn) => fn());
      unlistenEditorHide?.then((fn) => fn());
      unlistenEditorForceShow?.then((fn) => fn());
      unlistenFilter.then((fn) => fn());
      unlistenFilterBeginHide?.then((fn) => fn());
      unlistenFilterForceShow?.then((fn) => fn());
      unlistenReminder?.then((fn) => fn());
      unlistenReminderClose?.then((fn) => fn());
      unlistenTab.then((fn) => fn());
    };
  }, [isSettingsWindow, isEditorWindow, isFilterWindow, isReminderWindow, windowLabel]);

  const currentWidget = useMemo(
    () => layout.widgets.find((w) => w.id === windowLabel) || null,
    [layout.widgets, windowLabel],
  );

  const effectiveTheme = useMemo(
    () => resolveEffectiveTheme(layout.globalTheme, currentWidget),
    [layout.globalTheme, currentWidget],
  );

  useEffect(() => {
    const root = document.documentElement;
    const scale = (effectiveTheme.fontScale || 100) / 100;
    root.style.fontSize =
      isSettingsWindow || isEditorWindow || isFilterWindow || isReminderWindow
        ? '16px'
        : `${(16 * scale).toFixed(2)}px`;
    root.style.setProperty('--widget-font-scale', String(scale));
    root.style.setProperty('--widget-date-font-size', `${effectiveTheme.dateFontSize || 12}px`);
    root.style.setProperty('--widget-task-font-size', `${effectiveTheme.taskFontSize || 12}px`);
    const calendarFontCss = buildFontFamilyCss(effectiveTheme.calendarFontFamily);
    const taskFontCss = (effectiveTheme.taskFontFamily || '').trim()
      ? buildFontFamilyCss(effectiveTheme.taskFontFamily)
      : calendarFontCss;
    root.style.setProperty('--widget-calendar-font', calendarFontCss);
    root.style.setProperty('--widget-task-font', taskFontCss);
    root.style.setProperty('--widget-text-color', effectiveTheme.textColor);
    root.style.setProperty(
      '--widget-text-shadow',
      effectiveTheme.textShadow ? '0 1px 3px rgba(0,0,0,0.78)' : 'none',
    );
    root.style.setProperty(
      '--widget-grid-border',
      hexToRgbaString(effectiveTheme.textColor, effectiveTheme.gridLineOpacity),
    );

    // 休 / 班 标签背景色与自适应对比度文字颜色
    const restBg = effectiveTheme.restBadgeColor || '#F8FAFC';
    const [rr, rg, rb] = parseHexRgb(restBg);
    const restLuma = 0.2126 * rr + 0.7152 * rg + 0.0722 * rb;
    root.style.setProperty('--widget-rest-bg', restBg);
    root.style.setProperty('--widget-rest-fg', restLuma > 145 ? '#1e293b' : '#ffffff');

    const workBg = effectiveTheme.workBadgeColor || '#FCD34D';
    const [wr, wg, wb] = parseHexRgb(workBg);
    const workLuma = 0.2126 * wr + 0.7152 * wg + 0.0722 * wb;
    root.style.setProperty('--widget-work-bg', workBg);
    root.style.setProperty('--widget-work-fg', workLuma > 145 ? '#0f172a' : '#ffffff');

    // 动态计算全局主题强调色派生变量（同步按钮、徽标、节气文字、项目圆点）
    const accentTheme =
      isSettingsWindow || isEditorWindow || isFilterWindow || isReminderWindow
        ? layout.globalTheme
        : effectiveTheme;
    const [ar, ag, ab] = parseHexRgb(accentTheme.accentColor || '#F4C2D7');
    const luma = 0.2126 * ar + 0.7152 * ag + 0.0722 * ab;
    root.style.setProperty('--widget-accent', accentTheme.accentColor || '#F4C2D7');
    root.style.setProperty('--widget-accent-fg', luma > 145 ? '#0f172a' : '#ffffff');
    root.style.setProperty('--widget-accent-soft', `rgba(${ar}, ${ag}, ${ab}, 0.20)`);
    root.style.setProperty('--widget-accent-medium', `rgba(${ar}, ${ag}, ${ab}, 0.34)`);
    root.style.setProperty('--widget-accent-dock', `rgba(${ar}, ${ag}, ${ab}, 0.46)`);
    root.style.setProperty('--widget-accent-border', `rgba(${ar}, ${ag}, ${ab}, 0.78)`);
    root.style.setProperty('--widget-accent-text', accentTheme.accentColor || '#F4C2D7');

    const bgRgba = hexToRgbaString(effectiveTheme.tintColor, effectiveTheme.tintOpacity);
    root.style.setProperty('--widget-bg-rgba', bgRgba);
  }, [
    effectiveTheme.fontScale,
    effectiveTheme.dateFontSize,
    effectiveTheme.taskFontSize,
    effectiveTheme.calendarFontFamily,
    effectiveTheme.taskFontFamily,
    effectiveTheme.textColor,
    effectiveTheme.textShadow,
    effectiveTheme.gridLineOpacity,
    effectiveTheme.restBadgeColor,
    effectiveTheme.workBadgeColor,
    effectiveTheme.tintColor,
    effectiveTheme.tintOpacity,
    effectiveTheme.accentColor,
    layout.globalTheme.accentColor,
    isSettingsWindow,
    isEditorWindow,
    isFilterWindow,
    isReminderWindow,
  ]);

  const filteredTasks = useMemo(() => {
    if (!currentWidget) return snapshot.tasks;
    return filterTasksForWidget(
      snapshot.tasks,
      currentWidget.selectedProjectIds,
      currentWidget.showCompleted,
    );
  }, [snapshot.tasks, currentWidget]);

  const weekStartDay: WeekStartDay =
    generalConfig.weekStartDay === 'sunday' ? 'sunday' : 'monday';
  const monthWeekStartDay: WeekStartDay =
    generalConfig.monthWeekStartDay === 'sunday' ? 'sunday' : 'monday';

  const periodTitle = useMemo(() => {
    const d = dayjs(anchorDate);
    if (currentWidget?.viewMode === 'week') {
      const start = getWeekStartDayjs(d, weekStartDay);
      const end = start.add(6, 'day');
      const weekNum = start.add(4, 'day').isoWeek();
      return `${d.format('YYYY年 M月')} · 第${weekNum}周 (${start.format('MM.DD')} - ${end.format('MM.DD')})`;
    }
    if (currentWidget?.viewMode === 'today') {
      const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
      const isViewingToday = d.isSame(dayjs(), 'day');
      const dateStr = d.year() === dayjs().year() ? d.format('M月D日') : d.format('YYYY年M月D日');
      return `${isViewingToday ? '今日待办' : '待办'} · ${dateStr} ${weekdays[d.day()]}`;
    }
    return d.format('YYYY年 M月');
  }, [anchorDate, currentWidget?.viewMode, weekStartDay]);

  const handleStepPeriod = (delta: -1 | 1) => {
    if (currentWidget?.viewMode === 'today') return;
    setAnchorDate((prev) => {
      const d = dayjs(prev);
      if (currentWidget?.viewMode === 'week') {
        return d.add(delta * 7, 'day').toDate();
      }
      return d.startOf('month').add(delta, 'month').toDate();
    });
    setSelectedDateKey(null);
  };

  const handlePreviewGlobalTheme = (theme: WidgetThemeConfig) => {
    invoke('preview_global_theme', { theme }).catch(console.error);
  };

  const handleUpdateGlobalTheme = (theme: WidgetThemeConfig) => {
    invoke('update_global_theme', { theme }).catch(console.error);
  };

  const handlePreviewWidget = (next: WidgetInstanceConfig) => {
    invoke('preview_widget_config', { config: next }).catch(console.error);
  };

  const handleUpdateWidget = (next: WidgetInstanceConfig) => {
    invoke('update_widget_config', { config: next }).catch(console.error);
  };

  const handleQuickCreate = (title: string, projectId: number) => {
    const targetDay =
      currentWidget?.viewMode === 'today'
        ? dayjs(anchorDate).format('YYYY-MM-DD')
        : selectedDateKey || dayjs().format('YYYY-MM-DD');
    const dueTime =
      generalConfig.defaultDueTime &&
      generalConfig.defaultDueTime !== '23:59' &&
      generalConfig.defaultDueTime !== '00:00'
        ? generalConfig.defaultDueTime
        : '00:00';
    const dueIso = dayjs(`${targetDay}T${dueTime}:00`).toISOString();
    const defaultOffsets = layout.defaultReminderOffsets || [];
    const reminders = defaultOffsets.map((period) => ({
      reminder: VIKUNJA_EMPTY_DATE,
      relative_period: period,
      relative_to: 'due_date' as const,
    }));
    optimisticCreateTask(projectId, {
      title,
      due_date: dueIso,
      reminders,
      priority: generalConfig.defaultPriority || 0,
    }).catch(console.error);
  };

  const handleSaveDefaultReminders = (offsets: number[]) => {
    invoke('update_default_reminders', { offsets })
      .then(() => showSyncToast('已更新新建事项默认提醒'))
      .catch(console.error);
  };

  const handleUpdateEditorPrefs = (prefs: {
    editorWidth: number;
    editorHeight: number;
    editorTitleWrap: boolean;
  }) => {
    setLayout((prev) => ({
      ...prev,
      editorWidth: prefs.editorWidth,
      editorHeight: prefs.editorHeight,
      editorTitleWrap: prefs.editorTitleWrap,
    }));
    invoke('update_editor_preferences', prefs).catch(console.error);
  };

  const handleUpdateWeatherConfig = (next: WeatherConfig) => {
    setLayout((prev) => ({ ...prev, weatherConfig: next }));
    invoke('update_weather_config', { weatherConfig: next })
      .then(() => {
        if (next.enabled) {
          refreshWeather(next, false).catch(() => {});
        }
      })
      .catch(console.error);
  };

  const handleUpdateGeneralConfig = (next: GeneralConfig) => {
    setLayout((prev) => ({ ...prev, generalConfig: next }));
    invoke('update_general_config', { generalConfig: next }).catch(console.error);
  };

  const handleUpdateNotificationConfig = (next: NotificationConfig) => {
    setLayout((prev) => ({ ...prev, notificationConfig: next }));
    invoke('update_notification_config', { notificationConfig: next }).catch(console.error);
  };

  const handleUpdateProjectColors = (next: Record<string, string>) => {
    setLayout((prev) => ({ ...prev, projectColors: next }));
    invoke('update_project_colors', { projectColors: next }).catch(console.error);
  };

  const handleUpdateUnifiedProjectColors = (next: Record<string, string>) => {
    setLayout((prev) => ({ ...prev, unifiedProjectColors: next }));
    invoke('update_unified_project_colors', { unifiedProjectColors: next }).catch(console.error);
  };

  const handleUpdateScopedProjectColors = (
    targetWidget: WidgetInstanceConfig | null | undefined,
    mode: TaskColorMode,
    next: Record<string, string>,
  ) => {
    if (targetWidget && !targetWidget.useGlobalTheme) {
      handleUpdateWidget(
        mode === 'unified'
          ? { ...targetWidget, customUnifiedProjectColors: next }
          : { ...targetWidget, customProjectColors: next },
      );
      return;
    }
    if (mode === 'unified') {
      handleUpdateUnifiedProjectColors(next);
    } else {
      handleUpdateProjectColors(next);
    }
  };

  const handleToggleWidgetEdgeHide = (enabled: boolean) => {
    if (currentWidget) {
      handleUpdateWidget({ ...currentWidget, edgeHideEnabled: enabled });
    }
    if (currentWidget?.snapGroupId) {
      showSyncToast(enabled ? '已同步开启绑定组贴边自动隐藏' : '已同步关闭绑定组贴边自动隐藏');
    } else {
      showSyncToast(enabled ? '已开启贴边自动隐藏' : '已关闭贴边自动隐藏');
    }
  };

  const handleToggleWidgetPinned = (nextPinned: boolean) => {
    if (!currentWidget) return;
    handleUpdateWidget({ ...currentWidget, pinnedToDesktop: nextPinned });
    showSyncToast(nextPinned ? '已锁定到桌面' : '已解锁窗口');
  };

  const isBound = Boolean(currentWidget?.snapGroupId);
  const hasSnappedNeighbor = useMemo(() => {
    if (!currentWidget) return false;
    const gap = generalConfig.magneticSnapGap ?? 6;
    const tol = Math.max(gap + 14, 18);
    const a = currentWidget.bounds;
    const aRight = a.x + a.width;
    const aBottom = a.y + a.height;
    return layout.widgets.some((other) => {
      if (other.id === currentWidget.id || !other.visible) return false;
      const b = other.bounds;
      const bRight = b.x + b.width;
      const bBottom = b.y + b.height;
      const vOverlap = Math.min(aBottom, bBottom) - Math.max(a.y, b.y);
      const hOverlap = Math.min(aRight, bRight) - Math.max(a.x, b.x);
      const horizTouch =
        (Math.abs(aRight - b.x) <= tol || Math.abs(bRight - a.x) <= tol) && vOverlap >= 24;
      const vertTouch =
        (Math.abs(aBottom - b.y) <= tol || Math.abs(bBottom - a.y) <= tol) && hOverlap >= 24;
      return horizTouch || vertTouch;
    });
  }, [currentWidget, layout.widgets, generalConfig.magneticSnapGap]);

  const handleToggleSnapBind = () => {
    if (!currentWidget) return;
    if (currentWidget.snapGroupId) {
      invoke('unbind_widget_group', { widgetId: windowLabel })
        .then(() => showSyncToast('已解除视图绑定'))
        .catch((err) => showSyncToast(String(err)));
    } else {
      invoke<string[]>('bind_snapped_widgets', { widgetId: windowLabel })
        .then(() => showSyncToast('已绑定吸附视图，贴边隐藏将同步'))
        .catch((err) => showSyncToast(String(err)));
    }
  };

  useEffect(() => {
    if (isSettingsWindow || isEditorWindow || isFilterWindow || isReminderWindow) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && selectedDateKey !== null) {
        setSelectedDateKey(null);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSettingsWindow, isEditorWindow, isFilterWindow, isReminderWindow, selectedDateKey]);

  const handleExpandCreate = async (
    draftTitle: string,
    projectId: number,
    anchorEl: HTMLElement,
  ) => {
    if (!authMeta.loggedIn) {
      invoke('open_settings', { tab: 'auth' }).catch(console.error);
      return;
    }
    const targetDate =
      currentWidget?.viewMode === 'today'
        ? dayjs(anchorDate).format('YYYY-MM-DD')
        : selectedDateKey || dayjs().format('YYYY-MM-DD');
    const anchor = await computeLogicalAnchor(anchorEl);
    invoke('open_task_editor', {
      payload: {
        sourceWidgetId: windowLabel,
        mode: 'create',
        task: null,
        initialDateKey: targetDate,
        initialTitle: draftTitle,
        defaultProjectId: projectId,
        ...anchor,
      },
    }).catch(console.error);
  };

  const handleResizeTaskSpan = (
    task: VikunjaTask,
    startDateKey: string,
    endDateKey: string,
  ) => {
    if (startDateKey === endDateKey) {
      const nextDue = shiftIsoDateToTargetDay(task.due_date, endDateKey);
      optimisticUpdateTask(task.id, {
        start_date: VIKUNJA_EMPTY_DATE,
        end_date: VIKUNJA_EMPTY_DATE,
        due_date: nextDue,
      }).catch(console.error);
      showSyncToast(`已设为单日事项 (${dayjs(endDateKey).format('MM-DD')})`);
      return;
    }

    const sDate = parseVikunjaDate(task.start_date);
    const startIso = sDate
      ? shiftIsoDateToTargetDay(task.start_date, startDateKey)
      : dayjs(`${startDateKey}T00:00:00`).toISOString();
    const endIso = dayjs(`${endDateKey}T23:59:00`).toISOString();
    const nextDue = shiftIsoDateToTargetDay(task.due_date, endDateKey);

    optimisticUpdateTask(task.id, {
      start_date: startIso,
      end_date: endIso,
      due_date: nextDue,
    }).catch(console.error);
    showSyncToast(
      `已调整日程周期：${dayjs(startDateKey).format('MM.DD')} ~ ${dayjs(endDateKey).format('MM.DD')}`,
    );
  };

  const handleToggleDone = (task: VikunjaTask) => {
    optimisticUpdateTask(task.id, { done: !task.done }).catch(console.error);
  };

  const handleDeferTomorrow = (task: VikunjaTask) => {
    const tomorrowKey = dayjs().add(1, 'day').format('YYYY-MM-DD');
    const nextDue = shiftIsoDateToTargetDay(task.due_date, tomorrowKey);
    optimisticUpdateTask(task.id, { due_date: nextDue }).catch(console.error);
    showSyncToast(`已推迟至明天 (${dayjs(tomorrowKey).format('MM-DD')})`);
  };

  const handleOpenCreateEditor = async (dateKey: string, el: HTMLElement) => {
    if (!authMeta.loggedIn) {
      invoke('open_settings', { tab: 'auth' }).catch(console.error);
      return;
    }
    const pid = pickDefaultProjectId(
      snapshot.projects,
      currentWidget?.defaultCreateProjectId ?? null,
    );
    if (!pid) {
      showSyncToast('当前账号暂无可用项目，请先在 Vikunja 中创建至少一个项目');
      return;
    }
    setSelectedDateKey(dateKey);
    const anchor = await computeLogicalAnchor(el);
    invoke('open_task_editor', {
      payload: {
        sourceWidgetId: windowLabel,
        mode: 'create',
        task: null,
        initialDateKey: dateKey,
        initialTitle: null,
        defaultProjectId: pid,
        ...anchor,
      },
    }).catch(console.error);
  };

  const handleOpenEditEditor = async (task: VikunjaTask, el: HTMLElement) => {
    const anchor = await computeLogicalAnchor(el);
    invoke('open_task_editor', {
      payload: {
        sourceWidgetId: windowLabel,
        mode: 'edit',
        task,
        initialDateKey: null,
        initialTitle: null,
        defaultProjectId: task.project_id,
        ...anchor,
      },
    }).catch(console.error);
  };

  const handleDragStart = (event: DragStartEvent) => {
    const task = event.active.data.current?.task as VikunjaTask | undefined;
    if (task) setDraggingTask(task);
    const init = event.active.rect.current.initial;
    if (init && init.height > 0) {
      setDraggingSize({ width: init.width, height: init.height });
    } else {
      setDraggingSize(null);
    }
  };

  const handleDragEnd = (event: DragEndEvent) => {
    setDraggingTask(null);
    setDraggingSize(null);
    const { active, over } = event;
    if (!over) return;
    const targetDateKey = over.data.current?.dateKey as string | undefined;
    const task = active.data.current?.task as VikunjaTask | undefined;
    if (!targetDateKey || !task) return;

    const span = getTaskSpanRange(task);
    if (span.isMultiDay && span.startDay && span.endDay) {
      const deltaDays = dayjs(targetDateKey).startOf('day').diff(span.startDay, 'day');
      if (deltaDays === 0) return;

      const sDate = parseVikunjaDate(task.start_date);
      const eDate = parseVikunjaDate(task.end_date);
      const dDate = parseVikunjaDate(task.due_date);

      const patch: Partial<VikunjaTask> = {};
      if (sDate) patch.start_date = dayjs(sDate).add(deltaDays, 'day').toISOString();
      if (eDate) patch.end_date = dayjs(eDate).add(deltaDays, 'day').toISOString();
      if (dDate) patch.due_date = dayjs(dDate).add(deltaDays, 'day').toISOString();

      optimisticUpdateTask(task.id, patch).catch(console.error);
      showSyncToast(`已调整跨天日程至 ${dayjs(targetDateKey).format('MM-DD')}`);
      return;
    }

    if (span.anchorDay && span.anchorDay.format('YYYY-MM-DD') === targetDateKey) {
      return;
    }
    const nextDue = shiftIsoDateToTargetDay(task.due_date, targetDateKey);
    optimisticUpdateTask(task.id, { due_date: nextDue }).catch(console.error);
    showSyncToast(`已改期至 ${dayjs(targetDateKey).format('MM-DD')}`);
  };

  useEffect(() => {
    if (!isFilterWindow || filterPhase !== 'closing' || filterHideSeq === null) {
      return;
    }
    const hideSeq = filterHideSeq;
    let rafId = 0;
    const timer = window.setTimeout(() => {
      setFilterPhase('hidden');
      setFilterContext(null);
      setFilterHideSeq(null);
      rafId = window.requestAnimationFrame(() => {
        invoke('finalize_filter_popover_hide', { hideSeq }).catch(() => {});
      });
    }, 150);
    return () => {
      window.clearTimeout(timer);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isFilterWindow, filterPhase, filterHideSeq]);

  useLayoutEffect(() => {
    if (!isEditorWindow || editorPhase !== 'preparing' || !editorTarget) {
      return;
    }
    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;
    const scheduleReveal = () => {
      raf1 = window.requestAnimationFrame(() => {
        if (cancelled) return;
        raf2 = window.requestAnimationFrame(() => {
          if (!cancelled) setEditorPhase('visible');
        });
      });
    };
    invoke('commit_task_editor_ready', { requestId: editorRequestId })
      .then(() => {
        if (!cancelled) scheduleReveal();
      })
      .catch(() => {
        if (!cancelled) scheduleReveal();
      });
    return () => {
      cancelled = true;
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [isEditorWindow, editorPhase, editorRequestId, Boolean(editorTarget)]);

  useEffect(() => {
    if (!isEditorWindow || editorPhase !== 'closing' || editorHideSeq === null) {
      return;
    }
    const hideSeq = editorHideSeq;
    let rafId = 0;
    const timer = window.setTimeout(() => {
      setEditorPhase('hidden');
      setEditorHideSeq(null);
      rafId = window.requestAnimationFrame(() => {
        invoke('finalize_task_editor_hide', { hideSeq }).catch(() => {});
      });
    }, 155);
    return () => {
      window.clearTimeout(timer);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [isEditorWindow, editorPhase, editorHideSeq]);

  if (isEditorWindow) {
    if (editorPhase === 'hidden' || !editorTarget) {
      return <div className="h-full w-full p-0" />;
    }
    const editorMotionClass =
      editorPhase === 'visible'
        ? 'h-full w-full origin-center p-0 will-change-[opacity,transform] transition-[opacity,transform] duration-[180ms] ease-out opacity-100 scale-100'
        : editorPhase === 'closing'
          ? 'pointer-events-none h-full w-full origin-center p-0 will-change-[opacity,transform] transition-[opacity,transform] duration-[145ms] ease-in opacity-0 scale-[0.97]'
          : 'pointer-events-none h-full w-full origin-center p-0 transition-none opacity-0 scale-[0.97]';
    return (
      <div className={editorMotionClass}>
        <TaskPopoverEditor
          standaloneWindow
          target={editorTarget}
          projects={snapshot.projects}
          labels={snapshot.labels}
          defaultReminderOffsets={layout.defaultReminderOffsets || []}
          defaultDueTime={generalConfig.defaultDueTime}
          defaultPriority={generalConfig.defaultPriority}
          editorWidth={editorWidth}
          editorHeight={editorHeight}
          editorTitleWrap={editorTitleWrap}
          onUpdateEditorPrefs={handleUpdateEditorPrefs}
          onSaveDefaultReminders={handleSaveDefaultReminders}
          onClose={() => {
            invoke('close_task_editor').catch(console.error);
          }}
          onSaveCreate={(pid, payload, labelIds) => {
            optimisticCreateTask(pid, payload, labelIds).catch(console.error);
          }}
          onSaveUpdate={(tid, patch, labelIds) => {
            optimisticUpdateTask(tid, patch, labelIds).catch(console.error);
          }}
          onDelete={(tid) => {
            optimisticDeleteTask(tid).catch(console.error);
          }}
        />
      </div>
    );
  }

  useEffect(() => {
    if (!isFilterWindow) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        invoke('close_filter_popover').catch(console.error);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isFilterWindow]);

  if (isFilterWindow) {
    return (
      <FilterPopoverWindow
        filterContext={filterContext}
        phase={filterPhase}
        onPhaseChange={setFilterPhase}
        widgets={layout.widgets}
        globalTheme={layout.globalTheme}
        projects={snapshot.projects}
        projectColors={projectColors}
        unifiedProjectColors={unifiedProjectColors}
        weatherConfig={weatherConfig}
        generalConfig={generalConfig}
        weekStartDay={weekStartDay}
        onUpdateScopedProjectColors={handleUpdateScopedProjectColors}
        onUpdateServerProjectColor={updateVikunjaProjectColor}
        onUpdateGeneralConfig={handleUpdateGeneralConfig}
        onUpdateWeatherConfig={handleUpdateWeatherConfig}
        onPreviewWidget={handlePreviewWidget}
        onUpdateWidget={handleUpdateWidget}
      />
    );
  }

  if (isReminderWindow) {
    const reminderColorMode: TaskColorMode =
      layout.globalTheme.taskColorMode === 'unified' ? 'unified' : 'project';
    const reminderProjectColors = resolveScopedProjectColors(
      { projectColors, unifiedProjectColors },
      null,
      reminderColorMode,
      projectColorSyncMode,
    );
    return (
      <div className="h-full w-full p-0">
        <ReminderPopupWindow
          alerts={activeReminders}
          closingSeq={reminderCloseSeq}
          onFinalizeClose={(closeSeq) => {
            invoke('finalize_reminder_popup_close', { closeSeq }).catch(() => {});
          }}
          notificationConfig={notificationConfig}
          tasks={snapshot.tasks}
          projects={snapshot.projects}
          projectColors={reminderProjectColors}
          defaultTaskColor={layout.globalTheme.defaultTaskColor || layout.globalTheme.accentColor}
          taskColorMode={reminderColorMode}
          onDismiss={(alertKey) => {
            invoke('dismiss_reminder_alert', { alertKey }).catch(console.error);
          }}
          onClearAll={() => {
            invoke('clear_reminder_alerts').catch(console.error);
          }}
          onSnooze={(alertKey, minutes) => {
            invoke('snooze_reminder_alert', { alertKey, snoozeMinutes: minutes }).catch(
              console.error,
            );
          }}
          onCompleteTask={(taskId, alertKey) => {
            optimisticUpdateTask(taskId, { done: true }).catch(console.error);
            invoke('dismiss_reminder_alert', { alertKey }).catch(console.error);
          }}
          onViewTask={(task, alertKey) => {
            invoke('open_task_editor', {
              payload: {
                sourceWidgetId: layout.widgets[0]?.id || windowLabel,
                mode: 'edit',
                task,
                defaultProjectId: task.project_id,
                anchorRightX: 480,
                anchorLeftX: 300,
                anchorY: 160,
              },
            }).catch(console.error);
            invoke('dismiss_reminder_alert', { alertKey }).catch(console.error);
          }}
        />
      </div>
    );
  }

  if (isSettingsWindow) {
    return (
      <div className="flex h-full w-full flex-col rounded-xl border border-white/15 bg-slate-950/95 text-slate-100">
        <div
          onMouseDown={(e) => {
            if (e.button === 0 && !(e.target as HTMLElement).closest('button')) {
              getCurrentWindow().startDragging().catch(() => {});
            }
          }}
          className="flex h-10 shrink-0 cursor-move items-center justify-between border-b border-white/10 px-4"
        >
          <div className="flex items-center gap-3 text-xs font-medium">
            <span>
              {settingsTab === 'appearance'
                ? '外观设置'
                : settingsTab === 'general'
                  ? '常规设置'
                  : settingsTab === 'notifications'
                    ? '通知设置'
                    : '账号设置'}
            </span>
            <div className="flex rounded-md bg-white/5 p-0.5">
              <button
                type="button"
                onClick={() => setSettingsTab('appearance')}
                className={`rounded border px-2.5 py-1 text-[11px] transition ${
                  settingsTab === 'appearance'
                    ? 'accent-soft-active'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                外观
              </button>
              <button
                type="button"
                onClick={() => setSettingsTab('general')}
                className={`rounded border px-2.5 py-1 text-[11px] transition ${
                  settingsTab === 'general'
                    ? 'accent-soft-active'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                常规
              </button>
              <button
                type="button"
                onClick={() => setSettingsTab('notifications')}
                className={`rounded border px-2.5 py-1 text-[11px] transition ${
                  settingsTab === 'notifications'
                    ? 'accent-soft-active'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                通知
              </button>
              <button
                type="button"
                onClick={() => setSettingsTab('auth')}
                className={`rounded border px-2.5 py-1 text-[11px] transition ${
                  settingsTab === 'auth'
                    ? 'accent-soft-active'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                账号
              </button>
            </div>
          </div>
          <button
            type="button"
            onClick={() => getCurrentWindow().close()}
            className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="widget-scroll flex-1 overflow-y-auto p-4">
          {settingsTab === 'appearance' ? (
            <AppearanceModal
              globalTheme={layout.globalTheme}
              targetWidgetId={settingsTargetWidgetId}
              widgets={layout.widgets}
              customPresets={layout.customPresets || []}
              projectColors={projectColors}
              unifiedProjectColors={unifiedProjectColors}
              projectColorSyncMode={projectColorSyncMode}
              onResetProjectColors={() => handleUpdateProjectColors({})}
              onResetUnifiedProjectColors={() => handleUpdateUnifiedProjectColors({})}
              onGoToGeneralSettings={() => {
                setSettingsTab('general');
                setHighlightProjectColorSyncSeq((n) => n + 1);
              }}
              onPreviewGlobalTheme={handlePreviewGlobalTheme}
              onUpdateGlobalTheme={handleUpdateGlobalTheme}
              onPreviewWidget={handlePreviewWidget}
              onUpdateWidget={handleUpdateWidget}
            />
          ) : settingsTab === 'general' ? (
            <GeneralSettingsModal
              generalConfig={generalConfig}
              widgets={layout.widgets}
              weatherConfig={weatherConfig}
              defaultReminderOffsets={layout.defaultReminderOffsets || []}
              editorWidth={editorWidth}
              editorHeight={editorHeight}
              editorTitleWrap={editorTitleWrap}
              onUpdateGeneralConfig={handleUpdateGeneralConfig}
              onUpdateWeatherConfig={handleUpdateWeatherConfig}
              onUpdateDefaultReminders={handleSaveDefaultReminders}
              onUpdateWidget={handleUpdateWidget}
              onUpdateEditorPrefs={handleUpdateEditorPrefs}
              highlightProjectColorSyncSeq={highlightProjectColorSyncSeq}
              onConsumeProjectColorSyncHighlight={() => setHighlightProjectColorSyncSeq(0)}
            />
          ) : settingsTab === 'notifications' ? (
            <NotificationSettingsModal
              notificationConfig={notificationConfig}
              onUpdateNotificationConfig={handleUpdateNotificationConfig}
            />
          ) : (
            <AuthModal />
          )}
        </div>
      </div>
    );
  }

  const pinned = currentWidget?.pinnedToDesktop ?? true;
  const effectiveTaskColorMode: TaskColorMode =
    effectiveTheme.taskColorMode === 'unified' ? 'unified' : 'project';
  const effectiveProjectColors = resolveScopedProjectColors(
    { projectColors, unifiedProjectColors },
    currentWidget,
    effectiveTaskColorMode,
    projectColorSyncMode,
  );
  const viewMode = currentWidget?.viewMode ?? 'month';
  const widgetShowWeather = weatherConfig.enabled && (currentWidget?.showWeather ?? true);

  type ResizeDirection =
    | 'East'
    | 'North'
    | 'NorthEast'
    | 'NorthWest'
    | 'South'
    | 'SouthEast'
    | 'SouthWest'
    | 'West';

  const startResize = (dir: ResizeDirection) => {
    if (pinned) return;
    invoke('start_widget_resize', { widgetId: windowLabel, direction: dir }).catch(
      console.error,
    );
  };

  const isCollapsedDock = Boolean(dockState.collapsed && dockState.edge);
  const noDockAnim = isCollapsedDock || suppressDockTransition;
  const peekPx = Math.max(0, Math.min(15, generalConfig.edgePeekWidth ?? 6));
  const arcLongPx = Math.max(4, Math.round(peekPx * 1.8));
  const collapsedBarStyle: React.CSSProperties | null =
    isCollapsedDock && peekPx > 0
      ? dockState.edge === 'left'
      ? {
          right: 0,
          top: 0,
          bottom: 0,
          width: `${peekPx}px`,
          borderTopRightRadius: `${peekPx}px ${arcLongPx}px`,
          borderBottomRightRadius: `${peekPx}px ${arcLongPx}px`,
        }
      : dockState.edge === 'right'
        ? {
            left: 0,
            top: 0,
            bottom: 0,
            width: `${peekPx}px`,
            borderTopLeftRadius: `${peekPx}px ${arcLongPx}px`,
            borderBottomLeftRadius: `${peekPx}px ${arcLongPx}px`,
          }
        : dockState.edge === 'top'
          ? {
              bottom: 0,
              left: 0,
              right: 0,
              height: `${peekPx}px`,
              borderBottomLeftRadius: `${arcLongPx}px ${peekPx}px`,
              borderBottomRightRadius: `${arcLongPx}px ${peekPx}px`,
            }
          : {
              top: 0,
              left: 0,
              right: 0,
              height: `${peekPx}px`,
              borderTopLeftRadius: `${arcLongPx}px ${peekPx}px`,
              borderTopRightRadius: `${arcLongPx}px ${peekPx}px`,
            }
    : null;
  const bgTintRgba = hexToRgbaString(effectiveTheme.tintColor, effectiveTheme.tintOpacity);

  return (
    <div
      onClick={(e) => {
        if (selectedDateKey !== null) {
          const target = e.target as HTMLElement | null;
          if (!target?.closest('[data-date-key]')) {
            setSelectedDateKey(null);
          }
        }
      }}
      className={`widget-shell relative flex flex-col px-3.5 py-2.5 ${
        noDockAnim ? '!transition-none [&_*]:!transition-none' : ''
      }`}
      style={{
        transition: 'none',
        borderRadius: isCollapsedDock ? '0px' : undefined,
        boxShadow: isCollapsedDock
          ? 'none'
          : !pinned
            ? 'inset 0 0 0 1.5px var(--widget-accent-border)'
            : undefined,
      }}
    >
      <div className={isCollapsedDock ? 'invisible pointer-events-none' : ''}>
        <WidgetBackdrop tintRgba={bgTintRgba} />
      </div>

      {isCollapsedDock && !dockState.hideBar && collapsedBarStyle && (
        <div
          style={{
            backgroundColor: 'var(--widget-accent-dock)',
            ...collapsedBarStyle,
          }}
          className="pointer-events-none fixed z-50"
        />
      )}

      {!pinned && !isCollapsedDock && (
        <>
          <div
            onMouseDown={() => startResize('North')}
            className="absolute inset-x-2 top-0 z-30 h-1 cursor-n-resize"
          />
          <div
            onMouseDown={() => startResize('South')}
            className="absolute inset-x-2 bottom-0 z-30 h-1 cursor-s-resize"
          />
          <div
            onMouseDown={() => startResize('West')}
            className="absolute inset-y-2 left-0 z-30 w-1 cursor-w-resize"
          />
          <div
            onMouseDown={() => startResize('East')}
            className="absolute inset-y-2 right-0 z-30 w-1 cursor-e-resize"
          />
          <div
            onMouseDown={() => startResize('NorthWest')}
            className="absolute left-0 top-0 z-40 h-2.5 w-2.5 cursor-nw-resize"
          />
          <div
            onMouseDown={() => startResize('NorthEast')}
            className="absolute right-0 top-0 z-40 h-2.5 w-2.5 cursor-ne-resize"
          />
          <div
            onMouseDown={() => startResize('SouthWest')}
            className="absolute bottom-0 left-0 z-40 h-2.5 w-2.5 cursor-sw-resize"
          />
          <div
            onMouseDown={() => startResize('SouthEast')}
            style={{ borderColor: 'var(--widget-accent-border)' }}
            className="absolute bottom-0 right-0 z-40 h-3 w-3 cursor-se-resize rounded-br-[10px] border-b-2 border-r-2"
          />
        </>
      )}
      <div
        className={`relative z-10 flex min-h-0 flex-1 flex-col ${
          isCollapsedDock ? 'invisible pointer-events-none' : ''
        }`}
      >
      <WidgetHeader
        windowLabel={windowLabel}
        widget={currentWidget}
        widgetCount={layout.widgets.length}
        periodTitle={periodTitle}
        anchorDate={anchorDate}
        showWeather={widgetShowWeather}
        isBound={isBound}
        hasSnappedNeighbor={hasSnappedNeighbor}
        onToggleSnapBind={handleToggleSnapBind}
        onToggleWidgetEdgeHide={handleToggleWidgetEdgeHide}
        onTogglePinned={handleToggleWidgetPinned}
        onPrevPeriod={() => handleStepPeriod(-1)}
        onNextPeriod={() => handleStepPeriod(1)}
      />

      <QuickAddBar
        windowLabel={windowLabel}
        projects={snapshot.projects}
        projectColors={effectiveProjectColors}
        defaultTaskColor={effectiveTheme.defaultTaskColor || effectiveTheme.accentColor}
        taskColorMode={effectiveTaskColorMode}
        widget={currentWidget}
        quickAddOpenDetails={Boolean(generalConfig.quickAddOpenDetails)}
        onQuickCreate={handleQuickCreate}
        onExpandCreate={handleExpandCreate}
      />

      {!authMeta.loggedIn && (
        <div className="mt-1.5 flex shrink-0 items-center justify-between rounded border border-white/20 bg-black/25 px-2.5 py-1 text-[11px]">
          <span className="opacity-90">尚未连接 Vikunja 服务</span>
          <button
            type="button"
            onClick={() =>
              invoke('open_settings', { tab: 'auth', targetWidgetId: windowLabel }).catch(
                console.error,
              )
            }
            className="accent-solid-btn rounded px-2 py-0.5 text-[10.5px] font-semibold"
          >
            配置账号 / Token
          </button>
        </div>
      )}

      <DndContext
        sensors={sensors}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={() => {
          setDraggingTask(null);
          setDraggingSize(null);
        }}
      >
        {viewMode === 'month' && (
          <MonthView
            anchorMonth={anchorDate}
            weekStartDay={monthWeekStartDay}
            selectedDateKey={selectedDateKey}
            tasks={filteredTasks}
            projects={snapshot.projects}
            projectColors={effectiveProjectColors}
            theme={effectiveTheme}
            taskBarHeight={currentWidget?.taskBarHeight ?? null}
            taskBarHeightAuto={currentWidget?.taskBarHeightAuto ?? true}
            showChineseCalendar={currentWidget?.showChineseCalendar ?? true}
            showCommonFestivals={Boolean(generalConfig.showCommonFestivals)}
            showWeather={widgetShowWeather}
            onSelectDate={(dk) => setSelectedDateKey(dk)}
            onCreateAtDate={handleOpenCreateEditor}
            onEditTask={handleOpenEditEditor}
            onToggleDone={handleToggleDone}
            onResizeTaskSpan={handleResizeTaskSpan}
          />
        )}

        {viewMode === 'week' && (
          <WeekView
            anchorDate={anchorDate}
            weekStartDay={weekStartDay}
            selectedDateKey={selectedDateKey}
            tasks={filteredTasks}
            projects={snapshot.projects}
            projectColors={effectiveProjectColors}
            theme={effectiveTheme}
            taskBarHeight={currentWidget?.taskBarHeight ?? null}
            taskBarHeightAuto={currentWidget?.taskBarHeightAuto ?? true}
            showChineseCalendar={currentWidget?.showChineseCalendar ?? true}
            showCommonFestivals={Boolean(generalConfig.showCommonFestivals)}
            showWeather={widgetShowWeather}
            onSelectDate={(dk) => setSelectedDateKey(dk)}
            onCreateAtDate={handleOpenCreateEditor}
            onEditTask={handleOpenEditEditor}
            onToggleDone={handleToggleDone}
            onResizeTaskSpan={handleResizeTaskSpan}
          />
        )}

        {viewMode === 'today' && (
          <TodayView
            anchorDate={anchorDate}
            tasks={filteredTasks}
            projects={snapshot.projects}
            projectColors={effectiveProjectColors}
            theme={effectiveTheme}
            taskBarHeight={currentWidget?.taskBarHeight ?? null}
            onEditTask={handleOpenEditEditor}
            onToggleDone={handleToggleDone}
            onDeferTomorrow={handleDeferTomorrow}
          />
        )}

        <DragOverlay>
          {draggingTask && (() => {
            const dragFontSize = effectiveTheme.taskFontSize || 12;
            const { bg, textColor, textShadow } = resolveTaskBarStyle(
              resolveTaskColor(
                draggingTask,
                snapshot.projects,
                effectiveTheme.defaultTaskColor || effectiveTheme.accentColor,
                effectiveProjectColors,
                effectiveTaskColorMode,
              ),
              Math.max(50, effectiveTheme.taskBarOpacity),
              effectiveTheme.taskTextOpacity,
              effectiveTheme.taskTextColor,
              effectiveTheme.tintColor,
              draggingTask.done,
            );
            const optical = getTaskFontOpticalStyle(dragFontSize);
            return (
              <div
                style={{
                  backgroundColor: bg,
                  color: textColor,
                  textShadow,
                  fontSize: `${dragFontSize}px`,
                  height: draggingSize
                    ? `${Math.round(draggingSize.height * 10) / 10}px`
                    : `${dragFontSize + 6}px`,
                  width: draggingSize
                    ? `${Math.min(Math.max(draggingSize.width, 64), 240)}px`
                    : undefined,
                  ...optical,
                }}
                className="widget-task-text flex max-w-[240px] items-center truncate rounded-[2px] px-1.5 leading-none shadow-lg"
              >
                {draggingTask.title}
              </div>
            );
          })()}
        </DragOverlay>
      </DndContext>

      {toastMessage && (
        <div className="widget-glass-popover accent-text pointer-events-none absolute bottom-3 left-1/2 z-50 -translate-x-1/2 whitespace-nowrap rounded-full px-3.5 py-1.5 text-[11px] font-medium">
          {toastMessage}
        </div>
      )}
      </div>
    </div>
  );
};

export default App;
