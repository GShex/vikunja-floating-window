import React, { useEffect, useRef, useState } from 'react';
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
  X,
} from 'lucide-react';
import { WidgetInstanceConfig } from '../../types/widget';
import { renderWeatherIcon, useWeatherStore } from '../../services/weatherService';

interface WidgetHeaderProps {
  windowLabel: string;
  widget: WidgetInstanceConfig | null;
  widgetCount: number;
  periodTitle: string;
  anchorDate: Date;
  showWeather: boolean;
  globalEdgeHideEnabled: boolean;
  isBound: boolean;
  hasSnappedNeighbor: boolean;
  onToggleSnapBind: () => void;
  onToggleWidgetEdgeHide: (enabled: boolean) => void;
  onTogglePinned: (pinned: boolean) => void;
  onPrevPeriod: () => void;
  onNextPeriod: () => void;
}

export const WidgetHeader: React.FC<WidgetHeaderProps> = ({
  windowLabel,
  widget,
  widgetCount,
  periodTitle,
  anchorDate,
  showWeather,
  globalEdgeHideEnabled,
  isBound,
  hasSnappedNeighbor,
  onToggleSnapBind,
  onToggleWidgetEdgeHide,
  onTogglePinned,
  onPrevPeriod,
  onNextPeriod,
}) => {
  const headerRef = useRef<HTMLDivElement | null>(null);
  const periodBtnRef = useRef<HTMLButtonElement | null>(null);
  const menuBtnRef = useRef<HTMLButtonElement | null>(null);
  const weatherBtnRef = useRef<HTMLButtonElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const [headerWidth, setHeaderWidth] = useState(0);

  const pinned = widget?.pinnedToDesktop ?? true;
  const edgeHideOn = globalEdgeHideEnabled && (widget?.edgeHideEnabled ?? true);
  const weather = useWeatherStore((s) => s.weather);

  useEffect(() => {
    const el = headerRef.current;
    if (!el) return;
    const updateWidth = () => {
      setHeaderWidth(Math.round(el.getBoundingClientRect().width));
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const viewMode = widget?.viewMode ?? 'month';
  const showPeriodNav = viewMode === 'month' || viewMode === 'week';
  const hasBindBtn = isBound || hasSnappedNeighbor;
  const baseThreshold =
    viewMode === 'today' ? 350 : viewMode === 'week' ? 456 : 326;
  const compactThreshold =
    baseThreshold + (hasBindBtn ? 28 : 0) + (showWeather ? 90 : 0);
  const isCompactHeader =
    headerWidth > 0 ? headerWidth < compactThreshold : viewMode === 'today';

  const openHeaderPopover = async (
    btnEl: HTMLElement | null,
    kind: 'menu' | 'weather' | 'period' | 'close_prompt',
    align: 'left' | 'right',
  ) => {
    if (!btnEl) return;
    try {
      const win = getCurrentWindow();
      const [pos, scale] = await Promise.all([win.outerPosition(), win.scaleFactor()]);
      const sf = scale || 1;
      const winLeft = pos.x / sf;
      const winTop = pos.y / sf;
      const rect = btnEl.getBoundingClientRect();
      await invoke('toggle_filter_popover', {
        payload: {
          sourceWidgetId: windowLabel,
          kind,
          align,
          anchorLeftX: winLeft + rect.left,
          anchorRightX: winLeft + rect.right,
          anchorBottomY: winTop + rect.bottom,
          anchorTopY: winTop + rect.top,
          isCompactHeader,
          hasSnappedNeighbor,
          anchorDateIso: anchorDate.toISOString(),
          widgetCount,
        },
      });
    } catch (err) {
      console.error(err);
    }
  };

  const handleHeaderMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0 || pinned) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, [data-no-drag], input, select, textarea, a')) return;
    invoke('close_filter_popover').catch(() => {});
    invoke('start_widget_drag', { widgetId: windowLabel }).catch(console.error);
  };

  const handleCloseClick = () => {
    if (widgetCount > 1) {
      openHeaderPopover(closeBtnRef.current, 'close_prompt', 'right');
    } else {
      invoke('hide_widget_window', { widgetId: windowLabel }).catch(console.error);
    }
  };

  return (
    <div
      ref={headerRef}
      onMouseDown={handleHeaderMouseDown}
      className={`relative flex h-9 shrink-0 items-center justify-between ${
        pinned ? '' : 'cursor-move'
      }`}
    >
      <div className="relative flex items-center gap-0.5 min-w-0">
        {showPeriodNav && (
          <button
            data-no-drag="true"
            type="button"
            onClick={onPrevPeriod}
            className="shrink-0 rounded p-1 opacity-75 transition hover:bg-white/15 hover:opacity-100"
            title={viewMode === 'week' ? '上一周' : '上一月'}
            aria-label={viewMode === 'week' ? '上一周' : '上一月'}
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
        )}

        <button
          ref={periodBtnRef}
          data-no-drag="true"
          type="button"
          onClick={() => openHeaderPopover(periodBtnRef.current, 'period', 'left')}
          className={
            showPeriodNav
              ? 'inline-grid min-w-0 grid-cols-[minmax(0,1fr)] place-items-center overflow-hidden rounded px-1.5 py-0.5 text-[0.9rem] font-medium tracking-wide tabular-nums transition hover:bg-white/10'
              : 'truncate rounded px-1.5 py-0.5 text-[0.9rem] font-medium tracking-wide transition hover:bg-white/10'
          }
          title="点击选择日期范围或回到今天"
        >
          {showPeriodNav ? (
            <>
              <span
                aria-hidden="true"
                className="invisible col-start-1 row-start-1 h-0 overflow-hidden whitespace-nowrap select-none"
              >
                {viewMode === 'week'
                  ? '8888年 88月 · 第88周 (88.88 - 88.88)'
                  : '8888年 88月'}
              </span>
              <span className="col-start-1 row-start-1 w-full truncate text-center">
                {periodTitle}
              </span>
            </>
          ) : (
            periodTitle
          )}
        </button>

        {showPeriodNav && (
          <button
            data-no-drag="true"
            type="button"
            onClick={onNextPeriod}
            className="shrink-0 rounded p-1 opacity-75 transition hover:bg-white/15 hover:opacity-100"
            title={viewMode === 'week' ? '下一周' : '下一月'}
            aria-label={viewMode === 'week' ? '下一周' : '下一月'}
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        )}

        <button
          ref={menuBtnRef}
          data-no-drag="true"
          type="button"
          onClick={() => openHeaderPopover(menuBtnRef.current, 'menu', 'left')}
          className="shrink-0 rounded p-1 opacity-80 hover:bg-white/15 hover:opacity-100"
          title="视图切换与设置"
        >
          <MoreVertical className="h-4 w-4" />
        </button>
      </div>

      <div data-no-drag="true" className="relative flex items-center gap-0.5 shrink-0">
        {showWeather && (
          <button
            ref={weatherBtnRef}
            type="button"
            onClick={() => openHeaderPopover(weatherBtnRef.current, 'weather', 'right')}
            className="mr-1 flex max-w-[165px] items-center gap-1 rounded-full border border-white/15 bg-black/20 px-2 py-0.5 text-[11px] leading-none transition hover:bg-white/15"
            title={
              weather
                ? `${weather.cityName} · ${weather.liveText} ${weather.liveTemp ?? '--'}°C（点击切换城市/查看详情）`
                : '点击配置/查看天气'
            }
          >
            {weather ? (
              isCompactHeader ? (
                <>
                  {renderWeatherIcon(weather.liveText, 'h-3 w-3 shrink-0')}
                  <span className="truncate font-medium">
                    {weather.liveTemp !== null ? `${weather.liveTemp}°` : weather.cityName}
                  </span>
                </>
              ) : (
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
              )
            ) : (
              <span className="opacity-80">天气</span>
            )}
          </button>
        )}

        {!isCompactHeader && hasBindBtn && (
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

        {!isCompactHeader && (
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
        )}

        {!isCompactHeader && (
          <button
            type="button"
            onClick={() => onTogglePinned(!pinned)}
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
        )}

        <button
          ref={closeBtnRef}
          type="button"
          onClick={handleCloseClick}
          className="rounded p-1.5 opacity-85 hover:bg-white/15 hover:opacity-100"
          title={widgetCount > 1 ? '关闭或隐藏此浮窗' : '隐藏到系统托盘'}
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
};
