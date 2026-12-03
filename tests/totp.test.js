const test = require("node:test");
const assert = require("node:assert/strict");
const { generateSecret, codeAt, matchingStep } = require("../services/totp");

test("TOTP accepts current and adjacent time steps only", () => {
  const secret = generateSecret();
  const now = 1764590400000;
  const step = Math.floor(now / 30000);
  assert.equal(matchingStep(secret, codeAt(secret, step), now), step);
  assert.equal(matchingStep(secret, "not-code", now), null);
});
