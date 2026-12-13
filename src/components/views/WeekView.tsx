import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useDraggable, useDroppable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import { Bell, Check, Plus, Repeat } from 'lucide-react';
import {
  VikunjaProject,
  VikunjaTask,
  normalizeHexColor,
  parseVikunjaDate,
} from '../../types/vikunja';
import { WeekStartDay, WidgetThemeConfig } from '../../types/widget';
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
  getWeekStartDayjs,
  resolveTaskBarStyle,
  resolveTaskColor,
} from '../../utils/calendarGrid';

dayjs.extend(isoWeek);

interface WeekViewProps {
  anchorDate: Date;
  weekStartDay?: WeekStartDay;
  selectedDateKey: string | null;
  tasks: VikunjaTask[];
  projects: VikunjaProject[];
  projectColors?: Record<string, string>;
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
  hiddenForResize: boolean;
  onEdit: (el: HTMLElement) => void;
  onToggleDone: () => void;
  onStartResize: (
    task: VikunjaTask,
    edge: 'start' | 'end',
    dateKey: string,
    clientX: number,
    barEl: HTMLElement | null,
  ) => void;
}> = ({
  task,
  dateKey,
  color,
  theme,
  taskFontSize,
  hiddenForResize,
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
        opacity: hiddenForResize ? 0.25 : isDragging ? 0.35 : 1,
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
          onStartResize(task, 'start', dateKey, e.clientX, e.currentTarget.parentElement);
        }}
        onClick={(e) => e.stopPropagation()}
        className="absolute inset-y-0 left-0 z-20 flex w-2.5 cursor-ew-resize items-center justify-start pl-[1px] opacity-0 transition group-hover:opacity-100"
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
          onStartResize(task, 'end', dateKey, e.clientX, e.currentTarget.parentElement);
        }}
        onClick={(e) => e.stopPropagation()}
        className="absolute inset-y-0 right-0 z-20 flex w-2.5 cursor-ew-resize items-center justify-end pr-[1px] opacity-0 transition group-hover:opacity-100"
        title="向右拖动延长结束日期"
      >
        <span className="h-3 w-[2px] rounded-full bg-current/70" />
      </div>
    </div>
  );
};

