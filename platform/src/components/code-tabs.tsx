'use client';

import { useState } from 'react';

export type CodeTab = { label: string; code: string };

export function CodeTabs({ tabs }: { tabs: CodeTab[] }) {
  const [active, setActive] = useState(0);
  const tab = tabs[Math.min(active, tabs.length - 1)];
  return (
    <div className="glass overflow-hidden rounded-2xl text-left">
      <div className="flex flex-wrap items-center gap-1 border-b border-black/5 px-2 py-1.5 dark:border-white/10">
        {tabs.map((t, i) => (
          <button
            key={t.label}
            type="button"
            onClick={() => setActive(i)}
            className={`rounded-lg px-3 py-1 text-xs font-medium transition-colors ${
              i === active
                ? 'bg-leaf/15 text-leaf-deep dark:text-leaf'
                : 'text-body-soft hover:bg-black/5 dark:hover:bg-white/5'
            }`}
          >
            {t.label}
          </button>
        ))}
        <button
          type="button"
          className="text-body-soft ml-auto rounded-lg px-2 py-1 text-xs transition-colors hover:text-leaf"
          onClick={() => void navigator.clipboard.writeText(tab.code).catch(() => undefined)}
        >
          Copy
        </button>
      </div>
      <pre className="overflow-x-auto p-4 text-[0.8rem] leading-relaxed"><code>{tab.code}</code></pre>
    </div>
  );
}
