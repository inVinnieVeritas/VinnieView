import React, { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { TimeframeInterval } from '../types/trading';
import {
  MOBILE_INTRADAY_INTERVALS,
  MOBILE_PRIMARY_INTERVALS,
  resolveMobileIntradayTriggerState,
} from '../utils/mobileChart';

interface MobileChartFooterBarProps {
  interval: TimeframeInterval;
  onSelectInterval: (interval: TimeframeInterval) => void;
  percentageScale: boolean;
  isLogScale: boolean;
  onTogglePercentScale: () => void;
  onToggleLogScale: () => void;
  onResetView: () => void;
}

/**
 * Slim mobile-only (`< 768px`) chart footer seated directly between the chart X-axis
 * and the mobile bottom navigation bar. Provides direct one-tap candle intervals
 * (`1h`, `4h`, `1D`, `1W`, `1M`), an upward intraday popover (`1m`, `5m`, `15m`),
 * and spacious, bezel-safe `%`, `log`, and `auto` controls.
 */
export const MobileChartFooterBar: React.FC<MobileChartFooterBarProps> = ({
  interval,
  onSelectInterval,
  percentageScale,
  isLogScale,
  onTogglePercentScale,
  onToggleLogScale,
  onResetView,
}) => {
  const [intradayOpen, setIntradayOpen] = useState(false);
  const intradayMenuRef = useRef<HTMLDivElement | null>(null);
  const intradayState = resolveMobileIntradayTriggerState(interval);

  useEffect(() => {
    if (!intradayOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (target && intradayMenuRef.current?.contains(target)) {
        return;
      }
      setIntradayOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIntradayOpen(false);
      }
    };

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [intradayOpen]);

  return (
    <footer
      data-testid="mobile-chart-footer-bar"
      className="relative flex h-9 shrink-0 items-center justify-between gap-2 border-t border-white/10 bg-[#131722] pl-2 pr-3 select-none md:hidden"
    >
      {/* Left: One-tap primary candle intervals + compact upward intraday popover */}
      <div
        className="flex min-w-0 items-center gap-0.5"
        role="group"
        aria-label="Mobile candle timeframe"
      >
        {MOBILE_PRIMARY_INTERVALS.map((tf) => {
          const active = interval === tf.value;
          return (
            <button
              key={tf.value}
              type="button"
              data-testid={`mobile-tf-${tf.value}`}
              aria-pressed={active}
              onClick={() => {
                setIntradayOpen(false);
                onSelectInterval(tf.value);
              }}
              className={`flex h-7 shrink-0 items-center justify-center rounded px-1.5 font-mono text-[11.5px] leading-none font-medium transition-colors active:scale-95 ${
                active
                  ? 'bg-[#2962ff]/20 text-[#60a5fa]'
                  : 'text-[#9ca3af] hover:bg-white/[0.06] hover:text-white'
              }`}
            >
              {tf.label}
            </button>
          );
        })}

        <div ref={intradayMenuRef} className="relative shrink-0">
          <button
            type="button"
            data-testid="mobile-tf-intraday-toggle"
            aria-expanded={intradayOpen}
            aria-haspopup="menu"
            aria-label={
              intradayState.label
                ? `Intraday timeframe (${intradayState.label} selected)`
                : 'Select intraday timeframe (1m, 5m, 15m)'
            }
            onClick={() => setIntradayOpen((prev) => !prev)}
            className={`flex h-7 items-center justify-center gap-0.5 rounded px-1.5 font-mono text-[11.5px] leading-none font-medium transition-colors active:scale-95 ${
              intradayState.isIntradayActive || intradayOpen
                ? 'bg-[#2962ff]/20 text-[#60a5fa]'
                : 'text-[#9ca3af] hover:bg-white/[0.06] hover:text-white'
            }`}
          >
            {intradayState.label && <span>{intradayState.label}</span>}
            <ChevronDown
              className={`h-3 w-3 shrink-0 transition-transform ${
                intradayOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          {intradayOpen && (
            <div
              data-testid="mobile-tf-intraday-menu"
              role="menu"
              aria-label="Intraday timeframes"
              className="absolute bottom-full left-0 z-30 mb-1.5 flex items-center gap-1 rounded-md border border-white/15 bg-[#181c27]/95 p-1 shadow-xl backdrop-blur-sm"
            >
              {MOBILE_INTRADAY_INTERVALS.map((tf) => {
                const active = interval === tf.value;
                return (
                  <button
                    key={tf.value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    data-testid={`mobile-tf-${tf.value}`}
                    onClick={() => {
                      onSelectInterval(tf.value);
                      setIntradayOpen(false);
                    }}
                    className={`flex h-7 min-w-[36px] items-center justify-center rounded px-2 font-mono text-[11.5px] leading-none font-medium transition-colors active:scale-95 ${
                      active
                        ? 'bg-[#2962ff]/25 text-[#60a5fa]'
                        : 'text-[#d1d4dc] hover:bg-white/10 hover:text-white'
                    }`}
                  >
                    {tf.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Right: Spacious, bezel-safe %, log, and auto scale controls */}
      <div
        className="flex shrink-0 items-center gap-2"
        role="group"
        aria-label="Mobile price scale mode"
      >
        <button
          type="button"
          data-testid="mobile-price-scale-pct"
          aria-label="Toggle percentage price scale"
          aria-pressed={percentageScale}
          onClick={onTogglePercentScale}
          className={`flex h-7 min-w-[34px] items-center justify-center rounded px-2.5 font-mono text-[11.5px] leading-none font-medium transition-colors active:scale-95 ${
            percentageScale
              ? 'bg-[#2962ff]/20 text-[#60a5fa]'
              : 'text-[#9ca3af] hover:bg-white/[0.06] hover:text-white'
          }`}
        >
          %
        </button>
        <button
          type="button"
          data-testid="mobile-price-scale-log"
          aria-label={
            isLogScale
              ? 'Price axis scale: Logarithmic. Tap to switch to Normal scale'
              : 'Price axis scale: Normal. Tap to switch to Logarithmic scale'
          }
          aria-pressed={isLogScale}
          onClick={onToggleLogScale}
          className={`flex h-7 min-w-[34px] items-center justify-center rounded px-2.5 font-mono text-[11.5px] leading-none font-medium transition-colors active:scale-95 ${
            isLogScale
              ? 'bg-[#2962ff]/20 text-[#60a5fa]'
              : 'text-[#9ca3af] hover:bg-white/[0.06] hover:text-white'
          }`}
        >
          log
        </button>
        <button
          type="button"
          data-testid="mobile-reset-view-btn"
          aria-label="Reset View and Auto-Fit chart"
          onClick={onResetView}
          className="flex h-7 min-w-[34px] items-center justify-center rounded px-2.5 font-mono text-[11.5px] leading-none font-medium text-[#9ca3af] transition-colors hover:bg-white/[0.06] hover:text-white active:scale-95"
        >
          auto
        </button>
      </div>
    </footer>
  );
};
