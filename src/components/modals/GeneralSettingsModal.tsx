import React, { useEffect, useState } from 'react';
import {
  disable as disableAutostart,
  enable as enableAutostart,
  isEnabled as isAutostartEnabled,
} from '@tauri-apps/plugin-autostart';
import {
  Bell,
  LayoutPanelTop,
  Magnet,
  MousePointerClick,
  PanelLeftClose,
  Power,
  ShieldAlert,
} from 'lucide-react';
import { DEFAULT_GENERAL_CONFIG, GeneralConfig } from '../../types/widget';
import { TimePickerField } from '../editor/DateTimePickerPopover';

interface GeneralSettingsModalProps {
  generalConfig: GeneralConfig;
  defaultReminderOffsets: number[];
  editorWidth: number;
  editorHeight: number;
  editorTitleWrap: boolean;
  onUpdateGeneralConfig: (next: GeneralConfig) => void;
  onUpdateDefaultReminders: (offsets: number[]) => void;
  onUpdateEditorPrefs: (prefs: {
    editorWidth: number;
    editorHeight: number;
    editorTitleWrap: boolean;
  }) => void;
}

const DEFAULT_REMINDER_OPTIONS = [
  { label: '准时', period: 0 },
  { label: '提前5分', period: -300 },
  { label: '提前15分', period: -900 },
  { label: '提前30分', period: -1800 },
  { label: '提前1小时', period: -3600 },
  { label: '提前1天', period: -86400 },
];

const PRIORITY_OPTIONS = [
  { value: 0, label: '无' },
  { value: 1, label: '低' },
  { value: 2, label: '中' },
  { value: 3, label: '高' },
  { value: 4, label: '紧急' },
];

const QUICK_DUE_TIMES = [
  { label: '09:00', value: '09:00' },
  { label: '12:00', value: '12:00' },
  { label: '14:00', value: '14:00' },
  { label: '18:00', value: '18:00' },
  { label: '21:00', value: '21:00' },
];

