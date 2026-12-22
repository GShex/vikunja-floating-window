import React, { useEffect, useMemo, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import dayjs from 'dayjs';
import { Plus, X } from 'lucide-react';
import { VikunjaProject, VikunjaTask } from '../../types/vikunja';
import { WidgetThemeConfig } from '../../types/widget';
import {
  compareTaskDueOrder,
  getTaskFontOpticalStyle,
  getTaskSpanRange,
  resolveTaskBarStyle,
  resolveTaskColor,
} from '../../utils/calendarGrid';
import {
  POPOVER_TRANSITION_CLASS,
  getPopoverVisibilityClass,
  usePopoverPresence,
} from '../../utils/usePopoverPresence';

export function getDayAllTasksSorted(dateKey: string, tasks: VikunjaTask[]): VikunjaTask[] {
  const day = dayjs(dateKey).startOf('day');
  if (!day.isValid()) return [];

  const result: VikunjaTask[] = [];
  const seen = new Set<number>();

  for (const task of tasks) {
    if (seen.has(task.id)) continue;
    const span = getTaskSpanRange(task);
    const matches =
      span.isMultiDay && span.startDay && span.endDay
        ? !day.isBefore(span.startDay, 'day') && !day.isAfter(span.endDay, 'day')
        : Boolean(span.anchorDay && span.anchorDay.isSame(day, 'day'));

    if (matches) {
      seen.add(task.id);
      result.push(task);
    }
  }

  result.sort((a, b) => {
    if (a.done !== b.done) return a.done ? 1 : -1;
    if ((b.priority || 0) !== (a.priority || 0)) {
      return (b.priority || 0) - (a.priority || 0);
    }
    return compareTaskDueOrder(a, b);
  });

  return result;
}

interface DayTasksPopoverProps {
  dateKey: string | null;
  tasks: VikunjaTask[];
  projects: VikunjaProject[];
  projectColors?: Record<string, string>;
  theme: WidgetThemeConfig;
  onClose: () => void;
  onEditTask: (task: VikunjaTask, anchorEl: HTMLElement) => void;
  onToggleDone: (task: VikunjaTask) => void;
  onCreateAtDate: (dateKey: string, anchorEl: HTMLElement) => void;
}

export const DayTasksPopover: React.FC<DayTasksPopoverProps> = ({
  dateKey,
  tasks,
  projects,
  projectColors,
  theme,
  onClose,
  onEditTask,
  onToggleDone,
  onCreateAtDate,
}) => {
  const [lastDateKey, setLastDateKey] = useState<string | null>(null);
  const presence = usePopoverPresence(Boolean(dateKey));
  const activeDateKey = dateKey || lastDateKey;

  useEffect(() => {
    if (dateKey) {
      setLastDateKey(dateKey);
    }
  }, [dateKey]);

  useEffect(() => {
    if (!dateKey) return;
    const handleDocMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('[data-day-tasks-popover]')) {
        return;
      }
      onClose();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    const handleBlur = () => onClose();
    document.addEventListener('mousedown', handleDocMouseDown);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('blur', handleBlur);
    const unlistenFocus = getCurrentWindow().onFocusChanged(({ payload: focused }) => {
      if (!focused) onClose();
    });
    return () => {
      document.removeEventListener('mousedown', handleDocMouseDown);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('blur', handleBlur);
      unlistenFocus.then((fn) => fn());
    };
  }, [dateKey, onClose]);

  const dayTasks = useMemo(() => {
    if (!activeDateKey) return [];
    return getDayAllTasksSorted(activeDateKey, tasks);
  }, [activeDateKey, tasks]);

  if (!presence.mounted || !activeDateKey) {
    return null;
  }

  const defaultTaskColor = theme.defaultTaskColor || theme.accentColor;
  const taskFontSize = theme.taskFontSize || 11;
  const optical = getTaskFontOpticalStyle(taskFontSize);

  return (
    <div
      data-day-tasks-popover="true"
      onMouseDown={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      className={`widget-glass-popover absolute left-1/2 top-1/2 z-50 flex max-h-[calc(100vh-24px)] w-64 max-w-[calc(100vw-24px)] -translate-x-1/2 -translate-y-1/2 flex-col rounded-xl p-3 text-xs ${POPOVER_TRANSITION_CLASS} ${getPopoverVisibilityClass(presence.visible)}`}
    >
      <div className="mb-2 flex shrink-0 items-center justify-between border-b border-white/10 pb-1.5">
        <span className="font-medium">{activeDateKey} 全部事项</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCreateAtDate(activeDateKey, e.currentTarget);
              onClose();
            }}
            className="rounded p-0.5 hover:bg-white/10"
            title={`在 ${activeDateKey} 新建事项`}
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-0.5 hover:bg-white/10"
            title="关闭"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      <div className="widget-scroll-hairline min-h-0 max-h-56 flex-1 space-y-1 overflow-y-auto">
        {dayTasks.length === 0 ? (
          <div className="py-5 text-center text-[11px] opacity-60">当天暂无事项</div>
        ) : (
          dayTasks.map((task) => {
            const { bg, textColor, textShadow } = resolveTaskBarStyle(
              resolveTaskColor(
                task,
                projects,
                defaultTaskColor,
                projectColors,
                theme.taskColorMode || 'project',
              ),
              theme.taskBarOpacity,
              theme.taskTextOpacity,
              theme.taskTextColor,
              theme.tintColor,
              task.done,
            );
            return (
              <div
                key={task.id}
                onClick={(e) => {
                  onEditTask(task, e.currentTarget);
                  onClose();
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
                  className="h-3 w-3 shrink-0 accent-slate-800"
                />
                <span className={`truncate ${task.done ? 'line-through' : ''}`}>
                  {task.title}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
