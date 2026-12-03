const test = require("node:test");
const assert = require("node:assert/strict");
const loadConfig = require("../config");

test("Vercel preview origin uses the deployment hostname", () => {
  const keys = ["DEV_MEMORY_DB", "NODE_ENV", "VERCEL_ENV", "VERCEL_URL", "ALLOWED_ORIGIN"];
  const previous = new Map(keys.map((key) => [key, process.env[key]]));
  process.env.DEV_MEMORY_DB = "true";
  process.env.NODE_ENV = "development";
  process.env.VERCEL_ENV = "preview";
  process.env.VERCEL_URL = "emmanprime-review-abc.vercel.app";
  delete process.env.ALLOWED_ORIGIN;

  try {
    assert.equal(loadConfig().allowedOrigin, "https://emmanprime-review-abc.vercel.app");
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
