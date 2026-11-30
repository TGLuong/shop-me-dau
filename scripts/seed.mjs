// Nạp dữ liệu mẫu: cài đặt shop, PIN mặc định 1234 (nếu chưa có), 8 sản phẩm mẫu + ảnh lên R2.
//   npm run seed:local   |   npm run seed:remote
// Sản phẩm mẫu chỉ được nạp khi shop chưa có sản phẩm thật nào.
import { readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashPin, sql, target, wrangler, DB_NAME, BUCKET } from './lib.mjs';

const where = target(process.argv);
const here = dirname(fileURLToPath(import.meta.url));
const data = JSON.parse(readFileSync(join(here, 'sample-data.json'), 'utf8'));
const tmp = mkdtempSync(join(tmpdir(), 'smd-seed-'));

const lines = [];
for (const [k, v] of Object.entries(data.settings)) {
  lines.push(`INSERT OR IGNORE INTO settings (key, value) VALUES (${sql(k)}, ${sql(v)});`);
}
lines.push(`INSERT OR IGNORE INTO settings (key, value) VALUES ('admin_pin_hash', ${sql(hashPin('1234'))});`);

const now = Date.now();
for (let i = 0; i < data.products.length; i++) {
  const p = data.products[i];
  let imageKey = null;
  let imageUrl = p.image || null;
  try {
    const res = await fetch(p.image);
    if (!res.ok) throw new Error(String(res.status));
    const file = join(tmp, `sample-${i + 1}.jpg`);
    writeFileSync(file, Buffer.from(await res.arrayBuffer()));
    imageKey = `products/sample-${i + 1}.jpg`;
    wrangler(['r2', 'object', 'put', `${BUCKET}/${imageKey}`, where, '--file', file, '--content-type', 'image/jpeg']);
    imageUrl = null;
  } catch (e) {
    console.warn(`! Không tải được ảnh mẫu ${i + 1}, giữ link gốc:`, e.message);
  }
  const ts = now - i * 1000;
  lines.push(
    `INSERT INTO products (id, brand, name, category, size, price, status, stock, note, image_key, image_url, created_at, updated_at) ` +
      `SELECT ${sql('sp-sample-' + (i + 1))}, ${sql(p.brand)}, ${sql(p.name)}, ${sql(p.category)}, ${sql(p.size)}, ${p.price}, ${sql(p.status)}, ${p.stock}, ${sql(p.note || '')}, ${sql(imageKey)}, ${sql(imageUrl)}, ${ts}, ${ts} ` +
      `WHERE (SELECT COUNT(*) FROM products WHERE id NOT LIKE 'sp-sample-%') = 0 ` +
      `ON CONFLICT(id) DO NOTHING;`
  );
}

const sqlFile = join(tmp, 'seed.sql');
writeFileSync(sqlFile, lines.join('\n'));
wrangler(['d1', 'execute', DB_NAME, where, '--file', sqlFile]);
console.log('\n✔ Seed xong. PIN mặc định: 1234 — hãy đổi ngay trong Cài đặt.');
