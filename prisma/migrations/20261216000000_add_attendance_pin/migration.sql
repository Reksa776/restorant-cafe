-- ============================================================
-- Absensi PIN per cabang (feature `attendancePin`).
--
-- Purely additive: one new table. The plaintext PIN is never stored; `pinHash`
-- holds a bcrypt hash produced by the server. Every lookup filters
-- restaurantId + branchId + userId, so a PIN can never cross tenants/branches.
--
-- `failedAttempts` / `lockedUntil` implement the wrong-PIN throttle in the
-- database (server-authoritative, survives restarts and multiple instances).
--
-- One row per employee per branch (UNIQUE userId, branchId).
-- ============================================================

CREATE TABLE `attendancepin` (
  `id` VARCHAR(191) NOT NULL,
  `restaurantId` VARCHAR(191) NOT NULL,
  `branchId` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `pinHash` VARCHAR(191) NOT NULL,
  `failedAttempts` INTEGER NOT NULL DEFAULT 0,
  `lockedUntil` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `attendancepin_userId_branchId_key`(`userId`, `branchId`),
  INDEX `attendancepin_restaurantId_idx`(`restaurantId`),
  INDEX `attendancepin_branchId_idx`(`branchId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `attendancepin`
  ADD CONSTRAINT `attendancepin_restaurantId_fkey`
  FOREIGN KEY (`restaurantId`) REFERENCES `restaurant`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `attendancepin`
  ADD CONSTRAINT `attendancepin_branchId_fkey`
  FOREIGN KEY (`branchId`) REFERENCES `branch`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `attendancepin`
  ADD CONSTRAINT `attendancepin_userId_fkey`
  FOREIGN KEY (`userId`) REFERENCES `user`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;
