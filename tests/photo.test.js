process.env.DEV_MEMORY_DB = "true";
process.env.NODE_ENV = "test";
process.env.ALLOWED_ORIGIN = "http://localhost:3000";
const test = require("node:test");
const assert = require("node:assert/strict");
const sharp = require("sharp");
const app = require("../server");

async function withServer(run) {
  const server = app.listen(0);
  await new Promise((resolve) => server.once("listening", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try { await run(base); }
  finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test("photo upload re-encodes images and does not expose a public photo URL", async () => {
  const image = await sharp({ create: { width: 10, height: 12, channels: 3, background: "#d84a28" } }).png().toBuffer();
  await withServer(async (base) => {
    const csrfResponse = await fetch(`${base}/api/csrf`);
    const { csrfToken } = await csrfResponse.json();
    const cookie = csrfResponse.headers.get("set-cookie").split(";")[0];
    const form = new FormData();
    form.append("photo", new Blob([image], { type: "image/png" }), "reference.png");
    const response = await fetch(`${base}/api/photo`, {
      method: "POST",
      headers: { Origin: "http://localhost:3000", Cookie: cookie, "X-CSRF-Token": csrfToken },
      body: form
    });
    assert.equal(response.status, 201);
    const { photoRef } = await response.json();
    assert.match(photoRef, /^PH-[A-Z2-9]{8}$/);
    const publicAccess = await fetch(`${base}/api/photo/${photoRef}`);
    assert.equal(publicAccess.status, 404);
    const stored = await app.locals.db.getPhoto(photoRef);
    assert.equal(stored.mime, "image/webp");
    assert.equal((await sharp(stored.data).metadata()).format, "webp");
    const savedImage = await app.locals.db.storeProductImage("EP-0001", {
      data: stored.data, width: stored.width, height: stored.height, bytes: stored.bytes
    }, "test-admin");
    const catalogResponse = await fetch(`${base}/api/catalog`);
    const catalog = await catalogResponse.json();
    const catalogProduct = catalog.products.find((product) => product.sku === "EP-0001");
    assert.equal(catalogProduct.image.url, `/api/image/${savedImage.id}`);
    const productImage = await fetch(`${base}/api/image/${savedImage.id}`);
    assert.equal(productImage.status, 200);
    assert.equal(productImage.headers.get("content-type"), "image/webp");
  });
});
