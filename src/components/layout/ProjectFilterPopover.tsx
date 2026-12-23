import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Check, FolderKanban, RotateCcw, X } from 'lucide-react';
import { VikunjaProject, normalizeHexColor } from '../../types/vikunja';
import { ProjectColorSyncMode, TaskColorMode, WidgetInstanceConfig } from '../../types/widget';
import { resolveProjectColor } from '../../utils/calendarGrid';
import { CustomSelect } from '../common/CustomSelect';

const PROJECT_COLOR_SWATCHES = [
  '#F4C2D7',
  '#7DD3FC',
  '#6EE7B7',
  '#FBBF24',
  '#C4B5FD',
  '#FDA4AF',
  '#BEF264',
  '#FB923C',
  '#60A5FA',
  '#34D399',
];

interface ProjectFilterPopoverProps {
  standaloneWindow?: boolean;
  projects: VikunjaProject[];
  projectColors?: Record<string, string>;
  defaultTaskColor?: string;
  taskColorMode?: TaskColorMode;
  projectColorSyncMode?: ProjectColorSyncMode;
  widget: WidgetInstanceConfig;
  weatherGlobalEnabled?: boolean;
  quickAddOpenDetails?: boolean;
  taskFontSize?: number;
  onUpdateProjectColors?: (next: Record<string, string>) => void;
  onUpdateServerProjectColor?: (projectId: number, hex: string) => Promise<unknown>;
  onToggleQuickAddOpenDetails?: (enabled: boolean) => void;
  onEnsureWeatherFetch?: () => void;
  onPreviewWidget?: (next: WidgetInstanceConfig) => void;
  onUpdateWidget: (next: WidgetInstanceConfig) => void;
  onClose: () => void;
}

interface TreeProjectNode {
  project: VikunjaProject;
  depth: number;
}

function buildProjectTree(projects: VikunjaProject[]): TreeProjectNode[] {
  const active = projects.filter((p) => !p.is_archived);
  const byParent = new Map<number, VikunjaProject[]>();
  const idSet = new Set(active.map((p) => p.id));

  for (const p of active) {
    const parentId =
      p.parent_project_id && idSet.has(p.parent_project_id) ? p.parent_project_id : 0;
    const list = byParent.get(parentId) || [];
    list.push(p);
    byParent.set(parentId, list);
  }

  const out: TreeProjectNode[] = [];
  const visit = (parentId: number, depth: number) => {
    const children = (byParent.get(parentId) || []).sort(
      (a, b) => (a.position ?? 0) - (b.position ?? 0) || a.id - b.id,
    );
    for (const child of children) {
      out.push({ project: child, depth });
      visit(child.id, depth + 1);
    }
  };
  visit(0, 0);
  return out;
}

