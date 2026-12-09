import { HolidayUtil, Solar } from 'lunar-typescript';

export interface HolidayDayEntry {
  badge: '休' | '班' | null;
  name: string | null;
}

export interface HolidaySubscriptionData {
  subscriptionUrl: string;
  autoUpdate: boolean;
  lastUpdatedAt: string | null;
  sourceTitle: string | null;
  coveredYears: number[];
  days: Record<string, HolidayDayEntry>;
}

export interface ChineseCalendarInfo {
  lunarText: string;
  isJieQi: boolean;
  isFirstDayOfMonth: boolean;
  holidayBadge: '休' | '班' | null;
  holidayName: string | null;
}

const cache = new Map<string, ChineseCalendarInfo>();
let subscribedDays = new Map<string, HolidayDayEntry>();
let subscribedYears = new Set<number>();

export function applyHolidaySubscriptionCache(data: HolidaySubscriptionData): void {
  const nextDays = new Map<string, HolidayDayEntry>();
  for (const [k, v] of Object.entries(data.days || {})) {
    nextDays.set(k, v);
  }
  subscribedDays = nextDays;
  subscribedYears = new Set(data.coveredYears || []);
  cache.clear();
}

export function getChineseCalendarInfo(date: Date): ChineseCalendarInfo {
  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  const d = date.getDate();
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const dateKey = `${y}-${pad2(m)}-${pad2(d)}`;

  const cached = cache.get(dateKey);
  if (cached) return cached;

  const solar = Solar.fromYmd(y, m, d);
  const lunar = solar.getLunar();
  const jieQi = lunar.getJieQi();
  const dayChinese = lunar.getDayInChinese();

  let holidayBadge: '休' | '班' | null = null;
  let holidayName: string | null = null;

  if (subscribedDays.size > 0 && subscribedYears.has(y)) {
    const sub = subscribedDays.get(dateKey);
    if (sub) {
      holidayBadge = sub.badge;
      holidayName = sub.name;
    }
  } else {
    const holiday = HolidayUtil.getHoliday(y, m, d);
    if (holiday) {
      holidayBadge = holiday.isWork() ? '班' : '休';
      holidayName = holiday.getName();
    }
  }

  const info: ChineseCalendarInfo = {
    lunarText: jieQi || dayChinese,
    isJieQi: Boolean(jieQi),
    isFirstDayOfMonth: !jieQi && dayChinese === '初一',
    holidayBadge,
    holidayName,
  };

  cache.set(dateKey, info);
  return info;
}
