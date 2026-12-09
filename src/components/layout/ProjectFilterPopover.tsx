import React, { useEffect, useMemo } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Check, FolderKanban, X } from 'lucide-react';
import { VikunjaProject, normalizeHexColor } from '../../types/vikunja';
import { WidgetInstanceConfig } from '../../types/widget';

interface ProjectFilterPopoverProps {
  standaloneWindow?: boolean;
  projects: VikunjaProject[];
  widget: WidgetInstanceConfig;
  weatherGlobalEnabled?: boolean;
  onEnsureWeatherFetch?: () => void;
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
  widget,
  weatherGlobalEnabled = true,
  onEnsureWeatherFetch,
  onUpdateWidget,
  onClose,
}) => {
  const tree = useMemo(() => buildProjectTree(projects), [projects]);
  const isAll = widget.selectedProjectIds === 'ALL';
  const widgetWeatherChecked = weatherGlobalEnabled && (widget.showWeather ?? true);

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

  return (
    <div
      className={
        standaloneWindow
          ? 'widget-glass-popover flex h-full w-full flex-col rounded-xl p-3 text-xs'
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
          项目筛选与视图
        </span>
        <button
          type="button"
          onClick={onClose}
          className="flex items-center gap-0.5 rounded px-1.5 py-0.5 text-[11px] text-slate-400 hover:bg-white/10 hover:text-white"
        >
          {standaloneWindow ? <X className="h-3.5 w-3.5" /> : '完成'}
        </button>
      </div>

      {/* 全部项目快捷选项 */}
      <button
        type="button"
        onClick={() => onUpdateWidget({ ...widget, selectedProjectIds: 'ALL' })}
        className={`mb-1 flex w-full shrink-0 items-center justify-between rounded-md border px-2 py-1.5 text-left transition ${
          isAll ? 'accent-soft-active' : 'border-transparent hover:bg-white/10'
        }`}
      >
        <span>显示全部项目</span>
        {isAll && <Check className="h-3.5 w-3.5 accent-text" />}
      </button>

      {/* 项目列表：弹性滚动不挤压底部选项 */}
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
            const color = normalizeHexColor(project.hex_color) || 'var(--widget-accent)';
            return (
              <button
                key={project.id}
                type="button"
                onClick={() => toggleProject(project.id)}
                style={{ paddingLeft: `${8 + depth * 12}px` }}
                className="flex w-full items-center justify-between rounded-md py-1 pr-2 text-left hover:bg-white/10"
              >
                <span className="flex items-center gap-2 truncate">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: color }}
                  />
                  <span className="truncate">{project.title}</span>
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
            );
          })
        )}
      </div>

      {/* 固定底栏选项：绝不截断 */}
      <div className="mt-2 shrink-0 border-t border-white/10 pt-2">
        <div className="mb-2">
          <div className="mb-1 text-[11px] text-slate-400">默认创建到项目</div>
          <select
            value={widget.defaultCreateProjectId ?? ''}
            onChange={(e) =>
              onUpdateWidget({
                ...widget,
                defaultCreateProjectId: e.target.value ? Number(e.target.value) : null,
              })
            }
            className="w-full rounded-md border border-white/15 bg-slate-900/90 px-2 py-1 text-[11px] text-slate-100 outline-none"
          >
            <option value="">自动选择</option>
            {tree.map(({ project }) => (
              <option key={project.id} value={project.id}>
                {project.title}
              </option>
            ))}
          </select>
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
        </div>
      </div>
    </div>
  );
};
