import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computePerformanceGrid,
  computeSeasonalsSeries,
  computeSupportResistanceLevels,
  computeTechnicalsSummary,
  computeVolumeVs30dAvg,
  formatCompactUsd,
  formatRelativeAge,
  mapTechnicalScoreToRating,
  type DailyCandle,
} from './tickerDetails.ts';

const DAY_MS = 86_400_000;

function makeLinearBars(
  count: number,
  startDateIso: string,
  startPrice: number,
  stepPerDay: number,
  baseVolume = 1_000_000
): DailyCandle[] {
  const startMs = Date.parse(startDateIso);
  const bars: DailyCandle[] = [];
  for (let i = 0; i < count; i++) {
    const close = Math.max(0.01, startPrice + stepPerDay * i);
    bars.push({
      timestamp: startMs + i * DAY_MS,
      open: close * 0.998,
      high: close * 1.01,
      low: close * 0.99,
      close,
      volume: baseVolume,
    });
  }
  return bars;
}

describe('computeVolumeVs30dAvg', () => {
  it('computes ratio against 30 completed daily bars and scales progress bar cleanly', () => {
    const bars = makeLinearBars(35, '2026-01-01T00:00:00Z', 100, 1, 2_000_000);
    // Live volume is 1.5x the 30-day average -> 75% on 0..2x bar
    const res = computeVolumeVs30dAvg(bars, 3_000_000);
    assert.equal(res.daysUsed, 30);
    assert.equal(res.avg30dVolume, 2_000_000);
    assert.equal(res.currentVolume, 3_000_000);
    assert.ok(res.ratio !== null && Math.abs(res.ratio - 1.5) < 1e-6);
    assert.equal(res.barPct, 75);
  });

  it('caps barPct at 100% for extreme volume spikes and handles missing volume', () => {
    const bars = makeLinearBars(15, '2026-01-01T00:00:00Z', 50, 0.5, 500_000);
    const spike = computeVolumeVs30dAvg(bars, 5_000_000);
    assert.equal(spike.barPct, 100);
    assert.ok(spike.ratio !== null && Math.abs(spike.ratio - 10) < 1e-6);

    const empty = computeVolumeVs30dAvg([], null);
    assert.equal(empty.avg30dVolume, null);
    assert.equal(empty.ratio, null);
  });
});

describe('computePerformanceGrid', () => {
  it('computes 1W, 1M, 3M, 6M, YTD, and 1Y returns accurately from daily candles', () => {
    // 420 daily bars ending on 2026-06-01
    const endMs = Date.parse('2026-06-01T00:00:00Z');
    const startMs = endMs - 419 * DAY_MS;
    const bars: DailyCandle[] = [];
    for (let i = 0; i < 420; i++) {
      const ts = startMs + i * DAY_MS;
      const close = 100 + i * 0.5;
      bars.push({
        timestamp: ts,
        open: close,
        high: close * 1.01,
        low: close * 0.99,
        close,
        volume: 1000,
      });
    }

    const latestClose = bars[bars.length - 1].close; // 100 + 419 * 0.5 = 309.5
    const grid = computePerformanceGrid(bars, latestClose);
    const byLabel = new Map(grid.map((t) => [t.label, t.returnPct]));

    // 7 days ago: index 419 - 7 = 412 -> close = 306
    const expected1W = ((309.5 - 306) / 306) * 100;
    assert.ok(Math.abs((byLabel.get('1W') ?? 0) - expected1W) < 1e-6);

    // 365 days ago: index 419 - 365 = 54 -> close = 127
    const expected1Y = ((309.5 - 127) / 127) * 100;
    assert.ok(Math.abs((byLabel.get('1Y') ?? 0) - expected1Y) < 1e-6);

    // YTD should be positive against Dec 31, 2025 close
    assert.ok((byLabel.get('YTD') ?? 0) > 20);
    assert.ok(byLabel.get('1M') !== null);
    assert.ok(byLabel.get('3M') !== null);
    assert.ok(byLabel.get('6M') !== null);
  });

  it('returns null (N/A) for windows longer than available history', () => {
    const bars = makeLinearBars(20, '2026-05-01T00:00:00Z', 100, 1);
    const grid = computePerformanceGrid(bars);
    const byLabel = new Map(grid.map((t) => [t.label, t.returnPct]));

    assert.ok(byLabel.get('1W') !== null);
    assert.equal(byLabel.get('1M'), null);
    assert.equal(byLabel.get('3M'), null);
    assert.equal(byLabel.get('6M'), null);
    assert.equal(byLabel.get('YTD'), null);
    assert.equal(byLabel.get('1Y'), null);
  });
});

