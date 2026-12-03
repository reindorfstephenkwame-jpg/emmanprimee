const test = require("node:test");
const assert = require("node:assert/strict");
const { calculatePrice, getShippingOptions, integerRoundUp } = require("../services/pricing");

const settings = {
  cny_ghs_rate: 2,
  air_per_kg_ghs: 35,
  sea_per_cbm_ghs: 1800,
  round_to_ghs: 5,
  default_margin_pct: 15,
  default_margin_flat_pesewas: 0
};

test("rounds landed prices up to the GHS increment", () => {
  assert.equal(integerRoundUp(12345, 5), 12500);
});

test("goods price excludes freight and uses integers end to end", () => {
  const product = {
    cost_cny_fen: 10000,
    weight_kg: 1,
    cbm: 0.02,
    shipping_mode: "air",
    category_id: "kitchen",
    margin_pct_override: null,
    margin_flat_override_pesewas: null
  };
  const price = calculatePrice(product, [{ id: "kitchen", parent_id: "home", margin_pct: 15, margin_flat_pesewas: 0 }], settings);
  assert.equal(Number.isInteger(price), true);
  assert.equal(price % 500, 0);
  assert.equal(price, 23000);
});

test("goods price is unaffected by shipping mode and freight rates", () => {
  const product = {
    cost_cny_fen: 1000,
    weight_kg: 10,
    cbm: 0.001,
    shipping_mode: "both",
    category_id: "kitchen",
    margin_pct_override: null,
    margin_flat_override_pesewas: null,
    lead_time_days_min: 7,
    lead_time_days_max: 14
  };
  const categories = [{ id: "kitchen", parent_id: null, margin_pct: 0, margin_flat_pesewas: 0 }];
  const goodsPrice = calculatePrice(product, categories, settings);
  const changedFreightRates = calculatePrice(product, categories, {
    ...settings,
    air_per_kg_ghs: 350,
    sea_per_cbm_ghs: 18000
  });
  assert.equal(changedFreightRates, goodsPrice);
});

test("both shipping methods are offered regardless of the product's previous mode", () => {
  const product = {
    cost_cny_fen: 1000,
    weight_kg: 1,
    cbm: 0.01,
    shipping_mode: "air",
    category_id: "kitchen",
    margin_pct_override: null,
    margin_flat_override_pesewas: null,
    lead_time_days_min: 28,
    lead_time_days_max: 42
  };
  const options = getShippingOptions(
    product,
    [{ id: "kitchen", parent_id: null, margin_pct: 0, margin_flat_pesewas: 0 }],
    settings
  );
  assert.deepEqual(options.map((option) => option.mode), ["air", "sea"]);
  assert.deepEqual(options.map((option) => [option.leadTimeDaysMin, option.leadTimeDaysMax]), [[7, 14], [45, 55]]);
  assert.equal(options.every((option) => !("pricePesewas" in option)), true);
});
