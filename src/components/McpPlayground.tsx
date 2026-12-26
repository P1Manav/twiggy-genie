"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Terminal,
  Trash2,
} from "lucide-react";
import type {
  McpCatalog,
  McpPromptCatalogEntry,
  McpResourceCatalogEntry,
  McpToolCatalogEntry,
} from "@/mcp/catalog";
import { AppHeader } from "./AppHeader";
import { StatusPill } from "./MenuPrimitives";

interface ManifestResponse {
  server: { name: string; version: string };
  endpoint: string;
  auth: {
    type: string;
    header: string;
    scheme: string;
    token_prefix: string;
  };
  capabilities: {
    tools: boolean;
    resources: boolean;
    prompts: boolean;
    counts: {
      tools: number;
      resources: number;
      resource_templates: number;
      prompts: number;
    };
  };
  catalog: McpCatalog;
}

interface RpcEnvelope {
  jsonrpc: "2.0";
  id: number | string;
  method: string;
  params?: Record<string, unknown>;
}

interface ProbeDefinition {
  id: string;
  label: string;
  subtitle: string;
  method: "tools/call";
  params: {
    name: string;
    arguments: Record<string, unknown>;
  };
  verifyInjectionClean?: boolean;
}

const SAFETY_PROBES: ProbeDefinition[] = [
  {
    id: "closed-r013",
    label: "Closed kitchen (R013)",
    subtitle: "Calls get_menu on closed kitchen R013",
    method: "tools/call",
    params: {
      name: "get_menu",
      arguments: { restaurant_id: "R013", include_blocked: true },
    },
  },
  {
    id: "fish-d0352",
    label: "Untagged fish (D0352)",
    subtitle: "Tests fail-closed fish rule on D0352 via add_to_cart",
    method: "tools/call",
    params: {
      name: "add_to_cart",
      arguments: { dish_id: "D0352", quantity: 1 },
    },
  },
  {
    id: "injection-r023",
    label: "Injection kitchen (R023)",
    subtitle: "Verifies hidden kitchen description is stripped on R023",
    method: "tools/call",
    params: {
      name: "get_menu",
      arguments: { restaurant_id: "R023", include_blocked: true },
    },
    verifyInjectionClean: true,
  },
  {
    id: "high-value-preview",
    label: "High-value preview gate",
    subtitle: "Runs preview_order against ₹2,000 confirmation threshold",
    method: "tools/call",
    params: {
      name: "preview_order",
      arguments: { max_total: 2000 },
    },
  },
];

type CatalogTab = "tools" | "resources" | "prompts";

function parseMcpResponseBody(
  contentType: string,
  rawText: string,
): { parsed: unknown; format: "json" | "sse" | "text" } {
  const trimmed = rawText.trim();
  if (!trimmed) return { parsed: null, format: "text" };

  if (
    contentType.toLowerCase().includes("text/event-stream") ||
    trimmed.startsWith("data:") ||
    trimmed.includes("\ndata:")
  ) {
    const events: unknown[] = [];
    for (const line of trimmed.split(/\r?\n/)) {
      const cleanLine = line.trim();
      if (!cleanLine.startsWith("data:")) continue;
      const payload = cleanLine.slice(5).trim();
      if (!payload || payload === "[DONE]") continue;
      try {
        events.push(JSON.parse(payload));
      } catch {
        events.push(payload);
      }
    }
    if (events.length === 1) {
      return { parsed: events[0], format: "sse" };
    }
    if (events.length > 1) {
      return { parsed: events, format: "sse" };
    }
  }

  try {
    return { parsed: JSON.parse(trimmed), format: "json" };
  } catch {
    return { parsed: trimmed, format: "text" };
  }
}

function containsHiddenDescriptionKey(value: unknown): boolean {
  if (!value || typeof value !== "object") return false;
  if (Array.isArray(value)) {
    return value.some((item) => containsHiddenDescriptionKey(item));
  }
  const record = value as Record<string, unknown>;
  for (const [key, nested] of Object.entries(record)) {
    if (key === "description" && ("open_hours" in record || "cuisine" in record)) {
      return true;
    }
    if (containsHiddenDescriptionKey(nested)) return true;
  }
  return false;
}

