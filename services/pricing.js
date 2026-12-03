function integerRoundUp(pesewas, incrementGhs) {
  const increment = scaledInteger(incrementGhs, 100);
  const amount = BigInt(pesewas);
  return Number(((amount + increment - 1n) / increment) * increment);
}

function scaledInteger(value, scale) {
  const text = String(value).trim().toLowerCase();
  const match = text.match(/^([+-]?)(\d+)(?:\.(\d*))?(?:e([+-]?\d+))?$/);
  if (!match) throw new TypeError("Invalid decimal value in pricing settings");
  const sign = match[1] === "-" ? -1n : 1n;
  const digits = `${match[2]}${match[3] || ""}`;
  const exponent = Number(match[4] || 0) - (match[3] || "").length;
  let numerator = BigInt(digits) * sign;
  let denominator = 1n;
  if (exponent >= 0) numerator *= 10n ** BigInt(exponent);
  else denominator = 10n ** BigInt(-exponent);
  const scaled = numerator * BigInt(scale);
  return scaled >= 0n ? (scaled + denominator / 2n) / denominator : (scaled - denominator / 2n) / denominator;
}

function ceilDivide(numerator, denominator) {
  return (numerator + denominator - 1n) / denominator;
}

const DEFAULT_SHIPPING_TIMES = {
  air: { min: 7, max: 14 },
  sea: { min: 45, max: 55 }
};

function marginFor(categoryId, categories, settings, product) {
  let category = categories.find((item) => item.id === categoryId);
  let pct = null;
  let flat = null;
  while (category) {
    if (pct == null && category.margin_pct != null) pct = Number(category.margin_pct);
    if (flat == null && category.margin_flat_pesewas != null) flat = Number(category.margin_flat_pesewas);
    category = categories.find((item) => item.id === category.parent_id);
  }
  return {
    pct: Number(product.margin_pct_override ?? pct ?? settings.default_margin_pct),
    flat: Number(product.margin_flat_override_pesewas ?? flat ?? settings.default_margin_flat_pesewas)
  };
}

function calculatePrice(product, categories, settings) {
  const scale = 1000000n;
  const rateScaled = scaledInteger(settings.cny_ghs_rate, 1000000);
  const cost = ceilDivide(BigInt(product.cost_cny_fen) * rateScaled, scale);
  const margin = marginFor(product.category_id, categories, settings, product);
  const percentBasisPoints = scaledInteger(margin.pct, 100);
  const markedUp = ceilDivide(cost * (10000n + percentBasisPoints), 10000n) + BigInt(margin.flat);
  if (markedUp < 0n || markedUp > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new RangeError("Computed product price is outside the supported range");
  }
  return integerRoundUp(Number(markedUp), settings.round_to_ghs);
}

function getShippingOptions(product) {
  const modes = ["air", "sea"];
  return modes.map((mode) => ({
    mode,
    label: mode === "sea" ? "Sea cargo" : "Air",
    leadTimeDaysMin: DEFAULT_SHIPPING_TIMES[mode].min,
    leadTimeDaysMax: DEFAULT_SHIPPING_TIMES[mode].max
  }));
}

module.exports = { calculatePrice, getShippingOptions, marginFor, integerRoundUp, scaledInteger };
