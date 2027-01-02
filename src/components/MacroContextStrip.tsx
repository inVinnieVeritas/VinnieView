import React, { useEffect, useMemo, useState } from 'react';
import { X } from 'lucide-react';
import type { MacroStripItem, MacroStripResponse } from '../types/trading';
import { useSymbolQuote } from '../services/quoteStore';
import { buildDemoMacroStrip } from '../utils/demoMode';
import { formatSymbolDisplay } from '../utils/market';
import {
  computeVsBtcSpread,
  isBtcMacroSymbol,
  MACRO_SKELETON_CRYPTO_LABELS,
  MACRO_SKELETON_TRADITIONAL_LABELS,
  orderMacroStripItems,
} from '../utils/macroStrip';

const MACRO_REFRESH_INTERVAL_MS = 60_000;

interface MacroContextStripProps {
  isOpen: boolean;
  demoMode?: boolean;
  activeSymbol: string;
  activeChangePct?: number | null;
  isChartActive?: boolean;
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

export function MacroContextStrip({
  isOpen,
  demoMode = false,
  activeSymbol,
  activeChangePct,
  isChartActive = true,
  onSelectSymbol,
  onClose,
}: MacroContextStripProps) {
  const [stripData, setStripData] = useState<MacroStripResponse | null>(() =>
    demoMode ? buildDemoMacroStrip() : null
  );
  const [loading, setLoading] = useState(false);
  const activeQuote = useSymbolQuote(isOpen ? activeSymbol : null);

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

  const items = stripData?.items ?? [];
  const orderedGroups = useMemo(() => orderMacroStripItems(items), [items]);

  if (!isOpen) return null;

  const normalizedActive = activeSymbol.trim().toUpperCase();
  const isBtcActive = isChartActive && isBtcMacroSymbol(activeSymbol);
  const btcMacroItem = orderedGroups.crypto.find((item) => item.id === 'BTC') ?? null;

  const matchingStripItem = items.find(
    (item) => item.chartSymbol !== null && item.chartSymbol.toUpperCase() === normalizedActive
  );

  const resolvedActiveChangePct =
    typeof activeChangePct === 'number' && Number.isFinite(activeChangePct)
      ? activeChangePct
      : activeQuote && Number.isFinite(activeQuote.changePct)
        ? activeQuote.changePct
        : activeQuote && typeof activeQuote.change24h === 'number' && Number.isFinite(activeQuote.change24h)
          ? activeQuote.change24h
          : matchingStripItem &&
              typeof matchingStripItem.changePct === 'number' &&
              Number.isFinite(matchingStripItem.changePct)
            ? matchingStripItem.changePct
            : null;

  const vsBtcSpread = computeVsBtcSpread({
    activeSymbol,
    activeChangePct: resolvedActiveChangePct,
    btcChangePct: btcMacroItem?.changePct ?? null,
    isChartActive,
  });

  const renderMacroItem = (item: MacroStripItem) => {
    const delta = formatMacroDelta(item);
    const deltaClass =
      delta.tone === 'up'
        ? 'text-[#089981]'
        : delta.tone === 'down'
          ? 'text-[#f23645]'
          : 'text-[#5d606b]';
    const isBtcItem = item.id === 'BTC';
    const isSelected = isBtcItem
      ? isBtcActive
      : isChartActive &&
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
      const buttonClasses = isBtcItem
        ? `my-[3px] flex h-[28px] shrink-0 items-center gap-2 rounded border px-2.5 transition-colors whitespace-nowrap ${
            isSelected
              ? 'border-[#2962ff]/50 bg-[#2962ff]/12 text-white'
              : 'border-transparent hover:bg-[#161a25]'
          }`
        : `flex h-[34px] shrink-0 items-center gap-2 px-3 transition-colors whitespace-nowrap ${
            isSelected ? 'bg-[#2962ff]/12 text-white' : 'hover:bg-[#161a25]'
          }`;

      return (
        <button
          key={item.id}
          type="button"
          data-testid={`macro-strip-item-${item.id.toLowerCase()}`}
          data-active={isSelected ? 'true' : 'false'}
          onClick={() => onSelectSymbol(item.chartSymbol!)}
          title={
            isBtcItem && isSelected
              ? `${item.name} — Currently viewing ${formatSymbolDisplay(activeSymbol)}`
              : `${item.name} — Click to open ${item.chartSymbol} chart`
          }
          aria-label={`${item.label} ${formatMacroPrice(item)} ${delta.text}.${
            isSelected ? ' Currently active chart.' : ' Click to open chart.'
          }`}
          className={buttonClasses}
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
  };

  return (
    <section
      data-testid="macro-context-strip"
      aria-label="Macro market context"
      className="z-30 flex min-h-[34px] shrink-0 items-center justify-between border-b border-[#2a2e39] bg-[#0b0e11] pl-4 select-none"
    >
      <div className="flex min-w-0 flex-1 items-center overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        <div
          data-testid="macro-strip-prefix"
          className="flex h-[34px] shrink-0 items-center pr-2.5"
        >
          <span className="text-[10px] font-semibold tracking-[0.12em] text-[#5d606b] uppercase">
            MACRO
          </span>
        </div>
        <span className="h-4 w-px shrink-0 bg-[#2a2e39]/80" aria-hidden="true" />

        {items.length === 0 && loading ? (
          <>
            <div className="flex shrink-0 items-center gap-1.5 pl-1.5 pr-1">
              {MACRO_SKELETON_CRYPTO_LABELS.map((label) => (
                <div
                  key={label}
                  className="flex h-[34px] shrink-0 items-center gap-2 px-2.5 whitespace-nowrap"
                >
                  <span className="text-[11px] font-semibold tracking-tight text-[#787b86]">
                    {label}
                  </span>
                  <span className="h-3 w-12 animate-pulse rounded bg-[#1e222d]" />
                  <span className="h-3 w-9 animate-pulse rounded bg-[#1e222d]" />
                </div>
              ))}
              <div className="flex w-[104px] shrink-0 items-center" aria-hidden="true" />
            </div>
            <span className="mx-1 h-4 w-px shrink-0 bg-[#2a2e39]/80" aria-hidden="true" />
            <div className="flex shrink-0 items-center divide-x divide-[#1e222d]">
              {MACRO_SKELETON_TRADITIONAL_LABELS.map((label) => (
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
              ))}
            </div>
          </>
        ) : (
          <>
            {orderedGroups.crypto.length > 0 && (
              <>
                <div className="flex shrink-0 items-center gap-1.5 pl-1.5 pr-1">
                  {orderedGroups.crypto.map(renderMacroItem)}
                  <div
                    data-testid="macro-strip-btc-context-slot"
                    className="flex w-[104px] shrink-0 items-center justify-start"
                  >
                    {isBtcActive ? (
                      <span
                        data-testid="macro-strip-btc-base-badge"
                        title="Active chart is the BTC macro benchmark"
                        className="inline-flex shrink-0 items-center rounded border border-[#2a2e39] bg-[#161a25] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#787b86] whitespace-nowrap"
                      >
                        Base
                      </span>
                    ) : vsBtcSpread ? (
                      <span
                        data-testid="macro-strip-vs-btc-badge"
                        title={`${formatSymbolDisplay(activeSymbol)} 24h change relative to BTC`}
                        className={`inline-flex shrink-0 items-center rounded border px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums whitespace-nowrap ${
                          vsBtcSpread.tone === 'up'
                            ? 'border-[#089981]/30 bg-[#089981]/10 text-[#26a69a]'
                            : vsBtcSpread.tone === 'down'
                              ? 'border-[#f23645]/30 bg-[#f23645]/10 text-[#ef5350]'
                              : 'border-[#2a2e39] bg-[#161a25] text-[#868993]'
                        }`}
                      >
                        {vsBtcSpread.text}
                      </span>
                    ) : null}
                  </div>
                </div>
                <span
                  data-testid="macro-strip-btc-divider"
                  className="mx-1 h-4 w-px shrink-0 bg-[#2a2e39]/80"
                  aria-hidden="true"
                />
              </>
            )}

            <div className="flex shrink-0 items-center divide-x divide-[#1e222d] pr-2">
              {orderedGroups.traditional.map(renderMacroItem)}
            </div>
          </>
        )}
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

