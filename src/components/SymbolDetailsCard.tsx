import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type { MarketPair, StockSearchResult, TickerQuote } from '../types/trading';
import {
  formatPercent,
  formatPrice,
  formatSymbolDisplay,
  formatVolume,
  getCurrencySymbol,
  getSymbolChainBadge,
  getSymbolVenueLabel,
  isFuturesSymbol,
  isStockSymbol,
} from '../utils/market';
import { AssetIcon } from './AssetIcon';

export interface ActiveBarsSummary {
  high: number;
  low: number;
  volume: number;
}

interface SymbolDetailsCardProps {
  symbol: string;
  pair?: MarketPair;
  stockInfo?: StockSearchResult;
  quote?: TickerQuote;
  fallbackRange?: ActiveBarsSummary | null;
  pricePrecision: number;
}

export function SymbolDetailsCard({
  symbol,
  pair,
  stockInfo,
  quote,
  fallbackRange,
  pricePrecision,
}: SymbolDetailsCardProps) {
  const [expanded, setExpanded] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  const isStock = isStockSymbol(symbol);
  const displaySymbol = formatSymbolDisplay(symbol);
  const venueLabel = getSymbolVenueLabel(symbol);
  const chainBadge = getSymbolChainBadge(symbol);

  const livePrice = quote?.price ?? pair?.priceUsd;
  const changePct = quote?.changePct ?? pair?.change24h;
  const priceDelta =
    quote?.change24h !== undefined
      ? quote.change24h
      : livePrice !== undefined && changePct !== undefined && Number.isFinite(changePct)
        ? livePrice - livePrice / (1 + changePct / 100)
        : undefined;

  const isUp = (changePct ?? 0) >= 0;
  const currencyPrefix = isStock
    ? getCurrencySymbol(quote?.currency)
    : pair?.quote === 'EUR'
      ? '€'
      : '$';

  const high24h = quote?.high24h ?? pair?.high24h ?? fallbackRange?.high;
  const low24h = quote?.low24h ?? pair?.low24h ?? fallbackRange?.low;
  const volume24h = quote?.volume24h ?? pair?.volume24hUsd ?? fallbackRange?.volume;

  const hasValidRange =
    typeof high24h === 'number' &&
    typeof low24h === 'number' &&
    Number.isFinite(high24h) &&
    Number.isFinite(low24h) &&
    high24h > low24h;

  const rangePositionPct =
    hasValidRange && typeof livePrice === 'number' && Number.isFinite(livePrice)
      ? Math.max(0, Math.min(100, ((livePrice - low24h!) / (high24h! - low24h!)) * 100))
      : 50;

  const subtitle = isStock
    ? stockInfo?.name ||
      quote?.name ||
      stockInfo?.exchange ||
      (isFuturesSymbol(symbol) ? 'Continuous Futures' : 'Equity')
    : chainBadge
      ? `${chainBadge}${pair?.dexId ? ` · ${pair.dexId}` : ' · On-Chain Pool'}`
      : pair?.base && pair?.quote
        ? `${pair.base} / ${pair.quote}`
        : `${venueLabel} Spot`;

  return (
    <section
      aria-label="Symbol Details"
      data-testid="symbol-details-card"
      className="shrink-0 border-t border-[#2a2e39] bg-[#131722]"
    >
      {/* Collapsible Header Bar */}
      <button
        type="button"
        data-testid="symbol-details-toggle"
        aria-expanded={expanded}
        onClick={() => setExpanded((prev) => !prev)}
        className="flex w-full items-center justify-between px-3 py-2 text-left hover:bg-[#1e222d]/60 transition-colors"
      >
        <div className="flex min-w-0 items-center gap-2">
          <span className="text-[11px] font-semibold tracking-wide text-[#868993] uppercase">
            Details
          </span>
          <span className="truncate font-mono text-[11px] font-medium text-[#d1d4dc]">
            {displaySymbol}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="font-mono text-[10px] text-[#787b86]">{venueLabel}</span>
          {expanded ? (
            <ChevronDown className="h-3.5 w-3.5 text-[#787b86]" />
          ) : (
            <ChevronUp className="h-3.5 w-3.5 text-[#787b86]" />
          )}
        </div>
      </button>

      {expanded && (
        <div className="border-t border-[#1e222d] px-3 py-2.5 space-y-2.5">
          {/* Identity Row */}
          <div className="flex items-center gap-2.5">
            <AssetIcon
              symbol={symbol}
              assetType={isStock ? 'stock' : 'crypto'}
              logoUrl={pair?.logoUrl}
              size={28}
            />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-1.5">
                <span className="truncate font-mono text-xs font-semibold text-white">
                  {displaySymbol}
                </span>
                <span
                  className={`shrink-0 font-mono text-[10px] font-medium ${
                    venueLabel === 'OKX'
                      ? 'text-[#f59e0b]'
                      : venueLabel === 'Binance'
                        ? 'text-[#eab308]'
                        : 'text-[#5b8cff]'
                  }`}
                >
                  {venueLabel}
                </span>
              </div>
              <div className="truncate text-[11px] text-[#787b86]">{subtitle}</div>
            </div>
          </div>

          {/* Live Price & 24h Change */}
          <div className="flex items-baseline justify-between gap-2 font-mono tabular-nums">
            <span
              data-testid="symbol-details-price"
              className="text-base font-semibold tracking-tight text-white"
            >
              {livePrice !== undefined
                ? `${currencyPrefix}${formatPrice(livePrice, pricePrecision)}`
                : '—'}
            </span>
            <div
              className={`text-right text-[11px] font-medium ${
                changePct !== undefined
                  ? isUp
                    ? 'text-[#089981]'
                    : 'text-[#f23645]'
                  : 'text-[#5d606b]'
              }`}
            >
              {priceDelta !== undefined && Number.isFinite(priceDelta) && (
                <span className="mr-1">
                  {priceDelta >= 0 ? '+' : '-'}
                  {formatPrice(Math.abs(priceDelta), pricePrecision)}
                </span>
              )}
              <span>({formatPercent(changePct)})</span>
            </div>
          </div>

          {/* 24h / Day's Range Bar */}
          <div>
            <div className="flex items-center justify-between text-[10px] text-[#787b86]">
              <span>{isStock ? "Day's Range" : '24h Range'}</span>
              {hasValidRange && (
                <span className="font-mono tabular-nums text-[#868993]">
                  {Math.round(rangePositionPct)}%
                </span>
              )}
            </div>
            <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-[#d1d4dc] tabular-nums">
              <span>
                {low24h !== undefined ? formatPrice(low24h, pricePrecision) : '—'}
              </span>
              <span>
                {high24h !== undefined ? formatPrice(high24h, pricePrecision) : '—'}
              </span>
            </div>
            <div className="relative mt-1 h-1.5 w-full rounded-full bg-[#1e222d]">
              {hasValidRange && (
                <>
                  <div
                    style={{ width: `${rangePositionPct}%` }}
                    className={`h-full rounded-full ${isUp ? 'bg-[#089981]/60' : 'bg-[#f23645]/60'}`}
                  />
                  <span
                    style={{ left: `${rangePositionPct}%` }}
                    className={`absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#131722] ${
                      isUp ? 'bg-[#089981]' : 'bg-[#f23645]'
                    }`}
                  />
                </>
              )}
            </div>
          </div>

          {/* 24h Volume & Optional Liquidity */}
          <div className="flex items-center justify-between border-t border-[#1e222d] pt-2 text-[11px]">
            <span className="text-[#787b86]">{isStock ? 'Day Volume' : '24h Volume'}</span>
            <span className="font-mono font-medium text-[#d1d4dc] tabular-nums">
              {volume24h !== undefined && Number.isFinite(volume24h) && volume24h > 0
                ? formatVolume(volume24h)
                : '—'}
            </span>
          </div>

          {pair?.liquidityUsd !== undefined && pair.liquidityUsd > 0 && (
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-[#787b86]">Pool Liquidity</span>
              <span className="font-mono font-medium text-[#d1d4dc] tabular-nums">
                ${formatVolume(pair.liquidityUsd)}
              </span>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
