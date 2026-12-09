import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { BackdropEffect } from '../../types/widget';

interface DesktopWallpaperPayload {
  version: number;
  dataUrl: string | null;
  fitMode: 'cover' | 'contain' | 'fill' | 'tile' | 'center' | string;
  fallbackColor: string;
}

interface MonitorBoundsPayload {
  x: number;
  y: number;
  width: number;
  height: number;
  scaleFactor: number;
  isPrimary: boolean;
}

interface WallpaperBlurBackdropProps {
  backdrop: BackdropEffect;
  tintRgba: string;
  blurIntensity: number;
}

// 细腻磨砂噪点纹理（用于模拟真实 Fluent Acrylic 磨砂颗粒感）
const ACRYLIC_NOISE_SVG = `url("data:image/svg+xml,%3Csvg viewBox='0 0 180 180' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.82' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.55'/%3E%3C/svg%3E")`;

export const WallpaperBlurBackdrop: React.FC<WallpaperBlurBackdropProps> = ({
  backdrop,
  tintRgba,
  blurIntensity,
}) => {
  const [wallpaper, setWallpaper] = useState<DesktopWallpaperPayload | null>(null);
  const [monitors, setMonitors] = useState<MonitorBoundsPayload[]>([]);
  const [winGeom, setWinGeom] = useState<{
    x: number;
    y: number;
    scale: number;
  }>({ x: 0, y: 0, scale: 1 });

  const needWallpaper = blurIntensity > 0;

  useEffect(() => {
    if (!needWallpaper) return;
    let alive = true;

    const loadAll = async () => {
      try {
        const [wp, mons, pos, scale] = await Promise.all([
          invoke<DesktopWallpaperPayload>('get_desktop_wallpaper'),
          invoke<MonitorBoundsPayload[]>('get_monitors_layout'),
          getCurrentWindow().outerPosition(),
          getCurrentWindow().scaleFactor(),
        ]);
        if (!alive) return;
        setWallpaper(wp);
        setMonitors(mons);
        setWinGeom({ x: pos.x, y: pos.y, scale: scale || 1 });
      } catch {
        // ignore
      }
    };

    loadAll();

    // 每 15s 检查桌面壁纸是否更换，更换才重新加载
    const versionTimer = window.setInterval(async () => {
      try {
        const ver = await invoke<number>('get_wallpaper_version');
        if (!alive) return;
        setWallpaper((prev) => {
          if (prev && prev.version === ver) return prev;
          invoke<DesktopWallpaperPayload>('get_desktop_wallpaper')
            .then((next) => {
              if (alive) setWallpaper(next);
            })
            .catch(() => {});
          return prev;
        });
      } catch {
        // ignore
      }
    }, 15_000);

    const win = getCurrentWindow();
    const unlistenMoved = win.onMoved((ev) => {
      if (alive) {
        setWinGeom((prev) => ({ ...prev, x: ev.payload.x, y: ev.payload.y }));
      }
    });
    const unlistenScale = win.onScaleChanged((ev) => {
      if (alive) {
        setWinGeom((prev) => ({ ...prev, scale: ev.payload.scaleFactor || 1 }));
      }
    });

    return () => {
      alive = false;
      window.clearInterval(versionTimer);
      unlistenMoved.then((fn) => fn());
      unlistenScale.then((fn) => fn());
    };
  }, [needWallpaper]);

  // 无模糊：仅渲染纯净透明 / 半透明底色，壁纸 100% 原生透出
  if (!needWallpaper || !wallpaper?.dataUrl) {
    return (
      <div
        className="pointer-events-none absolute inset-0 rounded-[10px]"
        style={{ backgroundColor: tintRgba }}
      />
    );
  }

  // 计算当前浮窗所在的显示器几何信息（以物理像素换算至逻辑像素）
  const activeMonitor =
    monitors.find(
      (m) =>
        winGeom.x >= m.x - 40 &&
        winGeom.x < m.x + m.width + 40 &&
        winGeom.y >= m.y - 40 &&
        winGeom.y < m.y + m.height + 40,
    ) ||
    monitors.find((m) => m.isPrimary) ||
    monitors[0];

  const scale = activeMonitor?.scaleFactor || winGeom.scale || 1;
  const monX = activeMonitor?.x ?? 0;
  const monY = activeMonitor?.y ?? 0;
  const monW = (activeMonitor?.width ?? 1920) / scale;
  const monH = (activeMonitor?.height ?? 1080) / scale;
  const offsetX = (winGeom.x - monX) / scale;
  const offsetY = (winGeom.y - monY) / scale;

  const isAcrylic = backdrop === 'acrylic';
  // 透明模式支持 0 ~ 36px 连续高斯模糊；亚克力支持 2 ~ 44px 强磨砂模糊
  const blurPx = isAcrylic
    ? Math.max(2, (blurIntensity / 100) * 44)
    : (blurIntensity / 100) * 36;

  const wallpaperSurfaceStyle: React.CSSProperties = {
    position: 'absolute',
    left: `${-offsetX}px`,
    top: `${-offsetY}px`,
    width: `${monW}px`,
    height: `${monH}px`,
    backgroundColor: wallpaper.fallbackColor || '#0d1410',
    backgroundImage: `url("${wallpaper.dataUrl}")`,
    backgroundPosition: 'center center',
    backgroundRepeat: wallpaper.fitMode === 'tile' ? 'repeat' : 'no-repeat',
    backgroundSize:
      wallpaper.fitMode === 'fill'
        ? '100% 100%'
        : wallpaper.fitMode === 'contain'
          ? 'contain'
          : wallpaper.fitMode === 'tile' || wallpaper.fitMode === 'center'
            ? 'auto'
            : 'cover',
  };

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-[10px]">
      {/* 底层垫放无模糊同坐标壁纸，消除容器边缘 blur 的半透明羽化暗边 */}
      <div style={wallpaperSurfaceStyle} />

      {/* GPU 实时高斯模糊 / 亚克力饱和增艳层（扩展边界确保边缘模糊饱满） */}
      <div
        style={{
          ...wallpaperSurfaceStyle,
          filter: isAcrylic
            ? `blur(${blurPx.toFixed(1)}px) saturate(145%) contrast(1.03)`
            : `blur(${blurPx.toFixed(1)}px)`,
          transform: 'translateZ(0)',
        }}
      />

      {/* 亚克力专属细腻磨砂噪点纹理 + 微高光内描边 */}
      {isAcrylic && (
        <div
          className="absolute inset-0"
          style={{
            backgroundImage: ACRYLIC_NOISE_SVG,
            opacity: 0.055,
            mixBlendMode: 'overlay',
          }}
        />
      )}

      {/* 独立的纯正色彩与不透明度遮罩 */}
      <div
        className="absolute inset-0 rounded-[10px]"
        style={{
          backgroundColor: tintRgba,
          boxShadow: isAcrylic
            ? 'inset 0 0 0 1px rgba(255, 255, 255, 0.14)'
            : undefined,
        }}
      />
    </div>
  );
};
