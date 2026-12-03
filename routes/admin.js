const express = require("express");
const crypto = require("crypto");
const argon2 = require("argon2");
const { rateLimit, ipKeyGenerator } = require("express-rate-limit");
const qrcode = require("qrcode");
const multer = require("multer");
const { z } = require("zod");
const { matchingStep, generateSecret } = require("../services/totp");
const { decryptSecret, encryptSecret } = require("../services/secret-encryption");
const verifyTurnstile = require("../middleware/turnstile");
const { secureEqual } = require("../middleware/request-protection");
const { verifyMessage } = require("../services/handoff-verification");
const { normalizePhoto } = require("../services/images");

const router = express.Router();
const productImageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });

function checkAdminNetwork(req, res, next) {
  const allowlist = req.app.locals.config.adminIpAllowlist;
  if (!allowlist.length) return next();
  const clientIp = req.get("cf-connecting-ip");
  if (!clientIp || !allowlist.includes(clientIp)) {
    return res.status(403).json({ error: "Admin access is not available from this network" });
  }
  next();
}

const loginLimit = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => ipKeyGenerator(req.get("cf-connecting-ip") || req.ip),
  message: { error: "Too many sign-in attempts. Try again later." }
});
const loginSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(1).max(1024),
  code: z.string().regex(/^\d{6}$/),
  turnstileToken: z.string().optional()
});
const productSchema = z.object({
  sku: z.string().regex(/^[A-Z0-9-]{1,32}$/),
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(120),
  name: z.string().trim().min(1).max(160),
  description: z.string().trim().max(4000),
  category_id: z.string().min(1).max(64),
  cost_cny_fen: z.number().int().min(0).max(1000000000),
  weight_kg: z.number().finite().min(0).max(100000),
  cbm: z.number().finite().min(0).max(100000),
  shipping_mode: z.enum(["air", "sea", "both"]).default("both"),
  moq: z.number().int().min(1).max(100000),
  availability: z.enum(["in_stock", "pre_order"]),
  lead_time_days_min: z.number().int().min(0).max(3650).default(7),
  lead_time_days_max: z.number().int().min(0).max(3650).default(14),
  margin_pct_override: z.number().finite().min(0).max(10000).nullable().optional(),
  margin_flat_override_pesewas: z.number().int().min(0).max(1000000000).nullable().optional(),
  published: z.boolean(),
  options: z.array(z.object({
    name: z.string().trim().min(1).max(80),
    values: z.array(z.string().trim().min(1).max(80)).min(1).max(50)
  })).max(30).default([])
}).refine((value) => value.lead_time_days_min <= value.lead_time_days_max);
const categorySchema = z.object({
  parent_id: z.string().min(1).max(64).nullable().optional(),
  name: z.string().trim().min(1).max(80),
  slug: z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(80),
  sort: z.number().int().min(0).max(100000),
  margin_pct: z.number().finite().min(0).max(10000).nullable(),
  margin_flat_pesewas: z.number().int().min(0).max(1000000000)
});
const settingsSchema = z.object({
  cny_ghs_rate: z.number().finite().positive().max(100000),
  air_per_kg_ghs: z.number().finite().nonnegative().max(100000),
  sea_per_cbm_ghs: z.number().finite().nonnegative().max(10000000),
  round_to_ghs: z.number().int().positive().max(100000),
  default_margin_pct: z.number().finite().nonnegative().max(10000),
  default_margin_flat_pesewas: z.number().int().nonnegative().max(1000000000),
  whatsapp_number: z.string().regex(/^\d{8,15}$/),
  photo_retention_days: z.number().int().min(1).max(3650)
}).partial().refine((value) => Object.keys(value).length > 0);
const inviteSchema = z.object({
  email: z.string().email().max(254),
  role: z.enum(["owner", "staff"])
});
const setupSchema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{40,60}$/),
  password: z.string().min(12).max(1024),
  code: z.string().regex(/^\d{6}$/)
});
const dummyHash = argon2.hash(crypto.randomBytes(32).toString("hex"));

function regenerateSession(req) {
  return new Promise((resolve, reject) => {
    req.session.regenerate((error) => error ? reject(error) : resolve());
  });
}

function destroySession(req) {
  return new Promise((resolve, reject) => {
    req.session.destroy((error) => error ? reject(error) : resolve());
  });
}

