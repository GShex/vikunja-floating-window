import React, { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  Check,
  Globe,
  Layers,
  Palette,
  Plus,
  Sparkles,
  Trash2,
  Type,
} from 'lucide-react';
import {
  ACCENT_SWATCHES,
  CustomThemePreset,
  DEFAULT_THEME,
  ProjectColorSyncMode,
  THEME_PRESETS,
  TaskColorMode,
  WidgetInstanceConfig,
  WidgetThemeConfig,
  formatThemePresetSummary,
  getWidgetDisplayLabel,
} from '../../types/widget';
import { normalizeHexColor } from '../../types/vikunja';
import { FontFamilySelector } from './FontFamilySelector';

interface AppearanceModalProps {
  globalTheme: WidgetThemeConfig;
  targetWidgetId?: string | null;
  widgets?: WidgetInstanceConfig[];
  customPresets?: CustomThemePreset[];
  projectColors?: Record<string, string>;
  unifiedProjectColors?: Record<string, string>;
  projectColorSyncMode?: ProjectColorSyncMode;
  onResetProjectColors?: () => void;
  onResetUnifiedProjectColors?: () => void;
  onGoToGeneralSettings?: () => void;
  onPreviewGlobalTheme: (theme: WidgetThemeConfig) => void;
  onUpdateGlobalTheme: (theme: WidgetThemeConfig) => void;
  onPreviewWidget?: (widget: WidgetInstanceConfig) => void;
  onUpdateWidget?: (widget: WidgetInstanceConfig) => void;
}

const BADGE_SWATCHES = ['#F8FAFC', '#FCD34D', '#86EFAC', '#93C5FD', '#FDA4AF', '#E9D5FF'];

