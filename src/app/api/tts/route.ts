import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { NextResponse } from "next/server";
import { z } from "zod";
import { enforceRateLimit } from "@/core";
import { getDb } from "@/db";
import { requireRequestUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const SWARA_VOICE = "hi-IN-SwaraNeural";
const MAX_SYNTH_TIMEOUT_MS = 10_000;

const ttsSchema = z.object({
  text: z.string().trim().min(1).max(1200),
});

export function cleanTextForSpeech(raw: string): string {
  let cleaned = raw
    // Normalize Unicode non-breaking / narrow spaces and zero-width chars
    .replace(/[\u00A0\u2007\u202F]/g, " ")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    // Normalize all Unicode hyphens/dashes/minus signs (e.g. U+2011 in "peanut‑free")
    .replace(/[\u2010-\u2015\u2212\uFE58\uFE63\uFF0D]/g, "-")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/^[-•*]\s+/gm, "")
    .replace(/₹\s*([\d,]+)/g, "$1 rupees");

  // Turn letter-hyphen/underscore-letter (e.g. "peanut-free", "peanut‑free", "tree_nut")
  // into spaces so hi-IN-SwaraNeural speaks the words naturally instead of spelling letters.
  let prev: string;
  do {
    prev = cleaned;
    cleaned = cleaned.replace(/([a-zA-Z])[-_]+([a-zA-Z])/g, "$1 $2");
  } while (cleaned !== prev);

  return cleaned.replace(/\s+/g, " ").trim();
}

export function escapeXml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export async function POST(req: Request) {
  let user;
  try {
    user = await requireRequestUser(req);
  } catch (err) {
    return jsonError(err);
  }

  try {
    const db = getDb();
    const limitPerMin = Number(process.env.TTS_RATE_LIMIT_PER_MIN ?? 30);
    await enforceRateLimit(db, {
      key: `tts:${user.userId}`,
      limit: Number.isFinite(limitPerMin) && limitPerMin > 0 ? limitPerMin : 30,
      windowSeconds: 60,
    });
  } catch (err) {
    return jsonError(err);
  }

  const rawBody = await req.json().catch(() => null);
  const parsed = ttsSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Invalid TTS payload.",
          details: parsed.error.flatten(),
        },
      },
      { status: 400 },
    );
  }

  const spoken = cleanTextForSpeech(parsed.data.text);
  if (!spoken) {
    return NextResponse.json(
      {
        error: {
          code: "VALIDATION_ERROR",
          message: "Text contains no speakable content.",
        },
      },
      { status: 400 },
    );
  }

  const tts = new MsEdgeTTS({
    connectionTimeoutMs: 6000,
    synthesisTimeoutMs: MAX_SYNTH_TIMEOUT_MS,
  });

  try {
    await tts.setMetadata(
      SWARA_VOICE,
      OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3,
    );
    const { audioStream } = tts.toStream(escapeXml(spoken));

    const chunks: Buffer[] = [];
    for await (const chunk of audioStream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }

    const audio = Buffer.concat(chunks);
    if (audio.length === 0) {
      throw new Error("Empty TTS audio stream.");
    }

    return new Response(new Uint8Array(audio), {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "no-store",
        "X-TTS-Voice": SWARA_VOICE,
      },
    });
  } catch {
    return NextResponse.json(
      {
        error: {
          code: "TTS_UNAVAILABLE",
          message: "Neural voice synthesis unavailable; fall back to browser voice.",
        },
      },
      { status: 502 },
    );
  } finally {
    tts.close();
  }
}
