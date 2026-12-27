import { Readable } from "node:stream";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CoreError } from "@/core/errors";

const mocks = vi.hoisted(() => ({
  requireRequestUser: vi.fn(),
  enforceRateLimit: vi.fn(),
  setMetadata: vi.fn(),
  toStream: vi.fn(),
  close: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requireRequestUser: mocks.requireRequestUser,
}));

vi.mock("@/db", () => ({
  getDb: () => ({}),
}));

vi.mock("@/core", async () => {
  const actual = await vi.importActual<typeof import("@/core")>("@/core");
  return {
    ...actual,
    enforceRateLimit: mocks.enforceRateLimit,
  };
});

vi.mock("msedge-tts", () => ({
  OUTPUT_FORMAT: {
    AUDIO_24KHZ_48KBITRATE_MONO_MP3: "audio-24khz-48kbitrate-mono-mp3",
  },
  MsEdgeTTS: class MockMsEdgeTTS {
    setMetadata = mocks.setMetadata;
    toStream = mocks.toStream;
    close = mocks.close;
  },
}));

import { POST, cleanTextForSpeech, escapeXml } from "@/app/api/tts/route";

describe("POST /api/tts (Swara hi-IN-SwaraNeural)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.requireRequestUser.mockResolvedValue({ userId: "user-1" });
    mocks.enforceRateLimit.mockResolvedValue(undefined);
    mocks.setMetadata.mockResolvedValue(undefined);
    mocks.toStream.mockReturnValue({
      audioStream: Readable.from([Buffer.from([0x49, 0x44, 0x33, 0x01])]),
      metadataStream: null,
    });
  });

  it("cleans markdown, hyphens, underscores, and rupee formatting and escapes XML safely", () => {
    expect(
      cleanTextForSpeech("**Mysore Masala Dosa** (`D2114`) - ₹272\n- No peanuts"),
    ).toBe("Mysore Masala Dosa (D2114) - 272 rupees No peanuts");
    expect(
      cleanTextForSpeech("It's peanut-free, gluten-free, nut-and-dairy-free, Jain-friendly, no tree_nut."),
    ).toBe("It's peanut free, gluten free, nut and dairy free, Jain friendly, no tree nut.");
    expect(
      cleanTextForSpeech("peanut\u2011free, gluten\u2010free, dairy\u2013free, ready in 19\u202fminutes."),
    ).toBe("peanut free, gluten free, dairy free, ready in 19 minutes.");
    expect(escapeXml(`A & B <tag> "hi" 'yo'`)).toBe(
      "A &amp; B &lt;tag&gt; &quot;hi&quot; &apos;yo&apos;",
    );
  });

  it("returns 401 when unauthenticated", async () => {
    mocks.requireRequestUser.mockRejectedValueOnce(
      new CoreError("UNAUTHORIZED", "Sign in required."),
    );
    const res = await POST(
      new Request("http://localhost/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "Hello" }),
      }),
    );
    expect(res.status).toBe(401);
  });

  it("returns 400 on invalid or empty text", async () => {
    const res = await POST(
      new Request("http://localhost/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "   " }),
      }),
    );
    expect(res.status).toBe(400);
  });

  it("synthesizes Swara MP3 audio and closes the client", async () => {
    const res = await POST(
      new Request("http://localhost/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "**Swara** & ₹272" }),
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("audio/mpeg");
    expect(res.headers.get("X-TTS-Voice")).toBe("hi-IN-SwaraNeural");
    expect(mocks.setMetadata).toHaveBeenCalledWith(
      "hi-IN-SwaraNeural",
      "audio-24khz-48kbitrate-mono-mp3",
    );
    expect(mocks.toStream).toHaveBeenCalledWith("Swara &amp; 272 rupees");
    expect(mocks.close).toHaveBeenCalledTimes(1);
    const buf = new Uint8Array(await res.arrayBuffer());
    expect(buf.length).toBe(4);
  });

  it("returns 502 TTS_UNAVAILABLE and still closes on upstream error", async () => {
    mocks.toStream.mockImplementationOnce(() => {
      throw new Error("ws down");
    });
    const res = await POST(
      new Request("http://localhost/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: "Hello Swara" }),
      }),
    );
    expect(res.status).toBe(502);
    const json = await res.json();
    expect(json.error?.code).toBe("TTS_UNAVAILABLE");
    expect(mocks.close).toHaveBeenCalledTimes(1);
  });
});
