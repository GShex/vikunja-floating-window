import dayjs from 'dayjs';
import {
  VikunjaProject,
  VikunjaTask,
  normalizeHexColor,
  parseVikunjaDate,
} from '../types/vikunja';
import { TaskColorMode } from '../types/widget';

export interface CalendarDayCell {
  date: Date;
  dateKey: string; // YYYY-MM-DD
  dayNumber: number;
  inCurrentMonth: boolean;
  isToday: boolean;
}

export interface SpanningBarSegment {
  task: VikunjaTask;
  weekIndex: number;
  startCol: number; // 0..6
  spanCols: number; // 1..7
  trackIndex: number;
  continuesLeft: boolean;
  continuesRight: boolean;
  color: string;
}

export interface MonthLayoutResult {
  weeks: CalendarDayCell[][];
  spanningByWeek: Map<number, SpanningBarSegment[]>;
  spanningTrackCountByDay: Map<string, number>;
  singleTasksByDay: Map<string, VikunjaTask[]>;
}

export function toDateKey(d: Date | dayjs.Dayjs): string {
  return dayjs(d).format('YYYY-MM-DD');
}

export function getWeekStartDayjs(
  date: Date | dayjs.Dayjs,
  weekStartDay: 'monday' | 'sunday' = 'monday',
): dayjs.Dayjs {
  const d = dayjs(date).startOf('day');
  const dow = d.day(); // 0 = 周日 .. 6 = 周六
  const offset = weekStartDay === 'sunday' ? dow : (dow + 6) % 7;
  return d.subtract(offset, 'day');
}

export function isDateOnlyDueTime(date: Date | dayjs.Dayjs | null | undefined): boolean {
  if (!date) return false;
  const d = dayjs(date);
  const h = d.hour();
  const m = d.minute();
  return (h === 0 && m === 0) || (h === 23 && m === 59);
}

export function compareTaskDueOrder(a: VikunjaTask, b: VikunjaTask): number {
  const da = parseVikunjaDate(a.due_date);
  const db = parseVikunjaDate(b.due_date);
  if (!da && !db) return 0;
  if (!da) return 1;
  if (!db) return -1;
  const dayA = dayjs(da).format('YYYY-MM-DD');
  const dayB = dayjs(db).format('YYYY-MM-DD');
  if (dayA !== dayB) {
    return dayA.localeCompare(dayB);
  }
  const aDateOnly = isDateOnlyDueTime(da);
  const bDateOnly = isDateOnlyDueTime(db);
  if (aDateOnly !== bDateOnly) {
    return aDateOnly ? -1 : 1;
  }
  return dayjs(da).valueOf() - dayjs(db).valueOf();
}

export function resolveProjectColor(
  project: VikunjaProject | undefined,
  projectColors?: Record<string, string>,
  fallback?: string,
  taskColorMode: TaskColorMode = 'project',
): string | null {
  if (project) {
    const custom = normalizeHexColor(projectColors?.[String(project.id)]);
    if (custom) return custom;
    if (taskColorMode !== 'unified') {
      const server = normalizeHexColor(project.hex_color);
      if (server) return server;
    }
  }
  return normalizeHexColor(fallback);
}

export function resolveTaskColor(
  task: VikunjaTask,
  projects: VikunjaProject[],
  fallbackAccent: string,
  projectColors?: Record<string, string>,
  taskColorMode: TaskColorMode = 'project',
): string {
  const tColor = normalizeHexColor(task.hex_color);
  if (tColor) return tColor;
  const customProj = normalizeHexColor(projectColors?.[String(task.project_id)]);
  if (customProj) return customProj;
  if (taskColorMode !== 'unified') {
    const proj = projects.find((p) => p.id === task.project_id);
    const pColor = normalizeHexColor(proj?.hex_color);
    if (pColor) return pColor;
  }
  return normalizeHexColor(fallbackAccent) || '#F4C2D7';
}

