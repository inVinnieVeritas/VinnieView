import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { MacroStripItem, MacroStripResponse } from '../types/trading';
import { buildDemoMacroStrip } from '../utils/demoMode';

const MACRO_REFRESH_INTERVAL_MS = 60_000;

interface MacroContextStripProps {
  isOpen: boolean;
  demoMode?: boolean;
  activeSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  onClose: () => void;
}

function formatMacroPrice(item: MacroStripItem): string {
  if (item.price === null || !Number.isFinite(item.price)) return '—';
  if (item.displayFormat === 'yield') {
    return `${item.price.toFixed(2)}%`;
  }
  if (item.displayFormat === 'index') {
    return item.price.toFixed(2);
  }
  const decimals = item.price >= 10_000 ? 0 : 2;
  return `$${item.price.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  })}`;
}

function formatMacroDelta(item: MacroStripItem): { text: string; tone: 'up' | 'down' | 'neutral' } {
  if (item.changeUnit === 'bps') {
    if (item.changeBps === null || !Number.isFinite(item.changeBps)) {
      return { text: '—', tone: 'neutral' };
    }
    const sign = item.changeBps > 0 ? '+' : '';
    return {
      text: `${sign}${item.changeBps.toFixed(1)} bps`,
      tone: item.changeBps >= 0 ? 'up' : 'down',
    };
  }
  if (item.changePct === null || !Number.isFinite(item.changePct)) {
    return { text: '—', tone: 'neutral' };
  }
  const sign = item.changePct > 0 ? '+' : '';
  return {
    text: `${sign}${item.changePct.toFixed(2)}%`,
    tone: item.changePct >= 0 ? 'up' : 'down',
  };
}

