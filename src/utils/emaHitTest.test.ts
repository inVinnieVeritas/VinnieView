import assert from 'node:assert/strict';
import test from 'node:test';
import {
  clampEmaPopoverPosition,
  findNearestEmaHit,
  pointToSegmentDistance,
  updateEmaLineConfig,
} from './emaHitTest';
import type { MovingAverageIndicatorConfig } from '../types/trading';

test('pointToSegmentDistance measures perpendicular distance and projection t', () => {
  const mid = pointToSegmentDistance(50, 105, 0, 100, 100, 100);
  assert.equal(mid.distance, 5);
  assert.equal(mid.t, 0.5);

  const clampedStart = pointToSegmentDistance(-10, 100, 0, 100, 100, 100);
  assert.equal(clampedStart.distance, 10);
  assert.equal(clampedStart.t, 0);

  // Steep vertical-ish segment: horizontal distance should count as close even if vertical delta is huge
  const steep = pointToSegmentDistance(103, 50, 100, 0, 100, 100);
  assert.equal(steep.distance, 3);
  assert.equal(steep.t, 0.5);
});

test('findNearestEmaHit returns closest EMA within pixel threshold and interpolates value', () => {
  const hit = findNearestEmaHit({
    clickX: 150,
    clickY: 204,
    candidates: [
      {
        lineIndex: 0,
        period: 20,
        color: '#f59e0b',
        lineWidth: 2,
        samples: [
          { x: 100, y: 200, value: 95000 },
          { x: 200, y: 200, value: 96000 },
        ],
      },
      {
        lineIndex: 1,
        period: 50,
        color: '#2962ff',
        lineWidth: 2,
        samples: [
          { x: 100, y: 250, value: 91000 },
          { x: 200, y: 250, value: 92000 },
        ],
      },
    ],
  });

  assert.ok(hit);
  assert.equal(hit.lineIndex, 0);
  assert.equal(hit.period, 20);
  assert.equal(hit.distancePx, 4);
  assert.equal(hit.value, 95500);
});

test('findNearestEmaHit returns null when click is outside threshold', () => {
  const hit = findNearestEmaHit({
    clickX: 150,
    clickY: 230,
    candidates: [
      {
        lineIndex: 0,
        period: 20,
        color: '#f59e0b',
        lineWidth: 2,
        samples: [
          { x: 100, y: 200, value: 95000 },
          { x: 200, y: 200, value: 96000 },
        ],
      },
    ],
    maxDistancePx: 10,
  });

  assert.equal(hit, null);
});

test('findNearestEmaHit picks the nearer line when two EMAs are close', () => {
  const hit = findNearestEmaHit({
    clickX: 120,
    clickY: 106,
    candidates: [
      {
        lineIndex: 0,
        period: 20,
        color: '#f59e0b',
        lineWidth: 2,
        samples: [
          { x: 100, y: 100, value: 100 },
          { x: 140, y: 100, value: 100 },
        ],
      },
      {
        lineIndex: 2,
        period: 200,
        color: '#a855f7',
        lineWidth: 2,
        samples: [
          { x: 100, y: 108, value: 98 },
          { x: 140, y: 108, value: 98 },
        ],
      },
    ],
  });

  assert.ok(hit);
  assert.equal(hit.lineIndex, 2);
  assert.equal(hit.period, 200);
  assert.equal(hit.distancePx, 2);
});

test('updateEmaLineConfig updates color, lineWidth, and visibility on target EMA without affecting siblings', () => {
  const base: MovingAverageIndicatorConfig = {
    enabled: true,
    periods: [20, 50, 200],
  };

  const withColor = updateEmaLineConfig(base, 1, { color: '#089981' });
  assert.deepEqual(withColor.periods, [20, 50, 200]);
  assert.deepEqual(withColor.colors, ['#f59e0b', '#089981', '#a855f7']);
  assert.equal(withColor.lineWidths, undefined);
  assert.equal(withColor.enabledLines, undefined);

  const withWidth = updateEmaLineConfig(withColor, 1, { lineWidth: 4 });
  assert.deepEqual(withWidth.lineWidths, [2, 4, 2]);
  assert.deepEqual(withWidth.colors, ['#f59e0b', '#089981', '#a855f7']);

  const withHidden = updateEmaLineConfig(withWidth, 1, { enabled: false });
  assert.deepEqual(withHidden.enabledLines, [true, false, true]);

  // Re-enabling all lines drops redundant enabledLines array
  const withShownAgain = updateEmaLineConfig(withHidden, 1, { enabled: true });
  assert.equal(withShownAgain.enabledLines, undefined);
});

test('clampEmaPopoverPosition flips left near right edge and clamps inside container', () => {
  const normal = clampEmaPopoverPosition(200, 250, 248, 220, 1000, 600);
  assert.equal(normal.left, 214);
  assert.ok(normal.top >= 12 && normal.top <= 600 - 220 - 12);

  const nearRight = clampEmaPopoverPosition(920, 250, 248, 220, 1000, 600);
  assert.equal(nearRight.left, 920 - 248 - 14);

  const nearTopLeft = clampEmaPopoverPosition(5, 5, 248, 220, 1000, 600);
  assert.equal(nearTopLeft.left, 19);
  assert.equal(nearTopLeft.top, 12);
});
