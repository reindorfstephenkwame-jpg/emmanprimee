require("dotenv").config();
require("express-async-errors");
const express = require("express");
const helmet = require("helmet");
const session = require("express-session");
const cookieParser = require("cookie-parser");
const MemoryDb = require("./db/memory");
const { PostgresDb } = require("./db");
const loadConfig = require("./config");
const publicRoutes = require("./routes/public");
const adminRoutes = require("./routes/admin");
const errorHandler = require("./middleware/error-handler");
const { originAndCsrf, createCsrfToken } = require("./middleware/request-protection");

const config = loadConfig();
const app = express();
const db = config.memory ? new MemoryDb(config) : new PostgresDb(config.databaseUrl);
app.locals.db = db;
app.locals.config = config;

app.get("/brand.css", (req, res) => {
  res.type("text/css").set("Cache-Control", "public, max-age=3600").send(
    `:root{--brand-paper:${config.brand.paper};--brand-ink:${config.brand.ink};--brand-accent:${config.brand.accent}}`
  );
});

app.set("trust proxy", config.trustProxy);
app.disable("x-powered-by");
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      "default-src": ["'self'"],
      "script-src": ["'self'", "https://challenges.cloudflare.com"],
      "frame-src": ["https://challenges.cloudflare.com"],
      "img-src": ["'self'", "data:"],
      "style-src": ["'self'"],
      "connect-src": ["'self'"],
      "object-src": ["'none'"],
      "base-uri": ["'self'"],
      "frame-ancestors": ["'none'"]
    }
  },
  hsts: config.nodeEnv === "production",
  frameguard: { action: "deny" }
}));
app.use(express.json({ limit: "32kb" }));
app.use(express.urlencoded({ extended: false, limit: "32kb" }));
app.use(cookieParser());
const sessionOptions = {
  name: "ep.sid",
  secret: config.sessionSecret,
  resave: false,
  saveUninitialized: false,
  rolling: true,
  cookie: { httpOnly: true, secure: config.nodeEnv === "production", sameSite: "strict", maxAge: 30 * 60 * 1000 }
};
if (!config.memory) {
  const PgSession = require("connect-pg-simple")(session);
  sessionOptions.store = new PgSession({ pool: db.pool, createTableIfMissing: true, tableName: "session" });
}
app.use(session(sessionOptions));
app.get("/api/csrf", createCsrfToken);
app.use("/api", originAndCsrf);

app.use("/api", publicRoutes);
app.use("/api/admin", adminRoutes);
if (process.env.VERCEL) {
  app.get("/", (req, res) => res.redirect(302, "/index.html"));
}
app.use(express.static("public", { extensions: ["html"], maxAge: config.nodeEnv === "production" ? "1h" : 0 }));
app.use((req, res) => res.status(404).json({ error: "Not found" }));
app.use(errorHandler);

if (require.main === module) {
  (async () => {
    if (!config.memory) await db.query("SELECT 1");
    const server = app.listen(config.port, () => console.log(`Catalog server listening on ${config.port}`));
    if (!config.memory) {
      db.cleanupExpiredPhotos().catch((error) => console.error("Startup photo cleanup failed:", error.message));
    }
    return server;
  })().catch((error) => {
    console.error("Server startup failed:", error.message);
    process.exitCode = 1;
  });
}

module.exports = app;
