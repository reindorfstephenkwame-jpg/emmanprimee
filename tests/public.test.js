process.env.DEV_MEMORY_DB = "true";
process.env.NODE_ENV = "test";
process.env.ALLOWED_ORIGIN = "http://localhost:3000";
const test = require("node:test");
const assert = require("node:assert/strict");
const { verifyMessage } = require("../services/handoff-verification");

const app = require("../server");

async function withServer(run) {
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const port = server.address().port;
  try { await run(`http://127.0.0.1:${port}`); }
  finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

async function requestHeaders(base) {
  const response = await fetch(`${base}/api/csrf`);
  const { csrfToken } = await response.json();
  const cookie = response.headers.get("set-cookie").split(";")[0];
  return { "Content-Type": "application/json", Origin: "http://localhost:3000", Cookie: cookie, "X-CSRF-Token": csrfToken };
}

test("public catalog never exposes private cost fields", async () => {
  await withServer(async (base) => {
    const response = await fetch(`${base}/api/catalog`);
    assert.equal(response.status, 200);
    const body = await response.json();
    const text = JSON.stringify(body);
    for (const field of ["cost_cny_fen", "cny_ghs_rate", "margin", "shipping_ghs"]) {
      assert.equal(text.includes(field), false);
    }
    assert.equal(body.products.every((product) =>
      product.shippingMode === "both" && product.shippingOptions.map((option) => option.mode).join(",") === "air,sea"
    ), true);
    assert.equal(body.products.every((product) =>
      product.shippingOptions.map((option) => [option.leadTimeDaysMin, option.leadTimeDaysMax]).map(String).join(",") === "7,14,45,55" &&
      product.shippingOptions.every((option) => !("pricePesewas" in option))
    ), true);
  });
});

test("handoff rejects unknown and below-MOQ items", async () => {
  await withServer(async (base) => {
    const headers = await requestHeaders(base);
    const unknown = await fetch(`${base}/api/handoff`, {
      method: "POST",
      headers,
      body: JSON.stringify({ items: [{ sku: "UNKNOWN", qty: 1 }] })
    });
    assert.equal(unknown.status, 400);

    const belowMoq = await fetch(`${base}/api/handoff`, {
      method: "POST",
      headers,
      body: JSON.stringify({ items: [{ sku: "EP-0001", qty: 1 }] })
    });
    assert.equal(belowMoq.status, 400);
  });
});

test("handoff recalculates its amount and ignores a browser price", async () => {
  await withServer(async (base) => {
    const headers = await requestHeaders(base);
    const response = await fetch(`${base}/api/handoff`, {
      method: "POST",
      headers,
      body: JSON.stringify({ items: [{ sku: "EP-0001", qty: 3, shippingMode: "air", pricePesewas: 1 }] })
    });
    assert.equal(response.status, 200);
    const result = await response.json();
    const message = new URL(result.waUrl).searchParams.get("text");
    assert.match(message, /EP-0001 x 3 @ GH₵185\.00 \[AIR\]/);
    assert.match(message, /Goods subtotal \(shipping not included\): GH₵555\.00/);
    assert.match(message, /Shipping is charged separately based on the goods' weight\./);
    assert.match(message, /Key: v1/);
    assert.match(message, /Check: [A-Z2-7]{4}-[A-Z2-7]{4}-[A-Z2-7]{2}/);
    assert.equal(verifyMessage(message, app.locals.config.hmacKeys, 90).status, "VALID");
    assert.equal(verifyMessage(message.replace("EP-0001 x 3", "EP-0001 x 4"), app.locals.config.hmacKeys, 90).status, "ALTERED");
    assert.equal(app.locals.db.events.some((event) => event.key.endsWith(":handoff")), true);
  });
});

test("dual-shipping products require a choice but use the same goods price", async () => {
  await withServer(async (base) => {
    const catalogResponse = await fetch(`${base}/api/catalog`);
    const catalog = await catalogResponse.json();
    const product = catalog.products.find((entry) => entry.sku === "EP-0003");
    assert.deepEqual(product.shippingOptions.map((option) => option.mode), ["air", "sea"]);

    const headers = await requestHeaders(base);
    const missingChoice = await fetch(`${base}/api/handoff`, {
      method: "POST",
      headers,
      body: JSON.stringify({ items: [{ sku: "EP-0003", qty: 1 }] })
    });
    assert.equal(missingChoice.status, 400);

    const seaHandoff = await fetch(`${base}/api/handoff`, {
      method: "POST",
      headers,
      body: JSON.stringify({ items: [{ sku: "EP-0003", qty: 1, shippingMode: "sea" }] })
    });
    assert.equal(seaHandoff.status, 200);
    const result = await seaHandoff.json();
    const message = new URL(result.waUrl).searchParams.get("text");
    assert.match(message, new RegExp(`EP-0003 x 1 @ GH₵${(product.pricePesewas / 100).toFixed(2)} \\[SEA CARGO\\]`));
    assert.equal(verifyMessage(message, app.locals.config.hmacKeys, 90).status, "VALID");
    assert.equal(verifyMessage(message.replace("[SEA CARGO]", "[AIR]"), app.locals.config.hmacKeys, 90).status, "ALTERED");
  });
});

test("mutating requests require both the allowed origin and session CSRF token", async () => {
  await withServer(async (base) => {
    const missing = await fetch(`${base}/api/event`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: "http://localhost:3000" },
      body: JSON.stringify({ productId: "product-1", event: "add" })
    });
    assert.equal(missing.status, 403);
    const headers = await requestHeaders(base);
    headers.Origin = "https://evil.example";
    const wrongOrigin = await fetch(`${base}/api/event`, {
      method: "POST",
      headers,
      body: JSON.stringify({ productId: "product-1", event: "add" })
    });
    assert.equal(wrongOrigin.status, 403);
  });
});
