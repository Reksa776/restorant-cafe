-- Absensi karyawan (CASHIER / KITCHEN clock in & clock out).
--
-- Purely additive: a new table plus its indexes/foreign keys. No existing
-- column, index or row is altered, so every current feature keeps working
-- untouched if this migration is applied ahead of the code.
--
-- One row per employee per working day:
--   UNIQUE(userId, workDate) — a double tap on "Absen Masuk" cannot create a
--   second record; the API returns the existing one.
--
-- branchId is nullable on purpose (ON DELETE SET NULL): an account without a
-- resolved branch context still records attendance instead of losing the day.

CREATE TABLE `attendance` (
  `id` VARCHAR(191) NOT NULL,
  `restaurantId` VARCHAR(191) NOT NULL,
  `branchId` VARCHAR(191) NULL,
  `userId` VARCHAR(191) NOT NULL,
  `workDate` DATE NOT NULL,
  `clockInAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `clockOutAt` DATETIME(3) NULL,
  `status` ENUM('PRESENT', 'LATE', 'ABSENT', 'ON_LEAVE') NOT NULL DEFAULT 'PRESENT',
  `notes` TEXT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `attendance_userId_workDate_key`(`userId`, `workDate`),
  INDEX `attendance_restaurantId_workDate_idx`(`restaurantId`, `workDate`),
  INDEX `attendance_branchId_workDate_idx`(`branchId`, `workDate`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `attendance`
  ADD CONSTRAINT `attendance_restaurantId_fkey`
  FOREIGN KEY (`restaurantId`) REFERENCES `restaurant`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `attendance`
  ADD CONSTRAINT `attendance_branchId_fkey`
  FOREIGN KEY (`branchId`) REFERENCES `branch`(`id`)
  ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE `attendance`
  ADD CONSTRAINT `attendance_userId_fkey`
  FOREIGN KEY (`userId`) REFERENCES `user`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

-- ---------------------------------------------------------------------------
-- Metode pengembalian dana (Tunai Laci / Transfer).
--
-- NULL = baris lama; perilakunya tetap seperti sebelumnya (refund atas
-- pembayaran KASIR ditautkan ke laci shift, refund non-tunai tidak). Tidak ada
-- baris yang ditulis ulang, hanya satu kolom nullable yang ditambahkan.
-- ---------------------------------------------------------------------------

ALTER TABLE `refund`
  ADD COLUMN `refundMethod` ENUM('CASH', 'TRANSFER') NULL;
