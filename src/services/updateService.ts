import { create } from 'zustand';
import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { fetch } from '@tauri-apps/plugin-http';
import { PersistedLayoutState } from '../types/widget';
import { showSyncToast } from './syncEngine';

const GITHUB_RELEASES_ATOM =
  'https://github.com/GShex/vikunja-floating-window/releases.atom';
const GITHUB_LATEST_RELEASE_API =
  'https://api.github.com/repos/GShex/vikunja-floating-window/releases/latest';
const GITHUB_RELEASES_PAGE =
  'https://github.com/GShex/vikunja-floating-window/releases';
const GITHUB_RELEASE_ASSET_NAME = 'vikunja-desktop-widget.exe';
const LAST_CHECK_STORAGE_KEY = 'vikunja_last_update_check_ts';
const AUTO_CHECK_THROTTLE_MS = 12 * 60 * 60 * 1000;

export interface UpdateStateSnapshot {
  currentVersion: string;
  checking: boolean;
  hasUpdate: boolean;
  latestVersion: string | null;
  releaseUrl: string;
  downloadUrl: string | null;
  publishedAt: string | null;
  lastCheckedAt: string | null;
  error: string | null;
}

export const useUpdateStore = create<UpdateStateSnapshot>(() => ({
  currentVersion: '0.3.0',
  checking: false,
  hasUpdate: false,
  latestVersion: null,
  releaseUrl: GITHUB_RELEASES_PAGE,
  downloadUrl: null,
  publishedAt: null,
  lastCheckedAt: null,
  error: null,
}));

function normalizeVer(raw: string): number[] {
  return raw
    .trim()
    .replace(/^v+/i, '')
    .split(/[-+]/)[0]
    .split('.')
    .map((n) => parseInt(n, 10) || 0);
}