export const GeneralSettingsModal: React.FC<GeneralSettingsModalProps> = ({
  generalConfig,
  defaultReminderOffsets,
  editorWidth,
  editorHeight,
  editorTitleWrap,
  onUpdateGeneralConfig,
  onUpdateDefaultReminders,
  onUpdateEditorPrefs,
}) => {
  const [autostart, setAutostart] = useState(false);
  const [autostartError, setAutostartError] = useState<string | null>(null);

  useEffect(() => {
    isAutostartEnabled().then(setAutostart).catch(() => {});
  }, []);

  const handleToggleAutostart = async (checked: boolean) => {
    setAutostartError(null);
    try {
      if (checked) {
        await enableAutostart();
      } else {
        await disableAutostart();
      }
      setAutostart(checked);
    } catch (err) {
      setAutostartError(err instanceof Error ? err.message : '设置开机自启失败');
    }
  };

  return (
    <div className="space-y-4 text-xs text-slate-100 select-none">
      {/* 1. 窗口停靠与磁吸 */}
      <div className="space-y-3 rounded-lg border border-white/10 bg-white/5 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
            <PanelLeftClose className="h-3.5 w-3.5 accent-text" />
            窗口停靠与磁吸
          </div>
          <button
            type="button"
            onClick={() => onUpdateGeneralConfig(DEFAULT_GENERAL_CONFIG)}
            className="text-[10px] text-slate-400 hover:text-white"
          >
            恢复默认
          </button>
        </div>

        {/* 贴边隐藏 */}
        <div className="space-y-2 rounded-md border border-white/10 bg-white/5 p-2.5">
          <label className="flex cursor-pointer items-center justify-between">
            <span className="font-medium text-slate-100">贴边自动隐藏</span>
            <input
              type="checkbox"
              checked={generalConfig.edgeHideEnabled}
              onChange={(e) =>
                onUpdateGeneralConfig({
                  ...generalConfig,
                  edgeHideEnabled: e.target.checked,
                })
              }
              className="h-4 w-4 shrink-0 cursor-pointer"
            />
          </label>

          {generalConfig.edgeHideEnabled && (
            <div className="grid grid-cols-2 gap-3 border-t border-white/10 pt-2">
              <div>
                <div className="mb-1 flex justify-between text-[10.5px]">
                  <span>收起后保留宽度</span>
                  <span className="font-mono text-slate-300">
                    {generalConfig.edgePeekWidth} px
                  </span>
                </div>
                <input
                  type="range"
                  min={4}
                  max={14}
                  step={1}
                  value={generalConfig.edgePeekWidth}
                  onChange={(e) =>
                    onUpdateGeneralConfig({
                      ...generalConfig,
                      edgePeekWidth: Number(e.target.value),
                    })
                  }
                  className="w-full cursor-pointer"
                />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[10.5px]">
                  <span>延迟收起时间</span>
                  <span className="font-mono text-slate-300">
                    {generalConfig.edgeHideDelayMs} ms
                  </span>
                </div>
                <input
                  type="range"
                  min={150}
                  max={1200}
                  step={50}
                  value={generalConfig.edgeHideDelayMs}
                  onChange={(e) =>
                    onUpdateGeneralConfig({
                      ...generalConfig,
                      edgeHideDelayMs: Number(e.target.value),
                    })
                  }
                  className="w-full cursor-pointer"
                />
              </div>
            </div>
          )}
        </div>

        {/* 多浮窗磁吸对齐 */}
        <div className="space-y-2 rounded-md border border-white/10 bg-white/5 p-2.5">
          <label className="flex cursor-pointer items-center justify-between">
            <div className="flex items-center gap-1.5">
              <Magnet className="h-3.5 w-3.5 shrink-0 accent-text" />
              <span className="font-medium text-slate-100">窗口磁吸对齐</span>
            </div>
            <input
              type="checkbox"
              checked={generalConfig.magneticSnapEnabled}
              onChange={(e) =>
                onUpdateGeneralConfig({
                  ...generalConfig,
                  magneticSnapEnabled: e.target.checked,
                })
              }
              className="h-4 w-4 shrink-0 cursor-pointer"
            />
          </label>

          {generalConfig.magneticSnapEnabled && (
            <div className="grid grid-cols-2 gap-3 border-t border-white/10 pt-2">
              <div>
                <div className="mb-1 flex justify-between text-[10.5px]">
                  <span>吸附距离</span>
                  <span className="font-mono text-slate-300">
                    {generalConfig.magneticSnapThreshold} px
                  </span>
                </div>
                <input
                  type="range"
                  min={6}
                  max={28}
                  step={1}
                  value={generalConfig.magneticSnapThreshold}
                  onChange={(e) =>
                    onUpdateGeneralConfig({
                      ...generalConfig,
                      magneticSnapThreshold: Number(e.target.value),
                    })
                  }
                  className="w-full cursor-pointer"
                />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[10.5px]">
                  <span>吸附间距</span>
                  <span className="font-mono text-slate-300">
                    {generalConfig.magneticSnapGap} px
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={16}
                  step={1}
                  value={generalConfig.magneticSnapGap}
                  onChange={(e) =>
                    onUpdateGeneralConfig({
                      ...generalConfig,
                      magneticSnapGap: Number(e.target.value),
                    })
                  }
                  className="w-full cursor-pointer"
                />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* 2. 新建事项默认值 */}
      <div className="space-y-3 rounded-lg border border-white/10 bg-white/5 p-3">
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
          <Bell className="h-3.5 w-3.5 accent-text" />
          新建事项默认值
        </div>

        {/* 默认提醒 */}
        <div className="space-y-1.5">
          <div className="text-[11px] text-slate-300">默认提醒</div>
          <div className="flex flex-wrap gap-1.5">
            {DEFAULT_REMINDER_OPTIONS.map((opt) => {
              const active = defaultReminderOffsets.includes(opt.period);
              return (
                <button
                  key={opt.period}
                  type="button"
                  onClick={() => {
                    const next = active
                      ? defaultReminderOffsets.filter((v) => v !== opt.period)
                      : [...defaultReminderOffsets, opt.period];
                    onUpdateDefaultReminders(next);
                  }}
                  className={`rounded-full px-2.5 py-1 text-[11px] transition ${
                    active
                      ? 'accent-solid-btn font-semibold'
                      : 'bg-white/10 text-slate-300 hover:bg-white/20'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* 默认到期时间 */}
        <div className="space-y-1.5 border-t border-white/10 pt-2.5">
          <div className="flex items-center justify-between text-[11px] text-slate-300">
            <span>默认到期时间</span>
            <span className="text-[10px] text-slate-400">
              {generalConfig.defaultDueTime && generalConfig.defaultDueTime !== '23:59'
                ? generalConfig.defaultDueTime
                : '未指定'}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {QUICK_DUE_TIMES.map((opt) => {
              const active = generalConfig.defaultDueTime === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() =>
                    onUpdateGeneralConfig({
                      ...generalConfig,
                      defaultDueTime: active ? '' : opt.value,
                    })
                  }
                  className={`rounded-full px-2 py-0.5 text-[10.5px] transition ${
                    active
                      ? 'accent-solid-btn font-semibold'
                      : 'bg-white/10 text-slate-300 hover:bg-white/20'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
            <div className="w-36">
              <TimePickerField
                value={
                  generalConfig.defaultDueTime === '23:59'
                    ? ''
                    : generalConfig.defaultDueTime
                }
                onChange={(hhmm) =>
                  onUpdateGeneralConfig({
                    ...generalConfig,
                    defaultDueTime: hhmm,
                  })
                }
                placeholder="自定义时间"
              />
            </div>
          </div>
        </div>

        {/* 默认优先级 */}
        <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-2.5">
          <span className="text-[11px] text-slate-300">默认优先级</span>
          <div className="flex gap-1">
            {PRIORITY_OPTIONS.map((p) => (
              <button
                key={p.value}
                type="button"
                onClick={() =>
                  onUpdateGeneralConfig({
                    ...generalConfig,
                    defaultPriority: p.value,
                  })
                }
                className={`rounded px-2 py-0.5 text-[10.5px] transition ${
                  generalConfig.defaultPriority === p.value
                    ? 'accent-solid-btn font-semibold'
                    : 'bg-white/10 text-slate-300 hover:bg-white/20'
                }`}
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 3. 日历交互与编辑框 */}
      <div className="space-y-3 rounded-lg border border-white/10 bg-white/5 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
            <LayoutPanelTop className="h-3.5 w-3.5 accent-text" />
            日历交互与编辑框
          </div>
          <button
            type="button"
            onClick={() =>
              onUpdateEditorPrefs({
                editorWidth: 388,
                editorHeight: 620,
                editorTitleWrap: true,
              })
            }
            className="text-[10px] text-slate-400 hover:text-white"
          >
            恢复默认尺寸
          </button>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
            <MousePointerClick className="h-3.5 w-3.5 accent-text" />
            点击日期新建方式
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() =>
                onUpdateGeneralConfig({
                  ...generalConfig,
                  createTriggerMode: 'click_selected',
                })
              }
              className={`rounded-md border px-2.5 py-2 text-center text-[11px] font-medium transition ${
                generalConfig.createTriggerMode !== 'double_click'
                  ? 'accent-soft-active'
                  : 'border-white/10 bg-white/5 hover:bg-white/10'
              }`}
            >
              单击已选日期或双击
            </button>
            <button
              type="button"
              onClick={() =>
                onUpdateGeneralConfig({
                  ...generalConfig,
                  createTriggerMode: 'double_click',
                })
              }
              className={`rounded-md border px-2.5 py-2 text-center text-[11px] font-medium transition ${
                generalConfig.createTriggerMode === 'double_click'
                  ? 'accent-soft-active'
                  : 'border-white/10 bg-white/5 hover:bg-white/10'
              }`}
            >
              双击日期或点击 +
            </button>
          </div>
        </div>

        <label className="flex cursor-pointer items-center justify-between rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5">
          <span className="text-[11px]">顶部输入条默认展开详情</span>
          <input
            type="checkbox"
            checked={Boolean(generalConfig.quickAddOpenDetails)}
            onChange={(e) =>
              onUpdateGeneralConfig({
                ...generalConfig,
                quickAddOpenDetails: e.target.checked,
              })
            }
            className="h-4 w-4 cursor-pointer"
          />
        </label>

        <div className="grid grid-cols-2 gap-3 border-t border-white/10 pt-2.5">
          <div>
            <div className="mb-1 flex justify-between text-[11px]">
              <span>编辑框默认宽度</span>
              <span className="font-mono text-slate-300">{editorWidth} px</span>
            </div>
            <input
              type="range"
              min={300}
              max={540}
              step={4}
              value={editorWidth}
              onChange={(e) =>
                onUpdateEditorPrefs({
                  editorWidth: Number(e.target.value),
                  editorHeight,
                  editorTitleWrap,
                })
              }
              className="w-full cursor-pointer"
            />
          </div>
          <div>
            <div className="mb-1 flex justify-between text-[11px]">
              <span>编辑框默认高度</span>
              <span className="font-mono text-slate-300">{editorHeight} px</span>
            </div>
            <input
              type="range"
              min={360}
              max={760}
              step={10}
              value={editorHeight}
              onChange={(e) =>
                onUpdateEditorPrefs({
                  editorWidth,
                  editorHeight: Number(e.target.value),
                  editorTitleWrap,
                })
              }
              className="w-full cursor-pointer"
            />
          </div>
        </div>

        <label className="flex cursor-pointer items-center justify-between rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5">
          <span className="text-[11px]">编辑框标题自动换行</span>
          <input
            type="checkbox"
            checked={editorTitleWrap}
            onChange={(e) =>
              onUpdateEditorPrefs({
                editorWidth,
                editorHeight,
                editorTitleWrap: e.target.checked,
              })
            }
            className="h-4 w-4 cursor-pointer"
          />
        </label>
      </div>

      {/* 4. 系统启动 */}
      <div className="space-y-2 rounded-lg border border-white/10 bg-white/5 p-3">
        <label className="flex cursor-pointer items-center justify-between">
          <div className="flex items-center gap-2">
            <Power className="h-4 w-4 accent-text" />
            <span className="font-medium text-slate-200">开机自动启动</span>
          </div>
          <input
            type="checkbox"
            checked={autostart}
            onChange={(e) => handleToggleAutostart(e.target.checked)}
            className="h-4 w-4 cursor-pointer"
          />
        </label>

        {autostartError && (
          <div className="flex items-center gap-1.5 rounded bg-rose-500/15 px-2 py-1 text-[10.5px] text-rose-200">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            <span>{autostartError}</span>
          </div>
        )}
      </div>
    </div>
  );
};
