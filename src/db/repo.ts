import type { ParseResult } from '../core/types';
import { WEBULL_PARSER_VERSION } from '../parsers/webull';
import { clearAlpacaCredentials } from '../market/credentials';
import { db, type ImportBatch, type TradeNote } from './db';
import { tr } from '../i18n';

/** Write a parsed file. Fills already stored (same id) are skipped. */
export async function commitImport(result: ParseResult, batchId: string, fileName: string): Promise<ImportBatch> {
  return db.transaction('rw', db.batches, db.rawRows, db.fills, async () => {
    const ids = result.fills.map((f) => f.id);
    const existing = new Set((await db.fills.bulkGet(ids)).filter(Boolean).map((f) => f!.id));
    const fresh = result.fills.filter((f) => !existing.has(f.id));
    const times = result.fills.map((f) => f.time);
    const batch: ImportBatch = {
      id: batchId,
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

export async function exportAll(): Promise<string> {
  const [batches, fills, settings, notes] = await Promise.all([
    db.batches.toArray(),
    db.fills.toArray(),
    db.settings.toArray(),
    db.notes.toArray(),
  ]);
  return JSON.stringify(
    { format: 'trademind-export', version: 2, exportedAt: new Date().toISOString(), batches, fills, settings, notes },
    null,
    2,
  );
}

export async function importAll(json: string): Promise<number> {
  const data = JSON.parse(json);
  // Version 1 backups predate notes; they still import.
  if (data?.format !== 'trademind-export' || ![1, 2].includes(data.version)) throw new Error(tr().errors.notBackup);
  await db.transaction('rw', [db.batches, db.fills, db.settings, db.notes], async () => {
    await db.batches.bulkPut(data.batches ?? []);
    await db.fills.bulkPut(data.fills ?? []);
    await db.settings.bulkPut(data.settings ?? []);
    await db.notes.bulkPut(data.notes ?? []);
  });
  return (data.fills ?? []).length;
}

export async function clearAll(): Promise<void> {
  await db.transaction('rw', [db.batches, db.rawRows, db.fills, db.candles, db.settings, db.secrets, db.settlements, db.notes, db.ratios], async () => {
    await Promise.all([
      db.batches.clear(),
      db.rawRows.clear(),
      db.fills.clear(),
      db.candles.clear(),
      db.settings.clear(),
      db.secrets.clear(),
      db.settlements.clear(),
      db.notes.clear(),
      db.ratios.clear(),
    ]);
  });
  await clearAlpacaCredentials();
}
