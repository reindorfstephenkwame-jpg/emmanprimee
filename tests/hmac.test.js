const test = require("node:test");
const assert = require("node:assert/strict");
const { createCode, formatCode, verifyCode } = require("../services/hmac");

test("HMAC round trip verifies", () => {
  const keys = { v1: "test-secret" };
  const canonical = "v1|v1|123456|EP-1234|EP-0001:2:5000|abc|";
  const code = createCode(keys, "v1", canonical);
  assert.equal(verifyCode(keys, "v1", canonical, code), true);
  assert.match(formatCode(code), /^[A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{2}$/);
});

test("tampering fails verification", () => {
  const keys = { v1: "test-secret" };
  const canonical = "v1|v1|123456|EP-1234|EP-0001:2:5000|abc|";
  const code = createCode(keys, "v1", canonical);
  assert.equal(verifyCode(keys, "v1", canonical.replace(":2:", ":3:"), code), false);
});
