-- ============================================================
-- Registrasi merchant — verifikasi kode OTP (migrasi ke-51).
--
-- `registrationotp` menyimpan SATU permintaan verifikasi pendaftaran:
--   identifier  email (lowercase) atau nomor WhatsApp ternormalisasi `628…`
--   channel     EMAIL | WHATSAPP (cukup salah satu)
--   codeHash    HMAC-SHA256(kode) — kode 6 digit TIDAK pernah disimpan
--   payloadJson data pendaftaran terenkripsi AES-256-GCM (termasuk password)
--   attempts    jumlah percobaan salah; >= 5 membuat kode hangus
--   expiresAt   masa berlaku 10 menit; consumedAt = sudah dipakai/diganti
--
-- Tabel ini murni baru: tidak ada kolom/baris/index tabel lama yang diubah,
-- dan tidak ada relasi ke `user`/`restaurant` karena akun baru dibuat SETELAH
-- kode terbukti valid (dalam satu transaksi bersama penandaan consumedAt).
-- ============================================================

CREATE TABLE `registrationotp` (
  `id`          VARCHAR(191) NOT NULL,
  `identifier`  VARCHAR(191) NOT NULL,
  `channel`     ENUM('EMAIL', 'WHATSAPP') NOT NULL,
  `codeHash`    VARCHAR(191) NOT NULL,
  `payloadJson` JSON NOT NULL,
  `attempts`    INTEGER NOT NULL DEFAULT 0,
  `expiresAt`   DATETIME(3) NOT NULL,
  `consumedAt`  DATETIME(3) NULL,
  `createdAt`   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  INDEX `registrationotp_identifier_channel_expiresAt_idx`(`identifier`, `channel`, `expiresAt`),
  INDEX `registrationotp_expiresAt_idx`(`expiresAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
