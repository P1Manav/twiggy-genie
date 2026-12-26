import type { Metadata } from "next";
import { McpPlayground } from "@/components/McpPlayground";

export const metadata: Metadata = {
  title: "Live MCP Lab — Twiggy Genie",
  description:
    "Inspect Twiggy Genie's 15 MCP tools, 6 resources, and 4 prompts and run live JSON-RPC 2.0 guardrail probes against /mcp.",
};

export default function McpPlaygroundPage() {
  return <McpPlayground />;
}
