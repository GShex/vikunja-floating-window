import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import { Bell, Check, Plus, Repeat } from 'lucide-react';
import {
  VIKUNJA_EMPTY_DATE,
  VikunjaProject,
  VikunjaTask,
  normalizeHexColor,
  parseVikunjaDate,
} from '../../types/vikunja';
import { WidgetThemeConfig } from '../../types/widget';
import { getChineseCalendarInfo } from '../../utils/chineseLunar';
import { useHolidayStore } from '../../services/holidaySubscription';
import {
  DayWeatherForecast,
  renderWeatherIcon,
  useWeatherStore,
} from '../../services/weatherService';
import {
  getTaskFontOpticalStyle,
  getTaskSpanRange,
  resolveTaskBarStyle,
  resolveTaskColor,
} from '../../utils/calendarGrid';

dayjs.extend(isoWeek);

const SHORT_WEEKDAYS = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];

interface WeekViewProps {
  anchorDate: Date;
  selectedDateKey: string;
  tasks: VikunjaTask[];
  projects: VikunjaProject[];
  theme: WidgetThemeConfig;
  showChineseCalendar: boolean;
  showWeather: boolean;
  createTriggerMode?: 'click_selected' | 'double_click';
  onSelectDate: (dateKey: string) => void;
  onCreateAtDate: (dateKey: string, el: HTMLElement) => void;
  onEditTask: (task: VikunjaTask, el: HTMLElement) => void;
  onToggleDone: (task: VikunjaTask) => void;
  onResizeTaskSpan: (task: VikunjaTask, startDateKey: string, endDateKey: string) => void;
}

const PRIORITY_COLORS: Record<number, string> = {
  1: '#94a3b8',
  2: '#38bdf8',
  3: '#f59e0b',
  4: '#f97316',
  5: '#ef4444',
};

const DraggableWeekCard: React.FC<{
  task: VikunjaTask;
  dateKey: string;
  color: string;
  theme: WidgetThemeConfig;
  taskFontSize: number;
  onEdit: (el: HTMLElement) => void;
  onToggleDone: () => void;
  onStartResize: (task: VikunjaTask, edge: 'start' | 'end', dateKey: string) => void;
}> = ({
  task,
  dateKey,
  color,
  theme,
  taskFontSize,
  onEdit,
  onToggleDone,
  onStartResize,
}) => {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `week-${task.id}`,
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

  const dueDate = parseVikunjaDate(task.due_date);
  const timeStr = useMemo(() => {
    if (!dueDate) return null;
    const d = dayjs(dueDate);
    if (d.hour() === 23 && d.minute() === 59) return null;
    if (d.hour() === 0 && d.minute() === 0) return null;
    return d.format('HH:mm');
  }, [dueDate]);

  const hasRepeat = (task.repeat_after ?? 0) > 0 || task.repeat_mode === 1;
  const hasReminder = (task.reminders?.length ?? 0) > 0;
  const priColor = PRIORITY_COLORS[task.priority];

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={(e) => {
        e.stopPropagation();
        onEdit(e.currentTarget);
      }}
      style={{
        backgroundColor: bg,
        color: textColor,
        textShadow,
        transform: CSS.Translate.toString(transform),
        opacity: isDragging ? 0.35 : 1,
        fontSize: `${taskFontSize}px`,
        ...optical,
      }}
      className="widget-task-text group relative flex cursor-pointer flex-col gap-1 rounded-[4px] p-1.5 transition hover:brightness-105"
      title={task.title}
    >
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
        <span className="h-3 w-[2px] rounded-full bg-current/70" />
      </div>

      <div className="flex items-start gap-1.5">
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onToggleDone();
          }}
          className={`mt-[1px] flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border border-current/55 transition ${
            task.done ? 'bg-current/25' : 'hover:bg-current/15'
          }`}
        >
          {task.done && <Check className="h-2.5 w-2.5 stroke-[3]" />}
        </button>
        <span
          className={`line-clamp-2 flex-1 leading-snug ${
            task.done ? 'line-through' : ''
          }`}
        >
          {task.title}
        </span>
      </div>

      {(timeStr || priColor || hasRepeat || hasReminder || (task.labels?.length ?? 0) > 0) && (
        <div className="flex flex-wrap items-center gap-1.5 pl-5 text-[10px] opacity-80">
          {timeStr && <span className="font-mono">{timeStr}</span>}
          {priColor && (
            <span
              className="h-1.5 w-1.5 rounded-full"
              style={{ backgroundColor: priColor }}
              title={`优先级 ${task.priority}`}
            />
          )}
          {hasRepeat && <Repeat className="h-2.5 w-2.5" />}
          {hasReminder && <Bell className="h-2.5 w-2.5" />}
          {(task.labels || []).slice(0, 3).map((lb) => (
            <span
              key={lb.id}
              className="h-1.5 w-3 rounded-full"
              style={{
                backgroundColor: normalizeHexColor(lb.hex_color) || 'var(--widget-accent)',
              }}
              title={lb.title}
            />
          ))}
        </div>
      )}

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
        <span className="h-3 w-[2px] rounded-full bg-current/70" />
      </div>
    </div>
  );
};