async function requireAdmin(req, res, next) {
  if (!req.session.adminUserId) return res.status(401).json({ error: "Sign-in required" });
  if (!req.session.mfaComplete) return res.status(403).json({ error: "Authenticator verification required" });
  if (Date.now() - req.session.createdAt > 8 * 60 * 60 * 1000) {
    await destroySession(req);
    res.clearCookie("ep.sid");
    return res.status(401).json({ error: "Session expired. Sign in again." });
  }
  if (req.app.locals.config.adminIpAllowlist.length) {
    const clientIp = req.get("cf-connecting-ip");
    if (!clientIp || !req.app.locals.config.adminIpAllowlist.includes(clientIp)) return res.status(403).json({ error: "Admin access is not available from this network" });
  }
  const account = await req.app.locals.db.getAdminById(req.session.adminUserId);
  if (!account || !account.active) {
    await destroySession(req);
    res.clearCookie("ep.sid");
    return res.status(401).json({ error: "Sign-in required" });
  }
  req.session.role = account.role;
  next();
}

router.post("/login", checkAdminNetwork, loginLimit, verifyTurnstile, async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(401).json({ error: "Email, password or authenticator code is incorrect" });
  const { email, password, code } = parsed.data;
  const normalizedEmail = email.trim().toLowerCase();
  const user = await req.app.locals.db.getAdminByEmail(normalizedEmail);
  const passwordHash = user ? user.password_hash : await dummyHash;
  let passwordValid = false;
  try { passwordValid = await argon2.verify(passwordHash, password); } catch { passwordValid = false; }
  const locked = user && user.locked_until && new Date(user.locked_until).getTime() > Date.now();
  let step = null;
  if (user && user.active && user.totp_secret_enc) {
    const secret = decryptSecret(user.totp_secret_enc);
    step = matchingStep(secret, code);
  }
  if (!user || !user.active || locked || !passwordValid || step === null) {
    await req.app.locals.db.recordAdminFailure(normalizedEmail);
    return res.status(401).json({ error: "Email, password or authenticator code is incorrect" });
  }
  const accepted = await req.app.locals.db.consumeTotpStep(user.id, step);
  if (!accepted) {
    await req.app.locals.db.recordAdminFailure(normalizedEmail);
    return res.status(401).json({ error: "Email, password or authenticator code is incorrect" });
  }
  await req.app.locals.db.resetAdminFailures(user.id);
  await regenerateSession(req);
  req.session.adminUserId = user.id;
  req.session.role = user.role;
  req.session.mfaComplete = true;
  req.session.createdAt = Date.now();
  req.session.csrfToken = crypto.randomBytes(32).toString("base64url");
  res.set("Cache-Control", "no-store");
  res.json({ ok: true, role: user.role, csrfToken: req.session.csrfToken });
});

router.get("/setup-info", async (req, res) => {
  const token = typeof req.query.token === "string" ? req.query.token : "";
  if (!/^[A-Za-z0-9_-]{40,60}$/.test(token)) return res.status(400).json({ error: "Invitation is invalid or expired" });
  const tokenHash = crypto.createHash("sha256").update(token).digest("hex");
  const invite = await req.app.locals.db.getAdminByInviteHash(tokenHash);
  if (!invite) return res.status(400).json({ error: "Invitation is invalid or expired" });
  const secret = decryptSecret(invite.totp_secret_enc);
  const brandName = req.app.locals.config.brand.name;
  const uri = `otpauth://totp/${encodeURIComponent(`${brandName}:${invite.email}`)}?secret=${secret}&issuer=${encodeURIComponent(brandName)}&algorithm=SHA1&digits=6&period=30`;
  res.set("Cache-Control", "no-store");
  res.set("Referrer-Policy", "no-referrer");
  res.json({ email: invite.email, qrDataUrl: await qrcode.toDataURL(uri) });
});

router.post("/setup", async (req, res) => {
  const parsed = setupSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invitation details are invalid" });
  const tokenHash = crypto.createHash("sha256").update(parsed.data.token).digest("hex");
  const invite = await req.app.locals.db.getAdminByInviteHash(tokenHash);
  if (!invite) return res.status(400).json({ error: "Invitation is invalid or expired" });
  const step = matchingStep(decryptSecret(invite.totp_secret_enc), parsed.data.code);
  if (step === null) return res.status(400).json({ error: "Authenticator code is invalid" });
  const completed = await req.app.locals.db.completeAdminInvite({
    id: invite.id,
    invite_token_hash: tokenHash,
    password_hash: await argon2.hash(parsed.data.password, { type: argon2.argon2id }),
    totp_step: step
  });
  if (!completed) return res.status(400).json({ error: "Invitation is invalid or expired" });
  res.status(201).json({ ok: true, message: "Account setup is complete. Sign in with your password and authenticator code." });
});

