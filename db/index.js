const { Pool } = require("pg");
const brand = require("../config/brand");

const DEFAULT_SETTINGS = {
  cny_ghs_rate: 2,
  air_per_kg_ghs: 35,
  sea_per_cbm_ghs: 1800,
  round_to_ghs: 5,
  default_margin_pct: 15,
  default_margin_flat_pesewas: 0,
  whatsapp_number: brand.whatsappNumber,
  prices_updated_at: null,
  photo_retention_days: 90
};

function decodeSetting(value) {
  if (typeof value !== "string") return value;
  try { return JSON.parse(value); } catch { return value; }
}

class PostgresDb {
  constructor(connectionString) {
    this.pool = new Pool({
      connectionString,
      ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: true } : undefined,
      max: 10,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 10000,
      statement_timeout: 10000,
      idle_in_transaction_session_timeout: 10000
    });
    this.settingsCache = null;
    this.settingsCacheAt = 0;
  }

  query(text, params) {
    return this.pool.query(text, params);
  }

  async getCatalog() {
    const [categoriesResult, productsResult, settings, cutoffs, primaryImages] = await Promise.all([
      this.query("SELECT id, parent_id, name, slug, sort, margin_pct, margin_flat_pesewas FROM categories ORDER BY sort, name"),
      this.query("SELECT id, sku, slug, name, description, category_id, cost_cny_fen, weight_kg, cbm, shipping_mode, moq, availability, lead_time_days_min, lead_time_days_max, margin_pct_override, margin_flat_override_pesewas FROM products WHERE published = true ORDER BY created_at DESC"),
      this.getSettings(),
      this.getCutoffs(),
      this.getProductPrimaryImages()
    ]);
    return { categories: categoriesResult.rows, products: productsResult.rows, settings, cutoffs, primaryImages };
  }

  async getSettings() {
    if (this.settingsCache && Date.now() - this.settingsCacheAt < 60000) return this.settingsCache;
    const result = await this.query("SELECT key, value FROM settings");
    const settings = { ...DEFAULT_SETTINGS };
    for (const row of result.rows) settings[row.key] = decodeSetting(row.value);
    this.settingsCache = settings;
    this.settingsCacheAt = Date.now();
    return settings;
  }

  async getProductBySlug(slug) {
    const result = await this.query(
      "SELECT id, sku, slug, name, description, category_id, cost_cny_fen, weight_kg, cbm, shipping_mode, moq, availability, lead_time_days_min, lead_time_days_max, margin_pct_override, margin_flat_override_pesewas FROM products WHERE slug = $1 AND published = true",
      [slug]
    );
    return result.rows[0] || null;
  }

  async getProductPrimaryImages() {
    const result = await this.query(
      "SELECT DISTINCT ON (product_id) product_id,id,width,height FROM product_images ORDER BY product_id,is_primary DESC,sort"
    );
    return new Map(result.rows.map((image) => [image.product_id, image]));
  }

  async getPublicProductImage(id) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) return null;
    const result = await this.query(
      "SELECT i.id,i.data,i.mime,i.width,i.height FROM product_images i JOIN products p ON p.id=i.product_id WHERE i.id=$1 AND p.published=true",
      [id]
    );
    return result.rows[0] || null;
  }

  async getProductImagesBySku(sku) {
    const result = await this.query(
      "SELECT i.id,i.width,i.height,i.sort,i.is_primary FROM product_images i JOIN products p ON p.id=i.product_id WHERE p.sku=$1 ORDER BY i.sort",
      [sku]
    );
    const product = await this.query("SELECT 1 FROM products WHERE sku=$1", [sku]);
    return product.rowCount ? result.rows : null;
  }

  async storeProductImage(sku, image, adminId) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const product = await client.query("SELECT id FROM products WHERE sku=$1 FOR UPDATE", [sku]);
      if (!product.rowCount) {
        await client.query("ROLLBACK");
        return null;
      }
      await client.query("UPDATE product_images SET is_primary=false WHERE product_id=$1", [product.rows[0].id]);
      const saved = await client.query(
        "INSERT INTO product_images (product_id,data,mime,width,height,sort,is_primary) SELECT $1,$2,'image/webp',$3,$4,COALESCE(max(sort),-1)+1,true FROM product_images WHERE product_id=$1 RETURNING id,width,height,is_primary",
        [product.rows[0].id, image.data, image.width, image.height]
      );
      await client.query(
        "INSERT INTO audit_logs (admin_user_id,action,entity,entity_id,detail) VALUES ($1,'product.image_upload','product',$2,'{}'::jsonb)",
        [adminId, product.rows[0].id]
      );
      await client.query("COMMIT");
      return saved.rows[0];
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  async getAdminProducts() {
    const result = await this.query(
      `SELECT p.id, p.sku, p.slug, p.name, p.description, p.category_id, p.cost_cny_fen, p.weight_kg, p.cbm,
        p.shipping_mode, p.moq, p.availability, p.lead_time_days_min, p.lead_time_days_max,
        p.margin_pct_override, p.margin_flat_override_pesewas, p.published,
        COALESCE((
          SELECT json_agg(json_build_object('name', o.name, 'values', o."values") ORDER BY o.name)
          FROM product_options o WHERE o.product_id = p.id
        ), '[]'::json) AS options
      FROM products p ORDER BY p.created_at DESC`
    );
    return result.rows;
  }

  async getPublishedProductsBySkus(skus) {
    const result = await this.query(
      "SELECT id, sku, slug, name, description, category_id, cost_cny_fen, weight_kg, cbm, shipping_mode, moq, availability, lead_time_days_min, lead_time_days_max, margin_pct_override, margin_flat_override_pesewas FROM products WHERE published = true AND sku = ANY($1::text[])",
      [skus]
    );
    return result.rows;
  }

  async getProductOptions(productId) {
    const result = await this.query(
      'SELECT name, "values" FROM product_options WHERE product_id = $1 ORDER BY name',
      [productId]
    );
    return result.rows;
  }

  async getAdminByEmail(email) {
    const result = await this.query(
      "SELECT id, email, password_hash, totp_secret_enc, role, active, failed_attempts, locked_until, totp_last_step FROM admin_users WHERE email = $1",
      [email]
    );
    return result.rows[0] || null;
  }

  async getAdminById(id) {
    const result = await this.query("SELECT id,email,role,active FROM admin_users WHERE id=$1", [id]);
    return result.rows[0] || null;
  }

  async createAdminInvite(data, adminId) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const saved = await client.query(
        "INSERT INTO admin_users (email,password_hash,totp_secret_enc,role,active,invite_token_hash,invite_expires_at) VALUES ($1,$2,$3,$4,false,$5,now()+interval '24 hours') ON CONFLICT (email) DO UPDATE SET password_hash=EXCLUDED.password_hash,totp_secret_enc=EXCLUDED.totp_secret_enc,role=EXCLUDED.role,active=false,invite_token_hash=EXCLUDED.invite_token_hash,invite_expires_at=EXCLUDED.invite_expires_at,failed_attempts=0,locked_until=NULL,totp_last_step=0 WHERE admin_users.active=false RETURNING id",
        [data.email, data.password_hash, data.totp_secret_enc, data.role, data.invite_token_hash]
      );
      if (!saved.rowCount) throw new Error("An active account already uses this email");
      await client.query(
        "INSERT INTO audit_logs (admin_user_id,action,entity,entity_id,detail) VALUES ($1,'admin.invite','admin_user',$2,$3::jsonb)",
        [adminId, saved.rows[0].id, JSON.stringify({ email: data.email, role: data.role })]
      );
      await client.query("COMMIT");
      return saved.rows[0].id;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  async getAdminByInviteHash(tokenHash) {
    const result = await this.query(
      "SELECT id,email,totp_secret_enc FROM admin_users WHERE invite_token_hash=$1 AND invite_expires_at>now() AND active=false",
      [tokenHash]
    );
    return result.rows[0] || null;
  }

  async completeAdminInvite(data) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        "UPDATE admin_users SET password_hash=$3,active=true,invite_token_hash=NULL,invite_expires_at=NULL,failed_attempts=0,locked_until=NULL,totp_last_step=$4 WHERE id=$1 AND invite_token_hash=$2 AND invite_expires_at>now() AND active=false RETURNING id",
        [data.id, data.invite_token_hash, data.password_hash, data.totp_step]
      );
      if (result.rowCount) {
        await client.query(
          "INSERT INTO audit_logs (admin_user_id,action,entity,entity_id,detail) VALUES (NULL,'admin.invite_complete','admin_user',$1,'{}'::jsonb)",
          [data.id]
        );
      }
      await client.query("COMMIT");
      return result.rowCount === 1;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  async listAdmins() {
    const result = await this.query(
      "SELECT id,email,role,active,created_at,last_login_at FROM admin_users ORDER BY created_at"
    );
    return result.rows;
  }

  async resetAdminTotp(data, adminId) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(827343)");
      const current = await client.query("SELECT id,email,role,active FROM admin_users WHERE id=$1 FOR UPDATE", [data.id]);
      if (!current.rowCount) throw new Error("Admin account not found");
      if (current.rows[0].active && current.rows[0].role === "owner") {
        const owners = await client.query("SELECT count(*)::int AS count FROM admin_users WHERE active=true AND role='owner'");
        if (owners.rows[0].count <= 2) throw new Error("At least two active owners must remain");
      }
      await client.query(
        "UPDATE admin_users SET totp_secret_enc=$2,active=false,invite_token_hash=$3,invite_expires_at=now()+interval '24 hours',totp_last_step=0 WHERE id=$1",
        [data.id, data.totp_secret_enc, data.invite_token_hash]
      );
      await client.query(
        "INSERT INTO audit_logs (admin_user_id,action,entity,entity_id,detail) VALUES ($1,'admin.reset_totp','admin_user',$2,'{}'::jsonb)",
        [adminId, data.id]
      );
      await client.query("COMMIT");
      return current.rows[0];
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  async updateAdminRole(data, adminId) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(827343)");
      const current = await client.query("SELECT id,role,active FROM admin_users WHERE id=$1 FOR UPDATE", [data.id]);
      if (!current.rowCount) throw new Error("Admin account not found");
      if (data.id === adminId) throw new Error("Cannot change your own account");
      if (current.rows[0].active && current.rows[0].role === "owner" && (!data.active || data.role !== "owner")) {
        const owners = await client.query("SELECT count(*)::int AS count FROM admin_users WHERE active=true AND role='owner'");
        if (owners.rows[0].count <= 2) throw new Error("At least two active owners must remain");
      }
      await client.query("UPDATE admin_users SET role=$2,active=$3 WHERE id=$1", [data.id, data.role, data.active]);
      await client.query(
        "INSERT INTO audit_logs (admin_user_id,action,entity,entity_id,detail) VALUES ($1,'admin.update','admin_user',$2,$3::jsonb)",
        [adminId, data.id, JSON.stringify({ role: data.role, active: data.active })]
      );
      await client.query("COMMIT");
      return true;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  async recordAdminFailure(email) {
    await this.query(
      "UPDATE admin_users SET failed_attempts = failed_attempts + 1, locked_until = CASE WHEN failed_attempts + 1 >= 5 THEN now() + interval '15 minutes' ELSE locked_until END WHERE email = $1",
      [email]
    );
  }

  async resetAdminFailures(userId) {
    await this.query("UPDATE admin_users SET failed_attempts = 0, locked_until = NULL WHERE id = $1", [userId]);
  }

  async consumeTotpStep(userId, step) {
    const result = await this.query(
      "UPDATE admin_users SET totp_last_step = $2, last_login_at = now() WHERE id = $1 AND totp_last_step < $2 AND active = true RETURNING id",
      [userId, step]
    );
    return result.rowCount === 1;
  }

  async storePhoto(photo, retentionDays, dailyCap) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(827341)");
      const count = await client.query("SELECT count(*)::int AS count FROM request_photos WHERE created_at >= CURRENT_DATE");
      if (count.rows[0].count >= dailyCap) {
        await client.query("ROLLBACK");
        return null;
      }
      const inserted = await client.query(
        "INSERT INTO request_photos (id, data, mime, width, height, bytes, expires_at) VALUES ($1, $2, 'image/webp', $3, $4, $5, now() + ($6::int * interval '1 day')) ON CONFLICT (id) DO NOTHING RETURNING id",
        [photo.id, photo.data, photo.width, photo.height, photo.bytes, retentionDays]
      );
      await client.query("COMMIT");
      return inserted.rows[0] ? photo.id : null;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async hasPhoto(id) {
    const result = await this.query("SELECT 1 FROM request_photos WHERE id = $1 AND expires_at > now()", [id]);
    return result.rowCount === 1;
  }

  async getPhotoCountToday() {
    const result = await this.query("SELECT count(*)::int AS count FROM request_photos WHERE created_at >= CURRENT_DATE");
    return result.rows[0].count;
  }

  async getPhoto(id) {
    const result = await this.query(
      "SELECT id, data, mime, width, height, bytes, created_at, expires_at, pinned FROM request_photos WHERE id = $1",
      [id]
    );
    return result.rows[0] || null;
  }

  async listPhotos(limit = 100) {
    const result = await this.query(
      "SELECT id, width, height, bytes, created_at, expires_at, pinned FROM request_photos ORDER BY created_at DESC LIMIT $1",
      [limit]
    );
    return result.rows;
  }

  async setPhotoPinned(id, pinned, adminId) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query(
        "UPDATE request_photos SET pinned = $2, pinned_by = CASE WHEN $2 THEN $3 ELSE NULL END, pinned_at = CASE WHEN $2 THEN now() ELSE NULL END WHERE id = $1 RETURNING id",
        [id, pinned, adminId]
      );
      if (result.rowCount) {
        await client.query(
          "INSERT INTO audit_logs (admin_user_id,action,entity,entity_id,detail) VALUES ($1,$2,'request_photo',$3,'{}'::jsonb)",
          [adminId, pinned ? "photo.pin" : "photo.unpin", id]
        );
      }
      await client.query("COMMIT");
      return result.rowCount === 1;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  async deletePhoto(id, adminId) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query("DELETE FROM request_photos WHERE id=$1 RETURNING id", [id]);
      if (result.rowCount) {
        await client.query(
          "INSERT INTO audit_logs (admin_user_id,action,entity,entity_id,detail) VALUES ($1,'photo.delete','request_photo',$2,'{}'::jsonb)",
          [adminId, id]
        );
      }
      await client.query("COMMIT");
      return result.rowCount === 1;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  async cleanupExpiredPhotos() {
    const result = await this.query("DELETE FROM request_photos WHERE expires_at < now() AND pinned = false");
    return result.rowCount;
  }

  async writeAudit(adminId, action, entity, entityId, detail = {}) {
    await this.query(
      "INSERT INTO audit_logs (admin_user_id, action, entity, entity_id, detail) VALUES ($1, $2, $3, $4, $5::jsonb)",
      [adminId, action, entity, entityId, JSON.stringify(detail)]
    );
  }

  async getAuditLogs(limit = 100) {
    const result = await this.query(
      "SELECT admin_user_id, action, entity, entity_id, detail, created_at FROM audit_logs ORDER BY created_at DESC LIMIT $1",
      [limit]
    );
    return result.rows;
  }

  async saveCategory(data, adminId) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      if (data.parent_id) {
        const parent = await client.query("SELECT parent_id FROM categories WHERE id = $1", [data.parent_id]);
        if (!parent.rowCount || parent.rows[0].parent_id) throw new Error("Category nesting is limited to two levels");
      }
      const result = await client.query(
        "INSERT INTO categories (parent_id, name, slug, sort, margin_pct, margin_flat_pesewas) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (slug) DO UPDATE SET parent_id=EXCLUDED.parent_id, name=EXCLUDED.name, sort=EXCLUDED.sort, margin_pct=EXCLUDED.margin_pct, margin_flat_pesewas=EXCLUDED.margin_flat_pesewas RETURNING id",
        [data.parent_id || null, data.name, data.slug, data.sort, data.margin_pct, data.margin_flat_pesewas]
      );
      await client.query(
        "INSERT INTO audit_logs (admin_user_id, action, entity, entity_id, detail) VALUES ($1, 'category.save', 'category', $2, '{}'::jsonb)",
        [adminId, result.rows[0].id]
      );
      await client.query("COMMIT");
      return result.rows[0];
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  async saveProduct(data, adminId) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const saved = await client.query(
        "INSERT INTO products (sku, slug, name, description, category_id, cost_cny_fen, weight_kg, cbm, shipping_mode, moq, availability, lead_time_days_min, lead_time_days_max, margin_pct_override, margin_flat_override_pesewas, published) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) ON CONFLICT (sku) DO UPDATE SET slug=EXCLUDED.slug, name=EXCLUDED.name, description=EXCLUDED.description, category_id=EXCLUDED.category_id, cost_cny_fen=EXCLUDED.cost_cny_fen, weight_kg=EXCLUDED.weight_kg, cbm=EXCLUDED.cbm, shipping_mode=EXCLUDED.shipping_mode, moq=EXCLUDED.moq, availability=EXCLUDED.availability, lead_time_days_min=EXCLUDED.lead_time_days_min, lead_time_days_max=EXCLUDED.lead_time_days_max, margin_pct_override=EXCLUDED.margin_pct_override, margin_flat_override_pesewas=EXCLUDED.margin_flat_override_pesewas, published=EXCLUDED.published, updated_at=now() RETURNING id",
        [data.sku, data.slug, data.name, data.description, data.category_id, data.cost_cny_fen, data.weight_kg, data.cbm, data.shipping_mode, data.moq, data.availability, data.lead_time_days_min, data.lead_time_days_max, data.margin_pct_override, data.margin_flat_override_pesewas, data.published]
      );
      await client.query("DELETE FROM product_options WHERE product_id = $1", [saved.rows[0].id]);
      for (const option of data.options || []) {
        await client.query('INSERT INTO product_options (product_id, name, "values") VALUES ($1,$2,$3::jsonb)', [saved.rows[0].id, option.name, JSON.stringify(option.values)]);
      }
      await client.query(
        "INSERT INTO audit_logs (admin_user_id, action, entity, entity_id, detail) VALUES ($1, 'product.save', 'product', $2, '{}'::jsonb)",
        [adminId, saved.rows[0].id]
      );
      await client.query("COMMIT");
      return saved.rows[0];
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  async updateSettings(values, adminId) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      for (const [key, value] of Object.entries(values)) {
        await client.query(
          "INSERT INTO settings (key, value) VALUES ($1,$2::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value",
          [key, JSON.stringify(value)]
        );
      }
      const priceKeys = ["cny_ghs_rate", "round_to_ghs", "default_margin_pct", "default_margin_flat_pesewas"];
      if (Object.keys(values).some((key) => priceKeys.includes(key))) {
        const date = new Date().toISOString().slice(0, 10);
        await client.query(
          "INSERT INTO settings (key, value) VALUES ('prices_updated_at',$1::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value",
          [JSON.stringify(date)]
        );
      }
      await client.query(
        "INSERT INTO audit_logs (admin_user_id, action, entity, entity_id, detail) VALUES ($1,'settings.update','settings','pricing',$2::jsonb)",
        [adminId, JSON.stringify({ keys: Object.keys(values) })]
      );
      await client.query("COMMIT");
      this.settingsCache = null;
      return true;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  async getCutoffs() {
    const result = await this.query(
      "SELECT DISTINCT ON (mode) id, mode, closes_on, eta_text FROM shipment_cutoffs WHERE active = true AND closes_on >= CURRENT_DATE ORDER BY mode, closes_on",
    );
    return result.rows;
  }

  async saveCutoff(data, adminId) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      if (data.id) {
        await client.query("UPDATE shipment_cutoffs SET active = false WHERE mode = $1 AND id <> $2", [data.mode, data.id]);
        const updated = await client.query(
          "UPDATE shipment_cutoffs SET closes_on=$2, eta_text=$3, active=true WHERE id=$1 RETURNING id",
          [data.id, data.closes_on, data.eta_text || null]
        );
        if (!updated.rowCount) throw new Error("Shipment cutoff not found");
      } else {
        await client.query("UPDATE shipment_cutoffs SET active = false WHERE mode = $1", [data.mode]);
        const inserted = await client.query(
          "INSERT INTO shipment_cutoffs (mode, closes_on, eta_text) VALUES ($1,$2,$3) RETURNING id",
          [data.mode, data.closes_on, data.eta_text || null]
        );
        data.id = inserted.rows[0].id;
      }
      await client.query(
        "INSERT INTO audit_logs (admin_user_id, action, entity, entity_id, detail) VALUES ($1,'cutoff.save','shipment_cutoff',$2,'{}'::jsonb)",
        [adminId, data.id]
      );
      await client.query("COMMIT");
      return data;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally { client.release(); }
  }

  async getDemand() {
    const result = await this.query(
      "SELECT p.id AS product_id, p.sku, p.name, e.event, sum(e.count)::int AS count FROM daily_product_events e JOIN products p ON p.id=e.product_id WHERE e.day >= CURRENT_DATE - interval '30 days' GROUP BY p.id,p.sku,p.name,e.event ORDER BY count DESC LIMIT 100"
    );
    return result.rows;
  }

  async incrementEvent(productId, event) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(productId)) return false;
    const result = await this.query(
      "INSERT INTO daily_product_events (day, product_id, event, count) SELECT CURRENT_DATE, id, $2, 1 FROM products WHERE id = $1 AND published = true ON CONFLICT (day, product_id, event) DO UPDATE SET count = daily_product_events.count + 1",
      [productId, event]
    );
    return result.rowCount > 0;
  }

  async close() {
    await this.pool.end();
  }
}

module.exports = { PostgresDb, DEFAULT_SETTINGS };
