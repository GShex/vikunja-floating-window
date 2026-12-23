import { fetch } from '@tauri-apps/plugin-http';
import {
  TasksEndpointMode,
  VIKUNJA_EMPTY_DATE,
  VikunjaLabel,
  VikunjaProject,
  VikunjaTask,
} from '../types/vikunja';

export class VikunjaApiError extends Error {
  status: number;
  code?: number;

  constructor(message: string, status: number, code?: number) {
    super(message);
    this.name = 'VikunjaApiError';
    this.status = status;
    this.code = code;
  }
}

export function normalizeServerUrl(raw: string): string {
  let url = raw.trim();
  if (!url) return '';
  if (!/^https?:\/\//i.test(url)) {
    url = `https://${url}`;
  }
  url = url.replace(/\/+$/, '');
  url = url.replace(/\/api\/v1$/i, '');
  return url;
}

export interface ClientContext {
  serverUrl: string;
  token: string;
  allowInsecureCerts: boolean;
  tasksEndpointMode: TasksEndpointMode;
}

const CLIENT_USER_AGENT = 'VikunjaDesktopWidget/0.3.6';

async function rawRequest(
  ctx: Pick<ClientContext, 'serverUrl' | 'token' | 'allowInsecureCerts'>,
  path: string,
  options: {
    method?: string;
    body?: unknown;
    skipAuth?: boolean;
    cookie?: string;
  } = {},
): Promise<Response> {
  const base = normalizeServerUrl(ctx.serverUrl);
  if (!base) {
    throw new VikunjaApiError('未配置 Vikunja 服务器地址', 0);
  }
  const url = `${base}/api/v1${path.startsWith('/') ? path : `/${path}`}`;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'User-Agent': CLIENT_USER_AGENT,
  };
  if (!options.skipAuth && ctx.token) {
    headers.Authorization = `Bearer ${ctx.token}`;
  }
  if (options.cookie) {
    headers.Cookie = options.cookie;
  }

  return fetch(url, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    connectTimeout: 15000,
    danger: ctx.allowInsecureCerts
      ? { acceptInvalidCerts: true, acceptInvalidHostnames: true }
      : undefined,
  });
}

async function requestJson<T>(
  ctx: Pick<ClientContext, 'serverUrl' | 'token' | 'allowInsecureCerts'>,
  path: string,
  options: {
    method?: string;
    body?: unknown;
    skipAuth?: boolean;
    cookie?: string;
  } = {},
): Promise<{ data: T; headers: Headers }> {
  const resp = await rawRequest(ctx, path, options);
  const text = await resp.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  if (!resp.ok) {
    const errObj = (parsed && typeof parsed === 'object' ? parsed : {}) as {
      message?: string;
      code?: number;
    };
    throw new VikunjaApiError(
      errObj.message || `HTTP ${resp.status}: ${resp.statusText || '请求失败'}`,
      resp.status,
      errObj.code,
    );
  }

  return { data: parsed as T, headers: resp.headers };
}

export async function fetchServerInfo(
  ctx: Pick<ClientContext, 'serverUrl' | 'token' | 'allowInsecureCerts'>,
): Promise<{ version?: string }> {
  try {
    const { data } = await requestJson<{ version?: string }>(ctx, '/info', { skipAuth: true });
    return data || {};
  } catch {
    return {};
  }
}

export async function verifyApiToken(
  ctx: Pick<ClientContext, 'serverUrl' | 'token' | 'allowInsecureCerts'>,
): Promise<{ username: string; version?: string }> {
  const [{ data: user }, info] = await Promise.all([
    requestJson<{ username?: string; name?: string }>(ctx, '/user'),
    fetchServerInfo(ctx),
  ]);
  return {
    username: user.username || user.name || 'token-user',
    version: info.version,
  };
}

export function extractRefreshTokenFromHeaders(headers: Headers): string | null {
  const rawCookies: string[] = [];
  const headersWithGetSetCookie = headers as Headers & { getSetCookie?: () => string[] };
  if (typeof headersWithGetSetCookie.getSetCookie === 'function') {
    rawCookies.push(...headersWithGetSetCookie.getSetCookie());
  }
  const fallback = headers.get('set-cookie');
  if (fallback && rawCookies.length === 0) {
    rawCookies.push(fallback);
  }
  for (const cookieStr of rawCookies) {
    const match = cookieStr.match(/(?:^|[;,]\s*)vikunja_refresh_token=([^;\s,]+)/);
    if (match && match[1]) {
      return match[1].trim();
    }
  }
  return null;
}

