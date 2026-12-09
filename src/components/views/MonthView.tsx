import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import dayjs from 'dayjs';
import { Check, Plus, Repeat, X } from 'lucide-react';
import { VIKUNJA_EMPTY_DATE, VikunjaProject, VikunjaTask } from '../../types/vikunja';
import { WidgetThemeConfig } from '../../types/widget';
import { getChineseCalendarInfo } from '../../utils/chineseLunar';
import { useHolidayStore } from '../../services/holidaySubscription';
import {
  DayWeatherForecast,
  renderWeatherIcon,
  useWeatherStore,
} from '../../services/weatherService';
import {
  CalendarDayCell,
  SpanningBarSegment,
  getTaskFontOpticalStyle,
  getTaskSpanRange,
  layoutMonthTasks,
  resolveTaskBarStyle,
  resolveTaskColor,
} from '../../utils/calendarGrid';

const WEEKDAY_HEADERS = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];

interface MonthViewProps {
  anchorMonth: Date;
  selectedDateKey: string;
  tasks: VikunjaTask[];
  projects: VikunjaProject[];
  theme: WidgetThemeConfig;
  showChineseCalendar: boolean;
  showWeather: boolean;
  createTriggerMode?: 'click_selected' | 'double_click';
  onSelectDate: (dateKey: string) => void;
  onCreateAtDate: (dateKey: string, anchorEl: HTMLElement) => void;
  onEditTask: (task: VikunjaTask, anchorEl: HTMLElement) => void;
  onToggleDone: (task: VikunjaTask) => void;
  onResizeTaskSpan: (task: VikunjaTask, startDateKey: string, endDateKey: string) => void;
}

interface ResizeDragState {
  task: VikunjaTask;
  edge: 'start' | 'end';
  fixedDateKey: string;
  currentDateKey: string;
}

interface DraggableTaskChipProps {
  task: VikunjaTask;
  dragId: string;
  dateKey: string;
  color: string;
  theme: WidgetThemeConfig;
  taskFontSize: number;
  barHeight: number;
  onClick: (el: HTMLElement) => void;
  onToggleDone: () => void;
  onStartResize: (task: VikunjaTask, edge: 'start' | 'end', dateKey: string) => void;
}

const DraggableSingleChip: React.FC<DraggableTaskChipProps> = ({
  task,
  dragId,
  dateKey,
  color,
  theme,
  taskFontSize,
  barHeight,
  onClick,
  onToggleDone,
  onStartResize,
}) => {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: dragId,
    data: { task },
  });
  const { bg, textColor, textShadow } = resolveTaskBarStyle(
    color,
    theme.taskBarOpacity,
    theme.taskTextOpacity,
    theme.taskTextColor,
    theme.tintColor,
    task.done,
  );
  const optical = getTaskFontOpticalStyle(taskFontSize);

  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    backgroundColor: bg,
    color: textColor,
    textShadow,
    opacity: isDragging ? 0.35 : 1,
    height: `${barHeight}px`,
    fontSize: `${taskFontSize}px`,
    ...optical,
  };

  return (
    <div
      ref={setNodeRef}
      style={style}
      {...listeners}
      {...attributes}
      onClick={(e) => {
        e.stopPropagation();
        onClick(e.currentTarget);
      }}
      className="widget-task-text group relative flex cursor-pointer items-center gap-1 rounded-[2px] px-1.5 leading-none transition hover:brightness-105"
      title={task.title}
    >
      {/* 头部左边缘拖动手柄 */}
      <div
        onPointerDown={(e) => {
          e.stopPropagation();
          e.preventDefault();
          onStartResize(task, 'start', dateKey);
        }}
        onClick={(e) => e.stopPropagation()}
        className="absolute inset-y-0 left-0 z-20 flex w-2 cursor-ew-resize items-center justify-start pl-[1px] opacity-0 transition group-hover:opacity-100"
        title="向左拖动设置更早开始日期"
      >
        <span className="h-2.5 w-[2px] rounded-full bg-current/70" />
      </div>

      <button
        type="button"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onToggleDone();
        }}
        className={`flex h-2.5 w-2.5 shrink-0 items-center justify-center rounded-[2px] border border-current/45 transition ${
          task.done ? 'bg-current/20' : 'opacity-70 group-hover:opacity-100'
        }`}
      >
        {task.done && <Check className="h-2 w-2 stroke-[3]" />}
      </button>
      <span className={`truncate ${task.done ? 'line-through' : ''}`}>
        {task.title}
      </span>
      {((task.repeat_after ?? 0) > 0 || task.repeat_mode === 1) && (
        <Repeat className="h-2.5 w-2.5 shrink-0 opacity-65" />
      )}

      {/* 尾部右边缘拖动手柄 */}
      <div
        onPointerDown={(e) => {
          e.stopPropagation();
          e.preventDefault();
          onStartResize(task, 'end', dateKey);
        }}
        onClick={(e) => e.stopPropagation()}
        className="absolute inset-y-0 right-0 z-20 flex w-2 cursor-ew-resize items-center justify-end pr-[1px] opacity-0 transition group-hover:opacity-100"
        title="向右拖动延长结束日期"
      >
        <span className="h-2.5 w-[2px] rounded-full bg-current/70" />
      </div>
    </div>
  );
};

