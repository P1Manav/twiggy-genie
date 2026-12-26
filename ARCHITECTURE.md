# Twiggy Genie — Architecture

## 1. System Diagram

```mermaid
flowchart TB
    subgraph Clients
        U["User in browser"]
        EXT["Claude Desktop / Cursor / MCP Inspector / hidden tests"]
    end

    subgraph Vercel["Vercel Hobby: one Next.js app (arn1)"]
        UI["Genie UI: chat, Dish Compare Matrix, What-If simulator, /mcp-playground, /orders"]
        CHAT["/api/chat: incremental streamText loop, spice/diet gate, fast-path confirmation"]
        MCP["/mcp: Streamable HTTP (15 tools, 6 resources, 4 prompts) + /api/mcp/manifest"]
        REST["/api: discovery, safety-preview, cart/optimize, orders/advance, receipts, eval/token, health"]
        SSE["/api/orders/:id/stream: SSE"]
        CORE["src/core (framework-free): search, ETA, safety matrix, cart, preview, order, guardrails"]
    end

    GROQ["Groq free API: gpt-oss-120b with fallbacks (streamText)"]

    subgraph SB["Supabase Free (eu-north-1)"]
        AUTH["Supabase Auth"]
        DB[("Postgres: catalogue, carts, confirmations, orders, tokens")]
        CRON["pg_cron simulator: advance_orders every 10s"]
    end

    KEEP["GitHub Actions: daily keep-alive"]
    EVAL["Eval script: intents and adversarial cases"]

    U --> UI
    UI --> CHAT
    UI --> MCP
    UI --> REST
    UI --> SSE
    UI --> AUTH
    CHAT <--> GROQ
    CHAT -->|"MCP client (12 LLM_ALLOWED_TOOLS, short-lived bearer)"| MCP
    EXT -->|"MCP tools/resources/prompts"| MCP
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
    participant LLM as Groq LLM (streamText)
    participant MCP as /mcp (Streamable HTTP)
    participant CORE as src/core
    participant DB as Supabase Postgres
    participant CRON as pg_cron (10s)

    U->>UI: "spicy veg under 300, no peanuts"
    UI->>CHAT: POST /api/chat
    Note over CHAT: extractTightenedState -> min_spice: 3, max_total: 300, extra_allergens
    CHAT->>LLM: prompt + 12 allowed tools (NO place_order, clear_cart, reorder_past_order, or acknowledge_high_value)
    LLM-->>CHAT: Incremental text-delta tokens streamed immediately as NDJSON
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
    U->>REST: Optional demo step: POST /api/orders/:id/advance -> advanceUserOrderStage (FOR UPDATE lock)
    UI->>DB: SSE /api/orders/:id/stream -> PLACED..DELIVERED
```

## 3. Design Decisions

### MCP Surface & `LLM_ALLOWED_TOOLS` Split
`src/mcp/catalog.ts` and `src/mcp/server.ts` expose **15 MCP tools**, **6 MCP resources** (`5` static: `twiggy://profile`, `twiggy://cart`, `twiggy://city/insights`, `twiggy://orders/recent`, `twiggy://safety/matrix`, plus `1` URI template: `twiggy://restaurant/{id}/menu`), and **4 MCP prompts** (`plan-safe-meal`, `safe-substitute`, `compare-city-options`, `audit-cart-safety`).
- In the in-app concierge (`src/agent/loop.ts`), `LLM_ALLOWED_TOOLS` exposes **12** tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `track_order`, `cancel_order`, `curate_meal_combo`, `find_safe_alternatives`, `compare_options`, `get_city_insights`, `optimize_cart_budget`).
- `place_order`, `clear_cart`, and `reorder_past_order` are **excluded** from `LLM_ALLOWED_TOOLS`, and `preview_order` strips any LLM-supplied `acknowledge_high_value` flag.
- `/api/chat` uses Vercel AI SDK `streamText` (`result.stream`) to emit `text-delta` tokens incrementally as they arrive, handles `AbortSignal` disconnects cleanly without false `AGENT_ERROR` logs, and only retries a fallback Groq model if zero text, zero tool calls, and zero cart/order mutations occurred.

### Interactive Showcase Capabilities
- **Live MCP Lab (`/mcp-playground` + `GET /api/mcp/manifest`):** Lets visitors inspect the full MCP catalog unauthenticated, mint/revoke ephemeral 1-hour tokens when signed in (kept in memory only), invoke real JSON-RPC 2.0 calls against `/mcp` (supporting both JSON and SSE responses + `Mcp-Session-Id`), and run 1-click guardrail probes (`R013` closed kitchen, `D0352` untagged fish, `R023` injection kitchen, `>₹2,000` preview).
- **What-If Dietary Simulator (`POST /api/discover/safety-preview` + `/settings`):** Runs `previewDietaryImpact` read-only in `src/core/discovery.ts` to preview open-kitchen/safe-dish deltas and cart conflicts before saving profile changes.
- **Dish Compare Matrix (`DishCompareModal` + `POST /api/discover/compare`):** Lets concierge users pick 2–4 dishes from chat results for a side-by-side safety, spice, ETA, rating, and price comparison with 1-click cart add.
- **Demo Order Stage Advance (`POST /api/orders/[id]/advance` + `/orders`):** Calls `advanceUserOrderStage` inside `db.transaction` with a `SELECT ... FOR UPDATE` row lock on `orders` (without calling `advanceOrdersNow()`), safely stepping active orders along `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` without racing `pg_cron` or duplicating `order_events`, alongside `.json`/`.md` receipt downloads.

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
