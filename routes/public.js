const express = require("express");
const crypto = require("crypto");
const rateLimit = require("express-rate-limit");
const multer = require("multer");
const { z } = require("zod");
const { calculatePrice, getShippingOptions, scaledInteger } = require("../services/pricing");
const { createCode, formatCode } = require("../services/hmac");
const verifyTurnstile = require("../middleware/turnstile");
const { createPhotoId, normalizePhoto } = require("../services/images");

const router = express.Router();
const handoffLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false });
const eventLimit = rateLimit({ windowMs: 60 * 1000, limit: 60, standardHeaders: true, legacyHeaders: false });
const photoLimit = rateLimit({ windowMs: 60 * 60 * 1000, limit: 5, standardHeaders: true, legacyHeaders: false });
const photoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024, files: 1 } });
const itemSchema = z.object({
  sku: z.string().regex(/^[A-Z0-9-]{1,32}$/),
  qty: z.number().int().min(1).max(999),
  shippingMode: z.enum(["air", "sea"]).optional(),
  option: z.string().max(80).optional()
});
const customSchema = z.object({
  description: z.string().trim().min(1).max(500),
  link: z.string().trim().max(500).url().refine((value) => ["http:", "https:"].includes(new URL(value).protocol)).optional(),
  qty: z.number().int().min(1).max(999),
  budgetGhs: z.number().finite().min(0).max(10000000).optional(),
  shippingMode: z.enum(["air", "sea"]).optional()
});
const handoffSchema = z.object({
  items: z.array(itemSchema).min(1).max(50).optional(),
  custom: customSchema.optional(),
  photoRef: z.string().regex(/^PH-[A-Z2-9]{8}$/).optional(),
  turnstileToken: z.string().optional()
}).refine((value) => Boolean(value.items) !== Boolean(value.custom), "Provide either items or a custom request")
  .refine((value) => !value.photoRef || Boolean(value.custom), "Photos are only accepted with custom requests");

function formatGhs(pesewas) {
  const amount = BigInt(pesewas);
  const whole = amount / 100n;
  const fraction = String(amount % 100n).padStart(2, "0");
  return `${whole}.${fraction}`;
}

function publicProduct(row, categories, settings, primaryImage) {
  const shippingOptions = getShippingOptions(row);
  const defaultOption = shippingOptions[0];
  return {
    id: row.id,
    sku: row.sku,
    slug: row.slug,
    name: row.name,
    description: row.description,
    categoryId: row.category_id,
    pricePesewas: calculatePrice(row, categories, settings),
    moq: row.moq,
    shippingMode: "both",
    shippingOptions,
    image: primaryImage ? {
      url: `/api/image/${primaryImage.id}`,
      width: primaryImage.width,
      height: primaryImage.height
    } : null,
    availability: row.availability,
    leadTimeDaysMin: defaultOption.leadTimeDaysMin,
    leadTimeDaysMax: defaultOption.leadTimeDaysMax,
    inStock: row.availability === "in_stock"
  };
}

router.get("/site-config", async (req, res) => {
  const { brand, turnstileSiteKey } = req.app.locals.config;
  const { settings } = await req.app.locals.db.getCatalog();
  res.set("Cache-Control", "no-store");
  res.json({
    brand: { name: brand.name, logoPath: brand.logoPath, accent: brand.accent },
    turnstileSiteKey: turnstileSiteKey || null,
    photoRetentionDays: Number(settings.photo_retention_days || req.app.locals.config.photoRetentionDays),
    whatsappNumber: String(settings.whatsapp_number || req.app.locals.config.whatsappNumber)
  });
});

router.get("/catalog", async (req, res) => {
  const db = req.app.locals.db;
  const category = typeof req.query.category === "string" ? req.query.category : "";
  const search = typeof req.query.search === "string" ? req.query.search.trim().slice(0, 100).toLowerCase() : "";
  const catalog = await db.getCatalog();
  let products = catalog.products;
  if (category) {
    const selected = catalog.categories.find((row) => row.id === category || row.slug === category);
    const categoryIds = selected
      ? new Set([selected.id, ...catalog.categories.filter((row) => row.parent_id === selected.id).map((row) => row.id)])
      : new Set();
    products = selected ? products.filter((product) => categoryIds.has(product.category_id)) : [];
  }
  if (search) products = products.filter((product) => `${product.name} ${product.sku}`.toLowerCase().includes(search));
  res.json({
    categories: catalog.categories.map((category) => ({
      id: category.id,
      parent_id: category.parent_id,
      name: category.name,
      slug: category.slug,
      sort: category.sort
    })),
    products: products.map((row) => publicProduct(row, catalog.categories, catalog.settings, catalog.primaryImages.get(row.id))),
    pricesUpdatedAt: catalog.settings.prices_updated_at,
    shipmentCutoffs: catalog.cutoffs
  });
});

router.get("/product/:slug", async (req, res) => {
  const db = req.app.locals.db;
  const row = await db.getProductBySlug(req.params.slug);
  if (!row) return res.status(404).json({ error: "Product not found" });
  const catalog = await db.getCatalog();
  const result = publicProduct(row, catalog.categories, catalog.settings, catalog.primaryImages.get(row.id));
  result.options = await db.getProductOptions(row.id);
  res.json({ product: result });
});

router.get("/image/:id", async (req, res) => {
  const image = await req.app.locals.db.getPublicProductImage(req.params.id);
  if (!image) return res.status(404).json({ error: "Image not found" });
  res.set("Cache-Control", "public, max-age=3600");
  res.set("X-Content-Type-Options", "nosniff");
  res.type("image/webp").send(image.data);
});

