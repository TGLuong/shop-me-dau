CREATE TABLE products (
  id          TEXT PRIMARY KEY,
  brand       TEXT NOT NULL,
  name        TEXT NOT NULL,
  category    TEXT NOT NULL DEFAULT 'Skincare',
  size        TEXT NOT NULL DEFAULT '',
  price       INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT 'IN_STOCK' CHECK (status IN ('IN_STOCK','PRE_ORDER','SOLD_OUT')),
  stock       INTEGER NOT NULL DEFAULT 0,
  note        TEXT NOT NULL DEFAULT '',
  image_key   TEXT,          -- object key trong R2 (ảnh upload)
  image_url   TEXT,          -- link ảnh bên ngoài (khi dán URL)
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);
CREATE INDEX idx_products_updated ON products(updated_at DESC);

-- shopName, shopDesc, zaloPhone, promoText, admin_pin_hash
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE admin_sessions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);

CREATE TABLE login_attempts (
  ip         TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX idx_login_attempts ON login_attempts(ip, created_at);
