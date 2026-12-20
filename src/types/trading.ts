export type TimeframeInterval = '1m' | '5m' | '15m' | '1h' | '4h' | '1d' | '1w' | '1M';

export type TimeframeLabel = '1m' | '5m' | '15m' | '1h' | '4h' | '1D' | '1W' | '1M';

export type QuoteAsset = 'USDT' | 'USDC' | 'EUR';

export type AssetType = 'crypto' | 'stock';

export type DexNetwork =
  | 'solana'
  | 'eth'
  | 'base'
  | 'arbitrum'
  | 'bsc'
  | 'polygon'
  | 'avax'
  | 'optimism'
  | 'sui'
  | 'ton';

export interface TimeframeOption {
  label: TimeframeLabel;
  interval: TimeframeInterval;
  periodType: 'minute' | 'hour' | 'day' | 'week' | 'month';
  periodSpan: number;
}

export interface MarketPair {
  symbol: string;
  base: string;
  quote: QuoteAsset | 'USD' | string;
  pricePrecision: number;
  volumePrecision: number;
  assetType?: AssetType;
  source?: 'binance' | 'kraken' | 'kucoin' | 'okx' | 'dex' | 'yahoo' | 'ratio';
  instId?: string;
  name?: string;
  exchange?: string;
  quoteType?: string;
  currency?: string;
  network?: DexNetwork;
  chainLabel?: string;
  dexId?: string;
  tokenAddress?: string;
  poolAddress?: string;
  liquidityUsd?: number;
  volume24hUsd?: number;
  priceUsd?: number;
  change24h?: number;
  utcDayOpen?: number;
  utcDayKey?: string;
  high24h?: number;
  low24h?: number;
  logoUrl?: string;
}

export interface StockSearchResult {
  symbol: string;
  name: string;
  exchange: string;
  quoteType: string;
  assetType: 'stock';
}

export interface OhlcBar {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  [key: string]: unknown;
}

export interface TickerQuote {
  symbol: string;
  price: number;
  changePct: number;
  priceChange?: number;
  change24h?: number;
  utcDayOpen?: number;
  utcDayKey?: string;
  previousClose?: number;
  currency?: string;
  name?: string;
  exchange?: string;
  high24h?: number;
  low24h?: number;
  volume24h?: number;
  updatedAt: number;
}

export type FeedConnectionStatus = 'live' | 'reconnecting' | 'stale';

export type PortfolioTransactionType = 'buy' | 'sell';

export interface PortfolioTransaction {
  id: string;
  type: PortfolioTransactionType;
  quantity: number;
  price: number;
  fee: number;
  date: number; // UTC epoch ms (0 means undated legacy baseline)
  notes?: string;
}

export interface PortfolioHolding {
  id: string;
  symbol: string;
  assetType: AssetType;
  quantity: number;
  avgBuyPrice: number;
  currency: string;
  notes?: string;
  realizedPnl?: number;
  transactions?: PortfolioTransaction[];
}

export type PortfolioAnalyticsRange = '24h' | '7d' | '30d' | '90d' | 'all';

export type PortfolioBenchmarkKey = 'BTC' | 'SPY' | 'QQQ' | 'GLD';

export interface PortfolioAnalyticsPoint {
  timestamp: number;
  portfolioValueUsd: number;
  portfolioReturnPct: number;
  btcReturnPct: number;
  benchmarkReturns?: Partial<Record<PortfolioBenchmarkKey, number>>;
}

export interface PortfolioBenchmarkComparisonMetrics {
  benchmarkReturnPct: number | null;
  alphaPct: number | null;
  beta: number | null;
}

export interface PortfolioRiskMetrics {
  periodReturnPct: number | null;
  ytdReturnPct: number | null;
  maxDrawdownPct: number | null;
  sharpeRatio: number | null;
  riskFreeRatePct: number;
  byBenchmark: Record<PortfolioBenchmarkKey, PortfolioBenchmarkComparisonMetrics>;
}

export interface PortfolioAssetMetrics {
  symbol: string;
  latestPrice: number | null;
  latestPriceUsd: number | null;
  change1h: number | null;
  change24h: number | null;
  change7d: number | null;
  change30d: number | null;
}

export interface PortfolioAnalyticsResponse {
  range: PortfolioAnalyticsRange;
  valuationMode: 'dated' | 'backtest';
  fxRatesToUsd: Record<string, number>;
  points: PortfolioAnalyticsPoint[];
  assetMetrics: Record<string, PortfolioAssetMetrics>;
  portfolioChange24hUsd: number | null;
  portfolioChange24hPct: number | null;
  riskMetrics?: PortfolioRiskMetrics;
  warnings: string[];
  generatedAt: number;
}

export type MacroStripItemId = 'BTC' | 'SPY' | 'QQQ' | 'GLD' | 'DXY' | 'US10Y';

