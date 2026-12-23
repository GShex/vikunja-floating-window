import React, { useEffect, useMemo, useState } from 'react';
import {
  FloatingPortal,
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
  Calendar as CalendarIcon,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Clock,
  Plus,
  X,
} from 'lucide-react';
import { getChineseCalendarInfo } from '../../utils/chineseLunar';
import { CustomSelect } from '../common/CustomSelect';

dayjs.extend(isoWeek);

const MINI_WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];
const TIME_PRESETS = ['09:00', '10:00', '12:00', '14:00', '18:00', '20:00', '22:00'];
const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
const MINUTES = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, '0'));
const HOUR_OPTIONS = HOURS.map((h) => ({ value: h, label: `${h} 时` }));
const MINUTE_OPTIONS = MINUTES.map((m) => ({ value: m, label: `${m} 分` }));

interface MiniCalendarBodyProps {
  selectedDate: string;
  compact?: boolean;
  onSelectDate: (dateKey: string) => void;
  onClear?: () => void;
}

const MiniCalendarBody: React.FC<MiniCalendarBodyProps> = ({
  selectedDate,
  compact = false,
  onSelectDate,
  onClear,
}) => {
  const [viewMonth, setViewMonth] = useState<dayjs.Dayjs>(() =>
    selectedDate ? dayjs(selectedDate).startOf('month') : dayjs().startOf('month'),
  );

  useEffect(() => {
    if (selectedDate) {
      setViewMonth(dayjs(selectedDate).startOf('month'));
    }
  }, [selectedDate]);

  const cells = useMemo(() => {
    const start = viewMonth.startOf('month').startOf('isoWeek');
    const end = viewMonth.endOf('month').endOf('isoWeek');
    const total = end.diff(start, 'day') + 1;
    const todayKey = dayjs().format('YYYY-MM-DD');
    const out: {
      dateKey: string;
      dayNum: number;
      inMonth: boolean;
      isToday: boolean;
      lunarText: string;
      badge: string | null;
    }[] = [];
    for (let i = 0; i < total; i += 1) {
      const d = start.add(i, 'day');
      const dk = d.format('YYYY-MM-DD');
      const cn = getChineseCalendarInfo(d.toDate());
      out.push({
        dateKey: dk,
        dayNum: d.date(),
        inMonth: d.month() === viewMonth.month(),
        isToday: dk === todayKey,
        lunarText: cn.lunarText,
        badge: cn.holidayBadge,
      });
    }
    return out;
  }, [viewMonth]);

  return (
    <div>
      {/* 头部：年/月快速翻页 */}
      <div className={`${compact ? 'mb-1' : 'mb-1.5'} flex items-center justify-between text-[11px]`}>
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setViewMonth((m) => m.subtract(1, 'year'))}
            className="rounded p-1 text-slate-300 hover:bg-white/10 hover:text-white"
            title="上一年"
          >
            <ChevronsLeft className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setViewMonth((m) => m.subtract(1, 'month'))}
            className="rounded p-1 text-slate-300 hover:bg-white/10 hover:text-white"
            title="上个月"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => setViewMonth(dayjs().startOf('month'))}
          className="rounded px-2 py-0.5 font-medium text-white hover:bg-white/10"
          title="回到本月"
        >
          {viewMonth.format('YYYY年 M月')}
        </button>

        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={() => setViewMonth((m) => m.add(1, 'month'))}
            className="rounded p-1 text-slate-300 hover:bg-white/10 hover:text-white"
            title="下个月"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setViewMonth((m) => m.add(1, 'year'))}
            className="rounded p-1 text-slate-300 hover:bg-white/10 hover:text-white"
            title="下一年"
          >
            <ChevronsRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 星期 */}
      <div className="mb-1 grid grid-cols-7 text-center text-[10px] text-slate-400">
        {MINI_WEEKDAYS.map((w) => (
          <div key={w}>{w}</div>
        ))}
      </div>

      {/* 日期网格 */}
      <div className="grid grid-cols-7 gap-0.5">
        {cells.map((c) => {
          const isSelected = selectedDate === c.dateKey;
          return (
            <button
              key={c.dateKey}
              type="button"
              onClick={() => onSelectDate(c.dateKey)}
              className={`relative flex flex-col items-center justify-center rounded-md leading-tight transition ${
                compact ? 'h-7 text-[10.5px]' : 'h-9 text-[11px]'
              } ${
                isSelected
                  ? 'accent-solid-btn font-bold'
                  : c.isToday
                    ? 'border border-white/45 bg-white/15 font-semibold text-white'
                    : c.inMonth
                      ? 'text-slate-100 hover:bg-white/15'
                      : 'text-slate-500 hover:bg-white/10'
              }`}
            >
              <span>{c.dayNum}</span>
              <span className={`max-w-full truncate px-0.5 opacity-75 ${compact ? 'text-[8px]' : 'text-[8.5px]'}`}>
                {c.lunarText}
              </span>
              {c.badge && (
                <span
                  className={`absolute right-0.5 top-0.5 rounded-[2px] px-[2px] text-[7.5px] font-bold leading-none ${
                    c.badge === '休'
                      ? 'bg-emerald-400/80 text-slate-950'
                      : 'bg-amber-300/85 text-slate-950'
                  }`}
                >
                  {c.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* 快捷选择 */}
      <div className={`${compact ? 'mt-1.5 pt-1.5' : 'mt-2 pt-1.5'} flex items-center justify-between gap-1 border-t border-white/10 text-[10px]`}>
        <div className="flex gap-1">
          {[
            { label: '今天', dateKey: dayjs().format('YYYY-MM-DD') },
            { label: '明天', dateKey: dayjs().add(1, 'day').format('YYYY-MM-DD') },
            {
              label: '下周一',
              dateKey: dayjs().add(1, 'week').startOf('isoWeek').format('YYYY-MM-DD'),
            },
          ].map((opt) => {
            const active = selectedDate === opt.dateKey;
            return (
              <button
                key={opt.label}
                type="button"
                onClick={() => onSelectDate(opt.dateKey)}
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
        </div>
        {onClear && (
          <button
            type="button"
            onClick={onClear}
            className="rounded bg-white/10 px-1.5 py-0.5 text-rose-300 hover:bg-rose-500/20"
          >
            清除
          </button>
        )}
      </div>
    </div>
  );
};

interface DatePickerFieldProps {
  value: string;
  onChange: (dateKey: string) => void;
  placeholder?: string;
  allowClear?: boolean;
}

export const DatePickerField: React.FC<DatePickerFieldProps> = ({
  value,
  onChange,
  placeholder = '选择日期',
  allowClear = true,
}) => {
  const [open, setOpen] = useState(false);

  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    strategy: 'fixed',
    placement: 'bottom-start',
    middleware: [
      offset(5),
      flip({ padding: 8, fallbackStrategy: 'bestFit' }),
      shift({ padding: 8, crossAxis: true }),
    ],
    whileElementsMounted: autoUpdate,
  });

  const { getReferenceProps, getFloatingProps } = useInteractions([
    useDismiss(context, {
      outsidePress: (event) =>
        !(event.target as HTMLElement | null)?.closest('[data-custom-select-menu="true"]'),
    }),
  ]);

  return (
    <>
      <div className="relative flex items-center">
        <button
          ref={refs.setReference}
          {...getReferenceProps()}
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-1.5 rounded border border-white/15 bg-slate-900/80 px-2 py-1 text-left text-[11px] text-white transition hover:border-white/35"
        >
          <span className="flex min-w-0 items-center gap-1.5 truncate">
            <CalendarIcon className="h-3 w-3 shrink-0 accent-text" />
            <span className={value ? 'font-mono text-white' : 'text-slate-400'}>
              {value || placeholder}
            </span>
          </span>
          {allowClear && value && (
            <span
              role="button"
              tabIndex={-1}
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
              className="rounded p-0.5 text-slate-400 hover:bg-white/15 hover:text-white"
            >
              <X className="h-2.5 w-2.5" />
            </span>
          )}
        </button>
      </div>

      {open && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            style={floatingStyles}
            {...getFloatingProps()}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="widget-glass-popover widget-scroll-hairline z-[90] max-h-[calc(100vh-16px)] w-[264px] max-w-[calc(100vw-16px)] overflow-y-auto rounded-xl p-2.5 text-xs"
          >
            <MiniCalendarBody
              selectedDate={value}
              onSelectDate={(dk) => {
                onChange(dk);
                setOpen(false);
              }}
              onClear={
                allowClear
                  ? () => {
                      onChange('');
                      setOpen(false);
                    }
                  : undefined
              }
            />
          </div>
        </FloatingPortal>
      )}
    </>
  );
};

interface TimePickerFieldProps {
  value: string;
  onChange: (hhmm: string) => void;
  placeholder?: string;
  allowClear?: boolean;
}

export const TimePickerField: React.FC<TimePickerFieldProps> = ({
  value,
  onChange,
  placeholder = '时间（可选）',
  allowClear = true,
}) => {
  const [open, setOpen] = useState(false);

  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    strategy: 'fixed',
    placement: 'bottom-end',
    middleware: [
      offset(5),
      flip({ padding: 8, fallbackStrategy: 'bestFit' }),
      shift({ padding: 8, crossAxis: true }),
    ],
    whileElementsMounted: autoUpdate,
  });

  const { getReferenceProps, getFloatingProps } = useInteractions([
    useDismiss(context, {
      outsidePress: (event) =>
        !(event.target as HTMLElement | null)?.closest('[data-custom-select-menu="true"]'),
    }),
  ]);

  const [curHour, curMin] = useMemo(() => {
    if (!value || !value.includes(':')) return ['09', '00'];
    const [h, m] = value.split(':');
    return [h.padStart(2, '0'), m.padStart(2, '0')];
  }, [value]);

  return (
    <>
      <button
        ref={refs.setReference}
        {...getReferenceProps()}
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-1.5 rounded border border-white/15 bg-slate-900/80 px-2 py-1 text-left text-[11px] text-white transition hover:border-white/35"
      >
        <span className="flex min-w-0 items-center gap-1.5 truncate">
          <Clock className="h-3 w-3 shrink-0 accent-text" />
          <span className={value ? 'font-mono text-white' : 'text-slate-400'}>
            {value || placeholder}
          </span>
        </span>
        {allowClear && value && (
          <span
            role="button"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              onChange('');
            }}
            className="rounded p-0.5 text-slate-400 hover:bg-white/15 hover:text-white"
          >
            <X className="h-2.5 w-2.5" />
          </span>
        )}
      </button>

      {open && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            style={floatingStyles}
            {...getFloatingProps()}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="widget-glass-popover z-[90] flex max-h-[calc(100vh-16px)] w-[228px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-xl p-2.5 text-xs"
          >
            <div className="mb-1.5 flex shrink-0 items-center justify-between border-b border-white/10 pb-1 text-[11px]">
              <span className="font-medium text-slate-200">选择时间点</span>
              <span className="font-mono accent-text">{value || '未指定'}</span>
            </div>

            <div className="widget-scroll-hairline min-h-0 flex-1 overflow-y-auto">
              <div className="mb-2 flex flex-wrap gap-1">
                {TIME_PRESETS.map((tp) => (
                  <button
                    key={tp}
                    type="button"
                    onClick={() => {
                      onChange(tp);
                      setOpen(false);
                    }}
                    className={`rounded px-1.5 py-0.5 font-mono text-[10px] transition ${
                      value === tp
                        ? 'accent-solid-btn font-semibold'
                        : 'bg-white/10 text-slate-200 hover:bg-white/20'
                    }`}
                  >
                    {tp}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-2 gap-1.5 border-t border-white/10 pt-2">
                <div>
                  <div className="mb-1 text-center text-[10px] text-slate-400">时</div>
                  <div className="widget-scroll max-h-36 space-y-0.5 overflow-y-auto pr-0.5">
                    {HOURS.map((h) => (
                      <button
                        key={h}
                        type="button"
                        onClick={() => onChange(`${h}:${curMin}`)}
                        className={`w-full rounded py-0.5 text-center font-mono text-[11px] ${
                          curHour === h && value
                            ? 'accent-solid-btn font-semibold'
                            : 'text-slate-200 hover:bg-white/15'
                        }`}
                      >
                        {h}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="mb-1 text-center text-[10px] text-slate-400">分</div>
                  <div className="widget-scroll max-h-36 space-y-0.5 overflow-y-auto pr-0.5">
                    {MINUTES.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => onChange(`${curHour}:${m}`)}
                        className={`w-full rounded py-0.5 text-center font-mono text-[11px] ${
                          curMin === m && value
                            ? 'accent-solid-btn font-semibold'
                            : 'text-slate-200 hover:bg-white/15'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <div className="mt-2 flex shrink-0 items-center justify-between border-t border-white/10 pt-1.5 text-[10.5px]">
              {allowClear ? (
                <button
                  type="button"
                  onClick={() => {
                    onChange('');
                    setOpen(false);
                  }}
                  className="rounded bg-white/10 px-2 py-0.5 text-slate-300 hover:bg-white/20"
                >
                  清除时间
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="accent-solid-btn rounded px-2.5 py-0.5 font-semibold"
              >
                完成
              </button>
            </div>
          </div>
        </FloatingPortal>
      )}
    </>
  );
};

interface DateTimePickerFieldProps {
  defaultBaseDate?: string;
  onConfirmAdd: (isoString: string) => void;
}

export const DateTimePickerField: React.FC<DateTimePickerFieldProps> = ({
  defaultBaseDate,
  onConfirmAdd,
}) => {
  const [open, setOpen] = useState(false);
  const [pickDate, setPickDate] = useState(
    () => defaultBaseDate || dayjs().format('YYYY-MM-DD'),
  );
  const [pickHour, setPickHour] = useState('09');
  const [pickMinute, setPickMinute] = useState('00');

  useEffect(() => {
    if (open) {
      setPickDate(defaultBaseDate || dayjs().format('YYYY-MM-DD'));
    }
  }, [open, defaultBaseDate]);

  const { refs, floatingStyles, context } = useFloating({
    open,
    onOpenChange: setOpen,
    strategy: 'fixed',
    placement: 'bottom-start',
    middleware: [
      offset(5),
      flip({ padding: 8, fallbackStrategy: 'bestFit' }),
      shift({ padding: 8, crossAxis: true }),
    ],
    whileElementsMounted: autoUpdate,
  });

  const { getReferenceProps, getFloatingProps } = useInteractions([
    useDismiss(context, {
      outsidePress: (event) =>
        !(event.target as HTMLElement | null)?.closest('[data-custom-select-menu="true"]'),
    }),
  ]);

  const handleConfirm = () => {
    const iso = dayjs(`${pickDate}T${pickHour}:${pickMinute}:00`).toISOString();
    onConfirmAdd(iso);
    setOpen(false);
  };

  return (
    <>
      <button
        ref={refs.setReference}
        {...getReferenceProps()}
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-2 rounded border border-white/15 bg-slate-900/80 px-2 py-1 text-left text-[10.5px] text-slate-300 transition hover:border-white/35 hover:text-white"
      >
        <span className="flex items-center gap-1.5 truncate">
          <CalendarClock className="h-3.5 w-3.5 shrink-0 accent-text" />
          <span>添加指定时间提醒</span>
        </span>
        <span className="flex shrink-0 items-center gap-0.5 rounded bg-white/10 px-1.5 py-0.5 text-[10px]">
          <Plus className="h-2.5 w-2.5" /> 添加
        </span>
      </button>

      {open && (
        <FloatingPortal>
          <div
            ref={refs.setFloating}
            style={floatingStyles}
            {...getFloatingProps()}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            className="widget-glass-popover z-[90] flex max-h-[calc(100vh-16px)] w-[278px] max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-xl p-2.5 text-xs"
          >
            <div className="widget-scroll-hairline min-h-0 flex-1 overflow-y-auto">
              <MiniCalendarBody compact selectedDate={pickDate} onSelectDate={setPickDate} />

              {/* 时间点选择 */}
              <div className="mt-2 space-y-1.5 border-t border-white/10 pt-2">
                <div className="flex flex-wrap gap-1">
                  {['09:00', '12:00', '15:00', '18:00', '21:00'].map((tp) => {
                    const [hh, mm] = tp.split(':');
                    const active = pickHour === hh && pickMinute === mm;
                    return (
                      <button
                        key={tp}
                        type="button"
                        onClick={() => {
                          setPickHour(hh);
                          setPickMinute(mm);
                        }}
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                          active
                            ? 'accent-solid-btn font-semibold'
                            : 'bg-white/10 text-slate-200 hover:bg-white/20'
                        }`}
                      >
                        {tp}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-1.5 text-[11px]">
                  <Clock className="h-3.5 w-3.5 shrink-0 accent-text" />
                  <CustomSelect
                    compact
                    value={pickHour}
                    options={HOUR_OPTIONS}
                    onChange={setPickHour}
                    className="flex-1 font-mono"
                    menuClassName="font-mono"
                  />
                  <span>:</span>
                  <CustomSelect
                    compact
                    value={pickMinute}
                    options={MINUTE_OPTIONS}
                    onChange={setPickMinute}
                    className="flex-1 font-mono"
                    menuClassName="font-mono"
                  />
                </div>
              </div>
            </div>

            <div className="mt-2 flex shrink-0 items-center justify-between border-t border-white/10 pt-2">
              <span className="text-[10.5px] text-slate-300">
                将于 <span className="font-mono accent-text">{dayjs(pickDate).format('MM-DD')} {pickHour}:{pickMinute}</span> 提醒
              </span>
              <button
                type="button"
                onClick={handleConfirm}
                className="accent-solid-btn rounded px-2.5 py-1 text-[11px] font-semibold"
              >
                确认添加
              </button>
            </div>
          </div>
        </FloatingPortal>
      )}
    </>
  );
};
