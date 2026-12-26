import { NextResponse } from "next/server";
import { MCP_CATALOG } from "@/mcp/catalog";

export const dynamic = "force-dynamic";

export async function GET() {
  const staticResources = MCP_CATALOG.resources.filter(
    (r) => r.kind === "static",
  ).length;
  const templateResources = MCP_CATALOG.resources.filter(
    (r) => r.kind === "template",
  ).length;

  return NextResponse.json({
    server: {
      name: "twiggy-genie",
      version: "1.0.0",
    },
    endpoint: "/mcp",
    auth: {
      type: "bearer",
      header: "Authorization",
      scheme: "Authorization: Bearer <token>",
      token_prefix: "twg_",
    },
    capabilities: {
      tools: true,
      resources: true,
      prompts: true,
      counts: {
        tools: MCP_CATALOG.tools.length,
        resources: staticResources,
        resource_templates: templateResources,
        prompts: MCP_CATALOG.prompts.length,
      },
    },
    catalog: MCP_CATALOG,
  });
}