export type MacroStripDisplayFormat = 'price' | 'index' | 'yield';

export type MacroStripChangeUnit = 'pct' | 'bps';

export interface MacroStripItem {
  id: MacroStripItemId;
  label: string;
  name: string;
  chartSymbol: string | null;
  upstreamSymbol: string;
  displayFormat: MacroStripDisplayFormat;
  changeUnit: MacroStripChangeUnit;
  price: number | null;
  previousClose: number | null;
  changePct: number | null;
  changeBps: number | null;
  sparkline: number[];
  status: 'ok' | 'stale' | 'unavailable';
  updatedAt: number | null;
}

export interface MacroStripResponse {
  items: MacroStripItem[];
  generatedAt: number;
  cached: boolean;
  partial: boolean;
}

export type PersistedDrawingToolId =
  | 'horizontalStraightLine'
  | 'horizontalRayLine'
  | 'verticalStraightLine'
  | 'straightLine'
  | 'priceLine'
  | 'segment'
  | 'rayLine'
  | 'infoLine'
  | 'crossline'
  | 'parallelStraightLine'
  | 'priceChannelLine'
  | 'fibonacciLine'
  | 'rectBox'
  | 'priceRange'
  | 'brush'
  | 'simpleAnnotation'
  | 'emojiMarker'
  | 'gifMarker';

export type DrawingToolId = 'cursor' | PersistedDrawingToolId | 'measureTool';

export type MagnetMode = 'normal' | 'weak_magnet';

export type LineStyleType = 'solid' | 'dashed' | 'dotted';

export type GiphyMediaType = 'sticker' | 'gif';

export interface GiphySearchItem {
  id: string;
  title: string;
  url: string;
  previewUrl: string;
  width: number;
  height: number;
  aspectRatio: number;
  mediaType: GiphyMediaType;
}

export interface EmojiMarkerExtendData {
  symbol: string;
  fontSize: number;
  color: string;
  rotation?: number;
  flipX?: boolean;
  opacity?: number;
  label?: string;
}

export interface GifMarkerExtendData {
  giphyId: string;
  url: string;
  previewUrl: string;
  title: string;
  mediaType: GiphyMediaType;
  width: number;
  aspectRatio: number;
  opacity: number;
  rotation?: number;
  flipX?: boolean;
}

export interface SerializedPoint {
  timestamp?: number;
  value?: number;
  dataIndex?: number;
}

export interface SerializedDrawingStyles {
  color: string;
  lineStyle: LineStyleType;
  lineWidth: number;
}

export interface SerializedDrawing {
  id: string;
  name: PersistedDrawingToolId;
  points: SerializedPoint[];
  styles: SerializedDrawingStyles;
  lock: boolean;
  extendData?: string | EmojiMarkerExtendData | GifMarkerExtendData;
}

export type IndicatorKey = 'ema' | 'sma' | 'boll' | 'vwap' | 'vol' | 'rsi' | 'macd';

export type IndicatorFontFamily = 'sans' | 'mono' | 'inter';

export type IndicatorFontWeight = 'normal' | 'bold';

export interface IndicatorLegendTypography {
  fontSize: number;
  fontWeight: IndicatorFontWeight;
  fontFamily: IndicatorFontFamily;
}

export interface IndicatorLineStyle {
  color: string;
  lineWidth: number;
  lineStyle: LineStyleType;
}

export interface MovingAverageIndicatorConfig {
  enabled: boolean;
  periods: number[];
  colors?: string[];
  lineWidths?: number[];
  lineStyles?: LineStyleType[];
  enabledLines?: boolean[];
}

export interface BollIndicatorConfig {
  enabled: boolean;
  period: number;
  stdDev: number;
  upper?: IndicatorLineStyle;
  basis?: IndicatorLineStyle;
  lower?: IndicatorLineStyle;
  showFill?: boolean;
  fillColor?: string;
  fillOpacity?: number; // 0..50 integer percent
}

export interface VwapIndicatorConfig {
  enabled: boolean;
  line?: IndicatorLineStyle;
}

export interface VolIndicatorConfig {
  enabled: boolean;
  upColor?: string;
  downColor?: string;
  showMa?: boolean;
  maPeriod?: number;
  maLine?: IndicatorLineStyle;
}

export interface RsiIndicatorConfig {
  enabled: boolean;
  period: number;
  line?: IndicatorLineStyle;
  showBands?: boolean;
  bandColor?: string;
  bandOpacity?: number; // 0..50 integer percent
}

export interface MacdIndicatorConfig {
  enabled: boolean;
  fast: number;
  slow: number;
  signal: number;
  macdLine?: IndicatorLineStyle;
  signalLine?: IndicatorLineStyle;
  histUpColor?: string;
  histDownColor?: string;
}

