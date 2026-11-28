import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { SerializedDrawing } from '../types/trading';
import {
  arePointsEqual,
  cloneDrawingWithOffset,
  computeClonePriceOffset,
  createDrawingHistory,
  getVisiblePriceBounds,
  pushDrawingHistory,
  reconcileRemoteHistory,
  redoDrawingHistory,
  undoDrawingHistory,
} from './drawingHistory';

function makeLine(id: string, value: number, color = '#2962ff'): SerializedDrawing {
  return {
    id,
    name: 'horizontalStraightLine',
    points: [{ timestamp: 1700000000000, value }],
    styles: { color, lineStyle: 'solid', lineWidth: 2 },
    lock: false,
  };
}

describe('Drawing undo/redo history stack', () => {
  it('pushes snapshots, skips identical states, and supports undo/redo cleanly', () => {
    let history = createDrawingHistory([]);
    assert.equal(history.past.length, 0);
    assert.equal(history.future.length, 0);

    // No-op when pushing identical state
    const same = pushDrawingHistory(history, []);
    assert.equal(same, history);

    // Step 1: add line A
    const s1 = [makeLine('a', 60000)];
    history = pushDrawingHistory(history, s1);
    assert.equal(history.past.length, 1);
    assert.equal(history.present.length, 1);
    assert.equal(history.future.length, 0);

    // Step 2: add line B
    const s2 = [makeLine('a', 60000), makeLine('b', 61000)];
    history = pushDrawingHistory(history, s2);
    assert.equal(history.past.length, 2);
    assert.equal(history.present.length, 2);

    // Undo -> back to s1
    const u1 = undoDrawingHistory(history);
    assert.equal(u1.changed, true);
    history = u1.state;
    assert.equal(history.present.length, 1);
    assert.equal(history.present[0].id, 'a');
    assert.equal(history.future.length, 1);

    // Undo -> back to empty
    const u2 = undoDrawingHistory(history);
    assert.equal(u2.changed, true);
    history = u2.state;
    assert.equal(history.present.length, 0);
    assert.equal(history.past.length, 0);
    assert.equal(history.future.length, 2);

    // Undo on empty past -> no-op
    const u3 = undoDrawingHistory(history);
    assert.equal(u3.changed, false);

    // Redo -> s1
    const r1 = redoDrawingHistory(history);
    assert.equal(r1.changed, true);
    history = r1.state;
    assert.equal(history.present.length, 1);

    // New edit clears future stack
    const s3 = [makeLine('a', 60000), makeLine('c', 59000)];
    history = pushDrawingHistory(history, s3);
    assert.equal(history.future.length, 0);
    assert.equal(history.present[1].id, 'c');
  });

  it('caps undo stack at maxSteps (50)', () => {
    let history = createDrawingHistory([]);
    for (let i = 1; i <= 65; i++) {
      history = pushDrawingHistory(history, [makeLine(`d_${i}`, 50000 + i)], 50);
    }
    assert.equal(history.past.length, 50);
    assert.equal(history.present[0].id, 'd_65');
  });

  it('reconciles remote snapshots without pushing duplicate local history', () => {
    let history = createDrawingHistory([makeLine('a', 60000)]);
    history = pushDrawingHistory(history, [makeLine('a', 60000), makeLine('b', 61000)]);
    const reconciled = reconcileRemoteHistory(history, [makeLine('remote_1', 62000)]);
    assert.equal(reconciled.past.length, 1);
    assert.equal(reconciled.present[0].id, 'remote_1');
  });
});

describe('Drawing clone and visible price offset utilities', () => {
  it('computes ~1% visible price range offset and flips downward near top edge', () => {
    const bars = [
      { high: 62000, low: 58000 },
      { high: 63000, low: 59000 },
      { high: 61000, low: 58000 },
    ];
    const bounds = getVisiblePriceBounds(bars, 0, 2);
    assert.ok(bounds);
    assert.equal(bounds.range, 5000);

    // Mid-range drawing offsets +1% (+50)
    const midLine = makeLine('mid', 60000);
    assert.equal(computeClonePriceOffset(midLine, bounds, 0.01), 50);

    // Near-top drawing flips downward (-50) to remain visible
    const topLine = makeLine('top', 62980);
    assert.equal(computeClonePriceOffset(topLine, bounds, 0.01), -50);
  });

  it('clones a drawing with a unique ID, unlocked state, and shifted price points', () => {
    const source: SerializedDrawing = {
      id: 'orig_1',
      name: 'segment',
      points: [
        { timestamp: 1700000000000, value: 60000 },
        { timestamp: 1700003600000, value: 61000 },
      ],
      styles: { color: '#089981', lineStyle: 'dashed', lineWidth: 3 },
      lock: true,
      extendData: 'Breakout',
    };

    const cloned = cloneDrawingWithOffset(source, 50);
    assert.ok(cloned);
    assert.notEqual(cloned.id, source.id);
    assert.equal(cloned.name, source.name);
    assert.deepEqual(cloned.styles, source.styles);
    assert.equal(cloned.extendData, 'Breakout');
    assert.equal(cloned.lock, false);
    assert.equal(cloned.points[0].value, 60050);
    assert.equal(cloned.points[1].value, 61050);
    assert.equal(arePointsEqual(source.points, cloned.points), false);
    assert.equal(arePointsEqual(source.points, source.points), true);
  });
});
