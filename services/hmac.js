const crypto = require("crypto");

function base32Encode(input) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "", output = "";
  for (const byte of input) bits += byte.toString(2).padStart(8, "0");
  for (let i = 0; i < bits.length; i += 5) {
    output += alphabet[parseInt((bits.slice(i, i + 5).padEnd(5, "0")), 2)];
  }
  return output;
}

function createCode(keys, keyId, canonical) {
  const secret = keys[keyId];
  if (!secret) throw new Error("Unknown HMAC key");
  return base32Encode(crypto.createHmac("sha256", secret).update(canonical).digest()).slice(0, 10);
}

function formatCode(code) {
  return `${code.slice(0, 4)}-${code.slice(4, 8)}-${code.slice(8)}`;
}

function verifyCode(keys, keyId, canonical, presented) {
  if (!keys[keyId]) return false;
  const expected = createCode(keys, keyId, canonical);
  const a = Buffer.from(expected);
  const b = Buffer.from(presented.replace(/-/g, ""));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

module.exports = { base32Encode, createCode, formatCode, verifyCode };
