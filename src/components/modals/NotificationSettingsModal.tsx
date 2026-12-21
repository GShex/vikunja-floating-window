import React, { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Bell, BellRing, Moon, Send, Volume2 } from 'lucide-react';
import {
  NotificationConfig,
  ReminderDeliveryMode,
  ReminderPopupPosition,
} from '../../types/widget';
import { TimePickerField } from '../editor/DateTimePickerPopover';

interface NotificationSettingsModalProps {
  notificationConfig: NotificationConfig;
  onUpdateNotificationConfig: (next: NotificationConfig) => void;
}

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
  { value: 5, label: '5秒' },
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

const DUE_REMINDER_TIME_PRESETS = [
  { label: '09:00', value: '09:00' },
  { label: '12:00', value: '12:00' },
  { label: '15:00', value: '15:00' },
  { label: '18:00', value: '18:00' },
  { label: '21:00', value: '21:00' },
];

export const NotificationSettingsModal: React.FC<NotificationSettingsModalProps> = ({
  notificationConfig,
  onUpdateNotificationConfig,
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
        <div className="flex items-center gap-1.5 text-[11px] font-medium text-slate-200">
          <BellRing className="h-3.5 w-3.5 accent-text" />
          通知总开关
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
              <div className="text-[11px] text-slate-300">自动关闭</div>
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
              <div className="text-[11px] text-slate-300">默认稍后提醒</div>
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

        <div className="space-y-2 rounded-md border border-white/10 bg-white/5 p-2.5">
          <label className="flex cursor-pointer items-center justify-between">
            <span className="text-[11px] font-medium text-slate-100">
              未设提醒的到期事项也准时提醒
            </span>
            <input
              type="checkbox"
              checked={notificationConfig.notifyOnDueWithoutReminder}
              onChange={(e) => patch({ notifyOnDueWithoutReminder: e.target.checked })}
              className="h-4 w-4 shrink-0 cursor-pointer"
            />
          </label>

          {notificationConfig.notifyOnDueWithoutReminder && (
            <div className="space-y-1.5 border-t border-white/10 pt-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-300">未设提醒的到期事项的提醒时间</span>
                <span className="text-[10px] text-slate-400">仅无具体截止时间时生效</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {DUE_REMINDER_TIME_PRESETS.map((opt) => {
                  const current = notificationConfig.dueWithoutReminderTime || '09:00';
                  const active = current === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => patch({ dueWithoutReminderTime: opt.value })}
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
                      DUE_REMINDER_TIME_PRESETS.some(
                        (o) => o.value === (notificationConfig.dueWithoutReminderTime || '09:00'),
                      )
                        ? ''
                        : notificationConfig.dueWithoutReminderTime || ''
                    }
                    onChange={(hhmm) => patch({ dueWithoutReminderTime: hhmm || '09:00' })}
                    placeholder="自定义时间"
                  />
                </div>
              </div>
            </div>
          )}
        </div>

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
