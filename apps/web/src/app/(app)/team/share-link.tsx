'use client';

import { useState } from 'react';

export function ShareLink({ url }: { url: string }) {
  const [copied, setCopied] = useState(false);

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div className="flex flex-col gap-2 sm:flex-row">
      <input
        readOnly
        value={url}
        aria-label="Lien d’inscription publique"
        className="input flex-1 font-mono text-xs"
        onFocus={(event) => event.currentTarget.select()}
      />
      <button type="button" onClick={copy} className="btn btn-ghost shrink-0">
        {copied ? 'Lien copié' : 'Copier le lien'}
      </button>
    </div>
  );
}
