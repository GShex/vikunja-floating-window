import React, { useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  autoUpdate,
  flip,
  offset,
  shift,
  useDismiss,
  useFloating,
  useInteractions,
} from '@floating-ui/react';
import dayjs from 'dayjs';
import isoWeek from 'dayjs/plugin/isoWeek';
import {
  AlertCircle,
  Bell,
  Calendar,
  CheckCircle2,
  Clock,
  Plus,
  Repeat,
  RotateCcw,
  Tag,
  Trash2,
  WrapText,
  X,
} from 'lucide-react';
import {
  VIKUNJA_EMPTY_DATE,
  VikunjaLabel,
  VikunjaProject,
  VikunjaReminder,
  VikunjaTask,
  normalizeHexColor,
  parseVikunjaDate,
} from '../../types/vikunja';
import { createNewVikunjaLabel } from '../../services/syncEngine';
import {
  DatePickerField,
  DateTimePickerField,
  TimePickerField,
} from './DateTimePickerPopover';

dayjs.extend(isoWeek);

const PASTEL_COLORS = [
  { label: '默认', value: '' },
  { label: '柔粉', value: '#F4C2D7' },
  { label: '冰蓝', value: '#A8D8EA' },
  { label: '薄荷', value: '#B8E0D2' },
  { label: '暖杏', value: '#FFD6A5' },
  { label: '薰衣草', value: '#D8B4F8' },
  { label: '珊瑚', value: '#FFADAD' },
];

const REMINDER_PRESETS = [
  { label: '准时', period: 0 },
  { label: '提前5分', period: -300 },
  { label: '提前15分', period: -900 },
  { label: '提前30分', period: -1800 },
  { label: '提前1小时', period: -3600 },
  { label: '提前1天', period: -86400 },
];

const PRIORITY_OPTIONS = [
  { value: 0, label: '无' },
  { value: 1, label: '低' },
  { value: 2, label: '中' },
  { value: 3, label: '高' },
  { value: 4, label: '紧急' },
  { value: 5, label: '立即' },
];

type RepeatUnit = 'hour' | 'day' | 'week' | 'month' | 'year';

export interface TaskEditorTarget {
  mode: 'create' | 'edit';
  task?: VikunjaTask;
  initialDateKey?: string;
  initialTitle?: string;
  defaultProjectId: number;
  anchorEl: HTMLElement | null;
}

interface TaskPopoverEditorProps {
  target: TaskEditorTarget | null;
  standaloneWindow?: boolean;
  projects: VikunjaProject[];
  labels: VikunjaLabel[];
  defaultReminderOffsets?: number[];
  defaultDueTime?: string;
  defaultPriority?: number;
  editorWidth: number;
  editorHeight: number;
  editorTitleWrap: boolean;
  onUpdateEditorPrefs: (prefs: {
    editorWidth: number;
    editorHeight: number;
    editorTitleWrap: boolean;
  }) => void;
  onSaveDefaultReminders?: (offsets: number[]) => void;
  onClose: () => void;
  onSaveCreate: (
    projectId: number,
    payload: Partial<VikunjaTask>,
    labelIds: number[],
  ) => void;
  onSaveUpdate: (
    taskId: number,
    patch: Partial<VikunjaTask>,
    nextLabelIds: number[],
  ) => void;
  onDelete: (taskId: number) => void;
}

function toLocalDateAndTime(raw?: string | null): { date: string; time: string } {
  const d = parseVikunjaDate(raw);
  if (!d) return { date: '', time: '' };
  const m = dayjs(d);
  return {
    date: m.format('YYYY-MM-DD'),
    time: m.format('HH:mm'),
  };
}

function combineDateAndTime(date: string, time: string): string {
  if (!date) return VIKUNJA_EMPTY_DATE;
  const hhmm = time || '00:00';
  return dayjs(`${date}T${hhmm}:00`).toISOString();
}

