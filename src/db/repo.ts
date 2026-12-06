import type { OptionFill, ParseResult } from '../core/types';
import { DEFAULT_ACCOUNT_ID, accountOf, accountOfTradeId, newAccountId } from '../core/account';
import { WEBULL_PARSER_VERSION } from '../parsers/webull';
import { clearAlpacaCredentials } from '../market/credentials';
import { db, type Account, type ImportBatch, type TradeNote } from './db';
import { tr, type Messages } from '../i18n';
import { MESSAGES } from '../i18n/messages';

/**
 * Write a parsed file into an account. Fills already stored (same id) are skipped; ids carry
 * the account, so de-duplication only ever matches fills of the same account.
 */
export async function commitImport(
  result: ParseResult,
  batchId: string,
  fileName: string,
  accountId: string,
): Promise<ImportBatch> {
  // The parser builds ids for one account; committing them under another would mix forms.
  if (result.fills.some((f) => accountOf(f) !== accountId)) {
    throw new Error(`parsed fills do not belong to account ${accountId}`);
  }
  return db.transaction('rw', db.batches, db.rawRows, db.fills, async () => {
    const ids = result.fills.map((f) => f.id);
    const existing = new Set((await db.fills.bulkGet(ids)).filter(Boolean).map((f) => f!.id));
    const fresh = result.fills.filter((f) => !existing.has(f.id));
    const times = result.fills.map((f) => f.time);
    const batch: ImportBatch = {
      id: batchId,
      accountId,
      broker: 'WEBULL',
      fileName,
      parserVersion: WEBULL_PARSER_VERSION,
      rowCount: result.rowCount,
      fillCount: result.fills.length,
      newFillCount: fresh.length,
      duplicateCount: result.fills.length - fresh.length,
      skippedCount: result.skipped.length,
      errorCount: result.errors.length,
      firstTime: times.length ? Math.min(...times) : null,
      lastTime: times.length ? Math.max(...times) : null,
      createdAt: Date.now(),
    };
    await db.batches.put(batch);
    await db.rawRows.bulkAdd(result.rawRows.map((r) => ({ batchId, row: r.row, cells: r.cells })));
    await db.fills.bulkAdd(fresh);
    return batch;
  });
}

/** Count how many parsed fills are already stored (for the import preview). */
export async function countExisting(result: ParseResult): Promise<number> {
  const found = await db.fills.bulkGet(result.fills.map((f) => f.id));
  return found.filter(Boolean).length;
}

/** Remove a batch and the fills it introduced. */
export async function deleteBatch(batchId: string): Promise<void> {
  await db.transaction('rw', db.batches, db.rawRows, db.fills, async () => {
    await db.fills.where('batchId').equals(batchId).delete();
    await db.rawRows.where('batchId').equals(batchId).delete();
    await db.batches.delete(batchId);
  });
}

/** Save a trade's note and tags; an empty note with no tags removes the row. */
export async function saveNote(tradeId: string, note: string, tags: string[]): Promise<TradeNote | null> {
  const text = note.trim();
  if (!text && tags.length === 0) {
    await db.notes.delete(tradeId);
    return null;
  }
  const row: TradeNote = { tradeId, note: text, tags, updatedAt: Date.now() };
  await db.notes.put(row);
  return row;
}

// Accounts (ADR-0009) -------------------------------------------------------------------

export interface AccountInfo {
  id: string;
  /**
   * Display name, or null for the default account while it has never been renamed. The UI
   * shows accountName() then, so the built-in name follows the interface language.
   */
  name: string | null;
  createdAt: number;
  isDefault: boolean;
}

/** Name to show for an account in the given language. */
export function accountName(a: Pick<AccountInfo, 'name'>, m: Messages = tr()): string {
  return a.name ?? m.accounts.defaultName;
}

/** All accounts, default first. The default account is always listed, even without a row. */
export async function listAccounts(): Promise<AccountInfo[]> {
  const rows = await db.accounts.orderBy('createdAt').toArray();
  const stored = rows.find((r) => r.id === DEFAULT_ACCOUNT_ID);
  const others = rows.filter((r) => r.id !== DEFAULT_ACCOUNT_ID);
  return [
    { id: DEFAULT_ACCOUNT_ID, name: stored?.name ?? null, createdAt: stored?.createdAt ?? 0, isDefault: true },
    ...others.map((r) => ({ id: r.id, name: r.name, createdAt: r.createdAt, isDefault: false })),
  ];
}

