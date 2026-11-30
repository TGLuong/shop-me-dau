import { Hono, type Context, type Next } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';

type Env = {
  DB: D1Database;
  BUCKET: R2Bucket;
  ASSETS: Fetcher;
  // Giới hạn R2 (wrangler.jsonc → vars)
  R2_MAX_TOTAL_MB?: string;
  R2_MAX_DAILY_UPLOADS?: string;
  R2_MAX_DAILY_MB?: string;
};

class QuotaError extends Error {}

const MB = 1024 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;

function quotaLimits(env: Env) {
  return {
    totalBytes: (Number(env.R2_MAX_TOTAL_MB) || 500) * MB,
    dailyUploads: Number(env.R2_MAX_DAILY_UPLOADS) || 300,
    dailyBytes: (Number(env.R2_MAX_DAILY_MB) || 150) * MB,
  };
}

async function storageUsage(db: D1Database) {
  const [total, daily] = await db.batch<{ bytes: number; n: number }>([
    db.prepare('SELECT COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS n FROM r2_objects'),
    db.prepare('SELECT COALESCE(SUM(size), 0) AS bytes, COUNT(*) AS n FROM upload_log WHERE created_at > ?').bind(Date.now() - DAY_MS),
  ]);
  return { total: total.results[0], daily: daily.results[0] };
}

type ProductRow = {
  id: string;
  brand: string;
  name: string;
  category: string;
  size: string;
  price: number;
  status: string;
  stock: number;
  note: string;
  image_key: string | null;
  image_url: string | null;
  created_at: number;
  updated_at: number;
};

const SESSION_COOKIE = 'smd_admin';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 ngày
const LOGIN_WINDOW_MS = 15 * 60 * 1000; // 15 phút
const LOGIN_MAX_FAILS = 5;
const PBKDF2_ITER = 100_000;
const MAX_IMAGE_BYTES = 3 * 1024 * 1024;
const PUBLIC_SETTING_KEYS = ['shopName', 'shopDesc', 'zaloPhone', 'promoText'] as const;
const STATUSES = ['IN_STOCK', 'PRE_ORDER', 'SOLD_OUT'];
const IMAGE_TYPES: Record<string, string> = {
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

const app = new Hono<{ Bindings: Env }>();

// ---------------- helpers ----------------
const b64 = (buf: ArrayBuffer | Uint8Array) =>
  btoa(String.fromCharCode(...new Uint8Array(buf as ArrayBuffer)));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function pbkdf2(pin: string, salt: Uint8Array, iter: number) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter }, key, 256);
}

async function hashPin(pin: string) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const bits = await pbkdf2(pin, salt, PBKDF2_ITER);
  return `pbkdf2$${PBKDF2_ITER}$${b64(salt)}$${b64(bits)}`;
}

async function verifyPin(pin: string, stored: string) {
  const [algo, iterStr, saltB64, hashB64] = stored.split('$');
  if (algo !== 'pbkdf2') return false;
  const bits = new Uint8Array(await pbkdf2(pin, unb64(saltB64), Number(iterStr)));
  const expected = unb64(hashB64);
  if (bits.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < bits.length; i++) diff |= bits[i] ^ expected[i];
  return diff === 0;
}

