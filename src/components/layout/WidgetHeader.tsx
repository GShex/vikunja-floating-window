import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  ChevronLeft,
  ChevronRight,
  Link2,
  MoreVertical,
  PanelRightClose,
  Pin,
  PinOff,
  Sliders,
  X,
  Plus,
  Palette,
  UserCheck,
  EyeOff,
} from 'lucide-react';
import { ViewMode, WeatherConfig, WidgetInstanceConfig } from '../../types/widget';
import { renderWeatherIcon, useWeatherStore } from '../../services/weatherService';
import { WeatherPopover } from './WeatherPopover';

interface WidgetHeaderProps {
  windowLabel: string;
  widget: WidgetInstanceConfig | null;
  widgetCount: number;
  periodTitle: string;
  weatherConfig: WeatherConfig;
  showWeather: boolean;
  globalEdgeHideEnabled: boolean;
  isBound: boolean;
  hasSnappedNeighbor: boolean;
  onToggleSnapBind: () => void;
  onToggleWidgetEdgeHide: (enabled: boolean) => void;
  onHideWidgetWeather: () => void;
  onUpdateWeatherConfig: (next: WeatherConfig) => void;
  onPrevPeriod: () => void;
  onNextPeriod: () => void;
  onGoToday: () => void;
  onUpdateWidget: (next: WidgetInstanceConfig) => void;
}

