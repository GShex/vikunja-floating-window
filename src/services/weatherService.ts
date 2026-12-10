import React from 'react';
import { create } from 'zustand';
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { fetch } from '@tauri-apps/plugin-http';
import dayjs from 'dayjs';
import {
  Cloud,
  CloudFog,
  CloudLightning,
  CloudRain,
  CloudSnow,
  CloudSun,
  Sun,
  Wind,
} from 'lucide-react';
import {
  DEFAULT_WEATHER_CONFIG,
  PersistedLayoutState,
  WeatherConfig,
  WeatherProviderId,
} from '../types/widget';

export interface WeatherProviderPreset {
  id: WeatherProviderId;
  name: string;
}

export const WEATHER_PROVIDER_PRESETS: WeatherProviderPreset[] = [
  { id: 'nmc', name: '中央气象台' },
  { id: 'itboy', name: '中国天气网镜像 (CDN)' },
  { id: 'meizu', name: '魅族天气' },
  { id: 'open_meteo', name: 'Open-Meteo (全球)' },
];

export interface WeatherProvince {
  code: string;
  name: string;
}

export interface WeatherCity {
  code: string;
  province: string;
  city: string;
}

export interface DayWeatherForecast {
  dateKey: string;
  text: string;
  dayText: string;
  nightText: string;
  lowTemp: number | null;
  highTemp: number | null;
}

export interface WeatherSnapshot {
  provider: WeatherProviderId;
  cityName: string;
  province: string;
  stationCode: string;
  liveTemp: number | null;
  liveText: string;
  feelsLike: number | null;
  humidity: number | null;
  windDirect: string;
  windPower: string;
  alertText: string;
  sourceName: string;
  updatedAt: string;
  forecasts: Record<string, DayWeatherForecast>;
}

interface WeatherStoreState {
  weather: WeatherSnapshot | null;
  loading: boolean;
  error: string | null;
  provinces: WeatherProvince[];
  citiesByProvince: Record<string, WeatherCity[]>;
}

const WEATHER_CACHE_KEY = 'vikunja_weather_cache_v1';
const WEATHER_PROVINCES_KEY = 'vikunja_nmc_provinces_v1';
const CHINA_WEATHER_CODE9_CACHE_KEY = 'vikunja_cma_citycode9_v1';

function loadCachedWeather(): WeatherSnapshot | null {
  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as WeatherSnapshot;
  } catch {
    return null;
  }
}