async function sha256(s: string) {
  return b64(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
}

function toProduct(r: ProductRow) {
  return {
    id: r.id,
    brand: r.brand,
    name: r.name,
    category: r.category,
    size: r.size,
    price: r.price,
    status: r.status,
    stock: r.stock,
    note: r.note,
    image: r.image_key ? `/img/${r.image_key}` : r.image_url || '',
    imageKey: r.image_key,
    updatedAt: r.updated_at,
  };
}

async function getSettings(db: D1Database) {
  const { results } = await db.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>();
  const out: Record<string, string> = { shopName: '', shopDesc: '', zaloPhone: '', promoText: '' };
  for (const r of results) if ((PUBLIC_SETTING_KEYS as readonly string[]).includes(r.key)) out[r.key] = r.value;
  return out;
}

const str = (v: unknown, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v: unknown) => Math.max(0, Math.floor(Number(v) || 0));

/** Chuẩn hoá & kiểm tra dữ liệu sản phẩm từ client. */
function cleanProduct(body: any) {
  const status = STATUSES.includes(body?.status) ? body.status : 'IN_STOCK';
  const imageKey = typeof body?.imageKey === 'string' && /^products\/[\w.-]+$/.test(body.imageKey) ? body.imageKey : null;
  let imageUrl = str(body?.imageUrl, 2000);
  if (imageUrl && !/^https?:\/\//i.test(imageUrl)) imageUrl = '';
  return {
    brand: str(body?.brand, 100),
    name: str(body?.name, 300),
    category: str(body?.category, 50) || 'Skincare',
    size: str(body?.size, 100),
    price: int(body?.price),
    status,
    stock: int(body?.stock),
    note: str(body?.note, 500),
    image_key: imageKey,
    image_url: imageKey ? null : imageUrl || null,
  };
}

async function deleteImageIfUnused(env: Env, key: string | null) {
  if (!key) return;
  const used = await env.DB.prepare('SELECT 1 FROM products WHERE image_key = ? LIMIT 1').bind(key).first();
  if (!used) await deleteObjects(env, [key]);
}

async function deleteObjects(env: Env, keys: string[]) {
  if (!keys.length) return;
  await env.BUCKET.delete(keys);
  await env.DB.batch(keys.map((k) => env.DB.prepare('DELETE FROM r2_objects WHERE key = ?').bind(k)));
}

/** Ghi ảnh lên R2 — nơi DUY NHẤT ghi vào bucket, nên mọi giới hạn dung lượng đặt ở đây. */
async function putImage(env: Env, data: ArrayBuffer | Uint8Array, contentType: string) {
  const ext = IMAGE_TYPES[contentType];
  if (!ext) throw new Error('Định dạng ảnh không hỗ trợ');
  const size = data.byteLength;
  if (size > MAX_IMAGE_BYTES) throw new Error('Ảnh quá lớn (tối đa 3MB)');

  const limit = quotaLimits(env);
  const { total, daily } = await storageUsage(env.DB);
  if (total.bytes + size > limit.totalBytes) {
    throw new QuotaError(`Kho ảnh đã đầy (${Math.round(limit.totalBytes / MB)} MB). Hãy xoá bớt sản phẩm/ảnh cũ.`);
  }
  if (daily.n + 1 > limit.dailyUploads || daily.bytes + size > limit.dailyBytes) {
    throw new QuotaError('Đã đạt giới hạn upload ảnh trong 24 giờ. Vui lòng thử lại sau.');
  }

  const key = `products/${crypto.randomUUID()}.${ext}`;
  const now = Date.now();
  await env.BUCKET.put(key, data, { httpMetadata: { contentType, cacheControl: 'public, max-age=31536000, immutable' } });
  await env.DB.batch([
    env.DB.prepare('INSERT INTO r2_objects (key, size, created_at) VALUES (?, ?, ?)').bind(key, size, now),
    env.DB.prepare('INSERT INTO upload_log (created_at, size) VALUES (?, ?)').bind(now, size),
  ]);
  return key;
}

// ---------------- auth ----------------
async function isAdmin(c: Context<{ Bindings: Env }>) {
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return false;
  const row = await c.env.DB.prepare('SELECT expires_at FROM admin_sessions WHERE token_hash = ?')
    .bind(await sha256(token))
    .first<{ expires_at: number }>();
  return !!row && row.expires_at > Date.now();
}

async function requireAdmin(c: Context<{ Bindings: Env }>, next: Next) {
  if (!(await isAdmin(c))) return c.json({ error: 'Phiên quản trị đã hết hạn, vui lòng nhập lại PIN' }, 401);
  await next();
}

app.post('/api/admin/login', async (c) => {
  const db = c.env.DB;
  const ip = c.req.header('cf-connecting-ip') || 'local';
  const since = Date.now() - LOGIN_WINDOW_MS;
  const fails = await db.prepare('SELECT COUNT(*) AS n FROM login_attempts WHERE ip = ? AND created_at > ?')
    .bind(ip, since)
    .first<{ n: number }>();
  if ((fails?.n ?? 0) >= LOGIN_MAX_FAILS) {
    return c.json({ error: 'Nhập sai quá nhiều lần. Vui lòng thử lại sau 15 phút.' }, 429);
  }

  const { pin } = await c.req.json<{ pin?: string }>().catch(() => ({ pin: '' }));
  const stored = await db.prepare("SELECT value FROM settings WHERE key = 'admin_pin_hash'").first<{ value: string }>();
  if (!stored) return c.json({ error: 'Chưa cài PIN. Chạy: npm run set-pin -- <PIN>' }, 500);

  if (!pin || !(await verifyPin(String(pin), stored.value))) {
    await db.batch([
      db.prepare('INSERT INTO login_attempts (ip, created_at) VALUES (?, ?)').bind(ip, Date.now()),
      db.prepare('DELETE FROM login_attempts WHERE created_at < ?').bind(since),
    ]);
    return c.json({ error: 'Mã PIN không chính xác!' }, 401);
  }

  const token = b64(crypto.getRandomValues(new Uint8Array(32)));
  await db.batch([
    db.prepare('INSERT INTO admin_sessions (token_hash, expires_at) VALUES (?, ?)').bind(await sha256(token), Date.now() + SESSION_TTL_MS),
    db.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').bind(Date.now()),
    db.prepare('DELETE FROM login_attempts WHERE ip = ?').bind(ip),
  ]);
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Strict',
    path: '/',
    maxAge: SESSION_TTL_MS / 1000,
  });
  return c.json({ ok: true });
});

