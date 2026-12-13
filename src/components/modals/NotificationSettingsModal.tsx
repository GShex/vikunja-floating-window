import React, { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Bell, BellRing, Moon, Send, Volume2 } from 'lucide-react';
import {
  DEFAULT_NOTIFICATION_CONFIG,
  NotificationConfig,
  ReminderDeliveryMode,
  ReminderPopupPosition,
} from '../../types/widget';
import { TimePickerField } from '../editor/DateTimePickerPopover';

interface NotificationSettingsModalProps {
  notificationConfig: NotificationConfig;
  defaultReminderOffsets: number[];
  onUpdateNotificationConfig: (next: NotificationConfig) => void;
  onUpdateDefaultReminders: (offsets: number[]) => void;
}

const DEFAULT_REMINDER_OPTIONS = [
  { label: '准时', period: 0 },
  { label: '提前5分', period: -300 },
  { label: '提前15分', period: -900 },
  { label: '提前30分', period: -1800 },
  { label: '提前1小时', period: -3600 },
  { label: '提前1天', period: -86400 },
];

const DELIVERY_MODE_OPTIONS: { id: ReminderDeliveryMode; label: string }[] = [
  { id: 'floating_popup', label: '桌面弹窗' },
  { id: 'system', label: '系统通知' },
  { id: 'both', label: '同时弹出' },
];

const POPUP_POSITION_OPTIONS: { id: ReminderPopupPosition; label: string }[] = [
  { id: 'bottom_right', label: '右下角' },
  { id: 'top_right', label: '右上角' },
  { id: 'center', label: '屏幕居中' },
];

const AUTO_DISMISS_OPTIONS = [
  { value: 0, label: '不自动关闭' },
  { value: 10, label: '10秒' },
  { value: 20, label: '20秒' },
  { value: 30, label: '30秒' },
  { value: 60, label: '60秒' },
];

const SNOOZE_OPTIONS = [
  { value: 5, label: '5分钟' },
  { value: 10, label: '10分钟' },
  { value: 15, label: '15分钟' },
  { value: 30, label: '30分钟' },
  { value: 60, label: '1小时' },
];