interface DraggableSpanBarProps {
  seg: SpanningBarSegment;
  theme: WidgetThemeConfig;
  taskFontSize: number;
  barHeight: number;
  topPx: number;
  isResizing: boolean;
  onClick: (el: HTMLElement) => void;
  onStartResize: (task: VikunjaTask, edge: 'start' | 'end') => void;
}

const DraggableSpanBar: React.FC<DraggableSpanBarProps> = ({
  seg,
  theme,
  taskFontSize,
  barHeight,
  topPx,
  isResizing,
  onClick,
  onStartResize,
}) => {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `span-${seg.task.id}-w${seg.weekIndex}`,
    data: { task: seg.task },
  });
  const { bg, textColor, textShadow } = resolveTaskBarStyle(
    seg.color,
    theme.taskBarOpacity,
    theme.taskTextOpacity,
    theme.taskTextColor,
    theme.tintColor,
    seg.task.done,
  );
  const optical = getTaskFontOpticalStyle(taskFontSize);

  const leftPct = (seg.startCol / 7) * 100;
  const widthPct = (seg.spanCols / 7) * 100;

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={(e) => {
        e.stopPropagation();
        onClick(e.currentTarget);
      }}
      style={{
        left: `calc(${leftPct}% + ${seg.continuesLeft ? 0 : 4}px)`,
        width: `calc(${widthPct}% - ${(seg.continuesLeft ? 0 : 4) + (seg.continuesRight ? 0 : 4)}px)`,
        top: `${topPx}px`,
        height: `${barHeight}px`,
        fontSize: `${taskFontSize}px`,
        backgroundColor: bg,
        color: textColor,
        textShadow,
        transform: CSS.Translate.toString(transform),
        opacity: isDragging ? 0.35 : 1,
        outline: isResizing ? '1.5px solid rgba(255,255,255,0.85)' : undefined,
        ...optical,
      }}
      className="widget-task-text group pointer-events-auto absolute z-10 flex cursor-pointer items-center gap-1 rounded-[2px] px-1.5 leading-none hover:brightness-105"
      title={seg.task.title}
    >
      {!seg.continuesLeft && (
        <div
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            onStartResize(seg.task, 'start');
          }}
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-y-0 left-0 z-20 flex w-2.5 cursor-ew-resize items-center justify-start pl-[1px] opacity-0 transition group-hover:opacity-100"
          title="拖动调整开始日期"
        >
          <span className="h-2.5 w-[2px] rounded-full bg-current/75" />
        </div>
      )}

      <span className={`truncate ${seg.task.done ? 'line-through' : ''}`}>
        {seg.task.title}
      </span>

      {!seg.continuesRight && (
        <div
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            onStartResize(seg.task, 'end');
          }}
          onClick={(e) => e.stopPropagation()}
          className="absolute inset-y-0 right-0 z-20 flex w-2.5 cursor-ew-resize items-center justify-end pr-[1px] opacity-0 transition group-hover:opacity-100"
          title="拖动调整结束日期"
        >
          <span className="h-2.5 w-[2px] rounded-full bg-current/75" />
        </div>
      )}
    </div>
  );
};

