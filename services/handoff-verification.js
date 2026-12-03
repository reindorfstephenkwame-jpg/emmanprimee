const crypto = require("crypto");
const { verifyCode } = require("./hmac");

function parseMoney(text) {
  const match = text.match(/^GH\u20B5(\d+)\.(\d{2})$/);
  return match ? BigInt(match[1]) * 100n + BigInt(match[2]) : null;
}

function verifyMessage(message, keys, maxAgeDays, now = Date.now()) {
  if (typeof message !== "string" || message.length > 12000) return { status: "ALTERED", photoRef: null };
  const lines = message.split(/\r?\n/);
  const refMatch = lines[0]?.match(/^Request (EP-[A-F0-9]{8})$/);
  const sentMatch = lines.find((line) => line.startsWith("Sent "))?.match(/^Sent (\d{4}-\d{2}-\d{2} \d{2}:\d{2}) UTC$/);
  const keyMatch = lines.find((line) => line.startsWith("Key: "))?.match(/^Key: ([A-Za-z0-9_-]{1,32})$/);
  const checkMatch = lines.find((line) => line.startsWith("Check: "))?.match(/^Check: ([A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{2})$/);
  if (!refMatch || !sentMatch || !keyMatch || !checkMatch) return { status: "ALTERED", photoRef: null };
  const date = new Date(`${sentMatch[1].replace(" ", "T")}:00Z`);
  const ts = Math.floor(date.getTime() / 1000);
  if (!Number.isFinite(ts)) return { status: "ALTERED", photoRef: null };

  const itemLines = lines.filter((line) => /^[A-Z0-9-]+ x /.test(line));
  const items = [];
  for (const line of itemLines) {
    const match = line.match(/^([A-Z0-9-]{1,32}) x (\d{1,3}) @ (GH\u20B5\d+\.\d{2})(?: \[(AIR|SEA CARGO)\])?(?: \[[^\r\n]{0,80}\])?$/);
    if (!match) return { status: "ALTERED", photoRef: null };
    const unit = parseMoney(match[3]);
    if (unit === null || Number(match[2]) < 1) return { status: "ALTERED", photoRef: null };
    const shippingMode = match[4] === "AIR" ? "air" : match[4] === "SEA CARGO" ? "sea" : null;
    items.push({ sku: match[1], qty: Number(match[2]), unit, shippingMode });
  }
  const customLines = lines.filter((line) => line.startsWith("Custom: "));
  const customText = customLines.length === 1 ? customLines[0].slice("Custom: ".length) : "";
  const photoLines = lines.filter((line) => line.startsWith("Photo: "));
  const photoRef = photoLines.length === 1 ? photoLines[0].slice("Photo: ".length) : "";
  if (photoRef && !/^PH-[A-Z2-9]{8}$/.test(photoRef)) return { status: "ALTERED", photoRef: null };
  if (customLines.length > 1 || photoLines.length > 1 || (customText && items.length) || (!customText && !items.length)) {
    return { status: "ALTERED", photoRef: null };
  }

  const totalLine = lines.find((line) =>
    line.startsWith("Goods subtotal (shipping not included): ") ||
    line.startsWith("Total (before confirmation): ")
  );
  if (items.length) {
    if (!totalLine) return { status: "ALTERED", photoRef: null };
    const totalPrefix = totalLine.startsWith("Goods subtotal")
      ? "Goods subtotal (shipping not included): "
      : "Total (before confirmation): ";
    const presentedTotal = parseMoney(totalLine.slice(totalPrefix.length));
    const computedTotal = items.reduce((sum, item) => sum + item.unit * BigInt(item.qty), 0n);
    if (presentedTotal === null || presentedTotal !== computedTotal) return { status: "ALTERED", photoRef: null };
  } else if (totalLine) {
    return { status: "ALTERED", photoRef: null };
  }

  const customHash = crypto.createHash("sha256").update(customText).digest("hex");
  const itemCanon = items.map((item) =>
    item.shippingMode
      ? `${item.sku}:${item.qty}:${item.unit}:${item.shippingMode}`
      : `${item.sku}:${item.qty}:${item.unit}`
  ).sort().join(";");
  const canonical = `v1|${keyMatch[1]}|${ts}|${refMatch[1]}|${itemCanon}|${customHash}|${photoRef}`;
  if (!verifyCode(keys, keyMatch[1], canonical, checkMatch[1])) return { status: "ALTERED", photoRef: photoRef || null };
  const age = now - date.getTime();
  if (age < 0 || age > maxAgeDays * 86400000) return { status: "EXPIRED", photoRef: photoRef || null };
  return { status: "VALID", photoRef: photoRef || null };
}

module.exports = { verifyMessage };
