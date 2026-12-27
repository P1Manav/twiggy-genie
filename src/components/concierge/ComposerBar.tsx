"use client";

import { memo, useEffect, useRef } from "react";
import {
  ArrowUp,
  Command,
  Compass,
  History,
  Mic,
  MicOff,
  ShieldCheck,
  Square,
  UtensilsCrossed,
  Volume2,
  VolumeX,
} from "lucide-react";

interface ComposerBarProps {
  input: string;
  onInputChange: (val: string) => void;
  onSubmit: () => void;
  busy: boolean;
  onStop: () => void;
  speechSupported: boolean;
  listening: boolean;
  onToggleVoice: () => void;
  ttsSupported?: boolean;
  speakReplies?: boolean;
  onToggleSpeak?: () => void;
  onRepeatUsual: () => void;
  onOpenExplorer?: () => void;
  onOpenComboBuilder?: () => void;
  onOpenCommandPalette?: () => void;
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
  ttsSupported,
  speakReplies,
  onToggleSpeak,
  onRepeatUsual,
  onOpenExplorer,
  onOpenComboBuilder,
  onOpenCommandPalette,
}: ComposerBarProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [input]);

  const hasQuickActions = Boolean(
    onOpenExplorer || onOpenComboBuilder || onOpenCommandPalette,
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
      className="border-t border-border bg-[#120c0a]/65 p-3 sm:p-4"
    >
      {hasQuickActions ? (
        <div className="mb-2 flex flex-wrap items-center gap-1.5 px-0.5">
          {onOpenExplorer ? (
            <button
              type="button"
              disabled={busy}
              onClick={onOpenExplorer}
              className="recessed-well inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-medium text-fg-secondary transition-colors hover:border-border-strong hover:text-fg disabled:opacity-50"
            >
              <Compass className="h-3 w-3 text-saffron" strokeWidth={1.8} />
              Explore kitchens
            </button>
          ) : null}
          {onOpenComboBuilder ? (
            <button
              type="button"
              disabled={busy}
              onClick={onOpenComboBuilder}
              className="recessed-well inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-medium text-fg-secondary transition-colors hover:border-border-strong hover:text-fg disabled:opacity-50"
            >
              <UtensilsCrossed className="h-3 w-3 text-flame" strokeWidth={1.8} />
              Build combo
            </button>
          ) : null}
          {onOpenCommandPalette ? (
            <button
              type="button"
              onClick={onOpenCommandPalette}
              className="recessed-well ml-auto inline-flex h-7 items-center gap-1 rounded-lg px-2 font-mono text-[11px] text-fg-muted transition-colors hover:border-border-strong hover:text-fg"
              aria-label="Open command palette"
            >
              <Command className="h-3 w-3" strokeWidth={1.8} />
              <span>Ctrl/Cmd+K</span>
            </button>
          ) : null}
        </div>
      ) : null}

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
          placeholder="Ask in English or Hinglish"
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
        {ttsSupported && onToggleSpeak && (
          <button
            type="button"
            onClick={onToggleSpeak}
            aria-label={speakReplies ? "Mute spoken replies" : "Speak assistant replies"}
            aria-pressed={Boolean(speakReplies)}
            title={speakReplies ? "Voice replies on" : "Voice replies off"}
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition-colors ${
              speakReplies
                ? "ember-btn text-white"
                : "text-fg-secondary hover:bg-surface-2 hover:text-fg"
            }`}
          >
            {speakReplies ? (
              <Volume2 className="h-4 w-4" strokeWidth={1.9} />
            ) : (
              <VolumeX className="h-4 w-4" strokeWidth={1.9} />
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
              <span className="h-2 w-2 rounded-full bg-flame" />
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