app.post('/api/admin/logout', async (c) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) await c.env.DB.prepare('DELETE FROM admin_sessions WHERE token_hash = ?').bind(await sha256(token)).run();
  deleteCookie(c, SESSION_COOKIE, { path: '/' });
  return c.json({ ok: true });
});

// ---------------- public ----------------
app.get('/api/bootstrap', async (c) => {
  const [{ results }, settings, admin] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM products ORDER BY updated_at DESC').all<ProductRow>(),
    getSettings(c.env.DB),
    isAdmin(c),
  ]);
  c.header('Cache-Control', 'no-store');
  return c.json({ settings, products: results.map(toProduct), isAdmin: admin });
});

app.get('/img/*', async (c) => {
  const key = decodeURIComponent(new URL(c.req.url).pathname.slice('/img/'.length));
  if (!/^products\/[\w.-]+$/.test(key)) return c.notFound();

  const etagIn = c.req.header('if-none-match');
  const obj = await c.env.BUCKET.get(key, etagIn ? { onlyIf: { etagDoesNotMatch: etagIn.replace(/"/g, '') } } : undefined);
  if (!obj) return c.notFound();

  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set('etag', obj.httpEtag);
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  if (!('body' in obj) || !obj.body) return new Response(null, { status: 304, headers });
  return new Response(obj.body, { headers });
});

// ---------------- admin ----------------
const admin = new Hono<{ Bindings: Env }>();
admin.use('*', requireAdmin);

admin.post('/upload', async (c) => {
  const type = (c.req.header('content-type') || '').split(';')[0].trim();
  try {
    const key = await putImage(c.env, await c.req.arrayBuffer(), type);
    return c.json({ key, url: `/img/${key}` });
  } catch (e: any) {
    return c.json({ error: e.message }, e instanceof QuotaError ? 429 : 400);
  }
});

admin.get('/storage', async (c) => {
  const limit = quotaLimits(c.env);
  const { total, daily } = await storageUsage(c.env.DB);
  return c.json({
    totalMB: +(total.bytes / MB).toFixed(1),
    maxTotalMB: Math.round(limit.totalBytes / MB),
    images: total.n,
    dailyUploads: daily.n,
    maxDailyUploads: limit.dailyUploads,
    dailyMB: +(daily.bytes / MB).toFixed(1),
    maxDailyMB: Math.round(limit.dailyBytes / MB),
  });
});

admin.post('/products', async (c) => {
  const p = cleanProduct(await c.req.json());
  if (!p.brand || !p.name) return c.json({ error: 'Thiếu thương hiệu hoặc tên sản phẩm' }, 400);
  const id = 'sp-' + crypto.randomUUID();
  const now = Date.now();
  await c.env.DB.prepare(
    `INSERT INTO products (id, brand, name, category, size, price, status, stock, note, image_key, image_url, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(id, p.brand, p.name, p.category, p.size, p.price, p.status, p.stock, p.note, p.image_key, p.image_url, now, now)
    .run();
  const row = await c.env.DB.prepare('SELECT * FROM products WHERE id = ?').bind(id).first<ProductRow>();
  return c.json(toProduct(row!));
});

admin.put('/products/:id', async (c) => {
  const id = c.req.param('id');
  const old = await c.env.DB.prepare('SELECT * FROM products WHERE id = ?').bind(id).first<ProductRow>();
  if (!old) return c.json({ error: 'Không tìm thấy sản phẩm' }, 404);
  const p = cleanProduct(await c.req.json());
  if (!p.brand || !p.name) return c.json({ error: 'Thiếu thương hiệu hoặc tên sản phẩm' }, 400);
  await c.env.DB.prepare(
    `UPDATE products SET brand=?, name=?, category=?, size=?, price=?, status=?, stock=?, note=?, image_key=?, image_url=?, updated_at=?
     WHERE id=?`
  )
    .bind(p.brand, p.name, p.category, p.size, p.price, p.status, p.stock, p.note, p.image_key, p.image_url, Date.now(), id)
    .run();
  if (old.image_key && old.image_key !== p.image_key) await deleteImageIfUnused(c.env, old.image_key);
  const row = await c.env.DB.prepare('SELECT * FROM products WHERE id = ?').bind(id).first<ProductRow>();
  return c.json(toProduct(row!));
});

// Cập nhật nhanh trạng thái / tồn kho từ thẻ sản phẩm
admin.patch('/products/:id', async (c) => {
  const id = c.req.param('id');
  const body = await c.req.json<{ status?: string; stock?: number }>();
  const status = STATUSES.includes(body.status as string) ? body.status : null;
  const stock = body.stock === undefined ? null : int(body.stock);
  const res = await c.env.DB.prepare(
    'UPDATE products SET status = COALESCE(?, status), stock = COALESCE(?, stock), updated_at = ? WHERE id = ?'
  )
    .bind(status, stock, Date.now(), id)
    .run();
  if (!res.meta.changes) return c.json({ error: 'Không tìm thấy sản phẩm' }, 404);
  const row = await c.env.DB.prepare('SELECT * FROM products WHERE id = ?').bind(id).first<ProductRow>();
  return c.json(toProduct(row!));
});

admin.delete('/products/:id', async (c) => {
  const id = c.req.param('id');
  const old = await c.env.DB.prepare('SELECT image_key FROM products WHERE id = ?').bind(id).first<{ image_key: string | null }>();
  if (!old) return c.json({ error: 'Không tìm thấy sản phẩm' }, 404);
  await c.env.DB.prepare('DELETE FROM products WHERE id = ?').bind(id).run();
  await deleteImageIfUnused(c.env, old.image_key);
  return c.json({ ok: true });
});

admin.put('/settings', async (c) => {
  const body = await c.req.json<Record<string, unknown>>();
  const db = c.env.DB;
  const stmts: D1PreparedStatement[] = [];
  for (const k of PUBLIC_SETTING_KEYS) {
    if (body[k] === undefined) continue;
    const v = str(body[k], 500);
    if (k === 'shopName' && !v) continue;
    stmts.push(db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(k, v));
  }

  const newPin = str(body.newPin, 50);
  let pinChanged = false;
  if (newPin) {
    if (!/^\d{4,12}$/.test(newPin)) return c.json({ error: 'PIN mới phải gồm 4–12 chữ số' }, 400);
    stmts.push(db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_pin_hash', ?)").bind(await hashPin(newPin)));
    // Đăng xuất mọi thiết bị khác, giữ lại phiên hiện tại
    const current = await sha256(getCookie(c, SESSION_COOKIE) || '');
    stmts.push(db.prepare('DELETE FROM admin_sessions WHERE token_hash != ?').bind(current));
    pinChanged = true;
  }
  if (stmts.length) await db.batch(stmts);
  return c.json({ settings: await getSettings(db), pinChanged });
});

admin.get('/export', async (c) => {
  const [{ results }, settings] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM products ORDER BY updated_at DESC').all<ProductRow>(),
    getSettings(c.env.DB),
  ]);
  const origin = new URL(c.req.url).origin;
  const products = results.map((r) => {
    const p = toProduct(r);
    return { ...p, image: p.image.startsWith('/') ? origin + p.image : p.image };
  });
  return c.json({ version: 2, exportedAt: new Date().toISOString(), settings, products });
});

/**
 * Nạp file sao lưu (cả file từ bản HTML cũ dùng localStorage).
 * Ảnh base64 sẽ được chuyển lên R2; ảnh /img/... của chính shop được giữ nguyên key.
 * Thay thế toàn bộ danh sách sản phẩm hiện tại.
 */
admin.post('/import', async (c) => {
  const body = await c.req.json<{ settings?: Record<string, unknown>; products?: any[] }>().catch(() => null);
  if (!body || !Array.isArray(body.products)) return c.json({ error: 'File JSON không đúng định dạng!' }, 400);
  const db = c.env.DB;
  const origin = new URL(c.req.url).origin;
  const now = Date.now();
  const stmts: D1PreparedStatement[] = [db.prepare('DELETE FROM products')];
  const keptKeys = new Set<string>();
  let imported = 0;
  let imageFailed = 0;

  for (let i = 0; i < body.products.length; i++) {
    const raw = body.products[i];
    let image: string = typeof raw?.image === 'string' ? raw.image : '';
    let imageKey: string | null = null;
    let imageUrl: string | null = null;

    const dataMatch = image.match(/^data:(image\/[\w+.-]+);base64,(.+)$/);
    if (dataMatch) {
      try {
        imageKey = await putImage(c.env, unb64(dataMatch[2]), dataMatch[1]);
      } catch {
        imageKey = null;
        imageFailed++;
      }
    } else {
      if (image.startsWith(origin)) image = image.slice(origin.length);
      const own = image.match(/^\/img\/(products\/[\w.-]+)$/);
      if (own) imageKey = own[1];
      else if (/^https?:\/\//i.test(image)) imageUrl = image;
    }
    if (imageKey) keptKeys.add(imageKey);

    const p = cleanProduct({ ...raw, imageKey, imageUrl });
    if (!p.brand || !p.name) continue;
    const ts = Number(raw?.updatedAt) || now - i;
    imported++;
    stmts.push(
      db.prepare(
        `INSERT INTO products (id, brand, name, category, size, price, status, stock, note, image_key, image_url, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind('sp-' + crypto.randomUUID(), p.brand, p.name, p.category, p.size, p.price, p.status, p.stock, p.note, p.image_key, p.image_url, ts, ts)
    );
  }

  if (body.settings && typeof body.settings === 'object') {
    for (const k of PUBLIC_SETTING_KEYS) {
      const v = str(body.settings[k], 500);
      if (v) stmts.push(db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(k, v));
    }
  }

  const oldKeys = await db.prepare('SELECT image_key FROM products WHERE image_key IS NOT NULL').all<{ image_key: string }>();
  await db.batch(stmts);
  // Dọn ảnh không còn dùng
  const orphan = oldKeys.results.map((r) => r.image_key).filter((k) => !keptKeys.has(k));
  await deleteObjects(c.env, orphan);

  return c.json({ imported, imageFailed });
});

app.route('/api/admin', admin);

app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));
app.all('*', (c) => c.env.ASSETS.fetch(c.req.raw));

/** Cron hằng ngày: xoá ảnh đã upload nhưng không gắn vào sản phẩm nào (quá 24h), dọn log cũ. */
async function cleanup(env: Env) {
  const cutoff = Date.now() - DAY_MS;
  const { results } = await env.DB.prepare(
    `SELECT key FROM r2_objects
     WHERE created_at < ? AND key NOT IN (SELECT image_key FROM products WHERE image_key IS NOT NULL)
     LIMIT 1000`
  )
    .bind(cutoff)
    .all<{ key: string }>();
  await deleteObjects(env, results.map((r) => r.key));
  await env.DB.batch([
    env.DB.prepare('DELETE FROM upload_log WHERE created_at < ?').bind(Date.now() - 2 * DAY_MS),
    env.DB.prepare('DELETE FROM login_attempts WHERE created_at < ?').bind(cutoff),
    env.DB.prepare('DELETE FROM admin_sessions WHERE expires_at < ?').bind(Date.now()),
  ]);
}

export default {
  fetch: app.fetch,
  async scheduled(_event: ScheduledController, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(cleanup(env));
  },
} satisfies ExportedHandler<Env>;