router.post("/cleanup", async (req, res) => {
  const expected = req.app.locals.config.cronKey;
  if (!secureEqual(req.get("x-cron-key"), expected)) return res.status(401).json({ error: "Unauthorized" });
  const deleted = await req.app.locals.db.cleanupExpiredPhotos();
  res.json({ deleted });
});

router.use(requireAdmin);

router.get("/status", (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ ok: true, mfa: true, role: req.session.role });
});

router.post("/logout", async (req, res) => {
  await destroySession(req);
  res.clearCookie("ep.sid", { httpOnly: true, secure: req.app.locals.config.nodeEnv === "production", sameSite: "strict" });
  res.status(204).end();
});

router.get("/photos", async (req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ photos: await req.app.locals.db.listPhotos() });
});

router.get("/photos/:id", async (req, res) => {
  if (!/^PH-[A-Z2-9]{8}$/.test(req.params.id)) return res.status(404).json({ error: "Photo not found" });
  const photo = await req.app.locals.db.getPhoto(req.params.id);
  if (!photo) return res.status(404).json({ error: "Photo not found" });
  res.set("Cache-Control", "no-store");
  res.set("X-Content-Type-Options", "nosniff");
  res.type(photo.mime).send(photo.data);
});

router.post("/photos/:id/pin", async (req, res) => {
  if (!/^PH-[A-Z2-9]{8}$/.test(req.params.id) || typeof req.body.pinned !== "boolean") {
    return res.status(400).json({ error: "Invalid photo update" });
  }
  const changed = await req.app.locals.db.setPhotoPinned(req.params.id, req.body.pinned, req.session.adminUserId);
  if (!changed) return res.status(404).json({ error: "Photo not found" });
  res.json({ ok: true });
});

router.delete("/photos/:id", async (req, res) => {
  if (!/^PH-[A-Z2-9]{8}$/.test(req.params.id)) return res.status(404).json({ error: "Photo not found" });
  const deleted = await req.app.locals.db.deletePhoto(req.params.id, req.session.adminUserId);
  if (!deleted) return res.status(404).json({ error: "Photo not found" });
  res.status(204).end();
});

router.get("/audit", async (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
  res.set("Cache-Control", "no-store");
  res.json({ entries: await req.app.locals.db.getAuditLogs(limit) });
});

router.get("/categories", async (req, res) => {
  const { categories } = await req.app.locals.db.getCatalog();
  res.json({ categories });
});

router.post("/categories", async (req, res) => {
  const parsed = categorySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Category details are invalid" });
  if (parsed.data.parent_id) {
    const { categories } = await req.app.locals.db.getCatalog();
    const parent = categories.find((category) => category.id === parsed.data.parent_id);
    if (!parent || parent.parent_id) return res.status(400).json({ error: "Categories may have only two levels" });
  }
  const category = await req.app.locals.db.saveCategory(parsed.data, req.session.adminUserId);
  res.json({ category });
});

router.get("/products", async (req, res) => {
  res.json({ products: await req.app.locals.db.getAdminProducts() });
});

router.get("/products/:sku/images", async (req, res) => {
  const images = await req.app.locals.db.getProductImagesBySku(req.params.sku);
  if (!images) return res.status(404).json({ error: "Product not found" });
  res.json({ images });
});

router.post("/products/:sku/images", productImageUpload.single("image"), async (req, res) => {
  if (!req.file) return res.status(400).json({ error: "Select one product image" });
  const image = await normalizePhoto(req.file);
  const saved = await req.app.locals.db.storeProductImage(req.params.sku, image, req.session.adminUserId);
  if (!saved) return res.status(404).json({ error: "Product not found" });
  res.status(201).json({ image: saved });
});

router.post("/products", async (req, res) => {
  const parsed = productSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Product details are invalid" });
  const { categories } = await req.app.locals.db.getCatalog();
  if (!categories.some((category) => category.id === parsed.data.category_id)) {
    return res.status(400).json({ error: "Choose an existing category" });
  }
  const product = await req.app.locals.db.saveProduct(parsed.data, req.session.adminUserId);
  res.json({ product });
});

