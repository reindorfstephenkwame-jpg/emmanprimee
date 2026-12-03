async function verifyTurnstile(req, res, next) {
  const config = req.app.locals.config;
  if (config.nodeEnv !== "production") return next();
  const token = req.body && req.body.turnstileToken;
  if (typeof token !== "string" || token.length < 10 || token.length > 2048) {
    return res.status(400).json({ error: "Complete the security check and try again" });
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ secret: config.turnstileSecret, response: token }),
      signal: controller.signal
    });
    if (!response.ok) return res.status(502).json({ error: "Security check is temporarily unavailable" });
    const result = await response.json();
    const expectedHost = new URL(config.allowedOrigin).hostname;
    if (!result.success || result.hostname !== expectedHost) {
      return res.status(400).json({ error: "Complete the security check and try again" });
    }
    next();
  } catch {
    res.status(502).json({ error: "Security check is temporarily unavailable" });
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = verifyTurnstile;
