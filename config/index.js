const brand = require("./brand");
const net = require("net");

function required(name) {
  const value = process.env[name];
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

function config() {
  const memory = process.env.DEV_MEMORY_DB === "true";
  const nodeEnv = process.env.NODE_ENV || "development";
  const vercelPreviewOrigin = process.env.VERCEL_ENV === "preview" && process.env.VERCEL_URL
    ? `https://${process.env.VERCEL_URL}`
    : undefined;
  const vercelProductionOrigin = process.env.VERCEL_ENV === "production" && process.env.VERCEL_PROJECT_PRODUCTION_URL
    ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`
    : undefined;
  const vercelOrigin = vercelPreviewOrigin || process.env.ALLOWED_ORIGIN || vercelProductionOrigin;
  const cronKey = process.env.CRON_SECRET || process.env.CRON_KEY;
  if (nodeEnv === "production" && memory) throw new Error("DEV_MEMORY_DB must be false in production");
  if (!memory) required("DATABASE_URL");
  if (nodeEnv === "production") {
    if (required("SESSION_SECRET").length < 32) throw new Error("SESSION_SECRET must contain at least 32 characters");
    if (!vercelOrigin) required("ALLOWED_ORIGIN");
    required("TURNSTILE_SECRET");
    required("TURNSTILE_SITE_KEY");
    required("TOTP_ENC_KEY");
    required("HANDOFF_HMAC_KEYS");
    required("HANDOFF_HMAC_CURRENT");
    if (!cronKey) throw new Error("Missing required environment variable: CRON_SECRET");
    if (Buffer.byteLength(cronKey) < 32) throw new Error("CRON_SECRET must contain at least 32 bytes");
  }
  const hmacKeys = JSON.parse(process.env.HANDOFF_HMAC_KEYS || '{"v1":"local-development-hmac-secret"}');
  const hmacCurrent = process.env.HANDOFF_HMAC_CURRENT || "v1";
  if (!hmacKeys || typeof hmacKeys !== "object" || Array.isArray(hmacKeys) || !hmacKeys[hmacCurrent]) {
    throw new Error("HANDOFF_HMAC_CURRENT must identify a key in HANDOFF_HMAC_KEYS");
  }
  if (Object.keys(hmacKeys).some((keyId) => !/^[A-Za-z0-9_-]{1,32}$/.test(keyId))) {
    throw new Error("HANDOFF_HMAC_KEYS identifiers may contain only letters, digits, underscores and hyphens");
  }
  if (nodeEnv === "production" && Object.values(hmacKeys).some((key) => typeof key !== "string" || Buffer.byteLength(key) < 32)) {
    throw new Error("Each HANDOFF_HMAC_KEYS value must contain at least 32 bytes");
  }
  const allowedOrigin = vercelOrigin || "http://localhost:3000";
  let origin;
  try { origin = new URL(allowedOrigin); } catch { throw new Error("ALLOWED_ORIGIN must be an absolute URL"); }
  if (!["http:", "https:"].includes(origin.protocol) || origin.origin !== allowedOrigin) {
    throw new Error("ALLOWED_ORIGIN must contain only an origin (scheme, host and optional port)");
  }
  if (process.env.TOTP_ENC_KEY && Buffer.from(process.env.TOTP_ENC_KEY, "base64").length !== 32) {
    throw new Error("TOTP_ENC_KEY must be 32 bytes encoded as base64");
  }
  const trustProxy = process.env.TRUST_PROXY == null ? 1 : Number(process.env.TRUST_PROXY);
  if (!Number.isInteger(trustProxy) || trustProxy < 0 || trustProxy > 10) {
    throw new Error("TRUST_PROXY must be an integer from 0 to 10");
  }
  const adminIpAllowlist = (process.env.ADMIN_IP_ALLOWLIST || "").split(",").map((value) => value.trim()).filter(Boolean);
  if (adminIpAllowlist.some((ip) => net.isIP(ip) === 0)) throw new Error("ADMIN_IP_ALLOWLIST must contain comma-separated IP addresses");
  if ([brand.accent, brand.ink, brand.paper].some((color) => !/^#[0-9a-f]{6}$/i.test(color))) {
    throw new Error("Brand colors in config/brand.js must be six-digit hex values");
  }
  const photoRetentionDays = Number(process.env.PHOTO_RETENTION_DAYS || 90);
  const photoDailyCap = Number(process.env.PHOTO_DAILY_CAP || 300);
  const verifyMaxAgeDays = Number(process.env.VERIFY_MAX_AGE_DAYS || 90);
  if (![photoRetentionDays, photoDailyCap, verifyMaxAgeDays].every((value) => Number.isInteger(value) && value > 0)) {
    throw new Error("Photo and verification retention settings must be positive integers");
  }
  return {
    port: Number(process.env.PORT || 3000),
    nodeEnv,
    memory,
    databaseUrl: process.env.DATABASE_URL,
    allowedOrigin,
    trustProxy,
    adminIpAllowlist,
    sessionSecret: process.env.SESSION_SECRET || "local-development-session-secret",
    hmacKeys,
    hmacCurrent,
    verifyMaxAgeDays,
    photoRetentionDays,
    photoDailyCap,
    whatsappNumber: process.env.WHATSAPP_NUMBER || brand.whatsappNumber,
    turnstileSecret: process.env.TURNSTILE_SECRET,
    turnstileSiteKey: process.env.TURNSTILE_SITE_KEY,
    cronKey,
    adminApiKey: process.env.ADMIN_API_KEY,
    totpEncKey: process.env.TOTP_ENC_KEY,
    brand
  };
}

module.exports = config;