export async function loginWithPassword(
  serverUrl: string,
  allowInsecureCerts: boolean,
  username: string,
  password: string,
  totpPasscode?: string,
): Promise<{ token: string; refreshToken: string; version?: string }> {
  const body: Record<string, unknown> = {
    username,
    password,
    long_token: true,
  };
  if (totpPasscode && totpPasscode.trim()) {
    body.totp_passcode = totpPasscode.trim();
  }
  const { data, headers } = await requestJson<{ token: string }>(
    { serverUrl, token: '', allowInsecureCerts },
    '/login',
    { method: 'POST', body, skipAuth: true },
  );
  const refreshToken = extractRefreshTokenFromHeaders(headers) || '';
  const info = await fetchServerInfo({ serverUrl, token: data.token, allowInsecureCerts });
  return { token: data.token, refreshToken, version: info.version };
}

export async function refreshSessionToken(
  ctx: Pick<ClientContext, 'serverUrl' | 'allowInsecureCerts'>,
  refreshToken?: string,
): Promise<{ token: string; refreshToken: string | null }> {
  const { data, headers } = await requestJson<{ token: string }>(
    { ...ctx, token: '' },
    '/user/token/refresh',
    {
      method: 'POST',
      skipAuth: true,
      cookie: refreshToken ? `vikunja_refresh_token=${refreshToken}` : undefined,
    },
  );
  return {
    token: data.token,
    refreshToken: extractRefreshTokenFromHeaders(headers),
  };
}

export async function logoutSession(
  ctx: Pick<ClientContext, 'serverUrl' | 'token' | 'allowInsecureCerts'>,
  refreshToken?: string,
): Promise<void> {
  await requestJson<unknown>(ctx, '/user/logout', {
    method: 'POST',
    cookie: refreshToken ? `vikunja_refresh_token=${refreshToken}` : undefined,
  });
}

export function parseJwtClaims(token: string): { expMs: number | null; iatMs: number | null } {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return { expMs: null, iatMs: null };
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const json = atob(padded);
    const payload = JSON.parse(json) as { exp?: number; iat?: number };
    return {
      expMs: typeof payload.exp === 'number' ? payload.exp * 1000 : null,
      iatMs: typeof payload.iat === 'number' ? payload.iat * 1000 : null,
    };
  } catch {
    return { expMs: null, iatMs: null };
  }
}

export function shouldRefreshJwt(token: string, nowMs = Date.now()): boolean {
  const { expMs, iatMs } = parseJwtClaims(token);
  if (!expMs) return false;
  const ttlMs = iatMs && expMs > iatMs ? expMs - iatMs : 10 * 60 * 1000;
  const marginMs = Math.min(2 * 60 * 1000, Math.max(15 * 1000, Math.floor(ttlMs * 0.2)));
  return expMs - nowMs < marginMs;
}

async function fetchAllPaginated<T extends { id: number }>(
  ctx: Pick<ClientContext, 'serverUrl' | 'token' | 'allowInsecureCerts'>,
  pathPrefix: string,
  perPage = 200,
): Promise<T[]> {
  const sep = pathPrefix.includes('?') ? '&' : '?';
  const first = await requestJson<T[]>(ctx, `${pathPrefix}${sep}per_page=${perPage}&page=1`);
  const items = Array.isArray(first.data) ? [...first.data] : [];
  const totalPagesRaw = first.headers.get('x-pagination-total-pages');
  const totalPages = totalPagesRaw ? Math.max(1, parseInt(totalPagesRaw, 10) || 1) : 1;

  if (totalPages > 1) {
    const pages: number[] = [];
    for (let p = 2; p <= totalPages; p += 1) pages.push(p);
    const results = await Promise.all(
      pages.map((p) =>
        requestJson<T[]>(ctx, `${pathPrefix}${sep}per_page=${perPage}&page=${p}`).then((r) =>
          Array.isArray(r.data) ? r.data : [],
        ),
      ),
    );
    for (const chunk of results) {
      items.push(...chunk);
    }
  }

  const dedup = new Map<number, T>();
  for (const it of items) {
    dedup.set(it.id, it);
  }
  return Array.from(dedup.values());
}

export async function fetchAllProjects(ctx: ClientContext): Promise<VikunjaProject[]> {
  return fetchAllPaginated<VikunjaProject>(ctx, '/projects', 200);
}

