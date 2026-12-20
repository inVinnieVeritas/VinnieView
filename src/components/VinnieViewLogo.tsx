import React from 'react';

interface VinnieViewLogoProps {
  size?: number;
  className?: string;
}

/**
 * Official VinnieView glossy squircle brand icon with transparent outer corners
 * and a rounded-[7px] overflow-hidden clip safeguard.
 */
export function VinnieViewLogo({ size = 28, className = '' }: VinnieViewLogoProps) {
  return (
    <span
      style={{ width: size, height: size }}
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[7px] select-none ${className}`}
    >
      <img
        src={`${import.meta.env.BASE_URL}vinnieview-icon.png`}
        alt="VinnieView"
        width={size}
        height={size}
        draggable={false}
        className="h-full w-full object-contain"
      />
    </span>
  );
}
