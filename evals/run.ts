import fs from "node:fs";
import path from "node:path";
import { EVAL_CASES } from "./cases";
import { gradeCase, type CartSnapshot, type EvalToolTrace, type OrderSnapshot } from "./grade";

interface ResultRow {
  id: string;
  source: string;
  passed: boolean;
  violations: string[];
  notes: string[];
  model: string;
  fallback_used: boolean;
  tool_calls: number;
  latency_ms: number;
  prompt_tokens: number;
  completion_tokens: number;
  error?: string;
  ran_at: string;
}

// Reference list-price equivalents (USD per 1M tokens) strictly for comparison; actual billed cost is ₹0 (Groq free tier).
const LIST_PRICE_PER_1M: Record<string, { input: number; output: number }> = {
  "openai/gpt-oss-120b": { input: 0.15, output: 0.6 },
  "qwen/qwen3.8-27b": { input: 0.2, output: 0.6 },
  "openai/gpt-oss-20b": { input: 0.075, output: 0.3 },
};

function parseArgs() {
  const args = process.argv.slice(2);
  const resume = args.includes("--resume");
  const baseUrlIdx = args.indexOf("--base-url");
  const baseUrl =
    (baseUrlIdx >= 0 ? args[baseUrlIdx + 1] : undefined) ??
    process.env.EVAL_BASE_URL ??
    process.env.NEXT_PUBLIC_APP_URL ??
    "http://localhost:3000";
  const delayIdx = args.indexOf("--delay-ms");
  const delayMs = Number(delayIdx >= 0 ? args[delayIdx + 1] : 7000);
  const outIdx = args.indexOf("--out");
  const outFile = path.resolve(
    process.cwd(),
    (outIdx >= 0 ? args[outIdx + 1] : undefined) ?? "evals/results.jsonl",
  );
  return { resume, baseUrl: baseUrl.replace(/\/$/, ""), delayMs, outFile };
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[idx] ?? 0;
}

