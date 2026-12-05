import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { impliedCloseFromParity } from '../src/market/settlement';

describe('impliedCloseFromParity', () => {
  it('takes the median of strike + call − put', () => {
    const r = impliedCloseFromParity([
      { strike: 7100, call: 9.5, put: 0.05 }, // 7109.45
      { strike: 7105, call: 4.4, put: 0.1 }, // 7109.30
      { strike: 7110, call: 0.2, put: 1.6 }, // 7108.60
      { strike: 7115, call: 0.05, put: 6.8 }, // 7108.25
      { strike: 7120, call: 0.05, put: 30 }, // 7090.05 (stale outlier)
    ]);
    expect(r).toEqual({ price: 7108.6, samples: 5 });
  });

  it('averages the two middle values for an even count', () => {
    const r = impliedCloseFromParity([
      { strike: 100, call: 1, put: 0 },
      { strike: 100, call: 2, put: 0 },
      { strike: 100, call: 3, put: 0 },
      { strike: 100, call: 4, put: 0 },
    ]);
    expect(r?.price).toBe(102.5);
  });

  it('refuses to estimate from fewer than three strikes', () => {
    expect(impliedCloseFromParity([{ strike: 7100, call: 1, put: 1 }])).toBeNull();
  });
});
