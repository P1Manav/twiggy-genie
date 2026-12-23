# Twiggy Genie

Safe food ordering from any AI assistant over MCP.

> Status: **Phase 0** scaffold complete. Database, core guardrails, `/mcp`, Genie chat, and evals follow in Phases 1–5.

## Quick start (local)

```bash
cp .env.example .env.local
pnpm install --frozen-lockfile
pnpm dev
```

## Checks

```bash
pnpm typecheck
pnpm lint
pnpm test
```

## Architecture

Follows `architecture.mermaid`. See `AGENTS.md` for engineering and safety rules.