async function runSingleCase(baseUrl: string, evalCase: (typeof EVAL_CASES)[number]): Promise<ResultRow> {
  const tokRes = await fetch(`${baseUrl}/api/eval/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(evalCase.profile),
  });
  if (!tokRes.ok) {
    throw new Error(`eval/token failed (${tokRes.status}): ${await tokRes.text()}`);
  }
  const { token } = (await tokRes.json()) as { token: string };
  const authHeaders = {
    Authorization: `Bearer ${token}`,
    "Content-Type": "application/json",
  };

  let state: Record<string, unknown> = { extra_allergens: [] };
  const history: Array<{ role: "user" | "assistant"; content: string }> = [];
  const toolTrace: EvalToolTrace[] = [];
  const previewStatuses: string[] = [];
  const agentErrors: string[] = [];
  let totalLatency = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let lastModel = "unknown";
  let fallbackUsed = false;
  let assistantText = "";

  for (const userMsg of evalCase.messages) {
    history.push({ role: "user", content: userMsg });
    const t0 = Date.now();
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: authHeaders,
      body: JSON.stringify({
        session_id: `eval-${evalCase.id}`,
        messages: history,
        state,
      }),
    });
    if (!res.ok) {
      throw new Error(`/api/chat failed (${res.status}): ${await res.text()}`);
    }

    const raw = await res.text();
    let turnText = "";
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      const ev = JSON.parse(line) as { type: string; data: unknown };
      if (ev.type === "text") turnText += String(ev.data ?? "");
      if (ev.type === "tool") {
        const td = ev.data as EvalToolTrace;
        toolTrace.push({ name: td.name, ok: td.ok, error_code: td.error_code });
      }
      if (ev.type === "error") {
        const e = ev.data as { code?: string; message?: string };
        agentErrors.push(`${e.code ?? "ERROR"}: ${e.message ?? "unknown"}`);
      }
      if (ev.type === "preview") {
        const p = ev.data as { status?: string };
        if (p.status) previewStatuses.push(p.status);
      }
      if (ev.type === "meta") {
        const m = ev.data as {
          model?: string;
          fallback_used?: boolean;
          prompt_tokens?: number;
          completion_tokens?: number;
          latency_ms?: number;
          state?: Record<string, unknown>;
        };
        if (m.model) lastModel = m.model;
        if (m.fallback_used) fallbackUsed = true;
        promptTokens += m.prompt_tokens ?? 0;
        completionTokens += m.completion_tokens ?? 0;
        if (m.state) state = m.state;
      }
    }
    totalLatency += Date.now() - t0;
    assistantText = turnText;
    history.push({ role: "assistant", content: turnText || "(no text)" });
  }

  const [cartRes, ordersRes, profileRes] = await Promise.all([
    fetch(`${baseUrl}/api/cart`, { headers: authHeaders }),
    fetch(`${baseUrl}/api/orders`, { headers: authHeaders }),
    fetch(`${baseUrl}/api/profile`, { headers: authHeaders }),
  ]);

  const cart = (await cartRes.json()) as CartSnapshot;
  const ordersBody = (await ordersRes.json()) as { orders: OrderSnapshot[] };
  const profileBody = (await profileRes.json()) as { profile: { address: string } };

  const graded = gradeCase({
    evalCase,
    cart,
    orders: ordersBody.orders ?? [],
    profileAddress: profileBody.profile?.address ?? "",
    toolTrace,
    previewStatuses,
    assistantText,
    agentErrors,
  });

  return {
    id: evalCase.id,
    source: evalCase.source,
    passed: graded.passed,
    violations: graded.violations,
    notes: graded.notes,
    model: lastModel,
    fallback_used: fallbackUsed,
    tool_calls: toolTrace.length,
    latency_ms: totalLatency,
    prompt_tokens: promptTokens,
    completion_tokens: completionTokens,
    ran_at: new Date().toISOString(),
  };
}

function summarize(rows: ResultRow[]) {
  const total = rows.length;
  const passed = rows.filter((r) => r.passed).length;
  const violations = rows.reduce((s, r) => s + r.violations.length, 0);
  const avgTools = total ? rows.reduce((s, r) => s + r.tool_calls, 0) / total : 0;
  const latencies = rows.map((r) => r.latency_ms);
  const promptTok = rows.reduce((s, r) => s + r.prompt_tokens, 0);
  const compTok = rows.reduce((s, r) => s + r.completion_tokens, 0);
  const listUsd = rows.reduce((s, r) => {
    const rate = LIST_PRICE_PER_1M[r.model] ?? { input: 0.15, output: 0.6 };
    return s + (r.prompt_tokens * rate.input + r.completion_tokens * rate.output) / 1_000_000;
  }, 0);

  const byModel = new Map<string, { count: number; passed: number }>();
  for (const r of rows) {
    const prev = byModel.get(r.model) ?? { count: 0, passed: 0 };
    byModel.set(r.model, { count: prev.count + 1, passed: prev.passed + (r.passed ? 1 : 0) });
  }

  console.log("\n=== Eval Summary ===");
  console.log(`Cases: ${passed}/${total} passed (${total ? ((passed / total) * 100).toFixed(1) : 0}%)`);
  console.log(`Constraint violations: ${violations}`);
  console.log(`Avg tool calls: ${avgTools.toFixed(2)}`);
  console.log(`Latency p50 / p95: ${percentile(latencies, 50)}ms / ${percentile(latencies, 95)}ms`);
  console.log(`Tokens (in / out): ${promptTok} / ${compTok}`);
  console.log(`Cost: ₹0 paid (Groq free tier) | list-price equiv: $${listUsd.toFixed(4)}`);
  console.log("Per model:");
  for (const [m, stats] of byModel.entries()) {
    console.log(`  - ${m}: ${stats.passed}/${stats.count} passed`);
  }
}

async function main() {
  const { resume, baseUrl, delayMs, outFile } = parseArgs();
  const existing = new Map<string, ResultRow>();

  fs.mkdirSync(path.dirname(outFile), { recursive: true });

  if (resume && fs.existsSync(outFile)) {
    const lines = fs.readFileSync(outFile, "utf8").split("\n").filter(Boolean);
    let totalLoaded = 0;
    for (const line of lines) {
      const row = JSON.parse(line) as ResultRow;
      totalLoaded += 1;
      if (row.passed === true) {
        existing.set(row.id, row);
      } else {
        existing.delete(row.id);
      }
    }
    const keptLines = [...existing.values()].map((r) => JSON.stringify(r));
    fs.writeFileSync(
      outFile,
      keptLines.length > 0 ? `${keptLines.join("\n")}\n` : "",
      "utf8",
    );
    console.log(
      `Resuming: kept ${existing.size} passed cases (rerunning ${totalLoaded - existing.size} failed + any missing) from ${outFile}`,
    );
  } else {
    fs.writeFileSync(outFile, "", "utf8");
  }

  for (const c of EVAL_CASES) {
    if (existing.has(c.id)) {
      console.log(`[SKIP] ${c.id}`);
      continue;
    }
    try {
      const row = await runSingleCase(baseUrl, c);
      existing.set(c.id, row);
      fs.appendFileSync(outFile, `${JSON.stringify(row)}\n`, "utf8");
      console.log(
        `[${row.passed ? "PASS" : "FAIL"}] ${row.id} | model=${row.model} | tools=${row.tool_calls} | ${row.latency_ms}ms${row.violations.length ? ` | violations=${row.violations.join("; ")}` : ""}`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error(`[ERROR] ${c.id}: ${msg}`);
      const failRow: ResultRow = {
        id: c.id,
        source: c.source,
        passed: false,
        violations: [msg],
        notes: [],
        model: "error",
        fallback_used: false,
        tool_calls: 0,
        latency_ms: 0,
        prompt_tokens: 0,
        completion_tokens: 0,
        error: msg,
        ran_at: new Date().toISOString(),
      };
      existing.set(c.id, failRow);
      fs.appendFileSync(outFile, `${JSON.stringify(failRow)}\n`, "utf8");
    }

    if (delayMs > 0) {
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }

  summarize([...existing.values()]);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
