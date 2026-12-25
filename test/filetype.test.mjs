import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { fileTypeFromBuffer } from "../dist/cjs/sdk/common/filetype.js";

// 1x1 transparent PNG
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64"
);

describe("fileTypeFromBuffer", () => {
  it("detects a PNG through file-type v22 (ESM) from the CJS build", async () => {
    const type = await fileTypeFromBuffer(PNG);
    assert.equal(type.mime, "image/png");
    assert.equal(type.ext, "png");
  });

  it("returns null for unknown data", async () => {
    assert.equal(await fileTypeFromBuffer(Buffer.from("just some plain text")), null);
  });
});
