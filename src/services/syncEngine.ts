import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import dayjs from 'dayjs';
import { create } from 'zustand';
import {
  PendingMutation,
  VIKUNJA_EMPTY_DATE,
  VikunjaAuthMeta,
  VikunjaCredentialsPayload,
  VikunjaLabel,
  VikunjaProject,
  VikunjaSnapshot,
  VikunjaTask,
  parseVikunjaDate,
} from '../types/vikunja';
import {
  ClientContext,
  VikunjaApiError,
  createLabel as apiCreateLabel,
  createTask as apiCreateTask,
  deleteTask as apiDeleteTask,
  fetchAllLabels,
  fetchAllProjects,
  fetchAllTasks,
  loginWithPassword,
  parseJwtExpMs,
  refreshJwtToken,
  syncTaskLabels,
  updateTask as apiUpdateTask,
} from './vikunjaClient';

interface SyncStoreState {
  snapshot: VikunjaSnapshot;
  authMeta: VikunjaAuthMeta;
  toastMessage: string | null;
  isLeader: boolean;
  setSnapshot: (s: VikunjaSnapshot) => void;
  setAuthMeta: (m: VikunjaAuthMeta) => void;
  setToastMessage: (msg: string | null) => void;
  setIsLeader: (v: boolean) => void;
}

const EMPTY_AUTH: VikunjaAuthMeta = {
  serverUrl: '',
  authMode: 'token',
  username: '',
  allowInsecureCerts: false,
  serverVersion: null,
  tasksEndpointMode: 'auto',
  loggedIn: false,
};

const EMPTY_SNAPSHOT: VikunjaSnapshot = {
  tasks: [],
  projects: [],
  labels: [],
  pendingMutations: [],
  lastSyncedAt: null,
  syncError: null,
  isSyncing: false,
};

export const useSyncStore = create<SyncStoreState>((set) => ({
  snapshot: EMPTY_SNAPSHOT,
  authMeta: EMPTY_AUTH,
  toastMessage: null,
  isLeader: false,
  setSnapshot: (snapshot) => set({ snapshot }),
  setAuthMeta: (authMeta) => set({ authMeta }),
  setToastMessage: (toastMessage) => set({ toastMessage }),
  setIsLeader: (isLeader) => set({ isLeader }),
}));

let toastTimer: number | null = null;
export function showSyncToast(msg: string, durationMs = 3200): void {
  useSyncStore.getState().setToastMessage(msg);
  if (toastTimer) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    useSyncStore.getState().setToastMessage(null);
  }, durationMs);
}

let mutationQueueRunning = false;
let mutationRerunRequested = false;
let initializedForWindow: string | null = null;
let pollTimer: number | null = null;
let jwtTimer: number | null = null;
let wakeTimer: number | null = null;
let activePollIntervalSec = 60;

function normalizePollInterval(sec?: number): number {
  if (!sec || !Number.isFinite(sec)) return 60;
  return Math.max(15, Math.min(900, Math.round(sec)));
}

function scheduleLeaderPolling(sec?: number): void {
  const nextSec = normalizePollInterval(sec);
  activePollIntervalSec = nextSec;
  if (pollTimer) {
    window.clearInterval(pollTimer);
    pollTimer = null;
  }
  pollTimer = window.setInterval(() => {
    if (useSyncStore.getState().isLeader && useSyncStore.getState().authMeta.loggedIn) {
      syncNow(true).catch(console.error);
    }
  }, nextSec * 1000);
}

export async function updateSyncIntervalSec(sec: number): Promise<void> {
  const normalized = normalizePollInterval(sec);
  const creds = await invoke<VikunjaCredentialsPayload>('load_vikunja_credentials');
  const nextMeta: VikunjaAuthMeta = {
    ...creds.meta,
    syncIntervalSec: normalized,
  };
  await invoke('save_vikunja_credentials', {
    payload: { meta: nextMeta, secret: creds.secret },
  });
  useSyncStore.getState().setAuthMeta(nextMeta);
  if (useSyncStore.getState().isLeader) {
    scheduleLeaderPolling(normalized);
  }
}

