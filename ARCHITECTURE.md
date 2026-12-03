# Architecture

- `server.js` boots Express, middleware and route modules.
- `config/` validates environment and centralizes brand values.
- `db/` contains PostgreSQL migrations and development seed data.
- `routes/public/` handles catalog, events and server-authoritative WhatsApp handoffs.
- `routes/admin/` reserves admin APIs behind MFA-aware middleware.
- `services/` owns pricing, HMAC, image handling and security helpers.
- `public/` is a static, framework-free storefront.

The browser sends SKUs and quantities only. The server computes goods-only prices and creates the WhatsApp message and HMAC check code; shipping is quoted separately based on goods weight. Product, customer, and order tables are intentionally absent.