/** Trimmed name, or throws when empty or already used by another account (case-insensitive). */
async function validName(name: string, exceptId?: string): Promise<string> {
  const clean = name.trim();
  if (!clean) throw new Error(tr().accounts.nameEmpty);
  const key = clean.toLocaleLowerCase();
  for (const a of await listAccounts()) {
    if (a.id === exceptId) continue;
    // An unnamed default account answers to its built-in name in every language.
    const taken = a.name !== null ? [a.name] : Object.values(MESSAGES).map((m) => m.accounts.defaultName);
    if (taken.some((n) => n.toLocaleLowerCase() === key)) throw new Error(tr().accounts.nameTaken(clean));
  }
  return clean;
}

export async function createAccount(name: string): Promise<Account> {
  const account: Account = { id: newAccountId(), name: await validName(name), createdAt: Date.now() };
  await db.accounts.add(account);
  return account;
}

/** Rename an account; ids never change, so fills, trades and notes are untouched. */
export async function renameAccount(id: string, name: string): Promise<void> {
  const clean = await validName(name, id);
  if (await db.accounts.get(id)) {
    await db.accounts.update(id, { name: clean });
  } else if (id === DEFAULT_ACCOUNT_ID) {
    // The default account is virtual until its first rename.
    await db.accounts.put({ id, name: clean, createdAt: 0 });
  } else {
    throw new Error(tr().accounts.notFound);
  }
}

/**
 * Number of notes belonging to an account's trades. A note is keyed by its trade id, which
 * embeds the first fill id and therefore the account prefix. This also counts notes left
 * behind by deleted batches of that account.
 */
export async function countAccountNotes(accountId: string): Promise<number> {
  return db.notes.filter((n) => accountOfTradeId(n.tradeId) === accountId).count();
}

/**
 * Delete a non-default account with its batches, raw rows and fills in one transaction.
 * Its notes go too only when deleteNotes is set (the user chooses in the confirm dialog).
 */
export async function deleteAccount(id: string, opts: { deleteNotes: boolean }): Promise<void> {
  if (id === DEFAULT_ACCOUNT_ID) throw new Error(tr().accounts.cannotDeleteDefault);
  await db.transaction('rw', [db.accounts, db.batches, db.rawRows, db.fills, db.notes], async () => {
    const batchIds = await db.batches.where('accountId').equals(id).primaryKeys();
    if (batchIds.length) await db.rawRows.where('batchId').anyOf(batchIds).delete();
    await db.batches.where('accountId').equals(id).delete();
    await db.fills.where('accountId').equals(id).delete();
    if (opts.deleteNotes) await db.notes.filter((n) => accountOfTradeId(n.tradeId) === id).delete();
    await db.accounts.delete(id);
  });
}

/** Stored fill count per account id (every listed account appears, possibly with 0). */
export async function accountStats(): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const a of await listAccounts()) out[a.id] = 0;
  const ids = (await db.fills.orderBy('accountId').uniqueKeys()) as string[];
  for (const id of ids) out[id] = await db.fills.where('accountId').equals(id).count();
  return out;
}

export interface OtherAccountMatch {
  accountId: string;
  /** Parsed fills whose content (fingerprint + occurrence) is already stored in that account */
  count: number;
}

/** Account-free content key of a fill (not an id; ids come only from fillId()). */
const contentKey = (f: OptionFill) => `${f.fingerprint}#${f.occurrence}`;

/**
 * Parsed fills that already exist, by content, in accounts other than the target one: the
 * usual sign that the same export is being imported into the wrong account. Warn-only.
 */
