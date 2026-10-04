const assert = require("node:assert/strict");
const { rmSync } = require("node:fs");
const { resolve } = require("node:path");

const output = resolve(".runtime-smoke");
try {
  for (const entrypoint of ["bot", "google-oauth", "health", "home", "privacy-policy", "terms"]) {
    const loaded = require(resolve(output, "api", `${entrypoint}.js`));
    assert.equal(typeof loaded.default, "function", `${entrypoint} must export a handler`);
  }
  console.log("Compiled production entrypoints load successfully");
} finally {
  rmSync(output, { recursive: true, force: true });
}
