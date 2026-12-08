import { describe, expect, it } from 'vitest';
import type { OptionTrade } from '../src/engine/pairing';
import { isFlowTag, summarizeByTag, UNTAGGED, withFlowTag, type EvaluatedTrade } from '../src/engine/stats';
import type { TradeVerdict } from '../src/engine/verdict';

const trade = (id: string, pnl: string | null) => ({ id, pnl }) as unknown as OptionTrade;
const verdict = (v: TradeVerdict['verdict']) => ({ verdict: v }) as TradeVerdict;

describe('summarizeByTag', () => {
  const items: EvaluatedTrade[] = [
    { trade: trade('a', '100'), verdict: verdict('RIGHT') },
    { trade: trade('b', '-50'), verdict: verdict('WRONG') },
    { trade: trade('c', '-30'), verdict: verdict('WRONG') },
    { trade: trade('d', '20'), verdict: null },
    { trade: trade('open', null), verdict: null },
  ];
  const tags: Record<string, string[]> = { a: ['计划内'], b: ['冲动', '追涨'], c: ['冲动'], open: ['冲动'] };
  const rows = summarizeByTag(items, (id) => tags[id] ?? []);
  const row = (t: string) => rows.find((r) => r.tag === t)!;

  it('counts a trade under every tag it has, and skips open trades', () => {
    expect(row('冲动').count).toBe(2);
    expect(row('追涨').count).toBe(1);
    expect(row('冲动').pnl).toBe(-80);
  });

  it('puts untagged closed trades under 未标记, last', () => {
    expect(row(UNTAGGED).count).toBe(1);
    expect(rows[rows.length - 1].tag).toBe(UNTAGGED);
  });

  it('computes win rate and direction accuracy', () => {
    expect(row('计划内').winRate).toBe(1);
    expect(row('冲动').winRate).toBe(0);
    expect(row('冲动').accuracy).toBe(0);
    expect(row(UNTAGGED).accuracy).toBeNull();
  });

  it('keeps the predefined tag order', () => {
    expect(rows.map((r) => r.tag)).toEqual(['计划内', '冲动', '追涨', UNTAGGED]);
  });
});

describe('flow tags', () => {
  const items: EvaluatedTrade[] = [
    { trade: trade('a', '100'), verdict: verdict('RIGHT') },
    { trade: trade('b', '-50'), verdict: verdict('WRONG') },
    { trade: trade('c', '-30'), verdict: verdict('WRONG') },
    { trade: trade('d', '20'), verdict: null },
  ];
  const tags: Record<string, string[]> = {
    a: ['计划内', '顺flow'],
    b: ['逆flow'],
    c: ['冲动', '没看flow'],
  };
  const tagsOf = (id: string) => tags[id] ?? [];

  it('the flow table counts only flow tags, in their fixed order', () => {
    const rows = summarizeByTag(items, tagsOf, 'flow');
    expect(rows.map((r) => r.tag)).toEqual(['顺flow', '逆flow', '没看flow', UNTAGGED]);
    expect(rows.find((r) => r.tag === '逆flow')!.pnl).toBe(-50);
    expect(rows.find((r) => r.tag === UNTAGGED)!.count).toBe(1);
  });

  it('the emotion table ignores flow tags', () => {
    const rows = summarizeByTag(items, tagsOf);
    expect(rows.map((r) => r.tag)).toEqual(['计划内', '冲动', UNTAGGED]);
    // b has only a flow tag, d has none: both untagged for emotions
    expect(rows.find((r) => r.tag === UNTAGGED)!.count).toBe(2);
  });

  it('withFlowTag keeps one flow tag at most and leaves the others alone', () => {
    expect(withFlowTag(['冲动'], '顺flow')).toEqual(['冲动', '顺flow']);
    expect(withFlowTag(['顺flow', '冲动'], '逆flow')).toEqual(['冲动', '逆flow']);
    expect(withFlowTag(['冲动', '没看flow'], null)).toEqual(['冲动']);
  });

  it('isFlowTag', () => {
    expect(isFlowTag('顺flow')).toBe(true);
    expect(isFlowTag('冲动')).toBe(false);
  });
});
