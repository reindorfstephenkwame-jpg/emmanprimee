CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE admin_users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE NOT NULL,
  password_hash text NOT NULL,
  totp_secret_enc bytea,
  role text NOT NULL CHECK (role IN ('owner','staff')),
  active boolean NOT NULL DEFAULT false,
  failed_attempts int NOT NULL DEFAULT 0,
  locked_until timestamptz,
  totp_last_step bigint NOT NULL DEFAULT 0,
  invite_token_hash text,
  invite_expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz
);

CREATE TABLE categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id uuid REFERENCES categories(id),
  name text NOT NULL,
  slug text UNIQUE NOT NULL,
  sort int NOT NULL DEFAULT 0,
  margin_pct numeric,
  margin_flat_pesewas int NOT NULL DEFAULT 0
);

CREATE TABLE products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  sku text UNIQUE NOT NULL,
  slug text UNIQUE NOT NULL,
  name text NOT NULL,
  description text NOT NULL,
  category_id uuid REFERENCES categories(id),
  cost_cny_fen int NOT NULL,
  weight_kg numeric(8,3),
  cbm numeric(8,4),
  shipping_mode text NOT NULL CHECK (shipping_mode IN ('air','sea','both')),
  moq int NOT NULL DEFAULT 1,
  availability text NOT NULL CHECK (availability IN ('in_stock','pre_order')),
  lead_time_days_min int,
  lead_time_days_max int,
  margin_pct_override numeric,
  margin_flat_override_pesewas int,
  published boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE product_options (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  name text NOT NULL,
  "values" jsonb NOT NULL
);

CREATE TABLE product_images (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  product_id uuid NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  data bytea NOT NULL,
  mime text NOT NULL,
  width int NOT NULL,
  height int NOT NULL,
  sort int NOT NULL DEFAULT 0,
  is_primary boolean NOT NULL DEFAULT false
);

CREATE TABLE settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL
);

CREATE TABLE shipment_cutoffs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mode text NOT NULL CHECK (mode IN ('air','sea')),
  closes_on date NOT NULL,
  eta_text text,
  active boolean NOT NULL DEFAULT true
);

CREATE TABLE request_photos (
  id text PRIMARY KEY,
  data bytea NOT NULL,
  mime text NOT NULL DEFAULT 'image/webp',
  width int NOT NULL,
  height int NOT NULL,
  bytes int NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  pinned boolean NOT NULL DEFAULT false,
  pinned_by uuid REFERENCES admin_users(id),
  pinned_at timestamptz
);

CREATE TABLE daily_product_events (
  day date NOT NULL,
  product_id uuid NOT NULL REFERENCES products(id),
  event text NOT NULL CHECK (event IN ('add','handoff')),
  count int NOT NULL DEFAULT 0,
  PRIMARY KEY (day, product_id, event)
);

CREATE TABLE audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  admin_user_id uuid REFERENCES admin_users(id),
  action text NOT NULL,
  entity text NOT NULL,
  entity_id text,
  detail jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