export const AppearanceModal: React.FC<AppearanceModalProps> = ({
  globalTheme,
  targetWidgetId = null,
  widgets = [],
  customPresets = [],
  projectColors = {},
  unifiedProjectColors = {},
  projectColorSyncMode = 'one_way',
  onResetProjectColors,
  onResetUnifiedProjectColors,
  onGoToGeneralSettings,
  onPreviewGlobalTheme,
  onUpdateGlobalTheme,
  onPreviewWidget,
  onUpdateWidget,
}) => {
  const [scope, setScope] = useState<'global' | string>('global');
  const lastSyncedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (widgets.length === 0) return;
    const syncKey = targetWidgetId ?? '__none__';
    if (lastSyncedKeyRef.current === syncKey) return;
    lastSyncedKeyRef.current = syncKey;
    const targetW = targetWidgetId ? widgets.find((w) => w.id === targetWidgetId) : null;
    setScope(targetW && !targetW.useGlobalTheme ? targetW.id : 'global');
  }, [targetWidgetId, widgets]);

  useEffect(() => {
    if (scope !== 'global' && !widgets.some((w) => w.id === scope)) {
      setScope('global');
    }
  }, [scope, widgets]);

  const selectedWidget =
    scope !== 'global' ? widgets.find((w) => w.id === scope) || null : null;
  const isCustomForWidget = Boolean(selectedWidget && !selectedWidget.useGlobalTheme);
  const activeWidget = isCustomForWidget ? selectedWidget : null;
  const externalRaw: WidgetThemeConfig =
    isCustomForWidget && activeWidget?.customTheme
      ? { ...DEFAULT_THEME, ...globalTheme, ...activeWidget.customTheme }
      : { ...DEFAULT_THEME, ...globalTheme };
  const externalTheme: WidgetThemeConfig = {
    ...DEFAULT_THEME,
    ...externalRaw,
    blurIntensity: externalRaw.blurIntensity ?? DEFAULT_THEME.blurIntensity,
  };

  const [localTheme, setLocalTheme] = useState<WidgetThemeConfig>(externalTheme);
  const pointerDownRef = useRef(false);
  const isDraggingRef = useRef(false);
  const rafRef = useRef<number | null>(null);
  const latestDraftRef = useRef<WidgetThemeConfig>(externalTheme);
  const commitTimerRef = useRef<number | null>(null);
  const [newPresetName, setNewPresetName] = useState('');

  useEffect(() => {
    if (!isDraggingRef.current && !pointerDownRef.current) {
      setLocalTheme(externalTheme);
      latestDraftRef.current = externalTheme;
    }
  }, [
    externalTheme.tintColor,
    externalTheme.tintOpacity,
    externalTheme.textColor,
    externalTheme.textShadow,
    externalTheme.gridLineOpacity,
    externalTheme.accentColor,
    externalTheme.taskBarOpacity,
    externalTheme.fontScale,
    externalTheme.blurIntensity,
    externalTheme.dateFontSize,
    externalTheme.taskFontSize,
    externalTheme.defaultTaskColor,
    externalTheme.taskColorMode,
    externalTheme.restBadgeColor,
    externalTheme.workBadgeColor,
    externalTheme.taskTextOpacity,
    externalTheme.taskTextColor,
    externalTheme.calendarFontFamily,
    externalTheme.taskFontFamily,
    isCustomForWidget,
    activeWidget?.id,
    scope,
  ]);

  const dispatchPreview = (next: WidgetThemeConfig) => {
    if (isCustomForWidget && activeWidget && onPreviewWidget) {
      onPreviewWidget({ ...activeWidget, customTheme: next });
    } else {
      onPreviewGlobalTheme(next);
    }
  };

  const dispatchPersist = (next: WidgetThemeConfig) => {
    if (isCustomForWidget && activeWidget && onUpdateWidget) {
      onUpdateWidget({ ...activeWidget, customTheme: next });
    } else {
      onUpdateGlobalTheme(next);
    }
  };

  const dispatchPersistRef = useRef(dispatchPersist);
  dispatchPersistRef.current = dispatchPersist;

  useEffect(() => {
    const onGlobalRelease = () => {
      if (!pointerDownRef.current) return;
      pointerDownRef.current = false;
      if (commitTimerRef.current) {
        window.clearTimeout(commitTimerRef.current);
        commitTimerRef.current = null;
      }
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (isDraggingRef.current) {
        isDraggingRef.current = false;
        dispatchPersistRef.current(latestDraftRef.current);
      }
    };
    window.addEventListener('pointerup', onGlobalRelease);
    window.addEventListener('pointercancel', onGlobalRelease);
    window.addEventListener('blur', onGlobalRelease);
    return () => {
      window.removeEventListener('pointerup', onGlobalRelease);
      window.removeEventListener('pointercancel', onGlobalRelease);
      window.removeEventListener('blur', onGlobalRelease);
    };
  }, []);

  const switchScope = (nextScope: string) => {
    pointerDownRef.current = false;
    if (commitTimerRef.current) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (isDraggingRef.current) {
      isDraggingRef.current = false;
      dispatchPersist(latestDraftRef.current);
    }
    setScope(nextScope);
  };

  const commitImmediate = (patch: Partial<WidgetThemeConfig>) => {
    const next = { ...localTheme, ...patch };
    latestDraftRef.current = next;
    setLocalTheme(next);
    dispatchPersist(next);
  };

  const handleSliderPointerDown = () => {
    pointerDownRef.current = true;
    isDraggingRef.current = true;
    if (commitTimerRef.current) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
  };

  const handleSliderInput = (patch: Partial<WidgetThemeConfig>) => {
    isDraggingRef.current = true;
    const next = { ...latestDraftRef.current, ...patch };
    latestDraftRef.current = next;
    setLocalTheme(next);

    if (rafRef.current === null) {
      rafRef.current = window.requestAnimationFrame(() => {
        rafRef.current = null;
        dispatchPreview(latestDraftRef.current);
      });
    }

    if (commitTimerRef.current) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    if (!pointerDownRef.current) {
      commitTimerRef.current = window.setTimeout(() => {
        commitTimerRef.current = null;
        isDraggingRef.current = false;
        dispatchPersistRef.current(latestDraftRef.current);
      }, 260);
    }
  };

  const handleSliderRelease = () => {
    pointerDownRef.current = false;
    if (commitTimerRef.current) {
      window.clearTimeout(commitTimerRef.current);
      commitTimerRef.current = null;
    }
    if (isDraggingRef.current) {
      isDraggingRef.current = false;
      dispatchPersistRef.current(latestDraftRef.current);
    }
  };

  const handleSaveCustomPreset = () => {
    const name = newPresetName.trim();
    if (!name) return;
    const preset: CustomThemePreset = {
      id: `custom-${Date.now()}`,
      name,
      theme: localTheme,
    };
    invoke('save_custom_theme_preset', { preset })
      .then(() => setNewPresetName(''))
      .catch(console.error);
  };

  const handleDeleteCustomPreset = (presetId: string) => {
    invoke('delete_custom_theme_preset', { presetId }).catch(console.error);
  };

  const isSameTheme = (a: WidgetThemeConfig, b: WidgetThemeConfig) =>
    a.tintColor.toLowerCase() === b.tintColor.toLowerCase() &&
    a.tintOpacity === b.tintOpacity &&
    a.blurIntensity === b.blurIntensity &&
    a.accentColor.toLowerCase() === b.accentColor.toLowerCase() &&
    (a.defaultTaskColor || a.accentColor).toLowerCase() ===
      (b.defaultTaskColor || b.accentColor).toLowerCase();

  const renderThemeCards = () => (
    <>
      {/* 1. 预设主题与自定义主题列表 */}
      <div className="space-y-2 rounded-lg border border-white/10 bg-white/5 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
            <Sparkles className="h-3.5 w-3.5 accent-text" />
            主题预设
          </div>
          <span className="text-[10px] text-slate-400">
            {THEME_PRESETS.length + customPresets.length} 套
          </span>
        </div>

        <div className="widget-scroll max-h-44 space-y-1.5 overflow-y-auto pr-1">
          {customPresets.map((cp) => {
            const active = isSameTheme(localTheme, cp.theme);
            return (
              <div
                key={cp.id}
                onClick={() => commitImmediate({ ...DEFAULT_THEME, ...cp.theme })}
                className={`flex cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-2 transition ${
                  active
                    ? 'accent-soft-active'
                    : 'border-white/10 bg-white/5 hover:bg-white/10'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-white/25"
                    style={{ backgroundColor: cp.theme.tintColor }}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: cp.theme.accentColor }}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 text-[11px] font-medium">
                      <span className="truncate">{cp.name}</span>
                      <span className="rounded bg-white/15 px-1 py-0.2 text-[9px] text-slate-200">
                        自定义
                      </span>
                    </div>
                    <div className="truncate text-[10px] text-slate-400">
                      {formatThemePresetSummary(cp.theme)}
                    </div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {active && <Check className="h-3.5 w-3.5 accent-text" />}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleDeleteCustomPreset(cp.id);
                    }}
                    className="rounded p-1 text-rose-300 hover:bg-rose-500/20"
                    title="删除自定义主题"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}

          {THEME_PRESETS.map((preset) => {
            const active = isSameTheme(localTheme, preset.theme);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() =>
                  commitImmediate({
                    ...preset.theme,
                    taskColorMode: localTheme.taskColorMode || 'project',
                  })
                }
                className={`flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition ${
                  active
                    ? 'accent-soft-active'
                    : 'border-white/10 bg-white/5 hover:bg-white/10'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <div
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-white/25"
                    style={{ backgroundColor: preset.theme.tintColor }}
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: preset.theme.accentColor }}
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="truncate text-[11px] font-medium">{preset.name}</div>
                    <div className="truncate text-[10px] text-slate-400">
                      {formatThemePresetSummary(preset.theme)}
                    </div>
                  </div>
                </div>
                {active && <Check className="h-3.5 w-3.5 shrink-0 accent-text" />}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5 pt-1">
          <input
            type="text"
            value={newPresetName}
            onChange={(e) => setNewPresetName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleSaveCustomPreset();
              }
            }}
            placeholder="输入主题名称"
            className="flex-1 rounded-md border border-white/15 bg-slate-900/80 px-2.5 py-1 text-[11px] text-white outline-none focus:border-white/40"
          />
          <button
            type="button"
            onClick={handleSaveCustomPreset}
            className="accent-solid-btn flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold"
          >
            <Plus className="h-3 w-3" /> 保存
          </button>
        </div>
      </div>

      {/* 2. 主题强调色 */}
      <div className="space-y-2 rounded-lg border border-white/10 bg-white/5 p-3">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-slate-200">主题色</span>
          <span className="font-mono text-[10px] text-slate-300">
            {localTheme.accentColor.toUpperCase()}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {ACCENT_SWATCHES.map((sw) => {
            const active = localTheme.accentColor.toLowerCase() === sw.hex.toLowerCase();
            return (
              <button
                key={sw.hex}
                type="button"
                onClick={() => commitImmediate({ accentColor: sw.hex })}
                title={sw.label}
                style={{ backgroundColor: sw.hex }}
                className={`h-5 w-5 rounded-full border transition ${
                  active ? 'scale-110 border-white ring-2 ring-white/50' : 'border-white/30'
                }`}
              />
            );
          })}
          <label className="ml-auto flex cursor-pointer items-center gap-1.5 rounded border border-white/15 bg-white/5 px-2 py-0.5 text-[10.5px]">
            <input
              type="color"
              value={localTheme.accentColor}
              onChange={(e) => commitImmediate({ accentColor: e.target.value })}
              className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
            />
            自定义
          </label>
        </div>
      </div>

      {/* 3. 窗口背景 */}
      <div className="space-y-3 rounded-lg border border-white/10 bg-white/5 p-3">
        <div className="text-[11px] font-medium text-slate-200">窗口背景</div>

        <div className="grid grid-cols-2 gap-2.5">
          <label className="flex items-center justify-between rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5">
            <span className="text-[11px] text-slate-300">背景底色</span>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] text-slate-300">
                {localTheme.tintColor.toUpperCase()}
              </span>
              <input
                type="color"
                value={localTheme.tintColor}
                onChange={(e) => commitImmediate({ tintColor: e.target.value })}
                className="h-5 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
              />
            </div>
          </label>

          <label className="flex items-center justify-between rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5">
            <span className="text-[11px] text-slate-300">文字颜色</span>
            <div className="flex items-center gap-2">
              <span className="font-mono text-[10px] text-slate-300">
                {localTheme.textColor.toUpperCase()}
              </span>
              <input
                type="color"
                value={localTheme.textColor}
                onChange={(e) => commitImmediate({ textColor: e.target.value })}
                className="h-5 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
              />
            </div>
          </label>
        </div>

        <div>
          <div className="mb-1 flex justify-between text-[11px]">
            <span>背景不透明度</span>
            <span className="font-mono text-slate-300">{localTheme.tintOpacity}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={localTheme.tintOpacity}
            onPointerDown={handleSliderPointerDown}
            onChange={(e) => handleSliderInput({ tintOpacity: Number(e.target.value) })}
            onPointerUp={handleSliderRelease}
            onPointerCancel={handleSliderRelease}
            onKeyUp={handleSliderRelease}
            className="w-full cursor-pointer"
          />
        </div>

        <div>
          <div className="mb-1 flex justify-between text-[11px]">
            <span>背景模糊度</span>
            <span className="font-mono text-slate-300">{localTheme.blurIntensity}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={localTheme.blurIntensity}
            onPointerDown={handleSliderPointerDown}
            onChange={(e) => handleSliderInput({ blurIntensity: Number(e.target.value) })}
            onPointerUp={handleSliderRelease}
            onPointerCancel={handleSliderRelease}
            onKeyUp={handleSliderRelease}
            className="w-full cursor-pointer"
          />
        </div>

        <div>
          <div className="mb-1 flex justify-between text-[11px]">
            <span>网格线不透明度</span>
            <span className="font-mono text-slate-300">{localTheme.gridLineOpacity}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={localTheme.gridLineOpacity}
            onPointerDown={handleSliderPointerDown}
            onChange={(e) => handleSliderInput({ gridLineOpacity: Number(e.target.value) })}
            onPointerUp={handleSliderRelease}
            onPointerCancel={handleSliderRelease}
            onKeyUp={handleSliderRelease}
            className="w-full cursor-pointer"
          />
        </div>

        <label className="flex cursor-pointer items-center justify-between rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5">
          <span className="text-[11px]">文字阴影</span>
          <input
            type="checkbox"
            checked={localTheme.textShadow}
            onChange={(e) => commitImmediate({ textShadow: e.target.checked })}
            className="h-4 w-4 cursor-pointer"
          />
        </label>
      </div>

      {/* 4. 待办横条样式 */}
      {(() => {
        const activeTaskColorMode: TaskColorMode =
          localTheme.taskColorMode === 'unified' ? 'unified' : 'project';
        const isTwoWayProjectSync =
          activeTaskColorMode === 'project' && projectColorSyncMode === 'two_way';
        const scopedColorMap = isTwoWayProjectSync
          ? {}
          : activeTaskColorMode === 'unified'
            ? isCustomForWidget && activeWidget
              ? activeWidget.customUnifiedProjectColors || {}
              : unifiedProjectColors
            : isCustomForWidget && activeWidget
              ? activeWidget.customProjectColors || {}
              : projectColors;
        const scopedCustomColorCount = Object.values(scopedColorMap).filter((v) =>
          Boolean(normalizeHexColor(v)),
        ).length;
        const canResetScopedColors =
          scopedCustomColorCount > 0 &&
          !isTwoWayProjectSync &&
          (isCustomForWidget && activeWidget
            ? Boolean(onUpdateWidget)
            : activeTaskColorMode === 'unified'
              ? Boolean(onResetUnifiedProjectColors)
              : Boolean(onResetProjectColors));
        const handleResetScopedProjectColors = () => {
          if (isCustomForWidget && activeWidget && onUpdateWidget) {
            if (activeTaskColorMode === 'unified') {
              onUpdateWidget({ ...activeWidget, customUnifiedProjectColors: {} });
            } else {
              onUpdateWidget({ ...activeWidget, customProjectColors: {} });
            }
          } else if (activeTaskColorMode === 'unified') {
            onResetUnifiedProjectColors?.();
          } else {
            onResetProjectColors?.();
          }
        };

        return (
          <div className="space-y-2.5 rounded-lg border border-white/10 bg-white/5 p-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-slate-200">
                <Palette className="h-3.5 w-3.5 accent-text" />
                待办横条样式
              </div>
              <div className="grid grid-cols-2 gap-1 rounded-md bg-white/5 p-0.5">
                <button
                  type="button"
                  title="按各项目配色显示待办横条，未配色项目使用下方兜底色"
                  onClick={() => commitImmediate({ taskColorMode: 'project' })}
                  className={`rounded border px-2 py-0.5 text-[10.5px] transition ${
                    activeTaskColorMode === 'project'
                      ? 'accent-soft-active font-medium'
                      : 'border-transparent text-slate-400 hover:text-white'
                  }`}
                >
                  使用项目配色
                </button>
                <button
                  type="button"
                  title="统一配色仅影响本地显示，不会修改服务端项目配色"
                  onClick={() => commitImmediate({ taskColorMode: 'unified' })}
                  className={`rounded border px-2 py-0.5 text-[10.5px] transition ${
                    activeTaskColorMode === 'unified'
                      ? 'accent-soft-active font-medium'
                      : 'border-transparent text-slate-400 hover:text-white'
                  }`}
                >
                  使用统一配色
                </button>
              </div>
            </div>

            <div className="space-y-2 rounded-md border border-white/10 bg-white/5 p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-300">
                  {activeTaskColorMode === 'project' ? '未配色项目的兜底色' : '统一横条颜色'}
                </span>
                <div className="flex items-center gap-2">
                  {canResetScopedColors && (
                    <button
                      type="button"
                      onClick={handleResetScopedProjectColors}
                      className="text-[10px] text-rose-300 hover:text-rose-200"
                      title={
                        activeTaskColorMode === 'project'
                          ? '清除当前作用域内的本地项目覆盖色，恢复 Vikunja 项目原色或兜底色'
                          : '清除当前作用域内的本地项目覆盖色，统一跟随此处横条颜色'
                      }
                    >
                      清除项目独立色 ({scopedCustomColorCount})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => commitImmediate({ defaultTaskColor: localTheme.accentColor })}
                    className="text-[10px] text-slate-400 hover:text-white"
                  >
                    跟随主题色
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {ACCENT_SWATCHES.map((sw) => {
                  const active =
                    (localTheme.defaultTaskColor || '').toLowerCase() === sw.hex.toLowerCase();
                  return (
                    <button
                      key={sw.hex}
                      type="button"
                      onClick={() => commitImmediate({ defaultTaskColor: sw.hex })}
                      title={sw.label}
                      style={{ backgroundColor: sw.hex }}
                      className={`h-4 w-4 rounded-full border transition ${
                        active ? 'scale-110 border-white ring-2 ring-white/50' : 'border-white/30'
                      }`}
                    />
                  );
                })}
                <label className="ml-auto flex cursor-pointer items-center gap-1.5 rounded border border-white/15 bg-white/5 px-2 py-0.5 text-[10.5px]">
                  <input
                    type="color"
                    value={localTheme.defaultTaskColor || DEFAULT_THEME.defaultTaskColor}
                    onChange={(e) => commitImmediate({ defaultTaskColor: e.target.value })}
                    className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                  />
                  {localTheme.defaultTaskColor.toUpperCase()}
                </label>
              </div>

              {activeTaskColorMode === 'project' ? (
                <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-1.5 text-[10px] text-slate-400">
                  <span>
                    当前：项目配色{projectColorSyncMode === 'two_way' ? '双向' : '单向'}同步
                  </span>
                  {onGoToGeneralSettings && (
                    <button
                      type="button"
                      onClick={onGoToGeneralSettings}
                      className="accent-text hover:underline"
                    >
                      前往「常规」设置
                    </button>
                  )}
                </div>
              ) : (
                <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-1.5 text-[10px] text-slate-400">
                  <span>统一配色仅影响本地显示，不会修改服务端项目配色</span>
                </div>
              )}
            </div>

            <div>
              <div className="mb-1 flex justify-between text-[11px]">
                <span>横条背景不透明度</span>
                <span className="font-mono text-slate-300">{localTheme.taskBarOpacity}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={localTheme.taskBarOpacity}
                onPointerDown={handleSliderPointerDown}
                onChange={(e) => handleSliderInput({ taskBarOpacity: Number(e.target.value) })}
                onPointerUp={handleSliderRelease}
                onPointerCancel={handleSliderRelease}
                onKeyUp={handleSliderRelease}
                className="w-full cursor-pointer"
              />
            </div>

            <div>
              <div className="mb-1 flex justify-between text-[11px]">
                <span>横条文字不透明度</span>
                <span className="font-mono text-slate-300">
                  {localTheme.taskTextOpacity ?? 100}%
                </span>
              </div>
              <input
                type="range"
                min={20}
                max={100}
                value={localTheme.taskTextOpacity ?? 100}
                onPointerDown={handleSliderPointerDown}
                onChange={(e) => handleSliderInput({ taskTextOpacity: Number(e.target.value) })}
                onPointerUp={handleSliderRelease}
                onPointerCancel={handleSliderRelease}
                onKeyUp={handleSliderRelease}
                className="w-full cursor-pointer"
              />
            </div>

            <div className="flex items-center justify-between rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5">
              <span className="text-[11px] text-slate-300">横条文字颜色</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => commitImmediate({ taskTextColor: '' })}
                  className={`rounded border px-2 py-0.5 text-[10.5px] transition ${
                    !localTheme.taskTextColor
                      ? 'accent-soft-active font-medium'
                      : 'border-white/15 bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  自动
                </button>
                <label className="flex cursor-pointer items-center gap-1 rounded border border-white/15 bg-white/5 px-1.5 py-0.5 text-[10.5px]">
                  <input
                    type="color"
                    value={localTheme.taskTextColor || '#FFFFFF'}
                    onChange={(e) => commitImmediate({ taskTextColor: e.target.value })}
                    className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                  />
                  <span>{localTheme.taskTextColor ? localTheme.taskTextColor.toUpperCase() : '自选'}</span>
                </label>
              </div>
            </div>
          </div>
        );
      })()}

      {/* 5. 字体与字号 */}
      <div className="space-y-2.5 rounded-lg border border-white/10 bg-white/5 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
            <Type className="h-3.5 w-3.5 accent-text" />
            字体与字号
          </div>
          <button
            type="button"
            onClick={() =>
              commitImmediate({
                fontScale: 100,
                dateFontSize: 12,
                taskFontSize: 11,
                calendarFontFamily: '',
                taskFontFamily: '',
              })
            }
            className="text-[10px] text-slate-400 hover:text-white"
          >
            恢复默认
          </button>
        </div>

        <div className="space-y-2">
          <FontFamilySelector
            label="日历主字体"
            value={localTheme.calendarFontFamily || ''}
            emptyLabel="系统默认"
            onChange={(next) => commitImmediate({ calendarFontFamily: next })}
          />
          <FontFamilySelector
            label="待办条字体"
            value={localTheme.taskFontFamily || ''}
            emptyLabel="跟随日历主字体"
            onChange={(next) => commitImmediate({ taskFontFamily: next })}
          />
        </div>

        <div>
          <div className="mb-1 flex justify-between text-[11px]">
            <span>界面字号缩放</span>
            <span className="font-mono text-slate-300">{localTheme.fontScale}%</span>
          </div>
          <input
            type="range"
            min={85}
            max={130}
            step={1}
            value={localTheme.fontScale}
            onPointerDown={handleSliderPointerDown}
            onChange={(e) => handleSliderInput({ fontScale: Number(e.target.value) })}
            onPointerUp={handleSliderRelease}
            onPointerCancel={handleSliderRelease}
            onKeyUp={handleSliderRelease}
            className="w-full cursor-pointer"
          />
        </div>

        <div>
          <div className="mb-1 flex justify-between text-[11px]">
            <span>日期与农历字号</span>
            <span className="font-mono text-slate-300">{localTheme.dateFontSize} px</span>
          </div>
          <input
            type="range"
            min={9}
            max={18}
            step={1}
            value={localTheme.dateFontSize}
            onPointerDown={handleSliderPointerDown}
            onChange={(e) => handleSliderInput({ dateFontSize: Number(e.target.value) })}
            onPointerUp={handleSliderRelease}
            onPointerCancel={handleSliderRelease}
            onKeyUp={handleSliderRelease}
            className="w-full cursor-pointer"
          />
        </div>

        <div>
          <div className="mb-1 flex justify-between text-[11px]">
            <span>待办事项字号</span>
            <span className="font-mono text-slate-300">{localTheme.taskFontSize} px</span>
          </div>
          <input
            type="range"
            min={9}
            max={16}
            step={1}
            value={localTheme.taskFontSize}
            onPointerDown={handleSliderPointerDown}
            onChange={(e) => handleSliderInput({ taskFontSize: Number(e.target.value) })}
            onPointerUp={handleSliderRelease}
            onPointerCancel={handleSliderRelease}
            onKeyUp={handleSliderRelease}
            className="w-full cursor-pointer"
          />
        </div>
      </div>

        {/* 6. 休 / 班 标签颜色 */}
        <div className="space-y-2 rounded-lg border border-white/10 bg-white/5 p-3">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium text-slate-200">休 / 班 标签颜色</span>
            <button
              type="button"
              onClick={() =>
                commitImmediate({
                  restBadgeColor: DEFAULT_THEME.restBadgeColor,
                  workBadgeColor: DEFAULT_THEME.workBadgeColor,
                })
              }
              className="text-[10px] text-slate-400 hover:text-white"
            >
              恢复默认
            </button>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div className="space-y-1.5 rounded-md border border-white/10 bg-white/5 p-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[11px]">
                  <span
                    className="inline-flex h-4 w-4 items-center justify-center rounded-[2px] text-[9px] font-bold text-slate-900"
                    style={{ backgroundColor: localTheme.restBadgeColor }}
                  >
                    休
                  </span>
                  休 标签
                </span>
                <input
                  type="color"
                  value={localTheme.restBadgeColor}
                  onChange={(e) => commitImmediate({ restBadgeColor: e.target.value })}
                  className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0"
                />
              </div>
              <div className="flex gap-1">
                {BADGE_SWATCHES.map((hex) => (
                  <button
                    key={`rest-${hex}`}
                    type="button"
                    onClick={() => commitImmediate({ restBadgeColor: hex })}
                    style={{ backgroundColor: hex }}
                    className={`h-3.5 w-3.5 rounded-sm border ${
                      localTheme.restBadgeColor.toLowerCase() === hex.toLowerCase()
                        ? 'scale-110 border-white'
                        : 'border-white/30'
                    }`}
                  />
                ))}
              </div>
            </div>

            <div className="space-y-1.5 rounded-md border border-white/10 bg-white/5 p-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-[11px]">
                  <span
                    className="inline-flex h-4 w-4 items-center justify-center rounded-[2px] text-[9px] font-bold text-slate-900"
                    style={{ backgroundColor: localTheme.workBadgeColor }}
                  >
                    班
                  </span>
                  班 标签
                </span>
                <input
                  type="color"
                  value={localTheme.workBadgeColor}
                  onChange={(e) => commitImmediate({ workBadgeColor: e.target.value })}
                  className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0"
                />
              </div>
              <div className="flex gap-1">
                {BADGE_SWATCHES.map((hex) => (
                  <button
                    key={`work-${hex}`}
                    type="button"
                    onClick={() => commitImmediate({ workBadgeColor: hex })}
                    style={{ backgroundColor: hex }}
                    className={`h-3.5 w-3.5 rounded-sm border ${
                      localTheme.workBadgeColor.toLowerCase() === hex.toLowerCase()
                        ? 'scale-110 border-white'
                        : 'border-white/30'
                    }`}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>
    </>
  );

  return (
    <div className="space-y-4 text-xs text-slate-100 select-none">
      {/* 顶部作用域切换栏 */}
      <div className="space-y-2 rounded-lg border border-white/10 bg-white/5 p-2.5">
        <div className="flex items-center justify-between text-[11px] font-medium text-slate-200">
          <div className="flex items-center gap-1.5">
            {scope === 'global' ? (
              <Globe className="h-3.5 w-3.5 accent-text" />
            ) : (
              <Layers className="h-3.5 w-3.5 accent-text" />
            )}
            <span>{scope === 'global' ? '全局默认设置' : `${selectedWidget ? getWidgetDisplayLabel(selectedWidget, widgets) : ''} · 单独设置`}</span>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => switchScope('global')}
            className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] transition ${
              scope === 'global'
                ? 'accent-soft-active font-medium'
                : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Globe className="h-3 w-3" />
            <span>全局默认</span>
          </button>
          {widgets.map((w) => {
            const active = scope === w.id;
            const hasCustom = !w.useGlobalTheme;
            return (
              <button
                key={w.id}
                type="button"
                onClick={() => switchScope(w.id)}
                className={`flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] transition ${
                  active
                    ? 'accent-soft-active font-medium'
                    : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
                }`}
              >
                <span>{getWidgetDisplayLabel(w, widgets)}</span>
                {hasCustom && (
                  <span
                    className="h-1.5 w-1.5 rounded-full"
                    style={{ backgroundColor: 'var(--widget-accent)' }}
                    title="已启用独立外观"
                  />
                )}
              </button>
            );
          })}
        </div>
      </div>

      {selectedWidget ? (
        <>
          {onUpdateWidget && (
            <div className="space-y-2 rounded-lg border border-white/10 bg-white/5 p-3">
              <div className="text-[11px] font-medium text-slate-200">
                {getWidgetDisplayLabel(selectedWidget, widgets)} · 外观作用域
              </div>
              <label className="flex cursor-pointer items-center justify-between rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5">
                <span className="text-[11px]">使用独立外观</span>
                <input
                  type="checkbox"
                  checked={!selectedWidget.useGlobalTheme}
                  onChange={(e) =>
                    onUpdateWidget({
                      ...selectedWidget,
                      useGlobalTheme: !e.target.checked,
                      customTheme: e.target.checked
                        ? { ...DEFAULT_THEME, ...globalTheme }
                        : null,
                      customProjectColors: e.target.checked ? { ...projectColors } : null,
                      customUnifiedProjectColors: e.target.checked
                        ? { ...unifiedProjectColors }
                        : null,
                    })
                  }
                  className="h-4 w-4 cursor-pointer"
                />
              </label>
            </div>
          )}

          {selectedWidget.useGlobalTheme ? (
            <div className="space-y-3 rounded-lg border border-white/10 bg-white/5 p-4 text-center">
              <div className="text-[11.5px] text-slate-200">
                当前跟随「全局默认」外观设置
              </div>
              <div className="flex items-center justify-center gap-2">
                {onUpdateWidget && (
                  <button
                    type="button"
                    onClick={() =>
                      onUpdateWidget({
                        ...selectedWidget,
                        useGlobalTheme: false,
                        customTheme: { ...DEFAULT_THEME, ...globalTheme },
                        customProjectColors: { ...projectColors },
                        customUnifiedProjectColors: { ...unifiedProjectColors },
                      })
                    }
                    className="accent-solid-btn rounded-md px-3 py-1.5 text-[11px] font-semibold"
                  >
                    开启独立外观
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => switchScope('global')}
                  className="rounded-md border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] text-slate-200 hover:bg-white/10"
                >
                  编辑全局默认
                </button>
              </div>
            </div>
          ) : (
            renderThemeCards()
          )}
        </>
      ) : (
        renderThemeCards()
      )}
    </div>
  );
};
