import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { fetch } from '@tauri-apps/plugin-http';
import dayjs from 'dayjs';
import { create } from 'zustand';
import {
  HolidayDayEntry,
  HolidaySubscriptionData,
  applyHolidaySubscriptionCache,
} from '../utils/chineseLunar';

export interface HolidaySubscriptionPreset {
  id: string;
  name: string;
  url: string;
  description: string;
}

export const HOLIDAY_SUBSCRIPTION_PRESETS: HolidaySubscriptionPreset[] = [
  {
    id: 'npmmirror-chinese-days-ics',
    name: '阿里云 CDN · chinese-days (ICS)',
    url: 'https://registry.npmmirror.com/chinese-days/latest/files/dist/holidays.ics',
    description: '',
  },
  {
    id: 'shuyz-china-holiday-ics',
    name: 'ShuYZ · 中国节假日补班 (ICS)',
    url: 'https://www.shuyz.com/githubfiles/china-holiday-calender/master/holidayCal.ics',
    description: '',
  },
  {
    id: 'apple-icloud-cn-ics',
    name: 'Apple iCloud · 中国大陆节假日 (ICS)',
    url: 'https://calendars.icloud.com/holidays/cn_zh.ics',
    description: '',
  },
  {
    id: 'npmmirror-chinese-days-json',
    name: '阿里云 CDN · chinese-days (JSON)',
    url: 'https://registry.npmmirror.com/chinese-days/latest/files/dist/chinese-days.json',
    description: '',
  },
];

const DEFAULT_DATA: HolidaySubscriptionData = {
  subscriptionUrl: HOLIDAY_SUBSCRIPTION_PRESETS[0].url,
  autoUpdate: true,
  lastUpdatedAt: null,
  sourceTitle: null,
  coveredYears: [],
  days: {},
};

interface HolidayStoreUiState {
  data: HolidaySubscriptionData;
  holidayVersion: number;
  updating: boolean;
  error: string | null;
  setData: (data: HolidaySubscriptionData) => void;
  setUpdating: (v: boolean) => void;
  setError: (msg: string | null) => void;
}

export const useHolidayStore = create<HolidayStoreUiState>((set) => ({
  data: DEFAULT_DATA,
  holidayVersion: 0,
  updating: false,
  error: null,
  setData: (data) => {
    applyHolidaySubscriptionCache(data);
    set((s) => ({ data, holidayVersion: s.holidayVersion + 1 }));
  },
  setUpdating: (updating) => set({ updating }),
  setError: (error) => set({ error }),
}));

