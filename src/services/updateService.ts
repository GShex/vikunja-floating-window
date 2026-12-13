import { create } from 'zustand';
import { getVersion } from '@tauri-apps/api/app';
import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
import { fetch } from '@tauri-apps/plugin-http';
import { PersistedLayoutState } from '../types/widget';
import { showSyncToast } from './syncEngine';

const GITHUB_LATEST_RELEASE_API =
  'https://api.github.com/repos/GShex/vikunja-floating-window/releases/latest';
const GITHUB_RELEASES_PAGE =
  'https://github.com/GShex/vikunja-floating-window/releases';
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
  currentVersion: '0.1.0',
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
    return v.replace(/^v+/i, '') || '0.1.0';
  } catch {
    return '0.1.0';
  }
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
    const resp = await fetch(GITHUB_LATEST_RELEASE_API, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'vikunja-desktop-widget',
      },
      connectTimeout: 8000,
    });

    const nowIso = new Date().toISOString();
    try {
      localStorage.setItem(LAST_CHECK_STORAGE_KEY, String(Date.now()));
    } catch {
      // ignore
    }

    if (resp.status === 404) {
      const next: UpdateStateSnapshot = {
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
      useUpdateStore.setState(next);
      await emit('widget:update-state', next).catch(() => {});
      return next;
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

    const next: UpdateStateSnapshot = {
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

    useUpdateStore.setState(next);
    await emit('widget:update-state', next).catch(() => {});
    return next;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '检查更新失败';
    const next: UpdateStateSnapshot = {
      ...useUpdateStore.getState(),
      currentVersion: curVer,
      checking: false,
      error: msg,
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
