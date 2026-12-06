import 'fake-indexeddb/auto';
import { readFileSync } from 'node:fs';
import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import type { OptionFill } from '../src/core/types';
import { DEFAULT_ACCOUNT_ID } from '../src/core/account';
import { parseWebullCsv } from '../src/parsers/webull';
import { buildTrades } from '../src/engine/pairing';
import { nyDateTime } from '../src/core/time';
import { db } from '../src/db/db';
import {
  accountName,
  accountStats,
  clearAll,
  commitImport,
  countAccountNotes,
  countExisting,
  createAccount,
  deleteAccount,
  exportAll,
  findInOtherAccounts,
  importAll,
  listAccounts,
  renameAccount,
  saveNote,
  uniqueRestoredNames,
} from '../src/db/repo';
import { MESSAGES } from '../src/i18n/messages';

const sample = readFileSync(new URL('./fixtures/webull_sample.csv', import.meta.url), 'utf8');
const asOf = nyDateTime('2026-12-31', 20, 0);

/** Fills as stored before accounts existed: no accountId field. */
function legacyFills(batchId: string): OptionFill[] {
  return parseWebullCsv(sample, batchId).fills.map(({ accountId: _drop, ...f }) => f);
}

let n = 0;
async function importInto(accountId: string) {
  const batchId = `batch-${++n}`;
  const result = parseWebullCsv(sample, batchId, accountId);
  const batch = await commitImport(result, batchId, 'webull_sample.csv', accountId);
  return { batch, result };
}

describe('v6 migration', () => {
  it('moves old fills and batches into the default account without touching ids or notes', async () => {
    // A database exactly as the app declared it before multi-account (versions 1–5).
    const old = new Dexie('trademind');
    old.version(1).stores({
      batches: 'id, createdAt',
      rawRows: '++id, batchId',
      fills: 'id, batchId, time',
      candles: 'key, symbol, date',
      settings: 'key',
    });
    old.version(2).stores({ secrets: 'key' });
    old.version(3).stores({ settlements: 'key' });
    old.version(4).stores({ notes: 'tradeId, updatedAt' });
    old.version(5).stores({ ratios: 'key' });

    const fills = legacyFills('old-batch');
    const trades = buildTrades(fills, { asOf });
    expect(trades.length).toBeGreaterThan(0);
    await old.table('fills').bulkAdd(fills);
    await old.table('batches').add({ id: 'old-batch', broker: 'WEBULL', fileName: 'old.csv', createdAt: 1 });
    await old.table('notes').bulkAdd(trades.map((t) => ({ tradeId: t.id, note: 'kept', tags: [], updatedAt: 1 })));
    old.close();

    // The app's db opens at version 6 and runs the upgrade.
    const migrated = await db.fills.toArray();
    expect(db.verno).toBe(6);
    expect(migrated.map((f) => f.id).sort()).toEqual(fills.map((f) => f.id).sort());
    expect(migrated.every((f) => f.accountId === DEFAULT_ACCOUNT_ID)).toBe(true);
    expect((await db.batches.get('old-batch'))?.accountId).toBe(DEFAULT_ACCOUNT_ID);
    expect(await db.fills.where('accountId').equals(DEFAULT_ACCOUNT_ID).count()).toBe(fills.length);

    const after = buildTrades(migrated, { asOf });
    expect(after.map((t) => t.id)).toEqual(trades.map((t) => t.id));
    const notes = await db.notes.bulkGet(after.map((t) => t.id));
    expect(notes.every((x) => x?.note === 'kept')).toBe(true);

    // Re-importing the same CSV into the default account adds nothing.
    const { batch } = await importInto(DEFAULT_ACCOUNT_ID);
    expect(batch.newFillCount).toBe(0);
    expect(batch.duplicateCount).toBe(fills.length);
  });
});

