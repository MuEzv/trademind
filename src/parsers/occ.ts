import type { OptionContract } from '../core/types';

/** Option roots whose underlying is an index rather than the root itself. */
const ROOT_TO_UNDERLYING: Record<string, string> = {
  SPXW: 'SPX',
  SPX: 'SPX',
  NDXP: 'NDX',
  NDX: 'NDX',
  RUTW: 'RUT',
  RUT: 'RUT',
  XSP: 'XSP',
};

const OCC_RE = /^([A-Z][A-Z0-9.]{0,5}?)(\d{2})(\d{2})(\d{2})([CP])(\d{8})$/;

/** Parse an OCC-style option symbol such as SPXW261204C07305000. Returns null if not an option. */
export function parseOccSymbol(raw: string): OptionContract | null {
  const symbol = raw.trim().replace(/\s+/g, '').toUpperCase();
  const m = symbol.match(OCC_RE);
  if (!m) return null;
  const [, root, yy, mm, dd, cp, strikeRaw] = m;
  const strikeThousandths = Number(strikeRaw);
  const whole = Math.floor(strikeThousandths / 1000);
  const frac = String(strikeThousandths % 1000).padStart(3, '0').replace(/0+$/, '');
  return {
    symbol,
    root,
    underlying: ROOT_TO_UNDERLYING[root] ?? root,
    expiration: `20${yy}-${mm}-${dd}`,
    optionType: cp === 'C' ? 'CALL' : 'PUT',
    strike: frac ? `${whole}.${frac}` : String(whole),
    multiplier: 100,
  };
}
