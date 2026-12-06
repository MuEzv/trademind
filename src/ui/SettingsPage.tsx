import { useEffect, useState } from 'react';
import type { Settings } from '../db/db';
import {
  accountName,
  accountStats,
  clearAll,
  countAccountNotes,
  deleteAccount,
  exportAll,
  importAll,
  renameAccount,
  type AccountInfo,
} from '../db/repo';
import { MarketDataError, fetchAlpacaMinuteBars } from '../market/alpaca';
import {
  clearAlpacaCredentials,
  getAlpacaCredentials,
  maskKey,
  saveAlpacaCredentials,
  type AlpacaCredentials,
} from '../market/credentials';
import { LangSwitch, useApp } from './App';
import { NewAccountForm } from './AccountPicker';
import { filterAfterDelete } from '../core/account';
import { tr, useT, type Messages } from '../i18n';

/** A status line rendered in the current language, so it follows a language switch. */
type Say = ((t: Messages) => string) | null;

function lastWeekday(): string {
  const d = new Date(Date.now() - 86_400_000);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Fetch one day of SPY bars to check that the keys work. */
async function testConnection(creds: AlpacaCredentials | null): Promise<string> {
  const date = lastWeekday();
  const bars = await fetchAlpacaMinuteBars('SPY', date, creds);
  return bars.length ? tr().settings.connOk(date, bars.length) : tr().settings.connNoData(date);
}

function AlpacaKeyCard() {
  const t = useT();
  const m = t.settings;
  const [saved, setSaved] = useState<AlpacaCredentials | null>(null);
  const [editing, setEditing] = useState(false);
  const [keyId, setKeyId] = useState('');
  const [secret, setSecret] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    getAlpacaCredentials().then((c) => {
      setSaved(c);
      setEditing(!c);
    });
  }, []);

  async function testAndSave() {
    const creds = { keyId: keyId.trim(), secretKey: secret.trim() };
    if (!creds.keyId || !creds.secretKey) {
      setStatus(m.needBoth);
      return;
    }
    setBusy(true);
    setStatus(m.checking);
    try {
      const result = await testConnection(creds);
      await saveAlpacaCredentials(creds);
      setSaved(creds);
      setEditing(false);
      setKeyId('');
      setSecret('');
      setStatus(m.savedSuffix(result));
    } catch (e) {
      const auth = e instanceof MarketDataError && e.kind === 'AUTH';
      setStatus(auth ? m.badKey : `❌ ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function retest() {
    setBusy(true);
    setStatus(m.testing);
    try {
      setStatus(await testConnection(saved));
    } catch (e) {
      setStatus(`❌ ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm(m.confirmRemove)) return;
    await clearAlpacaCredentials();
    setSaved(null);
    setEditing(true);
    setStatus(m.removed);
  }

  return (
    <section className="card">
      <h2>{m.keyTitle}</h2>
      <p className="muted small">
        {m.keyIntro}
      </p>

      {saved && !editing ? (
        <div className="key-saved">
          <span>
            {m.keySaved} <code>{maskKey(saved.keyId)}</code>
          </span>
          <div className="actions">
            <button disabled={busy} onClick={retest}>{m.test}</button>
            <button onClick={() => { setEditing(true); setStatus(null); }}>{m.replace}</button>
            <button className="danger" onClick={remove}>{t.common.delete}</button>
          </div>
        </div>
      ) : (
        <div className="form keys">
          <label>
            Key ID
            <input
              type="text"
              autoComplete="off"
              spellCheck={false}
              placeholder="PK…"
              value={keyId}
              onChange={(e) => setKeyId(e.target.value)}
            />
          </label>
          <label>
            Secret Key
            <input
              type={showSecret ? 'text' : 'password'}
              autoComplete="off"
              spellCheck={false}
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
            <button className="link" type="button" onClick={() => setShowSecret(!showSecret)}>
              {showSecret ? m.hide : m.show}
            </button>
          </label>
          <div className="actions">
            <button className="primary" disabled={busy} onClick={testAndSave}>
              {busy ? m.verifying : m.verifySave}
            </button>
            {saved && <button onClick={() => { setEditing(false); setStatus(null); }}>{t.common.cancel}</button>}
          </div>
          <details className="small help">
            <summary>{m.howTo}</summary>
            <ol>
              <li>
                {m.howTo1[0]}<a href="https://alpaca.markets" target="_blank" rel="noreferrer">alpaca.markets</a>{m.howTo1[1]}
              </li>
              <li>{m.howTo2}</li>
              <li>{m.howTo3}</li>
            </ol>
          </details>
        </div>
      )}
      {status && <p className="small">{status}</p>}
    </section>
  );
}