async function persistSnapshot(next: VikunjaSnapshot): Promise<void> {
  useSyncStore.getState().setSnapshot(next);
  await invoke('set_vikunja_snapshot', { snapshot: next });
}

async function getAuthorizedContext(): Promise<{
  ctx: ClientContext;
  creds: VikunjaCredentialsPayload;
} | null> {
  const creds = await invoke<VikunjaCredentialsPayload>('load_vikunja_credentials');
  useSyncStore.getState().setAuthMeta(creds.meta);
  if (!creds.meta.loggedIn || !creds.meta.serverUrl || !creds.secret.token) {
    return null;
  }

  let token = creds.secret.token;
  if (creds.meta.authMode === 'password') {
    const expMs = parseJwtExpMs(token);
    if (expMs && expMs - Date.now() < 24 * 3600 * 1000) {
      try {
        const refreshed = await refreshJwtToken({
          serverUrl: creds.meta.serverUrl,
          token,
          allowInsecureCerts: creds.meta.allowInsecureCerts,
        });
        token = refreshed;
        await invoke('save_vikunja_credentials', {
          payload: {
            meta: creds.meta,
            secret: { ...creds.secret, token: refreshed },
          },
        });
      } catch {
        if (creds.meta.username && creds.secret.password) {
          try {
            const relogin = await loginWithPassword(
              creds.meta.serverUrl,
              creds.meta.allowInsecureCerts,
              creds.meta.username,
              creds.secret.password,
            );
            token = relogin.token;
            await invoke('save_vikunja_credentials', {
              payload: {
                meta: creds.meta,
                secret: { ...creds.secret, token: relogin.token },
              },
            });
          } catch {
            // 保留原 token 继续尝试
          }
        }
      }
    }
  }

  return {
    ctx: {
      serverUrl: creds.meta.serverUrl,
      token,
      allowInsecureCerts: creds.meta.allowInsecureCerts,
      tasksEndpointMode: creds.meta.tasksEndpointMode || 'auto',
    },
    creds,
  };
}

function isRepeatingTask(task: VikunjaTask): boolean {
  return (task.repeat_after ?? 0) > 0 || task.repeat_mode === 1;
}