const DroppableWeekColumn: React.FC<{
  day: dayjs.Dayjs;
  dayIdx: number;
  isSelected: boolean;
  isNarrow: boolean;
  isLast: boolean;
  tasks: VikunjaTask[];
  projects: VikunjaProject[];
  theme: WidgetThemeConfig;
  showChineseCalendar: boolean;
  createTriggerMode: 'click_selected' | 'double_click';
  dayForecast?: DayWeatherForecast;
  onSelect: () => void;
  onDoubleClickCreate: (el: HTMLElement) => void;
  onEditTask: (task: VikunjaTask, el: HTMLElement) => void;
  onToggleDone: (task: VikunjaTask) => void;
  onStartResize: (task: VikunjaTask, edge: 'start' | 'end', dateKey: string) => void;
}> = ({
  day,
  dayIdx,
  isSelected,
  isNarrow,
  isLast,
  tasks,
  projects,
  theme,
  showChineseCalendar,
  createTriggerMode,
  dayForecast,
  onSelect,
  onDoubleClickCreate,
  onEditTask,
  onToggleDone,
  onStartResize,
}) => {
  const dateKey = day.format('YYYY-MM-DD');
  const isToday = dateKey === dayjs().format('YYYY-MM-DD');
  const { setNodeRef, isOver } = useDroppable({
    id: `day-${dateKey}`,
    data: { dateKey },
  });

  const holidayVersion = useHolidayStore((s) => s.holidayVersion);
  const cnInfo = useMemo(
    () => (showChineseCalendar ? getChineseCalendarInfo(day.toDate()) : null),
    [day, showChineseCalendar, holidayVersion],
  );

  const borderColor = 'var(--widget-grid-border)';
  const dateFontSize = theme.dateFontSize || 12;
  const taskFontSize = theme.taskFontSize || 11;
  const defaultTaskColor = theme.defaultTaskColor || theme.accentColor;

  return (
    <div
      ref={setNodeRef}
      data-date-key={dateKey}
      onClick={(e) => {
        if (isSelected && createTriggerMode !== 'double_click') {
          onDoubleClickCreate(e.currentTarget);
        } else {
          onSelect();
        }
      }}
      onDoubleClick={(e) => onDoubleClickCreate(e.currentTarget)}
      style={{
        borderRight: !isNarrow && !isLast ? `1px solid ${borderColor}` : 'none',
        borderBottom: isNarrow && !isLast ? `1px solid ${borderColor}` : 'none',
        background: isOver
          ? 'var(--widget-accent-medium)'
          : isToday
            ? 'linear-gradient(180deg, var(--widget-accent-soft) 0%, rgba(255,255,255,0.03) 75%, transparent 100%)'
            : isSelected
              ? 'rgba(255, 255, 255, 0.08)'
              : 'transparent',
        boxShadow: isToday
          ? 'inset 0 2px 0 0 var(--widget-accent)'
          : isSelected
            ? 'inset 0 1.5px 0 0 var(--widget-accent-border)'
            : undefined,
      }}
      className="group/wcol flex min-h-0 flex-col p-1.5 transition-colors"
    >
      <div
        style={{ fontSize: `${dateFontSize}px` }}
        className="mb-1.5 flex shrink-0 items-center justify-between gap-1"
      >
        <div className="flex min-w-0 items-center gap-1">
          <span className="font-medium opacity-85">{SHORT_WEEKDAYS[dayIdx]}</span>
          <span
            className={
              isToday
                ? 'inline-flex items-center rounded-full px-1.5 py-0.5 font-bold leading-none no-text-shadow'
                : 'font-semibold'
            }
            style={
              isToday
                ? {
                    fontSize: `${Math.max(9.5, dateFontSize - 0.5)}px`,
                    backgroundColor: 'var(--widget-accent)',
                    color: 'var(--widget-accent-fg)',
                  }
                : undefined
            }
          >
            {day.format('MM.DD')}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {cnInfo && (
            <span
              style={{ fontSize: `${Math.max(8.5, dateFontSize - 1.5)}px` }}
              className={cnInfo.isJieQi ? 'accent-text font-medium' : 'opacity-75'}
            >
              {cnInfo.lunarText}
            </span>
          )}
          {cnInfo?.holidayBadge && (
            <span
              style={{
                width: `${Math.max(12, dateFontSize + 2)}px`,
                height: `${Math.max(12, dateFontSize + 2)}px`,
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
              className="inline-flex shrink-0 items-center justify-center rounded-[2px] font-bold no-text-shadow"
            >
              {cnInfo.holidayBadge}
            </span>
          )}
          {dayForecast && (
            <span
              style={{ fontSize: `${Math.max(8.5, dateFontSize - 2.5)}px` }}
              className="hidden items-center gap-0.5 opacity-80 sm:inline-flex group-hover/wcol:hidden"
              title={dayForecast.text}
            >
              {renderWeatherIcon(dayForecast.dayText, 'h-2.5 w-2.5')}
              {dayForecast.highTemp !== null && <span>{dayForecast.highTemp}°</span>}
            </span>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const colEl = e.currentTarget.closest('.group\\/wcol') as HTMLElement | null;
              onDoubleClickCreate(colEl || e.currentTarget);
            }}
            className="hidden h-3.5 w-3.5 items-center justify-center rounded hover:bg-white/20 group-hover/wcol:inline-flex"
            title={`在 ${dateKey} 新建事件`}
          >
            <Plus className="h-2.5 w-2.5" />
          </button>
        </div>
      </div>

      <div className="widget-scroll flex flex-1 flex-col gap-1 overflow-y-auto pr-0.5">
        {tasks.map((task) => (
          <DraggableWeekCard
            key={task.id}
            task={task}
            dateKey={dateKey}
            color={resolveTaskColor(task, projects, defaultTaskColor)}
            theme={theme}
            taskFontSize={taskFontSize}
            onEdit={(el) => onEditTask(task, el)}
            onToggleDone={() => onToggleDone(task)}
            onStartResize={onStartResize}
          />
        ))}
      </div>
    </div>
  );
};

interface WeekResizeState {
  task: VikunjaTask;
  fixedDateKey: string;
  currentDateKey: string;
}

export const WeekView: React.FC<WeekViewProps> = ({
  anchorDate,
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
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [isNarrow, setIsNarrow] = useState(false);
  const [resizeState, setResizeState] = useState<WeekResizeState | null>(null);
  const resizeStateRef = useRef<WeekResizeState | null>(null);
  const justResizedUntilRef = useRef(0);
  const weather = useWeatherStore((s) => s.weather);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        setIsNarrow(entry.contentRect.width < 520);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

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

    const initial: WeekResizeState = {
      task,
      fixedDateKey: edge === 'start' ? origEndKey : origStartKey,
      currentDateKey: edge === 'start' ? origStartKey : origEndKey,
    };
    resizeStateRef.current = initial;
    setResizeState(initial);
  };

  useEffect(() => {
    if (!resizeState) return;
    document.body.style.cursor = 'ew-resize';

    const handleMove = (e: PointerEvent) => {
      const el = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest('[data-date-key]') as HTMLElement | null;
      const hoveredKey = el?.dataset.dateKey;
      const cur = resizeStateRef.current;
      if (hoveredKey && cur && hoveredKey !== cur.currentDateKey) {
        const next: WeekResizeState = { ...cur, currentDateKey: hoveredKey };
        resizeStateRef.current = next;
        setResizeState(next);
      }
    };

    const finish = () => {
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

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    return () => {
      document.body.style.cursor = '';
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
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

  const weekDays = useMemo(() => {
    const start = dayjs(anchorDate).startOf('isoWeek');
    return Array.from({ length: 7 }, (_, i) => start.add(i, 'day'));
  }, [anchorDate]);

  const defaultTaskColor = theme.defaultTaskColor || theme.accentColor;
  const taskFontSize = theme.taskFontSize || 11;

  const { spanningTasks, tasksByDay } = useMemo(() => {
    const weekStart = weekDays[0].startOf('day');
    const weekEnd = weekDays[6].startOf('day');
    const spans: {
      task: VikunjaTask;
      startCol: number;
      spanCols: number;
      continuesLeft: boolean;
      continuesRight: boolean;
      color: string;
    }[] = [];
    const byDay = new Map<string, VikunjaTask[]>();

    for (const task of effectiveTasks) {
      const span = getTaskSpanRange(task);
      if (span.isMultiDay && span.startDay && span.endDay) {
        if (!span.endDay.isBefore(weekStart, 'day') && !span.startDay.isAfter(weekEnd, 'day')) {
          const clippedStart = span.startDay.isBefore(weekStart, 'day') ? weekStart : span.startDay;
          const clippedEnd = span.endDay.isAfter(weekEnd, 'day') ? weekEnd : span.endDay;
          const startCol = clippedStart.diff(weekStart, 'day');
          const spanCols = clippedEnd.diff(clippedStart, 'day') + 1;
          spans.push({
            task,
            startCol,
            spanCols,
            continuesLeft: span.startDay.isBefore(weekStart, 'day'),
            continuesRight: span.endDay.isAfter(weekEnd, 'day'),
            color: resolveTaskColor(task, projects, defaultTaskColor),
          });
        }
      } else if (span.anchorDay) {
        const key = span.anchorDay.format('YYYY-MM-DD');
        const list = byDay.get(key) || [];
        list.push(task);
        byDay.set(key, list);
      }
    }

    for (const [k, list] of byDay.entries()) {
      list.sort((a, b) => {
        if (a.done !== b.done) return a.done ? 1 : -1;
        if ((b.priority || 0) !== (a.priority || 0)) {
          return (b.priority || 0) - (a.priority || 0);
        }
        return (a.due_date || '').localeCompare(b.due_date || '');
      });
      byDay.set(k, list);
    }

    return { spanningTasks: spans, tasksByDay: byDay };
  }, [effectiveTasks, weekDays, projects, defaultTaskColor]);

  const handleSafeEdit = (task: VikunjaTask, el: HTMLElement) => {
    if (Date.now() < justResizedUntilRef.current) return;
    onEditTask(task, el);
  };

  const borderColor = 'var(--widget-grid-border)';

  return (
    <div ref={containerRef} className="relative mt-2 flex min-h-0 flex-1 flex-col">
      {/* 顶部跨天任务泳道 */}
      {spanningTasks.length > 0 && (
        <div
          className="mb-1.5 shrink-0 space-y-1 rounded-[2px] p-1"
          style={{ border: `1px solid ${borderColor}` }}
        >
          <div className="px-0.5 text-[10px] opacity-70">跨天事项</div>
          {spanningTasks.map(({ task, startCol, spanCols, continuesLeft, continuesRight, color }) => {
            const { bg, textColor, textShadow } = resolveTaskBarStyle(
              color,
              theme.taskBarOpacity,
              theme.taskTextOpacity,
              theme.taskTextColor,
              theme.tintColor,
              task.done,
            );
            const optical = getTaskFontOpticalStyle(taskFontSize);
            return (
              <div key={task.id} className="grid grid-cols-7">
                <div
                  onClick={(e) => handleSafeEdit(task, e.currentTarget)}
                  style={{
                    gridColumn: `${startCol + 1} / span ${spanCols}`,
                    backgroundColor: bg,
                    color: textColor,
                    textShadow,
                    height: `${taskFontSize + 7}px`,
                    fontSize: `${taskFontSize}px`,
                    ...optical,
                  }}
                  className="widget-task-text group relative flex cursor-pointer items-center rounded-[2px] px-1.5 hover:brightness-105"
                >
                  {!continuesLeft && (
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        startRangeResize(task, 'start');
                      }}
                      onClick={(e) => e.stopPropagation()}
                      className="absolute inset-y-0 left-0 z-20 flex w-2.5 cursor-ew-resize items-center justify-start pl-[1px] opacity-0 transition group-hover:opacity-100"
                    >
                      <span className="h-2.5 w-[2px] rounded-full bg-current/75" />
                    </div>
                  )}
                  <span className={`truncate ${task.done ? 'line-through' : ''}`}>
                    {task.title}
                  </span>
                  {!continuesRight && (
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        startRangeResize(task, 'end');
                      }}
                      onClick={(e) => e.stopPropagation()}
                      className="absolute inset-y-0 right-0 z-20 flex w-2.5 cursor-ew-resize items-center justify-end pr-[1px] opacity-0 transition group-hover:opacity-100"
                    >
                      <span className="h-2.5 w-[2px] rounded-full bg-current/75" />
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 7 列纵向看板（窄窗自动切单列流） */}
      <div
        className={`min-h-0 flex-1 overflow-hidden rounded-[2px] ${
          isNarrow
            ? 'widget-scroll flex flex-col overflow-y-auto'
            : 'grid grid-cols-7'
        }`}
        style={{ border: `1px solid ${borderColor}` }}
      >
        {weekDays.map((day, idx) => {
          const dk = day.format('YYYY-MM-DD');
          return (
            <DroppableWeekColumn
              key={dk}
              day={day}
              dayIdx={idx}
              isSelected={dk === selectedDateKey}
              isNarrow={isNarrow}
              isLast={idx === 6}
              tasks={tasksByDay.get(dk) || []}
              projects={projects}
              theme={theme}
              showChineseCalendar={showChineseCalendar}
              createTriggerMode={createTriggerMode}
              dayForecast={showWeather ? weather?.forecasts?.[dk] : undefined}
              onSelect={() => onSelectDate(dk)}
              onDoubleClickCreate={(el) => onCreateAtDate(dk, el)}
              onEditTask={handleSafeEdit}
              onToggleDone={onToggleDone}
              onStartResize={startRangeResize}
            />
          );
        })}
      </div>

      {resizeState && (
        <div className="widget-glass-popover accent-text pointer-events-none absolute bottom-3 left-1/2 z-50 -translate-x-1/2 rounded-full px-3 py-1 text-[11px] font-medium">
          日程范围：
          {resizeState.fixedDateKey <= resizeState.currentDateKey
            ? `${dayjs(resizeState.fixedDateKey).format('MM.DD')} ~ ${dayjs(resizeState.currentDateKey).format('MM.DD')}`
            : `${dayjs(resizeState.currentDateKey).format('MM.DD')} ~ ${dayjs(resizeState.fixedDateKey).format('MM.DD')}`}
        </div>
      )}
    </div>
  );
};