function cleanHolidayName(raw: string): string {
  return raw
    .replace(/[（(][休班][)）]/g, '')
    .replace(/\s*(假期|补班)\s*第\d+天\/共\d+天/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseYmdDigits(raw: string): dayjs.Dayjs | null {
  const m = raw.match(/(\d{4})(\d{2})(\d{2})/);
  if (!m) return null;
  const d = dayjs(`${m[1]}-${m[2]}-${m[3]}`);
  return d.isValid() ? d.startOf('day') : null;
}

export function parseHolidaySubscriptionPayload(
  rawText: string,
  subscriptionUrl: string,
  autoUpdate: boolean,
): HolidaySubscriptionData {
  const trimmed = rawText.trim();
  const days: Record<string, HolidayDayEntry> = {};
  const yearSet = new Set<number>();

  if (trimmed.startsWith('{')) {
    const json = JSON.parse(trimmed) as {
      holidays?: Record<string, string>;
      workdays?: Record<string, string>;
    };
    const extractCnName = (val: string): string => {
      const parts = val.split(',');
      return parts[1]?.trim() || parts[0]?.trim() || '节假日';
    };
    for (const [dk, label] of Object.entries(json.holidays || {})) {
      const y = Number(dk.slice(0, 4));
      if (y > 1900) yearSet.add(y);
      days[dk] = { badge: '休', name: extractCnName(label) };
    }
    for (const [dk, label] of Object.entries(json.workdays || {})) {
      const y = Number(dk.slice(0, 4));
      if (y > 1900) yearSet.add(y);
      days[dk] = { badge: '班', name: extractCnName(label) };
    }
    return {
      subscriptionUrl,
      autoUpdate,
      lastUpdatedAt: new Date().toISOString(),
      sourceTitle: 'chinese-days JSON',
      coveredYears: Array.from(yearSet).sort((a, b) => a - b),
      days,
    };
  }

  if (!trimmed.includes('BEGIN:VCALENDAR')) {
    throw new Error('订阅内容既不是有效的 .ics 日历也不是 .json 数据');
  }

  // RFC 5545 折行合并
  const unfolded = trimmed.replace(/\r?\n[ \t]/g, '');
  const calHeader = unfolded.split('BEGIN:VEVENT')[0] || '';
  const calNameMatch =
    calHeader.match(/^X-WR-CALNAME[^:]*:(.+)$/m) ||
    calHeader.match(/^NAME[^:]*:(.+)$/m);
  const sourceTitle = calNameMatch ? calNameMatch[1].trim() : 'ICS 节假日订阅';

  const eventBlocks = unfolded.split('BEGIN:VEVENT').slice(1);
  for (const blockRaw of eventBlocks) {
    const block = blockRaw.split('END:VEVENT')[0] || '';
    const getProp = (prop: string): string => {
      const re = new RegExp(`^${prop}(?:;[^:]*)?:(.*)$`, 'm');
      const m = block.match(re);
      return m ? m[1].trim() : '';
    };

    const dtStartLine = block.match(/^DTSTART([^:]*):(.*)$/m);
    if (!dtStartLine) continue;
    const startRaw = dtStartLine[2].trim();
    const isAllDay =
      dtStartLine[1].includes('VALUE=DATE') || !startRaw.includes('T');
    const startDay = parseYmdDigits(startRaw);
    if (!startDay) continue;

    const dtEndRaw = getProp('DTEND');
    const endDay = dtEndRaw ? parseYmdDigits(dtEndRaw) : null;

    const summary = getProp('SUMMARY');
    const description = getProp('DESCRIPTION');
    const specialDay = getProp('X-APPLE-SPECIAL-DAY');
    const uid = getProp('UID');

    let badge: '休' | '班' | null = null;
    if (
      specialDay === 'ALTERNATE-WORKDAY' ||
      /[（(]班[)）]|补班|调休上班/.test(summary) ||
      description === '班' ||
      uid.includes('compensate')
    ) {
      badge = '班';
    } else if (
      specialDay === 'WORK-HOLIDAY' ||
      /[（(]休[)）]|假期|放假/.test(summary) ||
      description === '休' ||
      uid.includes('holiday')
    ) {
      badge = '休';
    }

    if (!badge) {
      // 跳过仅标注普通节气/民俗而不属于法定休/班的事件，避免误标
      continue;
    }

    const name = cleanHolidayName(summary) || (badge === '班' ? '调休补班' : '法定节假日');

    if (isAllDay && endDay && endDay.isAfter(startDay, 'day')) {
      let cur = startDay;
      let guard = 0;
      while (cur.isBefore(endDay, 'day') && guard < 30) {
        yearSet.add(cur.year());
        days[cur.format('YYYY-MM-DD')] = { badge, name };
        cur = cur.add(1, 'day');
        guard += 1;
      }
    } else {
      yearSet.add(startDay.year());
      days[startDay.format('YYYY-MM-DD')] = { badge, name };
    }
  }

  return {
    subscriptionUrl,
    autoUpdate,
    lastUpdatedAt: new Date().toISOString(),
    sourceTitle,
    coveredYears: Array.from(yearSet).sort((a, b) => a - b),
    days,
  };
}

export async function refreshHolidaySubscription(
  overrideUrl?: string,
  overrideAutoUpdate?: boolean,
): Promise<HolidaySubscriptionData> {
  const store = useHolidayStore.getState();
  const targetUrl = (overrideUrl ?? store.data.subscriptionUrl).trim();
  const autoUpdate = overrideAutoUpdate ?? store.data.autoUpdate;

  if (!targetUrl) {
    throw new Error('请填写有效的订阅链接');
  }

  store.setUpdating(true);
  store.setError(null);

  try {
    const resp = await fetch(targetUrl, {
      method: 'GET',
      connectTimeout: 15000,
    });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}: ${resp.statusText || '订阅拉取失败'}`);
    }
    const text = await resp.text();
    const parsed = parseHolidaySubscriptionPayload(text, targetUrl, autoUpdate);
    await invoke('save_holiday_subscription', { data: parsed });
    store.setData(parsed);
    return parsed;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '订阅更新失败';
    store.setError(msg);
    throw err;
  } finally {
    store.setUpdating(false);
  }
}

export async function updateHolidaySubscriptionSettings(
  subscriptionUrl: string,
  autoUpdate: boolean,
): Promise<void> {
  const current = useHolidayStore.getState().data;
  const next: HolidaySubscriptionData = {
    ...current,
    subscriptionUrl,
    autoUpdate,
  };
  await invoke('save_holiday_subscription', { data: next });
  useHolidayStore.getState().setData(next);
}

let holidayBridgeInitialized = false;

export async function initHolidaySubscriptionBridge(
  shouldAutoSync: boolean,
): Promise<() => void> {
  if (holidayBridgeInitialized) {
    return () => {};
  }
  holidayBridgeInitialized = true;

  const saved = await invoke<HolidaySubscriptionData>('get_holiday_subscription');
  useHolidayStore.getState().setData(saved);

  const unlisten = await listen<HolidaySubscriptionData>(
    'calendar:holiday-updated',
    (e) => {
      useHolidayStore.getState().setData(e.payload);
    },
  );

  // Leader 窗口在自动更新开启且距离上次更新超过 7 天（或首次运行）时静默刷新一次
  if (shouldAutoSync && saved.autoUpdate && saved.subscriptionUrl) {
    const lastMs = saved.lastUpdatedAt ? Date.parse(saved.lastUpdatedAt) : 0;
    const sevenDaysMs = 7 * 24 * 3600 * 1000;
    if (!lastMs || Date.now() - lastMs > sevenDaysMs) {
      refreshHolidaySubscription().catch(() => {
        // 离线启动时静默保持本地缓存与 lunar-typescript 兜底
      });
    }
  }

  return () => {
    unlisten();
    holidayBridgeInitialized = false;
  };
}