export async function processPendingMutations(): Promise<void> {
  if (mutationQueueRunning) {
    mutationRerunRequested = true;
    return;
  }
  mutationQueueRunning = true;
  try {
    do {
      mutationRerunRequested = false;
      const auth = await getAuthorizedContext();
      if (!auth) return;

      while (true) {
        const currentSnap = await invoke<VikunjaSnapshot>('get_vikunja_snapshot');
        if (!currentSnap.pendingMutations.length) {
          if (currentSnap.isSyncing) {
            await persistSnapshot({ ...currentSnap, isSyncing: false });
          }
          break;
        }

        if (!currentSnap.isSyncing) {
          await persistSnapshot({ ...currentSnap, isSyncing: true, syncError: null });
        }

        const m = currentSnap.pendingMutations[0];
        try {
          let createdRealTask: VikunjaTask | null = null;
          let updatedServerTask: VikunjaTask | null = null;

          if (m.kind === 'create_task') {
            const created = await apiCreateTask(auth.ctx, m.projectId, m.payload);
            if (m.labelIds && m.labelIds.length > 0) {
              await syncTaskLabels(auth.ctx, created.id, [], m.labelIds);
              created.labels = currentSnap.labels.filter((l) => m.labelIds!.includes(l.id));
            }
            createdRealTask = created;
          } else if (m.kind === 'update_task') {
            const existing = currentSnap.tasks.find((t) => t.id === m.taskId);
            if (existing) {
              const wasRepeating = isRepeatingTask(existing);
              const serverTask = await apiUpdateTask(auth.ctx, existing, m.patch);
              if (m.nextLabelIds) {
                const prevIds = (existing.labels || []).map((l) => l.id);
                await syncTaskLabels(auth.ctx, existing.id, prevIds, m.nextLabelIds);
                serverTask.labels = currentSnap.labels.filter((l) =>
                  m.nextLabelIds!.includes(l.id),
                );
              }
              updatedServerTask = serverTask;

              // 铁律 5：循环任务勾选完成后，以服务端返回的新周期日期覆盖本地并轻提示
              if (m.patch.done === true && wasRepeating) {
                const nextDate =
                  parseVikunjaDate(serverTask.due_date) ||
                  parseVikunjaDate(serverTask.start_date);
                if (nextDate) {
                  showSyncToast(
                    `已完成本次循环，自动顺延至 ${dayjs(nextDate).format('MM-DD')}`,
                  );
                }
              }
            }
          } else if (m.kind === 'delete_task') {
            await apiDeleteTask(auth.ctx, m.taskId);
          }

          // 重新读取最新快照，仅剔除已完成的那一条 mutation，完整保留请求飞行期间用户新产生的乐观改动
          const freshSnap = await invoke<VikunjaSnapshot>('get_vikunja_snapshot');
          let nextTasks = [...freshSnap.tasks];
          let nextPending = freshSnap.pendingMutations.filter(
            (item) => item.mutationId !== m.mutationId,
          );

          if (m.kind === 'create_task' && createdRealTask) {
            nextTasks = nextTasks.map((t) =>
              t.id === m.tempId ? createdRealTask! : t,
            );
            nextPending = nextPending.map((item) => {
              if (
                (item.kind === 'update_task' || item.kind === 'delete_task') &&
                item.taskId === m.tempId
              ) {
                return { ...item, taskId: createdRealTask!.id };
              }
              return item;
            });
          } else if (m.kind === 'update_task' && updatedServerTask) {
            nextTasks = nextTasks.map((t) =>
              t.id === m.taskId ? updatedServerTask! : t,
            );
          } else if (m.kind === 'delete_task') {
            nextTasks = nextTasks.filter((t) => t.id !== m.taskId);
          }

          await persistSnapshot({
            ...freshSnap,
            tasks: nextTasks,
            pendingMutations: nextPending,
            syncError: null,
            lastSyncedAt: new Date().toISOString(),
            isSyncing: nextPending.length > 0,
          });
        } catch (err) {
          const freshSnap = await invoke<VikunjaSnapshot>('get_vikunja_snapshot');
          if (
            err instanceof VikunjaApiError &&
            err.status >= 400 &&
            err.status < 500 &&
            err.status !== 408 &&
            err.status !== 429
          ) {
            showSyncToast(`同步失败 (${err.status}): ${err.message}`);
            const nextPending = freshSnap.pendingMutations.filter(
              (item) => item.mutationId !== m.mutationId,
            );
            const nextTasks =
              m.kind === 'create_task'
                ? freshSnap.tasks.filter((t) => t.id !== m.tempId)
                : freshSnap.tasks;
            await persistSnapshot({
              ...freshSnap,
              tasks: nextTasks,
              pendingMutations: nextPending,
              isSyncing: nextPending.length > 0,
            });
          } else {
            await persistSnapshot({
              ...freshSnap,
              isSyncing: false,
              syncError: err instanceof Error ? err.message : '网络异常，已暂存待同步',
            });
            return;
          }
        }
      }
    } while (mutationRerunRequested);
  } finally {
    mutationQueueRunning = false;
  }
}

export async function syncNow(forceFetch = true): Promise<void> {
  const auth = await getAuthorizedContext();
  if (!auth) return;

  const snap = await invoke<VikunjaSnapshot>('get_vikunja_snapshot');
  await persistSnapshot({ ...snap, isSyncing: true, syncError: null });

  try {
    await processPendingMutations();
    if (!forceFetch) return;

    const latestSnap = await invoke<VikunjaSnapshot>('get_vikunja_snapshot');
    const [projects, labels, taskResult] = await Promise.all([
      fetchAllProjects(auth.ctx),
      fetchAllLabels(auth.ctx),
      fetchAllTasks(auth.ctx),
    ]);

    if (taskResult.resolvedMode !== auth.creds.meta.tasksEndpointMode) {
      await invoke('save_vikunja_credentials', {
        payload: {
          meta: { ...auth.creds.meta, tasksEndpointMode: taskResult.resolvedMode },
          secret: auth.creds.secret,
        },
      });
    }

    // 保留本地尚未提交的临时乐观任务，其余采用服务端权威集合
    const pendingTempTasks = latestSnap.tasks.filter((t) => t.id < 0);
    const mergedTasks = [...pendingTempTasks, ...taskResult.tasks];

    await persistSnapshot({
      tasks: mergedTasks,
      projects,
      labels,
      pendingMutations: latestSnap.pendingMutations,
      lastSyncedAt: new Date().toISOString(),
      syncError: null,
      isSyncing: false,
    });
  } catch (err) {
    const latestSnap = await invoke<VikunjaSnapshot>('get_vikunja_snapshot');
    await persistSnapshot({
      ...latestSnap,
      isSyncing: false,
      syncError: err instanceof Error ? err.message : '同步失败',
    });
  }
}

