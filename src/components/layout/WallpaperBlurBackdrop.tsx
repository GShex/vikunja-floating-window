import React from 'react';
import { BackdropEffect } from '../../types/widget';

interface WallpaperBlurBackdropProps {
  backdrop: BackdropEffect;
  tintRgba: string;
  blurIntensity: number;
}

// 细腻磨砂噪点纹理（用于叠加在原生 DWM 实时模糊之上增强 Fluent Acrylic 磨砂质感）
const ACRYLIC_NOISE_SVG = `url("data:image/svg+xml,%3Csvg viewBox='0 0 180 180' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.82' numOctaves='3' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)' opacity='0.55'/%3E%3C/svg%3E")`;

export const WallpaperBlurBackdrop: React.FC<WallpaperBlurBackdropProps> = ({
  backdrop,
  tintRgba,
  blurIntensity,
}) => {
  const hasBlur = blurIntensity > 0;
  const isAcrylic = backdrop === 'acrylic' && hasBlur;
  // 启用原生 DWM 实时模糊时 Win11 DWM 会按 8px 圆角裁切，前景层同步使用 rounded-[8px]
  const radiusClass = hasBlur ? 'rounded-[8px]' : 'rounded-[10px]';
  const noiseOpacity = isAcrylic
    ? Math.min(0.08, Math.max(0.025, (blurIntensity / 100) * 0.075))
    : 0;

  return (
    <div className={`pointer-events-none absolute inset-0 overflow-hidden ${radiusClass}`}>
      {isAcrylic && (
        <div
          className="absolute inset-0"
          style={{
            backgroundImage: ACRYLIC_NOISE_SVG,
            opacity: noiseOpacity,
            mixBlendMode: 'overlay',
          }}
        />
      )}

      <div
        className={`absolute inset-0 ${radiusClass}`}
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
