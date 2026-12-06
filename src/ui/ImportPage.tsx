import { useEffect, useRef, useState } from 'react';
import type { ParseResult } from '../core/types';
import { nyDate } from '../core/time';
import { db, type ImportBatch } from '../db/db';
import { commitImport, countExisting, deleteBatch, findInOtherAccounts, type OtherAccountMatch } from '../db/repo';
import { ALL_ACCOUNTS, knownAccount } from '../core/account';
import { isWebullExport, parseWebullCsv } from '../parsers/webull';
import { useApp } from './App';
import { NewAccountForm, useAccountLabel } from './AccountPicker';
import { useT } from '../i18n';

interface Preview {
  fileName: string;
  /** File text, kept so the preview can be re-parsed when the target account changes */
  text: string;
  batchId: string;
  /** Account the result was parsed for (fill ids carry the account) */
  accountId: string;
  result: ParseResult;
  existing: number;
  /** Same fills already stored in other accounts: a warning only, never blocks the import */
  others: OtherAccountMatch[];
}

/** Select value that opens the inline new-account form instead of choosing an account. */
const NEW_ACCOUNT = '__new__';

async function buildPreview(fileName: string, text: string, batchId: string, accountId: string): Promise<Preview> {
  const result = parseWebullCsv(text, batchId, accountId);
  const [existing, others] = await Promise.all([countExisting(result), findInOtherAccounts(result.fills, accountId)]);
  return { fileName, text, batchId, accountId, result, existing, others };
}