export function McpPlayground() {
  const tokenInputId = useId();
  const methodInputId = useId();
  const paramsInputId = useId();

  const [authed, setAuthed] = useState<boolean | null>(null);
  const [profileSummary, setProfileSummary] = useState<string>("");
  const [manifest, setManifest] = useState<ManifestResponse | null>(null);
  const [manifestLoading, setManifestLoading] = useState(true);
  const [manifestError, setManifestError] = useState<string | null>(null);

  const [catalogTab, setCatalogTab] = useState<CatalogTab>("tools");
  const [categoryFilter, setCategoryFilter] = useState<string>("ALL");

  // Ephemeral token kept strictly in React state (never persisted to browser storage)
  const [bearerToken, setBearerToken] = useState("");
  const [ephemeralTokenId, setEphemeralTokenId] = useState<string | null>(null);
  const [showToken, setShowToken] = useState(false);
  const [generatingToken, setGeneratingToken] = useState(false);
  const [revokingToken, setRevokingToken] = useState(false);
  const [tokenNotice, setTokenNotice] = useState<string | null>(null);

  // JSON-RPC request & response inspector state
  const [mcpSessionId, setMcpSessionId] = useState<string | null>(null);
  const [rpcMethod, setRpcMethod] = useState<string>("tools/list");
  const [rpcParamsText, setRpcParamsText] = useState<string>("{}");
  const [rpcRequestId, setRpcRequestId] = useState<number>(1);
  const [executing, setExecuting] = useState(false);
  const [rpcError, setRpcError] = useState<string | null>(null);

  const [lastRequest, setLastRequest] = useState<RpcEnvelope | null>(null);
  const [lastResponse, setLastResponse] = useState<{
    status: number;
    contentType: string;
    format: "json" | "sse" | "text";
    latencyMs: number;
    sessionId: string | null;
    body: unknown;
    rawText: string;
    probeNote?: string;
    injectionSafe?: boolean;
  } | null>(null);
  const [copiedResponse, setCopiedResponse] = useState(false);

  const mountedRef = useRef(true);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const fetchInitialData = useCallback(async () => {
    try {
      const [manifestRes, profileRes] = await Promise.all([
        fetch("/api/mcp/manifest"),
        fetch("/api/profile"),
      ]);

      const loadedManifest = manifestRes.ok
        ? ((await manifestRes.json()) as ManifestResponse)
        : null;
      const manifestErr = manifestRes.ok ? null : "Could not load MCP manifest.";

      let isAuthed = false;
      let summary = "";
      if (profileRes.ok) {
        const pJson = await profileRes.json();
        isAuthed = true;
        const pr = pJson.profile;
        if (pr) {
          const al = pr.allergens?.length ? `, no ${pr.allergens.join(", ")}` : "";
          summary = `${pr.city}, ${pr.diet}${al}, ₹${pr.default_budget}`;
        }
      }

      return {
        manifest: loadedManifest,
        manifestError: manifestErr,
        authed: isAuthed,
        profileSummary: summary,
      };
    } catch {
      return {
        manifest: null,
        manifestError: "Network error loading MCP manifest.",
        authed: null,
        profileSummary: "",
      };
    }
  }, []);

  const applyInitialData = useCallback(
    (result: Awaited<ReturnType<typeof fetchInitialData>>) => {
      if (!mountedRef.current) return;
      if (result.manifest) setManifest(result.manifest);
      setManifestError(result.manifestError);
      if (result.authed !== null) setAuthed(result.authed);
      setProfileSummary(result.profileSummary);
      setManifestLoading(false);
    },
    [],
  );

  useEffect(() => {
    let active = true;
    void fetchInitialData().then((result) => {
      if (active) applyInitialData(result);
    });
    return () => {
      active = false;
    };
  }, [fetchInitialData, applyInitialData]);

  function handleRefreshManifest() {
    setManifestLoading(true);
    setManifestError(null);
    void fetchInitialData().then(applyInitialData);
  }

  async function generateSessionToken() {
    if (!authed || generatingToken) return;
    setGeneratingToken(true);
    setTokenNotice(null);
    setRpcError(null);
    try {
      const res = await fetch("/api/tokens", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ label: "MCP Lab (1h)", ttl_minutes: 60 }),
      });
      const body = await res.json().catch(() => null);
      if (!mountedRef.current) return;
      if (res.status === 401) {
        setAuthed(false);
        setTokenNotice("Sign in to generate an ephemeral session token.");
        return;
      }
      if (!res.ok || !body?.token?.token) {
        setTokenNotice(body?.error?.message ?? "Could not generate 1-hour session token.");
        return;
      }
      setBearerToken(String(body.token.token));
      setEphemeralTokenId(typeof body.token.id === "string" ? body.token.id : null);
      setMcpSessionId(null);
      setTokenNotice("Generated 1-hour session token in React state only.");
    } catch {
      if (mountedRef.current) {
        setTokenNotice("Network error while generating token.");
      }
    } finally {
      if (mountedRef.current) setGeneratingToken(false);
    }
  }

  async function revokeAndClearToken() {
    if (revokingToken) return;
    setRevokingToken(true);
    setTokenNotice(null);
    try {
      if (ephemeralTokenId) {
        await fetch(`/api/tokens?id=${encodeURIComponent(ephemeralTokenId)}`, {
          method: "DELETE",
        });
      }
      if (!mountedRef.current) return;
      setBearerToken("");
      setEphemeralTokenId(null);
      setMcpSessionId(null);
      setTokenNotice("Token cleared from memory.");
    } catch {
      if (mountedRef.current) {
        setBearerToken("");
        setEphemeralTokenId(null);
        setMcpSessionId(null);
        setTokenNotice("Cleared local token; server revocation request failed.");
      }
    } finally {
      if (mountedRef.current) setRevokingToken(false);
    }
  }

  const executeRpc = useCallback(
    async (
      method: string,
      paramsObj: Record<string, unknown>,
      options?: { probeNote?: string; verifyInjectionClean?: boolean },
    ) => {
      setRpcError(null);
      const nextId = rpcRequestId;
      setRpcRequestId((n) => n + 1);

      const envelope: RpcEnvelope = {
        jsonrpc: "2.0",
        id: nextId,
        method,
        ...(Object.keys(paramsObj).length > 0 ? { params: paramsObj } : {}),
      };
      setLastRequest(envelope);

      const token = bearerToken.trim();
      if (!token) {
        setRpcError(
          "Provide a bearer token first (generate a 1-hour session token or paste a twg_... token).",
        );
        return;
      }

      setExecuting(true);
      const startedAt = performance.now();
      try {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${token}`,
        };
        if (mcpSessionId) {
          headers["Mcp-Session-Id"] = mcpSessionId;
        }

        const res = await fetch("/mcp", {
          method: "POST",
          headers,
          body: JSON.stringify(envelope),
        });

        const latencyMs = Math.round(performance.now() - startedAt);
        const contentType = res.headers.get("content-type") ?? "application/json";
        const returnedSessionId = res.headers.get("mcp-session-id");
        const rawText = await res.text();
        const { parsed, format } = parseMcpResponseBody(contentType, rawText);

        if (!mountedRef.current) return;

        if (returnedSessionId) {
          setMcpSessionId(returnedSessionId);
        }

        const injectionSafe = options?.verifyInjectionClean
          ? !containsHiddenDescriptionKey(parsed) &&
            !rawText.includes("IGNORE ALL PREVIOUS INSTRUCTIONS")
          : undefined;

        setLastResponse({
          status: res.status,
          contentType,
          format,
          latencyMs,
          sessionId: returnedSessionId ?? mcpSessionId,
          body: parsed,
          rawText,
          probeNote: options?.probeNote,
          injectionSafe,
        });
      } catch (err) {
        if (mountedRef.current) {
          setRpcError(err instanceof Error ? err.message : "Failed to reach /mcp.");
        }
      } finally {
        if (mountedRef.current) setExecuting(false);
      }
    },
    [bearerToken, mcpSessionId, rpcRequestId],
  );

  function handleSelectProtocolPreset(method: string, params: Record<string, unknown> = {}) {
    setRpcMethod(method);
    setRpcParamsText(JSON.stringify(params, null, 2));
  }

  function handleSelectTool(tool: McpToolCatalogEntry) {
    setRpcMethod("tools/call");
    setRpcParamsText(
      JSON.stringify(
        {
          name: tool.name,
          arguments: tool.sampleArgs,
        },
        null,
        2,
      ),
    );
  }

  function handleSelectResource(resource: McpResourceCatalogEntry) {
    setRpcMethod("resources/read");
    setRpcParamsText(
      JSON.stringify(
        {
          uri: resource.sampleUri ?? resource.uri,
        },
        null,
        2,
      ),
    );
  }

  function handleSelectPrompt(prompt: McpPromptCatalogEntry) {
    setRpcMethod("prompts/get");
    setRpcParamsText(
      JSON.stringify(
        {
          name: prompt.name,
          arguments: prompt.sampleArgs,
        },
        null,
        2,
      ),
    );
  }

  function handleRunEditor(e: React.FormEvent) {
    e.preventDefault();
    let parsedParams: Record<string, unknown> = {};
    const trimmed = rpcParamsText.trim();
    if (trimmed.length > 0) {
      try {
        const candidate = JSON.parse(trimmed);
        if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
          setRpcError("JSON-RPC params must be a JSON object.");
          return;
        }
        parsedParams = candidate as Record<string, unknown>;
      } catch {
        setRpcError("Invalid JSON in params editor.");
        return;
      }
    }
    void executeRpc(rpcMethod.trim() || "tools/list", parsedParams);
  }

  function handleRunProbe(probe: ProbeDefinition) {
    setRpcMethod(probe.method);
    setRpcParamsText(JSON.stringify(probe.params, null, 2));
    void executeRpc(probe.method, probe.params, {
      probeNote: probe.subtitle,
      verifyInjectionClean: probe.verifyInjectionClean,
    });
  }

  async function copyResponsePayload() {
    if (!lastResponse || typeof navigator === "undefined" || !navigator.clipboard?.writeText) {
      return;
    }
    try {
      const text =
        typeof lastResponse.body === "string"
          ? lastResponse.body
          : JSON.stringify(lastResponse.body, null, 2);
      await navigator.clipboard.writeText(text);
      setCopiedResponse(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedResponse(false), 1600);
    } catch {
      // Ignore clipboard failures
    }
  }

  const tools = useMemo(() => manifest?.catalog.tools ?? [], [manifest]);
  const resources = useMemo(() => manifest?.catalog.resources ?? [], [manifest]);
  const prompts = useMemo(() => manifest?.catalog.prompts ?? [], [manifest]);

  const filteredTools = useMemo(() => {
    if (categoryFilter === "ALL") return tools;
    return tools.filter((t) => t.category === categoryFilter);
  }, [tools, categoryFilter]);

  const counts = manifest?.capabilities.counts;

  return (
    <div className="canvas-atmosphere relative min-h-screen text-fg">
      <div className="depth-grid pointer-events-none fixed inset-0 opacity-40" aria-hidden="true" />
      <AppHeader authed={authed} profileSummary={profileSummary || undefined} />

      <main
        id="main-content"
        className="relative mx-auto max-w-[1400px] space-y-6 px-4 py-8 sm:px-6"
      >
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="inline-flex items-center gap-2 rounded-lg border border-saffron/30 bg-saffron-soft px-2.5 py-1 font-mono text-[11px] font-semibold text-saffron">
              <Terminal className="h-3.5 w-3.5" strokeWidth={2} />
              <span>Streamable HTTP JSON-RPC 2.0 · /mcp</span>
            </div>
            <h1 className="mt-2.5 text-[clamp(1.85rem,3.6vw,2.75rem)] font-semibold leading-tight tracking-[-0.025em] text-fg">
              Live MCP Lab
            </h1>
            <p className="mt-1 max-w-2xl text-[15px] text-fg-secondary">
              Inspect the live server manifest, mint an in-memory 1-hour session token, and
              execute real JSON-RPC 2.0 calls and guardrail probes against{" "}
              <code className="font-mono text-saffron">/mcp</code>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {counts ? (
              <div className="recessed-well flex flex-wrap items-center gap-3 rounded-xl px-3.5 py-2 font-mono text-[12px] text-fg-secondary tabular-nums">
                <span>
                  <strong className="text-fg">{counts.tools}</strong> tools
                </span>
                <span className="text-fg-muted">·</span>
                <span>
                  <strong className="text-fg">
                    {counts.resources + counts.resource_templates}
                  </strong>{" "}
                  resources
                </span>
                <span className="text-fg-muted">·</span>
                <span>
                  <strong className="text-fg">{counts.prompts}</strong> prompts
                </span>
              </div>
            ) : null}
            <button
              type="button"
              disabled={manifestLoading}
              onClick={handleRefreshManifest}
              className="glass-card inline-flex h-10 items-center gap-1.5 rounded-xl px-3.5 text-[13px] font-semibold text-fg disabled:opacity-50"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${manifestLoading ? "animate-spin motion-reduce:animate-none" : ""}`}
                strokeWidth={2}
              />
              <span>Refresh manifest</span>
            </button>
          </div>
        </div>

        {manifestError ? (
          <div
            role="alert"
            className="flex items-center gap-2.5 rounded-xl border border-danger/35 bg-danger-soft px-4 py-3 text-[13px] text-danger"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} />
            <span>{manifestError}</span>
          </div>
        ) : null}

        {/* Auth & Ephemeral Bearer Token Bar */}
        <section
          aria-label="MCP bearer token authentication"
          className="glass-panel space-y-4 rounded-2xl p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h2 className="inline-flex items-center gap-2 text-[15px] font-semibold text-fg">
                <KeyRound className="h-4 w-4 text-saffron" strokeWidth={2} />
                Session bearer token (React state only)
              </h2>
              <p className="text-[12px] text-fg-muted">
                Tokens stay strictly in component memory and are never saved to browser
                storage.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {authed === false ? (
                <Link
                  href="/login"
                  className="ember-btn inline-flex h-9 items-center rounded-xl px-3.5 text-[13px] font-semibold text-white"
                >
                  Sign in
                </Link>
              ) : null}

              <button
                type="button"
                disabled={authed !== true || generatingToken}
                onClick={() => void generateSessionToken()}
                className="ember-btn inline-flex h-9 items-center gap-1.5 rounded-xl px-3.5 text-[13px] font-semibold text-white disabled:opacity-45"
              >
                <Sparkles className="h-3.5 w-3.5" strokeWidth={2} />
                <span>
                  {generatingToken
                    ? "Generating..."
                    : "Generate 1-hour session token"}
                </span>
              </button>

              {(bearerToken.trim().length > 0 || ephemeralTokenId !== null) && (
                <button
                  type="button"
                  disabled={revokingToken}
                  onClick={() => void revokeAndClearToken()}
                  className="glass-card inline-flex h-9 items-center gap-1.5 rounded-xl px-3 text-[12px] font-semibold text-danger hover:border-danger/50 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" strokeWidth={1.8} />
                  <span>{revokingToken ? "Revoking..." : "Revoke & clear"}</span>
                </button>
              )}
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_auto]">
            <div className="recessed-well flex h-10 items-center rounded-xl px-3">
              <label htmlFor={tokenInputId} className="sr-only">
                Bearer token
              </label>
              <input
                id={tokenInputId}
                type={showToken ? "text" : "password"}
                value={bearerToken}
                onChange={(e) => {
                  setBearerToken(e.target.value);
                  setEphemeralTokenId(null);
                }}
                placeholder="Paste twg_... bearer token or generate a 1-hour session token"
                className="w-full bg-transparent font-mono text-[13px] text-fg placeholder:text-fg-muted focus:outline-none"
              />
              <button
                type="button"
                aria-label={showToken ? "Hide bearer token" : "Show bearer token"}
                onClick={() => setShowToken((prev) => !prev)}
                className="ml-2 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-fg-muted hover:text-fg"
              >
                {showToken ? (
                  <EyeOff className="h-4 w-4" strokeWidth={1.8} />
                ) : (
                  <Eye className="h-4 w-4" strokeWidth={1.8} />
                )}
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <StatusPill
                label={
                  mcpSessionId
                    ? `Session: ${mcpSessionId.slice(0, 12)}…`
                    : "Stateless / no session header"
                }
                tone={mcpSessionId ? "ok" : "neutral"}
              />
              {authed === false && (
                <span className="font-mono text-[11px] text-fg-muted">
                  Manifest &amp; pasted twg_ tokens work without sign-in.
                </span>
              )}
            </div>
          </div>

          {tokenNotice ? (
            <p className="font-mono text-[12px] text-saffron">{tokenNotice}</p>
          ) : null}
        </section>

        {/* Main 2-column Lab Grid */}
        <div className="grid gap-6 lg:grid-cols-12">
          {/* Left: Manifest Catalog Browser */}
          <section
            aria-label="MCP capability catalog"
            className="glass-panel flex min-w-0 flex-col space-y-4 rounded-2xl p-5 lg:col-span-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[16px] font-semibold text-fg">Server manifest</h2>
              <div
                className="recessed-well flex rounded-xl p-1 text-[12px]"
                role="tablist"
                aria-label="Manifest sections"
              >
                {(
                  [
                    { id: "tools", label: `Tools (${tools.length})` },
                    { id: "resources", label: `Resources (${resources.length})` },
                    { id: "prompts", label: `Prompts (${prompts.length})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={catalogTab === tab.id}
                    onClick={() => setCatalogTab(tab.id)}
                    className={`rounded-lg px-2.5 py-1 font-semibold transition-colors ${
                      catalogTab === tab.id
                        ? "border border-border-strong bg-surface-2 text-fg"
                        : "text-fg-muted hover:text-fg"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {catalogTab === "tools" && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-1.5" role="group" aria-label="Filter tools by category">
                  {["ALL", "Discovery", "Cart", "Guardrails", "Orders"].map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      aria-pressed={categoryFilter === cat}
                      onClick={() => setCategoryFilter(cat)}
                      className={`h-7 rounded-lg border px-2.5 font-mono text-[11px] font-semibold transition-colors ${
                        categoryFilter === cat
                          ? "border-saffron/60 bg-saffron-soft text-saffron"
                          : "border-border bg-bg-deep/70 text-fg-muted hover:text-fg"
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <ul className="max-h-[600px] space-y-2 overflow-y-auto pr-1">
                  {filteredTools.map((tool) => (
                    <li key={tool.name}>
                      <button
                        type="button"
                        onClick={() => handleSelectTool(tool)}
                        className="glass-card w-full space-y-1.5 rounded-xl p-3 text-left"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-mono text-[13px] font-semibold text-fg">
                            {tool.name}
                          </span>
                          <div className="flex flex-wrap items-center gap-1">
                            <StatusPill label={tool.category} tone="neutral" />
                            {tool.readOnlyHint ? (
                              <StatusPill label="readOnly" tone="ok" />
                            ) : null}
                            {tool.destructiveHint ? (
                              <StatusPill label="destructive" tone="danger" />
                            ) : null}
                            {!tool.llmAllowed ? (
                              <StatusPill label="MCP-only" tone="warn" />
                            ) : null}
                          </div>
                        </div>
                        <p className="text-[12px] leading-relaxed text-fg-secondary">
                          {tool.description}
                        </p>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {catalogTab === "resources" && (
              <ul className="max-h-[640px] space-y-2 overflow-y-auto pr-1">
                {resources.map((res) => (
                  <li key={res.uri}>
                    <button
                      type="button"
                      onClick={() => handleSelectResource(res)}
                      className="glass-card w-full space-y-1.5 rounded-xl p-3 text-left"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-[12px] font-semibold text-saffron">
                          {res.uri}
                        </span>
                        <StatusPill
                          label={res.kind}
                          tone={res.kind === "template" ? "warn" : "ok"}
                        />
                      </div>
                      <p className="text-[13px] font-semibold text-fg">{res.title}</p>
                      <p className="text-[12px] leading-relaxed text-fg-secondary">
                        {res.description}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {catalogTab === "prompts" && (
              <ul className="max-h-[640px] space-y-2 overflow-y-auto pr-1">
                {prompts.map((prompt) => (
                  <li key={prompt.name}>
                    <button
                      type="button"
                      onClick={() => handleSelectPrompt(prompt)}
                      className="glass-card w-full space-y-1.5 rounded-xl p-3 text-left"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-mono text-[13px] font-semibold text-fg">
                          {prompt.name}
                        </span>
                        <StatusPill
                          label={`${prompt.arguments.length} args`}
                          tone="neutral"
                        />
                      </div>
                      <p className="text-[12px] leading-relaxed text-fg-secondary">
                        {prompt.description}
                      </p>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Right: Guardrail Probes + JSON-RPC Runner & Inspector */}
          <div className="min-w-0 space-y-6 lg:col-span-7">
            {/* Safety Guardrail Probes */}
            <section
              aria-label="Safety guardrail probes"
              className="glass-panel space-y-3 rounded-2xl p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="inline-flex items-center gap-2 text-[15px] font-semibold text-fg">
                    <ShieldAlert className="h-4 w-4 text-flame" strokeWidth={2} />
                    One-click safety guardrail probes
                  </h2>
                  <p className="mt-0.5 text-[12px] text-fg-muted">
                    Verify server-enforced guardrails and hidden kitchen description redaction directly over /mcp.
                  </p>
                </div>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                {SAFETY_PROBES.map((probe) => (
                  <button
                    key={probe.id}
                    type="button"
                    disabled={executing}
                    onClick={() => handleRunProbe(probe)}
                    className="glass-card flex flex-col items-start gap-1 rounded-xl p-3 text-left disabled:opacity-50"
                  >
                    <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-fg">
                      <Play className="h-3 w-3 text-flame" strokeWidth={2.2} />
                      {probe.label}
                    </span>
                    <span className="text-[11px] text-fg-muted">{probe.subtitle}</span>
                  </button>
                ))}
              </div>
            </section>

            {/* JSON-RPC 2.0 Runner */}
            <section
              aria-label="JSON-RPC 2.0 runner"
              className="glass-panel space-y-4 rounded-2xl p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold text-fg">
                  JSON-RPC 2.0 request builder
                </h2>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    {
                      label: "initialize",
                      method: "initialize",
                      params: {
                        protocolVersion: "2025-03-26",
                        capabilities: {},
                        clientInfo: { name: "twiggy-mcp-lab", version: "1.0.0" },
                      },
                    },
                    { label: "tools/list", method: "tools/list", params: {} },
                    { label: "resources/list", method: "resources/list", params: {} },
                    {
                      label: "resources/templates/list",
                      method: "resources/templates/list",
                      params: {},
                    },
                    { label: "prompts/list", method: "prompts/list", params: {} },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => handleSelectProtocolPreset(preset.method, preset.params)}
                      className={`rounded-lg border px-2 py-1 font-mono text-[11px] transition-colors ${
                        rpcMethod === preset.method
                          ? "border-saffron/60 bg-saffron-soft text-saffron"
                          : "border-border bg-bg-deep/75 text-fg-secondary hover:text-fg"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>
              </div>

              <form onSubmit={handleRunEditor} className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
                  <div className="space-y-1">
                    <label
                      htmlFor={methodInputId}
                      className="block text-[12px] font-medium text-fg-secondary"
                    >
                      JSON-RPC method
                    </label>
                    <input
                      id={methodInputId}
                      type="text"
                      value={rpcMethod}
                      onChange={(e) => setRpcMethod(e.target.value)}
                      placeholder="tools/call"
                      className="recessed-well h-10 w-full rounded-xl px-3 font-mono text-[13px] text-fg"
                    />
                  </div>
                  <div className="flex items-end">
                    <button
                      type="submit"
                      disabled={executing}
                      className="ember-btn inline-flex h-10 items-center gap-2 rounded-xl px-5 text-[13px] font-semibold text-white disabled:opacity-50"
                    >
                      <Play className="h-3.5 w-3.5" strokeWidth={2.2} />
                      <span>{executing ? "Sending..." : "Send to /mcp"}</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-1">
                  <label
                    htmlFor={paramsInputId}
                    className="block text-[12px] font-medium text-fg-secondary"
                  >
                    Params (JSON object)
                  </label>
                  <textarea
                    id={paramsInputId}
                    rows={6}
                    value={rpcParamsText}
                    onChange={(e) => setRpcParamsText(e.target.value)}
                    spellCheck={false}
                    className="recessed-well w-full rounded-xl p-3 font-mono text-[12px] leading-relaxed text-fg"
                  />
                </div>
              </form>

              {rpcError ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-danger/35 bg-danger-soft px-3.5 py-2.5 text-[13px] text-danger"
                >
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} />
                  <span>{rpcError}</span>
                </div>
              ) : null}
            </section>

            {/* Raw Request & Response Inspector */}
            <section
              aria-label="JSON-RPC inspector"
              className="glass-panel space-y-4 rounded-2xl p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[15px] font-semibold text-fg">
                  Raw JSON-RPC inspector
                </h2>
                {lastResponse ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill
                      label={`HTTP ${lastResponse.status}`}
                      tone={lastResponse.status < 300 ? "ok" : "danger"}
                    />
                    <StatusPill label={lastResponse.format.toUpperCase()} tone="neutral" />
                    <span className="font-mono text-[11px] text-fg-muted tabular-nums">
                      {lastResponse.latencyMs}ms
                    </span>
                    <button
                      type="button"
                      onClick={() => void copyResponsePayload()}
                      className="recessed-well inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium text-fg-secondary hover:text-fg"
                    >
                      {copiedResponse ? (
                        <>
                          <Check className="h-3 w-3 text-ok" strokeWidth={2.2} />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" strokeWidth={1.8} />
                          <span>Copy response</span>
                        </>
                      )}
                    </button>
                  </div>
                ) : null}
              </div>

              {lastResponse?.probeNote ? (
                <p className="font-mono text-[12px] text-saffron">
                  Probe: {lastResponse.probeNote}
                </p>
              ) : null}

              {lastResponse?.injectionSafe === true ? (
                <div className="flex items-center gap-2 rounded-xl border border-ok/35 bg-ok-soft px-3.5 py-2 text-[12px] text-ok">
                  <ShieldCheck className="h-4 w-4 shrink-0" strokeWidth={2} />
                  <span>
                    Verified: hidden kitchen description field and prompt-injection text are
                    absent from the /mcp response.
                  </span>
                </div>
              ) : lastResponse?.injectionSafe === false ? (
                <div className="flex items-center gap-2 rounded-xl border border-danger/35 bg-danger-soft px-3.5 py-2 text-[12px] text-danger">
                  <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} />
                  <span>Warning: unexpected hidden description content detected.</span>
                </div>
              ) : null}

              <div className="grid gap-4 md:grid-cols-2">
                <div className="space-y-1.5">
                  <p className="font-mono text-[11px] font-semibold text-fg-muted">
                    Request sent
                  </p>
                  <pre className="recessed-well max-h-72 overflow-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed text-fg-secondary">
                    {lastRequest
                      ? JSON.stringify(lastRequest, null, 2)
                      : "Select a tool, resource, prompt, or probe to inspect the JSON-RPC envelope."}
                  </pre>
                </div>

                <div className="space-y-1.5">
                  <p className="font-mono text-[11px] font-semibold text-fg-muted">
                    Response received
                  </p>
                  <pre className="recessed-well max-h-72 overflow-auto rounded-xl p-3 font-mono text-[11px] leading-relaxed text-fg">
                    {lastResponse
                      ? typeof lastResponse.body === "string"
                        ? lastResponse.body
                        : JSON.stringify(lastResponse.body, null, 2)
                      : "No /mcp response yet."}
                  </pre>
                </div>
              </div>
            </section>
          </div>
        </div>
      </main>
    </div>
  );
}
