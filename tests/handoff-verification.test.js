const test = require("node:test");
const assert = require("node:assert/strict");
const { createCode, formatCode } = require("../services/hmac");
const { verifyMessage } = require("../services/handoff-verification");

const keys = { active: "example-verification-secret-32-bytes-minimum" };
const timestamp = 1764590400;
const ref = "EP-1A2B3C4D";
const canonical = `v1|active|${timestamp}|${ref}|EP-0001:2:1500|${require("node:crypto").createHash("sha256").update("").digest("hex")}|`;
const code = formatCode(createCode(keys, "active", canonical));
const message = [
  `Request ${ref}`,
  "EP-0001 x 2 @ GH₵15.00",
  "Total (before confirmation): GH₵30.00",
  "Prices subject to confirmation.",
  `Sent ${new Date(timestamp * 1000).toISOString().replace("T", " ").slice(0, 16)} UTC`,
  "Key: active",
  `Check: ${code}`
].join("\n");

test("handoff message round trip verifies, edits and expiry are detected", () => {
  const now = timestamp * 1000 + 1000;
  assert.equal(verifyMessage(message, keys, 90, now).status, "VALID");
  assert.equal(verifyMessage(message.replace("x 2", "x 3"), keys, 90, now).status, "ALTERED");
  assert.equal(verifyMessage(message.replace("GH₵30.00", "GH₵31.00"), keys, 90, now).status, "ALTERED");
  assert.equal(verifyMessage(message, keys, 1, now + 2 * 86400000).status, "EXPIRED");
});

test("shipping method is included in handoff verification", () => {
  const seaCanonical = `v1|active|${timestamp}|${ref}|EP-0001:2:1500:sea|${require("node:crypto").createHash("sha256").update("").digest("hex")}|`;
  const seaCode = formatCode(createCode(keys, "active", seaCanonical));
  const seaMessage = message.replace("EP-0001 x 2 @ GH₵15.00", "EP-0001 x 2 @ GH₵15.00 [SEA CARGO]").replace(code, seaCode);
  assert.equal(verifyMessage(seaMessage, keys, 90, timestamp * 1000 + 1000).status, "VALID");
  assert.equal(verifyMessage(seaMessage.replace("[SEA CARGO]", "[AIR]"), keys, 90, timestamp * 1000 + 1000).status, "ALTERED");
});
