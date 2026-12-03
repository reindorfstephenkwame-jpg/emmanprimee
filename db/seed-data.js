const categories = [
  { id: "home", parent_id: null, name: "Home", slug: "home", sort: 1, margin_pct: 15, margin_flat_pesewas: 0 },
  { id: "kitchen", parent_id: "home", name: "Kitchen", slug: "kitchen", sort: 1, margin_pct: 15, margin_flat_pesewas: 0 },
  { id: "storage", parent_id: "home", name: "Storage", slug: "storage", sort: 2, margin_pct: 15, margin_flat_pesewas: 0 },
  { id: "office", parent_id: null, name: "Office", slug: "office", sort: 2, margin_pct: 15, margin_flat_pesewas: 0 },
  { id: "desk", parent_id: "office", name: "Desk accessories", slug: "desk-accessories", sort: 1, margin_pct: 15, margin_flat_pesewas: 0 },
  { id: "office-electronics", parent_id: "office", name: "Office electronics", slug: "office-electronics", sort: 2, margin_pct: 15, margin_flat_pesewas: 0 },
  { id: "electronics", parent_id: null, name: "Electronics", slug: "electronics", sort: 3, margin_pct: 15, margin_flat_pesewas: 0 }
];

const productNames = [
  ["Stackable Pantry Box", "kitchen", "in_stock"],
  ["Digital Kitchen Scale", "kitchen", "in_stock"],
  ["Electric Lunch Box", "kitchen", "pre_order"],
  ["Adjustable Desk Lamp", "office", "in_stock"],
  ["Magnetic Cable Tray", "desk", "in_stock"],
  ["Ergonomic Laptop Stand", "office", "pre_order"],
  ["Portable Label Printer", "office-electronics", "pre_order"],
  ["USB-C Charging Dock", "electronics", "in_stock"],
  ["Mini Air Pump", "electronics", "pre_order"],
  ["Tabletop Blender", "kitchen", "pre_order"],
  ["Smart Motion Sensor", "electronics", "in_stock"],
  ["Foldable Storage Crate", "storage", "pre_order"]
];

const products = productNames.map(([name, category, availability], i) => ({
  id: `product-${i + 1}`,
  sku: `EP-${String(i + 1).padStart(4, "0")}`,
  slug: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""),
  name,
  description: "China-sourced product available for consolidation and shipment to Ghana.",
  category_id: category,
  cost_cny_fen: 8000 + i * 2500,
  weight_kg: i % 3 === 0 ? 1.2 : 0.6,
  cbm: i % 3 === 0 ? 0.025 : 0.012,
  shipping_mode: "both",
  moq: i % 4 === 0 ? 3 : 1,
  availability,
  lead_time_days_min: 7,
  lead_time_days_max: 14,
  margin_pct_override: null,
  margin_flat_override_pesewas: null,
  published: true
}));

module.exports = { categories, products };
