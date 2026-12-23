import React, { useMemo, useState } from 'react';
import dayjs from 'dayjs';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Repeat,
} from 'lucide-react';

const CalendarArrowRight: React.FC<{ className?: string }> = ({ className }) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
  >
    <path d="M8 2v4" />
    <path d="M16 2v4" />
    <path d="M21 11.5V6a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h7.5" />
    <path d="M3 10h18" />
    <path d="M14 18h8" />
    <path d="m18 14 4 4-4 4" />
  </svg>
);
import {
  VikunjaProject,
  VikunjaTask,
  parseVikunjaDate,
} from '../../types/vikunja';
import { WidgetThemeConfig } from '../../types/widget';
import {
  compareTaskDueOrder,
  getTaskFontOpticalStyle,
  isDateOnlyDueTime,
  resolveProjectColor,
  resolveTaskBarStyle,
  resolveTaskColor,
} from '../../utils/calendarGrid';

interface TodayViewProps {
  anchorDate: Date;
  tasks: VikunjaTask[];
  projects: VikunjaProject[];
  projectColors?: Record<string, string>;
  theme: WidgetThemeConfig;
  taskBarHeight?: number | null;
  onEditTask: (task: VikunjaTask, el: HTMLElement) => void;
  onToggleDone: (task: VikunjaTask) => void;
  onDeferTomorrow: (task: VikunjaTask) => void;
}

