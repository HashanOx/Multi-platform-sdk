import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));

function assertTarget(target, context) {
  assert.equal(typeof target, "string", `${context}: expected a path string`);
  assert.ok(fs.existsSync(target), `${context}: missing target ${target}`);
}

describe("package integrity", () => {
  it("main/module/types and every exports map target exist in dist", () => {
    assertTarget(pkg.main, "main");
    assertTarget(pkg.module, "module");
    assertTarget(pkg.types, "types");

    for (const [key, value] of Object.entries(pkg.exports)) {
      if (typeof value === "string") {
        assertTarget(value, `exports["${key}"]`);
        continue;
      }
      if (key.includes("*")) {
        const sample = key.startsWith("./lib/")
          ? "database"
          : key.startsWith("./legacy/")
            ? "function"
            : key.startsWith("./tools/")
              ? "cards"
              : "format";
        for (const [cond, target] of Object.entries(value)) {
          assertTarget(String(target).replace("*", sample), `exports["${key}"].${cond}`);
        }
        continue;
      }
      for (const [cond, target] of Object.entries(value)) {
        assertTarget(target, `exports["${key}"].${cond}`);
      }
    }
  });

  it("CLI bin is executable and starts with a node shebang", () => {
    const binRel = pkg.bin["create-hashan-bot"];
    assert.equal(binRel, "bin/create-hashan-bot.js");
    const source = fs.readFileSync(binRel, "utf8");
    assert.ok(source.startsWith("#!/usr/bin/env node"));
    assert.notEqual(fs.statSync(binRel).mode & 0o111, 0, "bin file should be executable");
  });

  it("publish metadata is complete and points at HashanOx/Multi-platform-sdk", () => {
    assert.deepEqual([...pkg.files].sort(), ["bin", "dist", "templates"]);
    assert.equal(pkg.publishConfig.access, "public");
    assert.equal(pkg.license, "MPL-2.0");
    assert.match(fs.readFileSync("LICENSE", "utf8"), /Mozilla Public License Version 2\.0/);
    assert.equal(pkg.engines.node, ">=22");
    assert.equal(pkg.version.split(".")[0], "2");
    for (const sub of ["./legacy", "./tools"]) {
      assert.ok(pkg.exports[sub], `missing exports["${sub}"]`);
    }
    assert.match(pkg.repository.url, /HashanOx\/Multi-platform-sdk/);
    assert.match(pkg.homepage, /HashanOx\/Multi-platform-sdk/);
    for (const dir of ["bin", "templates", "dist/cjs", "dist/esm"]) {
      assert.ok(fs.existsSync(dir), `missing ${dir}`);
    }
  });

  it("keeps runtime dependencies clean and covers lib in the coverage gate", () => {
    assert.equal(pkg.dependencies["@types/node"], undefined);
    assert.ok(pkg.devDependencies["@types/node"]);
    assert.equal(pkg.dependencies.moment, undefined);
    assert.equal(pkg.dependencies["moment-timezone"], undefined);
    assert.match(pkg.scripts["test:coverage"], /dist\/cjs\/lib/);
  });

  it("development scripts and tooling are configured", () => {
    for (const script of [
      "build",
      "build:cjs",
      "build:esm",
      "typecheck",
      "lint",
      "lint:fix",
      "format",
      "format:check",
      "test",
      "test:only",
      "test:coverage",
      "verify",
      "prepublishOnly"
    ]) {
      assert.ok(pkg.scripts[script], `missing script: ${script}`);
    }
    for (const dep of ["eslint", "prettier", "typescript-eslint", "typescript"]) {
      assert.ok(pkg.devDependencies[dep], `missing devDependency: ${dep}`);
    }
  });

  it("repository hardening files exist", () => {
    for (const file of [
      "CONTRIBUTING.md",
      "SECURITY.md",
      "CHANGELOG.md",
      "CLAUDE.md",
      "AGENTS.md",
      ".prettierrc.json",
      ".prettierignore",
      ".editorconfig",
      ".gitignore",
      "eslint.config.mjs",
      ".github/workflows/ci.yml",
      ".github/workflows/publish.yml",
      ".github/workflows/codeql.yml",
      ".github/workflows/dependency-review.yml",
      ".github/dependabot.yml"
    ]) {
      assert.ok(fs.existsSync(file), `missing ${file}`);
    }
  });
});