describe('accounts', () => {
  beforeEach(async () => {
    await clearAll();
  });

  it('dedupes per account and warns about the same file in another account', async () => {
    const first = await importInto(DEFAULT_ACCOUNT_ID);
    expect(first.batch.newFillCount).toBe(4);
    expect(first.batch.accountId).toBe(DEFAULT_ACCOUNT_ID);
    expect((await importInto(DEFAULT_ACCOUNT_ID)).batch.newFillCount).toBe(0);

    const b = await createAccount('Account B');
    const preview = parseWebullCsv(sample, 'preview', b.id);
    expect(await countExisting(preview)).toBe(0);
    expect(await findInOtherAccounts(preview.fills, b.id)).toEqual([{ accountId: DEFAULT_ACCOUNT_ID, count: 4 }]);

    const intoB = await importInto(b.id);
    expect(intoB.batch.newFillCount).toBe(4);
    expect(intoB.batch.accountId).toBe(b.id);
    expect((await importInto(b.id)).batch.newFillCount).toBe(0);
    // Importing into the default account again now sees B's copy, but never its own.
    expect(await findInOtherAccounts(parseWebullCsv(sample, 'p2').fills, DEFAULT_ACCOUNT_ID)).toEqual([{ accountId: b.id, count: 4 }]);
    expect(await accountStats()).toEqual({ [DEFAULT_ACCOUNT_ID]: 4, [b.id]: 4 });
  });

  it('refuses to commit fills parsed for another account', async () => {
    const result = parseWebullCsv(sample, 'x', 'a-other');
    await expect(commitImport(result, 'x', 'f.csv', DEFAULT_ACCOUNT_ID)).rejects.toThrow();
    expect(await db.fills.count()).toBe(0);
  });

  it('deletes only the chosen account, with or without its notes', async () => {
    const def = await importInto(DEFAULT_ACCOUNT_ID);
    const b = await createAccount('B');
    const c = await createAccount('C');
    const inB = await importInto(b.id);
    const inC = await importInto(c.id);
    const tradesOf = (fills: OptionFill[]) => buildTrades(fills, { asOf });
    for (const t of [...tradesOf(def.result.fills), ...tradesOf(inB.result.fills), ...tradesOf(inC.result.fills)]) {
      await saveNote(t.id, `note ${t.accountId}`, []);
    }
    const perAccount = tradesOf(def.result.fills).length;
    expect(await countAccountNotes(b.id)).toBe(perAccount);
    expect(await countAccountNotes(DEFAULT_ACCOUNT_ID)).toBe(perAccount);

    await deleteAccount(b.id, { deleteNotes: false });
    expect(await db.fills.where('accountId').equals(b.id).count()).toBe(0);
    expect(await db.batches.get(inB.batch.id)).toBeUndefined();
    expect(await db.rawRows.where('batchId').equals(inB.batch.id).count()).toBe(0);
    expect(await countAccountNotes(b.id)).toBe(perAccount);
    expect((await listAccounts()).map((a) => a.id)).toEqual([DEFAULT_ACCOUNT_ID, c.id]);

    await deleteAccount(c.id, { deleteNotes: true });
    expect(await countAccountNotes(c.id)).toBe(0);
    expect(await db.rawRows.where('batchId').equals(inC.batch.id).count()).toBe(0);

    // The default account's data is untouched.
    expect(await db.fills.count()).toBe(4);
    expect(await db.batches.get(def.batch.id)).toBeDefined();
    expect(await db.rawRows.where('batchId').equals(def.batch.id).count()).toBe(def.result.rawRows.length);
    expect(await countAccountNotes(DEFAULT_ACCOUNT_ID)).toBe(perAccount);
    expect((await listAccounts()).map((a) => a.id)).toEqual([DEFAULT_ACCOUNT_ID]);
  });

  it('never deletes the default account', async () => {
    await importInto(DEFAULT_ACCOUNT_ID);
    await expect(deleteAccount(DEFAULT_ACCOUNT_ID, { deleteNotes: true })).rejects.toThrow(MESSAGES.zh.accounts.cannotDeleteDefault);
    expect(await db.fills.count()).toBe(4);
  });

  it('validates names and keeps ids on rename', async () => {
    await expect(createAccount('   ')).rejects.toThrow(MESSAGES.zh.accounts.nameEmpty);
    // The unnamed default account owns its built-in name in both languages.
    await expect(createAccount('default ACCOUNT')).rejects.toThrow(MESSAGES.zh.accounts.nameTaken('default ACCOUNT'));
    await expect(createAccount('默认账户')).rejects.toThrow();

    const b = await createAccount('  Margin  ');
    expect(b.name).toBe('Margin');
    expect(b.id).toMatch(/^a-[0-9a-f]{8}$/);
    await expect(createAccount('margin')).rejects.toThrow(MESSAGES.zh.accounts.nameTaken('margin'));
    await expect(renameAccount(b.id, '')).rejects.toThrow(MESSAGES.zh.accounts.nameEmpty);
    await expect(renameAccount('a-missing', 'X')).rejects.toThrow(MESSAGES.zh.accounts.notFound);

    const { result } = await importInto(b.id);
    await renameAccount(b.id, 'MARGIN'); // case change of its own name is fine
    await renameAccount(DEFAULT_ACCOUNT_ID, 'Cash');
    await expect(renameAccount(b.id, 'cash')).rejects.toThrow();

    const list = await listAccounts();
    expect(list.map((a) => [a.id, a.name, a.isDefault])).toEqual([
      [DEFAULT_ACCOUNT_ID, 'Cash', true],
      [b.id, 'MARGIN', false],
    ]);
    // Once renamed, the default's built-in name is free again.
    expect((await createAccount('Default account')).name).toBe('Default account');
    expect((await db.fills.where('accountId').equals(b.id).primaryKeys()).sort()).toEqual(result.fills.map((f) => f.id).sort());
  });

  it('localizes the default name only while it has not been renamed', async () => {
    const [def] = await listAccounts();
    expect(def).toEqual({ id: DEFAULT_ACCOUNT_ID, name: null, createdAt: 0, isDefault: true });
    expect(accountName(def, MESSAGES.zh)).toBe('默认账户');
    expect(accountName(def, MESSAGES.en)).toBe('Default account');
    expect(accountName({ name: 'Cash' }, MESSAGES.en)).toBe('Cash');
  });

  it('restores a version 2 backup into the default account', async () => {
    const fills = legacyFills('v2-batch');
    const trades = buildTrades(fills, { asOf });
    const backup = {
      format: 'trademind-export',
      version: 2,
      exportedAt: '2026-12-01T00:00:00.000Z',
      batches: [{ id: 'v2-batch', broker: 'WEBULL', fileName: 'old.csv', createdAt: 1 }],
      fills,
      settings: [],
      notes: [{ tradeId: trades[0].id, note: 'old note', tags: [], updatedAt: 1 }],
    };
    expect(await importAll(JSON.stringify(backup))).toBe(fills.length);
    const stored = await db.fills.toArray();
    expect(stored.map((f) => f.id).sort()).toEqual(fills.map((f) => f.id).sort());
    expect(stored.every((f) => f.accountId === DEFAULT_ACCOUNT_ID)).toBe(true);
    expect((await db.batches.get('v2-batch'))?.accountId).toBe(DEFAULT_ACCOUNT_ID);
    expect((await db.notes.get(buildTrades(stored, { asOf })[0].id))?.note).toBe('old note');
    // Re-importing the CSV after the restore is still a no-op.
    expect((await importInto(DEFAULT_ACCOUNT_ID)).batch.newFillCount).toBe(0);
  });

  it('round-trips a version 3 backup with accounts', async () => {
    await importInto(DEFAULT_ACCOUNT_ID);
    const b = await createAccount('B');
    const inB = await importInto(b.id);
    await renameAccount(DEFAULT_ACCOUNT_ID, 'Cash');
    await saveNote(buildTrades(inB.result.fills, { asOf })[0].id, 'b note', ['fomo']);

    const snapshot = async () => ({
      accounts: await db.accounts.toArray(),
      batches: await db.batches.toArray(),
      fills: await db.fills.toArray(),
      notes: await db.notes.toArray(),
    });
    const before = await snapshot();
    const json = await exportAll();
    expect(JSON.parse(json).version).toBe(3);

    await clearAll();
    expect(await importAll(json)).toBe(8);
    expect(await snapshot()).toEqual(before);
    expect((await listAccounts()).map((a) => a.name)).toEqual(['Cash', 'B']);
  });

  it('renames a restored account whose name is taken by a different account', async () => {
    const mine = await createAccount('Margin');
    const backup = JSON.stringify({
      format: 'trademind-export',
      version: 3,
      batches: [],
      fills: [],
      settings: [],
      notes: [],
      accounts: [
        { id: 'a-other', name: 'margin', createdAt: 1 },
        { id: 'a-other2', name: 'Margin', createdAt: 2 },
        { id: mine.id, name: 'Margin', createdAt: mine.createdAt },
      ],
    });
    await importAll(backup);
    const byId = new Map((await listAccounts()).map((a) => [a.id, a.name]));
    expect(byId.get(mine.id)).toBe('Margin');
    expect(byId.get('a-other')).toBe('margin (2)');
    expect(byId.get('a-other2')).toBe('Margin (3)');
  });

  it('uniqueRestoredNames: same id replaces, the unnamed default reserves its built-in names', () => {
    const existing = [
      { id: DEFAULT_ACCOUNT_ID, name: null, createdAt: 0, isDefault: true },
      { id: 'a-1', name: 'B', createdAt: 1, isDefault: false },
    ];
    const out = uniqueRestoredNames(
      [
        { id: 'a-1', name: 'B', createdAt: 1 },
        { id: 'a-2', name: MESSAGES.en.accounts.defaultName, createdAt: 2 },
        { id: 'a-3', name: 'C', createdAt: 3 },
      ],
      existing,
    );
    expect(out.map((a) => a.name)).toEqual(['B', `${MESSAGES.en.accounts.defaultName} (2)`, 'C']);
    // A restored default record replaces the virtual one, so its own name is free.
    const renamedDefault = uniqueRestoredNames([{ id: DEFAULT_ACCOUNT_ID, name: MESSAGES.zh.accounts.defaultName, createdAt: 0 }], existing);
    expect(renamedDefault[0].name).toBe(MESSAGES.zh.accounts.defaultName);
  });

  it('rejects unknown backup versions', async () => {
    const bad = JSON.stringify({ format: 'trademind-export', version: 4, fills: [] });
    await expect(importAll(bad)).rejects.toThrow(MESSAGES.zh.errors.notBackup);
  });

  it('leaves only the virtual default account after clearing', async () => {
    await createAccount('B');
    await renameAccount(DEFAULT_ACCOUNT_ID, 'Cash');
    await clearAll();
    expect(await db.accounts.count()).toBe(0);
    expect(await listAccounts()).toEqual([{ id: DEFAULT_ACCOUNT_ID, name: null, createdAt: 0, isDefault: true }]);
  });
});
