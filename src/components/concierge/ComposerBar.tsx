"use client";

import { memo, useEffect, useRef } from "react";
import { ArrowUp, History, Mic, MicOff, ShieldCheck, Square } from "lucide-react";

interface ComposerBarProps {
  input: string;
  onInputChange: (val: string) => void;
  onSubmit: () => void;
  busy: boolean;
  onStop: () => void;
  speechSupported: boolean;
  listening: boolean;
  onToggleVoice: () => void;
  onRepeatUsual: () => void;
}

export const ComposerBar = memo(function ComposerBar({
  input,
  onInputChange,
  onSubmit,
  busy,
  onStop,
  speechSupported,
  listening,
  onToggleVoice,
  onRepeatUsual,
}: ComposerBarProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [input]);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      className="border-t border-border bg-[#120c0a]/65 p-3 sm:p-4"
    >
      <div className="recessed-well flex items-end gap-2 rounded-2xl p-2 focus-within:border-flame">
        <textarea
          ref={textareaRef}
          rows={1}
          value={input}
          onChange={(e) => onInputChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              onSubmit();
            }
          }}
          disabled={busy}
          aria-label="Message Twiggy Genie"
          placeholder="Ask Genie in English or Hinglish..."
          className="max-h-32 flex-1 resize-none overflow-y-auto bg-transparent px-2.5 py-2 text-[15px] text-fg placeholder:text-fg-muted focus:outline-none disabled:opacity-60"
        />
        {speechSupported && (
          <button
            type="button"
            onClick={onToggleVoice}
            aria-label={listening ? "Stop voice input" : "Start voice input"}
            aria-pressed={listening}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors ${
              listening
                ? "ember-btn text-white"
                : "text-fg-secondary hover:bg-surface-2 hover:text-fg"
            }`}
          >
            {listening ? (
              <MicOff className="h-4 w-4" strokeWidth={1.9} />
            ) : (
              <Mic className="h-4 w-4" strokeWidth={1.9} />
            )}
          </button>
        )}
        {busy ? (
          <button
            type="button"
            onClick={onStop}
            aria-label="Stop response"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface-3 text-fg transition-colors hover:bg-danger hover:text-white"
          >
            <Square className="h-3.5 w-3.5 fill-current" />
          </button>
        ) : (
          <button
            type="submit"
            disabled={!input.trim()}
            aria-label="Send message"
            className="ember-btn flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-white disabled:opacity-40"
          >
            <ArrowUp className="h-4 w-4" strokeWidth={2.2} />
          </button>
        )}
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 px-1.5 text-[12px] text-fg-muted">
        <span className="inline-flex items-center gap-1.5" role={listening ? "status" : undefined} aria-live={listening ? "polite" : undefined}>
          {listening ? (
            <>
              <span className="h-2 w-2 animate-pulse rounded-full bg-flame motion-reduce:animate-none" />
              <span className="font-medium text-saffron">Listening for voice input...</span>
            </>
          ) : (
            <>
              <ShieldCheck className="h-3.5 w-3.5 text-ok" strokeWidth={2} />
              <span>Guardrails enforced in server code</span>
            </>
          )}
        </span>
        <button
          type="button"
          disabled={busy}
          onClick={onRepeatUsual}
          className="inline-flex items-center gap-1.5 font-medium text-fg-secondary transition-colors hover:text-fg disabled:opacity-50"
        >
          <History className="h-3.5 w-3.5" strokeWidth={1.8} />
          Repeat usual
        </button>
      </div>
    </form>
  );
});
