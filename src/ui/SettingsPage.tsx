import { useState } from 'react';
import type { Settings } from '../db/db';
import { clearAll, exportAll, importAll } from '../db/repo';
import { fetchAlpacaMinuteBars } from '../market/alpaca';
import { useApp } from './App';

function lastWeekday(): string {
  const d = new Date(Date.now() - 86_400_000);
  while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}

export function SettingsPage() {
  const { settings, updateSettings, reload } = useApp();
  const [draft, setDraft] = useState<Settings>(settings);
  const [msg, setMsg] = useState<string | null>(null);
  const [apiStatus, setApiStatus] = useState<string | null>(null);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setDraft({ ...draft, [k]: v });

  async function save() {
    await updateSettings(draft);
    setMsg('已保存');
  }

  async function testApi() {
    setApiStatus('测试中…');
    try {
      const date = lastWeekday();
      const bars = await fetchAlpacaMinuteBars('SPY', date);
      setApiStatus(bars.length ? `✅ 连接正常：${date} 拉到 SPY ${bars.length} 根 1 分钟 K 线` : `⚠️ 连接正常，但 ${date} 没有数据（可能是假日）`);
    } catch (e) {
      setApiStatus(`❌ ${(e as Error).message}`);
    }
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

      <section className="card">
        <h2>行情（Alpaca）</h2>
        <p className="muted small">
          API key 写在项目根目录的 <code>.env.local</code>（参考 <code>.env.example</code>），只由本地开发服务器读取，不会出现在网页里。修改后需重启 <code>npm run dev</code>。
        </p>
        <button onClick={testApi}>测试连接</button>
        {apiStatus && <p className="small">{apiStatus}</p>}
      </section>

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
