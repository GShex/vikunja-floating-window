import React, { useEffect, useRef, useState } from 'react';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { BellRing, Check, Clock, ExternalLink, X } from 'lucide-react';
import { VikunjaProject, VikunjaTask } from '../../types/vikunja';
import { NotificationConfig, ReminderAlertPayload, TaskColorMode } from '../../types/widget';
import { resolveProjectColor } from '../../utils/calendarGrid';

interface ReminderPopupWindowProps {
  alerts: ReminderAlertPayload[];
  closingSeq?: number | null;
  onFinalizeClose?: (closeSeq: number) => void;
  notificationConfig: NotificationConfig;
  tasks: VikunjaTask[];
  projects: VikunjaProject[];
  projectColors: Record<string, string>;
  defaultTaskColor?: string;
  taskColorMode?: TaskColorMode;
  onDismiss: (alertKey: string) => void;
  onClearAll: () => void;
  onSnooze: (alertKey: string, minutes: number) => void;
  onCompleteTask: (taskId: number, alertKey: string) => void;
  onViewTask: (task: VikunjaTask, alertKey: string) => void;
}

function playGentleChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const playTone = (freq: number, start: number, dur: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.linearRampToValueAtTime(0.075, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + dur);
    };

    playTone(1046.5, now, 0.16);
    playTone(1318.5, now + 0.12, 0.24);
    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 600);
  } catch {
    // ignore audio restrictions
  }
}

