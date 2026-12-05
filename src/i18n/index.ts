import { useSyncExternalStore } from 'react';
import { MESSAGES, type Messages } from './messages';

export type Lang = 'zh' | 'en';
export type { Messages };

const STORAGE_KEY = 'trademind.lang';
const listeners = new Set<() => void>();

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved === 'zh' || saved === 'en') return saved;
  } catch {
    // storage unavailable (private mode, tests): fall through
  }
  const nav = typeof navigator !== 'undefined' ? navigator.language : 'zh';
  return nav.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

let lang: Lang = typeof window !== 'undefined' ? initialLang() : 'zh';

function applyToDocument() {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = lang === 'zh' ? 'zh-CN' : 'en';
  document.title = MESSAGES[lang].docTitle;
}
applyToDocument();

export function getLang(): Lang {
  return lang;
}

export function setLang(next: Lang) {
  if (next === lang) return;
  lang = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // not persisted; still switches for this session
  }
  applyToDocument();
  listeners.forEach((l) => l());
}

/** Current messages, for non-React code (formatters, error messages). */
export function tr(): Messages {
  return MESSAGES[lang];
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Current language; re-renders the component when it changes. */
export function useLang(): Lang {
  return useSyncExternalStore(subscribe, getLang, getLang);
}

/** Messages for the current language; re-renders the component when it changes. */
export function useT(): Messages {
  return MESSAGES[useLang()];
}
