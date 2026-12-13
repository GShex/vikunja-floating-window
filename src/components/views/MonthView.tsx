import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import dayjs from 'dayjs';
import { Check, Plus, Repeat, X } from 'lucide-react';
import { VikunjaProject, VikunjaTask } from '../../types/vikunja';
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
import {
  POPOVER_TRANSITION_CLASS,
  getPopoverVisibilityClass,
  usePopoverPresence,
} from '../../utils/usePopoverPresence';

const WEEKDAY_HEADERS = ['星期一', '星期二', '星期三', '星期四', '星期五', '星期六', '星期日'];

interface MonthViewProps {
  anchorMonth: Date;
  selectedDateKey: string | null;
  tasks: VikunjaTask[];
  projects: VikunjaProject[];
  projectColors?: Record<string, string>;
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

interface FluidResizeSession {
  task: VikunjaTask;
  edge: 'start' | 'end';
  origStartKey: string;
  origEndKey: string;
  fixedIdx: number;
  originRow: number;
  originTopPx: number;
  originHeightPx: number;
  color: string;
}

interface FluidResizeVisual {
  animFloat: number;
  hoveredDayIdx: number;
}

interface DraggableTaskChipProps {
  task: VikunjaTask;
  dragId: string;
  dateKey: string;
  color: string;
  theme: WidgetThemeConfig;
  taskFontSize: number;
  barHeight: number;
  hiddenForResize: boolean;
  onClick: (el: HTMLElement) => void;
  onToggleDone: () => void;
  onStartResize: (
    task: VikunjaTask,
    edge: 'start' | 'end',
    dateKey: string,
    clientX: number,
    clientY: number,
    barEl: HTMLElement | null,
  ) => void;
}

const DraggableSingleChip: React.FC<DraggableTaskChipProps> = ({
  task,
  dragId,
  dateKey,
  color,
  theme,
  taskFontSize,
  barHeight,
  hiddenForResize,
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
    opacity: hiddenForResize ? 0 : isDragging ? 0.35 : 1,
    pointerEvents: hiddenForResize ? 'none' : undefined,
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
          onStartResize(
            task,
            'start',
            dateKey,
            e.clientX,
            e.clientY,
            e.currentTarget.parentElement,
          );
        }}
        onClick={(e) => e.stopPropagation()}
        className="absolute inset-y-0 left-0 z-20 flex w-2.5 cursor-ew-resize items-center justify-start pl-[1px] opacity-0 transition group-hover:opacity-100"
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
          onStartResize(
            task,
            'end',
            dateKey,
            e.clientX,
            e.clientY,
            e.currentTarget.parentElement,
          );
        }}
        onClick={(e) => e.stopPropagation()}
        className="absolute inset-y-0 right-0 z-20 flex w-2.5 cursor-ew-resize items-center justify-end pr-[1px] opacity-0 transition group-hover:opacity-100"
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
  hiddenForResize: boolean;
  onClick: (el: HTMLElement) => void;
  onStartResize: (
    task: VikunjaTask,
    edge: 'start' | 'end',
    clientX: number,
    clientY: number,
    barEl: HTMLElement | null,
  ) => void;
}