router.post("/event", eventLimit, async (req, res) => {
  const db = req.app.locals.db;
  const { productId, event } = req.body || {};
  if (typeof productId !== "string" || !["add", "handoff"].includes(event)) {
    return res.status(400).json({ error: "Invalid event" });
  }
  const accepted = await db.incrementEvent(productId, event);
  if (!accepted) return res.status(400).json({ error: "Invalid event" });
  res.status(204).end();
});

router.post("/photo", photoLimit, photoUpload.single("photo"), verifyTurnstile, async (req, res) => {
  const file = req.file;
  if (!file) return res.status(400).json({ error: "Select one reference photo" });
  const photo = await normalizePhoto(file);
  const config = req.app.locals.config;
  const { settings } = await req.app.locals.db.getCatalog();
  const retentionDays = Number(settings.photo_retention_days || config.photoRetentionDays);
  let photoRef = null;
  for (let attempt = 0; attempt < 3 && !photoRef; attempt += 1) {
    photoRef = await req.app.locals.db.storePhoto(
      { ...photo, id: createPhotoId() },
      retentionDays,
      config.photoDailyCap
    );
    if (!photoRef && attempt < 2) {
      const dailyCount = await req.app.locals.db.getPhotoCountToday();
      if (dailyCount >= config.photoDailyCap) return res.status(429).json({ error: "Photo upload limit reached for today" });
    }
  }
  if (!photoRef) return res.status(503).json({ error: "Could not store photo. Try again." });
  res.status(201).json({ photoRef });
});

router.post("/handoff", handoffLimit, verifyTurnstile, async (req, res) => {
  const db = req.app.locals.db;
  const validation = handoffSchema.safeParse(req.body);
  if (!validation.success) return res.status(400).json({ error: "Request details are invalid" });
  const body = validation.data;
  if (body.photoRef && !(await db.hasPhoto(body.photoRef))) {
    return res.status(400).json({ error: "The reference photo has expired or is unavailable" });
  }
  const lines = [];
  const itemCanon = [];
  let total = 0n;
  let customText = "";

  const catalog = await db.getCatalog();
  if (body.items) {
    if (new Set(body.items.map((item) => item.sku)).size !== body.items.length) {
      return res.status(400).json({ error: "Each product can only appear once in a request" });
    }
    const products = await db.getPublishedProductsBySkus(body.items.map((item) => item.sku));
    if (products.length !== new Set(body.items.map((item) => item.sku)).size) {
      return res.status(400).json({ error: "Unknown or unpublished SKU" });
    }
    const bySku = new Map(products.map((product) => [product.sku, product]));
    for (const item of body.items) {
      const product = bySku.get(item.sku);
      if (item.qty < product.moq) return res.status(400).json({ error: "Quantity is below MOQ", sku: item.sku });
      const options = getShippingOptions(product);
      const selectedMode = item.shippingMode || (options.length === 1 ? options[0].mode : null);
      const selectedOption = options.find((option) => option.mode === selectedMode);
      if (!selectedOption) {
        return res.status(400).json({ error: options.length > 1 ? "Choose air or sea cargo for each product" : "Selected shipping method is unavailable", sku: item.sku });
      }
      const unit = calculatePrice(product, catalog.categories, catalog.settings);
      total += BigInt(unit) * BigInt(item.qty);
      const option = item.option ? ` [${item.option.replace(/[\u0000-\u001f\u007f]/g, " ")}]` : "";
      const methodLabel = selectedOption.mode === "sea" ? "SEA CARGO" : "AIR";
      lines.push(`${product.sku} x ${item.qty} @ GH\u20B5${formatGhs(unit)} [${methodLabel}]${option}`);
      itemCanon.push(`${product.sku}:${item.qty}:${unit}:${selectedOption.mode}`);
    }
    for (const item of body.items) {
      await db.incrementEvent(bySku.get(item.sku).id, "handoff");
    }
  } else {
    const custom = body.custom;
    let line = `Custom: ${custom.description.replace(/[\u0000-\u001f\u007f]/g, " ")}`;
    if (custom.link) line += ` | ${custom.link}`;
    line += ` | qty ${custom.qty}`;
    if (custom.shippingMode) line += ` | shipping ${custom.shippingMode === "sea" ? "sea cargo" : "air"}`;
    if (custom.budgetGhs != null) line += ` | budget GH\u20B5${formatGhs(scaledInteger(custom.budgetGhs, 100))}`;
    lines.push(line);
    customText = line.slice("Custom: ".length);
  }

  const ts = Math.floor(Date.now() / 60000) * 60;
  const ref = `EP-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  const photoRef = body.photoRef || "";
  const keyId = req.app.locals.config.hmacCurrent;
  const canonical = `v1|${keyId}|${ts}|${ref}|${itemCanon.sort().join(";")}|${crypto.createHash("sha256").update(customText).digest("hex")}|${photoRef}`;
  const code = createCode(req.app.locals.config.hmacKeys, keyId, canonical);
  const message = [
    `Request ${ref}`,
    ...lines,
    total > 0n ? `Goods subtotal (shipping not included): GH\u20B5${formatGhs(total)}` : null,
    photoRef ? `Photo: ${photoRef}` : null,
    "Goods prices are subject to confirmation. Shipping is charged separately based on the goods' weight.",
    `Sent ${new Date(ts * 1000).toISOString().replace("T", " ").slice(0, 16)} UTC`,
    `Key: ${keyId}`,
    `Check: ${formatCode(code)}`
  ].filter(Boolean).join("\n");
  const whatsappNumber = String(catalog.settings.whatsapp_number || req.app.locals.config.whatsappNumber);
  if (!/^\d{8,15}$/.test(whatsappNumber)) throw new Error("Configured WhatsApp number is invalid");
  const waUrl = `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(message)}`;
  res.json({ waUrl, ref, message });
});

module.exports = router;
