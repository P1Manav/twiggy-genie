import { describe, expect, it } from "vitest";
import { z } from "zod";

describe("scaffold smoke test", () => {
  it("validates with zod v4", () => {
    const schema = z.object({ service: z.string() });
    expect(schema.parse({ service: "twiggy-genie" })).toEqual({
      service: "twiggy-genie",
    });
  });
});
