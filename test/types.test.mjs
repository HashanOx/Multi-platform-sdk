import { describe, it } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { spawnSync } from "node:child_process";

describe("public API TypeScript types", () => {
  it("compiles positive and @ts-expect-error type checks", () => {
    const tsc = path.resolve("node_modules/typescript/bin/tsc");
    const project = path.resolve("test/types/tsconfig.json");
    const result = spawnSync(process.execPath, [tsc, "-p", project], { encoding: "utf8" });
    assert.equal(result.status, 0, `tsc failed:\n${result.stdout || ""}${result.stderr || ""}`);
  });
});
