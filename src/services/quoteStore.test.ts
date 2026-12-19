import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import type { TickerQuote } from '../types/trading.ts';
import {
  getQuote,
  getQuotesSnapshot,
  mergeQuotes,
  replaceQuotes,
  setQuote,
  subscribeQuote,
  subscribeQuotes,
  subscribeQuoteUpdates,
} from './quoteStore.ts';

function makeQuote(symbol: string, price: number, changePct = 0, updatedAt = 1000): TickerQuote {
  return {
    symbol,
    price,
    changePct,
    updatedAt,
  };
}

describe('quoteStore', () => {
  beforeEach(() => {
    replaceQuotes({});
  });

  it('setQuote notifies only listeners subscribed to that specific symbol plus global listeners', () => {
    let btcCalls = 0;
    let ethCalls = 0;
    let globalCalls = 0;
    const batches: Array<readonly string[]> = [];

    const offBtc = subscribeQuote('BTCUSDT', () => {
      btcCalls += 1;
    });
    const offEth = subscribeQuote('ETHUSDT', () => {
      ethCalls += 1;
    });
    const offGlobal = subscribeQuotes(() => {
      globalCalls += 1;
    });
    const offUpdates = subscribeQuoteUpdates((syms) => {
      batches.push([...syms]);
    });

    try {
      setQuote('BTCUSDT', makeQuote('BTCUSDT', 68000, 1.5, 1001));

      assert.equal(btcCalls, 1);
      assert.equal(ethCalls, 0);
      assert.equal(globalCalls, 1);
      assert.deepEqual(batches, [['BTCUSDT']]);
      assert.equal(getQuote('BTCUSDT')?.price, 68000);
      assert.equal(getQuote('ETHUSDT'), undefined);

      // Identical quote write should be a no-op (no re-renders or snapshot churn)
      const snapBefore = getQuotesSnapshot();
      setQuote(makeQuote('BTCUSDT', 68000, 1.5, 1001));
      assert.equal(btcCalls, 1);
      assert.equal(globalCalls, 1);
      assert.strictEqual(getQuotesSnapshot(), snapBefore);

      // Updating ETHUSDT notifies ETH only, not BTC
      setQuote(makeQuote('ETHUSDT', 3200, -0.8, 1002));
      assert.equal(btcCalls, 1);
      assert.equal(ethCalls, 1);
      assert.equal(globalCalls, 2);
      assert.equal(getQuote('ETHUSDT')?.price, 3200);
    } finally {
      offBtc();
      offEth();
      offGlobal();
      offUpdates();
    }
  });

  it('mergeQuotes batches multiple symbol updates into one snapshot change and notifies only changed symbols', () => {
    setQuote('BTCUSDT', makeQuote('BTCUSDT', 70000, 2.0, 2000));
    setQuote('SOLUSDT', makeQuote('SOLUSDT', 150, 3.1, 2000));

    let btcCalls = 0;
    let ethCalls = 0;
    let solCalls = 0;
    let globalCalls = 0;
    const updatedBatches: Array<readonly string[]> = [];

    const offBtc = subscribeQuote('BTCUSDT', () => {
      btcCalls += 1;
    });
    const offEth = subscribeQuote('ETHUSDT', () => {
      ethCalls += 1;
    });
    const offSol = subscribeQuote('SOLUSDT', () => {
      solCalls += 1;
    });
    const offGlobal = subscribeQuotes(() => {
      globalCalls += 1;
    });
    const offUpdates = subscribeQuoteUpdates((syms) => {
      updatedBatches.push([...syms]);
    });

    try {
      // BTC is unchanged, SOL changes, ETH is newly added
      mergeQuotes({
        BTCUSDT: makeQuote('BTCUSDT', 70000, 2.0, 2000),
        SOLUSDT: makeQuote('SOLUSDT', 154.5, 4.2, 2010),
        ETHUSDT: makeQuote('ETHUSDT', 3100, 1.1, 2010),
      });

      assert.equal(btcCalls, 0);
      assert.equal(solCalls, 1);
      assert.equal(ethCalls, 1);
      assert.equal(globalCalls, 1);
      assert.deepEqual(updatedBatches, [['SOLUSDT', 'ETHUSDT']]);
      assert.equal(getQuotesSnapshot().BTCUSDT.price, 70000);
      assert.equal(getQuotesSnapshot().SOLUSDT.price, 154.5);
      assert.equal(getQuotesSnapshot().ETHUSDT.price, 3100);

      // Merging completely unchanged payload should not allocate a new snapshot
      const snapBefore = getQuotesSnapshot();
      mergeQuotes({
        SOLUSDT: makeQuote('SOLUSDT', 154.5, 4.2, 2010),
      });
      assert.equal(globalCalls, 1);
      assert.strictEqual(getQuotesSnapshot(), snapBefore);
    } finally {
      offBtc();
      offEth();
      offSol();
      offGlobal();
      offUpdates();
    }
  });

  it('replaceQuotes swaps the full map and notifies added, changed, and removed symbol subscribers', () => {
    mergeQuotes({
      BTCUSDT: makeQuote('BTCUSDT', 65000, 1.0, 3000),
      ETHUSDT: makeQuote('ETHUSDT', 3000, 0.5, 3000),
      NVDA: makeQuote('NVDA', 140, 2.5, 3000),
    });

    let btcCalls = 0;
    let ethCalls = 0;
    let nvdaCalls = 0;
    let aaplCalls = 0;
    let globalCalls = 0;

    const offBtc = subscribeQuote('BTCUSDT', () => {
      btcCalls += 1;
    });
    const offEth = subscribeQuote('ETHUSDT', () => {
      ethCalls += 1;
    });
    const offNvda = subscribeQuote('NVDA', () => {
      nvdaCalls += 1;
    });
    const offAapl = subscribeQuote('AAPL', () => {
      aaplCalls += 1;
    });
    const offGlobal = subscribeQuotes(() => {
      globalCalls += 1;
    });

    try {
      // Keep BTCUSDT identical, update ETHUSDT, remove NVDA, add AAPL
      replaceQuotes({
        BTCUSDT: makeQuote('BTCUSDT', 65000, 1.0, 3000),
        ETHUSDT: makeQuote('ETHUSDT', 3050, 1.8, 3100),
        AAPL: makeQuote('AAPL', 225, 0.9, 3100),
      });

      assert.equal(btcCalls, 0);
      assert.equal(ethCalls, 1);
      assert.equal(nvdaCalls, 1);
      assert.equal(aaplCalls, 1);
      assert.equal(globalCalls, 1);
      assert.equal(getQuote('NVDA'), undefined);
      assert.equal(getQuote('AAPL')?.price, 225);
      assert.equal(getQuote('ETHUSDT')?.price, 3050);
      assert.equal(Object.keys(getQuotesSnapshot()).length, 3);
    } finally {
      offBtc();
      offEth();
      offNvda();
      offAapl();
      offGlobal();
    }
  });

  it('rejects cross-symbol quote contamination and non-positive prices across setQuote, mergeQuotes, and replaceQuotes', () => {
    setQuote('BTCUSDT', makeQuote('BTCUSDT', 47145, 1.2, 4000));

    // Attempt to overwrite BTCUSDT with BNBUSDT price ($673.10) -> must be ignored
    setQuote('BTCUSDT', makeQuote('BNBUSDT', 673.1, -0.5, 4001));
    assert.equal(getQuote('BTCUSDT')?.price, 47145);
    assert.equal(getQuote('BTCUSDT')?.symbol, 'BTCUSDT');

    // mergeQuotes must reject mismatched key->symbol entries while keeping valid entries
    mergeQuotes({
      BTCUSDT: makeQuote('SPY', 673.1, 0.2, 4002),
      ETHUSDT: makeQuote('ETHUSDT', 3100, 0.8, 4002),
      SOLUSDT: makeQuote('SOLUSDT', 0, 0, 4002),
    });
    assert.equal(getQuote('BTCUSDT')?.price, 47145);
    assert.equal(getQuote('ETHUSDT')?.price, 3100);
    assert.equal(getQuote('SOLUSDT'), undefined);

    // replaceQuotes strips mismatched and non-positive quotes
    replaceQuotes({
      BTCUSDT: makeQuote('BNBUSDT', 673.1, 0, 4003),
      ETHUSDT: makeQuote('ETHUSDT', 3120, 1.0, 4003),
    });
    assert.equal(getQuote('BTCUSDT'), undefined);
    assert.equal(getQuote('ETHUSDT')?.price, 3120);
  });
});
