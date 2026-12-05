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
import { useApp } from './App';

function lastWeekday(): string {
  const d = new Date(Date.now() - 86_400_000);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

/** Fetch one day of SPY bars to check that the keys work. */
async function testConnection(creds: AlpacaCredentials | null): Promise<string> {
  const date = lastWeekday();
  const bars = await fetchAlpacaMinuteBars('SPY', date, creds);
  return bars.length
    ? `✅ 连接正常：${date} 拉到 SPY ${bars.length} 根 1 分钟 K 线`
    : `⚠️ 连接正常，但 ${date} 没有数据（可能是假日）`;
}

function AlpacaKeyCard() {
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
      setStatus('❌ 请同时填写 Key ID 和 Secret Key');
      return;
    }
    setBusy(true);
    setStatus('正在验证…');
    try {
      const result = await testConnection(creds);
      await saveAlpacaCredentials(creds);
      setSaved(creds);
      setEditing(false);
      setKeyId('');
      setSecret('');
      setStatus(`${result}，已保存`);
    } catch (e) {
      const auth = e instanceof MarketDataError && e.kind === 'AUTH';
      setStatus(auth ? '❌ Key 无效：请确认复制的是 Paper 账户的 Key ID 和 Secret Key，没有多余空格' : `❌ ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function retest() {
    setBusy(true);
    setStatus('测试中…');
    try {
      setStatus(await testConnection(saved));
    } catch (e) {
      setStatus(`❌ ${(e as Error).message}`);
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!window.confirm('删除本机保存的 Alpaca API key？')) return;
    await clearAlpacaCredentials();
    setSaved(null);
    setEditing(true);
    setStatus('已删除');
  }

  return (
    <section className="card">
      <h2>行情 API key（Alpaca）</h2>
      <p className="muted small">
        复盘图需要标的的分钟 K 线，数据来自 Alpaca 的免费行情。Key 只保存在这个浏览器里，不会写进备份文件，也不会发给除 Alpaca 以外的任何地方。
      </p>

      {saved && !editing ? (
        <div className="key-saved">
          <span>
            已保存 · Key ID <code>{maskKey(saved.keyId)}</code>
          </span>
          <div className="actions">
            <button disabled={busy} onClick={retest}>测试连接</button>
            <button onClick={() => { setEditing(true); setStatus(null); }}>更换</button>
            <button className="danger" onClick={remove}>删除</button>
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
              {showSecret ? '隐藏' : '显示'}
            </button>
          </label>
          <div className="actions">
            <button className="primary" disabled={busy} onClick={testAndSave}>
              {busy ? '验证中…' : '验证并保存'}
            </button>
            {saved && <button onClick={() => { setEditing(false); setStatus(null); }}>取消</button>}
          </div>
          <details className="small help">
            <summary>怎么获取 key？</summary>
            <ol>
              <li>
                打开 <a href="https://alpaca.markets" target="_blank" rel="noreferrer">alpaca.markets</a> 用邮箱注册，只需要模拟交易（Paper Trading）账户，不用入金。
              </li>
              <li>登录后进入 Paper 账户控制台，在右侧 API Keys 点 Generate New Keys。</li>
              <li>把 Key ID 和 Secret Key 分别粘贴到上面。Secret 只显示一次，记得另外保存。</li>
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
  const [draft, setDraft] = useState<Settings>(settings);
  const [msg, setMsg] = useState<string | null>(null);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setDraft({ ...draft, [k]: v });

  async function save() {
    await updateSettings(draft);
    setMsg('已保存');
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
      setMsg(`已恢复 ${n} 笔成交`);
    } catch (e) {
      setMsg(`恢复失败：${(e as Error).message}`);
    }
  }

  async function doClear() {
    if (!window.confirm('确定清空本机所有 TradeMind 数据（成交、行情缓存、设置）？此操作无法撤销，建议先导出备份。')) return;
    await clearAll();
    await reload();
    setMsg('已清空');
  }

  return (
    <div className="page narrow">
      <h1>设置</h1>

      <AlpacaKeyCard />

      <section className="card form">
        <h2>判定与计算</h2>
        <label>
          方向判定阈值（%）
          <input type="number" step="0.01" min="0" value={draft.thresholdPct} onChange={(e) => set('thresholdPct', Number(e.target.value))} />
          <span className="muted small">标的变动小于此值算“横盘”</span>
        </label>
        <label>
          平仓后观察（分钟）
          <input type="number" min="1" value={draft.afterExitMinutes} onChange={(e) => set('afterExitMinutes', Number(e.target.value))} />
        </label>
        <label>
          每张合约手续费（$，单边）
          <input type="text" inputMode="decimal" value={draft.feePerContract} onChange={(e) => set('feePerContract', e.target.value.trim() || '0')} />
          <span className="muted small">Webull 导出不含手续费，这里按张估算；0 表示不计</span>
        </label>
        <label>
          SPX ÷ SPY 比例
          <input type="number" step="0.01" value={draft.spxSpyRatio} onChange={(e) => set('spxSpyRatio', Number(e.target.value))} />
          <span className="muted small">只影响 SPXW 行权价线在 SPY 图上的位置</span>
        </label>
        <label>
          默认 K 线周期
          <select value={draft.defaultInterval} onChange={(e) => set('defaultInterval', Number(e.target.value) as 1 | 5)}>
            <option value={1}>1 分钟</option>
            <option value={5}>5 分钟</option>
          </select>
        </label>
        <label className="check">
          <input type="checkbox" checked={draft.showExtendedHours} onChange={(e) => set('showExtendedHours', e.target.checked)} /> 默认显示盘前盘后
        </label>
        <div className="actions">
          <button className="primary" onClick={save}>保存</button>
        </div>
      </section>

      <section className="card">
        <h2>数据</h2>
        <p className="muted small">数据只保存在这个浏览器里。清理浏览器数据会丢失记录，建议定期导出备份。</p>
        <div className="actions">
          <button onClick={doExport}>导出备份（JSON）</button>
          <label className="button">
            从备份恢复
            <input type="file" accept="application/json,.json" hidden onChange={(e) => e.target.files?.[0] && doImport(e.target.files[0])} />
          </label>
          <button className="danger" onClick={doClear}>清空全部数据</button>
        </div>
      </section>
      {msg && <p className="small">{msg}</p>}
    </div>
  );
}