function groupReasons(list: { reason: string }[]) {
  const m = new Map<string, number>();
  list.forEach((i) => m.set(i.reason, (m.get(i.reason) ?? 0) + 1));
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

export function ImportPage() {
  const { reload, openReplay, accounts, settings, updateSettings, accountFilter } = useApp();
  const t = useT();
  const m = t.importPage;
  const label = useAccountLabel();
  const multi = accounts.length > 1;
  // Account for the next file: the last one used (default if it was deleted), then whatever
  // the open preview was last successfully parsed for. preview.accountId is the source of truth
  // while a preview is open; this only follows it.
  const [accountId, setAccountId] = useState(() => knownAccount(settings.importAccountId, accounts.map((a) => a.id)));
  const [creating, setCreating] = useState(false);
  /** Account the open preview is being re-parsed for; Import and the select wait for it */
  const [reparsing, setReparsing] = useState<string | null>(null);
  /** Bumped by every parse and by commit, so a late parse never replaces a newer state */
  const parseSeq = useRef(0);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [batches, setBatches] = useState<ImportBatch[]>([]);
  const [drag, setDrag] = useState(false);

  const loadBatches = () => db.batches.orderBy('createdAt').reverse().toArray().then(setBatches);
  useEffect(() => {
    loadBatches();
  }, []);

  async function handleFile(file: File) {
    setError(null);
    setPreview(null);
    setReparsing(null);
    const seq = ++parseSeq.current;
    try {
      const text = await file.text();
      if (!isWebullExport(text)) {
        setError(m.notWebull);
        return;
      }
      const next = await buildPreview(file.name, text, newId(), accountId);
      if (seq === parseSeq.current) setPreview(next);
    } catch (e) {
      setError(m.readFailed((e as Error).message));
    }
  }

  /** Switch the target account; an open preview is re-parsed so ids, duplicates and warnings match it. */
  async function chooseAccount(id: string) {
    setCreating(false);
    if (!preview) return;
    const seq = ++parseSeq.current;
    setError(null);
    setReparsing(id);
    try {
      const next = await buildPreview(preview.fileName, preview.text, preview.batchId, id);
      if (seq !== parseSeq.current) return;
      // Only now does the target change: on failure the preview and the select stay on the old account.
      setPreview(next);
      setAccountId(id);
    } catch (e) {
      if (seq === parseSeq.current) setError(m.readFailed((e as Error).message));
    } finally {
      if (seq === parseSeq.current) setReparsing(null);
    }
  }

  async function confirm() {
    if (!preview || reparsing) return;
    ++parseSeq.current; // a re-parse still in flight must not bring the committed preview back
    setBusy(true);
    try {
      await commitImport(preview.result, preview.batchId, preview.fileName, preview.accountId);
      setPreview(null);
      // Remember the account for next time, and make sure the replay we jump to shows it.
      const filter = accountFilter === ALL_ACCOUNTS ? ALL_ACCOUNTS : preview.accountId;
      await updateSettings({ ...settings, importAccountId: preview.accountId, accountFilter: filter });
      await Promise.all([reload(), loadBatches()]);
      const last = preview.result.fills.reduce((m, f) => Math.max(m, f.time), 0);
      if (last) openReplay(nyDate(last));
    } catch (e) {
      setError(m.importFailed((e as Error).message));
    } finally {
      setBusy(false);
    }
  }

  async function remove(b: ImportBatch) {
    if (!confirmDialog(m.confirmDelete(b.fileName, b.newFillCount))) return;
    await deleteBatch(b.id);
    await Promise.all([reload(), loadBatches()]);
  }

  const r = preview?.result;
  return (
    <div className="page narrow">
      <h1>{m.title}</h1>
      <p className="muted">
        {m.intro}
      </p>

      <label
        className={`dropzone ${drag ? 'drag' : ''}`}
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          const f = e.dataTransfer.files[0];
          if (f) handleFile(f);
        }}
      >
        <input
          type="file"
          accept=".csv,text/csv"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = ''; // let the same file be picked again
            if (f) handleFile(f);
          }}
        />
        <strong className="desktop-only">{m.dropTitle}</strong>
        <span className="muted desktop-only">{m.dropSub}</span>
        <strong className="mobile-only">{m.pickTitle}</strong>
        <span className="muted small mobile-only">{m.pickSub}</span>
        <span className="button primary mobile-only">{m.pickButton}</span>
      </label>

      {error && <div className="alert">{error}</div>}

      {preview && r && (
        <section className="card">
          <h2>{m.preview(preview.fileName)}</h2>
          <div className="account-choice">
            <label>
              {t.accounts.importTo}
              <select
                value={creating ? NEW_ACCOUNT : (reparsing ?? preview.accountId)}
                disabled={busy || reparsing !== null}
                onChange={(e) => (e.target.value === NEW_ACCOUNT ? setCreating(true) : chooseAccount(e.target.value))}
              >
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {label(a.id)}
                  </option>
                ))}
                <option value={NEW_ACCOUNT}>{t.accounts.newOption}</option>
              </select>
            </label>
            {creating && <NewAccountForm onCreated={(a) => chooseAccount(a.id)} onCancel={() => setCreating(false)} />}
          </div>
          {preview.others.map((o) => (
            <div key={o.accountId} className="warning">
              <strong>{t.accounts.inOtherAccount(o.count, label(o.accountId))}</strong>
              <div className="small">{t.accounts.inOtherAccountHint}</div>
            </div>
          ))}
          <div className="stats-row">
            <Stat label={m.statRows} value={r.rowCount} />
            <Stat label={m.statFills} value={r.fills.length} />
            <Stat label={m.statNew} value={r.fills.length - preview.existing} accent />
            <Stat label={m.statExisting} value={preview.existing} />
            <Stat label={m.statSkipped} value={r.skipped.length} />
            <Stat label={m.statErrors} value={r.errors.length} warn={r.errors.length > 0} />
          </div>
          {r.skipped.length > 0 && (
            <p className="muted small">
              {m.skipReasons}{groupReasons(r.skipped).map(([k, n]) => m.reasonCount(k, n)).join(m.listSep)}
            </p>
          )}
          {r.errors.length > 0 && (
            <details open>
              <summary>{m.errorDetails(r.errors.length)}</summary>
              <ul className="small">
                {r.errors.slice(0, 30).map((e) => (
                  <li key={e.row}>{m.rowError(e.row, e.reason)}</li>
                ))}
              </ul>
            </details>
          )}
          <div className="actions">
            <button className="primary" disabled={busy || reparsing !== null || r.fills.length === 0} onClick={confirm}>
              {busy ? m.importing : m.confirm(r.fills.length - preview.existing)}
            </button>
            <button
              onClick={() => {
                ++parseSeq.current; // drop any re-parse still in flight
                setReparsing(null);
                setPreview(null);
              }}
            >
              {t.common.cancel}
            </button>
          </div>
        </section>
      )}

      <section className="card">
        <h2>{m.batches}</h2>
        {batches.length === 0 ? (
          <p className="muted">{m.noBatches}</p>
        ) : (
          <div className="table-scroll">
          <table className="table">
            <thead>
              <tr>
                <th>{m.colFile}</th>
                {multi && <th>{t.accounts.colAccount}</th>}
                <th>{m.colTime}</th>
                <th>{m.colRange}</th>
                <th>{m.colNew}</th>
                <th>{m.colDup}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {batches.map((b) => (
                <tr key={b.id}>
                  <td>{b.fileName}</td>
                  {multi && <td>{label(b.accountId)}</td>}
                  <td>{new Date(b.createdAt).toLocaleString()}</td>
                  <td>{b.firstTime ? `${nyDate(b.firstTime)} ~ ${nyDate(b.lastTime!)}` : '—'}</td>
                  <td>{b.newFillCount}</td>
                  <td>{b.duplicateCount}</td>
                  <td>
                    <button className="link danger" onClick={() => remove(b)}>
                      {t.common.delete}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          </div>
        )}
      </section>
    </div>
  );
}

/**
 * crypto.randomUUID() only exists in secure contexts (HTTPS or localhost), so it is
 * undefined when a phone opens the dev server by LAN IP over plain http.
 * getRandomValues works everywhere.
 */
function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

function confirmDialog(msg: string) {
  return window.confirm(msg);
}

function Stat({ label, value, accent, warn }: { label: string; value: number | string; accent?: boolean; warn?: boolean }) {
  return (
    <div className={`stat ${accent ? 'accent' : ''} ${warn ? 'warn' : ''}`}>
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
    </div>
  );
}

export { Stat };
