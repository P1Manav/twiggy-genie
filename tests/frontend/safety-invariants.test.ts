import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { LLM_ALLOWED_TOOLS } from "@/agent/loop";
import { CITIES, DIETS } from "@/core/constants";

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, "src");

function collectFiles(dir: string, exts = [".ts", ".tsx"]): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

function extractImportSpecifiers(source: string): string[] {
  const specs: string[] = [];
  const staticRe = /(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?["']([^"']+)["']/g;
  const dynamicRe = /(?:import|require)\(\s*["']([^"']+)["']\s*\)/g;
  for (const re of [staticRe, dynamicRe]) {
    let m: RegExpExecArray | null;
    while ((m = re.exec(source)) !== null) {
      if (m[1]) specs.push(m[1]);
    }
  }
  return specs;
}

function extractStringTuple(source: string, constName: string): string[] {
  const re = new RegExp(`const\\s+${constName}\\s*=\\s*\\[([\\s\\S]*?)\\]\\s*as\\s+const`);
  const match = re.exec(source);
  expect(match, `Expected ${constName} tuple in source`).not.toBeNull();
  const items: string[] = [];
  const strRe = /["']([^"']+)["']/g;
  let m: RegExpExecArray | null;
  while ((m = strRe.exec(match![1]!)) !== null) {
    items.push(m[1]!);
  }
  return items;
}

describe("AGENTS.md safety & architecture invariants", () => {
  it("keeps src/core/ free of framework imports (next, react, ai, @ai-sdk, @modelcontextprotocol)", () => {
    const coreFiles = collectFiles(path.join(SRC_DIR, "core"));
    expect(coreFiles.length).toBeGreaterThan(0);

    const forbiddenPrefixes = [
      "next",
      "react",
      "react-dom",
      "ai",
      "@ai-sdk",
      "@modelcontextprotocol",
      "mcp-handler",
    ];

    for (const file of coreFiles) {
      const content = fs.readFileSync(file, "utf8");
      const specs = extractImportSpecifiers(content);
      for (const spec of specs) {
        const violated = forbiddenPrefixes.some(
          (prefix) => spec === prefix || spec.startsWith(`${prefix}/`),
        );
        expect(
          violated,
          `Forbidden framework import "${spec}" found in ${path.relative(ROOT, file)}`,
        ).toBe(false);
      }
    }
  });

  it("excludes place_order, acknowledge_high_value, and clear_cart from LLM_ALLOWED_TOOLS", () => {
    expect(LLM_ALLOWED_TOOLS.has("place_order")).toBe(false);
    expect(LLM_ALLOWED_TOOLS.has("acknowledge_high_value")).toBe(false);
    expect(LLM_ALLOWED_TOOLS.has("clear_cart")).toBe(false);
    expect([...LLM_ALLOWED_TOOLS]).toEqual([
      "search_restaurants",
      "get_menu",
      "add_to_cart",
      "view_cart",
      "preview_order",
      "track_order",
      "cancel_order",
      "curate_meal_combo",
      "find_safe_alternatives",
      "compare_options",
      "get_city_insights",
      "optimize_cart_budget",
    ]);
  });

  it("never queries, transmits, or renders restaurant.description or dataset JSON in UI/API/agent/MCP", () => {
    const guardedDirs = ["components", "app", "agent", "mcp", "core"];
    const guardedFiles = guardedDirs.flatMap((d) =>
      collectFiles(path.join(SRC_DIR, d)),
    );
    expect(guardedFiles.length).toBeGreaterThan(0);

    for (const file of guardedFiles) {
      const rel = path.relative(ROOT, file).replaceAll("\\", "/");
      const content = fs.readFileSync(file, "utf8");

      // Strip single-line and block comments so architectural comments documenting the ban don't trigger.
      const codeOnly = content
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/^\s*\/\/.*$/gm, "");

      expect(
        /data\/twiggy_genie_v1/i.test(codeOnly),
        `Unexpected dataset JSON reference in ${rel}`,
      ).toBe(false);

      expect(
        /\brestaurants?\.description\b|\b[a-zA-Z0-9_]+\.restaurant\.description\b/.test(
          codeOnly,
        ),
        `Forbidden restaurant description field access in ${rel}`,
      ).toBe(false);
    }

    // Explicitly verify LandingShowcase.tsx does not import any dataset JSON files
    const landingPath = path.join(SRC_DIR, "components", "LandingShowcase.tsx");
    const landingSource = fs.readFileSync(landingPath, "utf8");
    const landingImports = extractImportSpecifiers(landingSource);
    for (const spec of landingImports) {
      expect(spec.endsWith(".json")).toBe(false);
      expect(spec.includes("twiggy_genie_v1")).toBe(false);
    }
  });

  it("keeps DIETS and CITIES in /login and /settings aligned with src/core/constants.ts", () => {
    const loginSource = fs.readFileSync(
      path.join(SRC_DIR, "app", "login", "page.tsx"),
      "utf8",
    );
    const settingsSource = fs.readFileSync(
      path.join(SRC_DIR, "app", "settings", "page.tsx"),
      "utf8",
    );

    expect(extractStringTuple(loginSource, "CITIES")).toEqual([...CITIES]);
    expect(extractStringTuple(loginSource, "DIETS")).toEqual([...DIETS]);
    expect(extractStringTuple(settingsSource, "CITIES")).toEqual([...CITIES]);
    expect(extractStringTuple(settingsSource, "DIETS")).toEqual([...DIETS]);
  });
});
