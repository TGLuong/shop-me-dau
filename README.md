# Shop Mẹ Dâu — Cloudflare Worker + D1 + R2

- `public/` — giao diện (index.html, app.js, styles.css build từ Tailwind)
- `src/index.ts` — Worker (Hono): API `/api/*`, ảnh `/img/*`
- `migrations/` — schema D1 · `scripts/` — seed dữ liệu mẫu, đặt PIN

## Chạy local
```bash
npm install
npm run db:migrate:local
npm run seed:local        # 8 sản phẩm mẫu + PIN 1234
npm run dev               # http://localhost:8787
```

## Deploy lần đầu
```bash
npx wrangler login
npx wrangler d1 create shop-me-dau-db          # copy database_id vào wrangler.jsonc
npx wrangler r2 bucket create shop-me-dau-images
npm run db:migrate:remote
npm run seed:remote                            # tuỳ chọn: dữ liệu mẫu + PIN 1234
npm run set-pin -- 246810                      # đặt PIN thật ngay
npm run deploy
```
Các lần sau chỉ cần `npm run deploy` (và `npm run db:migrate:remote` nếu có migration mới).

## Đổi mã PIN admin
**Cách 1: trên web (khi còn nhớ PIN)**
1. Bấm **Quản lý kho** ở cuối trang, nhập PIN hiện tại.
2. Bấm **Cài đặt / Sao lưu**, nhập PIN mới (4–12 chữ số) vào ô **Đổi mã PIN Admin**.
3. Bấm **Lưu cài đặt Shop**. Các máy khác đang đăng nhập admin sẽ bị đăng xuất.

Để trống ô PIN nghĩa là giữ nguyên PIN cũ.

**Cách 2: dòng lệnh (khi quên PIN, hoặc cài lần đầu)**
```bash
npm run set-pin -- 246810            # site thật
npm run set-pin -- 246810 --local    # bản chạy local
```

PIN chỉ được lưu dạng hash PBKDF2 trong D1, không ai đọc lại được. Nhập sai 5 lần trong 15 phút thì IP đó bị khoá đăng nhập 15 phút.
