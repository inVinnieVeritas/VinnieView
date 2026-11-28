import { registerIndicator, type KLineData } from 'klinecharts';

export interface BollPoint {
  up?: number;
  mid?: number;
  dn?: number;
}

export interface VwapPoint {
  vwap?: number;
}

/**
 * Computes classic Bollinger Bands (SMA basis + population standard deviation bands).
 */
export function calculateBollingerBands(
  dataList: readonly KLineData[],
  period = 20,
  stdDev = 2
): BollPoint[] {
  const safePeriod = Math.max(2, Math.round(Number.isFinite(period) ? period : 20));
  const safeStdDev = Number.isFinite(stdDev) && stdDev > 0 ? stdDev : 2;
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
    for (let j = i - safePeriod + 1; j <= i; j++) {
      const diff = dataList[j].close - mid;
      sumSq += diff * diff;
    }
    const sigma = Math.sqrt(sumSq / safePeriod);
    result[i] = {
      up: mid + safeStdDev * sigma,
      mid,
      dn: mid - safeStdDev * sigma,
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
    const volume = typeof bar.volume === 'number' && Number.isFinite(bar.volume) && bar.volume > 0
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
 * Registers TradingView-style shaded Bollinger Bands (`BOLL`) and `VWAP` in klinecharts v10.
 */
export function registerCustomIndicators(): void {
  if (indicatorsRegistered) return;
  indicatorsRegistered = true;

  // 1. Shaded Bollinger Bands (overrides built-in BOLL with TradingView-style translucent cloud)
  registerIndicator<BollPoint, number>({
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
        styles: () => ({
          color: '#26a69a',
          size: 1.5,
          style: 'solid',
        }),
      },
      {
        key: 'mid',
        title: 'MID: ',
        type: 'line',
        styles: () => ({
          color: '#f59e0b',
          size: 1.5,
          style: 'dashed',
          dashedValue: [4, 4],
        }),
      },
      {
        key: 'dn',
        title: 'DN: ',
        type: 'line',
        styles: () => ({
          color: '#26a69a',
          size: 1.5,
          style: 'solid',
        }),
      },
    ],
    calc: (dataList, indicator) => {
      const period = Number(indicator.calcParams[0] ?? 20);
      const stdDev = Number(indicator.calcParams[1] ?? 2);
      return calculateBollingerBands(dataList, period, stdDev);
    },
    draw: ({ ctx, chart, indicator, xAxis, yAxis }) => {
      if (!indicator.visible) return false;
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
        ctx.fillStyle = 'rgba(38, 166, 154, 0.12)';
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

      // Return false so klinecharts draws the crisp upper, dashed basis, and lower lines on top
      return false;
    },
  });

  // 2. Volume Weighted Average Price (VWAP)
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
        styles: () => ({
          color: '#06b6d4',
          size: 1.5,
          style: 'solid',
        }),
      },
    ],
    calc: (dataList) => calculateVwap(dataList),
  });
}
