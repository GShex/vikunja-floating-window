import rawData from '../data/chinaLocations.json';
import { WeatherConfig } from '../types/widget';

type RawTuple = [
  string, // 0: code9
  string, // 1: displayName
  string, // 2: shortName
  string, // 3: pinyin
  number, // 4: provIdx
  number, // 5: cityIdx
  number, // 6: isCity (1 | 0)
  number, // 7: lat
  number, // 8: lon
];

interface RawDataset {
  p: string[];
  c: string[];
  i: RawTuple[];
}

export interface ChinaLocationItem {
  code9: string;
  parentCode9: string;
  displayName: string;
  shortName: string;
  pinyin: string;
  province: string;
  city: string;
  subtitle: string;
  isCity: boolean;
  lat: number;
  lon: number;
}

const dataset = rawData as RawDataset;

const DIRECT_OR_SAR = new Set([
  '北京市',
  '天津市',
  '上海市',
  '重庆市',
  '香港特别行政区',
  '澳门特别行政区',
  '台湾省',
]);

export function stripAdminSuffix(raw: string): string {
  return raw
    .trim()
    .replace(
      /(壮族自治区|回族自治区|维吾尔自治区|自治区|特别行政区|省|市|地区|自治州|盟|县|区)$/,
      '',
    )
    .trim();
}

export function normalizeTencentProvince(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed === '内蒙古自治区') return '内蒙古';
  if (trimmed === '新疆维吾尔自治区') return '新疆';
  if (trimmed === '西藏自治区') return '西藏';
  if (trimmed === '宁夏回族自治区') return '宁夏';
  if (trimmed === '广西壮族自治区') return '广西';
  if (trimmed === '香港特别行政区') return '香港';
  if (trimmed === '澳门特别行政区') return '澳门';
  return trimmed.replace(/(省|市|特别行政区|自治区)$/, '').trim() || trimmed;
}

export function normalizeTencentCity(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  return trimmed.replace(/(市|特别行政区|地区|盟)$/, '').trim() || trimmed;
}

function normalizeLocationDisplayName(
  rawDisplay: string,
  city: string,
  isCity: boolean,
): string {
  const disp = rawDisplay.trim();
  const c = city.trim();
  if (!isCity || !disp) return disp;
  if (c.endsWith('市') && !disp.endsWith('市')) {
    return `${disp}市`;
  }
  if (c.endsWith('地区') && !disp.endsWith('地区')) {
    return `${disp}地区`;
  }
  if (c.endsWith('盟') && !disp.endsWith('盟')) {
    return `${disp}盟`;
  }
  if (c.endsWith('自治州') && !disp.endsWith('州')) {
    return `${disp}州`;
  }
  return disp;
}

let cachedLocations: ChinaLocationItem[] | null = null;
let cachedByCode9: Map<string, ChinaLocationItem> | null = null;

function ensureChinaLocations(): {
  items: ChinaLocationItem[];
  byCode9: Map<string, ChinaLocationItem>;
} {
  if (cachedLocations && cachedByCode9) {
    return { items: cachedLocations, byCode9: cachedByCode9 };
  }

  const cityParentCodeMap = new Map<string, string>();
  for (const row of dataset.i) {
    if (row[6] === 1) {
      const prov = dataset.p[row[4]] || '';
      const city = dataset.c[row[5]] || '';
      const key = `${prov}|${city}`;
      if (!cityParentCodeMap.has(key)) {
        cityParentCodeMap.set(key, row[0]);
      }
    }
  }

  const items: ChinaLocationItem[] = dataset.i.map((row) => {
    const code9 = row[0];
    const shortName = row[2];
    const pinyin = row[3];
    const province = dataset.p[row[4]] || '';
    const city = dataset.c[row[5]] || '';
    const isCity = row[6] === 1;
    const displayName = normalizeLocationDisplayName(row[1], city, isCity);
    const lat = row[7];
    const lon = row[8];
    const parentCode9 =
      cityParentCodeMap.get(`${province}|${city}`) || `${code9.slice(0, 7)}01`;

    let subtitle = province;
    if (isCity) {
      subtitle = DIRECT_OR_SAR.has(province) ? '中国' : province;
    } else if (province === city || !city) {
      subtitle = province;
    } else {
      subtitle = `${province} · ${city}`;
    }

    return {
      code9,
      parentCode9,
      displayName,
      shortName,
      pinyin,
      province,
      city,
      subtitle,
      isCity,
      lat,
      lon,
    };
  });

  const byCode9 = new Map<string, ChinaLocationItem>();
  for (const item of items) {
    if (!byCode9.has(item.code9)) {
      byCode9.set(item.code9, item);
    }
  }

  cachedLocations = items;
  cachedByCode9 = byCode9;
  return { items, byCode9 };
}

export function getChinaLocationByCode9(code9: string): ChinaLocationItem | null {
  return ensureChinaLocations().byCode9.get(code9.trim()) || null;
}

