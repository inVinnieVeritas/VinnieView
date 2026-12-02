import { registerIndicator, type IndicatorFigure, type KLineData } from 'klinecharts';

export interface BollPoint {
  up?: number;
  mid?: number;
  dn?: number;
}

export interface VwapPoint {
  vwap?: number;
}

export type SmaPoint = Record<string, number | undefined>;

export interface RsiPoint {
  rsi?: number;
}

export interface BollExtendData {
  showFill?: boolean;
  fillColor?: string;
  fillOpacity?: number; // 0..50 percent
  logScale?: boolean;
  interval?: string;
}

export interface BollingerCalcOptions {
  /** Guard DN against negative/near-zero values that distort logarithmic price scaling */
  guardLogScale?: boolean;
  /** Timeframe interval (e.g., '1M') where wide multi-year sigma frequently drives raw DN <= 0 */
  interval?: string;
}

export interface RsiExtendData {
  showBands?: boolean;
  bandColor?: string;
  bandOpacity?: number; // 0..50 percent
}

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function hexToRgbaSafe(hex: string, alpha: number, fallbackHex: string): string {
  const safeHex = HEX_COLOR_RE.test(hex) ? hex : fallbackHex;
  const safeAlpha = Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 0.12));
  const r = parseInt(safeHex.slice(1, 3), 16);
  const g = parseInt(safeHex.slice(3, 5), 16);
  const b = parseInt(safeHex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${safeAlpha})`;
}

/**
 * Distinct per-period line colors for SMA (chosen to stay visually distinct from EMA's
 * amber / blue / purple palette when both moving average overlays are enabled together).
 */
export const SMA_LINE_COLORS = [
  '#38bdf8', // Sky
  '#ec4899', // Pink
  '#84cc16', // Lime
  '#f97316', // Orange
  '#14b8a6', // Teal
  '#e879f9', // Fuchsia
] as const;

/**
 * Computes true arithmetic Simple Moving Averages across all configured periods,
 * matching TradingView's ta.sma(close, length) exactly.
 */
export function calculateSimpleMovingAverages(
  dataList: readonly KLineData[],
  periods: readonly number[] = [20, 50]
): SmaPoint[] {
  const safePeriods =
    periods.length > 0
      ? periods.map((p) => Math.max(1, Math.min(500, Math.round(Number.isFinite(p) ? p : 20))))
      : [20, 50];

  const result: SmaPoint[] = Array.from({ length: dataList.length }, () => ({}));
  const rollingSums = new Array<number>(safePeriods.length).fill(0);

  for (let i = 0; i < dataList.length; i++) {
    const close = dataList[i].close;
    const row = result[i];

    for (let idx = 0; idx < safePeriods.length; idx++) {
      const period = safePeriods[idx];
      rollingSums[idx] += close;
      if (i >= period) {
        rollingSums[idx] -= dataList[i - period].close;
      }
      if (i >= period - 1) {
        row[`sma${idx}`] = rollingSums[idx] / period;
      }
    }
  }

  return result;
}

function buildSmaFigures(params: readonly number[]): Array<IndicatorFigure<SmaPoint>> {
  const safePeriods =
    params.length > 0
      ? params.map((p) => Math.max(1, Math.min(500, Math.round(Number.isFinite(p) ? p : 20))))
      : [20, 50];

  return safePeriods.map((period, idx) => {
    const fallbackColor = SMA_LINE_COLORS[idx % SMA_LINE_COLORS.length];
    return {
      key: `sma${idx}`,
      title: `SMA${period}: `,
      type: 'line',
      styles: ({ indicator }) => {
        const lineStyle = indicator.styles?.lines?.[idx];
        return {
          color: lineStyle?.color ?? fallbackColor,
          size: lineStyle?.size ?? 2,
          style: lineStyle?.style ?? 'solid',
          ...(lineStyle?.dashedValue ? { dashedValue: lineStyle.dashedValue } : {}),
        };
      },
    };
  });
}

/**
 * Computes standard Wilder's Relative Strength Index (RMA smoothing),
 * matching TradingView's ta.rsi(close, length) exactly.
 */
export function calculateWilderRsi(
  dataList: readonly KLineData[],
  period = 14
): RsiPoint[] {
  const safePeriod = Math.max(2, Math.min(100, Math.round(Number.isFinite(period) ? period : 14)));
  const result: RsiPoint[] = Array.from({ length: dataList.length }, () => ({}));
  if (dataList.length <= safePeriod) return result;

  let gainSum = 0;
  let lossSum = 0;

  for (let i = 1; i <= safePeriod; i++) {
    const diff = dataList[i].close - dataList[i - 1].close;
    if (diff > 0) gainSum += diff;
    else if (diff < 0) lossSum -= diff;
  }

  let avgGain = gainSum / safePeriod;
  let avgLoss = lossSum / safePeriod;

  const computeRsiValue = (gain: number, loss: number): number => {
    if (gain === 0 && loss === 0) return 50;
    if (loss === 0) return 100;
    const rs = gain / loss;
    return 100 - 100 / (1 + rs);
  };

  result[safePeriod] = { rsi: computeRsiValue(avgGain, avgLoss) };

  for (let i = safePeriod + 1; i < dataList.length; i++) {
    const diff = dataList[i].close - dataList[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;

    avgGain = (avgGain * (safePeriod - 1) + gain) / safePeriod;
    avgLoss = (avgLoss * (safePeriod - 1) + loss) / safePeriod;

    result[i] = { rsi: computeRsiValue(avgGain, avgLoss) };
  }

  return result;
}

/**
 * Computes classic Bollinger Bands (SMA basis + population standard deviation bands).
 * On logarithmic price scale or Monthly (`1M`) timeframe, guards `dn` against negative
 * or near-zero values (relative to the lookback candles) by omitting unsafe `dn` points
 * so the Y-axis stays proportional to the candles.
 */
export function calculateBollingerBands(
  dataList: readonly KLineData[],
  period = 20,
  stdDev = 2,
  options?: BollingerCalcOptions
): BollPoint[] {
  const safePeriod = Math.max(2, Math.round(Number.isFinite(period) ? period : 20));
  const safeStdDev = Number.isFinite(stdDev) && stdDev > 0 ? stdDev : 2;
  const isLogScale = Boolean(options?.guardLogScale);
  const isMonthly = options?.interval === '1M';
  const guardLower = isLogScale || isMonthly;
  const result: BollPoint[] = new Array(dataList.length);

  let rollingSum = 0;
  for (let i = 0; i < dataList.length; i++) {
    const close = dataList[i].close;
    rollingSum += close;
    if (i >= safePeriod) {
      rollingSum -= dataList[i - safePeriod].close;
    }

    if (i < safePeriod - 1) {
      result[i] = {};
      continue;
    }

    const mid = rollingSum / safePeriod;
    let sumSq = 0;
    let windowMinLow = Infinity;
    for (let j = i - safePeriod + 1; j <= i; j++) {
      const bar = dataList[j];
      const diff = bar.close - mid;
      sumSq += diff * diff;
      const candidateLow = bar.low > 0 ? bar.low : bar.close;
      if (candidateLow > 0 && candidateLow < windowMinLow) {
        windowMinLow = candidateLow;
      }
    }
    const sigma = Math.sqrt(sumSq / safePeriod);
    const up = mid + safeStdDev * sigma;
    const rawDn = mid - safeStdDev * sigma;

    let dn: number | undefined = rawDn;
    if (guardLower) {
      // Relative positive floor prevents near-zero DN from pulling log10 Y-axis down by decades
      const minSafeRatio = isLogScale ? 0.35 : 0.15;
      const minSafeFloor =
        Number.isFinite(windowMinLow) && windowMinLow > 0 ? windowMinLow * minSafeRatio : 0;
      if (!Number.isFinite(rawDn) || rawDn <= 0 || rawDn < minSafeFloor) {
        dn = undefined;
      }
    }

    result[i] = {
      up,
      mid,
      ...(dn !== undefined ? { dn } : {}),
    };
  }

  return result;
}

/**
 * Infers whether bars are intraday (< 20h median spacing) so VWAP resets daily on UTC midnight.
 */
function inferIsIntraday(dataList: readonly KLineData[]): boolean {
  if (dataList.length < 2) return true;
  const diffs: number[] = [];
  const sampleEnd = Math.min(dataList.length - 1, 30);
  for (let i = 1; i <= sampleEnd; i++) {
    const d = dataList[i].timestamp - dataList[i - 1].timestamp;
    if (d > 0) diffs.push(d);
  }
  if (diffs.length === 0) return true;
  diffs.sort((a, b) => a - b);
  // Lower quartile ignores overnight/weekend session gaps on intraday stock charts
  const typicalStep = diffs[Math.floor((diffs.length - 1) / 4)];
  return typicalStep < 20 * 60 * 60 * 1000;
}

/**
 * Computes Volume Weighted Average Price (VWAP): cumulative sum(typicalPrice * volume) / sum(volume).
 * Resets at UTC day boundaries on intraday timeframes, or runs cumulatively on daily/weekly timeframes.
 */
export function calculateVwap(
  dataList: readonly KLineData[],
  resetDaily?: boolean
): VwapPoint[] {
  const shouldResetDaily = resetDaily ?? inferIsIntraday(dataList);
  const result: VwapPoint[] = new Array(dataList.length);

  let currentDayKey: number | null = null;
  let cumPV = 0;
  let cumVol = 0;

  for (let i = 0; i < dataList.length; i++) {
    const bar = dataList[i];
    if (shouldResetDaily) {
      const dayKey = Math.floor(bar.timestamp / 86_400_000);
      if (dayKey !== currentDayKey) {
        currentDayKey = dayKey;
        cumPV = 0;
        cumVol = 0;
      }
    }

    const typicalPrice = (bar.high + bar.low + bar.close) / 3;
    const volume =
      typeof bar.volume === 'number' && Number.isFinite(bar.volume) && bar.volume > 0
        ? bar.volume
        : 0;

    cumPV += typicalPrice * volume;
    cumVol += volume;

    result[i] = {
      vwap: cumVol > 0 ? cumPV / cumVol : typicalPrice,
    };
  }

  return result;
}

let indicatorsRegistered = false;

/**
 * Registers custom TradingView-accurate indicators (`SMA`, `RSI`, shaded `BOLL`, `VWAP`) in klinecharts v10.
 */
export function registerCustomIndicators(): void {
  if (indicatorsRegistered) return;
  indicatorsRegistered = true;

  // 1. True Arithmetic Simple Moving Average (overrides klinecharts' weighted [12, 2] SMA)
  registerIndicator<SmaPoint, number>({
    name: 'SMA',
    shortName: 'SMA',
    series: 'price',
    precision: 2,
    calcParams: [20, 50],
    figures: buildSmaFigures([20, 50]),
    regenerateFigures: (params) => buildSmaFigures(params),
    calc: (dataList, indicator) => calculateSimpleMovingAverages(dataList, indicator.calcParams),
  });

  // 2. TradingView-style Single-Line Wilder's RSI with configurable 70/30 reference bands & translucent channel
  registerIndicator<RsiPoint, number, RsiExtendData>({
    name: 'RSI',
    shortName: 'RSI',
    series: 'normal',
    precision: 2,
    calcParams: [14],
    minValue: 0,
    maxValue: 100,
    figures: [
      {
        key: 'rsi',
        title: 'RSI: ',
        type: 'line',
        styles: ({ indicator }) => {
          const lineStyle = indicator.styles?.lines?.[0];
          return {
            color: lineStyle?.color ?? '#a855f7',
            size: lineStyle?.size ?? 2,
            style: lineStyle?.style ?? 'solid',
            ...(lineStyle?.dashedValue ? { dashedValue: lineStyle.dashedValue } : {}),
          };
        },
      },
    ],
    calc: (dataList, indicator) => {
      const period = Number(indicator.calcParams[0] ?? 14);
      return calculateWilderRsi(dataList, period);
    },
    draw: ({ ctx, indicator, bounding, yAxis }) => {
      if (!indicator.visible) return false;

      const ext =
        indicator.extendData && typeof indicator.extendData === 'object'
          ? indicator.extendData
          : ({} as RsiExtendData);
      if (ext.showBands === false) return false;

      const bandColor = typeof ext.bandColor === 'string' ? ext.bandColor : '#a855f7';
      const rawOpacity =
        typeof ext.bandOpacity === 'number' && Number.isFinite(ext.bandOpacity)
          ? Math.max(0, Math.min(50, ext.bandOpacity))
          : 8;
      const fillAlpha = rawOpacity / 100;
      const strokeAlpha = Math.max(0.28, Math.min(0.75, fillAlpha * 3.5 + 0.17));

      const y70 = yAxis.convertToPixel(70);
      const y50 = yAxis.convertToPixel(50);
      const y30 = yAxis.convertToPixel(30);

      if (!Number.isFinite(y70) || !Number.isFinite(y50) || !Number.isFinite(y30)) {
        return false;
      }

      const left = bounding.left;
      const right = bounding.left + bounding.width;
      const bandTop = Math.min(y70, y30);
      const bandHeight = Math.abs(y30 - y70);

      ctx.save();
      ctx.beginPath();
      ctx.rect(bounding.left, bounding.top, bounding.width, bounding.height);
      ctx.clip();

      // Translucent channel between 30 and 70
      if (fillAlpha > 0) {
        ctx.fillStyle = hexToRgbaSafe(bandColor, fillAlpha, '#a855f7');
        ctx.fillRect(left, bandTop, bounding.width, bandHeight);
      }

      // Horizontal dashed reference lines at 70 (overbought) and 30 (oversold)
      ctx.strokeStyle = hexToRgbaSafe(bandColor, strokeAlpha, '#a855f7');
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);

      const y70Crisp = Math.round(y70) + 0.5;
      ctx.beginPath();
      ctx.moveTo(left, y70Crisp);
      ctx.lineTo(right, y70Crisp);
      ctx.stroke();

      const y30Crisp = Math.round(y30) + 0.5;
      ctx.beginPath();
      ctx.moveTo(left, y30Crisp);
      ctx.lineTo(right, y30Crisp);
      ctx.stroke();

      // Subtle 50 midline
      ctx.strokeStyle = 'rgba(134, 137, 147, 0.25)';
      ctx.setLineDash([2, 4]);
      const y50Crisp = Math.round(y50) + 0.5;
      ctx.beginPath();
      ctx.moveTo(left, y50Crisp);
      ctx.lineTo(right, y50Crisp);
      ctx.stroke();

      ctx.restore();

      // Return false so klinecharts draws the crisp RSI line on top of the bands
      return false;
    },
  });

  // 3. Shaded Bollinger Bands (overrides built-in BOLL with customizable Upper/Basis/Lower lines & translucent cloud)
  registerIndicator<BollPoint, number, BollExtendData>({
    name: 'BOLL',
    shortName: 'BOLL',
    series: 'price',
    precision: 2,
    calcParams: [20, 2],
    figures: [
      {
        key: 'up',
        title: 'UP: ',
        type: 'line',
        styles: ({ indicator }) => {
          const lineStyle = indicator.styles?.lines?.[0];
          return {
            color: lineStyle?.color ?? '#26a69a',
            size: lineStyle?.size ?? 2,
            style: lineStyle?.style ?? 'solid',
            ...(lineStyle?.dashedValue ? { dashedValue: lineStyle.dashedValue } : {}),
          };
        },
      },
      {
        key: 'mid',
        title: 'MID: ',
        type: 'line',
        styles: ({ indicator }) => {
          const lineStyle = indicator.styles?.lines?.[1];
          return {
            color: lineStyle?.color ?? '#f59e0b',
            size: lineStyle?.size ?? 2,
            style: lineStyle?.style ?? 'dashed',
            dashedValue: lineStyle?.dashedValue ?? [6, 4],
          };
        },
      },
      {
        key: 'dn',
        title: 'DN: ',
        type: 'line',
        styles: ({ indicator }) => {
          const lineStyle = indicator.styles?.lines?.[2];
          return {
            color: lineStyle?.color ?? '#26a69a',
            size: lineStyle?.size ?? 2,
            style: lineStyle?.style ?? 'solid',
            ...(lineStyle?.dashedValue ? { dashedValue: lineStyle.dashedValue } : {}),
          };
        },
      },
    ],
    shouldUpdate: (prev, current) => {
      const prevExt = prev.extendData as BollExtendData | undefined;
      const currExt = current.extendData as BollExtendData | undefined;
      const calc =
        JSON.stringify(prev.calcParams) !== JSON.stringify(current.calcParams) ||
        Boolean(prevExt?.logScale) !== Boolean(currExt?.logScale) ||
        prevExt?.interval !== currExt?.interval;
      return { calc, draw: true };
    },
    calc: (dataList, indicator) => {
      const period = Number(indicator.calcParams[0] ?? 20);
      const stdDev = Number(indicator.calcParams[1] ?? 2);
      const ext =
        indicator.extendData && typeof indicator.extendData === 'object'
          ? indicator.extendData
          : undefined;
      return calculateBollingerBands(dataList, period, stdDev, {
        guardLogScale: Boolean(ext?.logScale),
        interval: ext?.interval,
      });
    },
    draw: ({ ctx, chart, indicator, xAxis, yAxis }) => {
      if (!indicator.visible) return false;
      const ext =
        indicator.extendData && typeof indicator.extendData === 'object'
          ? indicator.extendData
          : ({} as BollExtendData);
      if (ext.showFill === false) return false;

      const rawOpacity =
        typeof ext.fillOpacity === 'number' && Number.isFinite(ext.fillOpacity)
          ? Math.max(0, Math.min(50, ext.fillOpacity))
          : 12;
      const fillAlpha = rawOpacity / 100;
      if (fillAlpha <= 0) return false;

      const fillColor = typeof ext.fillColor === 'string' ? ext.fillColor : '#26a69a';
      const fillStyle = hexToRgbaSafe(fillColor, fillAlpha, '#26a69a');

      const result = indicator.result;
      if (!result || result.length === 0) return false;

      const visibleRange = chart.getVisibleRange();
      const start = Math.max(0, visibleRange.from - 1);
      const end = Math.min(result.length - 1, visibleRange.to + 1);
      if (end < start) return false;

      const segment: Array<{ x: number; yUp: number; yDn: number }> = [];

      const flushSegment = () => {
        if (segment.length < 2) {
          segment.length = 0;
          return;
        }
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(segment[0].x, segment[0].yUp);
        for (let k = 1; k < segment.length; k++) {
          ctx.lineTo(segment[k].x, segment[k].yUp);
        }
        for (let k = segment.length - 1; k >= 0; k--) {
          ctx.lineTo(segment[k].x, segment[k].yDn);
        }
        ctx.closePath();
        ctx.fillStyle = fillStyle;
        ctx.fill();
        ctx.restore();
        segment.length = 0;
      };

      for (let i = start; i <= end; i++) {
        const pt = result[i];
        if (
          pt &&
          typeof pt.up === 'number' &&
          Number.isFinite(pt.up) &&
          typeof pt.dn === 'number' &&
          Number.isFinite(pt.dn)
        ) {
          const x = xAxis.convertToPixel(i);
          const yUp = yAxis.convertToPixel(pt.up);
          const yDn = yAxis.convertToPixel(pt.dn);
          if (Number.isFinite(x) && Number.isFinite(yUp) && Number.isFinite(yDn)) {
            segment.push({ x, yUp, yDn });
            continue;
          }
        }
        flushSegment();
      }
      flushSegment();

      // Return false so klinecharts draws the crisp upper, basis, and lower lines on top
      return false;
    },
  });

  // 4. Volume Weighted Average Price (VWAP)
  registerIndicator<VwapPoint, number>({
    name: 'VWAP',
    shortName: 'VWAP',
    series: 'price',
    precision: 2,
    calcParams: [],
    figures: [
      {
        key: 'vwap',
        title: 'VWAP: ',
        type: 'line',
        styles: ({ indicator }) => {
          const lineStyle = indicator.styles?.lines?.[0];
          return {
            color: lineStyle?.color ?? '#06b6d4',
            size: lineStyle?.size ?? 2,
            style: lineStyle?.style ?? 'solid',
            ...(lineStyle?.dashedValue ? { dashedValue: lineStyle.dashedValue } : {}),
          };
        },
      },
    ],
    calc: (dataList) => calculateVwap(dataList),
  });
}
