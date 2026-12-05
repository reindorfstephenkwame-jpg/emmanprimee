const crypto = require("crypto");

function secureEqual(left, right) {
  if (!left || !right) return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function isCronAuthorized(req) {
  const key = req.app.locals.config.cronKey;
  return secureEqual(req.get("x-cron-key"), key) ||
    secureEqual(req.get("authorization"), `Bearer ${key}`);
}

function originAndCsrf(req, res, next) {
  if (["GET", "HEAD", "OPTIONS"].includes(req.method)) return next();
  if (req.path === "/admin/cleanup" && isCronAuthorized(req)) return next();
  const expected = req.app.locals.config.allowedOrigin;
  if (req.get("origin") !== expected) {
    return res.status(403).json({ error: "Request origin is not allowed" });
  }
  const expectedToken = req.session.csrfToken;
  const supplied = req.get("x-csrf-token");
  if (!expectedToken || !supplied) return res.status(403).json({ error: "CSRF token is required" });
  const a = Buffer.from(expectedToken);
  const b = Buffer.from(supplied);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(403).json({ error: "CSRF token is invalid" });
  }
  next();
}

function createCsrfToken(req, res) {
  if (!req.session.csrfToken) req.session.csrfToken = crypto.randomBytes(32).toString("base64url");
  res.set("Cache-Control", "no-store");
  res.json({ csrfToken: req.session.csrfToken });
}

module.exports = { originAndCsrf, createCsrfToken, isCronAuthorized };
