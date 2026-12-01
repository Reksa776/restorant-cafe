-- Profil usaha & database marketing (CRM) untuk setiap tenant.
--
-- Purely additive: setiap toko yang sudah ada tetap berjalan dengan kolom baru
-- bernilai NULL sampai pemilik mengisi ulang profil atau Super Admin menyimpan
-- catatan follow-up. Tidak ada kolom lama yang diubah atau dihapus.

ALTER TABLE `restaurant`
  ADD COLUMN `city` VARCHAR(191) NULL,
  ADD COLUMN `businessType` VARCHAR(191) NULL,
  ADD COLUMN `referralSource` VARCHAR(191) NULL,
  ADD COLUMN `marketingNotes` TEXT NULL,
  ADD COLUMN `marketingTags` JSON NULL;

-- Pencarian cepat database marketing per kota / jenis usaha.
CREATE INDEX `restaurant_city_idx` ON `restaurant` (`city`);
CREATE INDEX `restaurant_businessType_idx` ON `restaurant` (`businessType`);
