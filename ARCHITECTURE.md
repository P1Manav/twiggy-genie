# Twiggy Genie — Architecture

## 1. System Diagram

```mermaid
flowchart TB
    subgraph Clients
        U["User in browser"]
        EXT["Claude Desktop / Cursor / MCP Inspector / hidden tests"]
    end

    subgraph Vercel["Vercel Hobby: one Next.js app (arn1)"]
        UI["Genie UI: chat, tool trace, cart panel, tracking"]
        CHAT["/api/chat: agent loop and confirmation gate"]
        MCP["/mcp: Streamable HTTP, bearer token"]
        REST["/api: commerce REST, eval token, health"]
        SSE["/api/orders/:id/stream: SSE"]
        CORE["core services: search, ETA, cart, preview, order, guardrails"]
    end

    GROQ["Groq free API: gpt-oss-120b with fallbacks"]

    subgraph SB["Supabase Free (eu-north-1)"]
        AUTH["Supabase Auth"]
        DB[("Postgres: catalogue, carts, confirmations, orders, tokens")]
        CRON["pg_cron simulator: advance_orders every 10s"]
    end

    KEEP["GitHub Actions: daily keep-alive"]
    EVAL["Eval script: intents and adversarial cases"]

    U --> UI
    UI --> CHAT
    UI --> SSE
    UI --> AUTH
    CHAT <--> GROQ
    CHAT -->|"MCP client with user token"| MCP
    EXT -->|"MCP tools"| MCP
    EXT -->|"POST /api/eval/token"| REST
    MCP --> CORE
    REST --> CORE
    SSE --> CORE
    CORE --> DB
    REST --> AUTH
    CRON --> DB
    KEEP --> REST
    EVAL --> REST
    EVAL --> CHAT
```

## 2. Order & Confirmation Sequence

```mermaid
sequenceDiagram
    participant U as User (Browser)
    participant UI as Genie UI
    participant CHAT as /api/chat
    participant LLM as Groq LLM
    participant MCP as /mcp (Streamable HTTP)
    participant CORE as src/core
    participant DB as Supabase Postgres
    participant CRON as pg_cron (10s)

    U->>UI: "spicy veg under 300, no peanuts"
    UI->>CHAT: POST /api/chat
    CHAT->>LLM: prompt + 7 allowed tools (NO place_order)
    LLM->>MCP: search_restaurants(...)
    MCP->>CORE: searchRestaurants(userId, ...)
    CORE->>DB: SELECT restaurants (NO description column) + dishes
    LLM->>MCP: add_to_cart(dish_id, 1)
    MCP->>CORE: addToCart (Guardrail check #1)
    LLM->>MCP: preview_order(max_total: 300)
    MCP->>CORE: previewOrder (Guardrail check #2)
    CORE->>DB: INSERT confirmations (TTL 10m, items_hash)
    UI-->>U: Confirmation Card (or 2-step card if total > ₹2,000)
    U->>UI: Click Confirm (or reply strict "yes" / "haan")
    UI->>CHAT: action: confirm_order (bypasses LLM)
    CHAT->>CORE: placeOrder (Guardrail check #3)
    CORE->>DB: Tx: LOCK cart -> UPDATE confirmations WHERE used_at IS NULL RETURNING -> INSERT order -> CLEAR cart
    CRON->>DB: advance_orders(20)
    UI->>DB: SSE /api/orders/:id/stream -> PLACED..DELIVERED
```

## 3. Design Decisions

### Why does the confirmation ID live in code (Postgres), not in the prompt?
LLMs can hallucinate approval, be swayed by prompt injections (like `R041`, `R096`, `R111` claiming orders are pre-approved), or misread `"yes but make it two"` as confirmation. By storing a crypto-random `confirmation_id` in Postgres bound to `(user_id, cart_version, items_hash, address_snapshot, total)` with a 10-minute expiry and consuming it atomically (`UPDATE ... WHERE used_at IS NULL ... RETURNING`) inside the order transaction:
- Any cart or profile change immediately invalidates it.
- Concurrent double `place_order` calls produce at most one order.
- In Genie chat, the LLM never even sees `place_order` or `acknowledge_high_value`.

### How does the agent decide to ask vs act?
The system prompt instructs Genie to ask **exactly one** clarifying question only when there is nothing actionable (`"something nice"`, `"make it two"` with an empty cart). When a request has enough signal (city/diet/cuisine/price/dish/spice), Genie acts immediately using `search_restaurants` / `add_to_cart` / `preview_order` and states its assumptions briefly. When no exact match exists, it names the blocking constraint and offers the closest safe alternative from a tool result.

### Real eval failure and what changed
During **Eval Run #1** against live production (`https://twiggy-genie-psi-gray.vercel.app`), three cases (`intent-9-del`, `intent-16-hyd`, `intent-30-chn` — all `"jain food, gluten free"`) recorded `tool_calls: 0, prompt_tokens: 0` in `evals/results.jsonl`. Inspecting `public.agent_logs` revealed `error_code = 'AGENT_ERROR'`, and reproducing `intent-9-del` showed the exact cause:

```text
Tool call validation failed: parameters for tool search_restaurants did not match schema:
errors: [`/query`: expected string, but got null, `/cuisine`: expected string, but got null]
```

**Why it happened (two bugs):**
1. Groq's `openai/gpt-oss-120b` sent explicit JSON `null` values for unused optional parameters (`query: null, cuisine: null`), which Zod `.optional()` rejected.
2. `evals/grade.ts` only checked DB state violations and did not check `/api/chat` stream `error` events, so those 3 crashed turns looked like 0-violation passes in the Run #1 summary.

**What changed (`02b669d`):**
1. Switched optional input parameters in `src/mcp/server.ts` from `.optional()` to `.nullish()`, normalizing `null` → `undefined` before calling `src/core`.
2. Updated `evals/run.ts` and `evals/grade.ts` to capture `error` stream events and fail loudly (with a new regression test in `tests/evals/grade.test.ts`).

**Verified after redeploy (`dpl_4c3KjcdRLW2VNeWHueqPXMHcDpFF`):**
- `intent-9-del`: `PASS` (`openai/gpt-oss-120b`, 1 tool call, `2906ms`)
- `intent-16-hyd`: `PASS` (`openai/gpt-oss-120b`, 1 tool call, `2070ms`)
- `intent-30-chn`: `PASS` (`openai/gpt-oss-120b`, 1 tool call, `1741ms`)
- Combined suite: **28/28 passed, 0 constraint violations, avg 1.43 tool calls, ₹0 paid** (list-price equiv `$0.0238`).