export const TodayView: React.FC<TodayViewProps> = ({
  anchorDate,
  tasks,
  projects,
  projectColors,
  theme,
  taskBarHeight,
  onEditTask,
  onToggleDone,
  onDeferTomorrow,
}) => {
  const [overdueCollapsed, setOverdueCollapsed] = useState(false);
  const [doneCollapsed, setDoneCollapsed] = useState(true);

  const isViewingToday = dayjs(anchorDate).isSame(dayjs(), 'day');

  const { overdueTasks, todayTasks, doneTodayTasks } = useMemo(() => {
    const targetStart = dayjs(anchorDate).startOf('day');
    const targetEnd = dayjs(anchorDate).endOf('day');
    const viewingRealToday = targetStart.isSame(dayjs(), 'day');

    const overdue: { task: VikunjaTask; days: number }[] = [];
    const today: VikunjaTask[] = [];
    const done: VikunjaTask[] = [];

    for (const task of tasks) {
      const due = parseVikunjaDate(task.due_date);
      const start = parseVikunjaDate(task.start_date);
      const end = parseVikunjaDate(task.end_date);
      const doneAt = parseVikunjaDate(task.done_at);

      const isDueTarget = due ? dayjs(due).isSame(targetStart, 'day') : false;
      const isSpanCoveringTarget =
        start &&
        end &&
        !dayjs(start).startOf('day').isAfter(targetStart, 'day') &&
        !dayjs(end).startOf('day').isBefore(targetStart, 'day');

      if (task.done) {
        if (
          isDueTarget ||
          isSpanCoveringTarget ||
          (doneAt && dayjs(doneAt).isSame(targetStart, 'day'))
        ) {
          done.push(task);
        }
        continue;
      }

      if (viewingRealToday) {
        if (due && dayjs(due).isBefore(targetStart, 'day')) {
          const days = Math.max(1, targetStart.diff(dayjs(due).startOf('day'), 'day'));
          overdue.push({ task, days });
        } else if (isDueTarget || isSpanCoveringTarget || (due && !dayjs(due).isAfter(targetEnd))) {
          today.push(task);
        }
      } else if (isDueTarget || isSpanCoveringTarget) {
        today.push(task);
      }
    }

    overdue.sort((a, b) => b.days - a.days);
    today.sort((a, b) => {
      if ((b.priority || 0) !== (a.priority || 0)) {
        return (b.priority || 0) - (a.priority || 0);
      }
      return compareTaskDueOrder(a, b);
    });

    return { overdueTasks: overdue, todayTasks: today, doneTodayTasks: done };
  }, [tasks, anchorDate]);

  const projectMap = useMemo(() => {
    const m = new Map<number, VikunjaProject>();
    for (const p of projects) m.set(p.id, p);
    return m;
  }, [projects]);

  const renderTaskRow = (task: VikunjaTask, overdueDays?: number) => {
    const color = resolveTaskColor(
      task,
      projects,
      theme.defaultTaskColor || theme.accentColor,
      projectColors,
      theme.taskColorMode || 'project',
    );
    const taskFontSize = theme.taskFontSize || 12;
    const { bg, textColor, textShadow } = resolveTaskBarStyle(
      color,
      theme.taskBarOpacity,
      theme.taskTextOpacity,
      theme.taskTextColor,
      theme.tintColor,
      task.done,
    );
    const optical = getTaskFontOpticalStyle(taskFontSize);
    const due = parseVikunjaDate(task.due_date);
    const timeLabel =
      due && !isDateOnlyDueTime(due) ? dayjs(due).format('HH:mm') : null;
    const proj = projectMap.get(task.project_id);
    const hasRepeat = (task.repeat_after ?? 0) > 0 || task.repeat_mode === 1;
    const customH =
      taskBarHeight != null ? Math.max(22, Math.min(64, Math.round(taskBarHeight))) : null;
    const pyClass =
      customH && customH <= 28 ? 'py-0.5' : customH && customH <= 36 ? 'py-1' : 'py-1.5';

    return (
      <div
        key={task.id}
        onClick={(e) => onEditTask(task, e.currentTarget)}
        style={{
          backgroundColor: bg,
          color: textColor,
          textShadow,
          minHeight: customH ? `${customH}px` : undefined,
        }}
        className={`widget-task-text group flex cursor-pointer items-center justify-between gap-2 rounded-[5px] px-2.5 ${pyClass} text-xs transition-[filter] hover:brightness-105`}
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleDone(task);
            }}
            className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border border-current/55 transition-opacity ${
              task.done ? 'bg-current/25' : 'hover:bg-current/15'
            }`}
          >
            {task.done && <Check className="h-2.5 w-2.5 stroke-[3]" />}
          </button>

          <div className="min-w-0 flex-1">
            <div
              style={{ fontSize: `${taskFontSize}px`, ...optical }}
              className={`truncate leading-snug ${task.done ? 'line-through' : ''}`}
            >
              {task.title}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[10px] opacity-80">
              {proj && (
                <span className="flex items-center gap-1 truncate">
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{
                      backgroundColor:
                        resolveProjectColor(
                          proj,
                          projectColors,
                          theme.defaultTaskColor || theme.accentColor,
                          theme.taskColorMode || 'project',
                        ) || 'var(--widget-accent)',
                    }}
                  />
                  {proj.title}
                </span>
              )}
              {timeLabel && <span className="font-mono">{timeLabel}</span>}
              {hasRepeat && <Repeat className="h-2.5 w-2.5" />}
              {overdueDays && (
                <span className="rounded bg-rose-500/80 px-1 py-0.2 text-[9px] font-semibold text-white">
                  逾期 {overdueDays} 天
                </span>
              )}
            </div>
          </div>
        </div>

        {!task.done && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onDeferTomorrow(task);
            }}
            className="hidden shrink-0 rounded p-1 opacity-75 hover:bg-black/15 group-hover:block"
            title="推迟到明天"
          >
            <CalendarArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="widget-scroll-hairline mt-2 flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto pr-0.5">
      <div className="flex items-center justify-between px-0.5 text-[11px] opacity-80">
        <span>未完成待办：{overdueTasks.length + todayTasks.length} 项</span>
      </div>

      {/* 1. 已逾期 */}
      {overdueTasks.length > 0 && (
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => setOverdueCollapsed((v) => !v)}
            className="flex w-full items-center gap-1 text-[11px] font-medium text-rose-300"
          >
            {overdueCollapsed ? (
              <ChevronRight className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
            <AlertCircle className="h-3.5 w-3.5" />
            <span>已逾期 ({overdueTasks.length})</span>
          </button>
          {!overdueCollapsed && (
            <div className="space-y-1">
              {overdueTasks.map(({ task, days }) => renderTaskRow(task, days))}
            </div>
          )}
        </div>
      )}

      {/* 2. 今日日程 / 待办 */}
      <div className="space-y-1">
        <div className="px-0.5 text-[11px] font-medium opacity-90">
          {isViewingToday ? '今日日程' : '待办'} ({todayTasks.length})
        </div>
        {todayTasks.length === 0 ? (
          <div
            className="rounded-md px-3 py-4 text-center text-[11px] opacity-65"
            style={{ border: '1px dashed var(--widget-grid-border)' }}
          >
            {isViewingToday ? '今日暂无待办事项' : '当日暂无待办事项'}
          </div>
        ) : (
          <div className="space-y-1">{todayTasks.map((t) => renderTaskRow(t))}</div>
        )}
      </div>

      {/* 3. 今日已完成 / 已完成 */}
      {doneTodayTasks.length > 0 && (
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => setDoneCollapsed((v) => !v)}
            className="flex w-full items-center gap-1 text-[11px] opacity-75 hover:opacity-100"
          >
            {doneCollapsed ? (
              <ChevronRight className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
            <span>{isViewingToday ? '今日已完成' : '已完成'} ({doneTodayTasks.length})</span>
          </button>
          {!doneCollapsed && (
            <div className="space-y-1 opacity-75">
              {doneTodayTasks.map((t) => renderTaskRow(t))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