export function findChinaLocationByConfig(config: WeatherConfig): ChinaLocationItem | null {
  const { items, byCode9 } = ensureChinaLocations();
  const code = (config.stationCode || '').trim();
  if (/^\d{9}$/.test(code)) {
    const exact = byCode9.get(code);
    if (exact) return exact;
  }

  const cityName = (config.cityName || '').trim();
  if (!cityName) return null;
  const cityStripped = stripAdminSuffix(cityName);
  const provHint = stripAdminSuffix(config.provinceName || '');
  const parentHint = stripAdminSuffix(config.parentCityName || '');

  let best: ChinaLocationItem | null = null;
  let bestScore = -1;
  for (const item of items) {
    const nameMatch =
      item.displayName === cityName ||
      item.shortName === cityName ||
      item.shortName === cityStripped ||
      stripAdminSuffix(item.displayName) === cityStripped;
    if (!nameMatch) continue;

    let score = item.isCity ? 20 : 10;
    if (item.displayName === cityName) score += 15;
    if (provHint && stripAdminSuffix(item.province) === provHint) score += 30;
    if (parentHint && stripAdminSuffix(item.city) === parentHint) score += 30;
    if (score > bestScore) {
      bestScore = score;
      best = item;
    }
  }
  return best;
}

export function findChinaLocationByGeo(
  provinceRaw: string,
  cityRaw: string,
): ChinaLocationItem | null {
  const provHint = stripAdminSuffix(provinceRaw);
  const cityHint = stripAdminSuffix(cityRaw);
  if (!cityHint) return null;
  let fallback: ChinaLocationItem | null = null;
  for (const item of ensureChinaLocations().items) {
    const itemCity = stripAdminSuffix(item.city);
    const matchesCity =
      item.shortName === cityHint ||
      stripAdminSuffix(item.displayName) === cityHint ||
      (item.isCity && itemCity === cityHint);
    if (!matchesCity) continue;
    if (provHint && stripAdminSuffix(item.province) === provHint) {
      if (item.isCity) return item;
      fallback = item;
    } else if (!fallback && item.isCity) {
      fallback = item;
    }
  }
  return fallback;
}

export function searchChinaLocations(rawQuery: string, limit = 30): ChinaLocationItem[] {
  const normalized = rawQuery.trim().toLowerCase();
  if (!normalized) return [];

  const tokens = normalized.split(/\s+/).filter(Boolean);
  const results: { item: ChinaLocationItem; score: number }[] = [];

  for (const item of ensureChinaLocations().items) {
    const dispLow = item.displayName.toLowerCase();
    const shortLow = item.shortName.toLowerCase();
    const provLow = item.province.toLowerCase();
    const cityLow = item.city.toLowerCase();
    const cityStripped = stripAdminSuffix(item.city).toLowerCase();
    const provStripped = stripAdminSuffix(item.province).toLowerCase();
    const compound = `${provStripped}${cityStripped}${shortLow}${dispLow}`;

    const matchAllTokens = tokens.every(
      (tk) =>
        dispLow.includes(tk) ||
        shortLow.includes(tk) ||
        item.pinyin.includes(tk) ||
        cityLow.includes(tk) ||
        provLow.includes(tk) ||
        compound.includes(tk),
    );
    if (!matchAllTokens) continue;

    let score = 0;
    if (tokens.length === 1) {
      const q = tokens[0];
      const qStripped = stripAdminSuffix(q);
      if (dispLow === q || shortLow === q) {
        score = item.isCity ? 1000 : 950;
      } else if (cityStripped === q || cityStripped === qStripped) {
        score = item.isCity ? 920 : 860;
      } else if (dispLow.startsWith(q) || shortLow.startsWith(q)) {
        score = item.isCity ? 780 : 740;
      } else if (item.pinyin.startsWith(q)) {
        score = item.isCity ? 700 : 660;
      } else if (dispLow.includes(q) || shortLow.includes(q)) {
        score = item.isCity ? 580 : 540;
      } else if (item.pinyin.includes(q)) {
        score = 460;
      } else if (cityLow.includes(q)) {
        score = item.isCity ? 420 : 380;
      } else if (provLow.includes(q)) {
        score = item.isCity ? 280 : 200;
      } else {
        score = 120;
      }
    } else {
      const last = tokens[tokens.length - 1];
      if (dispLow === last || shortLow === last) {
        score = item.isCity ? 960 : 920;
      } else if (dispLow.startsWith(last) || shortLow.startsWith(last)) {
        score = 780;
      } else if (item.pinyin.startsWith(last)) {
        score = 680;
      } else {
        score = item.isCity ? 500 : 460;
      }
    }

    results.push({ item, score });
  }

  results.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    if (a.item.isCity !== b.item.isCity) return a.item.isCity ? -1 : 1;
    if (a.item.displayName.length !== b.item.displayName.length) {
      return a.item.displayName.length - b.item.displayName.length;
    }
    return a.item.code9.localeCompare(b.item.code9);
  });

  return results.slice(0, limit).map((r) => r.item);
}