function MacroSparkline({
  points,
  tone,
}: {
  points: number[];
  tone: 'up' | 'down' | 'neutral';
}) {
  if (points.length < 2) {
    return <span className="inline-block h-3.5 w-9 shrink-0" aria-hidden="true" />;
  }

  const width = 36;
  const height = 14;
  const padY = 1.5;
  let min = points[0];
  let max = points[0];
  for (let i = 1; i < points.length; i++) {
    if (points[i] < min) min = points[i];
    if (points[i] > max) max = points[i];
  }
  const span = max - min;
  const usableH = height - padY * 2;

  const coords = points
    .map((v, idx) => {
      const x = (idx / (points.length - 1)) * width;
      const y =
        span > 1e-9 ? padY + usableH - ((v - min) / span) * usableH : height / 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const stroke =
    tone === 'up' ? '#089981' : tone === 'down' ? '#f23645' : '#787b86';

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      className="shrink-0 overflow-visible"
      aria-hidden="true"
    >
      <polyline
        fill="none"
        stroke={stroke}
        strokeWidth={1.35}
        strokeLinecap="round"
        strokeLinejoin="round"
        points={coords}
      />
    </svg>
  );
}

const SKELETON_LABELS = ['BTC/USD', 'SPY', 'QQQ', 'GLD', 'DXY', '10Y Yield'];

export function MacroContextStrip({
  isOpen,
  demoMode = false,
  activeSymbol,
  onSelectSymbol,
  onClose,
}: MacroContextStripProps) {
  const [stripData, setStripData] = useState<MacroStripResponse | null>(() =>
    demoMode ? buildDemoMacroStrip() : null
  );
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!isOpen) return;

    if (demoMode) {
      setStripData(buildDemoMacroStrip());
      setLoading(false);
      return;
    }

    let cancelled = false;
    let activeController: AbortController | null = null;

    const fetchMacroStrip = async (isInitial: boolean) => {
      if (activeController) {
        activeController.abort();
      }
      const controller = new AbortController();
      activeController = controller;
      if (isInitial) {
        setLoading(true);
      }
      try {
        const res = await fetch('/api/macro/strip', {
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        });
        if (!res.ok) return;
        const json = (await res.json()) as MacroStripResponse;
        if (!cancelled && json && Array.isArray(json.items)) {
          setStripData(json);
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        // Keep last good data silently on transient network errors
      } finally {
        if (!cancelled && isInitial) {
          setLoading(false);
        }
      }
    };

    void fetchMacroStrip(true);
    const intervalId = window.setInterval(() => {
      void fetchMacroStrip(false);
    }, MACRO_REFRESH_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      if (activeController) {
        activeController.abort();
      }
    };
  }, [isOpen, demoMode]);

  if (!isOpen) return null;

  const normalizedActive = activeSymbol.trim().toUpperCase();
  const items = stripData?.items ?? [];

  return (
    <section
      data-testid="macro-context-strip"
      aria-label="Macro market context"
      className="z-30 flex min-h-[34px] shrink-0 items-center justify-between border-b border-[#2a2e39] bg-[#0b0e11] pl-3 select-none"
    >
      <div className="flex min-w-0 flex-1 items-center divide-x divide-[#1e222d] overflow-x-auto no-scrollbar">
        {items.length === 0 && loading
          ? SKELETON_LABELS.map((label) => (
              <div
                key={label}
                className="flex h-[34px] shrink-0 items-center gap-2 px-3 whitespace-nowrap"
              >
                <span className="text-[11px] font-semibold tracking-tight text-[#787b86]">
                  {label}
                </span>
                <span className="h-3 w-12 animate-pulse rounded bg-[#1e222d]" />
                <span className="h-3 w-9 animate-pulse rounded bg-[#1e222d]" />
              </div>
            ))
          : items.map((item) => {
              const delta = formatMacroDelta(item);
              const deltaClass =
                delta.tone === 'up'
                  ? 'text-[#089981]'
                  : delta.tone === 'down'
                    ? 'text-[#f23645]'
                    : 'text-[#5d606b]';
              const isSelected =
                item.chartSymbol !== null &&
                item.chartSymbol.toUpperCase() === normalizedActive;

              const content = (
                <>
                  <span
                    className={`text-[11px] font-semibold tracking-tight ${
                      isSelected ? 'text-[#5b8cff]' : 'text-[#9ea3b0]'
                    }`}
                  >
                    {item.label}
                  </span>
                  <span className="font-mono text-xs font-medium text-[#f8fafc] tabular-nums">
                    {formatMacroPrice(item)}
                  </span>
                  <span className={`font-mono text-[11px] font-medium tabular-nums ${deltaClass}`}>
                    {delta.text}
                  </span>
                  <MacroSparkline points={item.sparkline} tone={delta.tone} />
                </>
              );

              if (item.chartSymbol) {
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-testid={`macro-strip-item-${item.id.toLowerCase()}`}
                    onClick={() => onSelectSymbol(item.chartSymbol!)}
                    title={`${item.name} — Click to open ${item.chartSymbol} chart`}
                    aria-label={`${item.label} ${formatMacroPrice(item)} ${delta.text}. Click to open chart.`}
                    className={`flex h-[34px] shrink-0 items-center gap-2 px-3 transition-colors whitespace-nowrap ${
                      isSelected
                        ? 'bg-[#2962ff]/12 text-white'
                        : 'hover:bg-[#161a25]'
                    }`}
                  >
                    {content}
                  </button>
                );
              }

              return (
                <div
                  key={item.id}
                  data-testid={`macro-strip-item-${item.id.toLowerCase()}`}
                  title={`${item.name} (${item.upstreamSymbol}) — Macro reference`}
                  className="flex h-[34px] shrink-0 cursor-default items-center gap-2 px-3 whitespace-nowrap"
                >
                  {content}
                </div>
              );
            })}
      </div>

      <button
        type="button"
        data-testid="macro-strip-close-btn"
        onClick={onClose}
        title="Hide Macro Strip"
        aria-label="Hide Macro Strip"
        className="flex h-[34px] w-8 shrink-0 items-center justify-center border-l border-[#2a2e39] text-[#787b86] transition-colors hover:bg-[#1e222d] hover:text-white"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </section>
  );
}
