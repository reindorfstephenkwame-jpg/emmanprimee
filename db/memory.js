const seed = require("./seed-data");
const crypto = require("crypto");
const brand = require("../config/brand");

class MemoryDb {
  constructor(config = {}) {
    this.categories = seed.categories.map((row) => ({ ...row }));
    this.products = seed.products.map((row) => ({ ...row, options: [] }));
    this.photos = new Map();
    this.events = [];
    this.adminUsers = [];
    this.auditLogs = [];
    this.cutoffs = [];
    this.productImages = [];
    this.settings = {
      cny_ghs_rate: 2,
      air_per_kg_ghs: 35,
      sea_per_cbm_ghs: 1800,
      round_to_ghs: 5,
      default_margin_pct: 15,
      default_margin_flat_pesewas: 0,
      whatsapp_number: config.whatsappNumber || brand.whatsappNumber,
      prices_updated_at: "2026-12-01",
      photo_retention_days: 90
    };
  }
  async query(text, params = []) {
    const normal = text.replace(/\s+/g, " ").trim();
    if (normal === "SELECT 1") return { rows: [{ "?column?": 1 }] };
    throw new Error(`Unsupported memory query: ${normal}`);
  }
  async getCatalog() {
    return {
      categories: this.categories,
      products: this.products.filter((product) => product.published),
      settings: this.settings,
      cutoffs: this.cutoffs.filter((row) => row.active),
      primaryImages: this.getProductPrimaryImages()
    };
  }
  async getProductBySlug(slug) {
    return this.products.find((product) => product.slug === slug && product.published) || null;
  }
  getProductPrimaryImages() {
    const images = new Map();
    for (const image of this.productImages) if (image.is_primary) images.set(image.product_id, image);
    return images;
  }
  async getPublicProductImage(id) {
    const image = this.productImages.find((row) => row.id === id);
    return image && this.products.some((product) => product.id === image.product_id && product.published) ? image : null;
  }
  async getProductImagesBySku(sku) {
    const product = this.products.find((row) => row.sku === sku);
    return product ? this.productImages.filter((image) => image.product_id === product.id) : null;
  }
  async storeProductImage(sku, image, adminId) {
    const product = this.products.find((row) => row.sku === sku);
    if (!product) return null;
    for (const existing of this.productImages) {
      if (existing.product_id === product.id) existing.is_primary = false;
    }
    const saved = {
      ...image,
      id: crypto.randomUUID(),
      product_id: product.id,
      mime: "image/webp",
      is_primary: true,
      sort: this.productImages.length
    };
    this.productImages.push(saved);
    await this.writeAudit(adminId, "product.image_upload", "product", product.id);
    return { id: saved.id, width: saved.width, height: saved.height, is_primary: true };
  }
  async getAdminProducts() {
    return this.products;
  }
  async getPublishedProductsBySkus(skus) {
    return this.products.filter((product) => product.published && skus.includes(product.sku));
  }
  async getProductOptions() {
    return [];
  }
  async getAdminByEmail(email) {
    return this.adminUsers.find((user) => user.email === email) || null;
  }
  async getAdminById(id) {
    const user = this.adminUsers.find((row) => row.id === id);
    if (!user) return null;
    return { id: user.id, email: user.email, role: user.role, active: user.active };
  }
  async createAdminInvite(data, adminId) {
    const user = this.adminUsers.find((row) => row.email === data.email);
    if (user && user.active) throw new Error("An active account already uses this email");
    const id = user ? user.id : `admin-${this.adminUsers.length + 1}`;
    const values = {
      id, email: data.email, password_hash: data.password_hash,
      totp_secret_enc: data.totp_secret_enc, role: data.role, active: false,
      failed_attempts: 0, locked_until: null, totp_last_step: 0,
      invite_token_hash: data.invite_token_hash,
      invite_expires_at: new Date(Date.now() + 86400000).toISOString()
    };
    if (user) Object.assign(user, values); else this.adminUsers.push(values);
    await this.writeAudit(adminId, "admin.invite", "admin_user", id, { email: data.email, role: data.role });
    return id;
  }
  async getAdminByInviteHash(tokenHash) {
    return this.adminUsers.find((user) => !user.active && user.invite_token_hash === tokenHash &&
      new Date(user.invite_expires_at).getTime() > Date.now()) || null;
  }
  async completeAdminInvite(data) {
    const user = this.adminUsers.find((row) => row.id === data.id && row.invite_token_hash === data.invite_token_hash &&
      new Date(row.invite_expires_at).getTime() > Date.now() && !row.active);
    if (!user) return false;
    user.password_hash = data.password_hash;
    user.active = true;
    user.invite_token_hash = null;
    user.invite_expires_at = null;
    user.failed_attempts = 0;
    user.locked_until = null;
    user.totp_last_step = data.totp_step;
    await this.writeAudit(null, "admin.invite_complete", "admin_user", user.id);
    return true;
  }
  async listAdmins() {
    return this.adminUsers.map(({ id, email, role, active, created_at, last_login_at }) => ({ id, email, role, active, created_at, last_login_at }));
  }
  async resetAdminTotp(data, adminId) {
    const user = this.adminUsers.find((row) => row.id === data.id);
    if (!user) throw new Error("Admin account not found");
    if (user.active && user.role === "owner" &&
        this.adminUsers.filter((row) => row.active && row.role === "owner").length <= 2) {
      throw new Error("At least two active owners must remain");
    }
    user.totp_secret_enc = data.totp_secret_enc;
    user.active = false;
    user.invite_token_hash = data.invite_token_hash;
    user.invite_expires_at = new Date(Date.now() + 86400000).toISOString();
    user.totp_last_step = 0;
    await this.writeAudit(adminId, "admin.reset_totp", "admin_user", data.id);
    return { id: user.id, email: user.email };
  }
  async updateAdminRole(data, adminId) {
    const user = this.adminUsers.find((row) => row.id === data.id);
    if (!user) throw new Error("Admin account not found");
    if (data.id === adminId) throw new Error("Cannot change your own account");
    if (user.active && user.role === "owner" && (!data.active || data.role !== "owner") &&
        this.adminUsers.filter((row) => row.active && row.role === "owner").length <= 2) {
      throw new Error("At least two active owners must remain");
    }
    user.role = data.role;
    user.active = data.active;
    await this.writeAudit(adminId, "admin.update", "admin_user", data.id, { role: data.role, active: data.active });
    return true;
  }
  async recordAdminFailure(email) {
    const user = this.adminUsers.find((row) => row.email === email);
    if (!user) return;
    user.failed_attempts += 1;
    if (user.failed_attempts >= 5) user.locked_until = new Date(Date.now() + 15 * 60 * 1000);
  }
  async resetAdminFailures(userId) {
    const user = this.adminUsers.find((row) => row.id === userId);
    if (user) user.failed_attempts = 0;
  }
  async consumeTotpStep(userId, step) {
    const user = this.adminUsers.find((row) => row.id === userId);
    if (!user || step <= Number(user.totp_last_step || 0)) return false;
    user.totp_last_step = step;
    return true;
  }
  async incrementEvent(productId, event) {
    if (!this.products.some((product) => product.id === productId && product.published)) return false;
    const key = `${new Date().toISOString().slice(0, 10)}:${productId}:${event}`;
    const existing = this.events.find((row) => row.key === key);
    if (existing) existing.count += 1;
    else this.events.push({ key, count: 1 });
    return true;
  }
  async storePhoto(photo, retentionDays, dailyCap) {
    const today = new Date().toISOString().slice(0, 10);
    const count = [...this.photos.values()].filter((row) => row.created_at.slice(0, 10) === today).length;
    if (count >= dailyCap) return null;
    if (this.photos.has(photo.id)) return null;
    this.photos.set(photo.id, {
      ...photo,
      mime: "image/webp",
      created_at: new Date().toISOString(),
      expires_at: new Date(Date.now() + retentionDays * 86400000).toISOString(),
      pinned: false
    });
    return photo.id;
  }
  async hasPhoto(id) {
    return this.photos.has(id);
  }
  async getPhotoCountToday() {
    const today = new Date().toISOString().slice(0, 10);
    return [...this.photos.values()].filter((row) => row.created_at.slice(0, 10) === today).length;
  }
  async getPhoto(id) {
    return this.photos.get(id) || null;
  }
  async listPhotos(limit = 100) {
    return [...this.photos.values()].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, limit)
      .map(({ id, width, height, bytes, created_at, expires_at, pinned }) => ({ id, width, height, bytes, created_at, expires_at, pinned }));
  }
  async setPhotoPinned(id, pinned, adminId) {
    const photo = this.photos.get(id);
    if (!photo) return false;
    photo.pinned = pinned;
    photo.pinned_by = pinned ? adminId : null;
    photo.pinned_at = pinned ? new Date().toISOString() : null;
    await this.writeAudit(adminId, pinned ? "photo.pin" : "photo.unpin", "request_photo", id);
    return true;
  }
  async deletePhoto(id, adminId) {
    const deleted = this.photos.delete(id);
    if (deleted) await this.writeAudit(adminId, "photo.delete", "request_photo", id);
    return deleted;
  }
  async cleanupExpiredPhotos() {
    const now = Date.now();
    let removed = 0;
    for (const [id, photo] of this.photos) {
      if (!photo.pinned && new Date(photo.expires_at).getTime() < now) {
        this.photos.delete(id);
        removed += 1;
      }
    }
    return removed;
  }
  async writeAudit(adminId, action, entity, entityId, detail = {}) {
    if (!this.auditLogs) this.auditLogs = [];
    this.auditLogs.push({ admin_user_id: adminId || null, action, entity, entity_id: entityId, detail, created_at: new Date().toISOString() });
  }
  async getAuditLogs(limit = 100) {
    return (this.auditLogs || []).slice(-limit).reverse();
  }
  async saveCategory(data, adminId) {
    let category = data.id
      ? this.categories.find((row) => row.id === data.id)
      : this.categories.find((row) => row.slug === data.slug);
    if (category) Object.assign(category, data);
    else {
      category = { ...data, id: `category-${this.categories.length + 1}` };
      this.categories.push(category);
    }
    await this.writeAudit(adminId, data.id ? "category.update" : "category.create", "category", category.id);
    return category;
  }
  async saveProduct(data, adminId) {
    let product = this.products.find((row) => row.sku === data.sku);
    const action = product ? "product.update" : "product.create";
    if (product) Object.assign(product, data);
    else {
      product = { ...data, id: `product-${this.products.length + 1}`, slug: data.slug, options: data.options || [] };
      this.products.push(product);
    }
    await this.writeAudit(adminId, action, "product", product.id);
    return product;
  }
  async updateSettings(values, adminId) {
    Object.assign(this.settings, values);
    if (Object.keys(values).some((key) => ["cny_ghs_rate", "round_to_ghs", "default_margin_pct", "default_margin_flat_pesewas"].includes(key))) {
      this.settings.prices_updated_at = new Date().toISOString().slice(0, 10);
    }
    await this.writeAudit(adminId, "settings.update", "settings", "pricing");
    return this.settings;
  }
  async getCutoffs() {
    return this.cutoffs.filter((row) => row.active);
  }
  async saveCutoff(data, adminId) {
    const index = data.id ? this.cutoffs.findIndex((entry) => entry.id === data.id) : -1;
    if (data.id && index < 0) throw new Error("Shipment cutoff not found");
    const row = { ...data, id: data.id || `cutoff-${this.cutoffs.length + 1}`, active: true };
    for (const cutoff of this.cutoffs) {
      if (cutoff.mode === row.mode && cutoff.id !== row.id) cutoff.active = false;
    }
    if (index >= 0) this.cutoffs[index] = row; else this.cutoffs.push(row);
    await this.writeAudit(adminId, "cutoff.save", "shipment_cutoff", row.id);
    return row;
  }
  async getDemand() {
    return this.events.map(({ key, count }) => {
      const [, productId, event] = key.split(":");
      const product = this.products.find((row) => row.id === productId);
      return product ? { product_id: productId, sku: product.sku, name: product.name, event, count } : null;
    }).filter(Boolean).sort((a, b) => b.count - a.count);
  }
}

module.exports = MemoryDb;
