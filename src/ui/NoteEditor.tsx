import { useEffect, useRef, useState } from 'react';
import { EMOTION_TAGS } from '../engine/stats';
import { useApp } from './App';

/**
 * One-line note and emotion tags for a trade. Tags save on tap; the note saves
 * when the field loses focus or after a short pause in typing.
 */
export function NoteEditor({ tradeId }: { tradeId: string }) {
  const { notes, saveNote } = useApp();
  const saved = notes.get(tradeId);
  const [text, setText] = useState(saved?.note ?? '');
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
  const timer = useRef<number | undefined>(undefined);
  const tags = saved?.tags ?? [];

  // Switching to another trade: show its note, drop any pending save timer.
  useEffect(() => {
    window.clearTimeout(timer.current);
    setText(notes.get(tradeId)?.note ?? '');
    setStatus('idle');
    // Only when the trade changes; later note updates come from this editor itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tradeId]);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function persist(nextText: string, nextTags: string[]) {
    window.clearTimeout(timer.current);
    if (nextText.trim() === (saved?.note ?? '') && sameTags(nextTags, tags)) return;
    setStatus('saving');
    await saveNote(tradeId, nextText, nextTags);
    setStatus('saved');
  }

  function toggle(tag: string) {
    const next = tags.includes(tag) ? tags.filter((t) => t !== tag) : [...tags, tag];
    persist(text, next);
  }

  return (
    <div className="note-editor" onClick={(e) => e.stopPropagation()}>
      <div className="note-tags" role="group" aria-label="情绪标签">
        {EMOTION_TAGS.map((tag) => (
          <button
            key={tag}
            type="button"
            className={`tag-chip ${tags.includes(tag) ? 'on' : ''}`}
            aria-pressed={tags.includes(tag)}
            onClick={() => toggle(tag)}
          >
            {tag}
          </button>
        ))}
      </div>
      <label className="note-field">
        <span className="sr-only">这笔交易的笔记</span>
        <input
          type="text"
          value={text}
          maxLength={200}
          placeholder="一句话笔记：为什么进场？做对 / 做错了什么？"
          enterKeyHint="done"
          onChange={(e) => {
            const v = e.target.value;
            setText(v);
            setStatus('idle');
            window.clearTimeout(timer.current);
            timer.current = window.setTimeout(() => persist(v, tags), 800);
          }}
          onBlur={() => persist(text, tags)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
          }}
        />
      </label>
      <span className="note-status muted small" aria-live="polite">
        {status === 'saving' ? '保存中…' : status === 'saved' ? '已保存' : ''}
      </span>
    </div>
  );
}

function sameTags(a: string[], b: string[]) {
  return a.length === b.length && a.every((t) => b.includes(t));
}
