const { Pool } = require("pg");
const sharp = require("sharp");
const seed = require("./seed-data");
const brand = require("../config/brand");

function escapeXml(text) {
  return text.replace(/[<>&"']/g, (char) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&apos;" })[char]);
}

async function placeholderImage(name) {
  const svg = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="480" viewBox="0 0 640 480"><rect width="640" height="480" fill="${brand.paper}"/><path d="M0 360h640M0 400h640M120 80v320M520 80v320" stroke="${brand.ink}" stroke-opacity=".16"/><rect x="190" y="115" width="260" height="230" fill="#fffdf7" stroke="${brand.ink}" stroke-width="8"/><path d="M190 115l130-55 130 55M320 60v285" fill="none" stroke="${brand.ink}" stroke-width="8"/><rect x="278" y="235" width="84" height="110" fill="${brand.accent}" stroke="${brand.ink}" stroke-width="8"/><text x="320" y="440" font-family="Arial,sans-serif" font-size="21" font-weight="700" text-anchor="middle" fill="${brand.ink}">${escapeXml(name)}</text></svg>`
  );
  const data = await sharp(svg).webp({ quality: 75 }).toBuffer();
  const metadata = await sharp(data).metadata();
  return { data, width: metadata.width, height: metadata.height };
}

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  const pool = new Pool({ connectionString: process.env.DATABASE_URL });
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const categoryIds = new Map();
    for (const category of seed.categories) {
      const parentId = category.parent_id ? categoryIds.get(category.parent_id) : null;
      const result = await client.query(
        "INSERT INTO categories (parent_id, name, slug, sort, margin_pct, margin_flat_pesewas) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, sort = EXCLUDED.sort, margin_pct = EXCLUDED.margin_pct, margin_flat_pesewas = EXCLUDED.margin_flat_pesewas RETURNING id",
        [parentId, category.name, category.slug, category.sort, category.margin_pct, category.margin_flat_pesewas]
      );
      categoryIds.set(category.id, result.rows[0].id);
    }
    for (const product of seed.products) {
      await client.query(
        "INSERT INTO products (sku, slug, name, description, category_id, cost_cny_fen, weight_kg, cbm, shipping_mode, moq, availability, lead_time_days_min, lead_time_days_max, published) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,true) ON CONFLICT (sku) DO UPDATE SET slug=EXCLUDED.slug, name=EXCLUDED.name, description=EXCLUDED.description, category_id=EXCLUDED.category_id, cost_cny_fen=EXCLUDED.cost_cny_fen, weight_kg=EXCLUDED.weight_kg, cbm=EXCLUDED.cbm, shipping_mode=EXCLUDED.shipping_mode, moq=EXCLUDED.moq, availability=EXCLUDED.availability, lead_time_days_min=EXCLUDED.lead_time_days_min, lead_time_days_max=EXCLUDED.lead_time_days_max, updated_at=now()",
        [product.sku, product.slug, product.name, product.description, categoryIds.get(product.category_id), product.cost_cny_fen, product.weight_kg, product.cbm, product.shipping_mode, product.moq, product.availability, product.lead_time_days_min, product.lead_time_days_max]
      );
      const savedProduct = await client.query("SELECT id FROM products WHERE sku=$1", [product.sku]);
      const hasImage = await client.query("SELECT 1 FROM product_images WHERE product_id=$1 LIMIT 1", [savedProduct.rows[0].id]);
      if (!hasImage.rowCount) {
        const image = await placeholderImage(product.name);
        await client.query(
          "INSERT INTO product_images (product_id,data,mime,width,height,sort,is_primary) VALUES ($1,$2,'image/webp',$3,$4,0,true)",
          [savedProduct.rows[0].id, image.data, image.width, image.height]
        );
      }
    }
    const settings = {
      cny_ghs_rate: 2, air_per_kg_ghs: 35, sea_per_cbm_ghs: 1800,
      round_to_ghs: 5, default_margin_pct: 15, default_margin_flat_pesewas: 0,
      whatsapp_number: brand.whatsappNumber, prices_updated_at: new Date().toISOString().slice(0, 10),
      photo_retention_days: 90
    };
    for (const [key, value] of Object.entries(settings)) {
      await client.query(
        "INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO NOTHING",
        [key, JSON.stringify(value)]
      );
    }
    await client.query("COMMIT");
    console.log("Placeholder catalog seeded.");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
}

main().catch((error) => {
  console.error("Seed failed:", error.message);
  process.exitCode = 1;
});
