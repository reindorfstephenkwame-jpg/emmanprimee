process.env.DEV_MEMORY_DB = "true";
process.env.NODE_ENV = "test";
process.env.ALLOWED_ORIGIN = "http://localhost:3000";
process.env.TOTP_ENC_KEY = Buffer.alloc(32, 7).toString("base64");
const test = require("node:test");
const assert = require("node:assert/strict");
const argon2 = require("argon2");
const sharp = require("sharp");
const app = require("../server");
const { generateSecret, codeAt } = require("../services/totp");
const { encryptSecret, decryptSecret } = require("../services/secret-encryption");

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

test("admin routes require MFA-backed login and reject TOTP reuse", async () => {
  const secret = generateSecret();
  const password = "test-password-long-enough";
  app.locals.db.adminUsers.push({
    id: "owner-1",
    email: "owner@example.test",
    password_hash: await argon2.hash(password, { type: argon2.argon2id }),
    totp_secret_enc: Buffer.from(encryptSecret(secret), "base64"),
    role: "owner",
    active: true,
    failed_attempts: 0,
    totp_last_step: 0
  });
  await withServer(async (base) => {
    const unauthenticated = await fetch(`${base}/api/admin/status`);
    assert.equal(unauthenticated.status, 401);

    const csrfResponse = await fetch(`${base}/api/csrf`);
    const csrf = await csrfResponse.json();
    const cookie = csrfResponse.headers.get("set-cookie").split(";")[0];
    const code = codeAt(secret, Math.floor(Date.now() / 30000));
    const login = await fetch(`${base}/api/admin/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        Cookie: cookie,
        "X-CSRF-Token": csrf.csrfToken
      },
      body: JSON.stringify({ email: "owner@example.test", password, code })
    });
    assert.equal(login.status, 200);
    const loginBody = await login.json();
    const sessionCookie = login.headers.get("set-cookie").split(";")[0];

    const authorized = await fetch(`${base}/api/admin/status`, { headers: { Cookie: sessionCookie } });
    assert.equal(authorized.status, 200);
    assert.equal((await authorized.json()).role, "owner");

    const adminHeaders = {
      "Content-Type": "application/json",
      Origin: "http://localhost:3000",
      Cookie: sessionCookie,
      "X-CSRF-Token": loginBody.csrfToken
    };
    const productResponse = await fetch(`${base}/api/admin/products`, {
      method: "POST",
      headers: adminHeaders,
      body: JSON.stringify({
        sku: "EP-9999",
        slug: "admin-test-product",
        name: "Admin test product",
        description: "Test catalogue item",
        category_id: "home",
        cost_cny_fen: 12000,
        weight_kg: 1.25,
        cbm: 0.02,
        shipping_mode: "both",
        moq: 1,
        availability: "pre_order",
        lead_time_days_min: 7,
        lead_time_days_max: 14,
        margin_pct_override: null,
        margin_flat_override_pesewas: null,
        published: true,
        options: [{ name: "Colour", values: ["Black", "White"] }]
      })
    });
    assert.equal(productResponse.status, 200);
    const listedProducts = await fetch(`${base}/api/admin/products`, { headers: { Cookie: sessionCookie } });
    const savedProduct = (await listedProducts.json()).products.find((item) => item.sku === "EP-9999");
    assert.deepEqual(savedProduct.options, [{ name: "Colour", values: ["Black", "White"] }]);

    const settingsResponse = await fetch(`${base}/api/admin/settings`, {
      method: "PATCH",
      headers: adminHeaders,
      body: JSON.stringify({ air_per_kg_ghs: 37 })
    });
    assert.equal(settingsResponse.status, 200);
    assert.equal((await settingsResponse.json()).settings.air_per_kg_ghs, 37);

    const cutoffDate = (days) => new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
    for (const [days, eta] of [[2, "First sailing"], [4, "Next sailing"]]) {
      const cutoffResponse = await fetch(`${base}/api/admin/cutoffs`, {
        method: "POST",
        headers: adminHeaders,
        body: JSON.stringify({ mode: "sea", closes_on: cutoffDate(days), eta_text: eta })
      });
      assert.equal(cutoffResponse.status, 200);
    }
    const cutoffList = await fetch(`${base}/api/admin/cutoffs`, { headers: { Cookie: sessionCookie } });
    const seaCutoffs = (await cutoffList.json()).cutoffs.filter((cutoff) => cutoff.mode === "sea");
    assert.equal(seaCutoffs.length, 1);
    assert.equal(seaCutoffs[0].eta_text, "Next sailing");

    const form = new FormData();
    const imageData = await sharp({
      create: { width: 10, height: 10, channels: 3, background: "#d84a28" }
    }).png().toBuffer();
    form.append("image", new Blob([imageData], { type: "image/png" }), "product.png");
    const upload = await fetch(`${base}/api/admin/products/EP-0001/images`, {
      method: "POST",
      headers: {
        Origin: "http://localhost:3000",
        Cookie: sessionCookie,
        "X-CSRF-Token": loginBody.csrfToken
      },
      body: form
    });
    assert.equal(upload.status, 201);
    const uploaded = await upload.json();
    const publicImage = await fetch(`${base}/api/image/${uploaded.image.id}`);
    assert.equal(publicImage.status, 200);
    assert.equal(publicImage.headers.get("content-type"), "image/webp");

    const inviteResponse = await fetch(`${base}/api/admin/users/invite`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        Cookie: sessionCookie,
        "X-CSRF-Token": loginBody.csrfToken
      },
      body: JSON.stringify({ email: "staff@example.test", role: "staff" })
    });
    assert.equal(inviteResponse.status, 201);
    const invite = await inviteResponse.json();
    const inviteToken = new URL(invite.setupUrl).searchParams.get("token");
    const inviteUser = await app.locals.db.getAdminByInviteHash(require("node:crypto").createHash("sha256").update(inviteToken).digest("hex"));
    const inviteSecret = decryptSecret(inviteUser.totp_secret_enc);
    const setupResponse = await fetch(`${base}/api/admin/setup-info?token=${encodeURIComponent(inviteToken)}`);
    assert.equal(setupResponse.status, 200);
    assert.match((await setupResponse.json()).qrDataUrl, /^data:image\/png;base64,/);
    const setup = await fetch(`${base}/api/admin/setup`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        Cookie: sessionCookie,
        "X-CSRF-Token": loginBody.csrfToken
      },
      body: JSON.stringify({
        token: inviteToken,
        password: "a-different-long-password",
        code: codeAt(inviteSecret, Math.floor(Date.now() / 30000))
      })
    });
    assert.equal(setup.status, 201);
    assert.equal((await app.locals.db.getAdminByEmail("staff@example.test")).active, true);

    const reused = await fetch(`${base}/api/admin/login`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Origin: "http://localhost:3000",
        Cookie: sessionCookie,
        "X-CSRF-Token": loginBody.csrfToken
      },
      body: JSON.stringify({ email: "owner@example.test", password, code })
    });
    assert.equal(reused.status, 401);
  });
});

test("scheduled cleanup requires cron authorization and accepts Vercel bearer auth", async () => {
  await withServer(async (base) => {
    const unauthorized = await fetch(`${base}/api/admin/cleanup`, { method: "POST" });
    assert.equal(unauthorized.status, 403);

    const authorized = await fetch(`${base}/api/admin/cleanup`, {
      method: "POST",
      headers: { Authorization: `Bearer ${app.locals.config.cronKey}` }
    });
    assert.equal(authorized.status, 200);
    assert.deepEqual(await authorized.json(), { deleted: 0 });

    const legacy = await fetch(`${base}/api/admin/cleanup`, {
      method: "POST",
      headers: { "x-cron-key": app.locals.config.cronKey }
    });
    assert.equal(legacy.status, 200);
  });
});
