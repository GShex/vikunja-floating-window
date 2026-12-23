import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import dayjs from 'dayjs';
import { KeyRound, UserCheck, ShieldAlert, CheckCircle2, LogOut, RefreshCw, Clock } from 'lucide-react';
import {
  AuthMode,
  VikunjaAuthMeta,
  VikunjaCredentialsPayload,
} from '../../types/vikunja';
import {
  VikunjaApiError,
  loginWithPassword,
  logoutSession,
  normalizeServerUrl,
  verifyApiToken,
} from '../../services/vikunjaClient';
import { syncNow, updateSyncIntervalSec, useSyncStore } from '../../services/syncEngine';
import { CustomSelect } from '../common/CustomSelect';

interface AuthModalProps {
  onSuccess?: () => void;
}

export const AuthModal: React.FC<AuthModalProps> = ({ onSuccess }) => {
  const initialMeta = useSyncStore.getState().authMeta;
  const initialLoaded = useSyncStore.getState().authMetaLoaded;

  const [ready, setReady] = useState(initialLoaded);
  const [serverUrl, setServerUrl] = useState(initialMeta.serverUrl || '');
  const [authMode, setAuthMode] = useState<AuthMode>(initialMeta.authMode || 'token');
  const [apiToken, setApiToken] = useState('');
  const [username, setUsername] = useState(initialMeta.username || '');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [needTotp, setNeedTotp] = useState(false);
  const [allowInsecureCerts, setAllowInsecureCerts] = useState(
    Boolean(initialMeta.allowInsecureCerts),
  );

  const [meta, setMeta] = useState<VikunjaAuthMeta | null>(initialLoaded ? initialMeta : null);
  const [syncIntervalSec, setSyncIntervalSec] = useState(initialMeta.syncIntervalSec || 60);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const snapshot = useSyncStore((s) => s.snapshot);
  const storeAuthMeta = useSyncStore((s) => s.authMeta);
  const storeAuthMetaLoaded = useSyncStore((s) => s.authMetaLoaded);

  useEffect(() => {
    if (!storeAuthMetaLoaded) return;
    setMeta((prev) => {
      if (
        prev &&
        prev.loggedIn === storeAuthMeta.loggedIn &&
        prev.serverUrl === storeAuthMeta.serverUrl &&
        prev.username === storeAuthMeta.username &&
        prev.authMode === storeAuthMeta.authMode &&
        prev.serverVersion === storeAuthMeta.serverVersion &&
        prev.syncIntervalSec === storeAuthMeta.syncIntervalSec &&
        prev.allowInsecureCerts === storeAuthMeta.allowInsecureCerts
      ) {
        return prev;
      }
      return storeAuthMeta;
    });
  }, [storeAuthMeta, storeAuthMetaLoaded]);

  useEffect(() => {
    if (initialLoaded && initialMeta.authMode !== 'token') {
      return;
    }
    let cancelled = false;
    invoke<VikunjaCredentialsPayload>('load_vikunja_credentials')
      .then((res) => {
        if (cancelled) return;
        useSyncStore.getState().setAuthMeta(res.meta);
        setMeta(res.meta);
        setSyncIntervalSec(res.meta.syncIntervalSec || 60);
        setServerUrl(res.meta.serverUrl || '');
        setAuthMode(res.meta.authMode || 'token');
        setAllowInsecureCerts(Boolean(res.meta.allowInsecureCerts));
        setUsername(res.meta.username || '');
        if (res.meta.authMode === 'token' && res.secret.token) {
          setApiToken(res.secret.token);
        }
      })
      .catch(console.error)
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    const normalizedUrl = normalizeServerUrl(serverUrl);
    if (!normalizedUrl) {
      setErrorMsg('请输入有效的 Vikunja 服务器地址');
      return;
    }

    setLoading(true);
    try {
      const existingCreds = await invoke<VikunjaCredentialsPayload>(
        'load_vikunja_credentials',
      ).catch(() => null);
      const cleanupPreviousSession = async () => {
        if (
          existingCreds?.meta.loggedIn &&
          existingCreds.meta.authMode === 'password' &&
          existingCreds.meta.serverUrl
        ) {
          await logoutSession(
            {
              serverUrl: existingCreds.meta.serverUrl,
              token: existingCreds.secret.token,
              allowInsecureCerts: existingCreds.meta.allowInsecureCerts,
            },
            existingCreds.secret.refreshToken || undefined,
          ).catch(() => {});
        }
      };

      if (authMode === 'token') {
        if (!apiToken.trim()) {
          throw new Error('请输入 Personal API Token');
        }
        const info = await verifyApiToken({
          serverUrl: normalizedUrl,
          token: apiToken.trim(),
          allowInsecureCerts,
        });
        await cleanupPreviousSession();
        const nextMeta: VikunjaAuthMeta = {
          serverUrl: normalizedUrl,
          authMode: 'token',
          username: info.username,
          allowInsecureCerts,
          serverVersion: info.version || null,
          tasksEndpointMode: 'auto',
          loggedIn: true,
          syncIntervalSec,
        };
        await invoke('save_vikunja_credentials', {
          payload: {
            meta: nextMeta,
            secret: { token: apiToken.trim(), password: '', refreshToken: '' },
          },
        });
        setMeta(nextMeta);
        setStatusMsg(`连接成功（用户：${info.username}）`);
      } else {
        if (!username.trim() || !password) {
          throw new Error('请输入用户名和密码');
        }
        const result = await loginWithPassword(
          normalizedUrl,
          allowInsecureCerts,
          username.trim(),
          password,
          needTotp ? totpCode : undefined,
        );
        await cleanupPreviousSession();
        const nextMeta: VikunjaAuthMeta = {
          serverUrl: normalizedUrl,
          authMode: 'password',
          username: username.trim(),
          allowInsecureCerts,
          serverVersion: result.version || null,
          tasksEndpointMode: 'auto',
          loggedIn: true,
          syncIntervalSec,
        };
        await invoke('save_vikunja_credentials', {
          payload: {
            meta: nextMeta,
            secret: { token: result.token, password, refreshToken: result.refreshToken },
          },
        });
        setMeta(nextMeta);
        setNeedTotp(false);
        setTotpCode('');
        setStatusMsg(`登录成功（已加密存入 Windows 凭据管理器）`);
      }

      await syncNow(true);
      onSuccess?.();
    } catch (err) {
      if (
        err instanceof VikunjaApiError &&
        (err.status === 412 || err.code === 1017)
      ) {
        setNeedTotp(true);
        setErrorMsg('该账号开启了二步验证（2FA），请输入 6 位 TOTP 验证码后重试');
      } else {
        setErrorMsg(err instanceof Error ? err.message : '认证失败，请检查网络或账号配置');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = async () => {
    const existingCreds = await invoke<VikunjaCredentialsPayload>(
      'load_vikunja_credentials',
    ).catch(() => null);
    if (
      existingCreds?.meta.loggedIn &&
      existingCreds.meta.authMode === 'password' &&
      existingCreds.meta.serverUrl
    ) {
      await logoutSession(
        {
          serverUrl: existingCreds.meta.serverUrl,
          token: existingCreds.secret.token,
          allowInsecureCerts: existingCreds.meta.allowInsecureCerts,
        },
        existingCreds.secret.refreshToken || undefined,
      ).catch(() => {});
    }
    await invoke('clear_vikunja_credentials');
    setMeta(null);
    setUsername('');
    setApiToken('');
    setPassword('');
    setTotpCode('');
    setNeedTotp(false);
    setStatusMsg('已清除本地凭据');
  };

  if (!ready) {
    return <div className="min-h-[300px]" />;
  }

  return (
    <div className="space-y-4 text-xs text-slate-100 select-none">
      {meta?.loggedIn && (
        <div className="flex items-center justify-between rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-2.5">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
            <div>
              <div className="font-medium text-emerald-200">
                已连接：{meta.username} ({meta.authMode === 'token' ? 'API Token' : '账号密码'})
              </div>
              <div className="text-[11px] text-slate-400">
                {meta.serverUrl} {meta.serverVersion ? `· v${meta.serverVersion.replace(/^v+/i, '')}` : ''}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLogout}
            className="flex items-center gap-1 rounded-md border border-white/15 px-2 py-1 text-[11px] text-slate-200 hover:bg-white/10"
          >
            <LogOut className="h-3 w-3" /> 退出
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <label className="mb-1 block text-[11px] text-slate-300">Vikunja 服务器地址</label>
          <input
            type="text"
            value={serverUrl}
            onChange={(e) => setServerUrl(e.target.value)}
            placeholder="https://todo.example.com"
            className="w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs text-white outline-none focus:border-white/40"
          />
        </div>

        <div className="grid grid-cols-2 gap-1.5 rounded-lg bg-white/5 p-1">
          <button
            type="button"
            onClick={() => {
              setAuthMode('token');
              setNeedTotp(false);
              setErrorMsg(null);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-md border py-1.5 text-[11px] font-medium transition ${
              authMode === 'token'
                ? 'accent-soft-active'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            <KeyRound className="h-3.5 w-3.5" /> API Token
          </button>
          <button
            type="button"
            onClick={() => {
              setAuthMode('password');
              setErrorMsg(null);
            }}
            className={`flex items-center justify-center gap-1.5 rounded-md border py-1.5 text-[11px] font-medium transition ${
              authMode === 'password'
                ? 'accent-soft-active'
                : 'border-transparent text-slate-400 hover:text-white'
            }`}
          >
            <UserCheck className="h-3.5 w-3.5" /> 账号密码
          </button>
        </div>

        {authMode === 'token' ? (
          <div className="space-y-1">
            <label className="block text-[11px] text-slate-300">Personal API Token</label>
            <input
              type="password"
              value={apiToken}
              onChange={(e) => setApiToken(e.target.value)}
              placeholder="tk_xxxxxxxxxxxxxxxxxxxxxxxx"
              className="w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs text-white outline-none focus:border-white/40"
            />
          </div>
        ) : (
          <div className="space-y-2.5">
            <div>
              <label className="mb-1 block text-[11px] text-slate-300">用户名 / 邮箱</label>
              <input
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Vikunja 用户名"
                className="w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs text-white outline-none focus:border-white/40"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] text-slate-300">密码</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="输入密码"
                className="w-full rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs text-white outline-none focus:border-white/40"
              />
            </div>
            {needTotp && (
              <div className="rounded-lg border border-amber-300/40 bg-amber-500/10 p-2.5">
                <label className="mb-1 block text-[11px] font-medium text-amber-200">
                  二步验证（TOTP 6 位动态码）
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  autoFocus
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                  placeholder="请输入 6 位验证码"
                  className="w-full rounded border border-amber-300/40 bg-black/30 px-3 py-1.5 font-mono text-sm tracking-[0.25em] text-white outline-none"
                />
              </div>
            )}
          </div>
        )}

        <label className="flex items-center justify-between rounded-lg border border-white/10 bg-white/5 px-3 py-2 cursor-pointer">
          <span className="font-medium text-slate-200">允许自签名 HTTPS 证书</span>
          <input
            type="checkbox"
            checked={allowInsecureCerts}
            onChange={(e) => setAllowInsecureCerts(e.target.checked)}
            className="h-4 w-4 cursor-pointer"
          />
        </label>

        {errorMsg && (
          <div className="flex items-start gap-2 rounded-lg border border-rose-400/40 bg-rose-500/15 px-3 py-2 text-[11px] text-rose-200">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {statusMsg && (
          <div className="rounded-lg border border-emerald-400/30 bg-emerald-500/15 px-3 py-2 text-[11px] text-emerald-200">
            {statusMsg}
          </div>
        )}

        <button
          type="submit"
          disabled={loading}
          className="accent-solid-btn flex w-full items-center justify-center gap-2 rounded-lg py-2 text-xs font-semibold transition disabled:opacity-60"
        >
          {loading && <RefreshCw className="h-3.5 w-3.5 animate-spin" />}
          {loading ? '连接中...' : '保存并同步'}
        </button>
      </form>

      <div className="space-y-2.5 border-t border-white/10 pt-3">
        <div className="rounded-lg border border-white/10 bg-white/5 px-3 py-2.5 space-y-1.5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Clock className="h-4 w-4 accent-text" />
              <span className="font-medium text-slate-200">自动同步间隔</span>
            </div>
            <CustomSelect
              align="end"
              value={String(syncIntervalSec)}
              options={[
                { value: '15', label: '15 秒' },
                { value: '30', label: '30 秒' },
                { value: '60', label: '1 分钟' },
                { value: '300', label: '5 分钟' },
                { value: '900', label: '15 分钟' },
              ]}
              onChange={(next) => {
                const val = Number(next);
                setSyncIntervalSec(val);
                updateSyncIntervalSec(val).catch(console.error);
              }}
              className="w-24"
            />
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span>本地更改即时同步</span>
            <span className="shrink-0">
              {snapshot.lastSyncedAt
                ? `上次同步 ${dayjs(snapshot.lastSyncedAt).format('HH:mm:ss')}`
                : '等待同步'}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
