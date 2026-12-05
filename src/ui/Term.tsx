import type { ReactNode } from 'react';
import { useT } from '../i18n';

/** A word with a plain-language tooltip. `k` is a glossary id (see i18n messages). */
export function Term({ k, children }: { k: string; children?: ReactNode }) {
  const entry = useT().glossary[k];
  return (
    <span className="term" title={entry?.[1] ?? ''}>
      {children ?? entry?.[0] ?? k}
    </span>
  );
}
