-- Pemasok ↔ Bahan Baku (many-to-many).
--
-- Purely additive: tabel baru tanpa mengubah/menghapus kolom lama. Bahan baku
-- tetap dibuat manual di master Stok & Bahan Baku; tabel ini hanya menautkan
-- pemasok ke bahan baku yang disuplainya sehingga dropdown Pembelian Bahan
-- dapat tersaring per pemasok.

CREATE TABLE `supplieringredient` (
  `id` VARCHAR(191) NOT NULL,
  `supplierId` VARCHAR(191) NOT NULL,
  `ingredientId` VARCHAR(191) NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  UNIQUE INDEX `supplieringredient_supplierId_ingredientId_key`(`supplierId`, `ingredientId`),
  INDEX `supplieringredient_supplierId_idx`(`supplierId`),
  INDEX `supplieringredient_ingredientId_idx`(`ingredientId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `supplieringredient`
  ADD CONSTRAINT `supplieringredient_supplierId_fkey`
  FOREIGN KEY (`supplierId`) REFERENCES `supplier`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `supplieringredient`
  ADD CONSTRAINT `supplieringredient_ingredientId_fkey`
  FOREIGN KEY (`ingredientId`) REFERENCES `ingredient`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;