export interface IndicatorSettings {
  ema: MovingAverageIndicatorConfig;
  sma: MovingAverageIndicatorConfig;
  boll: BollIndicatorConfig;
  vwap: VwapIndicatorConfig;
  vol: VolIndicatorConfig;
  rsi: RsiIndicatorConfig;
  macd: MacdIndicatorConfig;
  legendTypography?: IndicatorLegendTypography;
}

export type CandleStyleType = 'candle_solid' | 'candle_stroke' | 'area';

export type PriceScaleMode = 'normal' | 'logarithm';

export type DisplayRowDensity = 'compact' | 'comfortable';

export interface ChartDisplaySettings {
  showGrid: boolean;
  candleType: CandleStyleType;
  priceScale: PriceScaleMode;
  showWatermark: boolean;
  tickerFontSize?: number;
  rowDensity?: DisplayRowDensity;
  showTradeMarkers?: boolean;
  showAvgEntryLine?: boolean;
}

export type WatchlistFlagColor = 'red' | 'blue' | 'green' | 'amber';

export type WatchlistFlagValue = WatchlistFlagColor | null;

export type WatchlistSectionKey = 'crypto' | 'stocks' | 'ratios';

export type WatchlistCollapsedSections = Partial<Record<WatchlistSectionKey, boolean>>;

export interface WatchlistItem {
  symbol: string;
  flagColor?: WatchlistFlagValue;
}

export interface CompareOverlayItem {
  symbol: string;
  color: string;
  visible: boolean;
}

export interface ParsedRatioSymbol {
  numerator: string;
  denominator: string;
  canonical: string;
  displayLabel: string;
}

export interface WorkspaceState {
  activeSymbol: string;
  activeInterval: TimeframeInterval;
  watchlist: string[];
  watchlistFlags?: Record<string, WatchlistFlagValue>;
  collapsedWatchlistSections?: WatchlistCollapsedSections;
  indicators: IndicatorSettings;
  display: ChartDisplaySettings;
  drawingsBySymbol: Record<string, SerializedDrawing[]>;
  marketBrief?: MarketBriefSettings;
  updatedAt: number;
}

export interface WorkspaceBackupPayload {
  version: 1 | 2;
  exportedAt: string;
  app: 'VinnieView' | 'KryptoDesk';
  workspace: WorkspaceState;
  portfolio?: PortfolioHolding[];
}

export type SaveStatus = 'local' | 'saving' | 'synced' | 'error';

export type AlertType = 'price' | 'ema';

export type StaticPriceAlertCondition = 'above' | 'below' | 'cross';

export type EmaAlertCondition = 'crosses_above' | 'crosses_below' | 'within_pct';

export type PriceAlertCondition = StaticPriceAlertCondition | EmaAlertCondition;

export type EmaAlertTriggerOn = 'candle_close' | 'live_price';

export type PriceAlertSource = 'binance' | 'kraken' | 'kucoin' | 'okx' | 'dex' | 'yahoo' | 'ratio';

export interface PriceAlert {
  id: string;
  symbol: string;
  source: PriceAlertSource;
  alertType?: AlertType;
  condition: PriceAlertCondition;
  targetPrice: number;
  emaPeriod?: number;
  emaTimeframe?: TimeframeInterval;
  emaTriggerOn?: EmaAlertTriggerOn;
  withinPct?: number;
  lastEmaValue?: number | null;
  note?: string;
  active: boolean;
  triggeredAt: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface AlertDraft {
  symbol: string;
  alertType?: AlertType;
  targetPrice?: number;
  condition?: PriceAlertCondition;
  emaPeriod?: number;
  emaTimeframe?: TimeframeInterval;
  emaTriggerOn?: EmaAlertTriggerOn;
  withinPct?: number;
  note?: string;
}

export interface EmaAlertSnapshot {
  emaValue: number | null;
  evaluatedPrice: number | null;
  distancePct: number | null;
  updatedAt: number;
}

export interface PushSubscriptionRecord {
  endpoint: string;
  p256dh?: string;
  auth?: string;
  updatedAt: number;
}

export type MobileTabId = 'chart' | 'watchlist' | 'portfolio' | 'alerts';

export type MarketBriefCadence = 'off' | 'daily' | 'weekly';

export type MarketBriefDayOfWeek =
  | 'monday'
  | 'tuesday'
  | 'wednesday'
  | 'thursday'
  | 'friday'
  | 'saturday'
  | 'sunday';

export type MarketBriefProximityPct = 2 | 3 | 5;

export type MarketBriefDepth = 'basic' | 'detailed';

export interface MarketBriefSettings {
  cadence: MarketBriefCadence;
  dayOfWeek: MarketBriefDayOfWeek;
  depth: MarketBriefDepth;
  timezone?: string;
  includePortfolioPnl: boolean;
  includeWatchlistMovers: boolean;
  includeApproachingAlerts: boolean;
  approachingThresholdPct: MarketBriefProximityPct;
  includeAiRecap: boolean;
}



