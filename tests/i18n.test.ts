import { readFileSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { setLang } from '../src/i18n';
import { MESSAGES } from '../src/i18n/messages';
import { parseWebullCsv } from '../src/parsers/webull';
import { buildTrades } from '../src/engine/pairing';
import { EMOTION_TAGS, TIME_BUCKETS, UNTAGGED } from '../src/engine/stats';
import { QUADRANT_INFO, VERDICT_LABEL, describeTrade, duration, tagLabel, timeBucketLabel } from '../src/ui/format';

const CJK = /[一-鿿]/;

/** Every leaf string in a message tree, calling functions with sample arguments. */
function leaves(node: unknown, path = ''): [string, string][] {
  if (typeof node === 'string') return [[path, node]];
  if (typeof node === 'function') return [[path, String(node(1, 2, 3, 4, 5))]];
  if (Array.isArray(node)) return node.flatMap((v, i) => leaves(v, `${path}[${i}]`));
  if (node && typeof node === 'object') return Object.entries(node).flatMap(([k, v]) => leaves(v, `${path}.${k}`));
  return [];
}

describe('i18n', () => {
  afterAll(() => setLang('zh'));

  it('English has the same entries as Chinese', () => {
    const paths = (m: unknown) => leaves(m).map(([p]) => p).sort();
    expect(paths(MESSAGES.en)).toEqual(paths(MESSAGES.zh));
  });

  it('English text contains no Chinese, except the language switch label', () => {
    const bad = leaves(MESSAGES.en).filter(([p, v]) => CJK.test(v) && p !== '.lang.zh');
    expect(bad).toEqual([]);
  });

  it('every stored id has an English label', () => {
    setLang('en');
    for (const id of [...EMOTION_TAGS, UNTAGGED]) expect(tagLabel(id)).not.toMatch(CJK);
    for (const id of TIME_BUCKETS) expect(timeBucketLabel(id)).not.toMatch(CJK);
    for (const q of Object.values(QUADRANT_INFO)) expect(q.label + q.hint).not.toMatch(CJK);
    expect(Object.values(VERDICT_LABEL).join()).not.toMatch(CJK);
  });

  it('switches recaps, durations and parser messages at runtime', () => {
    const csv = readFileSync('tests/fixtures/webull_sample.csv', 'utf8');
    setLang('en');
    const en = parseWebullCsv(csv, 'b1');
    const trade = buildTrades(en.fills, {}).find((t) => t.pnl !== null)!;
    expect(describeTrade(trade, undefined, 10)).not.toMatch(CJK);
    expect(duration(75)).toBe('1 h 15 min');
    expect(en.skipped.map((s) => s.reason).join()).not.toMatch(CJK);

    setLang('zh');
    expect(describeTrade(trade, undefined, 10)).toMatch(CJK);
    expect(duration(75)).toBe('1 小时 15 分');
  });
});
