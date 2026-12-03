const crypto = require("crypto");

function keyFromEnvironment() {
  const key = Buffer.from(process.env.TOTP_ENC_KEY || "", "base64");
  if (key.length !== 32) throw new Error("TOTP_ENC_KEY must be 32 bytes encoded as base64");
  return key;
}

function encryptSecret(plaintext) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", keyFromEnvironment(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64");
}

function decryptSecret(payload) {
  const data = Buffer.from(payload);
  if (data.length < 29) throw new Error("Encrypted TOTP secret is malformed");
  const iv = data.subarray(0, 12);
  const tag = data.subarray(12, 28);
  const ciphertext = data.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", keyFromEnvironment(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

module.exports = { encryptSecret, decryptSecret };