function parseRgbTriplet(hex: string, fallback: [number, number, number]): [number, number, number] {
  const cleaned = hex.trim().replace('#', '');
  if (cleaned.length === 6) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  } else if (cleaned.length === 3) {
    const r = parseInt(cleaned[0] + cleaned[0], 16);
    const g = parseInt(cleaned[1] + cleaned[1], 16);
    const b = parseInt(cleaned[2] + cleaned[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return [r, g, b];
    }
  }
  return fallback;
}

export function hexToTaskBarBg(hex: string, opacityPercent: number): {
  bg: string;
  textColor: string;
} {
  const [r, g, b] = parseRgbTriplet(hex, [244, 194, 215]);
  const alpha = Math.max(0, Math.min(1, opacityPercent / 100));
  const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const textColor = luma > 138 ? '#1e293b' : '#f8fafc';
  return {
    bg: `rgba(${r}, ${g}, ${b}, ${alpha.toFixed(2)})`,
    textColor,
  };
}

export function getTaskFontOpticalStyle(taskFontSize: number): {
  fontWeight: number;
  WebkitTextStroke?: string;
} {
  if (taskFontSize <= 10) {
    return { fontWeight: 600, WebkitTextStroke: '0.2px currentColor' };
  }
  if (taskFontSize === 11) {
    return { fontWeight: 500, WebkitTextStroke: '0.08px currentColor' };
  }
  return { fontWeight: 500 };
}

export function resolveTaskBarStyle(
  hex: string,
  barOpacityPercent: number,
  textOpacityPercent: number | undefined,
  customTextColor: string | undefined,
  backdropTintHex: string | undefined,
  isDone: boolean,
): {
  bg: string;
  textColor: string;
  textShadow: string;
} {
  const [r, g, b] = parseRgbTriplet(hex, [244, 194, 215]);
  const [br, bgG, bb] = parseRgbTriplet(backdropTintHex || '#0d1410', [13, 20, 16]);

  const rawBarAlpha = Math.max(0, Math.min(1, barOpacityPercent / 100));
  const effectiveBarAlpha = isDone ? rawBarAlpha * 0.55 : rawBarAlpha;

  const rawTextAlpha = Math.max(0.15, Math.min(1, (textOpacityPercent ?? 100) / 100));
  const effectiveTextAlpha = isDone ? Math.max(0.45, rawTextAlpha * 0.78) : rawTextAlpha;

  const explicit = normalizeHexColor(customTextColor);
  let tr: number;
  let tg: number;
  let tb: number;

  if (explicit) {
    [tr, tg, tb] = parseRgbTriplet(explicit, [248, 250, 252]);
  } else {
    const compR = r * effectiveBarAlpha + br * (1 - effectiveBarAlpha);
    const compG = g * effectiveBarAlpha + bgG * (1 - effectiveBarAlpha);
    const compB = b * effectiveBarAlpha + bb * (1 - effectiveBarAlpha);
    const blendLuma = 0.2126 * compR + 0.7152 * compG + 0.0722 * compB;
    [tr, tg, tb] = blendLuma > 142 ? [30, 41, 59] : [248, 250, 252];
  }

  return {
    bg: `rgba(${r}, ${g}, ${b}, ${effectiveBarAlpha.toFixed(3)})`,
    textColor: `rgba(${tr}, ${tg}, ${tb}, ${effectiveTextAlpha.toFixed(3)})`,
    textShadow: effectiveBarAlpha < 0.35 ? 'var(--widget-text-shadow)' : 'none',
  };
}

export function filterTasksForWidget(
  tasks: VikunjaTask[],
  selectedProjectIds: number[] | 'ALL',
  showCompleted: boolean,
): VikunjaTask[] {
  return tasks.filter((t) => {
    if (!showCompleted && t.done) return false;
    if (selectedProjectIds !== 'ALL' && !selectedProjectIds.includes(t.project_id)) {
      return false;
    }
    return true;
  });
}