const DroppableWeekColumn: React.FC<{
  day: dayjs.Dayjs;
  weekdayLabel: string;
  isSelected: boolean;
  isNarrow: boolean;
  isLast: boolean;
  tasks: VikunjaTask[];
  projects: VikunjaProject[];
  projectColors?: Record<string, string>;
  theme: WidgetThemeConfig;
  showChineseCalendar: boolean;
  showWeather: boolean;
  createTriggerMode: 'click_selected' | 'double_click';
  dayForecast?: DayWeatherForecast;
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
    barEl: HTMLElement | null,
  ) => void;
}> = ({
  day,
  weekdayLabel,
  isSelected,
  isNarrow,
  isLast,
  tasks,
  projects,
  projectColors,
  theme,
  showChineseCalendar,
  showWeather,
  createTriggerMode,
  dayForecast,
  resizingTaskId,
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
  const hasMetaRow = showChineseCalendar || showWeather;

  const plusButtonEl = (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        const colEl = e.currentTarget.closest('.group\\/wcol') as HTMLElement | null;
        onDoubleClickCreate(colEl || e.currentTarget);
      }}
      className={
        isNarrow
          ? 'inline-flex h-4 w-4 shrink-0 items-center justify-center rounded bg-slate-900/80 text-white opacity-0 shadow-sm transition hover:bg-slate-800/95 group-hover/wcol:opacity-100'
          : 'pointer-events-none absolute right-0 top-1/2 z-10 inline-flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded bg-slate-900/80 text-white opacity-0 shadow-sm transition hover:bg-slate-800/95 group-hover/wcol:pointer-events-auto group-hover/wcol:opacity-100'
      }
      title={`在 ${dateKey} 新建事件`}
    >
      <Plus className="h-2.5 w-2.5" />
    </button>
  );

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
      {isNarrow ? (
        <div
          style={{ fontSize: `${dateFontSize}px` }}
          className="mb-1.5 flex shrink-0 items-center justify-between gap-1 whitespace-nowrap"
        >
          <div className="flex min-w-0 items-center gap-1 whitespace-nowrap">
            <span className="shrink-0 whitespace-nowrap font-medium opacity-85">
              {weekdayLabel}
            </span>
            <span
              className={
                isToday
                  ? 'inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-1.5 py-0.5 font-bold leading-none no-text-shadow'
                  : 'shrink-0 whitespace-nowrap font-semibold'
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
          <div className="flex shrink-0 items-center gap-1 whitespace-nowrap">
            {cnInfo && (
              <span
                style={{ fontSize: `${Math.max(8.5, dateFontSize - 1.5)}px` }}
                className={`whitespace-nowrap ${cnInfo.isJieQi ? 'accent-text font-medium' : 'opacity-75'}`}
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
                className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap opacity-80"
                title={dayForecast.text}
              >
                {renderWeatherIcon(dayForecast.dayText, 'h-2.5 w-2.5 shrink-0')}
                {dayForecast.highTemp !== null && <span>{dayForecast.highTemp}°</span>}
              </span>
            )}
            {plusButtonEl}
          </div>
        </div>
      ) : (
        <div
          style={{ fontSize: `${dateFontSize}px` }}
          className="mb-1.5 flex shrink-0 flex-col gap-0.5"
        >
          {/* 第一行：周几 + 日期（悬浮 + 按钮以右上角浮层形式出现，避免挤压文字） */}
          <div className="relative flex items-center justify-between gap-1 whitespace-nowrap leading-none">
            <div className="flex min-w-0 items-center gap-1 whitespace-nowrap">
              <span className="shrink-0 whitespace-nowrap font-medium opacity-85">
                {weekdayLabel}
              </span>
              <span
                className={
                  isToday
                    ? 'inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-1.5 py-0.5 font-bold leading-none no-text-shadow'
                    : 'shrink-0 whitespace-nowrap font-semibold'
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
            {plusButtonEl}
          </div>

          {/* 第二行：农历/休班 与 天气分列左右，互不挤压 */}
          {hasMetaRow && (
            <div className="flex min-h-[15px] items-center justify-between gap-1 whitespace-nowrap leading-none">
              <div className="flex min-w-0 items-center gap-1">
                {cnInfo && (
                  <span
                    style={{ fontSize: `${Math.max(8.5, dateFontSize - 1.5)}px` }}
                    className={`truncate whitespace-nowrap ${
                      cnInfo.isJieQi ? 'accent-text font-medium' : 'opacity-75'
                    }`}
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
              </div>
              {dayForecast && (
                <span
                  style={{ fontSize: `${Math.max(8.5, dateFontSize - 2.5)}px` }}
                  className="inline-flex shrink-0 items-center gap-0.5 whitespace-nowrap opacity-80"
                  title={dayForecast.text}
                >
                  {renderWeatherIcon(dayForecast.dayText, 'h-2.5 w-2.5 shrink-0')}
                  {dayForecast.highTemp !== null && <span>{dayForecast.highTemp}°</span>}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      <div className="widget-scroll-hairline flex flex-1 flex-col gap-1 overflow-y-auto pr-0.5">
        {tasks.map((task) => (
          <DraggableWeekCard
            key={task.id}
            task={task}
            dateKey={dateKey}
            color={resolveTaskColor(task, projects, defaultTaskColor, projectColors)}
            theme={theme}
            taskFontSize={taskFontSize}
            hiddenForResize={resizingTaskId === task.id}
            onEdit={(el) => onEditTask(task, el)}
            onToggleDone={() => onToggleDone(task)}
            onStartResize={onStartResize}
          />
        ))}
      </div>
    </div>
  );
};

interface WeekFluidSession {
  task: VikunjaTask;
  edge: 'start' | 'end';
  origStartKey: string;
  origEndKey: string;
  fixedIdx: number;
  topPx: number;
  heightPx: number;
  color: string;
}

interface WeekFluidVisual {
  animCol: number;
  hoveredCol: number;
}

export const WeekView: React.FC<WeekViewProps> = ({
  anchorDate,
  weekStartDay = 'monday',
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
  const containerRef = useRef<HTMLDivElement | null>(null);
  const columnsGridRef = useRef<HTMLDivElement | null>(null);
  const isNarrow = false;
  const [resizeSession, setResizeSession] = useState<WeekFluidSession | null>(null);
  const [resizeVisual, setResizeVisual] = useState<WeekFluidVisual | null>(null);

  const sessionRef = useRef<WeekFluidSession | null>(null);
  const targetColRef = useRef<number>(0);
  const animColRef = useRef<number>(0);
  const hoveredColRef = useRef<number>(0);
  const justResizedUntilRef = useRef(0);
  const weather = useWeatherStore((s) => s.weather);

  const shortWeekdays = useMemo(
    () =>
      weekStartDay === 'sunday'
        ? ['周日', '周一', '周二', '周三', '周四', '周五', '周六']
        : ['周一', '周二', '周三', '周四', '周五', '周六', '周日'],
    [weekStartDay],
  );

  const weekDays = useMemo(() => {
    const start = getWeekStartDayjs(anchorDate, weekStartDay);
    return Array.from({ length: 7 }, (_, i) => start.add(i, 'day'));
  }, [anchorDate, weekStartDay]);

  const weekFirstDay = weekDays[0].startOf('day');
  const defaultTaskColor = theme.defaultTaskColor || theme.accentColor;
  const taskFontSize = theme.taskFontSize || 11;

  const clientXToWeekPos = (clientX: number) => {
    const el = columnsGridRef.current || containerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return null;
    const colFloat = Math.max(0, Math.min(7, ((clientX - rect.left) / rect.width) * 7));
    const colIdx = Math.max(0, Math.min(6, Math.floor(colFloat)));
    return { colFloat, colIdx };
  };

  const startRangeResize = (
    task: VikunjaTask,
    edge: 'start' | 'end',
    fallbackDateKey: string | undefined,
    clientX: number,
    barEl: HTMLElement | null,
  ) => {
    const span = getTaskSpanRange(task);
    const origStartKey =
      span.isMultiDay && span.startDay
        ? span.startDay.format('YYYY-MM-DD')
        : span.anchorDay?.format('YYYY-MM-DD') || fallbackDateKey || dayjs().format('YYYY-MM-DD');
    const origEndKey =
      span.isMultiDay && span.endDay ? span.endDay.format('YYYY-MM-DD') : origStartKey;

    const origStartIdx = dayjs(origStartKey).startOf('day').diff(weekFirstDay, 'day');
    const origEndIdx = dayjs(origEndKey).startOf('day').diff(weekFirstDay, 'day');
    const fixedIdx = edge === 'start' ? origEndIdx : origStartIdx;
    const activeIdx = edge === 'start' ? origStartIdx : origEndIdx;
    const initCol = edge === 'start' ? origStartIdx : origEndIdx + 1;

    let topPx = 28;
    let heightPx = taskFontSize + 7;
    const containerEl = containerRef.current;
    if (containerEl && barEl) {
      const barRect = barEl.getBoundingClientRect();
      topPx = Math.max(
        4,
        barRect.top - containerEl.getBoundingClientRect().top,
      );
      if (barRect.height > 4) {
        heightPx = Math.max(14, Math.round(barRect.height * 10) / 10);
      }
    }

    const session: WeekFluidSession = {
      task,
      edge,
      origStartKey,
      origEndKey,
      fixedIdx,
      topPx,
      heightPx,
      color: resolveTaskColor(task, projects, defaultTaskColor, projectColors),
    };

    const ptr = clientXToWeekPos(clientX);
    sessionRef.current = session;
    animColRef.current = initCol;
    targetColRef.current = ptr ? ptr.colFloat : initCol;
    hoveredColRef.current = Math.max(0, Math.min(6, activeIdx));
    setResizeSession(session);
    setResizeVisual({ animCol: initCol, hoveredCol: hoveredColRef.current });
  };

  useEffect(() => {
    if (!resizeSession) return;
    document.body.style.cursor = 'ew-resize';
    document.body.style.userSelect = 'none';

    let rafId = 0;
    let lastTime = performance.now();
    let lastAnim = animColRef.current;
    let lastCol = hoveredColRef.current;

    const tick = (now: number) => {
      const dt = Math.max(0.001, Math.min(0.05, (now - lastTime) / 1000));
      lastTime = now;
      const target = targetColRef.current;
      const cur = animColRef.current;
      const diff = target - cur;
      const next = Math.abs(diff) < 0.003 ? target : cur + diff * (1 - Math.exp(-32 * dt));
      animColRef.current = next;

      if (Math.abs(next - lastAnim) > 0.002 || hoveredColRef.current !== lastCol) {
        lastAnim = next;
        lastCol = hoveredColRef.current;
        setResizeVisual({ animCol: next, hoveredCol: lastCol });
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);

    const handleMove = (e: PointerEvent) => {
      if (isNarrow) {
        const el = document
          .elementFromPoint(e.clientX, e.clientY)
          ?.closest('[data-date-key]') as HTMLElement | null;
        const hoveredKey = el?.dataset.dateKey;
        if (hoveredKey) {
          const idx = dayjs(hoveredKey).startOf('day').diff(weekFirstDay, 'day');
          if (idx >= 0 && idx <= 6) {
            hoveredColRef.current = idx;
            targetColRef.current = idx + 0.5;
          }
        }
        return;
      }
      const pos = clientXToWeekPos(e.clientX);
      if (!pos) return;
      targetColRef.current = pos.colFloat;
      hoveredColRef.current = pos.colIdx;
    };

    const finish = () => {
      window.cancelAnimationFrame(rafId);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';

      const session = sessionRef.current;
      const finalCol = hoveredColRef.current;
      sessionRef.current = null;
      setResizeSession(null);
      setResizeVisual(null);
      justResizedUntilRef.current = Date.now() + 200;

      if (!session) return;
      const startIdx = Math.min(session.fixedIdx, finalCol);
      const endIdx = Math.max(session.fixedIdx, finalCol);
      const startKey = weekFirstDay.add(startIdx, 'day').format('YYYY-MM-DD');
      const endKey = weekFirstDay.add(endIdx, 'day').format('YYYY-MM-DD');
      if (startKey !== session.origStartKey || endKey !== session.origEndKey) {
        onResizeTaskSpan(session.task, startKey, endKey);
      }
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    return () => {
      window.cancelAnimationFrame(rafId);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
    };
  }, [resizeSession, isNarrow, weekFirstDay, onResizeTaskSpan]);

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

    for (const task of tasks) {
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
            color: resolveTaskColor(task, projects, defaultTaskColor, projectColors),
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
  }, [tasks, weekDays, projects, projectColors, defaultTaskColor]);

  const fluidBarGeom = useMemo(() => {
    if (!resizeSession || !resizeVisual || isNarrow) return null;
    const { fixedIdx, edge } = resizeSession;
    const anim = resizeVisual.animCol;

    let startF: number;
    let endF: number;
    if (edge === 'end') {
      if (anim >= fixedIdx) {
        startF = fixedIdx;
        endF = Math.max(fixedIdx + 0.16, anim);
      } else {
        startF = anim;
        endF = fixedIdx + 1;
      }
    } else {
      if (anim <= fixedIdx + 1) {
        startF = Math.min(fixedIdx + 0.84, anim);
        endF = fixedIdx + 1;
      } else {
        startF = fixedIdx;
        endF = anim;
      }
    }

    const visS = Math.max(0, startF);
    const visE = Math.min(7, endF);
    if (visE <= visS + 0.01) return null;
    return {
      leftPct: (visS / 7) * 100,
      widthPct: ((visE - visS) / 7) * 100,
    };
  }, [resizeSession, resizeVisual, isNarrow]);

  const resizeDateLabel = useMemo(() => {
    if (!resizeSession || !resizeVisual) return null;
    const sIdx = Math.min(resizeSession.fixedIdx, resizeVisual.hoveredCol);
    const eIdx = Math.max(resizeSession.fixedIdx, resizeVisual.hoveredCol);
    const sStr = weekFirstDay.add(sIdx, 'day').format('MM.DD');
    const eStr = weekFirstDay.add(eIdx, 'day').format('MM.DD');
    return sIdx === eIdx ? sStr : `${sStr} ~ ${eStr}`;
  }, [resizeSession, resizeVisual, weekFirstDay]);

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
          {spanningTasks.map(
            ({ task, startCol, spanCols, continuesLeft, continuesRight, color }) => {
              const { bg, textColor, textShadow } = resolveTaskBarStyle(
                color,
                theme.taskBarOpacity,
                theme.taskTextOpacity,
                theme.taskTextColor,
                theme.tintColor,
                task.done,
              );
              const optical = getTaskFontOpticalStyle(taskFontSize);
              const isHidden = resizeSession?.task.id === task.id && !isNarrow;
              return (
                <div key={task.id} className="grid grid-cols-7">
                  <div
                    onClick={(e) => handleSafeEdit(task, e.currentTarget)}
                    style={{
                      gridColumn: `${startCol + 1} / span ${spanCols}`,
                      backgroundColor: bg,
                      color: textColor,
                      textShadow,
                      opacity: isHidden ? 0.2 : 1,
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
                          startRangeResize(
                            task,
                            'start',
                            undefined,
                            e.clientX,
                            e.currentTarget.parentElement,
                          );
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
                          startRangeResize(
                            task,
                            'end',
                            undefined,
                            e.clientX,
                            e.currentTarget.parentElement,
                          );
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
            },
          )}
        </div>
      )}

      {/* 7 列纵向看板（窄窗自动切单列流） */}
      <div
        ref={columnsGridRef}
        className={`min-h-0 flex-1 overflow-hidden rounded-[2px] ${
          isNarrow ? 'widget-scroll-hairline flex flex-col overflow-y-auto' : 'grid grid-cols-7'
        }`}
        style={{ border: `1px solid ${borderColor}` }}
      >
        {weekDays.map((day, idx) => {
          const dk = day.format('YYYY-MM-DD');
          return (
            <DroppableWeekColumn
              key={dk}
              day={day}
              weekdayLabel={shortWeekdays[idx]}
              isSelected={dk === selectedDateKey}
              isNarrow={isNarrow}
              isLast={idx === 6}
              tasks={tasksByDay.get(dk) || []}
              projects={projects}
              projectColors={projectColors}
              theme={theme}
              showChineseCalendar={showChineseCalendar}
              showWeather={showWeather}
              createTriggerMode={createTriggerMode}
              dayForecast={showWeather ? weather?.forecasts?.[dk] : undefined}
              resizingTaskId={resizeSession?.task.id ?? null}
              onSelect={() => onSelectDate(dk)}
              onDoubleClickCreate={(el) => onCreateAtDate(dk, el)}
              onEditTask={handleSafeEdit}
              onToggleDone={onToggleDone}
              onStartResize={startRangeResize}
            />
          );
        })}
      </div>

      {/* 周视图丝滑跟手实时拉伸预览条 */}
      {resizeSession && fluidBarGeom && (() => {
        const { bg, textColor, textShadow } = resolveTaskBarStyle(
          resizeSession.color,
          Math.max(50, theme.taskBarOpacity),
          theme.taskTextOpacity,
          theme.taskTextColor,
          theme.tintColor,
          resizeSession.task.done,
        );
        const optical = getTaskFontOpticalStyle(taskFontSize);
        return (
          <div className="pointer-events-none absolute inset-0 z-30">
            <div
              style={{
                position: 'absolute',
                top: `${resizeSession.topPx}px`,
                left: `calc(${fluidBarGeom.leftPct}% + 3px)`,
                width: `max(16px, calc(${fluidBarGeom.widthPct}% - 6px))`,
                height: `${resizeSession.heightPx}px`,
                fontSize: `${taskFontSize}px`,
                backgroundColor: bg,
                color: textColor,
                textShadow,
                boxShadow:
                  '0 2px 8px rgba(0, 0, 0, 0.28), inset 0 0 0 1px rgba(255,255,255,0.68)',
                ...optical,
              }}
              className="widget-task-text flex items-center rounded-[3px] px-2 leading-none"
            >
              <span className={`truncate ${resizeSession.task.done ? 'line-through' : ''}`}>
                {resizeSession.task.title}
              </span>
            </div>
          </div>
        );
      })()}

      {resizeDateLabel && (
        <div className="widget-glass-popover accent-text pointer-events-none absolute bottom-3 left-1/2 z-50 -translate-x-1/2 rounded-full px-3 py-1 text-[11px] font-medium">
          日程范围：{resizeDateLabel}
        </div>
      )}
    </div>
  );
};
