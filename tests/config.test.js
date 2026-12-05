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

test("Vercel production origin uses the project production hostname", () => {
  const values = {
    DEV_MEMORY_DB: "false",
    NODE_ENV: "production",
    VERCEL_ENV: "production",
    VERCEL_PROJECT_PRODUCTION_URL: "emmanprime-imports.vercel.app",
    DATABASE_URL: "postgresql://test",
    SESSION_SECRET: "s".repeat(32),
    TURNSTILE_SECRET: "test-secret",
    TURNSTILE_SITE_KEY: "test-site-key",
    TOTP_ENC_KEY: Buffer.alloc(32, 1).toString("base64"),
    HANDOFF_HMAC_KEYS: JSON.stringify({ v1: "h".repeat(32) }),
    HANDOFF_HMAC_CURRENT: "v1",
    CRON_SECRET: "c".repeat(32)
  };
  const keys = [...Object.keys(values), "ALLOWED_ORIGIN"];
  const previous = new Map(keys.map((key) => [key, process.env[key]]));
  for (const [key, value] of Object.entries(values)) process.env[key] = value;
  delete process.env.ALLOWED_ORIGIN;

  try {
    assert.equal(loadConfig().allowedOrigin, "https://emmanprime-imports.vercel.app");
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
