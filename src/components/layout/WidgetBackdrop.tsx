import React from 'react';

interface WidgetBackdropProps {
  tintRgba: string;
}

export const WidgetBackdrop: React.FC<WidgetBackdropProps> = ({ tintRgba }) => {
  return (
    <div
      className="pointer-events-none absolute inset-0 rounded-[10px]"
      style={{ backgroundColor: tintRgba }}
    />
  );
};
