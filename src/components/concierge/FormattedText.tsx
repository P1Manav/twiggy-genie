"use client";

import { memo } from "react";

/**
 * Safe inline markdown renderer (bold **text** and inline `code` — zero dangerouslySetInnerHTML).
 */
export const FormattedText = memo(function FormattedText({ text }: { text: string }) {
  const lines = text.split("\n");
  return (
    <div className="space-y-1.5">
      {lines.map((line, li) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={li} className="h-1" />;
        const isBullet = /^[-*]\s+/.test(trimmed);
        const body = isBullet ? trimmed.replace(/^[-*]\s+/, "") : line;
        const parts = body.split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
        const nodes = parts.map((p, pi) => {
          if (p.startsWith("**") && p.endsWith("**")) {
            return (
              <strong key={pi} className="font-semibold text-fg">
                {p.slice(2, -2)}
              </strong>
            );
          }
          if (p.startsWith("`") && p.endsWith("`")) {
            return (
              <code
                key={pi}
                className="recessed-well rounded px-1.5 py-0.5 font-mono text-[13px] text-saffron"
              >
                {p.slice(1, -1)}
              </code>
            );
          }
          return <span key={pi}>{p}</span>;
        });

        if (isBullet) {
          return (
            <div key={li} className="flex gap-2.5 pl-1">
              <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-saffron shadow-[0_0_6px_rgba(245,184,65,0.8)]" />
              <p className="flex-1 leading-[1.6]">{nodes}</p>
            </div>
          );
        }
        return (
          <p key={li} className="leading-[1.6]">
            {nodes}
          </p>
        );
      })}
    </div>
  );
});
