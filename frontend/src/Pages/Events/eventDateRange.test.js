// @vitest-environment node
import { execFileSync } from "node:child_process";
import process from "node:process";
import { describe, expect, it } from "vitest";
import { manualDateBounds } from "./eventDateRange";

describe("manual date bounds", () => {
  it("rejects impossible calendar days without generating a query", () => {
    expect(manualDateBounds("2026-02-30", "")).toEqual({ error: expect.any(String) });
    expect(manualDateBounds("0000-01-01", "")).toEqual({ error: expect.any(String) });
  });

  it("uses actual local midnight boundaries on DST transition days", () => {
    const source = new URL("./eventDateRange.js", import.meta.url).href;
    const output = execFileSync(process.execPath, ["--input-type=module", "-e", `
      import { manualDateBounds } from ${JSON.stringify(source)};
      const days = ["2026-03-08", "2026-11-01"];
      console.log(JSON.stringify(days.map((day) => manualDateBounds(day, day).bounds)));
    `], { env: { ...process.env, TZ: "America/New_York" } });
    expect(JSON.parse(output.toString())).toEqual([
      { from: "2026-03-08T05:00:00.000Z", to: "2026-03-09T03:59:59.999Z" },
      { from: "2026-11-01T04:00:00.000Z", to: "2026-11-02T04:59:59.999Z" },
    ]);
  });
});
