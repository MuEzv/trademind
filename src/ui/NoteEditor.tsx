import { useEffect, useRef, useState } from 'react';
import { EMOTION_TAGS, FLOW_TAGS, withFlowTag } from '../engine/stats';
import { useApp } from './App';
import { useT } from '../i18n';
import { tagLabel } from './format';

/**
 * One-line note, emotion tags and a flow tag (with / against / didn't check the options flow,
 * at most one) for a trade. Tags save on tap; the note saves
 * when the field loses focus or after a short pause in typing.
 */
export function NoteEditor({ tradeId }: { tradeId: string }) {
  const { notes, saveNote } = useApp();
  const t = useT();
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

  // Flow tags are exclusive: picking one replaces the other, tapping the current one clears it.
  function pickFlow(tag: string) {
    persist(text, withFlowTag(tags, tags.includes(tag) ? null : tag));
  }

  return (
    <div className="note-editor" onClick={(e) => e.stopPropagation()}>
      <div className="note-tags" role="group" aria-label={t.notes.group}>
        {EMOTION_TAGS.map((tag) => (
          <button
            key={tag}
            type="button"
            className={`tag-chip ${tags.includes(tag) ? 'on' : ''}`}
            aria-pressed={tags.includes(tag)}
            onClick={() => toggle(tag)}
          >
            {tagLabel(tag)}
          </button>
        ))}
      </div>
      <div className="note-tags" role="group" aria-label={t.notes.flowGroup}>
        <span className="note-tags-label muted small" title={t.notes.flowHint}>
          {t.notes.flowGroup}
        </span>
        {FLOW_TAGS.map((tag) => (
          <button
            key={tag}
            type="button"
            className={`tag-chip ${tags.includes(tag) ? 'on' : ''}`}
            aria-pressed={tags.includes(tag)}
            onClick={() => pickFlow(tag)}
          >
            {tagLabel(tag)}
          </button>
        ))}
      </div>
      <label className="note-field">
        <span className="sr-only">{t.notes.fieldLabel}</span>
        <input
          type="text"
          value={text}
          maxLength={200}
          placeholder={t.notes.placeholder}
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
        {status === 'saving' ? t.common.saving : status === 'saved' ? t.common.saved : ''}
      </span>
    </div>
  );
}

function sameTags(a: string[], b: string[]) {
  return a.length === b.length && a.every((t) => b.includes(t));
}