export function compareSemver(a: string, b: string): number {
  const pa = normalizeVer(a);
  const pb = normalizeVer(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

async function resolveCurrentVersion(): Promise<string> {
  try {
    const v = await getVersion();
    return v.replace(/^v+/i, '') || '0.3.0';
  } catch {
    return '0.3.0';
  }
}

function parseAtomLatestEntry(xml: string): {
  rawTag: string | null;
  releaseUrl: string | null;
  publishedAt: string | null;
} {
  try {
    const doc = new DOMParser().parseFromString(xml, 'application/xml');
    if (!doc.querySelector('parsererror')) {
      const entry = doc.querySelector('entry');
      if (!entry) {
        return { rawTag: null, releaseUrl: null, publishedAt: null };
      }
      const linkHref = entry.querySelector('link')?.getAttribute('href') || '';
      const idText = entry.querySelector('id')?.textContent || '';
      const titleText = entry.querySelector('title')?.textContent?.trim() || '';
      const tagMatch =
        linkHref.match(/\/releases\/tag\/([^/?#]+)/) ||
        idText.match(/\/([^/]+)$/);
      const rawTag = decodeURIComponent(tagMatch?.[1] || titleText).trim() || null;
      const publishedAt =
        entry.querySelector('updated')?.textContent?.trim() ||
        entry.querySelector('published')?.textContent?.trim() ||
        null;
      return {
        rawTag,
        releaseUrl: linkHref || null,
        publishedAt,
      };
    }
  } catch {
    // fallback to regex below
  }

  const entryMatch = xml.match(/<entry>([\s\S]*?)<\/entry>/i);
  if (!entryMatch) {
    return { rawTag: null, releaseUrl: null, publishedAt: null };
  }
  const block = entryMatch[1];
  const hrefMatch = block.match(/<link[^>]*href="([^"]*\/releases\/tag\/([^"/?#]+))"[^>]*>/i);
  const titleMatch = block.match(/<title[^>]*>([^<]+)<\/title>/i);
  const updatedMatch = block.match(/<updated[^>]*>([^<]+)<\/updated>/i);
  const rawTag = decodeURIComponent((hrefMatch?.[2] || titleMatch?.[1] || '').trim()) || null;
  return {
    rawTag,
    releaseUrl: hrefMatch?.[1] || null,
    publishedAt: updatedMatch?.[1]?.trim() || null,
  };
}

async function fetchLatestFromAtom(curVer: string): Promise<UpdateStateSnapshot> {
  const resp = await fetch(GITHUB_RELEASES_ATOM, {
    method: 'GET',
    headers: {
      Accept: 'application/atom+xml, application/xml, text/xml',
      'User-Agent': 'vikunja-desktop-widget',
    },
    connectTimeout: 12000,
  });

  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`);
  }

  const xml = await resp.text();
  if (!xml.includes('<feed')) {
    throw new Error('Release feed format invalid');
  }

  const parsed = parseAtomLatestEntry(xml);
  const nowIso = new Date().toISOString();
  if (!parsed.rawTag) {
    return {
      currentVersion: curVer,
      checking: false,
      hasUpdate: false,
      latestVersion: curVer,
      releaseUrl: GITHUB_RELEASES_PAGE,
      downloadUrl: null,
      publishedAt: null,
      lastCheckedAt: nowIso,
      error: null,
    };
  }

  const latestClean = parsed.rawTag.replace(/^v+/i, '') || curVer;
  const hasUpdate = compareSemver(latestClean, curVer) > 0;
  const encodedTag = encodeURIComponent(parsed.rawTag);
  const releaseUrl =
    parsed.releaseUrl ||
    `https://github.com/GShex/vikunja-floating-window/releases/tag/${encodedTag}`;
  const downloadUrl = `https://github.com/GShex/vikunja-floating-window/releases/download/${encodedTag}/${GITHUB_RELEASE_ASSET_NAME}`;

  return {
    currentVersion: curVer,
    checking: false,
    hasUpdate,
    latestVersion: latestClean,
    releaseUrl,
    downloadUrl,
    publishedAt: parsed.publishedAt,
    lastCheckedAt: nowIso,
    error: null,
  };
}

async function fetchLatestFromApi(curVer: string): Promise<UpdateStateSnapshot> {
  const resp = await fetch(GITHUB_LATEST_RELEASE_API, {
    method: 'GET',
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'vikunja-desktop-widget',
    },
    connectTimeout: 12000,
  });

  const nowIso = new Date().toISOString();
  if (resp.status === 404) {
    return {
      currentVersion: curVer,
      checking: false,
      hasUpdate: false,
      latestVersion: curVer,
      releaseUrl: GITHUB_RELEASES_PAGE,
      downloadUrl: null,
      publishedAt: null,
      lastCheckedAt: nowIso,
      error: null,
    };
  }

  if (!resp.ok) {
    throw new Error(`HTTP ${resp.status}`);
  }

  const data = (await resp.json()) as {
    tag_name?: string;
    html_url?: string;
    published_at?: string;
    assets?: { name?: string; browser_download_url?: string }[];
  };

  const latestClean = String(data?.tag_name || '').replace(/^v+/i, '') || curVer;
  const hasUpdate = compareSemver(latestClean, curVer) > 0;
  const exeAsset = Array.isArray(data?.assets)
    ? data.assets.find((a) => String(a?.name || '').toLowerCase().endsWith('.exe'))
    : undefined;

  return {
    currentVersion: curVer,
    checking: false,
    hasUpdate,
    latestVersion: latestClean,
    releaseUrl: data?.html_url || GITHUB_RELEASES_PAGE,
    downloadUrl: exeAsset?.browser_download_url || data?.html_url || GITHUB_RELEASES_PAGE,
    publishedAt: data?.published_at || null,
    lastCheckedAt: nowIso,
    error: null,
  };
}

function formatUpdateError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  if (raw.includes('403')) {
    return 'GitHub 接口访问受限 (403)，请稍后重试';
  }
  if (/timeout|timed out|abort/i.test(raw)) {
    return '连接 GitHub 超时，请检查网络';
  }
  if (/error sending request|network|dns|connect|failed to fetch/i.test(raw)) {
    return '无法连接 GitHub，请检查网络';
  }
  return raw || '检查更新失败';
}

export async function checkForUpdates(manual = false): Promise<UpdateStateSnapshot> {
  const curVer = await resolveCurrentVersion();
  if (!manual) {
    try {
      const prevTs = Number(localStorage.getItem(LAST_CHECK_STORAGE_KEY) || '0');
      if (prevTs > 0 && Date.now() - prevTs < AUTO_CHECK_THROTTLE_MS) {
        useUpdateStore.setState({ currentVersion: curVer });
        return useUpdateStore.getState();
      }
    } catch {
      // ignore storage errors
    }
  }

  useUpdateStore.setState({
    currentVersion: curVer,
    checking: true,
    error: null,
  });

  try {
    let next: UpdateStateSnapshot;
    try {
      next = await fetchLatestFromAtom(curVer);
    } catch {
      next = await fetchLatestFromApi(curVer);
    }

    try {
      localStorage.setItem(LAST_CHECK_STORAGE_KEY, String(Date.now()));
    } catch {
      // ignore
    }

    useUpdateStore.setState(next);
    await emit('widget:update-state', next).catch(() => {});
    return next;
  } catch (err) {
    const next: UpdateStateSnapshot = {
      ...useUpdateStore.getState(),
      currentVersion: curVer,
      checking: false,
      error: formatUpdateError(err),
    };
    useUpdateStore.setState(next);
    await emit('widget:update-state', next).catch(() => {});
    return next;
  }
}

export async function initUpdateBridge(isLeader: boolean): Promise<() => void> {
  const curVer = await resolveCurrentVersion();
  useUpdateStore.setState({ currentVersion: curVer });

  const unlisten = await listen<UpdateStateSnapshot>('widget:update-state', (event) => {
    useUpdateStore.setState(event.payload);
  });

  let timer: number | null = null;
  if (isLeader) {
    timer = window.setTimeout(async () => {
      try {
        const persisted = await invoke<PersistedLayoutState>('get_layout_state');
        if (persisted?.generalConfig?.autoCheckUpdates === false) {
          return;
        }
        const res = await checkForUpdates(false);
        if (res.hasUpdate && res.latestVersion) {
          showSyncToast(`发现新版本 v${res.latestVersion}，可在常规设置查看`);
        }
      } catch {
        // ignore startup background update failure
      }
    }, 8000);
  }

  return () => {
    unlisten();
    if (timer !== null) {
      window.clearTimeout(timer);
    }
  };
}
