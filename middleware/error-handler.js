module.exports = function errorHandler(err, req, res, next) {
  void next;
  if (process.env.NODE_ENV !== "production") console.error(err);
  const status = err.status || (err.type === "entity.too.large" || err.code === "LIMIT_FILE_SIZE" ? 413 : err.name === "MulterError" ? 400 : 500);
  res.status(status).json({ error: status >= 500 ? "Internal server error" : (err.message || "Invalid request") });
};