interface DroppableDayCellProps {
  cell: CalendarDayCell;
  isSelected: boolean;
  showChineseCalendar: boolean;
  createTriggerMode: 'click_selected' | 'double_click';
  dayForecast?: DayWeatherForecast;
  spanningTracks: number;
  singleTasks: VikunjaTask[];
  projects: VikunjaProject[];
  theme: WidgetThemeConfig;
  dateFontSize: number;
  taskFontSize: number;
  barHeight: number;
  trackPitch: number;
  headerHeight: number;
  borderColor: string;
  isLastCol: boolean;
  isLastRow: boolean;
  onSelect: () => void;
  onDoubleClickCreate: (el: HTMLElement) => void;
  onEditTask: (task: VikunjaTask, el: HTMLElement) => void;
  onToggleDone: (task: VikunjaTask) => void;
  onStartResize: (task: VikunjaTask, edge: 'start' | 'end', dateKey: string) => void;
  onOpenOverflow: (dateKey: string) => void;
}

const DroppableDayCell: React.FC<DroppableDayCellProps> = ({
  cell,
  isSelected,
  showChineseCalendar,
  createTriggerMode,
  dayForecast,
  spanningTracks,
  singleTasks,
  projects,
  theme,
  dateFontSize,
  taskFontSize,
  barHeight,
  trackPitch,
  headerHeight,
  borderColor,
  isLastCol,
  isLastRow,
  onSelect,
  onDoubleClickCreate,
  onEditTask,
  onToggleDone,
  onStartResize,
  onOpenOverflow,
}) => {
  const { setNodeRef, isOver } = useDroppable({
    id: `day-${cell.dateKey}`,
    data: { dateKey: cell.dateKey },
  });

  const holidayVersion = useHolidayStore((s) => s.holidayVersion);
  const cnInfo = useMemo(
    () => (showChineseCalendar ? getChineseCalendarInfo(cell.date) : null),
    [cell.date, showChineseCalendar, holidayVersion],
  );

  const maxVisibleSingle = Math.max(1, 3 - spanningTracks);
  const visibleTasks = singleTasks.slice(0, maxVisibleSingle);
  const overflowCount = Math.max(0, singleTasks.length - visibleTasks.length);
  const lunarFontSize = Math.max(8.5, dateFontSize - 1);
  const badgeSize = Math.max(11, dateFontSize + 1);
  const defaultTaskColor = theme.defaultTaskColor || theme.accentColor;

  return (
    <div
      ref={setNodeRef}
      data-date-key={cell.dateKey}
      onClick={(e) => {
        if (isSelected && createTriggerMode !== 'double_click') {
          onDoubleClickCreate(e.currentTarget);
        } else {
          onSelect();
        }
      }}
      onDoubleClick={(e) => onDoubleClickCreate(e.currentTarget)}
      style={{
        borderRight: isLastCol ? 'none' : `1px solid ${borderColor}`,
        borderBottom: isLastRow ? 'none' : `1px solid ${borderColor}`,
        background: isOver
          ? 'var(--widget-accent-medium)'
          : cell.isToday
            ? 'linear-gradient(180deg, var(--widget-accent-soft) 0%, rgba(255,255,255,0.03) 75%, transparent 100%)'
            : isSelected
              ? 'rgba(255, 255, 255, 0.08)'
              : 'transparent',
        boxShadow: cell.isToday
          ? 'inset 0 2px 0 0 var(--widget-accent)'
          : isSelected
            ? 'inset 0 1.5px 0 0 var(--widget-accent-border)'
            : undefined,
      }}
      className={`group/cell relative flex min-h-0 flex-col p-1 transition-colors ${
        cell.inCurrentMonth ? '' : 'opacity-45'
      }`}
    >
      {/* 单元格头部：公历数字 + 农历/节气文字 + 休/班（独立底色） + 未来7天预报/新建 */}
      <div
        style={{ height: `${headerHeight}px`, fontSize: `${dateFontSize}px` }}
        className="flex shrink-0 items-center justify-between gap-1 px-0.5 leading-none"
      >
        <div className="flex min-w-0 items-center gap-1">
          <span
            className={
              cell.isToday
                ? 'inline-flex items-center justify-center rounded-full px-1 font-bold no-text-shadow'
                : 'font-medium'
            }
            style={
              cell.isToday
                ? {
                    height: `${dateFontSize + 4}px`,
                    minWidth: `${dateFontSize + 4}px`,
                    fontSize: `${Math.max(9.5, dateFontSize - 0.5)}px`,
                    backgroundColor: 'var(--widget-accent)',
                    color: 'var(--widget-accent-fg)',
                  }
                : { fontSize: `${dateFontSize}px` }
            }
          >
            {cell.dayNumber}
          </span>
          {cnInfo && (
            <span
              style={{ fontSize: `${lunarFontSize}px` }}
              className={`truncate ${
                cnInfo.isJieQi
                  ? 'font-medium accent-text'
                  : cnInfo.isFirstDayOfMonth
                    ? 'underline decoration-white/40 underline-offset-2'
                    : 'opacity-85'
              }`}
            >
              {cnInfo.lunarText}
            </span>
          )}
          {cnInfo?.holidayBadge && (
            <span
              style={{
                width: `${badgeSize}px`,
                height: `${badgeSize}px`,
                fontSize: `${Math.max(8, dateFontSize - 3)}px`,
                backgroundColor:
                  cnInfo.holidayBadge === '休'
                    ? 'var(--widget-rest-bg)'
                    : 'var(--widget-work-bg)',
                color:
                  cnInfo.holidayBadge === '休'
                    ? 'var(--widget-rest-fg)'
                    : 'var(--widget-work-fg)',
              }}
              className="inline-flex shrink-0 items-center justify-center rounded-[2px] font-bold leading-none no-text-shadow"
            >
              {cnInfo.holidayBadge}
            </span>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {dayForecast && (
            <span
              style={{ fontSize: `${Math.max(8.5, dateFontSize - 2.5)}px` }}
              className="flex items-center gap-0.5 opacity-80 group-hover/cell:hidden"
              title={`${dayForecast.text}${
                dayForecast.lowTemp !== null && dayForecast.highTemp !== null
                  ? ` (${dayForecast.lowTemp}~${dayForecast.highTemp}°C)`
                  : ''
              }`}
            >
              {renderWeatherIcon(dayForecast.dayText, 'h-2.5 w-2.5 shrink-0')}
              {dayForecast.highTemp !== null && (
                <span className="font-mono">{dayForecast.highTemp}°</span>
              )}
            </span>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const cellEl = e.currentTarget.closest('.group\\/cell') as HTMLElement | null;
              onDoubleClickCreate(cellEl || e.currentTarget);
            }}
            className="hidden h-3.5 w-3.5 shrink-0 items-center justify-center rounded hover:bg-white/20 group-hover/cell:inline-flex"
            title={`在 ${cell.dateKey} 新建事件`}
          >
            <Plus className="h-2.5 w-2.5" />
          </button>
        </div>
      </div>

      {/* 单日任务条列表（预留跨天任务轨道高度） */}
      <div
        className="mt-0.5 flex flex-1 flex-col gap-[2px] overflow-hidden"
        style={{
          paddingTop: spanningTracks > 0 ? `${spanningTracks * trackPitch}px` : undefined,
        }}
      >
        {visibleTasks.map((task) => (
          <DraggableSingleChip
            key={task.id}
            dragId={`single-${task.id}`}
            dateKey={cell.dateKey}
            task={task}
            color={resolveTaskColor(task, projects, defaultTaskColor)}
            theme={theme}
            taskFontSize={taskFontSize}
            barHeight={barHeight}
            onClick={(el) => onEditTask(task, el)}
            onToggleDone={() => onToggleDone(task)}
            onStartResize={onStartResize}
          />
        ))}
        {overflowCount > 0 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onOpenOverflow(cell.dateKey);
            }}
            className="w-fit rounded px-1 text-[10px] opacity-85 hover:bg-white/15 hover:opacity-100"
          >
            +{overflowCount} 更多
          </button>
        )}
      </div>
    </div>
  );
};