export async function findInOtherAccounts(fills: OptionFill[], accountId: string): Promise<OtherAccountMatch[]> {
  if (!fills.length) return [];
  const fingerprints = [...new Set(fills.map((f) => f.fingerprint))];
  const stored = await db.fills.where('fingerprint').anyOf(fingerprints).toArray();
  const byAccount = new Map<string, Set<string>>();
  for (const s of stored) {
    const acc = accountOf(s);
    if (acc === accountId) continue;
    const keys = byAccount.get(acc) ?? new Set<string>();
    keys.add(contentKey(s));
    byAccount.set(acc, keys);
  }
  const out: OtherAccountMatch[] = [];
  for (const [acc, keys] of byAccount) {
    const count = fills.filter((f) => keys.has(contentKey(f))).length;
    if (count) out.push({ accountId: acc, count });
  }
  return out;
}

/**
 * Restored accounts renamed where needed so names stay unique (case-insensitive), as
 * createAccount / renameAccount guarantee: a backup from another device can carry an account
 * with a different id but the same name as one here. The restored one gets " (2)", " (3)"…
 * A restored row with an existing id replaces that account, so its old name is not counted,
 * and such rows claim their names before rows for accounts new to this device.
 */
export function uniqueRestoredNames(incoming: Account[], existing: AccountInfo[]): Account[] {
  const replaced = new Set(incoming.map((a) => a.id));
  const taken = new Map<string, string>(); // lower-case name -> account id
  for (const a of existing) {
    if (replaced.has(a.id)) continue;
    const names = a.name !== null ? [a.name] : Object.values(MESSAGES).map((m) => m.accounts.defaultName);
    for (const n of names) taken.set(n.toLocaleLowerCase(), a.id);
  }
  const named = new Map<string, Account>();
  const claim = (a: Account) => {
    let name = a.name;
    for (let k = 2; taken.has(name.toLocaleLowerCase()) && taken.get(name.toLocaleLowerCase()) !== a.id; k++) {
      name = `${a.name} (${k})`;
    }
    taken.set(name.toLocaleLowerCase(), a.id);
    named.set(a.id, name === a.name ? a : { ...a, name });
  };
  // Accounts already on this device claim their names first; new ones yield to them.
  const known = new Set(existing.map((a) => a.id));
  incoming.filter((a) => known.has(a.id)).forEach(claim);
  incoming.filter((a) => !known.has(a.id)).forEach(claim);
  return incoming.map((a) => named.get(a.id)!);
}

// Backup --------------------------------------------------------------------------------

export const BACKUP_VERSION = 3;

export async function exportAll(): Promise<string> {
  const [batches, fills, settings, notes, accounts] = await Promise.all([
    db.batches.toArray(),
    db.fills.toArray(),
    db.settings.toArray(),
    db.notes.toArray(),
    db.accounts.toArray(),
  ]);
  return JSON.stringify(
    {
      format: 'trademind-export',
      version: BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      batches,
      fills,
      settings,
      notes,
      accounts,
    },
    null,
    2,
  );
}

export async function importAll(json: string): Promise<number> {
  const data = JSON.parse(json);
  // Version 1 backups predate notes and versions 1–2 predate accounts; they still import, and
  // their fills and batches join the default account with their ids unchanged.
  if (data?.format !== 'trademind-export' || ![1, 2, 3].includes(data.version)) throw new Error(tr().errors.notBackup);
  const withAccount = <T extends { accountId?: string }>(rows: T[]) =>
    rows.map((r) => ({ ...r, accountId: accountOf(r) }));
  const batches = withAccount<ImportBatch>(data.batches ?? []);
  const fills = withAccount<OptionFill>(data.fills ?? []);
  await db.transaction('rw', [db.batches, db.fills, db.settings, db.notes, db.accounts], async () => {
    await db.batches.bulkPut(batches);
    await db.fills.bulkPut(fills);
    await db.settings.bulkPut(data.settings ?? []);
    await db.notes.bulkPut(data.notes ?? []);
    await db.accounts.bulkPut(uniqueRestoredNames(data.accounts ?? [], await listAccounts()));
  });
  return fills.length;
}

export async function clearAll(): Promise<void> {
  const tables = [db.batches, db.rawRows, db.fills, db.candles, db.settings, db.secrets, db.settlements, db.notes, db.ratios, db.accounts];
  await db.transaction('rw', tables, async () => {
    await Promise.all(tables.map((t) => t.clear()));
  });
  await clearAlpacaCredentials();
}