function loadCachedProvinces(): WeatherProvince[] {
  try {
    const raw = localStorage.getItem(WEATHER_PROVINCES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function loadCityCode9Cache(): Record<string, string> {
  try {
    const raw = localStorage.getItem(CHINA_WEATHER_CODE9_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function saveCityCode9Cache(cache: Record<string, string>): void {
  try {
    localStorage.setItem(CHINA_WEATHER_CODE9_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // ignore
  }
}

export const useWeatherStore = create<WeatherStoreState>(() => ({
  weather: loadCachedWeather(),
  loading: false,
  error: null,
  provinces: loadCachedProvinces(),
  citiesByProvince: {},
}));

function cleanNmcText(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '9999' || trimmed === '-') return '';
  return trimmed;
}

function cleanNmcTemp(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const str = String(raw).trim();
  if (!str || str === '9999' || str === '-') return null;
  const num = Number(str);
  if (!Number.isFinite(num) || Math.abs(num) > 200) return null;
  return Math.round(num);
}

function cleanNmcOptionalNum(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const str = String(raw).trim();
  if (!str || str === '9999' || str === '-') return null;
  const num = Number(str);
  if (!Number.isFinite(num) || Math.abs(num) > 500) return null;
  return Math.round(num);
}

function parseSignedTemp(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const m = String(raw).match(/-?\d+/);
  if (!m) return null;
  const num = Number(m[0]);
  return Number.isFinite(num) && Math.abs(num) <= 100 ? num : null;
}

export async function fetchWeatherProvinces(): Promise<WeatherProvince[]> {
  const existing = useWeatherStore.getState().provinces;
  if (existing.length > 0) return existing;
  const resp = await fetch('http://www.nmc.cn/rest/province', {
    method: 'GET',
    connectTimeout: 8000,
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const data = (await resp.json()) as { code: string; name: string }[];
  const list = Array.isArray(data)
    ? data.map((item) => ({ code: String(item.code), name: String(item.name) }))
    : [];
  if (list.length > 0) {
    try {
      localStorage.setItem(WEATHER_PROVINCES_KEY, JSON.stringify(list));
    } catch {
      // ignore
    }
    useWeatherStore.setState({ provinces: list });
  }
  return list;
}

export async function fetchWeatherCitiesByProvince(
  provinceCode: string,
): Promise<WeatherCity[]> {
  if (!provinceCode) return [];
  const cached = useWeatherStore.getState().citiesByProvince[provinceCode];
  if (cached && cached.length > 0) return cached;

  const resp = await fetch(
    `http://www.nmc.cn/rest/province/${encodeURIComponent(provinceCode)}`,
    {
      method: 'GET',
      connectTimeout: 8000,
    },
  );
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const data = (await resp.json()) as {
    code: string;
    province: string;
    city: string;
  }[];
  const list = Array.isArray(data)
    ? data.map((item) => ({
        code: String(item.code),
        province: String(item.province || ''),
        city: String(item.city || ''),
      }))
    : [];
  useWeatherStore.setState((prev) => ({
    citiesByProvince: {
      ...prev.citiesByProvince,
      [provinceCode]: list,
    },
  }));
  return list;
}

async function fetchNmcPosition(): Promise<WeatherCity> {
  const resp = await fetch('http://www.nmc.cn/rest/position', {
    method: 'GET',
    connectTimeout: 8000,
  });
  if (!resp.ok) throw new Error(`定位失败 HTTP ${resp.status}`);
  const data = (await resp.json()) as {
    code?: string;
    province?: string;
    city?: string;
  };
  if (!data?.code) {
    throw new Error('未能识别当前 IP 位置');
  }
  return {
    code: data.code,
    province: data.province || '',
    city: data.city || '',
  };
}

interface ResolvedLocation {
  cityName: string;
  province: string;
  stationCode: string;
  lat: number | null;
  lon: number | null;
}

async function fetchIpApiLocation(): Promise<ResolvedLocation> {
  const resp = await fetch('http://ip-api.com/json/?lang=zh-CN', {
    method: 'GET',
    connectTimeout: 6000,
  });
  if (!resp.ok) throw new Error(`IP 定位失败 HTTP ${resp.status}`);
  const data = (await resp.json()) as {
    city?: string;
    regionName?: string;
    lat?: number;
    lon?: number;
  };
  return {
    cityName: data.city || '北京',
    province: data.regionName || '',
    stationCode: '',
    lat: Number.isFinite(Number(data.lat)) ? Number(data.lat) : null,
    lon: Number.isFinite(Number(data.lon)) ? Number(data.lon) : null,
  };
}

async function resolveCityAndCoords(config: WeatherConfig): Promise<ResolvedLocation> {
  if (!config.autoLocate && config.cityName.trim()) {
    return {
      cityName: config.cityName.trim(),
      province: '',
      stationCode: config.stationCode,
      lat: null,
      lon: null,
    };
  }
  try {
    const pos = await fetchNmcPosition();
    if (pos.city || pos.code) {
      return {
        cityName: pos.city || '北京',
        province: pos.province,
        stationCode: pos.code,
        lat: null,
        lon: null,
      };
    }
  } catch {
    // fallback to ip-api
  }
  try {
    return await fetchIpApiLocation();
  } catch {
    return {
      cityName: config.cityName.trim() || '北京',
      province: '',
      stationCode: config.stationCode,
      lat: null,
      lon: null,
    };
  }
}

async function resolveChinaWeatherCityCode9(cityName: string): Promise<string> {
  const trimmed = cityName.trim() || '北京';
  const stripped = trimmed.replace(/(市|地区|自治州|盟|县|区)$/, '').trim() || trimmed;
  const cache = loadCityCode9Cache();
  if (cache[trimmed]) return cache[trimmed];
  if (cache[stripped]) return cache[stripped];

  const queries = trimmed === stripped ? [trimmed] : [trimmed, stripped];
  for (const q of queries) {
    try {
      const resp = await fetch(
        `http://toy1.weather.com.cn/search?cityname=${encodeURIComponent(q)}`,
        {
          method: 'GET',
          connectTimeout: 6000,
          headers: {
            Referer: 'http://www.weather.com.cn/',
          },
        },
      );
      if (!resp.ok) continue;
      const raw = (await resp.text()).trim();
      const jsonStr = raw.replace(/^\(/, '').replace(/\);?$/, '');
      const list = JSON.parse(jsonStr) as { ref?: string }[];
      if (Array.isArray(list)) {
        for (const item of list) {
          const code = item?.ref?.split('~')[0]?.trim() || '';
          if (/^\d{9}$/.test(code)) {
            cache[trimmed] = code;
            cache[stripped] = code;
            saveCityCode9Cache(cache);
            return code;
          }
        }
      }
    } catch {
      // try next query
    }
  }

  return '101010100';
}

async function fetchFromNmc(config: WeatherConfig): Promise<WeatherSnapshot> {
  let stationCode = config.stationCode;
  let cityName = config.cityName;
  let province = '';

  if (config.autoLocate) {
    const pos = await fetchNmcPosition();
    stationCode = pos.code;
    cityName = pos.city || cityName;
    province = pos.province;
  } else if (!stationCode) {
    if (cityName.trim()) {
      throw new Error('当前手动城市未提供中央气象台站点编号，切换备用源');
    }
    const pos = await fetchNmcPosition();
    stationCode = pos.code;
    cityName = pos.city || cityName;
    province = pos.province;
  }

  const resp = await fetch(
    `http://www.nmc.cn/rest/weather?stationid=${encodeURIComponent(stationCode)}`,
    {
      method: 'GET',
      connectTimeout: 8000,
    },
  );
  if (!resp.ok) throw new Error(`天气获取失败 HTTP ${resp.status}`);
  const json = await resp.json();
  const root = json?.data ?? json;

  const station = root?.real?.station || root?.predict?.station || {};
  const realWeather = root?.real?.weather || {};
  const realWind = root?.real?.wind || {};
  const warn = root?.real?.warn || {};
  const details: any[] = Array.isArray(root?.predict?.detail) ? root.predict.detail : [];

  const forecasts: Record<string, DayWeatherForecast> = {};
  for (const d of details) {
    const dateKey = typeof d?.date === 'string' ? d.date.slice(0, 10) : '';
    if (!dateKey) continue;
    const dayInfo = cleanNmcText(d?.day?.weather?.info);
    const nightInfo = cleanNmcText(d?.night?.weather?.info);
    const tDay = cleanNmcTemp(d?.day?.weather?.temperature);
    const tNight = cleanNmcTemp(d?.night?.weather?.temperature);

    let lowTemp: number | null = null;
    let highTemp: number | null = null;
    if (tDay !== null && tNight !== null) {
      lowTemp = Math.min(tDay, tNight);
      highTemp = Math.max(tDay, tNight);
    } else if (tDay !== null) {
      highTemp = tDay;
      lowTemp = tDay;
    } else if (tNight !== null) {
      lowTemp = tNight;
      highTemp = tNight;
    }

    const text =
      dayInfo && nightInfo && dayInfo !== nightInfo
        ? `${dayInfo}转${nightInfo}`
        : dayInfo || nightInfo || '晴';

    forecasts[dateKey] = {
      dateKey,
      text,
      dayText: dayInfo || nightInfo || '晴',
      nightText: nightInfo || dayInfo || '晴',
      lowTemp,
      highTemp,
    };
  }

  const todayKey = dayjs().format('YYYY-MM-DD');
  const todayFc = forecasts[todayKey] || details[0];
  const liveText =
    cleanNmcText(realWeather.info) ||
    cleanNmcText(details[0]?.day?.weather?.info) ||
    cleanNmcText(details[0]?.night?.weather?.info) ||
    (todayFc?.dayText as string) ||
    '晴';

  const liveTemp =
    cleanNmcTemp(realWeather.temperature) ??
    cleanNmcTemp(details[0]?.day?.weather?.temperature) ??
    cleanNmcTemp(details[0]?.night?.weather?.temperature);

  const alertText = cleanNmcText(warn?.alert);

  return {
    provider: 'nmc',
    cityName: cleanNmcText(station.city) || cityName || '北京',
    province: cleanNmcText(station.province) || province,
    stationCode: cleanNmcText(station.code) || stationCode,
    liveTemp,
    liveText,
    feelsLike: cleanNmcTemp(realWeather.feelst),
    humidity: cleanNmcOptionalNum(realWeather.humidity),
    windDirect: cleanNmcText(realWind.direct),
    windPower: cleanNmcText(realWind.power),
    alertText: alertText === '暂无预警' ? '' : alertText,
    sourceName: '中央气象台',
    updatedAt: new Date().toISOString(),
    forecasts,
  };
}

async function fetchFromItboy(config: WeatherConfig): Promise<WeatherSnapshot> {
  const loc = await resolveCityAndCoords(config);
  const code9 = await resolveChinaWeatherCityCode9(loc.cityName);

  const resp = await fetch(
    `http://t.weather.itboy.net/api/weather/city/${encodeURIComponent(code9)}`,
    {
      method: 'GET',
      connectTimeout: 8000,
    },
  );
  if (!resp.ok) throw new Error(`中国天气网镜像 HTTP ${resp.status}`);
  const json = await resp.json();
  if (json?.status !== 200 || !json?.data) {
    throw new Error(json?.message || '中国天气网镜像返回异常');
  }

  const d = json.data;
  const fcList: any[] = Array.isArray(d.forecast) ? d.forecast : [];
  const forecasts: Record<string, DayWeatherForecast> = {};

  for (const item of fcList) {
    const dk = typeof item?.ymd === 'string' ? item.ymd.slice(0, 10) : '';
    if (!dk) continue;
    const typeText = typeof item.type === 'string' && item.type.trim() ? item.type.trim() : '晴';
    const highTemp = parseSignedTemp(item.high);
    const lowTemp = parseSignedTemp(item.low);
    forecasts[dk] = {
      dateKey: dk,
      text: typeText,
      dayText: typeText,
      nightText: typeText,
      lowTemp,
      highTemp,
    };
  }

  const todayKey = dayjs().format('YYYY-MM-DD');
  const todayItem = fcList.find((x) => x?.ymd === todayKey) || fcList[0];
  const liveNum = Number(d.wendu);
  const shiduNum = parseInt(String(d.shidu || ''), 10);

  return {
    provider: 'itboy',
    cityName:
      String(json?.cityInfo?.city || loc.cityName || '北京').replace(/市$/, '') || '北京',
    province: String(json?.cityInfo?.parent || loc.province || ''),
    stationCode: loc.stationCode || code9,
    liveTemp: Number.isFinite(liveNum) ? Math.round(liveNum) : null,
    liveText: String(todayItem?.type || '晴'),
    feelsLike: null,
    humidity: Number.isFinite(shiduNum) ? shiduNum : null,
    windDirect: String(todayItem?.fx || ''),
    windPower: String(todayItem?.fl || ''),
    alertText: '',
    sourceName: '中国天气网镜像',
    updatedAt: new Date().toISOString(),
    forecasts,
  };
}

async function fetchFromMeizu(config: WeatherConfig): Promise<WeatherSnapshot> {
  const loc = await resolveCityAndCoords(config);
  const code9 = await resolveChinaWeatherCityCode9(loc.cityName);

  const resp = await fetch(
    `http://aider.meizu.com/app/weather/listWeather?cityIds=${encodeURIComponent(code9)}`,
    {
      method: 'GET',
      connectTimeout: 8000,
    },
  );
  if (!resp.ok) throw new Error(`魅族天气 HTTP ${resp.status}`);
  const json = await resp.json();
  const v = json?.value?.[0];
  if (!v) {
    throw new Error('魅族天气未返回城市数据');
  }

  const weathers: any[] = Array.isArray(v.weathers) ? v.weathers : [];
  const forecasts: Record<string, DayWeatherForecast> = {};

  for (const w of weathers) {
    const dk = typeof w?.date === 'string' ? w.date.slice(0, 10) : '';
    if (!dk) continue;
    const dayText = String(w.weather || '晴');
    const nightText = String(w.nightWeather || dayText);
    const text = dayText !== nightText ? `${dayText}转${nightText}` : dayText;
    const highTemp = parseSignedTemp(w.temp_day_c);
    const lowTemp = parseSignedTemp(w.temp_night_c);
    forecasts[dk] = {
      dateKey: dk,
      text,
      dayText,
      nightText,
      lowTemp,
      highTemp,
    };
  }

  const rt = v.realtime || {};
  const liveTemp = parseSignedTemp(rt.temp);
  const feelsLike = parseSignedTemp(rt.sendibleTemp);
  const humidity = parseSignedTemp(rt.sD);
  const alarm = v.alarms?.[0]?.alarmDesc || '';

  return {
    provider: 'meizu',
    cityName: String(v.city || loc.cityName || '北京').replace(/市$/, '') || '北京',
    province: String(v.provinceName || loc.province || ''),
    stationCode: loc.stationCode || code9,
    liveTemp,
    liveText: String(rt.weather || weathers[0]?.weather || '晴'),
    feelsLike,
    humidity,
    windDirect: String(rt.wD || ''),
    windPower: String(rt.wS || ''),
    alertText: String(alarm),
    sourceName: '魅族天气',
    updatedAt: new Date().toISOString(),
    forecasts,
  };
}

function wmoCodeToText(code: number): string {
  if (code === 0) return '晴';
  if (code === 1 || code === 2) return '多云';
  if (code === 3) return '阴';
  if (code === 45 || code === 48) return '雾';
  if (code >= 51 && code <= 67) return '小雨';
  if (code >= 71 && code <= 77) return '小雪';
  if (code >= 80 && code <= 82) return '阵雨';
  if (code >= 85 && code <= 86) return '阵雪';
  if (code >= 95) return '雷阵雨';
  return '多云';
}

async function fetchFromOpenMeteo(config: WeatherConfig): Promise<WeatherSnapshot> {
  let lat = 39.9042;
  let lon = 116.4074;
  let resolvedCity = config.cityName.trim() || '北京';
  let resolvedProvince = '';
  let resolvedByCoords = false;

  if (config.autoLocate) {
    try {
      const ipLoc = await fetchIpApiLocation();
      if (ipLoc.lat !== null && ipLoc.lon !== null) {
        lat = ipLoc.lat;
        lon = ipLoc.lon;
        resolvedCity = ipLoc.cityName;
        resolvedProvince = ipLoc.province;
        resolvedByCoords = true;
      }
    } catch {
      try {
        const pos = await fetchNmcPosition();
        if (pos.city) resolvedCity = pos.city;
        if (pos.province) resolvedProvince = pos.province;
      } catch {
        // ignore
      }
    }
  }

  if (!resolvedByCoords && resolvedCity) {
    const cleanCity = resolvedCity.replace(/(市|地区|自治州)$/, '').trim() || resolvedCity;
    for (const q of cleanCity === resolvedCity ? [resolvedCity] : [cleanCity, resolvedCity]) {
      try {
        const geoResp = await fetch(
          `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=1&language=zh`,
          { method: 'GET', connectTimeout: 6000 },
        );
        if (geoResp.ok) {
          const geo = await geoResp.json();
          const first = geo?.results?.[0];
          if (first) {
            lat = first.latitude;
            lon = first.longitude;
            resolvedCity = first.name || resolvedCity;
            break;
          }
        }
      } catch {
        // ignore geocoding failure
      }
    }
  }

  const resp = await fetch(
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=auto`,
    { method: 'GET', connectTimeout: 8000 },
  );
  if (!resp.ok) throw new Error(`Open-Meteo HTTP ${resp.status}`);
  const data = await resp.json();

  const forecasts: Record<string, DayWeatherForecast> = {};
  const dates: string[] = data?.daily?.time || [];
  const codes: number[] = data?.daily?.weather_code || [];
  const maxT: number[] = data?.daily?.temperature_2m_max || [];
  const minT: number[] = data?.daily?.temperature_2m_min || [];

  dates.forEach((dk, idx) => {
    const text = wmoCodeToText(codes[idx] ?? 1);
    forecasts[dk] = {
      dateKey: dk,
      text,
      dayText: text,
      nightText: text,
      lowTemp: Number.isFinite(minT[idx]) ? Math.round(minT[idx]) : null,
      highTemp: Number.isFinite(maxT[idx]) ? Math.round(maxT[idx]) : null,
    };
  });

  return {
    provider: 'open_meteo',
    cityName: resolvedCity.replace(/市$/, '') || '北京',
    province: resolvedProvince,
    stationCode: config.stationCode || '',
    liveTemp: Number.isFinite(data?.current?.temperature_2m)
      ? Math.round(data.current.temperature_2m)
      : null,
    liveText: wmoCodeToText(data?.current?.weather_code ?? 1),
    feelsLike: Number.isFinite(data?.current?.apparent_temperature)
      ? Math.round(data.current.apparent_temperature)
      : null,
    humidity: Number.isFinite(data?.current?.relative_humidity_2m)
      ? Math.round(data.current.relative_humidity_2m)
      : null,
    windDirect: '',
    windPower: Number.isFinite(data?.current?.wind_speed_10m)
      ? `${Math.round(data.current.wind_speed_10m)} km/h`
      : '',
    alertText: '',
    sourceName: 'Open-Meteo',
    updatedAt: new Date().toISOString(),
    forecasts,
  };
}

async function fetchByProvider(
  provider: WeatherProviderId,
  config: WeatherConfig,
): Promise<WeatherSnapshot> {
  switch (provider) {
    case 'itboy':
      return fetchFromItboy(config);
    case 'meizu':
      return fetchFromMeizu(config);
    case 'open_meteo':
      return fetchFromOpenMeteo(config);
    case 'nmc':
    default:
      return fetchFromNmc(config);
  }
}

let inFlightWeatherPromise: Promise<WeatherSnapshot | null> | null = null;
let weatherRequestSeq = 0;
let liveWeatherConfig: WeatherConfig = DEFAULT_WEATHER_CONFIG;

export function setLiveWeatherConfig(config: WeatherConfig): void {
  liveWeatherConfig = { ...DEFAULT_WEATHER_CONFIG, ...config };
}

function sameManualCity(existing: WeatherSnapshot, config: WeatherConfig): boolean {
  if (config.autoLocate) return true;
  if (config.stationCode && existing.stationCode && existing.stationCode === config.stationCode) {
    return true;
  }
  const targetCity = config.cityName.trim().replace(/市$/, '');
  const curCity = existing.cityName.trim().replace(/市$/, '');
  if (targetCity && curCity) {
    return targetCity === curCity;
  }
  return !config.stationCode && !targetCity;
}

export async function refreshWeather(
  config: WeatherConfig = liveWeatherConfig,
  force = true,
): Promise<WeatherSnapshot | null> {
  const effectiveConfig: WeatherConfig = { ...DEFAULT_WEATHER_CONFIG, ...config };
  liveWeatherConfig = effectiveConfig;

  if (!effectiveConfig.enabled) return null;
  if (!force && inFlightWeatherPromise) return inFlightWeatherPromise;

  const chosen: WeatherProviderId = effectiveConfig.provider || 'nmc';
  const existing = useWeatherStore.getState().weather;
  if (!force && existing) {
    const ageMs = Date.now() - new Date(existing.updatedAt).getTime();
    const sameStation = sameManualCity(existing, effectiveConfig);
    const sameProvider = existing.provider === chosen;
    if (ageMs < 30 * 60 * 1000 && sameStation && sameProvider) {
      return existing;
    }
  }

  const reqSeq = ++weatherRequestSeq;
  useWeatherStore.setState({ loading: true, error: null });
  const runPromise = (async () => {
    try {
      const order: WeatherProviderId[] = Array.from(
        new Set<WeatherProviderId>([chosen, 'nmc', 'itboy', 'meizu', 'open_meteo']),
      );
      let snapshot: WeatherSnapshot | null = null;
      let lastErr: unknown = null;

      for (const provider of order) {
        try {
          snapshot = await fetchByProvider(provider, effectiveConfig);
          break;
        } catch (err) {
          lastErr = err;
          console.warn(`Weather provider [${provider}] failed:`, err);
        }
      }

      if (!snapshot) {
        throw lastErr instanceof Error ? lastErr : new Error('所有天气源均不可用');
      }

      // 若期间用户已切换城市/天气源，丢弃过期的旧响应
      if (reqSeq !== weatherRequestSeq) {
        return useWeatherStore.getState().weather;
      }

      try {
        localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify(snapshot));
      } catch {
        // ignore
      }
      useWeatherStore.setState({
        weather: snapshot,
        loading: false,
        error: null,
      });
      await emit('widget:weather-updated', snapshot).catch(() => {});
      return snapshot;
    } catch (err) {
      if (reqSeq === weatherRequestSeq) {
        const msg = err instanceof Error ? err.message : '天气获取失败';
        useWeatherStore.setState({ loading: false, error: msg });
      }
      return null;
    } finally {
      if (reqSeq === weatherRequestSeq) {
        inFlightWeatherPromise = null;
      }
    }
  })();

  inFlightWeatherPromise = runPromise;
  return runPromise;
}

export async function initWeatherBridge(
  isLeader: boolean,
  initialConfig?: WeatherConfig,
): Promise<() => void> {
  if (initialConfig) {
    setLiveWeatherConfig(initialConfig);
  }

  const unlistenWeather = await listen<WeatherSnapshot>('widget:weather-updated', (event) => {
    useWeatherStore.setState({ weather: event.payload, error: null });
  });

  const unlistenLayout = await listen<PersistedLayoutState>('widget:layout-updated', (event) => {
    if (event.payload?.weatherConfig) {
      setLiveWeatherConfig(event.payload.weatherConfig);
    }
  });

  const fetchLatestConfigAndRefresh = async (force = false) => {
    try {
      const persisted = await invoke<PersistedLayoutState>('get_layout_state');
      if (persisted?.weatherConfig) {
        setLiveWeatherConfig(persisted.weatherConfig);
      }
    } catch {
      // ignore and use liveWeatherConfig
    }
    if (liveWeatherConfig.enabled) {
      await refreshWeather(liveWeatherConfig, force).catch(() => {});
    }
  };

  let timer: number | null = null;
  if (isLeader) {
    await fetchLatestConfigAndRefresh(false);
    timer = window.setInterval(() => {
      fetchLatestConfigAndRefresh(false).catch(() => {});
    }, 30 * 60 * 1000);
  }

  return () => {
    unlistenWeather();
    unlistenLayout();
    if (timer) window.clearInterval(timer);
  };
}

export function renderWeatherIcon(
  infoText: string,
  className = 'h-3.5 w-3.5',
): React.ReactNode {
  const text = infoText || '';
  if (text.includes('雷')) {
    return React.createElement(CloudLightning, { className: `${className} text-amber-300` });
  }
  if (text.includes('雪') || text.includes('冰雹') || text.includes('冻')) {
    return React.createElement(CloudSnow, { className: `${className} text-sky-200` });
  }
  if (text.includes('雨')) {
    return React.createElement(CloudRain, { className: `${className} text-sky-300` });
  }
  if (text.includes('雾') || text.includes('霾') || text.includes('沙') || text.includes('尘')) {
    return React.createElement(CloudFog, { className: `${className} text-slate-300` });
  }
  if (text.includes('多云')) {
    return React.createElement(CloudSun, { className: `${className} text-amber-200` });
  }
  if (text.includes('阴')) {
    return React.createElement(Cloud, { className: `${className} text-slate-200` });
  }
  if (text.includes('风')) {
    return React.createElement(Wind, { className: `${className} text-teal-200` });
  }
  return React.createElement(Sun, { className: `${className} text-amber-300` });
}
