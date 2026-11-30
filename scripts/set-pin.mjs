// Đặt / reset mã PIN admin trực tiếp trong D1 (dùng khi quên PIN hoặc cài lần đầu).
//   npm run set-pin -- 123456            (mặc định: --remote, tức site thật)
//   npm run set-pin -- 123456 --local    (DB khi chạy npm run dev)
import { hashPin, sql, wrangler, DB_NAME } from './lib.mjs';

const args = process.argv.slice(2);
const pin = args.find((a) => !a.startsWith('--'));
const where = args.includes('--local') ? '--local' : '--remote';

if (!pin || !/^\d{4,12}$/.test(pin)) {
  console.error('Cách dùng: npm run set-pin -- <PIN 4–12 chữ số> [--local]');
  process.exit(1);
}

const command =
  `INSERT OR REPLACE INTO settings (key, value) VALUES ('admin_pin_hash', ${sql(hashPin(pin))}); ` +
  `DELETE FROM admin_sessions;`;
wrangler(['d1', 'execute', DB_NAME, where, '--command', command]);
console.log(`\n✔ Đã đặt PIN mới (${where.slice(2)}). Mọi thiết bị đang đăng nhập admin đã bị đăng xuất.`);