export async function updateProjectHexColor(
  ctx: ClientContext,
  projectId: number,
  hexColor: string,
): Promise<VikunjaProject> {
  const { data: current } = await requestJson<Record<string, unknown>>(
    ctx,
    `/projects/${projectId}`,
  );
  const cleanHex = hexColor.trim().replace(/^#/, '');
  const { data } = await requestJson<VikunjaProject>(ctx, `/projects/${projectId}`, {
    method: 'POST',
    body: {
      ...current,
      hex_color: cleanHex,
    },
  });
  return data;
}

export async function fetchAllLabels(ctx: ClientContext): Promise<VikunjaLabel[]> {
  return fetchAllPaginated<VikunjaLabel>(ctx, '/labels', 200);
}

export async function fetchAllTasks(
  ctx: ClientContext,
): Promise<{ tasks: VikunjaTask[]; resolvedMode: TasksEndpointMode }> {
  if (ctx.tasksEndpointMode === 'legacyall') {
    const tasks = await fetchAllPaginated<VikunjaTask>(ctx, '/tasks/all', 200);
    return { tasks, resolvedMode: 'legacyall' };
  }

  try {
    const tasks = await fetchAllPaginated<VikunjaTask>(ctx, '/tasks', 200);
    return { tasks, resolvedMode: 'v1' };
  } catch (err) {
    if (err instanceof VikunjaApiError && err.status === 404) {
      const tasks = await fetchAllPaginated<VikunjaTask>(ctx, '/tasks/all', 200);
      return { tasks, resolvedMode: 'legacyall' };
    }
    throw err;
  }
}

/**
 * 铁律 1：创建任务必须使用 PUT /api/v1/projects/{project_id}/tasks
 */
export async function createTask(
  ctx: ClientContext,
  projectId: number,
  payload: Partial<VikunjaTask>,
): Promise<VikunjaTask> {
  const cleanBody: Record<string, unknown> = {
    title: payload.title || '新待办',
    description: payload.description ?? '',
    done: Boolean(payload.done),
    due_date: payload.due_date || VIKUNJA_EMPTY_DATE,
    start_date: payload.start_date || VIKUNJA_EMPTY_DATE,
    end_date: payload.end_date || VIKUNJA_EMPTY_DATE,
    priority: payload.priority ?? 0,
    hex_color: (payload.hex_color || '').replace('#', ''),
    repeat_after: payload.repeat_after ?? 0,
    repeat_mode: payload.repeat_mode ?? 0,
    reminders: payload.reminders ?? [],
  };

  const { data } = await requestJson<VikunjaTask>(ctx, `/projects/${projectId}/tasks`, {
    method: 'PUT',
    body: cleanBody,
  });
  return data;
}

/**
 * 铁律 1 + 铁律 3 + 铁律 5：
 * 更新任务必须使用 POST /api/v1/tasks/{task_id}，并携带完整核心字段防止 Go 后端把缺省字段重置为零值；
 * 返回服务端权威 Task（循环任务完成时会自动携带推进后的下一周期日期与 done=false）。
 */
export async function updateTask(
  ctx: ClientContext,
  currentTask: VikunjaTask,
  patch: Partial<VikunjaTask>,
): Promise<VikunjaTask> {
  const merged: VikunjaTask = { ...currentTask, ...patch };
  const body = {
    id: merged.id,
    title: merged.title,
    description: merged.description ?? '',
    done: Boolean(merged.done),
    due_date: merged.due_date || VIKUNJA_EMPTY_DATE,
    start_date: merged.start_date || VIKUNJA_EMPTY_DATE,
    end_date: merged.end_date || VIKUNJA_EMPTY_DATE,
    priority: merged.priority ?? 0,
    hex_color: (merged.hex_color || '').replace('#', ''),
    repeat_after: merged.repeat_after ?? 0,
    repeat_mode: merged.repeat_mode ?? 0,
    project_id: merged.project_id,
    reminders: merged.reminders ?? [],
  };

  const { data } = await requestJson<VikunjaTask>(ctx, `/tasks/${merged.id}`, {
    method: 'POST',
    body,
  });
  return data;
}

export async function deleteTask(ctx: ClientContext, taskId: number): Promise<void> {
  await requestJson<unknown>(ctx, `/tasks/${taskId}`, {
    method: 'DELETE',
  });
}

/**
 * 铁律 4：标签通过独立的 PUT / DELETE /api/v1/tasks/{id}/labels 接口差量同步
 */
export async function syncTaskLabels(
  ctx: ClientContext,
  taskId: number,
  prevLabelIds: number[],
  nextLabelIds: number[],
): Promise<void> {
  const prevSet = new Set(prevLabelIds);
  const nextSet = new Set(nextLabelIds);

  const toAdd = nextLabelIds.filter((id) => !prevSet.has(id));
  const toRemove = prevLabelIds.filter((id) => !nextSet.has(id));

  await Promise.all([
    ...toAdd.map((labelId) =>
      requestJson<unknown>(ctx, `/tasks/${taskId}/labels`, {
        method: 'PUT',
        body: { label_id: labelId },
      }),
    ),
    ...toRemove.map((labelId) =>
      requestJson<unknown>(ctx, `/tasks/${taskId}/labels/${labelId}`, {
        method: 'DELETE',
      }),
    ),
  ]);
}

export async function createLabel(
  ctx: ClientContext,
  title: string,
  hexColor = 'F4C2D7',
): Promise<VikunjaLabel> {
  const { data } = await requestJson<VikunjaLabel>(ctx, '/labels', {
    method: 'PUT',
    body: {
      title: title.trim(),
      hex_color: hexColor.replace('#', ''),
    },
  });
  return data;
}
