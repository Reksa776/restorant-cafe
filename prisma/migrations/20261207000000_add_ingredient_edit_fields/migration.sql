-- Edit Bahan Baku — kolom tambahan pada master `ingredient`.
--
-- Purely additive: dua kolom NULLABLE baru + satu index + satu FK opsional.
-- Tidak mengubah/menghapus kolom lama, sehingga data dan laporan HPP tetap
-- aman. Harga beli satuan di sini adalah acuan informasi milik pemilik; HPP
-- tetap dihitung dari WAC pembelian (branchingredient.averageCost).

ALTER TABLE `ingredient`
  ADD COLUMN `purchasePrice` DECIMAL(12, 2) NULL,
  ADD COLUMN `primarySupplierId` VARCHAR(191) NULL;

CREATE INDEX `ingredient_primarySupplierId_idx` ON `ingredient`(`primarySupplierId`);

ALTER TABLE `ingredient`
  ADD CONSTRAINT `ingredient_primarySupplierId_fkey`
  FOREIGN KEY (`primarySupplierId`) REFERENCES `supplier`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;
