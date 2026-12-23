import { trackOrder } from "@/core";
import { getDb } from "@/db";
import { requireRequestUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TERMINAL = new Set(["DELIVERED", "CANCELLED"]);

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  let user;
  try {
    user = await requireRequestUser(req);
  } catch (err) {
    return jsonError(err);
  }

  const { id } = await context.params;
  const encoder = new TextEncoder();

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let lastKey = req.headers.get("last-event-id") ?? "";
      let closed = false;

      const onAbort = () => {
        closed = true;
        try {
          controller.close();
        } catch {
          // already closed
        }
      };
      req.signal.addEventListener("abort", onAbort, { once: true });

      try {
        const startedAt = Date.now();
        // Keep stream bounded under serverless timeout (max 4 minutes; client EventSource reconnects automatically)
        while (!closed && Date.now() - startedAt < 240_000) {
          const order = await trackOrder(getDb(), user.userId, id);
          const key = `${order.status}:${order.timeline.length}`;
          if (key !== lastKey) {
            lastKey = key;
            const payload = `id: ${key}\nevent: order\ndata: ${JSON.stringify(order)}\n\n`;
            controller.enqueue(encoder.encode(payload));
          } else {
            controller.enqueue(encoder.encode(`: keepalive\n\n`));
          }

          if (TERMINAL.has(order.status)) {
            controller.enqueue(encoder.encode(`event: done\ndata: {"status":"${order.status}"}\n\n`));
            break;
          }

          await new Promise((resolve) => setTimeout(resolve, 2500));
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Stream error";
        try {
          controller.enqueue(
            encoder.encode(`event: error\ndata: ${JSON.stringify({ message: msg })}\n\n`),
          );
        } catch {
          // ignore
        }
      } finally {
        req.signal.removeEventListener("abort", onAbort);
        if (!closed) {
          try {
            controller.close();
          } catch {
            // ignore
          }
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
