import React, { useEffect, useMemo, useState } from 'react';
import dayjs from 'dayjs';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { ViewMode, WeekStartDay } from '../../types/widget';
import { getWeekStartDayjs } from '../../utils/calendarGrid';

interface PeriodPickerPopoverProps {
  standaloneWindow?: boolean;
  viewMode: ViewMode;
  anchorDate: Date;
  weekStartDay: WeekStartDay;
  className?: string;
  onSelectDate: (next: Date) => void;
  onGoToday: () => void;
  onClose: () => void;
}

const MONTH_LABELS = [
  '1月',
  '2月',
  '3月',
  '4月',
  '5月',
  '6月',
  '7月',
  '8月',
  '9月',
  '10月',
  '11月',
  '12月',
];

export const PeriodPickerPopover: React.FC<PeriodPickerPopoverProps> = ({
  standaloneWindow = false,
  viewMode,
  anchorDate,
  weekStartDay,
  className = '',
  onSelectDate,
  onGoToday,
  onClose,
}) => {
  const anchor = dayjs(anchorDate);
  const [viewYear, setViewYear] = useState(anchor.year());
  const [viewMonth, setViewMonth] = useState(anchor.month());

  useEffect(() => {
    const d = dayjs(anchorDate);
    setViewYear(d.year());
    setViewMonth(d.month());
  }, [anchorDate]);

  const today = dayjs().startOf('day');
  const activeAnchorKey = anchor.format('YYYY-MM-DD');
  const todayKey = today.format('YYYY-MM-DD');
  const activeWeekStartKey = getWeekStartDayjs(anchor, weekStartDay).format('YYYY-MM-DD');
  const todayWeekStartKey = getWeekStartDayjs(today, weekStartDay).format('YYYY-MM-DD');

  const weekdayHeaders =
    weekStartDay === 'sunday'
      ? ['日', '一', '二', '三', '四', '五', '六']
      : ['一', '二', '三', '四', '五', '六', '日'];

  const weekRows = useMemo(() => {
    const firstOfMonth = dayjs(new Date(viewYear, viewMonth, 1));
    const gridStart = getWeekStartDayjs(firstOfMonth, weekStartDay);
    const rows: dayjs.Dayjs[][] = [];
    for (let r = 0; r < 6; r += 1) {
      const row: dayjs.Dayjs[] = [];
      for (let c = 0; c < 7; c += 1) {
        row.push(gridStart.add(r * 7 + c, 'day'));
      }
      rows.push(row);
    }
    return rows;
  }, [viewYear, viewMonth, weekStartDay]);

  const handlePrevNav = () => {
    if (viewMode === 'month') {
      setViewYear((y) => y - 1);
    } else if (viewMonth === 0) {
      setViewYear((y) => y - 1);
      setViewMonth(11);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const handleNextNav = () => {
    if (viewMode === 'month') {
      setViewYear((y) => y + 1);
    } else if (viewMonth === 11) {
      setViewYear((y) => y + 1);
      setViewMonth(0);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  return (
    <div
      data-no-drag="true"
      data-header-popover="true"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className={
        standaloneWindow
          ? `w-full cursor-default p-2.5 text-xs select-none ${className}`
          : `widget-glass-popover widget-scroll-hairline absolute left-0 top-9 z-50 max-h-[calc(100vh-48px)] w-60 max-w-[calc(100vw-24px)] cursor-default overflow-y-auto rounded-xl p-2.5 text-xs ${className}`
      }
    >
      {/* 顶部年月切换与回到今天 */}
      <div className="mb-2 flex items-center justify-between gap-1 border-b border-white/10 pb-2">
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={handlePrevNav}
            className="rounded p-1 hover:bg-white/10"
            title={viewMode === 'month' ? '上一年' : '上一月'}
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <span className="min-w-[78px] text-center text-[11.5px] font-medium">
            {viewMode === 'month' ? `${viewYear}年` : `${viewYear}年 ${viewMonth + 1}月`}
          </span>
          <button
            type="button"
            onClick={handleNextNav}
            className="rounded p-1 hover:bg-white/10"
            title={viewMode === 'month' ? '下一年' : '下一月'}
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            onGoToday();
            onClose();
          }}
          className="accent-solid-btn shrink-0 rounded px-2 py-0.5 text-[10.5px] font-semibold"
        >
          回到今天
        </button>
      </div>

      {viewMode === 'month' ? (
        <div className="grid grid-cols-3 gap-1.5">
          {MONTH_LABELS.map((label, mIdx) => {
            const isSelected = anchor.year() === viewYear && anchor.month() === mIdx;
            const isCurrent = today.year() === viewYear && today.month() === mIdx;
            return (
              <button
                key={label}
                type="button"
                onClick={() => {
                  onSelectDate(new Date(viewYear, mIdx, 1));
                  onClose();
                }}
                className={`rounded-md border py-2 text-[11px] transition ${
                  isSelected
                    ? 'accent-soft-active font-semibold'
                    : isCurrent
                      ? 'border-white/25 bg-white/10 font-medium text-white hover:bg-white/15'
                      : 'border-transparent bg-white/5 text-slate-200 hover:bg-white/15'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      ) : (
        <div className="space-y-1">
          <div className="grid grid-cols-7 text-center text-[10px] text-slate-400">
            {weekdayHeaders.map((w) => (
              <div key={w} className="py-0.5">
                {w}
              </div>
            ))}
          </div>

          {viewMode === 'week' ? (
            <div className="space-y-0.5">
              {weekRows.map((row) => {
                const rowStartKey = row[0].format('YYYY-MM-DD');
                const isSelectedWeek = rowStartKey === activeWeekStartKey;
                const isCurrentWeek = rowStartKey === todayWeekStartKey;
                return (
                  <button
                    key={rowStartKey}
                    type="button"
                    onClick={() => {
                      onSelectDate(row[0].toDate());
                      onClose();
                    }}
                    className={`grid w-full grid-cols-7 rounded-md border py-1 text-center text-[11px] transition ${
                      isSelectedWeek
                        ? 'accent-soft-active font-medium'
                        : isCurrentWeek
                          ? 'border-white/25 bg-white/10 hover:bg-white/15'
                          : 'border-transparent hover:bg-white/10'
                    }`}
                  >
                    {row.map((day) => {
                      const key = day.format('YYYY-MM-DD');
                      const inViewMonth = day.month() === viewMonth;
                      const isRealToday = key === todayKey;
                      return (
                        <span
                          key={key}
                          className={`mx-auto flex h-5 w-5 items-center justify-center rounded-full ${
                            isRealToday
                              ? 'accent-solid-btn font-bold'
                              : inViewMonth
                                ? ''
                                : 'opacity-40'
                          }`}
                        >
                          {day.date()}
                        </span>
                      );
                    })}
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="grid grid-cols-7 gap-y-0.5 text-center">
              {weekRows.flat().map((day) => {
                const key = day.format('YYYY-MM-DD');
                const inViewMonth = day.month() === viewMonth;
                const isSelectedDay = key === activeAnchorKey;
                const isRealToday = key === todayKey;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      onSelectDate(day.toDate());
                      onClose();
                    }}
                    className={`mx-auto flex h-6 w-6 items-center justify-center rounded-full border text-[11px] transition ${
                      isSelectedDay
                        ? 'accent-solid-btn border-transparent font-bold'
                        : isRealToday
                          ? 'border-[var(--widget-accent)] font-semibold text-white hover:bg-white/15'
                          : inViewMonth
                            ? 'border-transparent text-slate-200 hover:bg-white/15'
                            : 'border-transparent text-slate-400 opacity-45 hover:bg-white/10'
                    }`}
                  >
                    {day.date()}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
