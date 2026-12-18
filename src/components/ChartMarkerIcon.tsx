import React from 'react';
import { getChartMarkerDataUri, getChartMarkerLabel } from '../utils/chartMarkerIcons';

interface ChartMarkerIconProps {
  symbol: string;
  size?: number;
  className?: string;
  decorative?: boolean;
}

export function ChartMarkerIcon({
  symbol,
  size = 20,
  className = '',
  decorative = true,
}: ChartMarkerIconProps) {
  const dataUri = getChartMarkerDataUri(symbol);
  const label = getChartMarkerLabel(symbol);

  if (!dataUri) {
    return (
      <span
        aria-hidden={decorative || undefined}
        aria-label={decorative ? undefined : label}
        className={`inline-flex shrink-0 items-center justify-center leading-none select-none ${className}`}
        style={{
          width: size,
          height: size,
          fontSize: Math.round(size * 0.85),
          filter: 'drop-shadow(0 1px 2px rgba(0, 0, 0, 0.65))',
        }}
      >
        {symbol}
      </span>
    );
  }

  return (
    <img
      src={dataUri}
      width={size}
      height={size}
      alt={decorative ? '' : label}
      aria-hidden={decorative || undefined}
      draggable={false}
      className={`inline-block shrink-0 object-contain select-none drop-shadow-[0_1.5px_2.5px_rgba(0,0,0,0.68)] ${className}`}
      style={{ width: size, height: size }}
    />
  );
}
