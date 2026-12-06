import { useCallback, useState } from 'react';
import { ALL_ACCOUNTS } from '../core/account';
import { accountName, createAccount } from '../db/repo';
import type { Account } from '../db/db';
import { useApp } from './App';
import { useT } from '../i18n';

/** Display name of an account id in the current language ("unknown account" if it has no record). */
export function useAccountLabel(): (accountId: string) => string {
  const { accounts } = useApp();
  const t = useT();
  return useCallback(
    (accountId: string) => {
      const a = accounts.find((x) => x.id === accountId);
      return a ? accountName(a, t) : t.accounts.unknown;
    },
    [accounts, t],
  );
}

/**
 * Replay / Summary account filter (全部 / each account). Hidden while there is only one
 * account, so single-account users see the pages exactly as before.
 */
export function AccountPicker() {
  const { accounts, accountFilter, setAccountFilter } = useApp();
  const t = useT();
  if (accounts.length <= 1) return null;
  return (
    <select
      className="account-picker"
      aria-label={t.accounts.filterLabel}
      title={t.accounts.filterLabel}
      value={accountFilter}
      onChange={(e) => setAccountFilter(e.target.value)}
    >
      <option value={ALL_ACCOUNTS}>{t.accounts.all}</option>
      {accounts.map((a) => (
        <option key={a.id} value={a.id}>
          {accountName(a, t)}
        </option>
      ))}
    </select>
  );
}

/**
 * Inline "new account" form (no window.prompt). This is the only UI path that creates an
 * account; the Pro gate on a second account (plan P4) belongs here.
 */
export function NewAccountForm({ onCreated, onCancel }: { onCreated: (a: Account) => void; onCancel: () => void }) {
  const { reloadAccounts } = useApp();
  const t = useT();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      const account = await createAccount(name);
      await reloadAccounts();
      onCreated(account);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="account-form">
      <div className="account-form-row">
        <input
          type="text"
          autoFocus
          maxLength={40}
          placeholder={t.accounts.newPlaceholder}
          aria-label={t.accounts.newPlaceholder}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
            else if (e.key === 'Escape') onCancel();
          }}
        />
        <button className="primary" disabled={busy} onClick={submit}>{t.accounts.create}</button>
        <button disabled={busy} onClick={onCancel}>{t.common.cancel}</button>
      </div>
      {error && <p className="small form-error">{error}</p>}
    </div>
  );
}