export const ProjectFilterPopover: React.FC<ProjectFilterPopoverProps> = ({
  standaloneWindow = false,
  projects,
  projectColors = {},
  defaultTaskColor,
  taskColorMode = 'project',
  projectColorSyncMode = 'one_way',
  widget,
  weatherGlobalEnabled = true,
  quickAddOpenDetails = false,
  taskFontSize = 12,
  onUpdateProjectColors,
  onUpdateServerProjectColor,
  onToggleQuickAddOpenDetails,
  onEnsureWeatherFetch,
  onPreviewWidget,
  onUpdateWidget,
  onClose,
}) => {
  const tree = useMemo(() => buildProjectTree(projects), [projects]);
  const [editingColorProjectId, setEditingColorProjectId] = useState<number | null>(null);
  const [pendingServerColors, setPendingServerColors] = useState<Record<number, string>>({});
  const [syncError, setSyncError] = useState<string | null>(null);
  const serverColorTimersRef = useRef<Record<number, number>>({});
  const isTwoWaySync = taskColorMode === 'project' && projectColorSyncMode === 'two_way';
  const externalBarHeight = widget.taskBarHeight ?? null;
  const [localBarHeight, setLocalBarHeight] = useState<number | null>(externalBarHeight);
  const pointerDownRef = useRef(false);
  const latestHeightRef = useRef<number | null>(externalBarHeight);
  const rafRef = useRef<number | null>(null);
  const widgetRef = useRef(widget);
  const onUpdateRef = useRef(onUpdateWidget);
  const onPreviewRef = useRef(onPreviewWidget);
  widgetRef.current = widget;
  onUpdateRef.current = onUpdateWidget;
  onPreviewRef.current = onPreviewWidget;

  useEffect(() => {
    if (!pointerDownRef.current) {
      setLocalBarHeight(externalBarHeight);
      latestHeightRef.current = externalBarHeight;
    }
  }, [externalBarHeight, widget.id]);

  useEffect(() => {
    const finishDrag = () => {
      if (!pointerDownRef.current) return;
      pointerDownRef.current = false;
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      const h = latestHeightRef.current;
      if (h !== null) {
        onUpdateRef.current({ ...widgetRef.current, taskBarHeight: h });
      }
    };
    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    window.addEventListener('blur', finishDrag);
    return () => {
      window.removeEventListener('pointerup', finishDrag);
      window.removeEventListener('pointercancel', finishDrag);
      window.removeEventListener('blur', finishDrag);
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      for (const timer of Object.values(serverColorTimersRef.current)) {
        window.clearTimeout(timer);
      }
      serverColorTimersRef.current = {};
    };
  }, []);

  const [minH, maxH, autoHeight] = useMemo(() => {
    const baseFont = taskFontSize || 12;
    if (widget.viewMode === 'week') {
      return [14, 60, 33];
    }
    if (widget.viewMode === 'today') {
      return [22, 64, Math.max(36, baseFont + 31)];
    }
    return [12, 36, Math.max(12, baseFont + 3)];
  }, [widget.viewMode, taskFontSize]);

  const clampedSliderVal = Math.max(
    minH,
    Math.min(maxH, Math.round(localBarHeight ?? autoHeight)),
  );

  const customColorCount = Object.values(projectColors).filter((v) =>
    Boolean(normalizeHexColor(v)),
  ).length;
  const isAll = widget.selectedProjectIds === 'ALL';
  const widgetWeatherChecked = weatherGlobalEnabled && (widget.showWeather ?? true);
  const isAutoBarHeight = widget.viewMode !== 'today' && (widget.taskBarHeightAuto ?? true);

  useEffect(() => {
    if (!standaloneWindow) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [standaloneWindow, onClose]);

  const toggleProject = (projectId: number) => {
    if (isAll) {
      const allIds = tree.map((n) => n.project.id).filter((id) => id !== projectId);
      onUpdateWidget({ ...widget, selectedProjectIds: allIds });
      return;
    }
    const current = widget.selectedProjectIds as number[];
    const exists = current.includes(projectId);
    const next = exists ? current.filter((id) => id !== projectId) : [...current, projectId];
    if (next.length >= tree.length && tree.length > 0) {
      onUpdateWidget({ ...widget, selectedProjectIds: 'ALL' });
    } else {
      onUpdateWidget({ ...widget, selectedProjectIds: next });
    }
  };

  const setProjectColor = (projectId: number, hex: string | null) => {
    if (!onUpdateProjectColors) return;
    const next = { ...projectColors };
    const key = String(projectId);
    if (!hex) {
      delete next[key];
    } else {
      next[key] = hex;
    }
    onUpdateProjectColors(next);
  };

  const commitServerColor = async (projectId: number, hex: string) => {
    const existingTimer = serverColorTimersRef.current[projectId];
    if (existingTimer) {
      window.clearTimeout(existingTimer);
      delete serverColorTimersRef.current[projectId];
    }
    if (!onUpdateServerProjectColor) return;
    setSyncError(null);
    try {
      await onUpdateServerProjectColor(projectId, hex);
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : '同步失败');
    } finally {
      setPendingServerColors((prev) => {
        if (!(projectId in prev)) return prev;
        const next = { ...prev };
        delete next[projectId];
        return next;
      });
    }
  };

  const scheduleServerColor = (projectId: number, hex: string) => {
    setPendingServerColors((prev) => ({ ...prev, [projectId]: hex }));
    const existingTimer = serverColorTimersRef.current[projectId];
    if (existingTimer) {
      window.clearTimeout(existingTimer);
    }
    serverColorTimersRef.current[projectId] = window.setTimeout(() => {
      delete serverColorTimersRef.current[projectId];
      commitServerColor(projectId, hex).catch(() => {});
    }, 350);
  };

  return (
    <div
      className={
        standaloneWindow
          ? 'widget-glass-popover widget-glass-popover-standalone flex h-full w-full flex-col rounded-xl p-3 text-xs'
          : 'widget-glass-popover flex max-h-[82vh] w-64 flex-col rounded-xl p-3 text-xs'
      }
    >
      {/* 顶栏 */}
      <div
        onMouseDown={(e) => {
          if (!standaloneWindow || e.button !== 0) return;
          if ((e.target as HTMLElement).closest('button')) return;
          getCurrentWindow().startDragging().catch(() => {});
        }}
        className={`mb-2 flex shrink-0 items-center justify-between border-b border-white/10 pb-1.5 ${
          standaloneWindow ? 'cursor-move' : ''
        }`}
      >
        <span className="flex items-center gap-1.5 font-medium text-slate-100">
          <FolderKanban className="h-3.5 w-3.5 accent-text" />
          项目筛选与配色
        </span>
        <div className="flex items-center gap-1">
          {!isTwoWaySync && customColorCount > 0 && onUpdateProjectColors && (
            <button
              type="button"
              onClick={() => {
                onUpdateProjectColors({});
                setEditingColorProjectId(null);
              }}
              className="flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-white/10 hover:text-white"
              title={
                taskColorMode === 'unified'
                  ? '清除当前作用域项目独立配色，恢复跟随统一横条色'
                  : '清除当前作用域本地项目覆盖色，恢复 Vikunja 原色或兜底色'
              }
            >
              <RotateCcw className="h-2.5 w-2.5" />
              全部默认
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-slate-400 hover:bg-white/10 hover:text-white"
          >
            {standaloneWindow ? <X className="h-3.5 w-3.5" /> : '完成'}
          </button>
        </div>
      </div>

      {syncError && (
        <div className="mb-1.5 shrink-0 rounded border border-rose-400/30 bg-rose-500/15 px-2 py-1 text-[10.5px] text-rose-200">
          同步项目配色失败：{syncError}
        </div>
      )}

      {/* 全部项目快捷选项 */}
      <button
        type="button"
        onClick={() => onUpdateWidget({ ...widget, selectedProjectIds: isAll ? [] : 'ALL' })}
        className={`mb-1 flex w-full shrink-0 items-center justify-between rounded-md border px-2 py-1.5 text-left transition ${
          isAll ? 'accent-soft-active' : 'border-transparent hover:bg-white/10'
        }`}
      >
        <span>显示全部项目</span>
        {isAll && <Check className="h-3.5 w-3.5 accent-text" />}
      </button>

      {/* 项目列表：支持点击色点独立配置每个项目的待办条颜色 */}
      <div className="widget-scroll min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-0.5">
        {tree.length === 0 ? (
          <div className="px-2 py-3 text-center text-[11px] text-slate-400">
            暂无项目（请先登录并同步 Vikunja）
          </div>
        ) : (
          tree.map(({ project, depth }) => {
            const checked =
              isAll ||
              (Array.isArray(widget.selectedProjectIds) &&
                widget.selectedProjectIds.includes(project.id));
            const customHex = isTwoWaySync
              ? null
              : normalizeHexColor(projectColors[String(project.id)]);
            const serverHex = normalizeHexColor(project.hex_color);
            const effectiveServerHex =
              pendingServerColors[project.id] !== undefined
                ? normalizeHexColor(pendingServerColors[project.id])
                : serverHex;
            const displayColor = isTwoWaySync
              ? effectiveServerHex ||
                normalizeHexColor(defaultTaskColor) ||
                defaultTaskColor ||
                'var(--widget-accent)'
              : resolveProjectColor(project, projectColors, defaultTaskColor, taskColorMode) ||
                defaultTaskColor ||
                'var(--widget-accent)';
            const isColorOpen = editingColorProjectId === project.id;

            return (
              <div key={project.id} className="rounded-md">
                <div
                  style={{ paddingLeft: `${6 + depth * 12}px` }}
                  className="flex w-full items-center justify-between gap-1.5 rounded-md py-1 pr-2 hover:bg-white/10"
                >
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingColorProjectId(isColorOpen ? null : project.id);
                    }}
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition ${
                      isColorOpen
                        ? 'scale-110 border-white/80'
                        : customHex
                          ? 'border-white/75 hover:scale-110'
                          : 'border-white/25 hover:scale-110 hover:border-white/70'
                    }`}
                    title={
                      isTwoWaySync
                        ? effectiveServerHex
                          ? 'Vikunja 项目配色（双向同步：点击修改或清除配色）'
                          : '未设配色，使用兜底色（双向同步：点击设置并同步回 Vikunja）'
                        : taskColorMode === 'unified'
                          ? customHex
                            ? '已设独立配色（点击修改或恢复跟随统一色）'
                            : '跟随统一横条色（点击单独配色）'
                          : customHex
                            ? '已设本地独立配色（点击修改或恢复默认）'
                            : serverHex
                              ? 'Vikunja 项目原色（点击仅在本地覆盖）'
                              : '跟随未配色项目兜底色（点击单独配色）'
                    }
                  >
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: displayColor }}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => toggleProject(project.id)}
                    className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate">{project.title}</span>
                      {!isTwoWaySync && customHex && (
                        <span className="shrink-0 rounded bg-white/10 px-1 py-0.2 text-[9px] text-slate-300">
                          自定
                        </span>
                      )}
                    </span>
                    <span
                      className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border ${
                        checked
                          ? 'accent-solid-btn border-transparent'
                          : 'border-white/25 bg-transparent'
                      }`}
                    >
                      {checked && <Check className="h-2.5 w-2.5 stroke-[3]" />}
                    </span>
                  </button>
                </div>

                {isColorOpen && (
                  <div className="mx-1.5 mb-1.5 mt-0.5 rounded-md border border-white/10 bg-black/30 p-1.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {PROJECT_COLOR_SWATCHES.map((hex) => {
                        const active = isTwoWaySync
                          ? effectiveServerHex?.toLowerCase() === hex.toLowerCase()
                          : customHex?.toLowerCase() === hex.toLowerCase();
                        return (
                          <button
                            key={hex}
                            type="button"
                            onClick={() => {
                              if (isTwoWaySync) {
                                commitServerColor(project.id, hex).catch(() => {});
                              } else {
                                setProjectColor(project.id, hex);
                              }
                              setEditingColorProjectId(null);
                            }}
                            style={{ backgroundColor: hex }}
                            className={`h-4 w-4 rounded-full border transition hover:scale-110 ${
                              active ? 'border-white ring-1 ring-white/80' : 'border-black/25'
                            }`}
                            title={hex}
                          />
                        );
                      })}
                      <label
                        className="relative flex h-4 w-4 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-white/30 bg-white/10 text-[9px]"
                        title="自定义取色"
                      >
                        +
                        <input
                          type="color"
                          value={
                            isTwoWaySync
                              ? effectiveServerHex || normalizeHexColor(defaultTaskColor) || '#F4C2D7'
                              : taskColorMode === 'unified'
                                ? customHex || normalizeHexColor(defaultTaskColor) || '#F4C2D7'
                                : customHex ||
                                  serverHex ||
                                  normalizeHexColor(defaultTaskColor) ||
                                  '#F4C2D7'
                          }
                          onChange={(e) => {
                            if (isTwoWaySync) {
                              scheduleServerColor(project.id, e.target.value);
                            } else {
                              setProjectColor(project.id, e.target.value);
                            }
                          }}
                          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                        />
                      </label>
                      {!isTwoWaySync && customHex && (
                        <button
                          type="button"
                          onClick={() => {
                            setProjectColor(project.id, null);
                            setEditingColorProjectId(null);
                          }}
                          className="ml-auto flex items-center gap-0.5 rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-white/20"
                          title={
                            taskColorMode === 'unified'
                              ? '恢复跟随统一横条色'
                              : '清除本地覆盖，恢复 Vikunja 原色或兜底色'
                          }
                        >
                          <RotateCcw className="h-2.5 w-2.5" />
                          跟随默认
                        </button>
                      )}
                      {isTwoWaySync && Boolean(effectiveServerHex) && (
                        <button
                          type="button"
                          onClick={() => {
                            commitServerColor(project.id, '').catch(() => {});
                            setEditingColorProjectId(null);
                          }}
                          className="ml-auto flex items-center gap-0.5 rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-white/20"
                          title="清空 Vikunja 服务端项目配色，改用兜底色"
                        >
                          <RotateCcw className="h-2.5 w-2.5" />
                          清除配色
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* 固定底栏选项 */}
      <div className="mt-2 shrink-0 border-t border-white/10 pt-2">
        <div className="mb-2">
          <div className="mb-1 text-[11px] text-slate-400">默认创建到项目</div>
          <CustomSelect
            value={widget.defaultCreateProjectId ? String(widget.defaultCreateProjectId) : ''}
            options={[
              { value: '', label: '自动选择' },
              ...tree.map(({ project }) => ({
                value: String(project.id),
                label: project.title,
              })),
            ]}
            onChange={(val) =>
              onUpdateWidget({
                ...widget,
                defaultCreateProjectId: val ? Number(val) : null,
              })
            }
            className="w-full"
          />
        </div>

        <div className="space-y-1.5">
          <label className="flex cursor-pointer items-center justify-between rounded px-1 py-0.5 hover:bg-white/5">
            <span className="text-[11px]">显示已完成事项</span>
            <input
              type="checkbox"
              checked={widget.showCompleted}
              onChange={(e) =>
                onUpdateWidget({ ...widget, showCompleted: e.target.checked })
              }
              className="h-3.5 w-3.5 cursor-pointer"
            />
          </label>
          {widget.viewMode !== 'today' && (
            <label className="flex cursor-pointer items-center justify-between rounded px-1 py-0.5 hover:bg-white/5">
              <span className="text-[11px]">显示农历与休班</span>
              <input
                type="checkbox"
                checked={widget.showChineseCalendar}
                onChange={(e) =>
                  onUpdateWidget({ ...widget, showChineseCalendar: e.target.checked })
                }
                className="h-3.5 w-3.5 cursor-pointer"
              />
            </label>
          )}
          <label className="flex cursor-pointer items-center justify-between rounded px-1 py-0.5 hover:bg-white/5">
            <span className="text-[11px]">显示天气</span>
            <input
              type="checkbox"
              checked={widgetWeatherChecked}
              onChange={(e) => {
                const nextChecked = e.target.checked;
                onUpdateWidget({ ...widget, showWeather: nextChecked });
                if (nextChecked) onEnsureWeatherFetch?.();
              }}
              className="h-3.5 w-3.5 cursor-pointer"
            />
          </label>
          {onToggleQuickAddOpenDetails && (
            <label className="flex cursor-pointer items-center justify-between rounded px-1 py-0.5 hover:bg-white/5">
              <span className="text-[11px]">输入条默认展开详情</span>
              <input
                type="checkbox"
                checked={quickAddOpenDetails}
                onChange={(e) => onToggleQuickAddOpenDetails(e.target.checked)}
                className="h-3.5 w-3.5 cursor-pointer"
              />
            </label>
          )}
        </div>

        <div className="mt-2 border-t border-white/10 pt-2 px-1">
          <div className="mb-1 flex items-center justify-between text-[11px]">
            <div className="flex items-center gap-1.5">
              <span className="text-slate-300">待办条高度</span>
              {widget.viewMode !== 'today' && (
                <button
                  type="button"
                  onClick={() =>
                    onUpdateWidget({ ...widget, taskBarHeightAuto: !isAutoBarHeight })
                  }
                  className={`rounded border px-1.5 py-0.5 text-[10px] leading-none transition ${
                    isAutoBarHeight
                      ? 'accent-soft-active font-medium'
                      : 'border-white/10 bg-white/5 text-slate-400 hover:bg-white/15 hover:text-slate-200'
                  }`}
                  title="随窗口高度自动拉伸填满，空间足够容纳更多条时自动变窄增加条数"
                >
                  自适应
                </button>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-slate-300">
                {isAutoBarHeight
                  ? `最小 ${localBarHeight ?? autoHeight}px`
                  : localBarHeight !== null
                    ? `${localBarHeight}px`
                    : `默认 (${autoHeight}px)`}
              </span>
              {localBarHeight !== null && (
                <button
                  type="button"
                  onClick={() => {
                    pointerDownRef.current = false;
                    if (rafRef.current !== null) {
                      window.cancelAnimationFrame(rafRef.current);
                      rafRef.current = null;
                    }
                    latestHeightRef.current = null;
                    setLocalBarHeight(null);
                    onUpdateWidget({ ...widget, taskBarHeight: null });
                  }}
                  className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] text-slate-300 hover:bg-white/20 hover:text-white"
                  title="恢复按字号自动调整高度"
                >
                  重置
                </button>
              )}
            </div>
          </div>
          <input
            type="range"
            min={minH}
            max={maxH}
            step={1}
            value={clampedSliderVal}
            onPointerDown={() => {
              pointerDownRef.current = true;
            }}
            onChange={(e) => {
              const val = Math.max(minH, Math.min(maxH, Number(e.target.value)));
              latestHeightRef.current = val;
              setLocalBarHeight(val);
              if (rafRef.current === null) {
                rafRef.current = window.requestAnimationFrame(() => {
                  rafRef.current = null;
                  const h = latestHeightRef.current;
                  if (h !== null) {
                    const next = { ...widgetRef.current, taskBarHeight: h };
                    (onPreviewRef.current || onUpdateRef.current)(next);
                  }
                });
              }
            }}
            onPointerUp={() => {
              if (!pointerDownRef.current) return;
              pointerDownRef.current = false;
              if (rafRef.current !== null) {
                window.cancelAnimationFrame(rafRef.current);
                rafRef.current = null;
              }
              const h = latestHeightRef.current;
              if (h !== null) {
                onUpdateRef.current({ ...widgetRef.current, taskBarHeight: h });
              }
            }}
            onPointerCancel={() => {
              if (!pointerDownRef.current) return;
              pointerDownRef.current = false;
              if (rafRef.current !== null) {
                window.cancelAnimationFrame(rafRef.current);
                rafRef.current = null;
              }
              const h = latestHeightRef.current;
              if (h !== null) {
                onUpdateRef.current({ ...widgetRef.current, taskBarHeight: h });
              }
            }}
            onKeyUp={() => {
              const h = latestHeightRef.current;
              if (h !== null) {
                onUpdateRef.current({ ...widgetRef.current, taskBarHeight: h });
              }
            }}
            className="w-full cursor-pointer"
          />
        </div>
      </div>
    </div>
  );
};
