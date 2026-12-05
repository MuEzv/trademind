import { useEffect, useState } from 'react';
import type { ParseResult } from '../core/types';
import { nyDate } from '../core/time';
import { db, type ImportBatch } from '../db/db';
import { commitImport, countExisting, deleteBatch } from '../db/repo';
import { isWebullExport, parseWebullCsv } from '../parsers/webull';
import { useApp } from './App';
import { useT } from '../i18n';

interface Preview {
  fileName: string;
  batchId: string;
  result: ParseResult;
  existing: number;
}

function groupReasons(list: { reason: string }[]) {
  const m = new Map<string, number>();
  list.forEach((i) => m.set(i.reason, (m.get(i.reason) ?? 0) + 1));
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

export function ImportPage() {
  const { reload, openReplay } = useApp();
  const t = useT();
  const m = t.importPage;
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
    try {
      const text = await file.text();
      if (!isWebullExport(text)) {
        setError(m.notWebull);
        return;
      }
      const batchId = newId();
      const result = parseWebullCsv(text, batchId);
      setPreview({ fileName: file.name, batchId, result, existing: await countExisting(result) });
    } catch (e) {
      setError(m.readFailed((e as Error).message));
    }
  }

  async function confirm() {
    if (!preview) return;
    setBusy(true);
    try {
      await commitImport(preview.result, preview.batchId, preview.fileName);
      setPreview(null);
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
            <button className="primary" disabled={busy || r.fills.length === 0} onClick={confirm}>
              {busy ? m.importing : m.confirm(r.fills.length - preview.existing)}
            </button>
            <button onClick={() => setPreview(null)}>{t.common.cancel}</button>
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