export const ReminderPopupWindow: React.FC<ReminderPopupWindowProps> = ({
  alerts,
  closingSeq = null,
  onFinalizeClose,
  notificationConfig,
  tasks,
  projects,
  projectColors,
  defaultTaskColor,
  taskColorMode = 'project',
  onDismiss,
  onClearAll,
  onSnooze,
  onCompleteTask,
  onViewTask,
}) => {
  const [hovered, setHovered] = useState(false);
  const [entered, setEntered] = useState(false);
  const seenKeysRef = useRef<Set<string>>(new Set());
  const barRef = useRef<HTMLDivElement | null>(null);
  const remainingMsRef = useRef<number>(notificationConfig.autoDismissSec * 1000);
  const onClearAllRef = useRef(onClearAll);
  const onFinalizeCloseRef = useRef(onFinalizeClose);
  const dismissTimerRef = useRef<number | null>(null);

  useEffect(() => {
    onClearAllRef.current = onClearAll;
  }, [onClearAll]);

  useEffect(() => {
    onFinalizeCloseRef.current = onFinalizeClose;
  }, [onFinalizeClose]);

  useEffect(() => {
    if (closingSeq !== null) {
      setEntered(false);
      const timer = window.setTimeout(() => {
        onFinalizeCloseRef.current?.(closingSeq);
      }, 340);
      return () => window.clearTimeout(timer);
    }

    if (alerts.length === 0) {
      return;
    }

    let raf1 = 0;
    let raf2 = 0;
    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => setEntered(true));
    });
    return () => {
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [closingSeq, alerts.length]);

  const showProgressBar =
    notificationConfig.autoDismissSec > 0 &&
    (notificationConfig.showDismissProgressBar ?? true);

  const syncBarVisual = () => {
    const totalMs = notificationConfig.autoDismissSec * 1000;
    const ratio = totalMs > 0 ? Math.max(0, Math.min(1, remainingMsRef.current / totalMs)) : 0;
    if (barRef.current) {
      barRef.current.style.transform = `scaleX(${ratio})`;
    }
  };

  useEffect(() => {
    let hasNew = false;
    for (const a of alerts) {
      if (!seenKeysRef.current.has(a.alertKey)) {
        seenKeysRef.current.add(a.alertKey);
        hasNew = true;
      }
    }
    if (hasNew) {
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
      remainingMsRef.current = notificationConfig.autoDismissSec * 1000;
      if (barRef.current) {
        barRef.current.style.transform = 'scaleX(1)';
      }
      if (notificationConfig.soundEnabled) {
        playGentleChime();
      }
    }
  }, [alerts, notificationConfig.autoDismissSec, notificationConfig.soundEnabled]);

  useEffect(() => {
    if (dismissTimerRef.current !== null) {
      window.clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    remainingMsRef.current = notificationConfig.autoDismissSec * 1000;
    if (barRef.current) {
      barRef.current.style.transform = 'scaleX(1)';
    }
  }, [notificationConfig.autoDismissSec]);

  useEffect(() => {
    if (showProgressBar) {
      syncBarVisual();
    }
  }, [showProgressBar]);

  useEffect(() => {
    if (dismissTimerRef.current !== null) {
      window.clearTimeout(dismissTimerRef.current);
      dismissTimerRef.current = null;
    }
    const totalMs = notificationConfig.autoDismissSec * 1000;
    if (totalMs <= 0 || alerts.length === 0 || hovered || closingSeq !== null) {
      return;
    }

    if (remainingMsRef.current <= 0) {
      if (barRef.current) {
        barRef.current.style.transform = 'scaleX(0)';
      }
      dismissTimerRef.current = window.setTimeout(() => {
        dismissTimerRef.current = null;
        onClearAllRef.current();
      }, 220);
      return () => {
        if (dismissTimerRef.current !== null) {
          window.clearTimeout(dismissTimerRef.current);
          dismissTimerRef.current = null;
        }
      };
    }

    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(100, Math.max(0, now - lastTime));
      lastTime = now;
      remainingMsRef.current = Math.max(0, remainingMsRef.current - dt);
      const ratio = Math.max(0, Math.min(1, remainingMsRef.current / totalMs));
      if (barRef.current) {
        barRef.current.style.transform = `scaleX(${ratio})`;
      }

      if (remainingMsRef.current <= 0) {
        dismissTimerRef.current = window.setTimeout(() => {
          dismissTimerRef.current = null;
          onClearAllRef.current();
        }, 220);
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
      }
      if (dismissTimerRef.current !== null) {
        window.clearTimeout(dismissTimerRef.current);
        dismissTimerRef.current = null;
      }
    };
  }, [notificationConfig.autoDismissSec, alerts.length, hovered, closingSeq]);

  const snoozeMins = Math.max(1, notificationConfig.defaultSnoozeMinutes || 10);
  const snoozeText = snoozeMins >= 60 ? `${snoozeMins / 60}小时` : `${snoozeMins}分`;
  const isClosing = closingSeq !== null;
  const popupPos = notificationConfig.popupPosition || 'bottom_right';
  const hiddenMotionClass =
    popupPos === 'top_right'
      ? 'opacity-0 -translate-y-2.5 scale-[0.98]'
      : popupPos === 'center'
        ? 'opacity-0 scale-[0.95]'
        : 'opacity-0 translate-y-2.5 scale-[0.98]';
  const motionClass = entered && !isClosing
    ? 'opacity-100 translate-y-0 scale-100'
    : hiddenMotionClass;
  const timingClass = isClosing
    ? 'transition-[opacity,transform] duration-[320ms] ease-in pointer-events-none'
    : 'transition-[opacity,transform] duration-[380ms] ease-out';

  return (
    <div
      onMouseEnter={() => {
        if (!isClosing) setHovered(true);
      }}
      onMouseLeave={() => setHovered(false)}
      className={`widget-glass-popover widget-glass-popover-standalone relative flex h-full w-full flex-col overflow-hidden rounded-xl text-xs text-slate-100 select-none will-change-[opacity,transform] ${timingClass} ${motionClass}`}
    >
      {/* 标题栏 */}
      <div
        onMouseDown={(e) => {
          if (e.button === 0 && !(e.target as HTMLElement).closest('button')) {
            getCurrentWindow().startDragging().catch(() => {});
          }
        }}
        className="flex h-10 shrink-0 cursor-move items-center justify-between px-3"
      >
        <div className="flex items-center gap-1.5 font-medium text-slate-100">
          <BellRing className="h-3.5 w-3.5 accent-text" />
          <span>待办提醒</span>
        </div>

        <div className="flex items-center gap-1">
          {alerts.length > 1 && (
            <button
              type="button"
              onClick={onClearAll}
              className="rounded px-2 py-0.5 text-[10.5px] text-slate-300 hover:bg-white/10 hover:text-white"
            >
              全部忽略
            </button>
          )}
          <button
            type="button"
            onClick={onClearAll}
            className="rounded p-1 text-slate-400 hover:bg-white/10 hover:text-white"
            title="关闭"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* 标题栏与下方列表的分割线 / 倒计时进度条 */}
      {showProgressBar ? (
        <div className="h-[2px] w-full shrink-0 overflow-hidden bg-white/10">
          <div
            ref={barRef}
            className="h-full w-full origin-left will-change-transform"
            style={{
              transform: 'scaleX(1)',
              backgroundColor: 'var(--widget-accent)',
            }}
          />
        </div>
      ) : (
        <div className="h-px w-full shrink-0 bg-white/10" />
      )}

      {/* 提醒列表 */}
      <div className="widget-scroll-hairline min-h-0 flex-1 space-y-2 overflow-y-auto p-2.5">
        {alerts.map((alert) => {
          const project = projects.find((p) => p.id === alert.projectId);
          const dotColor =
            resolveProjectColor(project, projectColors, defaultTaskColor, taskColorMode) ||
            defaultTaskColor ||
            'var(--widget-accent)';
          const matchedTask =
            alert.taskId > 0 ? tasks.find((t) => t.id === alert.taskId) : undefined;

          return (
            <div
              key={alert.alertKey}
              className="space-y-2 rounded-lg border border-white/10 bg-white/5 p-2.5"
            >
              <div className="flex items-center justify-between gap-2 text-[10.5px]">
                <span className="flex min-w-0 items-center gap-1.5 text-slate-300">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{ backgroundColor: dotColor }}
                  />
                  <span className="truncate">{alert.projectTitle}</span>
                </span>
                <span className="accent-text shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[10px]">
                  {alert.triggerLabel}
                </span>
              </div>

              <div className="truncate text-[13px] font-medium text-white" title={alert.title}>
                {alert.title}
              </div>

              <div className="text-[10.5px] text-slate-400">{alert.dueText}</div>

              <div className="flex flex-wrap items-center justify-between gap-1.5 pt-0.5">
                <div className="flex items-center gap-1.5">
                  {!alert.isTest && alert.taskId > 0 && (
                    <button
                      type="button"
                      onClick={() => onCompleteTask(alert.taskId, alert.alertKey)}
                      className="accent-solid-btn flex items-center gap-1 rounded px-2 py-1 text-[10.5px] font-semibold"
                    >
                      <Check className="h-3 w-3" /> 完成
                    </button>
                  )}
                  {matchedTask && (
                    <button
                      type="button"
                      onClick={() => onViewTask(matchedTask, alert.alertKey)}
                      className="flex items-center gap-1 rounded bg-white/10 px-2 py-1 text-[10.5px] text-slate-200 hover:bg-white/20"
                    >
                      <ExternalLink className="h-3 w-3" /> 查看
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onSnooze(alert.alertKey, snoozeMins)}
                    className="flex items-center gap-1 rounded bg-white/10 px-2 py-1 text-[10.5px] text-slate-200 hover:bg-white/20"
                  >
                    <Clock className="h-3 w-3" /> 稍后{snoozeText}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => onDismiss(alert.alertKey)}
                  className="rounded px-2 py-1 text-[10.5px] text-slate-400 hover:bg-white/10 hover:text-white"
                >
                  忽略
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
