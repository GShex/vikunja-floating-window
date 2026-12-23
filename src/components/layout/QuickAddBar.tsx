import React, { useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { Maximize2, SlidersHorizontal } from 'lucide-react';
import { VikunjaProject } from '../../types/vikunja';
import { TaskColorMode, WidgetInstanceConfig } from '../../types/widget';
import { pickDefaultProjectId } from '../../services/syncEngine';
import { resolveProjectColor } from '../../utils/calendarGrid';

interface QuickAddBarProps {
  windowLabel?: string;
  projects: VikunjaProject[];
  projectColors?: Record<string, string>;
  defaultTaskColor?: string;
  taskColorMode?: TaskColorMode;
  widget: WidgetInstanceConfig | null;
  quickAddOpenDetails?: boolean;
  onQuickCreate: (title: string, projectId: number) => void;
  onExpandCreate: (draftTitle: string, projectId: number, anchorEl: HTMLElement) => void;
}

export const QuickAddBar: React.FC<QuickAddBarProps> = ({
  windowLabel,
  projects,
  projectColors,
  defaultTaskColor,
  taskColorMode = 'project',
  widget,
  quickAddOpenDetails = false,
  onQuickCreate,
  onExpandCreate,
}) => {
  const [title, setTitle] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const projectBtnRef = useRef<HTMLButtonElement | null>(null);
  const filterBtnRef = useRef<HTMLButtonElement | null>(null);
  const lastAutoExpandAtRef = useRef(0);

  const defaultProjectId = pickDefaultProjectId(
    projects,
    widget?.defaultCreateProjectId ?? null,
  );
  const defaultProject = projects.find((p) => p.id === defaultProjectId);
  const dotColor =
    resolveProjectColor(defaultProject, projectColors, defaultTaskColor, taskColorMode) ||
    defaultTaskColor ||
    'var(--widget-accent)';

  const handleSubmit = () => {
    const trimmed = title.trim();
    if (!trimmed || !defaultProjectId) return;
    onQuickCreate(trimmed, defaultProjectId);
    setTitle('');
  };

  const handleExpand = () => {
    if (!defaultProjectId || !containerRef.current) return;
    onExpandCreate(title.trim(), defaultProjectId, containerRef.current);
    setTitle('');
  };

  const openAnchoredPopover = async (
    anchorEl: HTMLElement | null,
    kind: 'filter' | 'quickadd_project',
  ) => {
    if (!windowLabel || !anchorEl) return;
    try {
      const win = getCurrentWindow();
      const [pos, scale] = await Promise.all([win.outerPosition(), win.scaleFactor()]);
      const sf = scale || 1;
      const winLeft = pos.x / sf;
      const winTop = pos.y / sf;
      const rect = anchorEl.getBoundingClientRect();
      await invoke('toggle_filter_popover', {
        payload: {
          sourceWidgetId: windowLabel,
          kind,
          align: 'right',
          anchorLeftX: winLeft + rect.left,
          anchorRightX: winLeft + rect.right,
          anchorBottomY: winTop + rect.bottom,
          anchorTopY: winTop + rect.top,
        },
      });
    } catch (err) {
      console.error(err);
    }
  };

  return (
    <div className="mt-1.5 flex h-[34px] shrink-0 items-center gap-2">
      <div
        ref={containerRef}
        className="relative flex h-full flex-1 items-center rounded px-2.5 transition focus-within:border-white/50"
        style={{ border: '1px solid rgba(255, 255, 255, 0.24)' }}
      >
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          onFocus={(e) => {
            if (!quickAddOpenDetails || !defaultProjectId || !containerRef.current) return;
            const now = Date.now();
            if (now - lastAutoExpandAtRef.current < 350) return;
            lastAutoExpandAtRef.current = now;
            e.currentTarget.blur();
            onExpandCreate(title.trim(), defaultProjectId, containerRef.current);
            setTitle('');
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              if (e.shiftKey) {
                e.preventDefault();
                handleExpand();
              } else {
                handleSubmit();
              }
            }
          }}
          placeholder={
            defaultProjectId
              ? quickAddOpenDetails
                ? '点击添加事项（展开详情）'
                : '添加事项，回车创建'
              : '请先配置 Vikunja 账号'
          }
          className="min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-white/65"
          style={{
            color: 'var(--widget-text-color)',
            textShadow: 'var(--widget-text-shadow)',
          }}
        />

        {defaultProjectId && !quickAddOpenDetails && (
          <button
            type="button"
            onClick={handleExpand}
            className="ml-1 flex shrink-0 items-center gap-1 rounded bg-white/10 px-1.5 py-0.5 text-[10px] opacity-80 transition hover:bg-white/20 hover:opacity-100"
            title="展开详情 (Shift+Enter)"
          >
            <Maximize2 className="h-2.5 w-2.5 accent-text" />
            <span className="hidden sm:inline">详情</span>
          </button>
        )}

        {defaultProject && (
          <button
            ref={projectBtnRef}
            type="button"
            onClick={() => openAnchoredPopover(projectBtnRef.current, 'quickadd_project')}
            className="ml-1 flex shrink-0 items-center gap-1 rounded bg-white/10 px-1.5 py-0.5 text-[10px] opacity-80 transition hover:bg-white/20 hover:opacity-100"
            title={`默认创建到项目：${defaultProject.title}`}
          >
            <span
              className="h-2 w-2 rounded-full no-text-shadow"
              style={{ backgroundColor: dotColor }}
            />
            <span className="max-w-[70px] truncate">{defaultProject.title}</span>
          </button>
        )}
      </div>

      <button
        ref={filterBtnRef}
        type="button"
        onClick={() => openAnchoredPopover(filterBtnRef.current, 'filter')}
        className={`flex h-full w-8 shrink-0 items-center justify-center rounded transition hover:bg-white/15 ${
          widget && widget.selectedProjectIds !== 'ALL' ? 'accent-text' : ''
        }`}
        title="项目筛选"
      >
        <SlidersHorizontal className="h-4 w-4" />
      </button>
    </div>
  );
};
