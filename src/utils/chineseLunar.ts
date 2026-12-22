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
  lunarTitle: string | null;
  isJieQi: boolean;
  isFestival: boolean;
  isHighlighted: boolean;
  isFirstDayOfMonth: boolean;
  holidayBadge: '休' | '班' | null;
  holidayName: string | null;
}

const STATUTORY_FESTIVAL_SHORT: Record<string, string> = {
  元旦节: '元旦',
  元旦: '元旦',
  除夕: '除夕',
  春节: '春节',
  清明节: '清明',
  清明: '清明',
  劳动节: '劳动',
  端午节: '端午',
  中秋节: '中秋',
  国庆节: '国庆',
};

const COMMON_FESTIVAL_SHORT: Record<string, string> = {
  腊八节: '腊八',
  元宵节: '元宵',
  七夕节: '七夕',
  重阳节: '重阳',
  情人节: '情人',
  妇女节: '妇女',
  植树节: '植树',
  愚人节: '愚人',
  青年节: '青年',
  母亲节: '母亲',
  儿童节: '儿童',
  父亲节: '父亲',
  建党节: '建党',
  建军节: '建军',
  教师节: '教师',
  万圣节: '万圣',
  感恩节: '感恩',
  圣诞节: '圣诞',
};

function shortenCustomStatutoryHoliday(rawName: string): string | null {
  const trimmed = rawName.trim();
  if (!trimmed) return null;
  if (/(元旦|除夕|春节|清明|劳动|端午|中秋|国庆|法定节假日|调休|补班)/.test(trimmed)) {
    return null;
  }
  const stripped = trimmed
    .replace(/\s*(假期|放假|纪念日|节|日)$/g, '')
    .replace(/\s+/g, '')
    .trim();
  if (stripped.length < 2) return null;
  return stripped.slice(0, 2);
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

export function getChineseCalendarInfo(
  date: Date,
  showCommonFestivals = false,
): ChineseCalendarInfo {
  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  const d = date.getDate();
  const pad2 = (n: number) => String(n).padStart(2, '0');
  const dateKey = `${y}-${pad2(m)}-${pad2(d)}`;
  const cacheKey = `${dateKey}:${showCommonFestivals ? '1' : '0'}`;

  const cached = cache.get(cacheKey);
  if (cached) return cached;

  const solar = Solar.fromYmd(y, m, d);
  const lunar = solar.getLunar();
  const jieQi = lunar.getJieQi();
  const dayChinese = lunar.getDayInChinese();
  const lunarFestivals = lunar.getFestivals();
  const solarFestivals = solar.getFestivals();

  let holidayBadge: '休' | '班' | null = null;
  let holidayName: string | null = null;
  let subEntry: HolidayDayEntry | undefined;

  if (subscribedDays.size > 0 && subscribedYears.has(y)) {
    subEntry = subscribedDays.get(dateKey);
    if (subEntry) {
      holidayBadge = subEntry.badge;
      holidayName = subEntry.name;
    }
  } else {
    const holiday = HolidayUtil.getHoliday(y, m, d);
    if (holiday) {
      holidayBadge = holiday.isWork() ? '班' : '休';
      holidayName = holiday.getName();
    }
  }

  // 1. 法定节假日（仅正日子显示；或额外法定[休]节日首日兜底）
  let statutoryFestival: { short: string; full: string } | null = null;
  for (const f of lunarFestivals) {
    const short = STATUTORY_FESTIVAL_SHORT[f];
    if (short) {
      statutoryFestival = { short, full: f };
      break;
    }
  }
  if (!statutoryFestival) {
    for (const f of solarFestivals) {
      const short = STATUTORY_FESTIVAL_SHORT[f];
      if (short) {
        statutoryFestival = { short, full: f };
        break;
      }
    }
  }
  if (!statutoryFestival && jieQi === '清明') {
    statutoryFestival = { short: '清明', full: '清明节' };
  }
  if (!statutoryFestival && subEntry?.badge === '休' && subEntry.name) {
    const prevDate = new Date(y, m - 1, d - 1);
    const prevKey = `${prevDate.getFullYear()}-${pad2(prevDate.getMonth() + 1)}-${pad2(prevDate.getDate())}`;
    const prevSub = subscribedDays.get(prevKey);
    const isContinuation = prevSub?.badge === '休' && prevSub.name === subEntry.name;
    if (!isContinuation) {
      const short = shortenCustomStatutoryHoliday(subEntry.name);
      if (short) {
        statutoryFestival = { short, full: subEntry.name };
      }
    }
  }

  // 2. 常见传统/公历节日（仅在开启选项时生效）
  let commonFestival: { short: string; full: string } | null = null;
  if (showCommonFestivals) {
    for (const f of lunarFestivals) {
      const short = COMMON_FESTIVAL_SHORT[f];
      if (short) {
        commonFestival = { short, full: f };
        break;
      }
    }
    if (!commonFestival) {
      for (const f of solarFestivals) {
        const short = COMMON_FESTIVAL_SHORT[f];
        if (short) {
          commonFestival = { short, full: f };
          break;
        }
      }
    }
  }

  // 优先级：法定节假日 > 节气 > 常见传统/公历节日 > 普通农历
  let lunarText = dayChinese;
  let displayFull: string | null = null;
  let isFestival = false;
  if (statutoryFestival) {
    lunarText = statutoryFestival.short;
    displayFull = statutoryFestival.full;
    isFestival = true;
  } else if (jieQi) {
    lunarText = jieQi;
    displayFull = jieQi;
  } else if (commonFestival) {
    lunarText = commonFestival.short;
    displayFull = commonFestival.full;
    isFestival = true;
  }

  const isHighlighted = Boolean(statutoryFestival || jieQi || commonFestival);
  const lunarTitle = displayFull
    ? `${displayFull} · 农历${lunar.getMonthInChinese()}月${dayChinese}`
    : null;

  const info: ChineseCalendarInfo = {
    lunarText,
    lunarTitle,
    isJieQi: Boolean(jieQi),
    isFestival,
    isHighlighted,
    isFirstDayOfMonth: !isHighlighted && dayChinese === '初一',
    holidayBadge,
    holidayName,
  };

  cache.set(cacheKey, info);
  return info;
}