const DraggableSpanBar: React.FC<DraggableSpanBarProps> = ({
  seg,
  theme,
  taskFontSize,
  barHeight,
  topPx,
  hiddenForResize,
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
        opacity: hiddenForResize ? 0 : isDragging ? 0.35 : 1,
        pointerEvents: hiddenForResize ? 'none' : undefined,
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
            onStartResize(seg.task, 'start', e.clientX, e.clientY, e.currentTarget.parentElement);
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
            onStartResize(seg.task, 'end', e.clientX, e.clientY, e.currentTarget.parentElement);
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
  projectColors?: Record<string, string>;
  theme: WidgetThemeConfig;
  dateFontSize: number;
  taskFontSize: number;
  barHeight: number;
  trackPitch: number;
  headerHeight: number;
  borderColor: string;
  isLastCol: boolean;
  isLastRow: boolean;
  resizingTaskId: number | null;
  onSelect: () => void;
  onDoubleClickCreate: (el: HTMLElement) => void;
  onEditTask: (task: VikunjaTask, el: HTMLElement) => void;
  onToggleDone: (task: VikunjaTask) => void;
  onStartResize: (
    task: VikunjaTask,
    edge: 'start' | 'end',
    dateKey: string,
    clientX: number,
    clientY: number,
    barEl: HTMLElement | null,
  ) => void;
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
  projectColors,
  theme,
  dateFontSize,
  taskFontSize,
  barHeight,
  trackPitch,
  headerHeight,
  borderColor,
  isLastCol,
  isLastRow,
  resizingTaskId,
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
      {/* 单元格头部：公历数字 + 农历/节气文字 + 休/班 + 未来7天预报/新建 */}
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
            className="hidden h-4 w-4 shrink-0 items-center justify-center rounded bg-slate-900/80 text-white shadow-sm transition hover:bg-slate-800/95 group-hover/cell:inline-flex"
            title={`在 ${cell.dateKey} 新建事件`}
          >
            <Plus className="h-2.5 w-2.5" />
          </button>
        </div>
      </div>

      {/* 单日任务条列表 */}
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
            color={resolveTaskColor(task, projects, defaultTaskColor, projectColors)}
            theme={theme}
            taskFontSize={taskFontSize}
            barHeight={barHeight}
            hiddenForResize={resizingTaskId === task.id}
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
  projectColors,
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
  const gridRef = useRef<HTMLDivElement | null>(null);
  const [overflowDateKey, setOverflowDateKey] = useState<string | null>(null);
  const [lastOverflowDateKey, setLastOverflowDateKey] = useState<string | null>(null);
  const overflowPresence = usePopoverPresence(Boolean(overflowDateKey));
  const activeOverflowKey = overflowDateKey || lastOverflowDateKey;
  const [resizeSession, setResizeSession] = useState<FluidResizeSession | null>(null);
  const [resizeVisual, setResizeVisual] = useState<FluidResizeVisual | null>(null);

  const sessionRef = useRef<FluidResizeSession | null>(null);
  const targetFloatRef = useRef<number>(0);
  const animFloatRef = useRef<number>(0);
  const hoveredDayIdxRef = useRef<number>(0);
  const justResizedUntilRef = useRef(0);
  const weather = useWeatherStore((s) => s.weather);

  const defaultTaskColor = theme.defaultTaskColor || theme.accentColor;
  const layout = useMemo(
    () => layoutMonthTasks(anchorMonth, tasks, projects, defaultTaskColor, projectColors),
    [anchorMonth, tasks, projects, defaultTaskColor, projectColors],
  );

  const gridStartDay = useMemo(
    () => dayjs(layout.weeks[0][0].date).startOf('day'),
    [layout.weeks],
  );
  const numWeeks = layout.weeks.length;
  const totalGridDays = numWeeks * 7;

  const dateFontSize = theme.dateFontSize || 12;
  const taskFontSize = theme.taskFontSize || 11;
  const headerHeight = dateFontSize + 7;
  const barHeight = taskFontSize + 6;
  const trackPitch = barHeight + 2;
  const spanTopBase = 4 + headerHeight + 2;

  useEffect(() => {
    if (overflowDateKey) {
      setLastOverflowDateKey(overflowDateKey);
    }
  }, [overflowDateKey]);

  useEffect(() => {
    if (!overflowDateKey) return;
    const close = () => setOverflowDateKey(null);
    const handleDocMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-overflow-popover]')) {
        return;
      }
      close();
    };
    document.addEventListener('mousedown', handleDocMouseDown);
    window.addEventListener('blur', close);
    const unlistenFocus = getCurrentWindow().onFocusChanged(({ payload: focused }) => {
      if (!focused) close();
    });
    return () => {
      document.removeEventListener('mousedown', handleDocMouseDown);
      window.removeEventListener('blur', close);
      unlistenFocus.then((fn) => fn());
    };
  }, [overflowDateKey]);

  const pointerToGridPos = (clientX: number, clientY: number) => {
    const gridEl = gridRef.current;
    if (!gridEl) return null;
    const rect = gridEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const colW = rect.width / 7;
    const rowH = rect.height / numWeeks;
    const relX = Math.max(0, Math.min(rect.width, clientX - rect.left));
    const relY = Math.max(0, Math.min(rect.height - 1, clientY - rect.top));
    const row = Math.max(0, Math.min(numWeeks - 1, Math.floor(relY / rowH)));
    const colFloat = Math.max(0, Math.min(7, relX / colW));
    const colIdx = Math.max(0, Math.min(6, Math.floor(colFloat)));
    return {
      cursorFloat: row * 7 + colFloat,
      dayIdx: row * 7 + colIdx,
      row,
      rowH,
    };
  };

  const startRangeResize = (
    task: VikunjaTask,
    edge: 'start' | 'end',
    fallbackDateKey: string | undefined,
    clientX: number,
    clientY: number,
    barEl: HTMLElement | null,
  ) => {
    const span = getTaskSpanRange(task);
    const origStartKey =
      span.isMultiDay && span.startDay
        ? span.startDay.format('YYYY-MM-DD')
        : span.anchorDay?.format('YYYY-MM-DD') || fallbackDateKey || dayjs().format('YYYY-MM-DD');
    const origEndKey =
      span.isMultiDay && span.endDay ? span.endDay.format('YYYY-MM-DD') : origStartKey;

    const origStartIdx = dayjs(origStartKey).startOf('day').diff(gridStartDay, 'day');
    const origEndIdx = dayjs(origEndKey).startOf('day').diff(gridStartDay, 'day');
    const fixedIdx = edge === 'start' ? origEndIdx : origStartIdx;
    const activeDayIdx = edge === 'start' ? origStartIdx : origEndIdx;
    const initialFloat = edge === 'start' ? origStartIdx : origEndIdx + 1;

    let originRow = Math.max(0, Math.min(numWeeks - 1, Math.floor(activeDayIdx / 7)));
    let originTopPx = spanTopBase;
    let originHeightPx = barHeight;
    const gridEl = gridRef.current;
    if (gridEl && barEl) {
      const gridRect = gridEl.getBoundingClientRect();
      const barRect = barEl.getBoundingClientRect();
      const innerTop = gridRect.top + gridEl.clientTop;
      const innerHeight = gridEl.clientHeight || gridRect.height;
      const rowH = innerHeight / numWeeks;
      const computedRow = Math.max(
        0,
        Math.min(numWeeks - 1, Math.floor((barRect.top - innerTop + 2) / rowH)),
      );
      originRow = computedRow;
      originTopPx = Math.max(1, barRect.top - (innerTop + computedRow * rowH));
      if (barRect.height > 4) {
        originHeightPx = Math.max(10, Math.round(barRect.height * 10) / 10);
      }
    }

    const session: FluidResizeSession = {
      task,
      edge,
      origStartKey,
      origEndKey,
      fixedIdx,
      originRow,
      originTopPx,
      originHeightPx,
      color: resolveTaskColor(task, projects, defaultTaskColor, projectColors),
    };

    const initialPtr = pointerToGridPos(clientX, clientY);
    const startTarget = initialPtr ? initialPtr.cursorFloat : initialFloat;
    sessionRef.current = session;
    animFloatRef.current = initialFloat;
    targetFloatRef.current = startTarget;
    hoveredDayIdxRef.current = activeDayIdx;

    setResizeSession(session);
    setResizeVisual({ animFloat: initialFloat, hoveredDayIdx: activeDayIdx });
  };

  useEffect(() => {
    if (!resizeSession) return;
    document.body.style.cursor = 'ew-resize';
    document.body.style.userSelect = 'none';

    let rafId = 0;
    let lastTime = performance.now();
    let lastCommittedAnim = animFloatRef.current;
    let lastCommittedDay = hoveredDayIdxRef.current;

    const tick = (now: number) => {
      const dt = Math.max(0.001, Math.min(0.05, (now - lastTime) / 1000));
      lastTime = now;

      const target = targetFloatRef.current;
      const cur = animFloatRef.current;
      const diff = target - cur;
      // 跨行时快速伸长跟过去，同行内跟手顺滑
      const speed = Math.abs(diff) > 2.5 ? 24 : 34;
      const factor = 1 - Math.exp(-speed * dt);
      const next = Math.abs(diff) < 0.003 ? target : cur + diff * factor;
      animFloatRef.current = next;

      const dayIdx = hoveredDayIdxRef.current;
      if (Math.abs(next - lastCommittedAnim) > 0.002 || dayIdx !== lastCommittedDay) {
        lastCommittedAnim = next;
        lastCommittedDay = dayIdx;
        setResizeVisual({ animFloat: next, hoveredDayIdx: dayIdx });
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    const handlePointerMove = (e: PointerEvent) => {
      const pos = pointerToGridPos(e.clientX, e.clientY);
      if (!pos) return;
      targetFloatRef.current = pos.cursorFloat;
      hoveredDayIdxRef.current = pos.dayIdx;
    };

    const finishResize = () => {
      window.cancelAnimationFrame(rafId);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';

      const session = sessionRef.current;
      const finalDayIdx = hoveredDayIdxRef.current;
      sessionRef.current = null;
      setResizeSession(null);
      setResizeVisual(null);
      justResizedUntilRef.current = Date.now() + 200;

      if (!session) return;
      const startIdx = Math.min(session.fixedIdx, finalDayIdx);
      const endIdx = Math.max(session.fixedIdx, finalDayIdx);
      const startKey = gridStartDay.add(startIdx, 'day').format('YYYY-MM-DD');
      const endKey = gridStartDay.add(endIdx, 'day').format('YYYY-MM-DD');
      if (startKey !== session.origStartKey || endKey !== session.origEndKey) {
        onResizeTaskSpan(session.task, startKey, endKey);
      }
    };

    window.addEventListener('pointermove', handlePointerMove);
    window.addEventListener('pointerup', finishResize);
    window.addEventListener('pointercancel', finishResize);
    return () => {
      window.cancelAnimationFrame(rafId);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', finishResize);
      window.removeEventListener('pointercancel', finishResize);
    };
  }, [resizeSession, gridStartDay, numWeeks, onResizeTaskSpan]);

  const fluidOverlaySegments = useMemo(() => {
    if (!resizeSession || !resizeVisual) return [];
    const { fixedIdx, edge } = resizeSession;
    const anim = resizeVisual.animFloat;

    let spanStartFloat: number;
    let spanEndFloat: number;
    let activeIsRight: boolean;

    if (edge === 'end') {
      if (anim >= fixedIdx) {
        spanStartFloat = fixedIdx;
        spanEndFloat = Math.max(fixedIdx + 0.16, anim);
        activeIsRight = true;
      } else {
        spanStartFloat = anim;
        spanEndFloat = fixedIdx + 1;
        activeIsRight = false;
      }
    } else {
      if (anim <= fixedIdx + 1) {
        spanStartFloat = Math.min(fixedIdx + 0.84, anim);
        spanEndFloat = fixedIdx + 1;
        activeIsRight = false;
      } else {
        spanStartFloat = fixedIdx;
        spanEndFloat = anim;
        activeIsRight = true;
      }
    }

    const visStart = Math.max(0, spanStartFloat);
    const visEnd = Math.min(totalGridDays, spanEndFloat);
    if (visEnd <= visStart + 0.005) return [];

    const firstRow = Math.max(0, Math.floor(visStart / 7));
    const lastRow = Math.min(numWeeks - 1, Math.floor((visEnd - 0.0001) / 7));

    const segs: {
      row: number;
      leftPct: number;
      widthPct: number;
      continuesLeft: boolean;
      continuesRight: boolean;
      showTitle: boolean;
      isActiveLeftCap: boolean;
      isActiveRightCap: boolean;
    }[] = [];

    for (let r = firstRow; r <= lastRow; r += 1) {
      const rowStart = r * 7;
      const rowEnd = (r + 1) * 7;
      const s = Math.max(visStart, rowStart) - rowStart;
      const e = Math.min(visEnd, rowEnd) - rowStart;
      if (e <= s + 0.005) continue;

      const continuesLeft = spanStartFloat < rowStart - 0.001;
      const continuesRight = spanEndFloat > rowEnd + 0.001;
      segs.push({
        row: r,
        leftPct: (s / 7) * 100,
        widthPct: ((e - s) / 7) * 100,
        continuesLeft,
        continuesRight,
        showTitle: r === firstRow,
        isActiveLeftCap: !activeIsRight && !continuesLeft,
        isActiveRightCap: activeIsRight && !continuesRight,
      });
    }
    return segs;
  }, [resizeSession, resizeVisual, numWeeks, totalGridDays]);

  const resizeDateLabel = useMemo(() => {
    if (!resizeSession || !resizeVisual) return null;
    const sIdx = Math.min(resizeSession.fixedIdx, resizeVisual.hoveredDayIdx);
    const eIdx = Math.max(resizeSession.fixedIdx, resizeVisual.hoveredDayIdx);
    const sStr = gridStartDay.add(sIdx, 'day').format('MM.DD');
    const eStr = gridStartDay.add(eIdx, 'day').format('MM.DD');
    return sIdx === eIdx ? sStr : `${sStr} ~ ${eStr}`;
  }, [resizeSession, resizeVisual, gridStartDay]);

  const borderColor = 'var(--widget-grid-border)';
  const overflowTasks = activeOverflowKey
    ? layout.singleTasksByDay.get(activeOverflowKey) || []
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
        ref={gridRef}
        className="relative grid min-h-0 flex-1 overflow-hidden rounded-[2px]"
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
                  projectColors={projectColors}
                  theme={theme}
                  dateFontSize={dateFontSize}
                  taskFontSize={taskFontSize}
                  barHeight={barHeight}
                  trackPitch={trackPitch}
                  headerHeight={headerHeight}
                  borderColor={borderColor}
                  isLastCol={colIdx === 6}
                  isLastRow={weekIdx === layout.weeks.length - 1}
                  resizingTaskId={resizeSession?.task.id ?? null}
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
                    hiddenForResize={resizeSession?.task.id === seg.task.id}
                    onClick={(el) => handleSafeEdit(seg.task, el)}
                    onStartResize={(task, edge, cx, cy, barEl) =>
                      startRangeResize(task, edge, undefined, cx, cy, barEl)
                    }
                  />
                ))}
              </div>
            </div>
          );
        })}

        {/* 丝滑跟手拖动实时预览层（60fps 像素级拉伸 + 跨行流畅延伸） */}
        {resizeSession && fluidOverlaySegments.length > 0 && (() => {
          const { bg, textColor, textShadow } = resolveTaskBarStyle(
            resizeSession.color,
            Math.max(45, theme.taskBarOpacity),
            theme.taskTextOpacity,
            theme.taskTextColor,
            theme.tintColor,
            resizeSession.task.done,
          );
          const optical = getTaskFontOpticalStyle(taskFontSize);
          const rowHeightPct = 100 / numWeeks;

          return (
            <div className="pointer-events-none absolute inset-0 z-30">
              {fluidOverlaySegments.map((seg) => {
                const topOffset =
                  seg.row === resizeSession.originRow ? resizeSession.originTopPx : spanTopBase;
                const leftInset = seg.continuesLeft ? 0 : 4;
                const rightInset = seg.continuesRight ? 0 : 4;
                return (
                  <div
                    key={seg.row}
                    style={{
                      position: 'absolute',
                      top: `calc(${seg.row * rowHeightPct}% + ${topOffset}px)`,
                      left: `calc(${seg.leftPct}% + ${leftInset}px)`,
                      width: `max(12px, calc(${seg.widthPct}% - ${leftInset + rightInset}px))`,
                      height: `${resizeSession.originHeightPx}px`,
                      fontSize: `${taskFontSize}px`,
                      backgroundColor: bg,
                      color: textColor,
                      textShadow,
                      boxShadow:
                        '0 2px 8px rgba(0, 0, 0, 0.25), inset 0 0 0 1px rgba(255,255,255,0.68)',
                      ...optical,
                    }}
                    className={`widget-task-text flex items-center gap-1 px-1.5 leading-none ${
                      seg.continuesLeft ? 'rounded-l-none' : 'rounded-l-[2px]'
                    } ${seg.continuesRight ? 'rounded-r-none' : 'rounded-r-[2px]'}`}
                  >
                    {seg.isActiveLeftCap && (
                      <span className="absolute inset-y-0 left-0 w-[3px] rounded-l-[2px] bg-white/90" />
                    )}
                    {seg.showTitle && (
                      <span
                        className={`truncate ${resizeSession.task.done ? 'line-through' : ''}`}
                      >
                        {resizeSession.task.title}
                      </span>
                    )}
                    {seg.isActiveRightCap && (
                      <span className="absolute inset-y-0 right-0 w-[3px] rounded-r-[2px] bg-white/90" />
                    )}
                  </div>
                );
              })}
            </div>
          );
        })()}
      </div>

      {/* 拖动起止范围时的底部悬浮提示 */}
      {resizeDateLabel && (
        <div className="widget-glass-popover accent-text pointer-events-none absolute bottom-3 left-1/2 z-50 -translate-x-1/2 rounded-full px-3 py-1 text-[11px] font-medium">
          日程范围：{resizeDateLabel}
        </div>
      )}

      {/* 单日超出任务展开浮层 */}
      {overflowPresence.mounted && activeOverflowKey && (
        <div
          data-overflow-popover="true"
          onMouseDown={(e) => e.stopPropagation()}
          className={`widget-glass-popover absolute left-1/2 top-1/2 z-50 flex max-h-[calc(100vh-24px)] w-64 max-w-[calc(100vw-24px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl p-3 text-xs ${POPOVER_TRANSITION_CLASS} ${getPopoverVisibilityClass(overflowPresence.visible)}`}
        >
          <div className="mb-2 flex shrink-0 items-center justify-between border-b border-white/10 pb-1.5">
            <span className="font-medium">{activeOverflowKey} 全部事项</span>
            <button
              type="button"
              onClick={() => setOverflowDateKey(null)}
              className="rounded p-0.5 hover:bg-white/10"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="widget-scroll-hairline min-h-0 max-h-56 flex-1 space-y-1 overflow-y-auto">
            {overflowTasks.map((task) => {
              const { bg, textColor, textShadow } = resolveTaskBarStyle(
                resolveTaskColor(task, projects, defaultTaskColor, projectColors),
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
