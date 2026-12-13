import { useEffect, useState } from 'react';

export const POPOVER_TRANSITION_CLASS =
  'origin-center transition-[opacity,transform] duration-150 ease-out';

export function getPopoverVisibilityClass(visible: boolean): string {
  return visible ? 'scale-100 opacity-100' : 'pointer-events-none scale-[0.96] opacity-0';
}

export function getPopoverTransitionClasses(visible: boolean): string {
  return `${POPOVER_TRANSITION_CLASS} ${getPopoverVisibilityClass(visible)}`;
}

export function usePopoverPresence(open: boolean, durationMs = 160) {
  const [mounted, setMounted] = useState(open);
  const [visible, setVisible] = useState(open);

  useEffect(() => {
    let raf1 = 0;
    let raf2 = 0;
    let timer = 0;
    if (open) {
      setMounted(true);
      raf1 = window.requestAnimationFrame(() => {
        raf2 = window.requestAnimationFrame(() => setVisible(true));
      });
    } else {
      setVisible(false);
      timer = window.setTimeout(() => setMounted(false), durationMs);
    }
    return () => {
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
      if (timer) window.clearTimeout(timer);
    };
  }, [open, durationMs]);

  return { mounted, visible };
}
