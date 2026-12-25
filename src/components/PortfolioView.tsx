import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileSpreadsheet,
  History,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type {
  AssetType,
  MarketPair,
  PortfolioAnalyticsRange,
  PortfolioAnalyticsResponse,
  PortfolioHolding,
  PortfolioTransaction,
  StockSearchResult,
  TickerQuote,
} from '../types/trading';
import {
  formatCurrencyAmount,
  formatPercent,
  formatSymbolDisplay,
  getSymbolChainBadge,
  getSymbolSourceLabel,
  inferPricePrecision,
  isFuturesSymbol,
} from '../utils/market';
import {
  buildAssetsCsv,
  buildTransactionsCsv,
  computeHoldingValuation,
  computePortfolioDashboardSummary,
  formatQuantity,
  formatTransactionDateTime,
  getChronologicalTransactionsForHolding,
  getEffectiveTransactionsForHolding,
} from '../utils/portfolio';
import { AssetIcon } from './AssetIcon';
import { authFetch, useFirebaseAuthUser } from '../utils/authFetch';
import { buildDemoPortfolioAnalytics } from '../utils/demoMode';
import { PortfolioCharts } from './PortfolioCharts';
import { useQuotesSnapshot } from '../services/quoteStore';
import { useEurUsdRate } from '../services/useEurUsdRate';
import {
  formatEurEquivalent,
  formatEurRateTooltip,
  formatEurRowTooltip,
} from '../utils/eurRate';
import {
  PortfolioTransactionModal,
  type PortfolioModalState,
} from './PortfolioTransactionModal';

interface PortfolioViewProps {
  holdings: PortfolioHolding[];
  pairs: MarketPair[];
  krakenPairs: MarketPair[];
  kucoinPairs: MarketPair[];
  okxPairs: MarketPair[];
  dexPairs?: Record<string, MarketPair>;
  stockMeta: Record<string, StockSearchResult>;
  onLogTransaction: (
    params: {
      symbol: string;
      assetType: AssetType;
      currency: string;
      transaction: Omit<PortfolioTransaction, 'id'>;
      holdingId?: string;
    },
    pairMeta?: MarketPair,
    stockInfo?: StockSearchResult
  ) => void;
  onUpdateTransaction: (
    holdingId: string,
    txId: string,
    patch: Omit<PortfolioTransaction, 'id'>
  ) => void;
  onDeleteTransaction: (holdingId: string, txId: string) => void;
  onUpdateHolding: (holding: PortfolioHolding) => void;
  onDeleteHolding: (id: string) => void;
  onOpenChart: (symbol: string) => void;
  onClose: () => void;
  privacyMode?: boolean;
  onTogglePrivacyMode?: () => void;
  demoMode?: boolean;
  onExitDemo?: () => void;
}

type SortKey =
  | 'name'
  | 'price'
  | 'change1h'
  | 'change24h'
  | 'change7d'
  | 'change30d'
  | 'holdings'
  | 'avgBuyPrice'
  | 'pnl';

function formatDeltaCell(value: number | null | undefined): React.ReactNode {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return <span className="text-[#5d606b]">—</span>;
  }
  const positive = value >= 0;
  return (
    <span className={positive ? 'text-[#089981]' : 'text-[#f23645]'}>
      {formatPercent(value)}
    </span>
  );
}

interface AssetHistoryDrawerProps {
  holding: PortfolioHolding;
  displayLabel: string;
  privacyMode: boolean;
  confirmDeleteKey: string | null;
  onRequestDelete: (txKey: string) => void;
  onCancelDelete: () => void;
  onConfirmDelete: (holdingId: string, txId: string) => void;
  onEditTransaction: (holding: PortfolioHolding, transaction: PortfolioTransaction) => void;
  variant: 'desktop' | 'mobile';
}

