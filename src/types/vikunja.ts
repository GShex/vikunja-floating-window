export const VIKUNJA_EMPTY_DATE = '0001-01-01T00:00:00Z';

export function parseVikunjaDate(raw?: string | null): Date | null {
  if (!raw) return null;
  if (raw.startsWith('0001-') || raw.startsWith('0000-')) return null;
  const d = new Date(raw);
  if (Number.isNaN(d.getTime()) || d.getUTCFullYear() <= 1) return null;
  return d;
}

export function normalizeHexColor(raw?: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hex = trimmed.startsWith('#') ? trimmed : `#${trimmed}`;
  if (/^#[0-9a-fA-F]{6}$/.test(hex) || /^#[0-9a-fA-F]{3}$/.test(hex)) {
    return hex.toUpperCase();
  }
  return null;
}

export interface VikunjaLabel {
  id: number;
  title: string;
  description?: string;
  hex_color?: string;
}

export interface VikunjaReminder {
  reminder: string;
  relative_period: number;
  relative_to: 'due_date' | 'start_date' | 'end_date' | string;
}

export interface VikunjaProject {
  id: number;
  title: string;
  description?: string;
  hex_color?: string;
  parent_project_id?: number;
  is_archived?: boolean;
  position?: number;
}

export interface VikunjaTask {
  id: number;
  title: string;
  description: string;
  done: boolean;
  done_at?: string;
  due_date: string;
  start_date: string;
  end_date: string;
  priority: number;
  hex_color: string;
  repeat_after: number;
  repeat_mode: number;
  project_id: number;
  labels?: VikunjaLabel[];
  reminders?: VikunjaReminder[];
  created?: string;
  updated?: string;
  percent_done?: number;
}

export type AuthMode = 'token' | 'password';
export type TasksEndpointMode = 'auto' | 'v1' | 'legacyall';

export interface VikunjaAuthMeta {
  serverUrl: string;
  authMode: AuthMode;
  username: string;
  allowInsecureCerts: boolean;
  serverVersion: string | null;
  tasksEndpointMode: TasksEndpointMode;
  loggedIn: boolean;
  syncIntervalSec?: number;
}

export interface VikunjaSecretBundle {
  token: string;
  password: string;
  refreshToken?: string;
}

export interface VikunjaCredentialsPayload {
  meta: VikunjaAuthMeta;
  secret: VikunjaSecretBundle;
}

export type PendingMutation =
  | {
      mutationId: string;
      kind: 'create_task';
      tempId: number;
      projectId: number;
      payload: Partial<VikunjaTask>;
      labelIds?: number[];
      createdAt: number;
    }
  | {
      mutationId: string;
      kind: 'update_task';
      taskId: number;
      patch: Partial<VikunjaTask>;
      nextLabelIds?: number[];
      createdAt: number;
    }
  | {
      mutationId: string;
      kind: 'delete_task';
      taskId: number;
      createdAt: number;
    };

export interface VikunjaSnapshot {
  tasks: VikunjaTask[];
  projects: VikunjaProject[];
  labels: VikunjaLabel[];
  pendingMutations: PendingMutation[];
  lastSyncedAt: string | null;
  syncError: string | null;
  isSyncing?: boolean;
}
