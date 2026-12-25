import { useEffect, useState } from 'react';
import {
  fetchEurUsdRate,
  getSynchronouslyCachedEurUsdRate,
  type EurUsdRateInfo,
} from '../utils/eurRate';

/**
 * Client-side hook that supplies the cached/fetched EUR/USD spot reference rate
 * for passive EUR equivalent labels in Portfolio surfaces.
 * Fails silently to `null` when unavailable.
 */
export function useEurUsdRate(): EurUsdRateInfo | null {
  const [rateInfo, setRateInfo] = useState<EurUsdRateInfo | null>(() =>
    getSynchronouslyCachedEurUsdRate()
  );

  useEffect(() => {
    let cancelled = false;
    void fetchEurUsdRate().then((resolved) => {
      if (!cancelled && resolved) {
        setRateInfo(resolved);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return rateInfo;
}