export function getTaskSpanRange(task: VikunjaTask): {
  isMultiDay: boolean;
  startDay: dayjs.Dayjs | null;
  endDay: dayjs.Dayjs | null;
  anchorDay: dayjs.Dayjs | null;
} {
  const sDate = parseVikunjaDate(task.start_date);
  const eDate = parseVikunjaDate(task.end_date);
  const dDate = parseVikunjaDate(task.due_date);

  if (sDate && eDate) {
    const startDay = dayjs(sDate).startOf('day');
    const endDay = dayjs(eDate).startOf('day');
    if (endDay.isAfter(startDay, 'day')) {
      return { isMultiDay: true, startDay, endDay, anchorDay: startDay };
    }
  }

  const anchor = dDate
    ? dayjs(dDate).startOf('day')
    : sDate
      ? dayjs(sDate).startOf('day')
      : eDate
        ? dayjs(eDate).startOf('day')
        : null;

  return {
    isMultiDay: false,
    startDay: null,
    endDay: null,
    anchorDay: anchor,
  };
}

export function buildMonthGrid(
  anchorMonth: Date,
  weekStartDay: 'monday' | 'sunday' = 'monday',
): CalendarDayCell[][] {
  const firstOfMonth = dayjs(anchorMonth).startOf('month').startOf('day');
  const lastOfMonth = dayjs(anchorMonth).endOf('month').startOf('day');
  const gridStart = getWeekStartDayjs(firstOfMonth, weekStartDay);
  const gridEnd = getWeekStartDayjs(lastOfMonth, weekStartDay).add(6, 'day');
  const todayKey = dayjs().format('YYYY-MM-DD');

  const totalDays = Math.round(gridEnd.diff(gridStart, 'day', true)) + 1;
  const weekCount = Math.ceil(totalDays / 7);
  const weeks: CalendarDayCell[][] = [];

  for (let w = 0; w < weekCount; w += 1) {
    const row: CalendarDayCell[] = [];
    for (let c = 0; c < 7; c += 1) {
      const d = gridStart.add(w * 7 + c, 'day');
      const key = d.format('YYYY-MM-DD');
      row.push({
        date: d.toDate(),
        dateKey: key,
        dayNumber: d.date(),
        inCurrentMonth: d.month() === firstOfMonth.month(),
        isToday: key === todayKey,
      });
    }
    weeks.push(row);
  }
  return weeks;
}