export const MonthView: React.FC<MonthViewProps> = ({
  anchorMonth,
  selectedDateKey,
  tasks,
  projects,
  theme,
  showChineseCalendar,
  showWeather,
  createTriggerMode = 'click_selected',
  onSelectDate,
  onCreateAtDate,
  onEditTask,
  onToggleDone,
  onResizeTaskSpan,
}) => {
  const [overflowDateKey, setOverflowDateKey] = useState<string | null>(null);
  const [resizeState, setResizeState] = useState<ResizeDragState | null>(null);
  const resizeStateRef = useRef<ResizeDragState | null>(null);
  const justResizedUntilRef = useRef(0);
  const weather = useWeatherStore((s) => s.weather);

  useEffect(() => {
    if (!overflowDateKey) return;
    const close = () => setOverflowDateKey(null);
    window.addEventListener('blur', close);
    const unlistenFocus = getCurrentWindow().onFocusChanged(({ payload: focused }) => {
      if (!focused) close();
    });
    return () => {
      window.removeEventListener('blur', close);
      unlistenFocus.then((fn) => fn());
    };
  }, [overflowDateKey]);

  const startRangeResize = (
    task: VikunjaTask,
    edge: 'start' | 'end',
    fallbackDateKey?: string,
  ) => {
    const span = getTaskSpanRange(task);
    const origStartKey = span.isMultiDay && span.startDay
      ? span.startDay.format('YYYY-MM-DD')
      : span.anchorDay?.format('YYYY-MM-DD') || fallbackDateKey || dayjs().format('YYYY-MM-DD');
    const origEndKey = span.isMultiDay && span.endDay
      ? span.endDay.format('YYYY-MM-DD')
      : origStartKey;

    const initial: ResizeDragState = {
      task,
      edge,
      fixedDateKey: edge === 'start' ? origEndKey : origStartKey,
      currentDateKey: edge === 'start' ? origStartKey : origEndKey,
    };
    resizeStateRef.current = initial;
    setResizeState(initial);
  };

  useEffect(() => {
    if (!resizeState) return;
    document.body.style.cursor = 'ew-resize';

    const handlePointerMove = (e: PointerEvent) => {
      const el = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest('[data-date-key]') as HTMLElement | null;
      const hoveredKey = el?.dataset.dateKey;
      const cur = resizeStateRef.current;
      if (hoveredKey && cur && hoveredKey !== cur.currentDateKey) {
        const next: ResizeDragState = { ...cur, currentDateKey: hoveredKey };
        resizeStateRef.current = next;
        setResizeState(next);
      }
    };

    const finishResize = () => {
      document.body.style.cursor = '';
      const cur = resizeStateRef.current;
      resizeStateRef.current = null;
      setResizeState(null);
      justResizedUntilRef.current = Date.now() + 200;

      if (!cur) return;
      const [startKey, endKey] =
        cur.fixedDateKey <= cur.currentDateKey
          ? [cur.fixedDateKey, cur.currentDateKey]
          : [cur.currentDateKey, cur.fixedDateKey];
      onResizeTaskSpan(cur.task, startKey, endKey);
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', finishResize);
    window.addEventListener('pointercancel', finishResize);
    return () => {
      document.body.style.cursor = '';
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishResize);
      window.removeEventListener('pointercancel', finishResize);
    };
  }, [Boolean(resizeState), onResizeTaskSpan]);

  const effectiveTasks = useMemo(() => {
    if (!resizeState) return tasks;
    const [startKey, endKey] =
      resizeState.fixedDateKey <= resizeState.currentDateKey
        ? [resizeState.fixedDateKey, resizeState.currentDateKey]
        : [resizeState.currentDateKey, resizeState.fixedDateKey];

    return tasks.map((t) => {
      if (t.id !== resizeState.task.id) return t;
      if (startKey === endKey) {
        return {
          ...t,
          start_date: VIKUNJA_EMPTY_DATE,
          end_date: VIKUNJA_EMPTY_DATE,
          due_date: `${endKey}T23:59:00Z`,
        };
      }
      return {
        ...t,
        start_date: `${startKey}T00:00:00Z`,
        end_date: `${endKey}T23:59:00Z`,
        due_date: `${endKey}T23:59:00Z`,
      };
    });
  }, [tasks, resizeState]);

  const defaultTaskColor = theme.defaultTaskColor || theme.accentColor;
  const layout = useMemo(
    () => layoutMonthTasks(anchorMonth, effectiveTasks, projects, defaultTaskColor),
    [anchorMonth, effectiveTasks, projects, defaultTaskColor],
  );

  const dateFontSize = theme.dateFontSize || 12;
  const taskFontSize = theme.taskFontSize || 11;
  const headerHeight = dateFontSize + 7;
  const barHeight = taskFontSize + 6;
  const trackPitch = barHeight + 2;
  const spanTopBase = 4 + headerHeight + 2;

  const borderColor = 'var(--widget-grid-border)';
  const overflowTasks = overflowDateKey
    ? layout.singleTasksByDay.get(overflowDateKey) || []
    : [];

  const handleSafeEdit = (task: VikunjaTask, el: HTMLElement) => {
    if (Date.now() < justResizedUntilRef.current) return;
    onEditTask(task, el);
  };

  return (
    <div className="relative mt-2 flex min-h-0 flex-1 flex-col">
      {/* 星期表头 */}
      <div
        style={{ fontSize: `${Math.max(10, dateFontSize - 0.5)}px` }}
        className="grid h-6 shrink-0 grid-cols-7 items-center text-center font-medium opacity-90"
      >
        {WEEKDAY_HEADERS.map((label) => (
          <div key={label}>{label}</div>
        ))}
      </div>

      {/* 细网格月历主体 */}
      <div
        className="grid min-h-0 flex-1 overflow-hidden rounded-[2px]"
        style={{
          border: `1px solid ${borderColor}`,
          gridTemplateRows: `repeat(${layout.weeks.length}, minmax(0, 1fr))`,
        }}
      >
        {layout.weeks.map((week, weekIdx) => {
          const spanSegs = layout.spanningByWeek.get(weekIdx) || [];
          return (
            <div key={week[0].dateKey} className="relative grid min-h-0 grid-cols-7">
              {week.map((cell, colIdx) => (
                <DroppableDayCell
                  key={cell.dateKey}
                  cell={cell}
                  isSelected={cell.dateKey === selectedDateKey}
                  showChineseCalendar={showChineseCalendar}
                  createTriggerMode={createTriggerMode}
                  dayForecast={showWeather ? weather?.forecasts?.[cell.dateKey] : undefined}
                  spanningTracks={layout.spanningTrackCountByDay.get(cell.dateKey) || 0}
                  singleTasks={layout.singleTasksByDay.get(cell.dateKey) || []}
                  projects={projects}
                  theme={theme}
                  dateFontSize={dateFontSize}
                  taskFontSize={taskFontSize}
                  barHeight={barHeight}
                  trackPitch={trackPitch}
                  headerHeight={headerHeight}
                  borderColor={borderColor}
                  isLastCol={colIdx === 6}
                  isLastRow={weekIdx === layout.weeks.length - 1}
                  onSelect={() => onSelectDate(cell.dateKey)}
                  onDoubleClickCreate={(el) => onCreateAtDate(cell.dateKey, el)}
                  onEditTask={handleSafeEdit}
                  onToggleDone={onToggleDone}
                  onStartResize={startRangeResize}
                  onOpenOverflow={(dk) => setOverflowDateKey(dk)}
                />
              ))}

              {/* 本周跨天连续横条层 */}
              <div className="pointer-events-none absolute inset-0">
                {spanSegs.map((seg) => (
                  <DraggableSpanBar
                    key={`${seg.task.id}-${seg.weekIndex}`}
                    seg={seg}
                    theme={theme}
                    taskFontSize={taskFontSize}
                    barHeight={barHeight}
                    topPx={spanTopBase + seg.trackIndex * trackPitch}
                    isResizing={resizeState?.task.id === seg.task.id}
                    onClick={(el) => handleSafeEdit(seg.task, el)}
                    onStartResize={(task, edge) => startRangeResize(task, edge)}
                  />
                ))}
              </div>
            </div>
          );
        })}
      </div>

      {/* 拖动起止范围时的底部悬浮提示 */}
      {resizeState && (
        <div className="widget-glass-popover accent-text pointer-events-none absolute bottom-3 left-1/2 z-50 -translate-x-1/2 rounded-full px-3 py-1 text-[11px] font-medium">
          日程范围：
          {resizeState.fixedDateKey <= resizeState.currentDateKey
            ? `${dayjs(resizeState.fixedDateKey).format('MM.DD')} ~ ${dayjs(resizeState.currentDateKey).format('MM.DD')}`
            : `${dayjs(resizeState.currentDateKey).format('MM.DD')} ~ ${dayjs(resizeState.fixedDateKey).format('MM.DD')}`}
        </div>
      )}

      {/* 单日超出任务展开浮层 */}
      {overflowDateKey && (
        <div className="widget-glass-popover absolute left-1/2 top-1/2 z-50 w-64 -translate-x-1/2 -translate-y-1/2 rounded-xl p-3 text-xs">
          <div className="mb-2 flex items-center justify-between border-b border-white/10 pb-1.5">
            <span className="font-medium">{overflowDateKey} 全部事项</span>
            <button
              type="button"
              onClick={() => setOverflowDateKey(null)}
              className="rounded p-0.5 hover:bg-white/10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="widget-scroll max-h-56 space-y-1 overflow-y-auto">
            {overflowTasks.map((task) => {
              const { bg, textColor, textShadow } = resolveTaskBarStyle(
                resolveTaskColor(task, projects, defaultTaskColor),
                theme.taskBarOpacity,
                theme.taskTextOpacity,
                theme.taskTextColor,
                theme.tintColor,
                task.done,
              );
              const optical = getTaskFontOpticalStyle(taskFontSize);
              return (
                <div
                  key={task.id}
                  onClick={(e) => {
                    onEditTask(task, e.currentTarget);
                    setOverflowDateKey(null);
                  }}
                  style={{
                    backgroundColor: bg,
                    color: textColor,
                    textShadow,
                    fontSize: `${taskFontSize}px`,
                    ...optical,
                  }}
                  className="widget-task-text flex cursor-pointer items-center gap-1.5 rounded px-2 py-1"
                >
                  <input
                    type="checkbox"
                    checked={task.done}
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => onToggleDone(task)}
                    className="h-3 w-3 accent-slate-800"
                  />
                  <span className={`truncate ${task.done ? 'line-through' : ''}`}>
                    {task.title}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