export const WidgetHeader: React.FC<WidgetHeaderProps> = ({
  windowLabel,
  widget,
  widgetCount,
  periodTitle,
  weatherConfig,
  showWeather,
  globalEdgeHideEnabled,
  isBound,
  hasSnappedNeighbor,
  onToggleSnapBind,
  onToggleWidgetEdgeHide,
  onHideWidgetWeather,
  onUpdateWeatherConfig,
  onPrevPeriod,
  onNextPeriod,
  onGoToday,
  onUpdateWidget,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [closePromptOpen, setClosePromptOpen] = useState(false);
  const [weatherOpen, setWeatherOpen] = useState(false);
  const pinned = widget?.pinnedToDesktop ?? true;
  const edgeHideOn = globalEdgeHideEnabled && (widget?.edgeHideEnabled ?? true);
  const weather = useWeatherStore((s) => s.weather);

  useEffect(() => {
    invoke('set_widget_popup_state', {
      widgetId: windowLabel,
      open: menuOpen || closePromptOpen || weatherOpen,
    }).catch(() => {});
  }, [windowLabel, menuOpen, closePromptOpen, weatherOpen]);

  useEffect(() => {
    if (!menuOpen && !closePromptOpen && !weatherOpen) return;
    const closeAll = () => {
      setMenuOpen(false);
      setClosePromptOpen(false);
      setWeatherOpen(false);
    };
    window.addEventListener('blur', closeAll);
    const unlistenFocus = getCurrentWindow().onFocusChanged(({ payload: focused }) => {
      if (!focused) closeAll();
    });
    return () => {
      window.removeEventListener('blur', closeAll);
      unlistenFocus.then((fn) => fn());
    };
  }, [menuOpen, closePromptOpen, weatherOpen]);

  const handleHeaderMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0 || pinned) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, [data-no-drag], input, select, textarea, a')) return;
    invoke('start_widget_drag', { widgetId: windowLabel }).catch(console.error);
  };

  const handleCreateWidget = (mode: ViewMode) => {
    setMenuOpen(false);
    invoke('create_widget_window', { viewMode: mode }).catch(console.error);
  };

  const handleCloseClick = () => {
    if (widgetCount > 1) {
      setClosePromptOpen((v) => !v);
    } else {
      invoke('hide_widget_window', { widgetId: windowLabel }).catch(console.error);
    }
  };

  return (
    <div
      onMouseDown={handleHeaderMouseDown}
      className={`relative flex h-9 shrink-0 items-center justify-between ${
        pinned ? '' : 'cursor-move'
      }`}
    >
      <div className="relative flex items-center gap-0.5 min-w-0">
        {widget?.viewMode !== 'today' && (
          <button
            data-no-drag="true"
            type="button"
            onClick={onPrevPeriod}
            className="rounded p-1 opacity-85 hover:bg-white/15 hover:opacity-100"
            title="上一周期"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
        )}

        {pinned ? (
          <button
            data-no-drag="true"
            type="button"
            onClick={onGoToday}
            className="truncate rounded px-1.5 py-0.5 text-[0.9rem] font-medium tracking-wide hover:bg-white/10"
            title="点击回到今天"
          >
            {periodTitle}
          </button>
        ) : (
          <span
            onDoubleClick={onGoToday}
            className="truncate rounded px-1.5 py-0.5 text-[0.9rem] font-medium tracking-wide cursor-move"
            title="按住即可自由拖动浮窗（双击回到今天）"
          >
            {periodTitle}
          </span>
        )}

        {widget?.viewMode !== 'today' && (
          <button
            data-no-drag="true"
            type="button"
            onClick={onNextPeriod}
            className="rounded p-1 opacity-85 hover:bg-white/15 hover:opacity-100"
            title="下一周期"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        )}

        <button
          data-no-drag="true"
          type="button"
          onClick={() => setMenuOpen((v) => !v)}
          className="rounded p-1 opacity-80 hover:bg-white/15 hover:opacity-100"
          title="视图切换与设置"
        >
          <MoreVertical className="h-4 w-4" />
        </button>

        {menuOpen && (
          <>
            <div
              data-no-drag="true"
              onMouseDown={(e) => e.stopPropagation()}
              className="fixed inset-0 z-40"
              onClick={() => setMenuOpen(false)}
            />
            <div
              data-no-drag="true"
              onMouseDown={(e) => e.stopPropagation()}
              className="widget-glass-popover widget-scroll absolute left-0 top-9 z-50 max-h-[calc(100vh-44px)] w-52 overflow-y-auto rounded-xl p-1.5 text-xs"
            >
              {widget && (
                <>
                  <div className="px-2 py-1 text-[10px] text-slate-400">当前视图</div>
                  <div className="mb-1 grid grid-cols-3 gap-1 px-1">
                    {(['month', 'week', 'today'] as ViewMode[]).map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => {
                          onUpdateWidget({ ...widget, viewMode: m });
                          setMenuOpen(false);
                        }}
                        className={`rounded border py-1 text-[11px] transition ${
                          widget.viewMode === m
                            ? 'accent-soft-active font-medium'
                            : 'border-transparent bg-white/5 hover:bg-white/15'
                        }`}
                      >
                        {m === 'month' ? '月视图' : m === 'week' ? '周视图' : '今日'}
                      </button>
                    ))}
                  </div>
                  <div className="my-1 border-t border-white/10" />
                </>
              )}
              <button
                type="button"
                onClick={() => handleCreateWidget('month')}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/10"
              >
                <Plus className="h-3.5 w-3.5 accent-text" /> 新建月视图
              </button>
              <button
                type="button"
                onClick={() => handleCreateWidget('week')}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/10"
              >
                <Plus className="h-3.5 w-3.5 text-sky-300" /> 新建周视图
              </button>
              <button
                type="button"
                onClick={() => handleCreateWidget('today')}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/10"
              >
                <Plus className="h-3.5 w-3.5 text-emerald-300" /> 新建今日视图
              </button>
              <div className="my-1 border-t border-white/10" />
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  invoke('open_settings', {
                    tab: 'appearance',
                    targetWidgetId: windowLabel,
                  }).catch(console.error);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/10"
              >
                <Palette className="h-3.5 w-3.5 accent-text" /> 外观设置
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  invoke('open_settings', {
                    tab: 'general',
                    targetWidgetId: windowLabel,
                  }).catch(console.error);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/10"
              >
                <Sliders className="h-3.5 w-3.5 text-sky-300" /> 常规设置
              </button>
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  invoke('open_settings', {
                    tab: 'auth',
                    targetWidgetId: windowLabel,
                  }).catch(console.error);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/10"
              >
                <UserCheck className="h-3.5 w-3.5 text-emerald-300" /> 账号与同步
              </button>
            </div>
          </>
        )}
      </div>

      <div data-no-drag="true" className="relative flex items-center gap-0.5 shrink-0">
        {showWeather && (
          <div className="relative mr-1">
            <button
              type="button"
              onClick={() => setWeatherOpen((v) => !v)}
              className="flex max-w-[165px] items-center gap-1 rounded-full border border-white/15 bg-black/20 px-2 py-0.5 text-[11px] leading-none transition hover:bg-white/15"
              title={
                weather
                  ? `${weather.cityName} · ${weather.liveText} ${weather.liveTemp ?? '--'}°C（点击切换城市/查看详情）`
                  : '点击配置/查看天气'
              }
            >
              {weather ? (
                <>
                  {renderWeatherIcon(weather.liveText, 'h-3 w-3 shrink-0')}
                  <span className="truncate font-medium">
                    {weather.cityName}
                    {weather.liveTemp !== null ? ` ${weather.liveTemp}°` : ''}
                  </span>
                  {widget?.viewMode !== 'today' && (
                    <span className="hidden truncate opacity-80 sm:inline">
                      {weather.liveText}
                    </span>
                  )}
                </>
              ) : (
                <span className="opacity-80">天气</span>
              )}
            </button>
            {weatherOpen && (
              <>
                <div
                  className="fixed inset-0 z-40"
                  onClick={() => setWeatherOpen(false)}
                />
                <WeatherPopover
                  config={weatherConfig}
                  onUpdateConfig={onUpdateWeatherConfig}
                  onHideWidgetWeather={onHideWidgetWeather}
                  onClose={() => setWeatherOpen(false)}
                />
              </>
            )}
          </div>
        )}

        {(isBound || hasSnappedNeighbor) && (
          <button
            type="button"
            onClick={onToggleSnapBind}
            className={`rounded p-1.5 transition ${
              isBound
                ? 'accent-soft-active border'
                : 'opacity-65 hover:bg-white/15 hover:opacity-100'
            }`}
            title={isBound ? '已绑定吸附视图（点击解除）' : '绑定已磁吸相邻的视图'}
          >
            <Link2 className="h-3.5 w-3.5" />
          </button>
        )}

        <button
          type="button"
          onClick={() => onToggleWidgetEdgeHide(!edgeHideOn)}
          className={`rounded p-1.5 transition ${
            edgeHideOn
              ? 'accent-soft-active border'
              : 'opacity-55 hover:bg-white/15 hover:opacity-100'
          }`}
          title={edgeHideOn ? '贴边自动隐藏：已开启' : '贴边自动隐藏：已关闭'}
        >
          <PanelRightClose className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => {
            if (widget) {
              onUpdateWidget({ ...widget, pinnedToDesktop: !widget.pinnedToDesktop });
            }
          }}
          className={`rounded p-1.5 transition ${
            pinned
              ? 'opacity-90 hover:bg-white/15'
              : 'accent-soft-active border'
          }`}
          title={pinned ? '已锁定到桌面' : '已解锁'}
        >
          {pinned ? (
            <Pin className="h-3.5 w-3.5 fill-current" />
          ) : (
            <PinOff className="h-3.5 w-3.5" />
          )}
        </button>

        <button
          type="button"
          onClick={handleCloseClick}
          className="rounded p-1.5 opacity-85 hover:bg-white/15 hover:opacity-100"
          title={widgetCount > 1 ? '关闭或隐藏此浮窗' : '隐藏到系统托盘'}
        >
          <X className="h-3.5 w-3.5" />
        </button>

        {closePromptOpen && (
          <>
            <div className="fixed inset-0 z-40" onClick={() => setClosePromptOpen(false)} />
            <div className="widget-glass-popover absolute right-0 top-9 z-50 w-44 rounded-xl p-1.5 text-xs">
              <button
                type="button"
                onClick={() => {
                  setClosePromptOpen(false);
                  invoke('hide_widget_window', { widgetId: windowLabel }).catch(console.error);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 hover:bg-white/10"
              >
                <EyeOff className="h-3.5 w-3.5 text-slate-300" /> 仅隐藏到托盘
              </button>
              <button
                type="button"
                onClick={() => {
                  setClosePromptOpen(false);
                  invoke('close_widget_window', { widgetId: windowLabel }).catch(console.error);
                }}
                className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-rose-300 hover:bg-rose-500/20"
              >
                <X className="h-3.5 w-3.5" /> 彻底关闭此浮窗
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