export const NotificationSettingsModal: React.FC<NotificationSettingsModalProps> = ({
  notificationConfig,
  defaultReminderOffsets,
  onUpdateNotificationConfig,
  onUpdateDefaultReminders,
}) => {
  const [testing, setTesting] = useState(false);
  const [testNotice, setTestNotice] = useState<string | null>(null);

  const patch = (partial: Partial<NotificationConfig>) => {
    onUpdateNotificationConfig({
      ...notificationConfig,
      ...partial,
    });
  };

  const handleTestReminder = async () => {
    setTesting(true);
    setTestNotice(null);
    try {
      await invoke('send_test_reminder');
      setTestNotice('已发送测试提醒');
    } catch (err) {
      setTestNotice(err instanceof Error ? err.message : String(err));
    } finally {
      setTesting(false);
    }
  };

  const showPopupOptions = notificationConfig.deliveryMode !== 'system';

  return (
    <div className="space-y-4 text-xs text-slate-100 select-none">
      {/* 1. 通知总开关与测试 */}
      <div className="space-y-3 rounded-lg border border-white/10 bg-white/5 p-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
            <BellRing className="h-3.5 w-3.5 accent-text" />
            通知总开关
          </div>
          <button
            type="button"
            onClick={() => onUpdateNotificationConfig(DEFAULT_NOTIFICATION_CONFIG)}
            className="text-[10px] text-slate-400 hover:text-white"
          >
            恢复默认
          </button>
        </div>

        <label className="flex cursor-pointer items-center justify-between rounded-md border border-white/10 bg-white/5 px-3 py-2.5">
          <span className="font-medium text-slate-100">开启到点提醒</span>
          <input
            type="checkbox"
            checked={notificationConfig.enabled}
            onChange={(e) => patch({ enabled: e.target.checked })}
            className="h-4 w-4 shrink-0 cursor-pointer"
          />
        </label>

        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] text-slate-400">
            {testNotice || (notificationConfig.enabled ? '到达提醒时间将按下方方式弹出' : '所有定时提醒已暂停')}
          </span>
          <button
            type="button"
            disabled={testing}
            onClick={handleTestReminder}
            className="flex shrink-0 items-center gap-1.5 rounded-md border border-white/15 bg-white/10 px-2.5 py-1 text-[11px] font-medium text-slate-100 transition hover:bg-white/20 disabled:opacity-50"
          >
            <Send className="h-3 w-3 accent-text" />
            {testing ? '发送中...' : '测试提醒'}
          </button>
        </div>
      </div>

      {/* 2. 提醒方式与弹窗行为 */}
      <div
        className={`space-y-3 rounded-lg border border-white/10 bg-white/5 p-3 transition ${
          notificationConfig.enabled ? '' : 'pointer-events-none opacity-50'
        }`}
      >
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
          <Volume2 className="h-3.5 w-3.5 accent-text" />
          {showPopupOptions ? '提醒方式与弹窗' : '提醒方式'}
        </div>

        <div className="space-y-1.5">
          <div className="text-[11px] text-slate-300">提醒方式</div>
          <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-white/5 p-1">
            {DELIVERY_MODE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => patch({ deliveryMode: opt.id })}
                className={`rounded border py-1.5 text-[11px] transition ${
                  notificationConfig.deliveryMode === opt.id
                    ? 'accent-soft-active font-medium'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {showPopupOptions && (
          <>
            <div className="space-y-1.5 border-t border-white/10 pt-2.5">
              <div className="text-[11px] text-slate-300">弹窗位置</div>
              <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-white/5 p-1">
                {POPUP_POSITION_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => patch({ popupPosition: opt.id })}
                    className={`rounded border py-1 text-[11px] transition ${
                      notificationConfig.popupPosition === opt.id
                        ? 'accent-soft-active font-medium'
                        : 'border-transparent text-slate-400 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5 border-t border-white/10 pt-2.5">
              <div className="flex items-center justify-between text-[11px] text-slate-300">
                <span>自动关闭</span>
                <span className="text-[10.5px] text-slate-400">
                  {notificationConfig.autoDismissSec === 0
                    ? '常驻等待处理'
                    : `${notificationConfig.autoDismissSec} 秒`}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {AUTO_DISMISS_OPTIONS.map((opt) => {
                  const active = notificationConfig.autoDismissSec === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => patch({ autoDismissSec: opt.value })}
                      className={`rounded-full px-2.5 py-0.5 text-[10.5px] transition ${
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
              {notificationConfig.autoDismissSec > 0 && (
                <label className="mt-1.5 flex cursor-pointer items-center justify-between rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5">
                  <span className="text-[11px]">显示倒计时进度条</span>
                  <input
                    type="checkbox"
                    checked={notificationConfig.showDismissProgressBar ?? true}
                    onChange={(e) => patch({ showDismissProgressBar: e.target.checked })}
                    className="h-4 w-4 cursor-pointer"
                  />
                </label>
              )}
            </div>

            <label className="flex cursor-pointer items-center justify-between rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5">
              <span className="text-[11px]">弹窗提示音</span>
              <input
                type="checkbox"
                checked={notificationConfig.soundEnabled}
                onChange={(e) => patch({ soundEnabled: e.target.checked })}
                className="h-4 w-4 cursor-pointer"
              />
            </label>

            <div className="space-y-1.5 border-t border-white/10 pt-2.5">
              <div className="flex items-center justify-between text-[11px] text-slate-300">
                <span>默认稍后提醒</span>
                <span className="text-[10.5px] text-slate-400">
                  {notificationConfig.defaultSnoozeMinutes >= 60
                    ? `${notificationConfig.defaultSnoozeMinutes / 60} 小时`
                    : `${notificationConfig.defaultSnoozeMinutes} 分钟`}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {SNOOZE_OPTIONS.map((opt) => {
                  const active = notificationConfig.defaultSnoozeMinutes === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => patch({ defaultSnoozeMinutes: opt.value })}
                      className={`rounded-full px-2.5 py-0.5 text-[10.5px] transition ${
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
          </>
        )}
      </div>

      {/* 3. 触发规则与免打扰 */}
      <div
        className={`space-y-3 rounded-lg border border-white/10 bg-white/5 p-3 transition ${
          notificationConfig.enabled ? '' : 'pointer-events-none opacity-50'
        }`}
      >
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
          <Bell className="h-3.5 w-3.5 accent-text" />
          触发规则与免打扰
        </div>

        <div className="space-y-1.5">
          <div className="text-[11px] text-slate-300">新建事项默认提醒</div>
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

        <label className="flex cursor-pointer items-center justify-between rounded-md border border-white/10 bg-white/5 px-2.5 py-1.5">
          <span className="text-[11px]">未设提醒的到期事项也准时提醒</span>
          <input
            type="checkbox"
            checked={notificationConfig.notifyOnDueWithoutReminder}
            onChange={(e) => patch({ notifyOnDueWithoutReminder: e.target.checked })}
            className="h-4 w-4 cursor-pointer"
          />
        </label>

        <div className="space-y-2 rounded-md border border-white/10 bg-white/5 p-2.5">
          <label className="flex cursor-pointer items-center justify-between">
            <span className="flex items-center gap-1.5 text-[11px] font-medium text-slate-100">
              <Moon className="h-3.5 w-3.5 accent-text" />
              免打扰时段
            </span>
            <input
              type="checkbox"
              checked={notificationConfig.quietHoursEnabled}
              onChange={(e) => patch({ quietHoursEnabled: e.target.checked })}
              className="h-4 w-4 shrink-0 cursor-pointer"
            />
          </label>

          {notificationConfig.quietHoursEnabled && (
            <div className="grid grid-cols-2 gap-2.5 border-t border-white/10 pt-2">
              <div>
                <div className="mb-1 text-[10.5px] text-slate-400">开始时间</div>
                <TimePickerField
                  value={notificationConfig.quietHoursStart || '23:00'}
                  onChange={(hhmm) => patch({ quietHoursStart: hhmm || '23:00' })}
                  placeholder="23:00"
                />
              </div>
              <div>
                <div className="mb-1 text-[10.5px] text-slate-400">结束时间</div>
                <TimePickerField
                  value={notificationConfig.quietHoursEnd || '08:00'}
                  onChange={(hhmm) => patch({ quietHoursEnd: hhmm || '08:00' })}
                  placeholder="08:00"
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