export const TaskPopoverEditor: React.FC<TaskPopoverEditorProps> = ({
  target,
  standaloneWindow = false,
  projects,
  labels,
  defaultReminderOffsets = [],
  defaultDueTime = '',
  defaultPriority = 0,
  editorWidth,
  editorHeight,
  editorTitleWrap,
  onUpdateEditorPrefs,
  onSaveDefaultReminders,
  onClose,
  onSaveCreate,
  onSaveUpdate,
  onDelete,
}) => {
  const open = Boolean(target);

  const { refs, floatingStyles, context } = useFloating({
    open: !standaloneWindow && open,
    onOpenChange: (next) => {
      if (!standaloneWindow && !next) onClose();
    },
    placement: 'right-start',
    middleware: [
      offset(8),
      flip({ padding: 8, fallbackStrategy: 'bestFit' }),
      shift({ padding: 8, crossAxis: true }),
    ],
    whileElementsMounted: autoUpdate,
  });

  const { getFloatingProps } = useInteractions([useDismiss(context)]);

  useEffect(() => {
    if (!standaloneWindow && target?.anchorEl) {
      refs.setReference(target.anchorEl);
    }
  }, [standaloneWindow, target, refs]);

  useEffect(() => {
    if (!standaloneWindow) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [standaloneWindow, onClose]);

  const [title, setTitle] = useState('');
  const [done, setDone] = useState(false);
  const [projectId, setProjectId] = useState<number>(0);
  const [dueDate, setDueDate] = useState('');
  const [dueTime, setDueTime] = useState('');
  const [showSpan, setShowSpan] = useState(false);
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [reminders, setReminders] = useState<VikunjaReminder[]>([]);
  const [repeatPreset, setRepeatPreset] = useState<string>('none');
  const [customRepeatValue, setCustomRepeatValue] = useState(1);
  const [customRepeatUnit, setCustomRepeatUnit] = useState<RepeatUnit>('day');
  const [repeatMode, setRepeatMode] = useState<number>(0);
  const [priority, setPriority] = useState<number>(0);
  const [selectedLabelIds, setSelectedLabelIds] = useState<number[]>([]);
  const [newLabelInput, setNewLabelInput] = useState('');
  const [hexColor, setHexColor] = useState('');
  const [description, setDescription] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [titleError, setTitleError] = useState<string | null>(null);

  const [localWidth, setLocalWidth] = useState(editorWidth);
  const [localHeight, setLocalHeight] = useState(editorHeight);
  const resizingRef = useRef<{
    startX: number;
    startY: number;
    startW: number;
    startH: number;
  } | null>(null);
  const latestSizeRef = useRef({ w: editorWidth, h: editorHeight });
  const titleAreaRef = useRef<HTMLTextAreaElement | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const submittedRef = useRef(false);

  useEffect(() => {
    if (!target) return;
    submittedRef.current = false;
    const focusTitle = () => {
      const el = editorTitleWrap ? titleAreaRef.current : titleInputRef.current;
      if (!el) return;
      el.focus();
      const len = el.value.length;
      try {
        el.setSelectionRange(len, len);
      } catch {
        // ignore
      }
    };
    const raf = window.requestAnimationFrame(focusTitle);
    const t1 = window.setTimeout(focusTitle, 60);
    const t2 = window.setTimeout(focusTitle, 150);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [target, editorTitleWrap]);

  useEffect(() => {
    if (!resizingRef.current) {
      setLocalWidth(editorWidth);
      setLocalHeight(editorHeight);
      latestSizeRef.current = { w: editorWidth, h: editorHeight };
    }
  }, [editorWidth, editorHeight]);

  useEffect(() => {
    if (editorTitleWrap && titleAreaRef.current) {
      const el = titleAreaRef.current;
      el.style.height = 'auto';
      el.style.height = `${Math.min(92, Math.max(24, el.scrollHeight))}px`;
    }
  }, [title, editorTitleWrap, open, localWidth]);

  useEffect(() => {
    if (!target) return;
    setConfirmDelete(false);
    setNewLabelInput('');
    setTitleError(null);

    if (target.mode === 'edit' && target.task) {
      const t = target.task;
      setTitle(t.title);
      setDone(t.done);
      setProjectId(t.project_id);
      const due = toLocalDateAndTime(t.due_date);
      setDueDate(due.date);
      setDueTime(due.time === '00:00' || due.time === '23:59' ? '' : due.time);

      const st = toLocalDateAndTime(t.start_date);
      const ed = toLocalDateAndTime(t.end_date);
      setStartDate(st.date);
      setEndDate(ed.date);
      setShowSpan(Boolean(st.date || ed.date));

      setReminders(t.reminders || []);
      setPriority(t.priority || 0);
      setSelectedLabelIds((t.labels || []).map((l) => l.id));
      setHexColor(normalizeHexColor(t.hex_color) || '');
      setDescription(t.description || '');
      setRepeatMode(t.repeat_mode || 0);

      if (t.repeat_mode === 1) {
        setRepeatPreset('monthly');
      } else if (!t.repeat_after) {
        setRepeatPreset('none');
      } else if (t.repeat_after === 86400) {
        setRepeatPreset('daily');
      } else if (t.repeat_after === 604800) {
        setRepeatPreset('weekly');
      } else if (t.repeat_after === 31536000) {
        setRepeatPreset('yearly');
      } else {
        setRepeatPreset('custom');
        if (t.repeat_after % 31536000 === 0) {
          setCustomRepeatUnit('year');
          setCustomRepeatValue(t.repeat_after / 31536000);
        } else if (t.repeat_after % 2592000 === 0) {
          setCustomRepeatUnit('month');
          setCustomRepeatValue(t.repeat_after / 2592000);
        } else if (t.repeat_after % 604800 === 0) {
          setCustomRepeatUnit('week');
          setCustomRepeatValue(t.repeat_after / 604800);
        } else if (t.repeat_after % 86400 === 0) {
          setCustomRepeatUnit('day');
          setCustomRepeatValue(t.repeat_after / 86400);
        } else {
          setCustomRepeatUnit('hour');
          setCustomRepeatValue(Math.max(1, Math.round(t.repeat_after / 3600)));
        }
      }
    } else {
      setTitle(target.initialTitle || '');
      setDone(false);
      setProjectId(target.defaultProjectId);
      setDueDate(target.initialDateKey || dayjs().format('YYYY-MM-DD'));
      setDueTime(defaultDueTime === '00:00' || defaultDueTime === '23:59' ? '' : defaultDueTime);
      setStartDate('');
      setEndDate('');
      setShowSpan(false);
      setReminders(
        defaultReminderOffsets.map((period) => ({
          reminder: VIKUNJA_EMPTY_DATE,
          relative_period: period,
          relative_to: 'due_date',
        })),
      );
      setRepeatPreset('none');
      setRepeatMode(0);
      setPriority(defaultPriority);
      setSelectedLabelIds([]);
      setHexColor('');
      setDescription('');
    }
  }, [target]);

  if (!target) return null;

  const computeRepeatPayload = (): { repeat_after: number; repeat_mode: number } => {
    if (repeatPreset === 'none') return { repeat_after: 0, repeat_mode: 0 };
    if (repeatPreset === 'monthly') return { repeat_after: 0, repeat_mode: 1 };
    const unitMap: Record<RepeatUnit, number> = {
      hour: 3600,
      day: 86400,
      week: 604800,
      month: 2592000,
      year: 31536000,
    };
    const unitSec = unitMap[customRepeatUnit] || 86400;
    const repeat_after =
      repeatPreset === 'daily'
        ? 86400
        : repeatPreset === 'weekly'
          ? 604800
          : repeatPreset === 'yearly'
            ? 31536000
            : Math.max(1, customRepeatValue) * unitSec;
    return {
      repeat_after,
      repeat_mode: repeatMode === 2 ? 2 : 0,
    };
  };

  const commitPayload = (overrideDone?: boolean) => {
    if (submittedRef.current) return;
    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setTitleError('请先填写事项标题');
      const el = editorTitleWrap ? titleAreaRef.current : titleInputRef.current;
      el?.focus();
      return;
    }
    submittedRef.current = true;
    const rep = computeRepeatPayload();
    const effectiveDone = overrideDone !== undefined ? overrideDone : done;

    const payload: Partial<VikunjaTask> = {
      title: cleanTitle,
      done: target.mode === 'create' ? false : effectiveDone,
      project_id: projectId,
      due_date: combineDateAndTime(dueDate, dueTime),
      start_date:
        showSpan && startDate ? combineDateAndTime(startDate, '00:00') : VIKUNJA_EMPTY_DATE,
      end_date:
        showSpan && endDate ? combineDateAndTime(endDate, '23:59') : VIKUNJA_EMPTY_DATE,
      reminders,
      repeat_after: rep.repeat_after,
      repeat_mode: rep.repeat_mode,
      priority,
      hex_color: hexColor.replace('#', ''),
      description,
    };

    if (target.mode === 'create') {
      onSaveCreate(projectId, payload, selectedLabelIds);
    } else if (target.task) {
      onSaveUpdate(target.task.id, payload, selectedLabelIds);
    }
    onClose();
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    commitPayload();
  };

  const handleStartResize = (e: React.PointerEvent, mode: 'both' | 'height') => {
    e.stopPropagation();
    e.preventDefault();
    resizingRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startW: localWidth,
      startH: localHeight,
    };

    const onMove = (ev: PointerEvent) => {
      if (!resizingRef.current) return;
      const dx = mode === 'both' ? ev.clientX - resizingRef.current.startX : 0;
      const dy = ev.clientY - resizingRef.current.startY;
      const nextW = Math.max(300, Math.min(560, Math.round(resizingRef.current.startW + dx)));
      const nextH = Math.max(340, Math.min(820, Math.round(resizingRef.current.startH + dy)));
      latestSizeRef.current = { w: nextW, h: nextH };
      setLocalWidth(nextW);
      setLocalHeight(nextH);
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      resizingRef.current = null;
      onUpdateEditorPrefs({
        editorWidth: latestSizeRef.current.w,
        editorHeight: latestSizeRef.current.h,
        editorTitleWrap,
      });
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const toggleRelativeReminder = (period: number) => {
    const exists = reminders.some(
      (r) => r.relative_to === 'due_date' && r.relative_period === period,
    );
    if (exists) {
      setReminders((prev) =>
        prev.filter((r) => !(r.relative_to === 'due_date' && r.relative_period === period)),
      );
    } else {
      setReminders((prev) => [
        ...prev,
        { reminder: VIKUNJA_EMPTY_DATE, relative_period: period, relative_to: 'due_date' },
      ]);
    }
  };

  const addCustomReminder = (iso: string) => {
    setReminders((prev) => [
      ...prev,
      { reminder: iso, relative_period: 0, relative_to: '' },
    ]);
  };

  const handleCreateInlineLabel = async () => {
    const t = newLabelInput.trim();
    if (!t) return;
    try {
      const created = await createNewVikunjaLabel(t);
      if (created) {
        setSelectedLabelIds((prev) => [...prev, created.id]);
      }
      setNewLabelInput('');
    } catch (err) {
      console.error(err);
    }
  };

  const activeProjects = projects.filter((p) => !p.is_archived);
  const clampedW = Math.min(localWidth, Math.max(280, window.innerWidth - 16));
  const clampedH = Math.min(localHeight, Math.max(300, window.innerHeight - 12));

  return (
    <div
      ref={standaloneWindow ? undefined : refs.setFloating}
      style={
        standaloneWindow
          ? undefined
          : {
              ...floatingStyles,
              width: `${clampedW}px`,
              height: `${clampedH}px`,
            }
      }
      {...(standaloneWindow ? {} : getFloatingProps())}
      className={
        standaloneWindow
          ? 'widget-glass-popover relative flex h-full w-full flex-col overflow-hidden rounded-xl text-xs'
          : 'widget-glass-popover relative z-50 flex flex-col overflow-hidden rounded-xl text-xs'
      }
    >
      <form onSubmit={handleSave} className="flex min-h-0 flex-1 flex-col">
        {/* 固定顶栏：独立窗口支持拖动 + 标题（可选换行）+ 自动换行开关 + 关闭 */}
        <div
          onMouseDown={(e) => {
            if (!standaloneWindow || e.button !== 0) return;
            const el = e.target as HTMLElement;
            if (el.closest('button, input, textarea, select')) return;
            getCurrentWindow().startDragging().catch(() => {});
          }}
          className={`flex shrink-0 items-start gap-2 border-b px-3.5 pb-2 pt-3 ${
            titleError ? 'border-rose-400/70' : 'border-white/10'
          } ${standaloneWindow ? 'cursor-move' : ''}`}
        >
          {editorTitleWrap ? (
            <textarea
              ref={titleAreaRef}
              rows={1}
              autoFocus
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (titleError) setTitleError(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  commitPayload();
                }
              }}
              placeholder="事项标题"
              className={`min-h-[24px] flex-1 resize-none overflow-hidden bg-transparent text-sm font-medium leading-snug text-white outline-none ${
                titleError ? 'placeholder:text-rose-300/90' : 'placeholder:text-slate-400'
              }`}
            />
          ) : (
            <input
              ref={titleInputRef}
              type="text"
              autoFocus
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                if (titleError) setTitleError(null);
              }}
              placeholder="事项标题"
              className={`flex-1 bg-transparent text-sm font-medium text-white outline-none ${
                titleError ? 'placeholder:text-rose-300/90' : 'placeholder:text-slate-400'
              }`}
            />
          )}

          <div className="flex shrink-0 items-center gap-1 pt-0.5">
            <button
              type="button"
              onClick={() =>
                onUpdateEditorPrefs({
                  editorWidth: localWidth,
                  editorHeight: localHeight,
                  editorTitleWrap: !editorTitleWrap,
                })
              }
              className={`rounded p-1 transition ${
                editorTitleWrap
                  ? 'accent-soft-active border'
                  : 'text-slate-400 hover:bg-white/10 hover:text-white'
              }`}
              title={editorTitleWrap ? '标题自动换行：已开启' : '标题单行显示（点击开启自动换行）'}
            >
              <WrapText className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {titleError && (
          <div className="flex shrink-0 items-center gap-1.5 border-b border-rose-400/25 bg-rose-500/15 px-3.5 py-1.5 text-[11px] text-rose-200">
            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-300" />
            <span>{titleError}</span>
          </div>
        )}

        {/* 中部可滚动内容区 */}
        <div className="widget-scroll min-h-0 flex-1 space-y-2 overflow-y-auto px-3.5 py-2.5">
          {/* 所属 Project */}
          <div className="flex items-center gap-2">
            <span className="w-14 shrink-0 text-[11px] text-slate-400">所属项目</span>
            <select
              value={projectId}
              onChange={(e) => setProjectId(Number(e.target.value))}
              className="flex-1 rounded-md border border-white/15 bg-slate-900/90 px-2 py-1 text-[11px] text-white outline-none"
            >
              {activeProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
          </div>

          {/* 到期时间 */}
          <div className="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-2">
            <div className="flex items-center justify-between text-[11px] text-slate-300">
              <span className="flex items-center gap-1">
                <Calendar className="h-3.5 w-3.5 accent-text" /> 到期时间
              </span>
              <div className="flex gap-1 text-[10px]">
                {[
                  { label: '今天', dateKey: dayjs().format('YYYY-MM-DD') },
                  { label: '明天', dateKey: dayjs().add(1, 'day').format('YYYY-MM-DD') },
                  {
                    label: '下周一',
                    dateKey: dayjs().add(1, 'week').startOf('isoWeek').format('YYYY-MM-DD'),
                  },
                ].map((opt) => {
                  const active = dueDate === opt.dateKey;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setDueDate(opt.dateKey)}
                      className={`rounded px-1.5 py-0.5 transition ${
                        active
                          ? 'accent-solid-btn font-semibold'
                          : 'bg-white/10 text-slate-200 hover:bg-white/20'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => {
                    setDueDate('');
                    setDueTime('');
                  }}
                  className="rounded bg-white/10 px-1.5 py-0.5 text-rose-300 hover:bg-rose-500/20"
                >
                  清除
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-1.5">
              <DatePickerField
                value={dueDate}
                onChange={setDueDate}
                placeholder="选择日期"
              />
              <TimePickerField
                value={dueTime}
                onChange={setDueTime}
                placeholder="时间（可选）"
              />
            </div>

            <button
              type="button"
              onClick={() => setShowSpan((v) => !v)}
              className="accent-text flex items-center gap-1 text-[10.5px] hover:underline"
            >
              <Clock className="h-3 w-3" />
              {showSpan ? '收起起止日期' : '设置起止日期'}
            </button>

            {showSpan && (
              <div className="grid grid-cols-2 gap-1.5 pt-1">
                <div>
                  <div className="mb-0.5 text-[10px] text-slate-400">开始日期</div>
                  <DatePickerField
                    value={startDate}
                    onChange={setStartDate}
                    placeholder="开始日期"
                  />
                </div>
                <div>
                  <div className="mb-0.5 text-[10px] text-slate-400">结束日期</div>
                  <DatePickerField
                    value={endDate}
                    onChange={setEndDate}
                    placeholder="结束日期"
                  />
                </div>
              </div>
            )}
          </div>

          {/* 提醒 */}
          <div className="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-2">
            <div className="flex items-center justify-between text-[11px] text-slate-300">
              <span className="flex items-center gap-1">
                <Bell className="h-3.5 w-3.5 text-amber-300" /> 提醒设置 ({reminders.length})
              </span>
              {onSaveDefaultReminders && (
                <button
                  type="button"
                  onClick={() => {
                    const offsets = reminders
                      .filter((r) => r.relative_to === 'due_date')
                      .map((r) => r.relative_period);
                    onSaveDefaultReminders(offsets);
                  }}
                  className="accent-text rounded px-1.5 py-0.5 text-[10px] hover:bg-white/10"
                  title="将当前选中的相对提醒设为今后新建事项的默认值"
                >
                  设为默认
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-1">
              {REMINDER_PRESETS.map((p) => {
                const active = reminders.some(
                  (r) => r.relative_to === 'due_date' && r.relative_period === p.period,
                );
                return (
                  <button
                    key={p.period}
                    type="button"
                    onClick={() => toggleRelativeReminder(p.period)}
                    className={`rounded-full px-2 py-0.5 text-[10px] transition ${
                      active
                        ? 'accent-solid-btn font-medium'
                        : 'bg-white/10 text-slate-300 hover:bg-white/20'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>
            <DateTimePickerField
              defaultBaseDate={dueDate}
              onConfirmAdd={addCustomReminder}
            />
            {reminders.filter((r) => !r.relative_to).length > 0 && (
              <div className="flex flex-wrap gap-1">
                {reminders.map((r, idx) =>
                  !r.relative_to ? (
                    <span
                      key={idx}
                      className="flex items-center gap-1 rounded bg-amber-400/20 px-1.5 py-0.5 text-[10px] text-amber-200"
                    >
                      {dayjs(r.reminder).format('MM-DD HH:mm')}
                      <button
                        type="button"
                        onClick={() =>
                          setReminders((prev) => prev.filter((_, i) => i !== idx))
                        }
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  ) : null,
                )}
              </div>
            )}
          </div>

          {/* 重复周期 */}
          <div className="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-2">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1 text-[11px] text-slate-300">
                <Repeat className="h-3.5 w-3.5 text-sky-300" /> 重复周期
              </span>
              <select
                value={repeatPreset}
                onChange={(e) => setRepeatPreset(e.target.value)}
                className="rounded border border-white/15 bg-slate-900/90 px-2 py-0.5 text-[11px] text-white outline-none"
              >
                <option value="none">不重复</option>
                <option value="daily">每天</option>
                <option value="weekly">每周</option>
                <option value="monthly">每月同日</option>
                <option value="yearly">每年</option>
                <option value="custom">自定义间隔</option>
              </select>
            </div>
            {repeatPreset === 'custom' && (
              <div className="flex items-center gap-1.5 text-[11px]">
                <span>每</span>
                <input
                  type="number"
                  min={1}
                  value={customRepeatValue}
                  onChange={(e) =>
                    setCustomRepeatValue(Math.max(1, Number(e.target.value) || 1))
                  }
                  className="w-14 rounded border border-white/15 bg-slate-900/80 px-2 py-0.5 text-white"
                />
                <select
                  value={customRepeatUnit}
                  onChange={(e) => setCustomRepeatUnit(e.target.value as RepeatUnit)}
                  className="rounded border border-white/15 bg-slate-900/80 px-2 py-0.5 text-white"
                >
                  <option value="hour">小时</option>
                  <option value="day">天</option>
                  <option value="week">周</option>
                  <option value="month">月 (30天)</option>
                  <option value="year">年</option>
                </select>
              </div>
            )}
            {repeatPreset !== 'none' && repeatPreset !== 'monthly' && (
              <div className="flex items-center gap-2 text-[10px] text-slate-300">
                <label className="flex cursor-pointer items-center gap-1">
                  <input
                    type="radio"
                    checked={repeatMode !== 2}
                    onChange={() => setRepeatMode(0)}
                  />
                  按原截止日顺延
                </label>
                <label className="flex cursor-pointer items-center gap-1">
                  <input
                    type="radio"
                    checked={repeatMode === 2}
                    onChange={() => setRepeatMode(2)}
                  />
                  按完成日顺延
                </label>
              </div>
            )}
          </div>

          {/* 优先级 */}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400">优先级</span>
            <div className="grid flex-1 grid-cols-6 gap-1">
              {PRIORITY_OPTIONS.map((p) => (
                <button
                  key={p.value}
                  type="button"
                  onClick={() => setPriority(p.value)}
                  className={`rounded py-1 text-[10px] transition ${
                    priority === p.value
                      ? 'accent-solid-btn font-semibold'
                      : 'bg-white/10 text-slate-300 hover:bg-white/20'
                  }`}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          {/* 标签与颜色 */}
          <div className="space-y-1.5 rounded-lg border border-white/10 bg-white/5 p-2">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1 text-[11px] text-slate-300">
                <Tag className="h-3.5 w-3.5 text-emerald-300" /> 标签与色条
              </span>
              <div className="flex items-center gap-1">
                {PASTEL_COLORS.map((c) => (
                  <button
                    key={c.label}
                    type="button"
                    onClick={() => setHexColor(c.value)}
                    style={{ backgroundColor: c.value || 'transparent' }}
                    className={`h-4 w-4 rounded-full border ${
                      hexColor.toUpperCase() === c.value.toUpperCase()
                        ? 'scale-110 border-white'
                        : 'border-white/30'
                    }`}
                    title={c.label}
                  />
                ))}
              </div>
            </div>

            <div className="flex flex-wrap gap-1">
              {labels.map((lb) => {
                const active = selectedLabelIds.includes(lb.id);
                return (
                  <button
                    key={lb.id}
                    type="button"
                    onClick={() =>
                      setSelectedLabelIds((prev) =>
                        prev.includes(lb.id)
                          ? prev.filter((id) => id !== lb.id)
                          : [...prev, lb.id],
                      )
                    }
                    className={`rounded-full border px-2 py-0.5 text-[10px] transition ${
                      active
                        ? 'accent-soft-active'
                        : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/15'
                    }`}
                  >
                    {lb.title}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-1">
              <input
                type="text"
                value={newLabelInput}
                onChange={(e) => setNewLabelInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleCreateInlineLabel();
                  }
                }}
                placeholder="新标签名，回车添加"
                className="flex-1 rounded border border-white/15 bg-slate-900/80 px-2 py-1 text-[10.5px] text-white outline-none"
              />
              <button
                type="button"
                onClick={handleCreateInlineLabel}
                className="rounded bg-white/10 p-1 hover:bg-white/20"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
          </div>

          {/* 描述 */}
          <textarea
            rows={2}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="备注"
            className="w-full rounded-lg border border-white/15 bg-white/5 px-2.5 py-1.5 text-[11px] text-white outline-none placeholder:text-slate-400"
          />
        </div>

        {/* 固定底部操作栏：始终直接可见 */}
        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-white/10 bg-black/20 px-3.5 py-2.5">
          {target.mode === 'edit' && target.task ? (
            <div className="flex items-center gap-1.5">
              {confirmDelete ? (
                <button
                  type="button"
                  onClick={() => {
                    onDelete(target.task!.id);
                    onClose();
                  }}
                  className="flex items-center gap-1 rounded bg-rose-500 px-2 py-1 text-[11px] font-medium text-white"
                >
                  确认删除
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="flex items-center gap-1 rounded px-2 py-1 text-[11px] text-rose-300 hover:bg-rose-500/15"
                >
                  <Trash2 className="h-3.5 w-3.5" /> 删除
                </button>
              )}

              <button
                type="button"
                onClick={() => commitPayload(!done)}
                className={`flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                  done
                    ? 'border-amber-300/40 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                    : 'border-emerald-400/40 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                }`}
              >
                {done ? (
                  <>
                    <RotateCcw className="h-3 w-3" /> 恢复未完成
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-3 w-3" /> 标记完成
                  </>
                )}
              </button>
            </div>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md bg-white/10 px-2.5 py-1 text-[11px] hover:bg-white/20"
            >
              取消
            </button>
            <button
              type="submit"
              className="accent-solid-btn rounded-md px-3 py-1 text-[11px] font-semibold"
            >
              保存
            </button>
          </div>
        </div>
      </form>

      {/* 底部与右下角拖动调尺寸手柄 */}
      {standaloneWindow ? (
        <div
          onMouseDown={(e) => {
            if (e.button !== 0) return;
            e.stopPropagation();
            getCurrentWindow().startResizeDragging('SouthEast').catch(() => {});
          }}
          className="absolute bottom-0 right-0 h-3.5 w-3.5 cursor-nwse-resize rounded-br-xl border-b-2 border-r-2 border-white/35 hover:border-white/75"
          title="拖动调整编辑框默认大小（自动记忆）"
        />
      ) : (
        <>
          <div
            onPointerDown={(e) => handleStartResize(e, 'height')}
            className="absolute inset-x-3 bottom-0 h-1 cursor-ns-resize"
            title="上下拖动调整编辑框高度"
          />
          <div
            onPointerDown={(e) => handleStartResize(e, 'both')}
            className="absolute bottom-0 right-0 h-3 w-3 cursor-nwse-resize rounded-br-xl border-b-2 border-r-2 border-white/35 hover:border-white/75"
            title="拖动调整编辑框默认大小"
          />
        </>
      )}
    </div>
  );
};
