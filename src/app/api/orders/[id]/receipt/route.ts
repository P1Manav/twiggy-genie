import { NextResponse } from "next/server";
import { z } from "zod";
import { getOrderReceipt } from "@/core";
import { getDb } from "@/db";
import { requireRequestUser } from "@/lib/auth";
import { jsonError } from "@/lib/http";

export const dynamic = "force-dynamic";

const formatSchema = z.enum(["json", "markdown"]);

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> },
) {
  try {
    const user = await requireRequestUser(req);
    const { id } = await context.params;
    const sp = new URL(req.url).searchParams;
    const rawFormat = sp.get("format") ?? "json";
    const parsedFormat = formatSchema.safeParse(rawFormat);
    if (!parsedFormat.success) {
      return NextResponse.json(
        {
          error: {
            code: "VALIDATION_ERROR",
            message: "Invalid receipt format. Expected 'json' or 'markdown'.",
          },
        },
        { status: 400 },
      );
    }

    const receipt = await getOrderReceipt(getDb(), user.userId, id);

    if (parsedFormat.data === "markdown") {
      const safeId = id.replace(/[^a-zA-Z0-9_-]/g, "");
      return new Response(receipt.receipt_markdown, {
        status: 200,
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": `attachment; filename="twiggy-receipt-${safeId}.md"`,
        },
      });
    }

    return NextResponse.json({
      order: receipt.order,
      receipt_markdown: receipt.receipt_markdown,
    });
  } catch (err) {
    return jsonError(err);
  }
}