function AssetHistoryDrawer({
  holding,
  displayLabel,
  privacyMode,
  confirmDeleteKey,
  onRequestDelete,
  onCancelDelete,
  onConfirmDelete,
  onEditTransaction,
  variant,
}: AssetHistoryDrawerProps) {
  const rows = useMemo(() => getChronologicalTransactionsForHolding(holding), [holding]);
  const mask = (value: string) => (privacyMode ? '••••' : value);
  const isSingleEntry = rows.length <= 1;

  if (variant === 'desktop') {
    return (
      <div
        data-testid={`asset-history-drawer-${holding.symbol}`}
        onClick={(e) => e.stopPropagation()}
        className="border-t border-[#1e222d] bg-[#0e121a] px-5 py-3"
      >
        <div className="mb-2 flex items-center justify-between text-[11px] text-[#787b86]">
          <div className="flex items-center gap-2">
            <span className="font-medium text-[#d1d4dc]">
              {displayLabel} Transaction History
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {rows.length} {rows.length === 1 ? 'entry' : 'entries'}
            </span>
          </div>
          <span>Newest first</span>
        </div>

        <div className="overflow-x-auto rounded border border-[#1e222d] bg-[#0b0e11]">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className="border-b border-[#1e222d] text-[10px] font-medium text-[#787b86]">
                <th className="px-3 py-2">Side</th>
                <th className="px-3 py-2">Date &amp; Time</th>
                <th className="px-3 py-2 text-right">Quantity</th>
                <th className="px-3 py-2 text-right">Exec. Price</th>
                <th className="px-3 py-2 text-right">Total Value</th>
                <th className="px-3 py-2">Fee / Note</th>
                <th className="px-3 py-2 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1e222d] text-xs">
              {rows.map((row) => {
                const tx = row.transaction;
                const isBuy = tx.type === 'buy';
                const isLegacy = row.isLegacySynthetic || tx.date <= 0;
                const pricePrec = inferPricePrecision(tx.price);
                const total = isBuy
                  ? tx.quantity * tx.price + tx.fee
                  : Math.max(0, tx.quantity * tx.price - tx.fee);
                const txKey = `${holding.id}:${tx.id}`;
                const isConfirming = confirmDeleteKey === txKey;

                return (
                  <tr
                    key={tx.id}
                    data-testid={`inline-tx-row-${tx.id}`}
                    className="transition-colors hover:bg-[#131722]"
                  >
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={`inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide ${
                          isBuy
                            ? 'bg-[#089981]/15 text-[#089981]'
                            : 'bg-[#f23645]/15 text-[#f23645]'
                        }`}
                      >
                        {isBuy ? 'BUY' : 'SELL'}
                      </span>
                    </td>

                    <td className="px-3 py-2 font-mono text-[11px] tabular-nums whitespace-nowrap">
                      {isLegacy ? (
                        <span className="text-[#f59e0b]">Legacy / Initial</span>
                      ) : (
                        <span className="text-[#d1d4dc]">
                          {formatTransactionDateTime(tx.date)}
                        </span>
                      )}
                    </td>

                    <td className="px-3 py-2 text-right font-mono text-[#d1d4dc] tabular-nums whitespace-nowrap">
                      {mask(formatQuantity(tx.quantity))}
                    </td>

                    <td className="px-3 py-2 text-right font-mono text-[#d1d4dc] tabular-nums whitespace-nowrap">
                      {formatCurrencyAmount(tx.price, holding.currency, pricePrec)}
                    </td>

                    <td className="px-3 py-2 text-right font-mono font-semibold text-white tabular-nums whitespace-nowrap">
                      {mask(formatCurrencyAmount(total, holding.currency, 2))}
                    </td>

                    <td className="max-w-[220px] px-3 py-2 text-[11px] text-[#787b86]">
                      <div className="truncate">
                        {tx.fee > 0 && (
                          <span className="font-mono tabular-nums text-[#868993]">
                            Fee {mask(formatCurrencyAmount(tx.fee, holding.currency, 2))}
                          </span>
                        )}
                        {tx.fee > 0 && tx.notes && (
                          <span aria-hidden="true" className="mx-1.5 text-[#4b505d]">
                            ·
                          </span>
                        )}
                        {tx.notes && <span className="text-[#868993]">{tx.notes}</span>}
                        {tx.fee <= 0 && !tx.notes && (
                          <span className="text-[#4b505d]">—</span>
                        )}
                      </div>
                    </td>

                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {isConfirming ? (
                        <div className="inline-flex items-center gap-1.5">
                          {isSingleEntry && (
                            <span className="text-[10px] text-[#f59e0b]">
                              Removes holding
                            </span>
                          )}
                          <button
                            type="button"
                            data-testid={`confirm-delete-tx-${tx.id}`}
                            onClick={() => onConfirmDelete(holding.id, tx.id)}
                            className="rounded bg-[#f23645] px-2 py-0.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#d92d3b] whitespace-nowrap shrink-0"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            data-testid={`cancel-delete-tx-${tx.id}`}
                            onClick={onCancelDelete}
                            className="rounded border border-[#2a2e39] bg-[#131722] px-2 py-0.5 text-[11px] text-[#d1d4dc] transition-colors hover:text-white whitespace-nowrap shrink-0"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            data-testid={`edit-inline-tx-${tx.id}`}
                            onClick={() => onEditTransaction(holding, tx)}
                            aria-label={`Edit ${displayLabel} transaction`}
                            title={isLegacy ? 'Edit legacy entry & set date/time' : 'Edit transaction'}
                            className="rounded p-1 text-[#868993] transition-colors hover:bg-[#1e222d] hover:text-white"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            data-testid={`delete-inline-tx-${tx.id}`}
                            onClick={() => onRequestDelete(txKey)}
                            aria-label={`Delete ${displayLabel} transaction`}
                            title="Delete transaction"
                            className="rounded p-1 text-[#868993] transition-colors hover:bg-[#f23645]/15 hover:text-[#f23645]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  }

  // Mobile inline drawer inside compact asset card
  return (
    <div
      data-testid={`asset-history-drawer-mobile-${holding.symbol}`}
      onClick={(e) => e.stopPropagation()}
      className="mt-2.5 divide-y divide-[#1e222d] border-t border-[#1e222d] bg-[#0e121a] -mx-[var(--vv-portfolio-card-p)] px-[var(--vv-portfolio-card-p)] pt-1"
    >
      {rows.map((row) => {
        const tx = row.transaction;
        const isBuy = tx.type === 'buy';
        const isLegacy = row.isLegacySynthetic || tx.date <= 0;
        const pricePrec = inferPricePrecision(tx.price);
        const total = isBuy
          ? tx.quantity * tx.price + tx.fee
          : Math.max(0, tx.quantity * tx.price - tx.fee);
        const txKey = `${holding.id}:${tx.id}`;
        const isConfirming = confirmDeleteKey === txKey;

        return (
          <div key={tx.id} data-testid={`mobile-tx-row-${tx.id}`} className="py-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide ${
                    isBuy
                      ? 'bg-[#089981]/15 text-[#089981]'
                      : 'bg-[#f23645]/15 text-[#f23645]'
                  }`}
                >
                  {isBuy ? 'BUY' : 'SELL'}
                </span>
                <span
                  className={`truncate font-mono text-[11px] tabular-nums ${
                    isLegacy ? 'text-[#f59e0b]' : 'text-[#868993]'
                  }`}
                >
                  {isLegacy ? 'Legacy / Initial' : formatTransactionDateTime(tx.date)}
                </span>
              </div>

              {isConfirming ? (
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    data-testid={`mobile-confirm-delete-tx-${tx.id}`}
                    onClick={() => onConfirmDelete(holding.id, tx.id)}
                    className="rounded bg-[#f23645] px-2 py-0.5 text-[11px] font-semibold text-white whitespace-nowrap shrink-0"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    data-testid={`mobile-cancel-delete-tx-${tx.id}`}
                    onClick={onCancelDelete}
                    className="rounded border border-[#2a2e39] bg-[#131722] px-2 py-0.5 text-[11px] text-[#d1d4dc] whitespace-nowrap shrink-0"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    data-testid={`mobile-edit-tx-${tx.id}`}
                    onClick={() => onEditTransaction(holding, tx)}
                    aria-label={`Edit ${displayLabel} transaction`}
                    className="rounded p-1.5 text-[#868993] hover:bg-[#1e222d] hover:text-white"
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    data-testid={`mobile-delete-tx-${tx.id}`}
                    onClick={() => onRequestDelete(txKey)}
                    aria-label={`Delete ${displayLabel} transaction`}
                    className="rounded p-1.5 text-[#868993] hover:bg-[#f23645]/15 hover:text-[#f23645]"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            <div className="mt-1.5 flex items-baseline justify-between gap-2 font-mono text-xs tabular-nums">
              <div className="text-[#d1d4dc]">
                <span>{mask(formatQuantity(tx.quantity))}</span>
                <span className="mx-1 text-[#5d606b]">@</span>
                <span>{formatCurrencyAmount(tx.price, holding.currency, pricePrec)}</span>
              </div>
              <div className="font-semibold text-white">
                {mask(formatCurrencyAmount(total, holding.currency, 2))}
              </div>
            </div>

            {(tx.fee > 0 || tx.notes || (isConfirming && isSingleEntry)) && (
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#787b86]">
                {tx.fee > 0 && (
                  <span className="font-mono tabular-nums">
                    Fee {mask(formatCurrencyAmount(tx.fee, holding.currency, 2))}
                  </span>
                )}
                {tx.notes && <span className="truncate">{tx.notes}</span>}
                {isConfirming && isSingleEntry && (
                  <span className="text-[10px] text-[#f59e0b]">
                    Deleting the only entry removes this holding
                  </span>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function PortfolioView({
  holdings,
  pairs,
  krakenPairs,
  kucoinPairs,
  okxPairs,
  dexPairs = {},
  stockMeta,
  onLogTransaction,
  onUpdateTransaction,
  onDeleteTransaction,
  onUpdateHolding,
  onDeleteHolding,
  onOpenChart,
  onClose,
  privacyMode: controlledPrivacyMode,
  onTogglePrivacyMode,
  demoMode = false,
  onExitDemo,
}: PortfolioViewProps) {
  const quotes = useQuotesSnapshot();
  const eurRate = useEurUsdRate();
  const [range, setRange] = useState<PortfolioAnalyticsRange>('30d');
  const [activeTab, setActiveTab] = useState<'assets' | 'transactions'>('assets');
  const [filterType, setFilterType] = useState<'all' | AssetType>('all');
  const [localPrivacyMode, setLocalPrivacyMode] = useState(false);
  const privacyMode =
    controlledPrivacyMode !== undefined ? controlledPrivacyMode : localPrivacyMode;
  const togglePrivacyMode = useCallback(() => {
    if (onTogglePrivacyMode) {
      onTogglePrivacyMode();
    } else {
      setLocalPrivacyMode((prev) => !prev);
    }
  }, [onTogglePrivacyMode]);
  const [sortKey, setSortKey] = useState<SortKey>('holdings');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [modal, setModal] = useState<PortfolioModalState>({ kind: 'none' });
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [expandedHistoryIds, setExpandedHistoryIds] = useState<Record<string, boolean>>(() =>
    demoMode && holdings[0] ? { [holdings[0].id]: true } : {}
  );
  const [confirmDeleteTxKey, setConfirmDeleteTxKey] = useState<string | null>(null);

  const [analytics, setAnalytics] = useState<PortfolioAnalyticsResponse | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [analyticsError, setAnalyticsError] = useState<string | null>(null);

  const menuContainerRef = useRef<HTMLDivElement>(null);
  const exportMenuRef = useRef<HTMLDivElement>(null);
  const handleCloseModal = useCallback(() => setModal({ kind: 'none' }), []);

  const toggleHistoryDrawer = useCallback((holdingId: string) => {
    setExpandedHistoryIds((prev) => {
      const nextOpen = !prev[holdingId];
      if (!nextOpen) {
        setConfirmDeleteTxKey((currentKey) =>
          currentKey?.startsWith(`${holdingId}:`) ? null : currentKey
        );
      }
      return { ...prev, [holdingId]: nextOpen };
    });
  }, []);

  const handleConfirmDeleteTransaction = useCallback(
    (holdingId: string, txId: string) => {
      setConfirmDeleteTxKey(null);
      onDeleteTransaction(holdingId, txId);
    },
    [onDeleteTransaction]
  );

  const handleEditInlineTransaction = useCallback(
    (holding: PortfolioHolding, transaction: PortfolioTransaction) => {
      setConfirmDeleteTxKey(null);
      setModal({ kind: 'editTransaction', holding, transaction });
    },
    []
  );

  // Stable serialized holdings signature so live WebSocket quotes don't re-trigger historical candle fetches
  const holdingsSignature = useMemo(
    () =>
      JSON.stringify(
        holdings.map((h) => ({
          symbol: h.symbol,
          assetType: h.assetType,
          quantity: h.quantity,
          avgBuyPrice: h.avgBuyPrice,
          currency: h.currency,
          transactions: (h.transactions ?? []).map((tx) => ({
            type: tx.type,
            quantity: tx.quantity,
            price: tx.price,
            fee: tx.fee,
            date: tx.date,
          })),
        }))
      ),
    [holdings]
  );

  const {
    user: authUser,
    authReady,
    firebaseConfigured,
    signIn: handleSignIn,
  } = useFirebaseAuthUser();
  const [analyticsAuthRequired, setAnalyticsAuthRequired] = useState(false);

  const demoAnalytics = useMemo(
    () => (demoMode ? buildDemoPortfolioAnalytics(holdings, range, quotes) : null),
    [demoMode, holdings, range, quotes]
  );

  // Fetch historical portfolio curve, BTC benchmark, live USD FX rates, and 1h/24h/7d/30d metrics
  useEffect(() => {
    if (demoMode) {
      setAnalytics(null);
      setAnalyticsLoading(false);
      setAnalyticsError(null);
      setAnalyticsAuthRequired(false);
      return;
    }

    if (holdings.length === 0) {
      setAnalytics(null);
      setAnalyticsLoading(false);
      setAnalyticsError(null);
      setAnalyticsAuthRequired(false);
      return;
    }

    if (!authReady) return;
    if (!authUser) {
      setAnalytics(null);
      setAnalyticsLoading(false);
      setAnalyticsError(null);
      setAnalyticsAuthRequired(true);
      return;
    }

    const controller = new AbortController();
    setAnalyticsAuthRequired(false);
    setAnalyticsLoading(true);
    setAnalyticsError(null);

    const payloadHoldings = JSON.parse(holdingsSignature);

    authFetch('/api/portfolio/analytics', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ holdings: payloadHoldings, range }),
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res || res.status === 401) {
          if (!controller.signal.aborted) {
            setAnalytics(null);
            setAnalyticsAuthRequired(true);
            setAnalyticsError(null);
          }
          return null;
        }
        if (!res.ok) {
          const errBody = (await res.json().catch(() => null)) as { error?: string } | null;
          throw new Error(
            errBody?.error ||
              (res.status === 403
                ? 'Owner access required to view portfolio analytics.'
                : res.status === 429
                  ? 'Too many analytics requests. Please wait a moment.'
                  : `Analytics HTTP ${res.status}`)
          );
        }
        return (await res.json()) as PortfolioAnalyticsResponse;
      })
      .then((data) => {
        if (!controller.signal.aborted && data) {
          setAnalytics(data);
        }
      })
      .catch((err) => {
        if ((err as Error)?.name === 'AbortError') return;
        setAnalyticsError(
          err instanceof Error ? err.message : 'Unable to load portfolio analytics.'
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setAnalyticsLoading(false);
        }
      });

    return () => controller.abort();
  }, [demoMode, holdings.length, holdingsSignature, range, authReady, authUser?.uid]);

  // Escape closes export menu / confirm delete -> row menu -> inner modal -> Portfolio view
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (exportMenuOpen) {
          setExportMenuOpen(false);
        } else if (confirmDeleteTxKey) {
          setConfirmDeleteTxKey(null);
        } else if (openMenuId) {
          setOpenMenuId(null);
        } else if (modal.kind !== 'none') {
          setModal({ kind: 'none' });
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exportMenuOpen, confirmDeleteTxKey, openMenuId, modal.kind, onClose]);

  // Close action popover on outside click
  useEffect(() => {
    if (!openMenuId) return;
    const onMouseDown = (e: MouseEvent) => {
      if (menuContainerRef.current && !menuContainerRef.current.contains(e.target as Node)) {
        setOpenMenuId(null);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [openMenuId]);

  // Close Export CSV dropdown on outside click
  useEffect(() => {
    if (!exportMenuOpen) return;
    const onMouseDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    return () => document.removeEventListener('mousedown', onMouseDown);
  }, [exportMenuOpen]);

  const activeAnalytics = demoMode ? demoAnalytics : analytics;
  const fxRatesToUsd = activeAnalytics?.fxRatesToUsd;
  const assetMetrics = activeAnalytics?.assetMetrics;

  // Combine live WebSocket quotes with analytics latest prices as graceful fallback
  const effectiveQuotes = useMemo(() => {
    if (!assetMetrics) return quotes;
    const merged: Record<string, TickerQuote> = { ...quotes };
    for (const [sym, m] of Object.entries(assetMetrics)) {
      if (!merged[sym] && m.latestPrice !== null) {
        merged[sym] = {
          symbol: sym,
          price: m.latestPrice,
          changePct: m.change24h ?? 0,
          updatedAt: activeAnalytics?.generatedAt ?? Date.now(),
        };
      }
    }
    return merged;
  }, [quotes, assetMetrics, activeAnalytics?.generatedAt]);

  const dashboard = useMemo(
    () => computePortfolioDashboardSummary(holdings, effectiveQuotes, fxRatesToUsd, assetMetrics),
    [holdings, effectiveQuotes, fxRatesToUsd, assetMetrics]
  );

  // Pre-compute enriched rows for Assets tab
  const enrichedAssetRows = useMemo(() => {
    const filtered =
      filterType === 'all' ? holdings : holdings.filter((h) => h.assetType === filterType);

    const rows = filtered.map((h) => {
      const quote = effectiveQuotes[h.symbol];
      const val = computeHoldingValuation(h, quote, fxRatesToUsd);
      const metrics = assetMetrics?.[h.symbol];
      const displayLabel = formatSymbolDisplay(h.symbol);
      const change1h = metrics?.change1h ?? null;
      const change24h =
        quote && Number.isFinite(quote.changePct)
          ? quote.changePct
          : metrics?.change24h ?? null;
      const change7d = metrics?.change7d ?? null;
      const change30d = metrics?.change30d ?? null;
      const valueUsd = val.marketValueUsd ?? val.costBasisUsd;

      return {
        holding: h,
        quote,
        val,
        displayLabel,
        change1h,
        change24h,
        change7d,
        change30d,
        valueUsd,
      };
    });

    const dir = sortDir === 'asc' ? 1 : -1;
    rows.sort((a, b) => {
      switch (sortKey) {
        case 'name':
          return dir * a.displayLabel.localeCompare(b.displayLabel);
        case 'price':
          return dir * ((a.val.livePrice ?? 0) - (b.val.livePrice ?? 0));
        case 'change1h':
          return dir * ((a.change1h ?? -99999) - (b.change1h ?? -99999));
        case 'change24h':
          return dir * ((a.change24h ?? -99999) - (b.change24h ?? -99999));
        case 'change7d':
          return dir * ((a.change7d ?? -99999) - (b.change7d ?? -99999));
        case 'change30d':
          return dir * ((a.change30d ?? -99999) - (b.change30d ?? -99999));
        case 'avgBuyPrice':
          return dir * (a.holding.avgBuyPrice - b.holding.avgBuyPrice);
        case 'pnl':
          return dir * ((a.val.totalPnlUsd ?? -Infinity) - (b.val.totalPnlUsd ?? -Infinity));
        case 'holdings':
        default:
          return dir * (a.valueUsd - b.valueUsd);
      }
    });

    return rows;
  }, [holdings, filterType, effectiveQuotes, fxRatesToUsd, assetMetrics, sortKey, sortDir]);

  // Pre-compute chronological ledger for Transactions tab
  const transactionRows = useMemo(() => {
    const filtered =
      filterType === 'all' ? holdings : holdings.filter((h) => h.assetType === filterType);
    return filtered
      .flatMap((h) =>
        getEffectiveTransactionsForHolding(h).map((row) => ({
          ...row,
          holding: h,
        }))
      )
      .sort((a, b) => b.transaction.date - a.transaction.date);
  }, [holdings, filterType]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'name' ? 'asc' : 'desc');
    }
  };

  const renderSortIcon = (key: SortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown className="ml-1 inline h-3 w-3 text-[#4b505d]" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="ml-1 inline h-3 w-3 text-[#5b8cff]" />
    ) : (
      <ArrowDown className="ml-1 inline h-3 w-3 text-[#5b8cff]" />
    );
  };

  const triggerCsvDownload = useCallback((csv: string, filename: string) => {
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, []);

  const handleExportTransactionsCsv = () => {
    setExportMenuOpen(false);
    const csv = buildTransactionsCsv(holdings);
    triggerCsvDownload(csv, `vinnieview-transactions-${new Date().toISOString().slice(0, 10)}.csv`);
  };

  const handleExportSummaryCsv = () => {
    setExportMenuOpen(false);
    const csv = buildAssetsCsv(holdings, effectiveQuotes, fxRatesToUsd, assetMetrics);
    triggerCsvDownload(csv, `vinnieview-portfolio-${new Date().toISOString().slice(0, 10)}.csv`);
  };

  const dayChangePositive = dashboard.change24hUsd >= 0;
  const allTimePositive = dashboard.allTimeProfitUsd >= 0;
  const mask = (value: string) => (privacyMode ? '••••' : value);

  return (
    <section
      aria-label="Portfolio Analytics Dashboard"
      data-testid="portfolio-view"
      className="flex min-h-0 flex-1 flex-col overflow-hidden bg-[#131722] text-[#d1d4dc]"
    >
      {/* 1. HEADER BAR */}
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#2a2e39] px-4 py-3.5 md:px-6">
        <div className="flex flex-wrap items-center gap-4">
          <button
            type="button"
            onClick={onClose}
            className="flex h-8 items-center gap-1.5 rounded border border-[#2a2e39] bg-[#1e222d] px-2.5 text-xs font-medium text-[#d1d4dc] transition-colors hover:border-[#3b4150] hover:text-white whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Back to Chart</span>
          </button>

          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-semibold uppercase tracking-wider text-[#868993]">
                Portfolio
              </h1>
              <span className="font-mono text-[11px] text-[#5d606b] tabular-nums">
                {holdings.length} {holdings.length === 1 ? 'asset' : 'assets'}
              </span>
              {demoMode && (
                <span
                  data-testid="portfolio-demo-banner"
                  className="inline-flex items-center gap-1.5 rounded border border-[#2962ff]/35 bg-[#2962ff]/12 px-1.5 py-0.5 font-mono text-[10px] font-medium uppercase tracking-wider text-[#8cb4ff]"
                >
                  <span>Demo Mode</span>
                  {onExitDemo && (
                    <button
                      type="button"
                      data-testid="exit-demo-btn"
                      onClick={onExitDemo}
                      className="border-l border-[#2962ff]/35 pl-1.5 normal-case tracking-normal text-[#c8d8ff] transition-colors hover:text-white"
                    >
                      Exit
                    </button>
                  )}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-baseline gap-2.5">
              <span
                data-testid="portfolio-total-value"
                className="font-mono text-2xl font-bold tracking-tight text-white tabular-nums"
              >
                {mask(formatCurrencyAmount(dashboard.totalValueUsd, 'USD', 2))}
              </span>
              {holdings.length > 0 &&
                !privacyMode &&
                eurRate &&
                (() => {
                  const totalEur = formatEurEquivalent(dashboard.totalValueUsd, eurRate.rate, {
                    privacyMode,
                  });
                  return totalEur ? (
                    <span
                      data-testid="portfolio-total-value-eur"
                      title={formatEurRateTooltip(eurRate, { privacyMode })}
                      className="font-mono text-xs text-[#787b86] tabular-nums"
                    >
                      {totalEur}
                    </span>
                  ) : null;
                })()}
              {holdings.length > 0 && (
                <span
                  data-testid="portfolio-24h-change"
                  className={`font-mono text-xs font-semibold tabular-nums ${
                    dayChangePositive ? 'text-[#089981]' : 'text-[#f23645]'
                  }`}
                >
                  {mask(formatCurrencyAmount(dashboard.change24hUsd, 'USD', 2, true))}{' '}
                  <span>({formatPercent(dashboard.change24hPct)})</span>
                  {!privacyMode &&
                    eurRate &&
                    (() => {
                      const change24hEur = formatEurEquivalent(
                        dashboard.change24hUsd,
                        eurRate.rate,
                        { signed: true, privacyMode }
                      );
                      return change24hEur ? (
                        <span
                          data-testid="portfolio-24h-change-eur"
                          title={formatEurRateTooltip(eurRate, { privacyMode })}
                          className="ml-1.5 font-normal text-[11px] text-[#787b86]"
                        >
                          {change24hEur}
                        </span>
                      ) : null;
                    })()}
                  <span className="ml-1 font-normal text-[#787b86]">24h</span>
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            data-testid="privacy-toggle-btn"
            onClick={togglePrivacyMode}
            aria-label={privacyMode ? 'Show balances' : 'Hide balances'}
            title={privacyMode ? 'Show balances' : 'Hide balances'}
            className={`flex h-8 items-center gap-1.5 rounded border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              privacyMode
                ? 'border-[#2962ff]/50 bg-[#2962ff]/15 text-[#5b8cff]'
                : 'border-[#2a2e39] bg-[#0b0e11] text-[#868993] hover:border-[#3b4150] hover:text-white'
            }`}
          >
            {privacyMode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{privacyMode ? 'Hidden' : 'Privacy'}</span>
          </button>

          <div ref={exportMenuRef} className="relative">
            <button
              type="button"
              data-testid="export-csv-btn"
              onClick={() => setExportMenuOpen((open) => !open)}
              disabled={holdings.length === 0}
              aria-haspopup="menu"
              aria-expanded={exportMenuOpen}
              className={`flex h-8 items-center gap-1.5 rounded border px-2.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap shrink-0 ${
                exportMenuOpen
                  ? 'border-[#2962ff]/60 bg-[#2962ff]/15 text-white'
                  : 'border-[#2a2e39] bg-[#0b0e11] text-[#d1d4dc] hover:border-[#3b4150] hover:text-white'
              }`}
            >
              <Download className="h-3.5 w-3.5" />
              <span>Export CSV</span>
              <ChevronDown
                className={`h-3.5 w-3.5 text-[#868993] transition-transform duration-150 ${
                  exportMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {exportMenuOpen && holdings.length > 0 && (
              <div
                role="menu"
                data-testid="export-csv-menu"
                className="absolute right-0 top-full z-40 mt-1.5 w-56 rounded border border-[#2a2e39] bg-[#131722] py-1 shadow-2xl"
              >
                <button
                  type="button"
                  role="menuitem"
                  data-testid="export-transactions-csv-btn"
                  onClick={handleExportTransactionsCsv}
                  className="flex w-full items-start gap-2.5 px-3 py-2 text-left transition-colors hover:bg-[#1e222d]"
                >
                  <History className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#5b8cff]" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-white">Transactions CSV</div>
                    <div className="text-[11px] text-[#787b86]">
                      Full timestamped buy/sell ledger
                    </div>
                  </div>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  data-testid="export-summary-csv-btn"
                  onClick={handleExportSummaryCsv}
                  className="flex w-full items-start gap-2.5 px-3 py-2 text-left transition-colors hover:bg-[#1e222d]"
                >
                  <FileSpreadsheet className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#868993]" />
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-white">Summary CSV</div>
                    <div className="text-[11px] text-[#787b86]">
                      One-row-per-asset holdings snapshot
                    </div>
                  </div>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            data-testid="add-transaction-btn"
            onClick={() => setModal({ kind: 'addTransaction' })}
            className="flex h-8 items-center gap-1.5 rounded bg-[#2962ff] px-3 text-xs font-semibold text-white transition-colors hover:bg-[#1e53e5] whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Transaction</span>
          </button>
        </div>
      </header>

      {/* Scrollable Analytics Body */}
      <div className="flex-1 overflow-y-auto px-4 py-4 md:px-6 space-y-4">
        {/* 2. TOP TWO-COLUMN ANALYTICS ROW */}
        <PortfolioCharts
          points={activeAnalytics?.points ?? []}
          valuationMode={activeAnalytics?.valuationMode ?? 'backtest'}
          range={range}
          onRangeChange={setRange}
          allocations={dashboard.allocations}
          totalValueUsd={dashboard.totalValueUsd}
          riskMetrics={activeAnalytics?.riskMetrics}
          dexPairs={dexPairs}
          loading={demoMode ? false : analyticsLoading}
          error={demoMode ? null : analyticsError}
          authRequired={demoMode ? false : analyticsAuthRequired}
          firebaseConfigured={firebaseConfigured}
          onSignIn={firebaseConfigured ? () => void handleSignIn() : undefined}
          privacyMode={privacyMode}
          hasHoldings={holdings.length > 0}
          onOpenChart={onOpenChart}
        />

        {/* 3. MIDDLE KPI SUMMARY ROW (3 compact cards) */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {/* Card 1: All-time Profit */}
          <div className="rounded border border-[#2a2e39] bg-[#0b0e11] px-4 py-3.5">
            <div className="text-xs font-medium text-[#787b86]">All-time Profit</div>
            <div
              data-testid="portfolio-all-time-profit"
              className={`mt-1.5 flex items-baseline gap-2 font-mono text-lg font-semibold tabular-nums ${
                holdings.length === 0
                  ? 'text-[#787b86]'
                  : allTimePositive
                    ? 'text-[#089981]'
                    : 'text-[#f23645]'
              }`}
            >
              <span>
                {mask(formatCurrencyAmount(dashboard.allTimeProfitUsd, 'USD', 2, true))}
              </span>
              {holdings.length > 0 && (
                <span className="text-xs font-medium">
                  ({formatPercent(dashboard.allTimeProfitPct)})
                </span>
              )}
            </div>
            {holdings.length > 0 &&
              !privacyMode &&
              eurRate &&
              (() => {
                const profitEur = formatEurEquivalent(dashboard.allTimeProfitUsd, eurRate.rate, {
                  signed: true,
                  privacyMode,
                });
                return profitEur ? (
                  <div
                    data-testid="portfolio-all-time-profit-eur"
                    title={formatEurRateTooltip(eurRate, { historical: true, privacyMode })}
                    className="mt-0.5 font-mono text-[11px] text-[#787b86] tabular-nums"
                  >
                    {profitEur}
                  </div>
                ) : null;
              })()}
            <div className="mt-1 font-mono text-[11px] text-[#5d606b] tabular-nums">
              {dashboard.totalRealizedPnlUsd !== 0
                ? `Unrealized ${mask(formatCurrencyAmount(dashboard.totalUnrealizedPnlUsd, 'USD', 2, true))} · Realized ${mask(formatCurrencyAmount(dashboard.totalRealizedPnlUsd, 'USD', 2, true))}`
                : 'Unrealized + realized PnL (weighted avg cost)'}
            </div>
          </div>

          {/* Card 2: Cost Basis */}
          <div className="rounded border border-[#2a2e39] bg-[#0b0e11] px-4 py-3.5">
            <div className="text-xs font-medium text-[#787b86]">Cost Basis</div>
            <div
              data-testid="portfolio-cost-basis"
              className="mt-1.5 font-mono text-lg font-semibold text-white tabular-nums"
            >
              {mask(formatCurrencyAmount(dashboard.totalCostBasisUsd, 'USD', 2))}
            </div>
            {holdings.length > 0 &&
              !privacyMode &&
              eurRate &&
              (() => {
                const costBasisEur = formatEurEquivalent(
                  dashboard.totalCostBasisUsd,
                  eurRate.rate,
                  { privacyMode }
                );
                return costBasisEur ? (
                  <div
                    data-testid="portfolio-cost-basis-eur"
                    title={formatEurRateTooltip(eurRate, { historical: true, privacyMode })}
                    className="mt-0.5 font-mono text-[11px] text-[#787b86] tabular-nums"
                  >
                    {costBasisEur}
                  </div>
                ) : null;
              })()}
            <div className="mt-1 text-[11px] text-[#5d606b]">
              {dashboard.hasFxConvertedHoldings
                ? 'Active invested capital (non-USD converted via live FX)'
                : 'Total USD invested across active holdings'}
            </div>
          </div>

          {/* Card 3: Best & Worst Performer (split) */}
          <div className="grid grid-cols-2 divide-x divide-[#1e222d] rounded border border-[#2a2e39] bg-[#0b0e11] py-3.5">
            {/* Best Performer */}
            <div className="px-4">
              <div className="flex items-center gap-1 text-[11px] font-medium text-[#787b86]">
                <TrendingUp className="h-3 w-3 text-[#089981]" />
                <span>Best Performer</span>
              </div>
              {dashboard.bestPerformer ? (
                <button
                  type="button"
                  onClick={() => onOpenChart(dashboard.bestPerformer!.symbol)}
                  className="mt-1.5 flex w-full items-center gap-2 text-left group"
                >
                  <AssetIcon
                    symbol={dashboard.bestPerformer.symbol}
                    assetType={dashboard.bestPerformer.assetType}
                    logoUrl={dexPairs[dashboard.bestPerformer.symbol]?.logoUrl}
                    size={22}
                  />
                  <div className="min-w-0">
                    <div className="truncate font-mono text-xs font-semibold text-white group-hover:text-[#5b8cff]">
                      {formatSymbolDisplay(dashboard.bestPerformer.symbol)}
                    </div>
                    <div
                      className={`font-mono text-[11px] tabular-nums ${
                        dashboard.bestPerformer.pnlUsd >= 0 ? 'text-[#089981]' : 'text-[#f23645]'
                      }`}
                    >
                      {mask(formatCurrencyAmount(dashboard.bestPerformer.pnlUsd, 'USD', 2, true))}{' '}
                      ({formatPercent(dashboard.bestPerformer.pnlPct)})
                    </div>
                  </div>
                </button>
              ) : (
                <div className="mt-2 font-mono text-xs text-[#5d606b]">—</div>
              )}
            </div>

            {/* Worst Performer */}
            <div className="px-4">
              <div className="flex items-center gap-1 text-[11px] font-medium text-[#787b86]">
                <TrendingDown className="h-3 w-3 text-[#f23645]" />
                <span>Worst Performer</span>
              </div>
              {dashboard.worstPerformer ? (
                <button
                  type="button"
                  onClick={() => onOpenChart(dashboard.worstPerformer!.symbol)}
                  className="mt-1.5 flex w-full items-center gap-2 text-left group"
                >
                  <AssetIcon
                    symbol={dashboard.worstPerformer.symbol}
                    assetType={dashboard.worstPerformer.assetType}
                    logoUrl={dexPairs[dashboard.worstPerformer.symbol]?.logoUrl}
                    size={22}
                  />
                  <div className="min-w-0">
                    <div className="truncate font-mono text-xs font-semibold text-white group-hover:text-[#5b8cff]">
                      {formatSymbolDisplay(dashboard.worstPerformer.symbol)}
                    </div>
                    <div
                      className={`font-mono text-[11px] tabular-nums ${
                        dashboard.worstPerformer.pnlUsd >= 0 ? 'text-[#089981]' : 'text-[#f23645]'
                      }`}
                    >
                      {mask(formatCurrencyAmount(dashboard.worstPerformer.pnlUsd, 'USD', 2, true))}{' '}
                      ({formatPercent(dashboard.worstPerformer.pnlPct)})
                    </div>
                  </div>
                </button>
              ) : (
                <div className="mt-2 font-mono text-xs text-[#5d606b]">—</div>
              )}
            </div>
          </div>
        </div>

        {/* 4. BOTTOM ASSETS & TRANSACTIONS SECTION */}
        <div className="space-y-3">
          {/* Tabs + Asset Class Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2a2e39] pb-2">
            <div className="flex items-center gap-1" role="tablist" aria-label="Portfolio sections">
              <button
                type="button"
                role="tab"
                data-testid="tab-assets"
                aria-selected={activeTab === 'assets'}
                onClick={() => setActiveTab('assets')}
                className={`border-b-2 px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeTab === 'assets'
                    ? 'border-[#2962ff] text-white'
                    : 'border-transparent text-[#868993] hover:text-white'
                }`}
              >
                Assets
                <span className="ml-1.5 font-mono text-[11px] text-[#787b86] tabular-nums">
                  {enrichedAssetRows.length}
                </span>
              </button>
              <button
                type="button"
                role="tab"
                data-testid="tab-transactions"
                aria-selected={activeTab === 'transactions'}
                onClick={() => setActiveTab('transactions')}
                className={`border-b-2 px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeTab === 'transactions'
                    ? 'border-[#2962ff] text-white'
                    : 'border-transparent text-[#868993] hover:text-white'
                }`}
              >
                Transactions
                <span className="ml-1.5 font-mono text-[11px] text-[#787b86] tabular-nums">
                  {transactionRows.length}
                </span>
              </button>
            </div>

            <div
              className="flex items-center gap-0.5 rounded border border-[#2a2e39] bg-[#0b0e11] p-0.5"
              role="group"
              aria-label="Filter by asset class"
            >
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'crypto', label: 'Crypto' },
                  { id: 'stock', label: 'Stocks & ETFs' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterType(tab.id)}
                  className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                    filterType === tab.id
                      ? 'bg-[#2962ff]/20 text-[#5b8cff]'
                      : 'text-[#868993] hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Empty State */}
          {holdings.length === 0 ? (
            <div className="mx-auto my-8 max-w-md rounded border border-[#2a2e39] bg-[#0b0e11] p-6 text-center">
              <h3 className="text-sm font-semibold text-white">No holdings tracked yet</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-[#868993]">
                Add your Binance, OKX, on-chain DEX tokens, or Stocks &amp; ETFs to track live
                market value, historical performance vs. BTC, and realized/unrealized PnL.
              </p>
              <button
                type="button"
                onClick={() => setModal({ kind: 'addTransaction' })}
                className="mt-4 inline-flex items-center gap-1.5 rounded bg-[#2962ff] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#1e53e5]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add First Transaction</span>
              </button>
            </div>
          ) : activeTab === 'assets' ? (
            enrichedAssetRows.length === 0 ? (
              <div className="rounded border border-[#2a2e39] bg-[#0b0e11] px-4 py-8 text-center text-xs text-[#787b86]">
                No assets match the selected filter.
              </div>
            ) : (
              <>
                {/* Desktop Sortable Assets Table */}
                <div
                  ref={menuContainerRef}
                  className="hidden overflow-x-auto rounded border border-[#2a2e39] bg-[#0b0e11] md:block"
                >
                  <table className="w-full border-collapse text-left">
                    <thead>
                      <tr className="border-b border-[#2a2e39] bg-[#0b0e11] text-[11px] font-medium text-[#787b86]">
                        <th className="px-4 py-2.5">
                          <button
                            type="button"
                            onClick={() => handleSort('name')}
                            className="inline-flex items-center hover:text-white"
                          >
                            Name{renderSortIcon('name')}
                          </button>
                        </th>
                        <th className="px-2.5 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleSort('price')}
                            className="inline-flex items-center hover:text-white"
                          >
                            Price{renderSortIcon('price')}
                          </button>
                        </th>
                        <th className="px-2 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleSort('change1h')}
                            className="inline-flex items-center hover:text-white"
                          >
                            1h%{renderSortIcon('change1h')}
                          </button>
                        </th>
                        <th className="px-2 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleSort('change24h')}
                            className="inline-flex items-center hover:text-white"
                          >
                            24h%{renderSortIcon('change24h')}
                          </button>
                        </th>
                        <th className="px-2 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleSort('change7d')}
                            className="inline-flex items-center hover:text-white"
                          >
                            7d%{renderSortIcon('change7d')}
                          </button>
                        </th>
                        <th className="px-2 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleSort('change30d')}
                            className="inline-flex items-center hover:text-white"
                          >
                            30d%{renderSortIcon('change30d')}
                          </button>
                        </th>
                        <th className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleSort('holdings')}
                            className="inline-flex items-center hover:text-white"
                          >
                            Holdings{renderSortIcon('holdings')}
                          </button>
                        </th>
                        <th className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleSort('avgBuyPrice')}
                            className="inline-flex items-center hover:text-white"
                          >
                            Avg. Buy Price{renderSortIcon('avgBuyPrice')}
                          </button>
                        </th>
                        <th className="px-3 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => handleSort('pnl')}
                            className="inline-flex items-center hover:text-white"
                          >
                            Profit/Loss{renderSortIcon('pnl')}
                          </button>
                        </th>
                        <th className="px-4 py-2.5 text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#1e222d] text-xs">
                      {enrichedAssetRows.map((row, idx) => {
                        const { holding: h, val, displayLabel } = row;
                        const chainBadge = getSymbolChainBadge(h.symbol);
                        const stockInfo = stockMeta[h.symbol];
                        const pricePrec = inferPricePrecision(val.livePrice ?? h.avgBuyPrice);
                        const pnlUp = (val.totalPnlUsd ?? 0) >= 0;
                        const menuOpen = openMenuId === h.id;
                        const openUpward =
                          enrichedAssetRows.length >= 3 && idx >= enrichedAssetRows.length - 2;
                        const sourceLabel =
                          h.assetType === 'stock'
                            ? isFuturesSymbol(h.symbol) || stockInfo?.quoteType === 'FUTURE'
                              ? 'Futures'
                              : stockInfo?.quoteType === 'ETF'
                                ? 'ETF'
                                : 'Stock'
                            : chainBadge
                              ? `${chainBadge} DEX`
                              : getSymbolSourceLabel(h.symbol);

                        const txCount = getEffectiveTransactionsForHolding(h).length;
                        const isHistoryOpen = Boolean(expandedHistoryIds[h.id]);

                        return (
                          <React.Fragment key={h.id}>
                            <tr
                              data-testid={`holding-row-${h.symbol}`}
                              onClick={() => onOpenChart(h.symbol)}
                              className="cursor-pointer transition-colors hover:bg-[#1e222d]"
                            >
                              <td className="px-4 py-[var(--vv-portfolio-table-py)]">
                                <div className="flex min-w-0 items-center gap-2.5">
                                  <AssetIcon
                                    symbol={h.symbol}
                                    assetType={h.assetType}
                                    logoUrl={dexPairs[h.symbol]?.logoUrl}
                                    size={24}
                                  />
                                  <div className="min-w-0">
                                    <div className="flex min-w-0 items-center gap-2">
                                      <span className="max-w-[150px] lg:max-w-[190px] truncate font-mono font-semibold leading-tight text-white text-[length:var(--vv-ticker-size)]">
                                        {displayLabel}
                                      </span>
                                      <span className="shrink-0 text-[11px] text-[#787b86]">{sourceLabel}</span>
                                    </div>
                                    {(stockInfo?.name || row.quote?.name || h.notes) && (
                                      <div className="mt-0.5 max-w-[200px] truncate text-[11px] text-[#5d606b]">
                                        {h.notes || stockInfo?.name || row.quote?.name}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              </td>

                              <td className="px-2.5 py-[var(--vv-portfolio-table-py)] text-right font-mono leading-tight text-white tabular-nums text-[length:var(--vv-price-size)]">
                                {val.livePrice !== null ? (
                                  formatCurrencyAmount(val.livePrice, h.currency, pricePrec)
                                ) : (
                                  <span className="text-[#5d606b]">…</span>
                                )}
                              </td>

                              <td className="px-2 py-[var(--vv-portfolio-table-py)] text-right font-mono leading-tight tabular-nums text-[length:var(--vv-pct-size)]">
                                {formatDeltaCell(row.change1h)}
                              </td>

                              <td className="px-2 py-[var(--vv-portfolio-table-py)] text-right font-mono leading-tight tabular-nums text-[length:var(--vv-pct-size)]">
                                {formatDeltaCell(row.change24h)}
                              </td>

                              <td className="px-2 py-[var(--vv-portfolio-table-py)] text-right font-mono leading-tight tabular-nums text-[length:var(--vv-pct-size)]">
                                {formatDeltaCell(row.change7d)}
                              </td>

                              <td className="px-2 py-[var(--vv-portfolio-table-py)] text-right font-mono leading-tight tabular-nums text-[length:var(--vv-pct-size)]">
                                {formatDeltaCell(row.change30d)}
                              </td>

                              <td className="px-3 py-[var(--vv-portfolio-table-py)] text-right font-mono tabular-nums">
                                <div
                                  title={formatEurRowTooltip(row.valueUsd, eurRate, {
                                    privacyMode,
                                  })}
                                  className="font-semibold leading-tight text-white text-[length:var(--vv-price-size)]"
                                >
                                  {mask(formatCurrencyAmount(row.valueUsd, 'USD', 2))}
                                </div>
                                <div className="mt-0.5 text-[11px] text-[#787b86]">
                                  {mask(formatQuantity(h.quantity))} {displayLabel.split('/')[0]}
                                </div>
                              </td>

                              <td className="px-3 py-[var(--vv-portfolio-table-py)] text-right font-mono leading-tight text-[#d1d4dc] tabular-nums text-[length:var(--vv-price-size)]">
                                {formatCurrencyAmount(h.avgBuyPrice, h.currency, pricePrec)}
                              </td>

                              <td className="px-3 py-[var(--vv-portfolio-table-py)] text-right font-mono tabular-nums">
                                {val.totalPnlUsd !== null ? (
                                  <div className={pnlUp ? 'text-[#089981]' : 'text-[#f23645]'}>
                                    <div
                                      title={formatEurRowTooltip(val.totalPnlUsd, eurRate, {
                                        signed: true,
                                        historical: true,
                                        privacyMode,
                                      })}
                                      className="font-semibold leading-tight text-[length:var(--vv-price-size)]"
                                    >
                                      {mask(formatCurrencyAmount(val.totalPnlUsd, 'USD', 2, true))}
                                    </div>
                                    {val.totalPnlPct !== null && (
                                      <div className="mt-0.5 leading-tight text-[length:var(--vv-pct-size)]">
                                        {formatPercent(val.totalPnlPct)}
                                      </div>
                                    )}
                                  </div>
                                ) : (
                                  <span className="text-[#5d606b]">—</span>
                                )}
                              </td>

                              <td
                                className="px-4 py-[var(--vv-portfolio-table-py)] text-right"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="relative inline-flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    data-testid={`toggle-history-${h.symbol}`}
                                    aria-expanded={isHistoryOpen}
                                    onClick={() => toggleHistoryDrawer(h.id)}
                                    title={`Toggle ${displayLabel} transaction history`}
                                    className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                                      isHistoryOpen
                                        ? 'border-[#2962ff]/50 bg-[#2962ff]/15 text-[#5b8cff]'
                                        : 'border-[#2a2e39] bg-[#131722] text-[#868993] hover:border-[#3b4150] hover:text-white'
                                    }`}
                                  >
                                    <span>History</span>
                                    <span className="font-mono tabular-nums">({txCount})</span>
                                    <ChevronDown
                                      className={`h-3 w-3 transition-transform duration-150 ${
                                        isHistoryOpen ? 'rotate-180' : ''
                                      }`}
                                    />
                                  </button>

                                  <button
                                    type="button"
                                    data-testid={`quick-add-tx-${h.symbol}`}
                                    onClick={() =>
                                      setModal({ kind: 'addTransaction', prefillHolding: h })
                                    }
                                    aria-label={`Add transaction for ${displayLabel}`}
                                    title="Add transaction"
                                    className="rounded border border-[#2a2e39] bg-[#131722] p-1.5 text-[#d1d4dc] transition-colors hover:border-[#2962ff] hover:text-white"
                                  >
                                    <Plus className="h-3.5 w-3.5" />
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => setOpenMenuId(menuOpen ? null : h.id)}
                                    aria-label={`More actions for ${displayLabel}`}
                                    title="More actions"
                                    className="rounded border border-transparent p-1.5 text-[#868993] transition-colors hover:border-[#2a2e39] hover:bg-[#131722] hover:text-white"
                                  >
                                    <MoreHorizontal className="h-3.5 w-3.5" />
                                  </button>

                                  {menuOpen && (
                                    <div
                                      className={`absolute right-0 z-30 w-40 rounded border border-[#2a2e39] bg-[#131722] py-1 shadow-2xl ${
                                        openUpward ? 'bottom-full mb-1' : 'top-full mt-1'
                                      }`}
                                    >
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenMenuId(null);
                                          setModal({ kind: 'editHolding', holding: h });
                                        }}
                                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white"
                                      >
                                        <Pencil className="h-3.5 w-3.5 text-[#868993]" />
                                        <span>Edit holding</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenMenuId(null);
                                          onOpenChart(h.symbol);
                                        }}
                                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-[#d1d4dc] hover:bg-[#1e222d] hover:text-white"
                                      >
                                        <ExternalLink className="h-3.5 w-3.5 text-[#868993]" />
                                        <span>Open chart</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setOpenMenuId(null);
                                          onDeleteHolding(h.id);
                                        }}
                                        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-[#f23645] hover:bg-[#f23645]/10"
                                      >
                                        <Trash2 className="h-3.5 w-3.5" />
                                        <span>Remove</span>
                                      </button>
                                    </div>
                                  )}
                                </div>
                              </td>
                            </tr>

                            {isHistoryOpen && (
                              <tr
                                data-testid={`holding-history-row-${h.symbol}`}
                                className="bg-[#0e121a]"
                              >
                                <td colSpan={10} className="p-0">
                                  <AssetHistoryDrawer
                                    holding={h}
                                    displayLabel={displayLabel}
                                    privacyMode={privacyMode}
                                    confirmDeleteKey={confirmDeleteTxKey}
                                    onRequestDelete={setConfirmDeleteTxKey}
                                    onCancelDelete={() => setConfirmDeleteTxKey(null)}
                                    onConfirmDelete={handleConfirmDeleteTransaction}
                                    onEditTransaction={handleEditInlineTransaction}
                                    variant="desktop"
                                  />
                                </td>
                              </tr>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Assets Cards */}
                <div className="space-y-2.5 md:hidden">
                  {enrichedAssetRows.map((row) => {
                    const { holding: h, val, displayLabel } = row;
                    const chainBadge = getSymbolChainBadge(h.symbol);
                    const pricePrec = inferPricePrecision(val.livePrice ?? h.avgBuyPrice);
                    const pnlUp = (val.totalPnlUsd ?? 0) >= 0;
                    const txCount = getEffectiveTransactionsForHolding(h).length;
                    const isHistoryOpen = Boolean(expandedHistoryIds[h.id]);

                    return (
                      <div
                        key={h.id}
                        data-testid={`mobile-holding-card-${h.symbol}`}
                        onClick={() => onOpenChart(h.symbol)}
                        className="overflow-hidden rounded border border-[#2a2e39] bg-[#0b0e11] p-[var(--vv-portfolio-card-p)]"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex min-w-0 flex-1 items-center gap-2.5">
                            <AssetIcon
                              symbol={h.symbol}
                              assetType={h.assetType}
                              logoUrl={dexPairs[h.symbol]?.logoUrl}
                              size={24}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span className="truncate font-mono font-semibold leading-tight text-white text-[length:var(--vv-ticker-size)]">
                                  {displayLabel}
                                </span>
                                <span className="shrink-0 text-[11px] text-[#787b86]">
                                  {h.assetType === 'stock'
                                    ? isFuturesSymbol(h.symbol) ||
                                      stockMeta[h.symbol]?.quoteType === 'FUTURE'
                                      ? 'Futures'
                                      : stockMeta[h.symbol]?.quoteType === 'ETF'
                                        ? 'ETF'
                                        : 'Stock'
                                    : chainBadge
                                      ? `${chainBadge} DEX`
                                      : getSymbolSourceLabel(h.symbol)}
                                </span>
                              </div>
                              <div className="mt-0.5 truncate font-mono leading-snug text-[#787b86] tabular-nums text-[length:var(--vv-pct-size)]">
                                {val.livePrice !== null
                                  ? formatCurrencyAmount(val.livePrice, h.currency, pricePrec)
                                  : '…'}{' '}
                                · 24h {formatDeltaCell(row.change24h)}
                              </div>
                            </div>
                          </div>

                          <div className="shrink-0 text-right font-mono tabular-nums">
                            <div
                              title={formatEurRowTooltip(row.valueUsd, eurRate, { privacyMode })}
                              className="font-semibold leading-tight text-white text-[length:var(--vv-price-size)]"
                            >
                              {mask(formatCurrencyAmount(row.valueUsd, 'USD', 2))}
                            </div>
                            {val.totalPnlUsd !== null && (
                              <div
                                title={formatEurRowTooltip(val.totalPnlUsd, eurRate, {
                                  signed: true,
                                  historical: true,
                                  privacyMode,
                                })}
                                className={`mt-0.5 leading-tight text-[length:var(--vv-pct-size)] ${pnlUp ? 'text-[#089981]' : 'text-[#f23645]'}`}
                              >
                                {mask(formatCurrencyAmount(val.totalPnlUsd, 'USD', 2, true))}
                                {val.totalPnlPct !== null && ` (${formatPercent(val.totalPnlPct)})`}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="mt-2.5 grid grid-cols-4 gap-2 border-t border-[#1e222d] pt-2.5 font-mono text-[11px] tabular-nums">
                          <div>
                            <div className="text-[#5d606b]">Qty</div>
                            <div className="text-[#d1d4dc]">{mask(formatQuantity(h.quantity))}</div>
                          </div>
                          <div>
                            <div className="text-[#5d606b]">Avg Buy</div>
                            <div className="text-[#d1d4dc]">
                              {formatCurrencyAmount(h.avgBuyPrice, h.currency, pricePrec)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[#5d606b]">7d%</div>
                            <div>{formatDeltaCell(row.change7d)}</div>
                          </div>
                          <div className="text-right">
                            <div className="text-[#5d606b]">30d%</div>
                            <div>{formatDeltaCell(row.change30d)}</div>
                          </div>
                        </div>

                        <div
                          className="mt-3 flex items-center justify-between gap-2 border-t border-[#1e222d] pt-2.5"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            data-testid={`mobile-toggle-history-${h.symbol}`}
                            aria-expanded={isHistoryOpen}
                            onClick={() => toggleHistoryDrawer(h.id)}
                            className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                              isHistoryOpen
                                ? 'border-[#2962ff]/50 bg-[#2962ff]/15 text-[#5b8cff]'
                                : 'border-[#2a2e39] bg-[#131722] text-[#868993] hover:text-white'
                            }`}
                          >
                            <span>History</span>
                            <span className="font-mono text-[11px] tabular-nums">({txCount})</span>
                            <ChevronDown
                              className={`h-3.5 w-3.5 transition-transform duration-150 ${
                                isHistoryOpen ? 'rotate-180' : ''
                              }`}
                            />
                          </button>

                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setModal({ kind: 'addTransaction', prefillHolding: h })
                              }
                              className="inline-flex items-center gap-1 rounded border border-[#2962ff]/40 bg-[#2962ff]/15 px-2.5 py-1 text-xs font-medium text-[#5b8cff] whitespace-nowrap shrink-0"
                            >
                              <Plus className="h-3 w-3" />
                              <span>Trade</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setModal({ kind: 'editHolding', holding: h })}
                              className="rounded border border-[#2a2e39] px-2.5 py-1 text-xs text-[#d1d4dc] whitespace-nowrap shrink-0"
                            >
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => onDeleteHolding(h.id)}
                              aria-label={`Remove ${displayLabel}`}
                              className="rounded border border-[#2a2e39] p-1 text-[#868993] hover:text-[#f23645]"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </div>

                        {isHistoryOpen && (
                          <AssetHistoryDrawer
                            holding={h}
                            displayLabel={displayLabel}
                            privacyMode={privacyMode}
                            confirmDeleteKey={confirmDeleteTxKey}
                            onRequestDelete={setConfirmDeleteTxKey}
                            onCancelDelete={() => setConfirmDeleteTxKey(null)}
                            onConfirmDelete={handleConfirmDeleteTransaction}
                            onEditTransaction={handleEditInlineTransaction}
                            variant="mobile"
                          />
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )
          ) : (
            /* TRANSACTIONS LEDGER TAB */
            <div className="overflow-x-auto rounded border border-[#2a2e39] bg-[#0b0e11]">
              {transactionRows.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-[#787b86]">
                  No transactions match this filter.
                </div>
              ) : (
                <table className="w-full border-collapse text-left">
                  <thead>
                    <tr className="border-b border-[#2a2e39] text-[11px] font-medium text-[#787b86]">
                      <th className="px-4 py-2.5">Asset</th>
                      <th className="px-3 py-2.5">Side</th>
                      <th className="px-3 py-2.5">Date &amp; Time</th>
                      <th className="px-3 py-2.5 text-right">Quantity</th>
                      <th className="px-3 py-2.5 text-right">Price</th>
                      <th className="px-3 py-2.5 text-right">Fee</th>
                      <th className="px-3 py-2.5 text-right">Total</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#1e222d] text-xs">
                    {transactionRows.map((row) => {
                      const tx = row.transaction;
                      const isBuy = tx.type === 'buy';
                      const isLegacy = row.isLegacySynthetic || tx.date <= 0;
                      const pricePrec = inferPricePrecision(tx.price);
                      const total = isBuy
                        ? tx.quantity * tx.price + tx.fee
                        : Math.max(0, tx.quantity * tx.price - tx.fee);
                      const displayLabel = formatSymbolDisplay(row.symbol);
                      const txKey = `${row.holdingId}:${tx.id}`;
                      const isConfirming = confirmDeleteTxKey === txKey;

                      return (
                        <tr
                          key={`${row.holdingId}-${tx.id}`}
                          data-testid={`tx-row-${tx.id}`}
                          className="transition-colors hover:bg-[#1e222d]"
                        >
                          <td className="px-4 py-2.5">
                            <button
                              type="button"
                              onClick={() => onOpenChart(row.symbol)}
                              className="flex items-center gap-2 text-left hover:text-white"
                            >
                              <AssetIcon
                                symbol={row.symbol}
                                assetType={row.assetType}
                                logoUrl={dexPairs[row.symbol]?.logoUrl}
                                size={20}
                              />
                              <div>
                                <div className="font-mono font-semibold text-white">
                                  {displayLabel}
                                </div>
                                {tx.notes && (
                                  <div className="max-w-[180px] truncate text-[11px] text-[#5d606b]">
                                    {tx.notes}
                                  </div>
                                )}
                              </div>
                            </button>
                          </td>

                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold tracking-wide ${
                                isBuy
                                  ? 'bg-[#089981]/15 text-[#089981]'
                                  : 'bg-[#f23645]/15 text-[#f23645]'
                              }`}
                            >
                              {isBuy ? 'BUY' : 'SELL'}
                            </span>
                          </td>

                          <td className="px-3 py-2.5 font-mono text-[11px] tabular-nums whitespace-nowrap">
                            {isLegacy ? (
                              <span className="text-[#f59e0b]">Legacy / Initial</span>
                            ) : (
                              <span className="text-[#868993]">
                                {formatTransactionDateTime(tx.date)}
                              </span>
                            )}
                          </td>

                          <td className="px-3 py-2.5 text-right font-mono text-[#d1d4dc] tabular-nums">
                            {mask(formatQuantity(tx.quantity))}
                          </td>

                          <td className="px-3 py-2.5 text-right font-mono text-[#d1d4dc] tabular-nums">
                            {formatCurrencyAmount(tx.price, row.currency, pricePrec)}
                          </td>

                          <td className="px-3 py-2.5 text-right font-mono text-[#787b86] tabular-nums">
                            {tx.fee > 0
                              ? mask(formatCurrencyAmount(tx.fee, row.currency, 2))
                              : '—'}
                          </td>

                          <td className="px-3 py-2.5 text-right font-mono font-semibold text-white tabular-nums">
                            {mask(formatCurrencyAmount(total, row.currency, 2))}
                          </td>

                          <td className="px-4 py-2.5 text-right whitespace-nowrap">
                            {isConfirming ? (
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleConfirmDeleteTransaction(row.holdingId, tx.id)
                                  }
                                  className="rounded bg-[#f23645] px-2 py-0.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#d92d3b] whitespace-nowrap shrink-0"
                                >
                                  Confirm
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteTxKey(null)}
                                  className="rounded border border-[#2a2e39] bg-[#131722] px-2 py-0.5 text-[11px] text-[#d1d4dc] transition-colors hover:text-white whitespace-nowrap shrink-0"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleEditInlineTransaction(row.holding, tx)}
                                  aria-label={`Edit ${displayLabel} transaction`}
                                  title="Edit transaction"
                                  className="rounded p-1.5 text-[#868993] hover:bg-[#2a2e39] hover:text-white"
                                >
                                  <Pencil className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteTxKey(txKey)}
                                  aria-label={`Delete ${displayLabel} transaction`}
                                  title="Delete transaction"
                                  className="rounded p-1.5 text-[#868993] hover:bg-[#f23645]/15 hover:text-[#f23645]"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Add / Edit Transaction & Edit Holding Modal */}
      <PortfolioTransactionModal
        modal={modal}
        holdings={holdings}
        quotes={effectiveQuotes}
        pairs={pairs}
        krakenPairs={krakenPairs}
        kucoinPairs={kucoinPairs}
        okxPairs={okxPairs}
        dexPairs={dexPairs}
        onClose={handleCloseModal}
        onLogTransaction={onLogTransaction}
        onUpdateTransaction={onUpdateTransaction}
        onUpdateHolding={onUpdateHolding}
      />
    </section>
  );
}
