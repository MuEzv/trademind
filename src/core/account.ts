/**
 * Account dimension (ADR-0009). Webull exports carry no account column, so the user picks
 * the account at import time. Fill ids come in two forms and must only be built here:
 * the default account keeps the pre-multi-account form so existing fills, trade ids and
 * notes stay valid without rewriting any primary key.
 */

/** The built-in account every pre-existing fill belongs to. It can be renamed, never deleted. */
export const DEFAULT_ACCOUNT_ID = 'default';

/** Separates the account prefix from the fingerprint. OCC symbols never contain `~`. */
const SEP = '~';

/**
 * Stable fill id used for de-duplication.
 * Default account: `fingerprint#occurrence` (unchanged from before accounts existed).
 * Other accounts: `<accountId>~fingerprint#occurrence`.
 */
export function fillId(accountId: string, fingerprint: string, occurrence: number): string {
  const base = `${fingerprint}#${occurrence}`;
  return accountId === DEFAULT_ACCOUNT_ID ? base : `${accountId}${SEP}${base}`;
}

/** Account of a fill; fills from old backups and tests have no accountId and belong to default. */
export function accountOf(f: { accountId?: string }): string {
  return f.accountId ?? DEFAULT_ACCOUNT_ID;
}

/**
 * Account a trade id belongs to. Trade ids are `symbol@time#<first fill id>` (pairing.ts), so
 * the account prefix of the first fill id follows the first `#`. A fingerprint contains `|`,
 * an account id never does, which tells a prefixed id from a default-account one.
 */
export function accountOfTradeId(tradeId: string): string {
  const hash = tradeId.indexOf('#');
  if (hash < 0) return DEFAULT_ACCOUNT_ID;
  const rest = tradeId.slice(hash + 1);
  const sep = rest.indexOf(SEP);
  if (sep <= 0) return DEFAULT_ACCOUNT_ID;
  const prefix = rest.slice(0, sep);
  return prefix.includes('|') ? DEFAULT_ACCOUNT_ID : prefix;
}

/**
 * New random account id, e.g. `a-1b2c3d4e`. Avoids crypto.randomUUID: the app is also served
 * over plain http on the LAN, where secure-context APIs are missing.
 */
export function newAccountId(): string {
  const bytes = new Uint8Array(4);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  return 'a-' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Account filter value that shows every account (Settings.accountFilter). */
export const ALL_ACCOUNTS = 'all';

/**
 * The account filter actually in effect. A filter naming an account that no longer exists
 * (deleted, or a restored backup without it) falls back to all accounts, and so does any
 * filter while there is only one account, so single-account users never see a filtered view.
 */
export function resolveAccountFilter(filter: string, accountIds: string[]): string {
  return accountIds.length > 1 && accountIds.includes(filter) ? filter : ALL_ACCOUNTS;
}

/** Items (fills or trades) belonging to the filter's account; everything for 'all'. */
export function filterByAccount<T extends { accountId?: string }>(items: T[], filter: string): T[] {
  return filter === ALL_ACCOUNTS ? items : items.filter((i) => accountOf(i) === filter);
}

/** The given account when it still exists, otherwise the default account. */
export function knownAccount(id: string | undefined, accountIds: string[]): string {
  return id !== undefined && accountIds.includes(id) ? id : DEFAULT_ACCOUNT_ID;
}

/**
 * Raw filter to store after deleting an account: 'all' when the filter pointed at it, or when
 * only one account is left (otherwise a stale 'default' filter would silently come back into
 * effect as soon as a second account is created).
 */
export function filterAfterDelete(filter: string, deletedId: string, remainingIds: string[]): string {
  return filter === deletedId || remainingIds.length <= 1 ? ALL_ACCOUNTS : filter;
}