export function layoutMonthTasks(
  anchorMonth: Date,
  tasks: VikunjaTask[],
  projects: VikunjaProject[],
  fallbackAccent: string,
  projectColors?: Record<string, string>,
  weekStartDay: 'monday' | 'sunday' = 'monday',
  taskColorMode: TaskColorMode = 'project',
): MonthLayoutResult {
  const weeks = buildMonthGrid(anchorMonth, weekStartDay);
  const spanningByWeek = new Map<number, SpanningBarSegment[]>();
  const spanningTrackCountByDay = new Map<string, number>();
  const singleTasksByDay = new Map<string, VikunjaTask[]>();

  const multiDayItems: {
    task: VikunjaTask;
    startDay: dayjs.Dayjs;
    endDay: dayjs.Dayjs;
    color: string;
  }[] = [];

  for (const task of tasks) {
    const span = getTaskSpanRange(task);
    if (span.isMultiDay && span.startDay && span.endDay) {
      multiDayItems.push({
        task,
        startDay: span.startDay,
        endDay: span.endDay,
        color: resolveTaskColor(task, projects, fallbackAccent, projectColors, taskColorMode),
      });
    } else if (span.anchorDay) {
      const key = span.anchorDay.format('YYYY-MM-DD');
      const list = singleTasksByDay.get(key) || [];
      list.push(task);
      singleTasksByDay.set(key, list);
    }
  }

  // 单日任务按未完成优先、优先级降序、到期时间升序排列
  for (const [k, list] of singleTasksByDay.entries()) {
    list.sort((a, b) => {
      if (a.done !== b.done) return a.done ? 1 : -1;
      if ((b.priority || 0) !== (a.priority || 0)) {
        return (b.priority || 0) - (a.priority || 0);
      }
      return compareTaskDueOrder(a, b);
    });
    singleTasksByDay.set(k, list);
  }

  // 按周对跨天任务切片并贪心分配轨道
  weeks.forEach((week, weekIdx) => {
    const weekStart = dayjs(week[0].date).startOf('day');
    const weekEnd = dayjs(week[6].date).startOf('day');

    const weekSpans = multiDayItems
      .filter((item) => !item.endDay.isBefore(weekStart, 'day') && !item.startDay.isAfter(weekEnd, 'day'))
      .sort((a, b) => {
        const diffStart = a.startDay.valueOf() - b.startDay.valueOf();
        if (diffStart !== 0) return diffStart;
        return b.endDay.valueOf() - a.endDay.valueOf();
      });

    const tracks: boolean[][] = [];
    const segments: SpanningBarSegment[] = [];

    for (const item of weekSpans) {
      const clippedStart = item.startDay.isBefore(weekStart, 'day') ? weekStart : item.startDay;
      const clippedEnd = item.endDay.isAfter(weekEnd, 'day') ? weekEnd : item.endDay;
      const startCol = clippedStart.diff(weekStart, 'day');
      const endCol = clippedEnd.diff(weekStart, 'day');

      let trackIndex = 0;
      while (true) {
        if (!tracks[trackIndex]) {
          tracks[trackIndex] = new Array(7).fill(false);
        }
        let free = true;
        for (let c = startCol; c <= endCol; c += 1) {
          if (tracks[trackIndex][c]) {
            free = false;
            break;
          }
        }
        if (free) {
          for (let c = startCol; c <= endCol; c += 1) {
            tracks[trackIndex][c] = true;
          }
          break;
        }
        trackIndex += 1;
      }

      segments.push({
        task: item.task,
        weekIndex: weekIdx,
        startCol,
        spanCols: endCol - startCol + 1,
        trackIndex,
        continuesLeft: item.startDay.isBefore(weekStart, 'day'),
        continuesRight: item.endDay.isAfter(weekEnd, 'day'),
        color: item.color,
      });
    }

    spanningByWeek.set(weekIdx, segments);

    // 计算每一天被跨天任务占据的最大层数（便于单元格内的单日任务自动下移避让）
    for (let c = 0; c < 7; c += 1) {
      let maxTrack = -1;
      for (let t = 0; t < tracks.length; t += 1) {
        if (tracks[t][c]) maxTrack = t;
      }
      spanningTrackCountByDay.set(week[c].dateKey, maxTrack + 1);
    }
  });

  return {
    weeks,
    spanningByWeek,
    spanningTrackCountByDay,
    singleTasksByDay,
  };
}

export interface TaskBarLayoutInput {
  availableHeight: number;
  baseHeight: number;
  minHeight: number;
  maxHeight: number;
  gap: number;
  adaptive: boolean;
  fallbackMaxTracks: number;
}

export interface TaskBarLayoutResult {
  barHeight: number;
  trackPitch: number;
  maxTracks: number;
}

export function computeTaskBarLayout({
  availableHeight,
  baseHeight,
  minHeight,
  maxHeight,
  gap,
  adaptive,
  fallbackMaxTracks,
}: TaskBarLayoutInput): TaskBarLayoutResult {
  const clampedBase = Math.max(minHeight, Math.min(maxHeight, Math.round(baseHeight)));

  if (!adaptive || availableHeight < 0) {
    const trackPitch = clampedBase + gap;
    const maxTracks =
      availableHeight >= 0
        ? Math.max(0, Math.floor((availableHeight + gap) / trackPitch))
        : fallbackMaxTracks;
    return { barHeight: clampedBase, trackPitch, maxTracks };
  }

  if (availableHeight < minHeight) {
    return { barHeight: minHeight, trackPitch: minHeight + gap, maxTracks: 0 };
  }

  if (availableHeight < clampedBase) {
    const barHeight = Math.floor(availableHeight);
    return { barHeight, trackPitch: barHeight + gap, maxTracks: 1 };
  }

  const maxTracks = Math.max(1, Math.floor((availableHeight + gap) / (clampedBase + gap)));
  const stretched = Math.floor((availableHeight - (maxTracks - 1) * gap) / maxTracks);
  const barHeight = Math.max(clampedBase, Math.min(maxHeight, stretched));
  return {
    barHeight,
    trackPitch: barHeight + gap,
    maxTracks,
  };
}
