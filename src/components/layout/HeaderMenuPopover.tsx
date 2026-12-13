import React from 'react';
import {
  Bell,
  Link2,
  Palette,
  PanelRightClose,
  Pin,
  PinOff,
  Plus,
  Sliders,
  UserCheck,
} from 'lucide-react';
import { ViewMode, WidgetInstanceConfig } from '../../types/widget';

interface HeaderMenuPopoverProps {
  widget: WidgetInstanceConfig | null;
  isCompactHeader: boolean;
  hasSnappedNeighbor: boolean;
  globalEdgeHideEnabled: boolean;
  onUpdateWidget: (next: WidgetInstanceConfig) => void;
  onTogglePinned: (nextPinned: boolean) => void;
  onToggleWidgetEdgeHide: (enabled: boolean) => void;
  onToggleSnapBind: () => void;
  onCreateWidget: (mode: ViewMode) => void;
  onOpenSettings: (tab: 'appearance' | 'general' | 'notifications' | 'auth') => void;
  onClose: () => void;
}

export const HeaderMenuPopover: React.FC<HeaderMenuPopoverProps> = ({
  widget,
  isCompactHeader,
  hasSnappedNeighbor,
  globalEdgeHideEnabled,
  onUpdateWidget,
  onTogglePinned,
  onToggleWidgetEdgeHide,
  onToggleSnapBind,
  onCreateWidget,
  onOpenSettings,
  onClose,
}) => {
  const pinned = widget?.pinnedToDesktop ?? true;
  const edgeHideOn = globalEdgeHideEnabled && (widget?.edgeHideEnabled ?? true);
  const isBound = Boolean(widget?.snapGroupId);
  const showBindOption = isBound || hasSnappedNeighbor;

  return (
    <div className="w-full p-1.5 text-xs text-slate-100 select-none">
      {widget && (
        <>
          <div className="px-2 py-1 text-[10px] text-slate-400">当前视图</div>
          <div className="mb-1 grid grid-cols-3 gap-1 px-1">
            {(['month', 'week', 'today'] as ViewMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  onUpdateWidget({ ...widget, viewMode: m });
                  onClose();
                }}
                className={`rounded border py-1 text-[11px] transition ${
                  widget.viewMode === m
                    ? 'accent-soft-active font-medium'
                    : 'border-transparent bg-white/5 hover:bg-white/15'
                }`}
              >
                {m === 'month' ? '月视图' : m === 'week' ? '周视图' : '今日'}
              </button>
            ))}
          </div>
          <div className="my-1 border-t border-white/10" />
        </>
      )}

      {isCompactHeader && widget && (
        <>
          <div className="px-2 py-1 text-[10px] text-slate-400">窗口控制</div>
          <button
            type="button"
            onClick={() => onTogglePinned(!pinned)}
            className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-white/10"
          >
            <span className="flex items-center gap-2">
              {pinned ? (
                <Pin className="h-3.5 w-3.5 text-slate-300" />
              ) : (
                <PinOff className="h-3.5 w-3.5 accent-text" />
              )}
              锁定窗口
            </span>
            <span
              className={`rounded border px-1.5 py-0.5 text-[10px] leading-none ${
                pinned
                  ? 'border-white/15 bg-white/5 text-slate-300'
                  : 'accent-soft-active'
              }`}
            >
              {pinned ? '已锁定' : '已解锁'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => onToggleWidgetEdgeHide(!edgeHideOn)}
            className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-white/10"
          >
            <span className="flex items-center gap-2">
              <PanelRightClose
                className={`h-3.5 w-3.5 ${
                  edgeHideOn ? 'accent-text' : 'text-slate-300'
                }`}
              />
              贴边自动隐藏
            </span>
            <span
              className={`rounded border px-1.5 py-0.5 text-[10px] leading-none ${
                edgeHideOn
                  ? 'accent-soft-active'
                  : 'border-white/15 bg-white/5 text-slate-400'
              }`}
            >
              {edgeHideOn ? '已开启' : '已关闭'}
            </span>
          </button>
          {showBindOption && (
            <button
              type="button"
              onClick={onToggleSnapBind}
              className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-white/10"
            >
              <span className="flex items-center gap-2">
                <Link2
                  className={`h-3.5 w-3.5 ${
                    isBound ? 'accent-text' : 'text-slate-300'
                  }`}
                />
                绑定吸附视图
              </span>
              <span
                className={`rounded border px-1.5 py-0.5 text-[10px] leading-none ${
                  isBound
                    ? 'accent-soft-active'
                    : 'border-white/15 bg-white/5 text-slate-400'
                }`}
              >
                {isBound ? '已绑定' : '未绑定'}
              </span>
            </button>
          )}
          <div className="my-1 border-t border-white/10" />
        </>
      )}

      <button
        type="button"
        onClick={() => {
          onCreateWidget('month');
          onClose();
        }}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/10"
      >
        <Plus className="h-3.5 w-3.5 accent-text" /> 新建月视图
      </button>
      <button
        type="button"
        onClick={() => {
          onCreateWidget('week');
          onClose();
        }}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/10"
      >
        <Plus className="h-3.5 w-3.5 text-sky-300" /> 新建周视图
      </button>
      <button
        type="button"
        onClick={() => {
          onCreateWidget('today');
          onClose();
        }}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/10"
      >
        <Plus className="h-3.5 w-3.5 text-emerald-300" /> 新建今日视图
      </button>

      <div className="my-1 border-t border-white/10" />

      <button
        type="button"
        onClick={() => {
          onOpenSettings('appearance');
          onClose();
        }}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/10"
      >
        <Palette className="h-3.5 w-3.5 accent-text" /> 外观设置
      </button>
      <button
        type="button"
        onClick={() => {
          onOpenSettings('general');
          onClose();
        }}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/10"
      >
        <Sliders className="h-3.5 w-3.5 text-sky-300" /> 常规设置
      </button>
      <button
        type="button"
        onClick={() => {
          onOpenSettings('notifications');
          onClose();
        }}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/10"
      >
        <Bell className="h-3.5 w-3.5 text-amber-300" /> 通知设置
      </button>
      <button
        type="button"
        onClick={() => {
          onOpenSettings('auth');
          onClose();
        }}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 hover:bg-white/10"
      >
        <UserCheck className="h-3.5 w-3.5 text-emerald-300" /> 账号设置
      </button>
    </div>
  );
};