describe('computeSeasonalsSeries', () => {
  it('groups latest 3 calendar years and normalizes each year to 0% on its first trading day', () => {
    const bars = [
      ...makeLinearBars(60, '2023-01-02T00:00:00Z', 100, 0.5),
      ...makeLinearBars(60, '2024-01-02T00:00:00Z', 150, 1),
      ...makeLinearBars(60, '2025-01-02T00:00:00Z', 200, -0.5),
      ...makeLinearBars(40, '2026-01-02T00:00:00Z', 180, 2),
    ];

    const res = computeSeasonalsSeries(bars, undefined, 3);
    assert.equal(res.years.length, 3);
    assert.deepEqual(
      res.years.map((y) => y.year),
      [2024, 2025, 2026]
    );
    for (const yr of res.years) {
      assert.equal(yr.points[0].pct, 0);
      assert.ok(yr.points[0].x >= 0 && yr.points[0].x < 0.02);
    }
    assert.equal(res.years[2].isCurrentYear, true);
    assert.ok(res.years[2].latestPct > 0);
    assert.ok(res.years[1].latestPct < 0);
  });
});

describe('computeTechnicalsSummary', () => {
  it('rates a strong sustained uptrend as Strong Buy across MAs and oscillators', () => {
    const bars = makeLinearBars(260, '2025-01-01T00:00:00Z', 100, 1.5);
    const summary = computeTechnicalsSummary(bars);
    assert.equal(summary.evaluatedCount, 15);
    assert.equal(summary.maBuy, 10);
    assert.equal(summary.maSell, 0);
    assert.ok(summary.score > 0.5, `Expected score > 0.5, got ${summary.score}`);
    assert.equal(summary.rating, 'Strong Buy');
    assert.ok(summary.rsi14 !== null && summary.rsi14 > 70);
  });

  it('rates a strong sustained downtrend as Strong Sell', () => {
    const bars = makeLinearBars(260, '2025-01-01T00:00:00Z', 600, -1.5);
    const summary = computeTechnicalsSummary(bars);
    assert.equal(summary.evaluatedCount, 15);
    assert.equal(summary.maSell, 10);
    assert.equal(summary.maBuy, 0);
    assert.ok(summary.score < -0.5, `Expected score < -0.5, got ${summary.score}`);
    assert.equal(summary.rating, 'Strong Sell');
  });

  it('rates a perfectly flat series as Neutral with score 0', () => {
    const bars = makeLinearBars(260, '2025-01-01T00:00:00Z', 100, 0);
    const summary = computeTechnicalsSummary(bars);
    assert.equal(summary.score, 0);
    assert.equal(summary.rating, 'Neutral');
  });

  it('maps exact rating thresholds properly', () => {
    assert.equal(mapTechnicalScoreToRating(-0.6), 'Strong Sell');
    assert.equal(mapTechnicalScoreToRating(-0.5), 'Sell');
    assert.equal(mapTechnicalScoreToRating(-0.1), 'Neutral');
    assert.equal(mapTechnicalScoreToRating(0.1), 'Neutral');
    assert.equal(mapTechnicalScoreToRating(0.11), 'Buy');
    assert.equal(mapTechnicalScoreToRating(0.5), 'Buy');
    assert.equal(mapTechnicalScoreToRating(0.51), 'Strong Buy');
  });
});

describe('support/resistance and formatting helpers', () => {
  it('extracts 52w high/low and nearby support/resistance levels', () => {
    const bars = makeLinearBars(100, '2026-01-01T00:00:00Z', 100, 0.5);
    // Current price sits in the middle of the 100-day range
    const sr = computeSupportResistanceLevels(bars, 125);
    assert.ok(sr.supportLevels.length >= 1);
    assert.ok(sr.resistanceLevels.length >= 1);
    assert.ok(sr.high52w !== null && sr.high52w > 125);
    assert.ok(sr.low52w !== null && sr.low52w < 125);
  });

  it('formats compact USD values and relative timestamps cleanly', () => {
    assert.equal(formatCompactUsd(1_840_000_000_000), '$1.84T');
    assert.equal(formatCompactUsd(42_500_000_000), '$42.50B');
    assert.equal(formatCompactUsd(312_400_000), '$312.40M');
    assert.equal(formatCompactUsd(null), '—');

    const now = 1_700_000_000_000;
    assert.equal(formatRelativeAge(now - 30_000, now), 'Updated just now');
    assert.equal(formatRelativeAge(now - 14 * 60_000, now), 'Updated 14m ago');
    assert.equal(formatRelativeAge(now - 3 * 3600_000, now), 'Updated 3h ago');
  });
});