export async function optimisticCreateTask(
  projectId: number,
  payload: Partial<VikunjaTask>,
  labelIds?: number[],
): Promise<void> {
  const snap = await invoke<VikunjaSnapshot>('get_vikunja_snapshot');
  const tempId = -Date.now();
  const optimisticTask: VikunjaTask = {
    id: tempId,
    title: payload.title || '新待办',
    description: payload.description || '',
    done: Boolean(payload.done),
    due_date: payload.due_date || VIKUNJA_EMPTY_DATE,
    start_date: payload.start_date || VIKUNJA_EMPTY_DATE,
    end_date: payload.end_date || VIKUNJA_EMPTY_DATE,
    priority: payload.priority ?? 0,
    hex_color: (payload.hex_color || '').replace('#', ''),
    repeat_after: payload.repeat_after ?? 0,
    repeat_mode: payload.repeat_mode ?? 0,
    project_id: projectId,
    labels: labelIds ? snap.labels.filter((l) => labelIds.includes(l.id)) : [],
    reminders: payload.reminders ?? [],
  };

  const mutation: PendingMutation = {
    mutationId: `m-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    kind: 'create_task',
    tempId,
    projectId,
    payload,
    labelIds,
    createdAt: Date.now(),
  };

  await persistSnapshot({
    ...snap,
    tasks: [optimisticTask, ...snap.tasks],
    pendingMutations: [...snap.pendingMutations, mutation],
  });
  await invoke('dispatch_vikunja_mutation', { mutation });
}

export async function optimisticUpdateTask(
  taskId: number,
  patch: Partial<VikunjaTask>,
  nextLabelIds?: number[],
): Promise<void> {
  const snap = await invoke<VikunjaSnapshot>('get_vikunja_snapshot');
  const existing = snap.tasks.find((t) => t.id === taskId);
  if (!existing) return;

  const updatedLocal: VikunjaTask = {
    ...existing,
    ...patch,
    labels: nextLabelIds
      ? snap.labels.filter((l) => nextLabelIds.includes(l.id))
      : existing.labels,
  };

  const mutation: PendingMutation = {
    mutationId: `m-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    kind: 'update_task',
    taskId,
    patch,
    nextLabelIds,
    createdAt: Date.now(),
  };

  await persistSnapshot({
    ...snap,
    tasks: snap.tasks.map((t) => (t.id === taskId ? updatedLocal : t)),
    pendingMutations: [...snap.pendingMutations, mutation],
  });
  await invoke('dispatch_vikunja_mutation', { mutation });
}

