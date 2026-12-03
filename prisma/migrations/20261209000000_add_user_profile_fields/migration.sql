-- Halaman Profil Saya — dua kolom opsional pada `user`.
--
-- Purely additive: two NULL columns, no default rewrite, no index and no data
-- backfill. Every existing row (and every query that does not select them)
-- keeps working untouched if this migration is applied ahead of the code.
--
--   phone     — nomor WhatsApp/HP, disimpan ternormalisasi "62…".
--   avatarUrl — URL foto profil yang dikelola aplikasi:
--               /uploads/avatars/<userId>/<uuid>.<png|jpg|webp>.
--               NULL = tampilkan inisial nama.
--
-- VARCHAR(191) matches every other User string column and is well above the
-- longest value the API writes.

ALTER TABLE `user`
  ADD COLUMN `phone` VARCHAR(191) NULL,
  ADD COLUMN `avatarUrl` VARCHAR(191) NULL;