router.get("/settings", async (req, res) => {
  const { settings } = await req.app.locals.db.getCatalog();
  res.set("Cache-Control", "no-store");
  res.json({ settings });
});

router.patch("/settings", async (req, res) => {
  const parsed = settingsSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Settings are invalid" });
  await req.app.locals.db.updateSettings(parsed.data, req.session.adminUserId);
  const { settings } = await req.app.locals.db.getCatalog();
  res.json({ settings });
});

router.post("/cutoffs", async (req, res) => {
  const schema = z.object({
    id: z.string().optional(),
    mode: z.enum(["air", "sea"]),
    closes_on: z.iso.date(),
    eta_text: z.string().max(160).optional()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Shipment cutoff is invalid" });
  const cutoff = await req.app.locals.db.saveCutoff(parsed.data, req.session.adminUserId);
  res.json({ cutoff });
});

router.get("/cutoffs", async (req, res) => {
  res.json({ cutoffs: await req.app.locals.db.getCutoffs() });
});

router.get("/demand", async (req, res) => {
  res.json({ products: await req.app.locals.db.getDemand() });
});

router.post("/verify", async (req, res) => {
  const parsed = z.object({ message: z.string().min(1).max(12000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Message is required" });
  const result = verifyMessage(
    parsed.data.message,
    req.app.locals.config.hmacKeys,
    req.app.locals.config.verifyMaxAgeDays
  );
  const photoAvailable = result.photoRef ? await req.app.locals.db.hasPhoto(result.photoRef) : false;
  res.json({ status: result.status, photoRef: result.photoRef, photoAvailable });
});

router.post("/users/invite", async (req, res) => {
  if (req.session.role !== "owner") return res.status(403).json({ error: "Owner access required" });
  const parsed = inviteSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invitation details are invalid" });
  const token = crypto.randomBytes(32).toString("base64url");
  const secret = generateSecret();
  try {
    await req.app.locals.db.createAdminInvite({
      email: parsed.data.email.trim().toLowerCase(),
      role: parsed.data.role,
      password_hash: await argon2.hash(crypto.randomBytes(32).toString("hex"), { type: argon2.argon2id }),
      totp_secret_enc: Buffer.from(encryptSecret(secret), "base64"),
      invite_token_hash: crypto.createHash("sha256").update(token).digest("hex")
    }, req.session.adminUserId);
  } catch (error) {
    if (error.message.includes("active account")) return res.status(409).json({ error: error.message });
    throw error;
  }
  res.status(201).json({
    setupUrl: `${req.app.locals.config.allowedOrigin}/admin-setup.html?token=${encodeURIComponent(token)}`,
    expiresInHours: 24
  });
});

router.get("/users", async (req, res) => {
  if (req.session.role !== "owner") return res.status(403).json({ error: "Owner access required" });
  res.json({ users: await req.app.locals.db.listAdmins() });
});

router.patch("/users/:id", async (req, res) => {
  if (req.session.role !== "owner") return res.status(403).json({ error: "Owner access required" });
  const parsed = z.object({ role: z.enum(["owner", "staff"]), active: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Account update is invalid" });
  try {
    await req.app.locals.db.updateAdminRole({ id: req.params.id, ...parsed.data }, req.session.adminUserId);
  } catch (error) {
    if (error.message.includes("two active owners") || error.message.includes("own account")) return res.status(409).json({ error: error.message });
    throw error;
  }
  res.json({ ok: true });
});

router.post("/users/:id/reset-totp", async (req, res) => {
  if (req.session.role !== "owner") return res.status(403).json({ error: "Owner access required" });
  const token = crypto.randomBytes(32).toString("base64url");
  const secret = generateSecret();
  let account;
  try {
    account = await req.app.locals.db.resetAdminTotp({
      id: req.params.id,
      totp_secret_enc: Buffer.from(encryptSecret(secret), "base64"),
      invite_token_hash: crypto.createHash("sha256").update(token).digest("hex")
    }, req.session.adminUserId);
  } catch (error) {
    if (error.message.includes("two active owners")) return res.status(409).json({ error: error.message });
    throw error;
  }
  res.json({
    email: account.email,
    setupUrl: `${req.app.locals.config.allowedOrigin}/admin-setup.html?token=${encodeURIComponent(token)}`,
    expiresInHours: 24
  });
});

module.exports = router;