export async function optimisticDeleteTask(taskId: number): Promise<void> {
  const snap = await invoke<VikunjaSnapshot>('get_vikunja_snapshot');
  const mutation: PendingMutation = {
    mutationId: `m-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    kind: 'delete_task',
    taskId,
    createdAt: Date.now(),
  };

  await persistSnapshot({
    ...snap,
    tasks: snap.tasks.filter((t) => t.id !== taskId),
    pendingMutations: [...snap.pendingMutations, mutation],
  });
  await invoke('dispatch_vikunja_mutation', { mutation });
}

export async function createNewVikunjaLabel(title: string): Promise<VikunjaLabel | null> {
  const auth = await getAuthorizedContext();
  if (!auth) return null;
  const created = await apiCreateLabel(auth.ctx, title);
  const snap = await invoke<VikunjaSnapshot>('get_vikunja_snapshot');
  await persistSnapshot({
    ...snap,
    labels: [...snap.labels, created],
  });
  return created;
}

export async function initSyncBridge(windowLabel: string): Promise<() => void> {
  if (initializedForWindow === windowLabel) {
    return () => {};
  }
  initializedForWindow = windowLabel;

  const [snap, creds, leader] = await Promise.all([
    invoke<VikunjaSnapshot>('get_vikunja_snapshot'),
    invoke<VikunjaCredentialsPayload>('load_vikunja_credentials'),
    invoke<string | null>('get_sync_leader'),
  ]);

  useSyncStore.getState().setSnapshot(snap);
  useSyncStore.getState().setAuthMeta(creds.meta);
  useSyncStore.getState().setIsLeader(leader === windowLabel);

  const unlistenSnap = await listen<VikunjaSnapshot>('vikunja:snapshot-updated', (e) => {
    useSyncStore.getState().setSnapshot(e.payload);
  });

  const unlistenAuth = await listen<VikunjaAuthMeta>('vikunja:auth-updated', (e) => {
    useSyncStore.getState().setAuthMeta(e.payload);
    if (useSyncStore.getState().isLeader) {
      const nextSec = normalizePollInterval(e.payload.syncIntervalSec);
      if (nextSec !== activePollIntervalSec) {
        scheduleLeaderPolling(nextSec);
      }
      if (e.payload.loggedIn) {
        syncNow(true).catch(console.error);
      }
    }
  });

  const unlistenLeader = await listen<string>('vikunja:leader-changed', (e) => {
    const isNowLeader = e.payload === windowLabel;
    useSyncStore.getState().setIsLeader(isNowLeader);
    if (isNowLeader) {
      scheduleLeaderPolling(useSyncStore.getState().authMeta.syncIntervalSec);
      syncNow(true).catch(console.error);
    }
  });

  const unlistenMut = await listen<PendingMutation>('vikunja:execute-mutation', () => {
    if (useSyncStore.getState().isLeader) {
      processPendingMutations().catch(console.error);
    }
  });

  const unlistenTrigger = await listen('vikunja:trigger-sync', () => {
    if (useSyncStore.getState().isLeader) {
      syncNow(true).catch(console.error);
    }
  });

  const handleOnline = () => {
    if (useSyncStore.getState().isLeader && useSyncStore.getState().authMeta.loggedIn) {
      syncNow(true).catch(console.error);
    }
  };
  window.addEventListener('online', handleOnline);

  if (leader === windowLabel && creds.meta.loggedIn) {
    syncNow(true).catch(console.error);
  }

  scheduleLeaderPolling(creds.meta.syncIntervalSec);

  // 检测系统休眠唤醒（时间跳变 > 45s）立即补同步
  let lastTickMs = Date.now();
  wakeTimer = window.setInterval(() => {
    const now = Date.now();
    const diff = now - lastTickMs;
    lastTickMs = now;
    if (diff > 45_000 && useSyncStore.getState().isLeader && useSyncStore.getState().authMeta.loggedIn) {
      syncNow(true).catch(console.error);
    }
  }, 15_000);

  jwtTimer = window.setInterval(() => {
    if (useSyncStore.getState().isLeader && useSyncStore.getState().authMeta.loggedIn) {
      getAuthorizedContext().catch(console.error);
    }
  }, 12 * 3600 * 1000);

  return () => {
    unlistenSnap();
    unlistenAuth();
    unlistenLeader();
    unlistenMut();
    unlistenTrigger();
    window.removeEventListener('online', handleOnline);
    if (pollTimer) window.clearInterval(pollTimer);
    if (wakeTimer) window.clearInterval(wakeTimer);
    if (jwtTimer) window.clearInterval(jwtTimer);
    initializedForWindow = null;
  };
}

export function pickDefaultProjectId(
  projects: VikunjaProject[],
  configuredId: number | null,
): number | null {
  if (configuredId && projects.some((p) => p.id === configuredId && !p.is_archived)) {
    return configuredId;
  }
  const active = projects.find((p) => !p.is_archived);
  return active ? active.id : projects[0]?.id ?? null;
}