/** Pending delete: the account and how many of its notes exist (asked before showing the dialog). */
interface DeleteAsk {
  account: AccountInfo;
  notes: number;
  deleteNotes: boolean;
}

function AccountsCard() {
  const { accounts, reload, reloadAccounts, settings, setAccountFilter, fills } = useApp();
  const t = useT();
  const m = t.accounts;
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [creating, setCreating] = useState(false);
  const [ask, setAsk] = useState<DeleteAsk | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<Say>(null);
  // Wrapped: a function passed straight to a state setter would be called as an updater.
  const say = (f: Say) => setStatus(() => f);

  // Fill counts follow imports, restores and deletes (all of which change the fills list).
  useEffect(() => {
    accountStats().then(setCounts);
  }, [fills, accounts]);

  function reset() {
    setEditing(null);
    setCreating(false);
    setAsk(null);
    setError(null);
  }

  async function saveRename() {
    if (!editing) return;
    setBusy(true);
    try {
      await renameAccount(editing.id, editing.name);
      await reloadAccounts();
      setEditing(null);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function askDelete(account: AccountInfo) {
    reset();
    say(null);
    const notes = await countAccountNotes(account.id);
    setAsk({ account, notes, deleteNotes: true });
  }

  async function doDelete() {
    if (!ask) return;
    setBusy(true);
    try {
      await deleteAccount(ask.account.id, { deleteNotes: ask.notes > 0 && ask.deleteNotes });
      const remaining = accounts.filter((a) => a.id !== ask.account.id).map((a) => a.id);
      const filter = filterAfterDelete(settings.accountFilter, ask.account.id, remaining);
      if (filter !== settings.accountFilter) await setAccountFilter(filter);
      await reload();
      const name = ask.account.name ?? ''; // only non-default accounts can be deleted, and they always have a name
      say((tt) => tt.accounts.deleted(name));
      setAsk(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h2>{m.cardTitle}</h2>
      <p className="muted small">{m.cardIntro}</p>
      <div className="table-scroll">
        <table className="table accounts-table">
          <tbody>
            {accounts.map((a) => (
              <tr key={a.id}>
                <td>
                  {editing?.id === a.id ? (
                    <input
                      type="text"
                      autoFocus
                      maxLength={40}
                      aria-label={m.rename}
                      value={editing.name}
                      onChange={(e) => setEditing({ id: a.id, name: e.target.value })}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') saveRename();
                        else if (e.key === 'Escape') reset();
                      }}
                    />
                  ) : (
                    <span title={a.isDefault ? m.defaultHint : undefined}>{accountName(a, t)}</span>
                  )}
                </td>
                <td className="muted">{m.fills(counts[a.id] ?? 0)}</td>
                <td className="row-actions">
                  {editing?.id === a.id ? (
                    <>
                      <button className="link" disabled={busy} onClick={saveRename}>{t.common.save}</button>
                      <button className="link" disabled={busy} onClick={reset}>{t.common.cancel}</button>
                    </>
                  ) : (
                    <>
                      <button
                        className="link"
                        onClick={() => {
                          reset();
                          setEditing({ id: a.id, name: accountName(a, t) });
                        }}
                      >
                        {m.rename}
                      </button>
                      {!a.isDefault && (
                        <button className="link danger" onClick={() => askDelete(a)}>{t.common.delete}</button>
                      )}
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {ask && (
        <div className="confirm-box">
          <p>{m.confirmDelete(accountName(ask.account, t), counts[ask.account.id] ?? 0)}</p>
          {ask.notes > 0 && (
            <label className="check">
              <input type="checkbox" checked={ask.deleteNotes} onChange={(e) => setAsk({ ...ask, deleteNotes: e.target.checked })} />{' '}
              {m.deleteNotes(ask.notes)}
            </label>
          )}
          <div className="actions">
            <button className="danger" disabled={busy} onClick={doDelete}>{m.confirmDeleteButton}</button>
            <button disabled={busy} onClick={() => setAsk(null)}>{t.common.cancel}</button>
          </div>
        </div>
      )}

      {creating ? (
        <NewAccountForm
          onCreated={(a) => {
            setCreating(false);
            say((tt) => tt.accounts.created(a.name));
          }}
          onCancel={() => setCreating(false)}
        />
      ) : (
        <div className="actions">
          <button
            onClick={() => {
              reset();
              say(null);
              setCreating(true);
            }}
          >
            {m.add}
          </button>
        </div>
      )}
      {error && <p className="small form-error">{error}</p>}
      {status && <p className="small">{status(t)}</p>}
    </section>
  );
}

export function SettingsPage() {
  const { settings, updateSettings, reload } = useApp();
  const t = useT();
  const m = t.settings;
  const [draft, setDraft] = useState<Settings>(settings);
  const [msg, setMsg] = useState<Say>(null);
  const say = (f: Say) => setMsg(() => f);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setDraft({ ...draft, [k]: v });

  async function save() {
    // The accounts card can change these while the draft is open; keep the live values.
    await updateSettings({ ...draft, accountFilter: settings.accountFilter, importAccountId: settings.importAccountId });
    say((tt) => tt.common.saved);
  }

  async function doExport() {
    const blob = new Blob([await exportAll()], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `trademind-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  async function doImport(file: File) {
    try {
      const n = await importAll(await file.text());
      await reload();
      say((tt) => tt.settings.restored(n));
    } catch (e) {
      const message = (e as Error).message;
      say((tt) => tt.settings.restoreFailed(message));
    }
  }

  async function doClear() {
    if (!window.confirm(m.confirmClear)) return;
    await clearAll();
    await reload();
    say((tt) => tt.settings.cleared);
  }

  return (
    <div className="page narrow">
      <h1>{m.title}</h1>

      <section className="card">
        <div className="lang-row">
          <h2>语言 · Language</h2>
          <LangSwitch />
        </div>
        <p className="muted small">{m.langHint}</p>
      </section>

      <AlpacaKeyCard />

      <AccountsCard />

      <section className="card form">
        <h2>{m.calcTitle}</h2>
        <label>
          {m.threshold}
          <input type="number" step="0.01" min="0" value={draft.thresholdPct} onChange={(e) => set('thresholdPct', Number(e.target.value))} />
          <span className="muted small">{m.thresholdHint}</span>
        </label>
        <label>
          {m.afterExit}
          <input type="number" min="1" value={draft.afterExitMinutes} onChange={(e) => set('afterExitMinutes', Number(e.target.value))} />
        </label>
        <label>
          {m.fee}
          <input type="text" inputMode="decimal" value={draft.feePerContract} onChange={(e) => set('feePerContract', e.target.value.trim() || '0')} />
          <span className="muted small">{m.feeHint}</span>
        </label>
        <label>
          {m.ratio}
          <input type="number" step="0.01" value={draft.spxSpyRatio} onChange={(e) => set('spxSpyRatio', Number(e.target.value))} />
          <span className="muted small">{m.ratioHint}</span>
        </label>
        <label>
          {m.interval}
          <select value={draft.defaultInterval} onChange={(e) => set('defaultInterval', Number(e.target.value) as 1 | 5)}>
            <option value={1}>{t.replay.interval(1)}</option>
            <option value={5}>{t.replay.interval(5)}</option>
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={draft.showExtendedHours} onChange={(e) => set('showExtendedHours', e.target.checked)} /> {m.extended}
        </label>
        <div className="actions">
          <button className="primary" onClick={save}>{t.common.save}</button>
        </div>
      </section>

      <section className="card">
        <h2>{m.dataTitle}</h2>
        <p className="muted small">{m.dataIntro}</p>
        <div className="actions">
          <button onClick={doExport}>{m.exportBackup}</button>
          <label className="button">
            {m.restore}
            <input type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files?.[0] && doImport(e.target.files[0])} />
          </label>
          <button className="danger" onClick={doClear}>{m.clearAll}</button>
        </div>
      </section>
      {msg && <p className="small">{msg(t)}</p>}
    </div>
  );
}
