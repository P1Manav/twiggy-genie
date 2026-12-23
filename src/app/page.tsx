export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-2xl flex-col justify-center gap-4 px-6 py-16">
      <p className="text-sm font-medium text-orange-700">Twiggy Genie</p>
      <h1 className="text-3xl font-semibold tracking-tight text-stone-900">
        Safe food ordering over MCP
      </h1>
      <p className="text-base leading-relaxed text-stone-600">
        Phase 0 scaffold is live. Next up: Supabase schema, core guardrails,
        remote MCP server at <code className="rounded bg-stone-200 px-1.5 py-0.5 text-sm">/mcp</code>,
        and the confirmation-gated Genie agent.
      </p>
      <div className="mt-2 flex items-center gap-3 text-sm text-stone-500">
        <span>Region: bom1 (Mumbai)</span>
        <span>·</span>
        <a
          href="/api/health"
          className="underline decoration-stone-300 underline-offset-4 hover:text-stone-900"
        >
          Health check
        </a>
      </div>
    </main>
  );
}
