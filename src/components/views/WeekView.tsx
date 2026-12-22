import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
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
  SpanningBarSegment,
  compareTaskDueOrder,
  computeTaskBarLayout,
  getTaskFontOpticalStyle,
  getTaskSpanRange,
  getWeekStartDayjs,
  isDateOnlyDueTime,
  resolveTaskBarStyle,
  resolveTaskColor,
} from '../../utils/calendarGrid';
import { DayTasksPopover } from '../layout/DayTasksPopover';

dayjs.extend(isoWeek);

interface WeekViewProps {
  anchorDate: Date;
  weekStartDay?: WeekStartDay;
  selectedDateKey: string | null;
  tasks: VikunjaTask[];
  projects: VikunjaProject[];
  projectColors?: Record<string, string>;
  theme: WidgetThemeConfig;
  taskBarHeight?: number | null;
  taskBarHeightAuto?: boolean;
  showChineseCalendar: boolean;
  showCommonFestivals?: boolean;
  showWeather: boolean;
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
  barHeight: number;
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
  barHeight,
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
    if (!dueDate || isDateOnlyDueTime(dueDate)) return null;
    return dayjs(dueDate).format('HH:mm');
  }, [dueDate]);

  const hasRepeat = (task.repeat_after ?? 0) > 0 || task.repeat_mode === 1;
  const hasReminder = (task.reminders?.length ?? 0) > 0;
  const priColor = PRIORITY_COLORS[task.priority];
  const lineH = Math.ceil(taskFontSize * 1.25);
  const hasMeta = Boolean(
    timeStr || priColor || hasRepeat || hasReminder || (task.labels?.length ?? 0) > 0,
  );
  const canShowMetaRow = hasMeta && barHeight >= lineH + 18;
  const canWrapTwoLines = canShowMetaRow
    ? barHeight >= 2 * lineH + 20
    : barHeight >= 2 * lineH + 8;
  const isCompactSingleLine = !canShowMetaRow && !canWrapTwoLines;

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={(e) => {
        e.stopPropagation();
        onEdit(e.currentTarget);
      }}
      onDoubleClick={(e) => e.stopPropagation()}
      style={{
        backgroundColor: bg,
        color: textColor,
        textShadow,
        transform: CSS.Translate.toString(transform),
        opacity: hiddenForResize ? 0 : isDragging ? 0.35 : 1,
        pointerEvents: hiddenForResize ? 'none' : undefined,
        height: `${barHeight}px`,
        fontSize: `${taskFontSize}px`,
        ...optical,
      }}
      className="widget-task-text group relative flex shrink-0 cursor-pointer items-center gap-1.5 overflow-hidden rounded-[3px] px-1.5 transition-[filter] hover:brightness-105"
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
        <span className="h-2.5 w-[2px] rounded-full bg-current/70" />
      </div>

      <button
        type="button"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onToggleDone();
        }}
        onDoubleClick={(e) => e.stopPropagation()}
        className={`relative z-30 flex shrink-0 items-center justify-center rounded-full border border-current/55 transition-opacity ${
          isCompactSingleLine ? 'h-3 w-3' : 'h-3.5 w-3.5'
        } ${task.done ? 'bg-current/25' : 'hover:bg-current/15'}`}
      >
        {task.done && (
          <Check className={`${isCompactSingleLine ? 'h-2 w-2' : 'h-2.5 w-2.5'} stroke-[3]`} />
        )}
      </button>

      {isCompactSingleLine ? (
        <>
          <span
            className={`min-w-0 flex-1 truncate leading-none ${
              task.done ? 'line-through' : ''
            }`}
          >
            {task.title}
          </span>
          {hasRepeat && <Repeat className="h-2.5 w-2.5 shrink-0 opacity-65" />}
        </>
      ) : (
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-[2px] overflow-hidden">
          <span
            className={`min-w-0 ${
              canWrapTwoLines ? 'line-clamp-2 leading-tight' : 'truncate leading-none'
            } ${task.done ? 'line-through' : ''}`}
          >
            {task.title}
          </span>

          {canShowMetaRow && (
            <div className="flex items-center gap-1.5 overflow-hidden whitespace-nowrap text-[10px] leading-none opacity-80">
              {timeStr && <span className="font-mono">{timeStr}</span>}
              {priColor && (
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: priColor }}
                  title={`优先级 ${task.priority}`}
                />
              )}
              {hasRepeat && <Repeat className="h-2.5 w-2.5 shrink-0" />}
              {hasReminder && <Bell className="h-2.5 w-2.5 shrink-0" />}
              {(task.labels || []).slice(0, 3).map((lb) => (
                <span
                  key={lb.id}
                  className="h-1.5 w-3 shrink-0 rounded-full"
                  style={{
                    backgroundColor: normalizeHexColor(lb.hex_color) || 'var(--widget-accent)',
                  }}
                  title={lb.title}
                />
              ))}
            </div>
          )}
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
        <span className="h-2.5 w-[2px] rounded-full bg-current/70" />
      </div>
    </div>
  );
};

