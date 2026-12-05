import { useEffect, useState } from 'react';
import type { Settings } from '../db/db';
import { clearAll, exportAll, importAll } from '../db/repo';
import { MarketDataError, fetchAlpacaMinuteBars } from '../market/alpaca';
import {
  clearAlpacaCredentials,
  getAlpacaCredentials,
  maskKey,
  saveAlpacaCredentials,
  type AlpacaCredentials,
} from '../market/credentials';
import { LangSwitch, useApp } from './App';
import { tr, useT } from '../i18n';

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

export function SettingsPage() {
  const { settings, updateSettings, reload } = useApp();
  const t = useT();
  const m = t.settings;
  const [draft, setDraft] = useState<Settings>(settings);
  const [msg, setMsg] = useState<string | null>(null);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setDraft({ ...draft, [k]: v });

  async function save() {
    await updateSettings(draft);
    setMsg(t.common.saved);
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
      setMsg(m.restored(n));
    } catch (e) {
      setMsg(m.restoreFailed((e as Error).message));
    }
  }

  async function doClear() {
    if (!window.confirm(m.confirmClear)) return;
    await clearAll();
    await reload();
    setMsg(m.cleared);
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
      {msg && <p className="small">{msg}</p>}
    </div>
  );
}
