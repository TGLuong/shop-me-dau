-- Theo dõi mọi object Worker đã ghi vào R2 (để tính tổng dung lượng mà không phải list bucket)
CREATE TABLE r2_objects (
  key        TEXT PRIMARY KEY,
  size       INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- Nhật ký upload (không xoá khi xoá ảnh) để giới hạn số lượt / dung lượng mỗi 24h
CREATE TABLE upload_log (
  created_at INTEGER NOT NULL,
  size       INTEGER NOT NULL
);
CREATE INDEX idx_upload_log_created ON upload_log(created_at);
