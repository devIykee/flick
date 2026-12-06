import { createHash } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";

import { PERPS_IX_DISCRIMINATORS } from "../src/perps.js";
import { RESOLVE_WITH_PYTH_DISCRIMINATOR } from "../src/predictions.js";

const derive = (name: string) =>
  Uint8Array.from(createHash("sha256").update(`global:${name}`).digest().subarray(0, 8));

test("precomputed Anchor discriminators match sha256(global:<name>)", () => {
  for (const [name, bytes] of Object.entries(PERPS_IX_DISCRIMINATORS)) {
    assert.deepEqual(bytes, derive(name), name);
  }
  assert.deepEqual(RESOLVE_WITH_PYTH_DISCRIMINATOR, derive("resolve_with_pyth"));
});