const DraggableWeekSpanBar: React.FC<{
  seg: SpanningBarSegment;
  theme: WidgetThemeConfig;
  taskFontSize: number;
  barHeight: number;
  topPx: number;
  hiddenForResize: boolean;
  onClick: (el: HTMLElement) => void;
  onToggleDone: () => void;
  onStartResize: (
    task: VikunjaTask,
    edge: 'start' | 'end',
    clientX: number,
    barEl: HTMLElement | null,
  ) => void;
}> = ({
  seg,
  theme,
  taskFontSize,
  barHeight,
  topPx,
  hiddenForResize,
  onClick,
  onToggleDone,
  onStartResize,
}) => {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `week-span-${seg.task.id}`,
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

  const dueDate = parseVikunjaDate(seg.task.due_date);
  const timeStr = useMemo(() => {
    if (!dueDate || isDateOnlyDueTime(dueDate)) return null;
    return dayjs(dueDate).format('HH:mm');
  }, [dueDate]);

  const hasRepeat = (seg.task.repeat_after ?? 0) > 0 || seg.task.repeat_mode === 1;
  const hasReminder = (seg.task.reminders?.length ?? 0) > 0;
  const priColor = PRIORITY_COLORS[seg.task.priority];
  const lineH = Math.ceil(taskFontSize * 1.25);
  const hasMeta = Boolean(
    timeStr || priColor || hasRepeat || hasReminder || (seg.task.labels?.length ?? 0) > 0,
  );
  const canShowMetaRow = hasMeta && barHeight >= lineH + 18;
  const canWrapTwoLines = canShowMetaRow
    ? barHeight >= 2 * lineH + 20
    : barHeight >= 2 * lineH + 8;
  const isCompactSingleLine = !canShowMetaRow && !canWrapTwoLines;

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
      onDoubleClick={(e) => e.stopPropagation()}
      style={{
        left: `calc(${leftPct}% + ${seg.continuesLeft ? 0 : 6}px)`,
        width: `calc(${widthPct}% - ${(seg.continuesLeft ? 0 : 6) + (seg.continuesRight ? 0 : 6)}px)`,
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
      className="widget-task-text group pointer-events-auto absolute z-10 flex cursor-pointer items-center gap-1.5 overflow-hidden rounded-[3px] px-1.5 hover:brightness-105"
      title={seg.task.title}
    >
      {!seg.continuesLeft && (
        <div
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            onStartResize(seg.task, 'start', e.clientX, e.currentTarget.parentElement);
          }}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          className="absolute inset-y-0 left-0 z-20 flex w-2.5 cursor-ew-resize items-center justify-start pl-[1px] opacity-0 transition group-hover:opacity-100"
          title="拖动调整开始日期"
        >
          <span className="h-2.5 w-[2px] rounded-full bg-current/75" />
        </div>
      )}

      <button
        type="button"
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          onToggleDone();
        }}
        onDoubleClick={(e) => e.stopPropagation()}
        className={`relative z-30 flex shrink-0 items-center justify-center rounded-full border border-current/55 transition-opacity ${
          isCompactSingleLine ? 'h-3 w-3' : 'h-3.5 w-3.5'
        } ${seg.task.done ? 'bg-current/25' : 'hover:bg-current/15'}`}
      >
        {seg.task.done && (
          <Check className={`${isCompactSingleLine ? 'h-2 w-2' : 'h-2.5 w-2.5'} stroke-[3]`} />
        )}
      </button>

      {isCompactSingleLine ? (
        <>
          <span
            className={`min-w-0 flex-1 truncate leading-none ${
              seg.task.done ? 'line-through' : ''
            }`}
          >
            {seg.task.title}
          </span>
          {hasRepeat && <Repeat className="h-2.5 w-2.5 shrink-0 opacity-65" />}
        </>
      ) : (
        <div className="flex min-w-0 flex-1 flex-col justify-center gap-[2px] overflow-hidden">
          <span
            className={`min-w-0 ${
              canWrapTwoLines ? 'line-clamp-2 leading-tight' : 'truncate leading-none'
            } ${seg.task.done ? 'line-through' : ''}`}
          >
            {seg.task.title}
          </span>

          {canShowMetaRow && (
            <div className="flex items-center gap-1.5 overflow-hidden whitespace-nowrap text-[10px] leading-none opacity-80">
              {timeStr && <span className="font-mono">{timeStr}</span>}
              {priColor && (
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                  style={{ backgroundColor: priColor }}
                  title={`优先级 ${seg.task.priority}`}
                />
              )}
              {hasRepeat && <Repeat className="h-2.5 w-2.5 shrink-0" />}
              {hasReminder && <Bell className="h-2.5 w-2.5 shrink-0" />}
              {(seg.task.labels || []).slice(0, 3).map((lb) => (
                <span
                  key={lb.id}
                  className="h-1.5 w-3 shrink-0 rounded-full"
                  style={{
                    backgroundColor: normalizeHexColor(lb.hex_color) || 'var(--widget-accent)',
                  }}
                  title={lb.title}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {!seg.continuesRight && (
        <div
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            onStartResize(seg.task, 'end', e.clientX, e.currentTarget.parentElement);
          }}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
          className="absolute inset-y-0 right-0 z-20 flex w-2.5 cursor-ew-resize items-center justify-end pr-[1px] opacity-0 transition group-hover:opacity-100"
          title="拖动调整结束日期"
        >
          <span className="h-2.5 w-[2px] rounded-full bg-current/75" />
        </div>
      )}
    </div>
  );
};

const DroppableWeekColumn: React.FC<{
  day: dayjs.Dayjs;
  weekdayLabel: string;
  isSelected: boolean;
  isLast: boolean;
  visibleSpanTracks: number;
  visibleTasks: VikunjaTask[];
  projects: VikunjaProject[];
  projectColors?: Record<string, string>;
  theme: WidgetThemeConfig;
  dateFontSize: number;
  taskFontSize: number;
  barHeight: number;
  trackPitch: number;
  headerHeight: number;
  headerRow1Height: number;
  headerRow2Height: number;
  hasMetaRow: boolean;
  showChineseCalendar: boolean;
  showCommonFestivals: boolean;
  dayForecast?: DayWeatherForecast;
  resizingTaskId: number | null;
  onSelect: () => void;
  onCreateAtDate: (el: HTMLElement) => void;
  onOpenDayTasks: () => void;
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
  isLast,
  visibleSpanTracks,
  visibleTasks,
  projects,
  projectColors,
  theme,
  dateFontSize,
  taskFontSize,
  barHeight,
  trackPitch,
  headerHeight,
  headerRow1Height,
  headerRow2Height,
  hasMetaRow,
  showChineseCalendar,
  showCommonFestivals,
  dayForecast,
  resizingTaskId,
  onSelect,
  onCreateAtDate,
  onOpenDayTasks,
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
    () => (showChineseCalendar ? getChineseCalendarInfo(day.toDate(), showCommonFestivals) : null),
    [day, showChineseCalendar, showCommonFestivals, holidayVersion],
  );

  const borderColor = 'var(--widget-grid-border)';
  const defaultTaskColor = theme.defaultTaskColor || theme.accentColor;

  return (
    <div
      ref={setNodeRef}
      data-date-key={dateKey}
      onClick={() => onSelect()}
      onDoubleClick={() => onOpenDayTasks()}
      style={{
        borderRight: !isLast ? `1px solid ${borderColor}` : 'none',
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
        style={{ height: `${headerHeight}px`, fontSize: `${dateFontSize}px` }}
        className="mb-1.5 flex shrink-0 flex-col gap-[2px]"
      >
        {/* 第一行：周几 + 日期（悬浮 + 按钮以右上角浮层形式出现，避免挤压文字） */}
        <div
          style={{ height: `${headerRow1Height}px` }}
          className="relative flex shrink-0 items-center justify-between gap-1 whitespace-nowrap leading-none"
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
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const colEl = e.currentTarget.closest('.group\\/wcol') as HTMLElement | null;
              onCreateAtDate(colEl || e.currentTarget);
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            className="pointer-events-none absolute right-0 top-1/2 z-10 inline-flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded bg-slate-900/80 text-white opacity-0 shadow-sm transition hover:bg-slate-800/95 group-hover/wcol:pointer-events-auto group-hover/wcol:opacity-100"
            title={`在 ${dateKey} 新建事件`}
          >
            <Plus className="h-2.5 w-2.5" />
          </button>
        </div>

        {/* 第二行：农历/休班 与 天气分列左右，互不挤压 */}
        {hasMetaRow && (
          <div
            style={{ height: `${headerRow2Height}px` }}
            className="flex shrink-0 items-center justify-between gap-1 whitespace-nowrap leading-none"
          >
            <div className="flex min-w-0 items-center gap-1">
              {cnInfo && (
                <span
                  style={{ fontSize: `${Math.max(8.5, dateFontSize - 1.5)}px` }}
                  title={cnInfo.lunarTitle || undefined}
                  className={`truncate whitespace-nowrap ${
                    cnInfo.isHighlighted ? 'accent-text font-medium' : 'opacity-75'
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

      <div
        className="flex min-h-0 flex-1 flex-col gap-[3px] overflow-hidden"
        style={{
          paddingTop: visibleSpanTracks > 0 ? `${visibleSpanTracks * trackPitch}px` : undefined,
        }}
      >
        {visibleTasks.map((task) => (
          <DraggableWeekCard
            key={task.id}
            task={task}
            dateKey={dateKey}
            color={resolveTaskColor(
              task,
              projects,
              defaultTaskColor,
              projectColors,
              theme.taskColorMode || 'project',
            )}
            theme={theme}
            taskFontSize={taskFontSize}
            barHeight={barHeight}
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
  taskBarHeight,
  taskBarHeightAuto = true,
  showChineseCalendar,
  showCommonFestivals = false,
  showWeather,
  onSelectDate,
  onCreateAtDate,
  onEditTask,
  onToggleDone,
  onResizeTaskSpan,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const columnsGridRef = useRef<HTMLDivElement | null>(null);
  const [dayTasksDateKey, setDayTasksDateKey] = useState<string | null>(null);
  const [gridInnerHeight, setGridInnerHeight] = useState(0);
  const [resizeSession, setResizeSession] = useState<WeekFluidSession | null>(null);
  const [resizeVisual, setResizeVisual] = useState<WeekFluidVisual | null>(null);

  useLayoutEffect(() => {
    const el = columnsGridRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.round(el.clientHeight);
      if (next > 0) {
        setGridInnerHeight((prev) => (prev === next ? prev : next));
      }
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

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
  const dateFontSize = theme.dateFontSize || 12;
  const taskFontSize = theme.taskFontSize || 11;
  const autoBarHeight = 33;
  const gap = 3;
  const hasMetaRow = showChineseCalendar || showWeather;
  const headerRow1Height = dateFontSize + 6;
  const headerRow2Height = Math.max(15, dateFontSize + 3);
  const headerHeight = hasMetaRow ? headerRow1Height + 2 + headerRow2Height : headerRow1Height;
  const spanTopBase = 6 + headerHeight + 6;
  const availableListHeight = gridInnerHeight > 0 ? Math.max(0, gridInnerHeight - spanTopBase - 7) : -1;
  const { barHeight, trackPitch, maxTracks } = computeTaskBarLayout({
    availableHeight: availableListHeight,
    baseHeight: taskBarHeight ?? autoBarHeight,
    minHeight: 14,
    maxHeight: 60,
    gap,
    adaptive: Boolean(taskBarHeightAuto),
    fallbackMaxTracks: 6,
  });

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

    let topPx = spanTopBase;
    let heightPx = barHeight;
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
      color: resolveTaskColor(
              task,
              projects,
              defaultTaskColor,
              projectColors,
              theme.taskColorMode || 'project',
            ),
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
  }, [resizeSession, weekFirstDay, onResizeTaskSpan]);

  const { spanningSegments, tasksByDay } = useMemo(() => {
    const weekStart = weekDays[0].startOf('day');
    const weekEnd = weekDays[6].startOf('day');
    const rawSpans: {
      task: VikunjaTask;
      startDay: dayjs.Dayjs;
      endDay: dayjs.Dayjs;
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
          rawSpans.push({
            task,
            startDay: span.startDay,
            endDay: span.endDay,
            startCol,
            spanCols,
            continuesLeft: span.startDay.isBefore(weekStart, 'day'),
            continuesRight: span.endDay.isAfter(weekEnd, 'day'),
            color: resolveTaskColor(
              task,
              projects,
              defaultTaskColor,
              projectColors,
              theme.taskColorMode || 'project',
            ),
          });
        }
      } else if (span.anchorDay) {
        const key = span.anchorDay.format('YYYY-MM-DD');
        const list = byDay.get(key) || [];
        list.push(task);
        byDay.set(key, list);
      }
    }

    rawSpans.sort((a, b) => {
      const diffStart = a.startDay.valueOf() - b.startDay.valueOf();
      if (diffStart !== 0) return diffStart;
      return b.endDay.valueOf() - a.endDay.valueOf();
    });

    const tracks: boolean[][] = [];
    const segments: SpanningBarSegment[] = [];
    for (const item of rawSpans) {
      const endCol = item.startCol + item.spanCols - 1;
      let trackIndex = 0;
      while (true) {
        if (!tracks[trackIndex]) {
          tracks[trackIndex] = new Array(7).fill(false);
        }
        let free = true;
        for (let c = item.startCol; c <= endCol; c += 1) {
          if (tracks[trackIndex][c]) {
            free = false;
            break;
          }
        }
        if (free) {
          for (let c = item.startCol; c <= endCol; c += 1) {
            tracks[trackIndex][c] = true;
          }
          break;
        }
        trackIndex += 1;
      }
      segments.push({
        task: item.task,
        weekIndex: 0,
        startCol: item.startCol,
        spanCols: item.spanCols,
        trackIndex,
        continuesLeft: item.continuesLeft,
        continuesRight: item.continuesRight,
        color: item.color,
      });
    }

    for (const [k, list] of byDay.entries()) {
      list.sort((a, b) => {
        if (a.done !== b.done) return a.done ? 1 : -1;
        if ((b.priority || 0) !== (a.priority || 0)) {
          return (b.priority || 0) - (a.priority || 0);
        }
        return compareTaskDueOrder(a, b);
      });
      byDay.set(k, list);
    }

    return { spanningSegments: segments, tasksByDay: byDay };
  }, [tasks, weekDays, projects, projectColors, defaultTaskColor, theme.taskColorMode]);

  const { visibleSpanSegs, visibleTasksByCol, visibleSpanTracksByCol } = useMemo(() => {
    const visSpans = spanningSegments.filter((seg) => seg.trackIndex < maxTracks);
    const spanTracksByCol: number[] = [];
    const dayTasksByCol: VikunjaTask[][] = [];
    for (let c = 0; c < 7; c += 1) {
      let maxTrack = -1;
      for (const seg of visSpans) {
        if (c >= seg.startCol && c < seg.startCol + seg.spanCols) {
          if (seg.trackIndex > maxTrack) maxTrack = seg.trackIndex;
        }
      }
      const visSpanTracks = maxTrack + 1;
      spanTracksByCol.push(visSpanTracks);
      const dk = weekDays[c].format('YYYY-MM-DD');
      const limit = Math.max(0, maxTracks - visSpanTracks);
      dayTasksByCol.push((tasksByDay.get(dk) || []).slice(0, limit));
    }
    return {
      visibleSpanSegs: visSpans,
      visibleTasksByCol: dayTasksByCol,
      visibleSpanTracksByCol: spanTracksByCol,
    };
  }, [spanningSegments, tasksByDay, weekDays, maxTracks]);

  const fluidBarGeom = useMemo(() => {
    if (!resizeSession || !resizeVisual) return null;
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
  }, [resizeSession, resizeVisual]);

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
      {/* 7 列统一周历网格（跨天条直接绘制在各列顶部并由下方任务自动避让，取消滚动条） */}
      <div
        ref={columnsGridRef}
        className="relative grid min-h-0 flex-1 grid-cols-7 overflow-hidden rounded-[2px]"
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
              isLast={idx === 6}
              visibleSpanTracks={visibleSpanTracksByCol[idx]}
              visibleTasks={visibleTasksByCol[idx]}
              projects={projects}
              projectColors={projectColors}
              theme={theme}
              dateFontSize={dateFontSize}
              taskFontSize={taskFontSize}
              barHeight={barHeight}
              trackPitch={trackPitch}
              headerHeight={headerHeight}
              headerRow1Height={headerRow1Height}
              headerRow2Height={headerRow2Height}
              hasMetaRow={hasMetaRow}
              showChineseCalendar={showChineseCalendar}
              showCommonFestivals={showCommonFestivals}
              dayForecast={showWeather ? weather?.forecasts?.[dk] : undefined}
              resizingTaskId={resizeSession?.task.id ?? null}
              onSelect={() => onSelectDate(dk)}
              onCreateAtDate={(el) => onCreateAtDate(dk, el)}
              onOpenDayTasks={() => setDayTasksDateKey(dk)}
              onEditTask={handleSafeEdit}
              onToggleDone={onToggleDone}
              onStartResize={startRangeResize}
            />
          );
        })}

        {/* 周视图跨天连续横条层 */}
        <div className="pointer-events-none absolute inset-0">
          {visibleSpanSegs.map((seg) => (
            <DraggableWeekSpanBar
              key={seg.task.id}
              seg={seg}
              theme={theme}
              taskFontSize={taskFontSize}
              barHeight={barHeight}
              topPx={spanTopBase + seg.trackIndex * trackPitch}
              hiddenForResize={resizeSession?.task.id === seg.task.id}
              onClick={(el) => handleSafeEdit(seg.task, el)}
              onToggleDone={() => onToggleDone(seg.task)}
              onStartResize={(task, edge, cx, barEl) =>
                startRangeResize(task, edge, undefined, cx, barEl)
              }
            />
          ))}
        </div>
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

      {/* 双击日期列弹出的当天全部事项浮层 */}
      <DayTasksPopover
        dateKey={dayTasksDateKey}
        tasks={tasks}
        projects={projects}
        projectColors={projectColors}
        theme={theme}
        onClose={() => setDayTasksDateKey(null)}
        onEditTask={handleSafeEdit}
        onToggleDone={onToggleDone}
        onCreateAtDate={onCreateAtDate}
      />
    </div>
  );
};
