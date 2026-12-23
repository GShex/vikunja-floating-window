import { invoke } from '@tauri-apps/api/core';
import { emit, listen } from '@tauri-apps/api/event';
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
  fetchServerInfo,
  loginWithPassword,
  refreshSessionToken,
  shouldRefreshJwt,
  syncTaskLabels,
  updateProjectHexColor as apiUpdateProjectHexColor,
  updateTask as apiUpdateTask,
} from './vikunjaClient';

function dedupeTasksById(tasks: VikunjaTask[]): VikunjaTask[] {
  const seen = new Map<number, number>();
  const out: VikunjaTask[] = [];
  for (const t of tasks) {
    const idx = seen.get(t.id);
    if (idx !== undefined) {
      out[idx] = t;
    } else {
      seen.set(t.id, out.length);
      out.push(t);
    }
  }
  return out;
}

function normalizeSnapshot(snap: VikunjaSnapshot): VikunjaSnapshot {
  return {
    ...snap,
    tasks: dedupeTasksById(snap.tasks || []),
  };
}

interface SyncStoreState {
  snapshot: VikunjaSnapshot;
  authMeta: VikunjaAuthMeta;
  authMetaLoaded: boolean;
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
  authMetaLoaded: false,
  toastMessage: null,
  isLeader: false,
  setSnapshot: (snapshot) => set({ snapshot: normalizeSnapshot(snapshot) }),
  setAuthMeta: (authMeta) => set({ authMeta, authMetaLoaded: true }),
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

let mutationQueuePromise: Promise<void> | null = null;
let mutationRerunRequested = false;
let activeSyncPromise: Promise<void> | null = null;
let activeAuthPromise: Promise<AuthorizedContext | null> | null = null;
const executedCreateMutationIds = new Set<string>();
let initializedForWindow: string | null = null;
let startupServerInfoChecked = false;
let pollTimer: number | null = null;
let wakeTimer: number | null = null;
let activePollIntervalSec = 60;
let tempIdCounter = 0;

function generateTempId(): number {
  tempIdCounter = (tempIdCounter + 1) % 1000;
  return -(Date.now() * 1000 + tempIdCounter);
}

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

interface AuthorizedContext {
  ctx: ClientContext;
  creds: VikunjaCredentialsPayload;
}

async function getAuthorizedContext(forceRefresh = false): Promise<AuthorizedContext | null> {
  if (activeAuthPromise) {
    return activeAuthPromise;
  }

  activeAuthPromise = (async () => {
    const creds = await invoke<VikunjaCredentialsPayload>('load_vikunja_credentials');
    useSyncStore.getState().setAuthMeta(creds.meta);
    if (!creds.meta.loggedIn || !creds.meta.serverUrl || !creds.secret.token) {
      return null;
    }

    let token = creds.secret.token;
    let refreshToken = creds.secret.refreshToken || '';
    let latestCreds = creds;

    if (creds.meta.authMode === 'password' && (forceRefresh || shouldRefreshJwt(token))) {
      try {
        const refreshed = await refreshSessionToken(
          {
            serverUrl: creds.meta.serverUrl,
            allowInsecureCerts: creds.meta.allowInsecureCerts,
          },
          refreshToken || undefined,
        );
        token = refreshed.token;
        refreshToken = refreshed.refreshToken || refreshToken;
        latestCreds = {
          meta: creds.meta,
          secret: { ...creds.secret, token, refreshToken },
        };
        await invoke('save_vikunja_credentials', {
          payload: latestCreds,
          silent: true,
        });
      } catch (err) {
        const isAuthRejected =
          err instanceof VikunjaApiError &&
          (err.status === 400 || err.status === 401 || err.status === 403);
        if (isAuthRejected) {
          // 再次读取凭据管理器，避免其他窗口刚完成轮换后重复重登
          const freshCreds = await invoke<VikunjaCredentialsPayload>('load_vikunja_credentials');
          const freshRefresh = freshCreds.secret.refreshToken || '';
          const rotatedByOther =
            Boolean(freshCreds.secret.token) &&
            (freshCreds.secret.token !== creds.secret.token || freshRefresh !== refreshToken) &&
            !shouldRefreshJwt(freshCreds.secret.token);
          if (rotatedByOther) {
            token = freshCreds.secret.token;
            refreshToken = freshRefresh;
            latestCreds = freshCreds;
          } else if (creds.meta.username && creds.secret.password) {
            try {
              const relogin = await loginWithPassword(
                creds.meta.serverUrl,
                creds.meta.allowInsecureCerts,
                creds.meta.username,
                creds.secret.password,
              );
              token = relogin.token;
              refreshToken = relogin.refreshToken;
              latestCreds = {
                meta: creds.meta,
                secret: { ...creds.secret, token, refreshToken },
              };
              await invoke('save_vikunja_credentials', {
                payload: latestCreds,
                silent: true,
              });
            } catch {
              // 保留原 token 继续尝试
            }
          }
        }
        // 网络抖动或 5xx 时不重登，避免在服务端泄漏新会话
      }
    }

    return {
      ctx: {
        serverUrl: latestCreds.meta.serverUrl,
        token,
        allowInsecureCerts: latestCreds.meta.allowInsecureCerts,
        tasksEndpointMode: latestCreds.meta.tasksEndpointMode || 'auto',
      },
      creds: latestCreds,
    };
  })().finally(() => {
    activeAuthPromise = null;
  });

  return activeAuthPromise;
}

function isRepeatingTask(task: VikunjaTask): boolean {
  return (task.repeat_after ?? 0) > 0 || task.repeat_mode === 1;
}

export async function processPendingMutations(
  existingAuth?: AuthorizedContext,
): Promise<void> {
  if (mutationQueuePromise) {
    mutationRerunRequested = true;
    await mutationQueuePromise;
    return;
  }

  mutationQueuePromise = (async () => {
    try {
      const retriedAuthIds = new Set<string>();
      let cachedAuth: AuthorizedContext | null = existingAuth ?? null;
      do {
        mutationRerunRequested = false;

        while (true) {
          const currentSnap = await invoke<VikunjaSnapshot>('get_vikunja_snapshot');
          if (!currentSnap.pendingMutations.length) {
            if (currentSnap.isSyncing) {
              const updated = await invoke<VikunjaSnapshot>('set_vikunja_sync_status', {
                isSyncing: false,
                syncError: currentSnap.syncError,
              });
              useSyncStore.getState().setSnapshot(updated);
            }
            break;
          }

          if (!cachedAuth) {
            cachedAuth = await getAuthorizedContext();
            if (!cachedAuth) return;
          }

          if (!currentSnap.isSyncing) {
            const updated = await invoke<VikunjaSnapshot>('set_vikunja_sync_status', {
              isSyncing: true,
              syncError: null,
            });
            useSyncStore.getState().setSnapshot(updated);
          }

          const m = currentSnap.pendingMutations[0];
          const auth = cachedAuth;
          try {
            let createdRealTask: VikunjaTask | null = null;
            let updatedServerTask: VikunjaTask | null = null;
            let deletedTaskId: number | null = null;

            if (m.kind === 'create_task') {
              // 防止任何极端竞争导致同一 create_task 重复提交 PUT
              if (executedCreateMutationIds.has(m.mutationId)) {
                const committed = await invoke<VikunjaSnapshot>('commit_vikunja_mutation', {
                  mutationId: m.mutationId,
                  tempId: m.tempId,
                  realTask: null,
                  updatedTask: null,
                  deletedTaskId: null,
                  dropTempOnError: false,
                  lastSyncedAt: null,
                });
                useSyncStore.getState().setSnapshot(committed);
                continue;
              }
              executedCreateMutationIds.add(m.mutationId);
              if (executedCreateMutationIds.size > 200) {
                const firstKey = executedCreateMutationIds.values().next().value;
                if (firstKey) executedCreateMutationIds.delete(firstKey);
              }

              const created = await apiCreateTask(auth.ctx, m.projectId, m.payload);
              if (m.labelIds && m.labelIds.length > 0) {
                await syncTaskLabels(auth.ctx, created.id, [], m.labelIds);
                created.labels = currentSnap.labels.filter((l) => m.labelIds!.includes(l.id));
              }
              createdRealTask = created;
            } else if (m.kind === 'update_task') {
              if (m.taskId < 0) {
                // 对应的创建已被取消或不存在，安全跳过避免请求非法负数 ID
                const committed = await invoke<VikunjaSnapshot>('commit_vikunja_mutation', {
                  mutationId: m.mutationId,
                  tempId: null,
                  realTask: null,
                  updatedTask: null,
                  deletedTaskId: null,
                  dropTempOnError: false,
                  lastSyncedAt: null,
                });
                useSyncStore.getState().setSnapshot(committed);
                continue;
              }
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
              if (m.taskId > 0) {
                await apiDeleteTask(auth.ctx, m.taskId);
              }
              deletedTaskId = m.taskId;
            }

            const committed = await invoke<VikunjaSnapshot>('commit_vikunja_mutation', {
              mutationId: m.mutationId,
              tempId: m.kind === 'create_task' ? m.tempId : null,
              realTask: createdRealTask,
              updatedTask: updatedServerTask,
              deletedTaskId,
              dropTempOnError: false,
              lastSyncedAt: new Date().toISOString(),
            });
            useSyncStore.getState().setSnapshot(committed);
          } catch (err) {
            if (m.kind === 'create_task') {
              executedCreateMutationIds.delete(m.mutationId);
            }
            if (
              err instanceof VikunjaApiError &&
              err.status === 401 &&
              auth.creds.meta.authMode === 'password' &&
              !retriedAuthIds.has(m.mutationId)
            ) {
              retriedAuthIds.add(m.mutationId);
              const refreshedAuth = await getAuthorizedContext(true);
              if (refreshedAuth) {
                cachedAuth = refreshedAuth;
                continue;
              }
            }
            if (
              err instanceof VikunjaApiError &&
              err.status >= 400 &&
              err.status < 500 &&
              err.status !== 408 &&
              err.status !== 429
            ) {
              showSyncToast(`同步失败 (${err.status}): ${err.message}`);
              const committed = await invoke<VikunjaSnapshot>('commit_vikunja_mutation', {
                mutationId: m.mutationId,
                tempId: m.kind === 'create_task' ? m.tempId : null,
                realTask: null,
                updatedTask: null,
                deletedTaskId: null,
                dropTempOnError: m.kind === 'create_task',
                lastSyncedAt: null,
              });
              useSyncStore.getState().setSnapshot(committed);
            } else {
              const updated = await invoke<VikunjaSnapshot>('set_vikunja_sync_status', {
                isSyncing: false,
                syncError: err instanceof Error ? err.message : '网络异常，已暂存待同步',
              });
              useSyncStore.getState().setSnapshot(updated);
              return;
            }
          }
        }
      } while (mutationRerunRequested);
    } finally {
      mutationQueuePromise = null;
    }
  })();

  await mutationQueuePromise;
}

async function fetchSnapshotData(ctx: ClientContext) {
  const [projects, labels, taskResult] = await Promise.all([
    fetchAllProjects(ctx),
    fetchAllLabels(ctx),
    fetchAllTasks(ctx),
  ]);
  return { projects, labels, taskResult };
}

export async function syncNow(forceFetch = true): Promise<void> {
  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  activeSyncPromise = (async () => {
    let auth = await getAuthorizedContext();
    if (!auth) return;

    const statusSnap = await invoke<VikunjaSnapshot>('set_vikunja_sync_status', {
      isSyncing: true,
      syncError: null,
    });
    useSyncStore.getState().setSnapshot(statusSnap);

    try {
      await processPendingMutations(auth);
      if (!forceFetch) return;

      let fetched: Awaited<ReturnType<typeof fetchSnapshotData>>;
      try {
        fetched = await fetchSnapshotData(auth.ctx);
      } catch (err) {
        if (
          err instanceof VikunjaApiError &&
          err.status === 401 &&
          auth.creds.meta.authMode === 'password'
        ) {
          const refreshedAuth = await getAuthorizedContext(true);
          if (!refreshedAuth) throw err;
          auth = refreshedAuth;
          fetched = await fetchSnapshotData(auth.ctx);
        } else {
          throw err;
        }
      }

      const { projects, labels, taskResult } = fetched;

      if (taskResult.resolvedMode !== auth.creds.meta.tasksEndpointMode) {
        await invoke('save_vikunja_credentials', {
          payload: {
            meta: { ...auth.creds.meta, tasksEndpointMode: taskResult.resolvedMode },
            secret: auth.creds.secret,
          },
          silent: true,
        });
      }

      const mergedSnap = await invoke<VikunjaSnapshot>('merge_vikunja_server_snapshot', {
        tasks: taskResult.tasks,
        projects,
        labels,
        lastSyncedAt: new Date().toISOString(),
      });
      useSyncStore.getState().setSnapshot(mergedSnap);

      // 若拉取期间有新变更入队，继续消化队列
      if (mergedSnap.pendingMutations.length > 0) {
        processPendingMutations().catch(console.error);
      }
    } catch (err) {
      const updated = await invoke<VikunjaSnapshot>('set_vikunja_sync_status', {
        isSyncing: false,
        syncError: err instanceof Error ? err.message : '同步失败',
      });
      useSyncStore.getState().setSnapshot(updated);
    } finally {
      activeSyncPromise = null;
    }
  })();

  return activeSyncPromise;
}

export async function optimisticCreateTask(
  projectId: number,
  payload: Partial<VikunjaTask>,
  labelIds?: number[],
): Promise<void> {
  const snap = await invoke<VikunjaSnapshot>('get_vikunja_snapshot');
  const tempId = generateTempId();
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

  const nextSnap = await invoke<VikunjaSnapshot>('enqueue_vikunja_create', {
    optimisticTask,
    mutation,
  });
  useSyncStore.getState().setSnapshot(nextSnap);
}

export async function optimisticUpdateTask(
  taskId: number,
  patch: Partial<VikunjaTask>,
  nextLabelIds?: number[],
): Promise<void> {
  const mutation: PendingMutation = {
    mutationId: `m-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    kind: 'update_task',
    taskId,
    patch,
    nextLabelIds,
    createdAt: Date.now(),
  };

  const nextSnap = await invoke<VikunjaSnapshot>('enqueue_vikunja_update', {
    taskId,
    patch,
    nextLabelIds: nextLabelIds ?? null,
    mutation,
  });
  useSyncStore.getState().setSnapshot(nextSnap);
}

export async function optimisticDeleteTask(taskId: number): Promise<void> {
  const mutation: PendingMutation = {
    mutationId: `m-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    kind: 'delete_task',
    taskId,
    createdAt: Date.now(),
  };

  const nextSnap = await invoke<VikunjaSnapshot>('enqueue_vikunja_delete', {
    taskId,
    mutation,
  });
  useSyncStore.getState().setSnapshot(nextSnap);
}

export async function createNewVikunjaLabel(title: string): Promise<VikunjaLabel | null> {
  const auth = await getAuthorizedContext();
  if (!auth) return null;
  const created = await apiCreateLabel(auth.ctx, title);
  const nextSnap = await invoke<VikunjaSnapshot>('append_vikunja_label', { label: created });
  useSyncStore.getState().setSnapshot(nextSnap);
  return created;
}

export async function updateVikunjaProjectColor(
  projectId: number,
  hexColor: string,
): Promise<VikunjaProject> {
  let auth = await getAuthorizedContext();
  if (!auth) {
    throw new Error('尚未登录 Vikunja，无法双向同步项目配色');
  }
  const cleanHex = hexColor.trim().replace(/^#/, '');
  const prevProject = useSyncStore
    .getState()
    .snapshot.projects.find((p) => p.id === projectId);

  if (prevProject) {
    const optSnap = await invoke<VikunjaSnapshot>('update_vikunja_project', {
      project: { ...prevProject, hex_color: cleanHex },
    });
    useSyncStore.getState().setSnapshot(optSnap);
  }

  try {
    let updated: VikunjaProject;
    try {
      updated = await apiUpdateProjectHexColor(auth.ctx, projectId, cleanHex);
    } catch (err) {
      if (
        err instanceof VikunjaApiError &&
        err.status === 401 &&
        auth.creds.meta.authMode === 'password'
      ) {
        const refreshedAuth = await getAuthorizedContext(true);
        if (!refreshedAuth) throw err;
        auth = refreshedAuth;
        updated = await apiUpdateProjectHexColor(auth.ctx, projectId, cleanHex);
      } else {
        throw err;
      }
    }
    const committedSnap = await invoke<VikunjaSnapshot>('update_vikunja_project', {
      project: updated,
    });
    useSyncStore.getState().setSnapshot(committedSnap);
    return updated;
  } catch (err) {
    if (prevProject) {
      const rollbackSnap = await invoke<VikunjaSnapshot>('update_vikunja_project', {
        project: prevProject,
      }).catch(() => null);
      if (rollbackSnap) {
        useSyncStore.getState().setSnapshot(rollbackSnap);
      }
    }
    throw err;
  }
}

async function refreshServerVersionOnStartup(): Promise<void> {
  if (startupServerInfoChecked) return;
  startupServerInfoChecked = true;
  try {
    const creds = await invoke<VikunjaCredentialsPayload>('load_vikunja_credentials');
    if (!creds.meta.loggedIn || !creds.meta.serverUrl) return;
    const info = await fetchServerInfo({
      serverUrl: creds.meta.serverUrl,
      token: '',
      allowInsecureCerts: creds.meta.allowInsecureCerts,
    });
    const nextVersion = info.version?.trim() || null;
    if (!nextVersion || nextVersion === creds.meta.serverVersion) return;

    const latest = await invoke<VikunjaCredentialsPayload>('load_vikunja_credentials');
    if (!latest.meta.loggedIn || latest.meta.serverUrl !== creds.meta.serverUrl) return;
    const nextMeta: VikunjaAuthMeta = {
      ...latest.meta,
      serverVersion: nextVersion,
    };
    await invoke('save_vikunja_credentials', {
      payload: { meta: nextMeta, secret: latest.secret },
      silent: true,
    });
    useSyncStore.getState().setAuthMeta(nextMeta);
    await emit('vikunja:auth-meta-updated', nextMeta).catch(() => {});
  } catch {
    // 启动版本检测失败不影响正常使用
  }
}

export async function initSyncBridge(
  windowLabel: string,
  options?: { isAuxWindow?: boolean },
): Promise<() => void> {
  if (initializedForWindow === windowLabel) {
    return () => {};
  }
  initializedForWindow = windowLabel;

  if (options?.isAuxWindow) {
    const snap = await invoke<VikunjaSnapshot>('get_vikunja_snapshot');
    useSyncStore.getState().setSnapshot(snap);

    const unlistenSnap = await listen<VikunjaSnapshot>('vikunja:snapshot-updated', (e) => {
      useSyncStore.getState().setSnapshot(e.payload);
    });
    const unlistenAuth = await listen<VikunjaAuthMeta>('vikunja:auth-updated', (e) => {
      useSyncStore.getState().setAuthMeta(e.payload);
    });
    const unlistenAuthMeta = await listen<VikunjaAuthMeta>('vikunja:auth-meta-updated', (e) => {
      useSyncStore.getState().setAuthMeta(e.payload);
    });

    return () => {
      unlistenSnap();
      unlistenAuth();
      unlistenAuthMeta();
      initializedForWindow = null;
    };
  }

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

  const unlistenAuthMeta = await listen<VikunjaAuthMeta>('vikunja:auth-meta-updated', (e) => {
    useSyncStore.getState().setAuthMeta(e.payload);
  });

  const unlistenLeader = await listen<string>('vikunja:leader-changed', (e) => {
    const isNowLeader = e.payload === windowLabel;
    useSyncStore.getState().setIsLeader(isNowLeader);
    if (isNowLeader) {
      scheduleLeaderPolling(useSyncStore.getState().authMeta.syncIntervalSec);
      if (useSyncStore.getState().authMeta.loggedIn) {
        refreshServerVersionOnStartup().catch(console.error);
      }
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
    refreshServerVersionOnStartup().catch(console.error);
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

  return () => {
    unlistenSnap();
    unlistenAuth();
    unlistenAuthMeta();
    unlistenLeader();
    unlistenMut();
    unlistenTrigger();
    window.removeEventListener('online', handleOnline);
    if (pollTimer) window.clearInterval(pollTimer);
    if (wakeTimer) window.clearInterval(wakeTimer);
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
