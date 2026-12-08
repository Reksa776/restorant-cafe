-- ============================================================
-- Payroll v1 (minimal) + harga coret paket langganan.
--
-- ONE migration for both features so the apply order stays linear.
--
-- PAYROLL
--   `staffcompensation` — rate card per employee per branch. `baseRate` is an
--     integer Rupiah amount (never Float). One row per employee + branch +
--     effectiveFrom; the newest row effective on/before the period end wins.
--   `payrollrun` — one snapshot per tenant + branch + period. The calculated
--     items live in the validated `items` JSON, so a FINALIZED run is immune
--     to later changes of baseRate or attendance. No tax/BPJS/THR/paid leave is
--     modelled, and nothing here is posted to the accounting ledger.
--
-- STRIKE PRICE (harga coret)
--   `saasplan.monthlyStrikePrice` / `yearlyStrikePrice` are NULLABLE display
--   prices. They are never used for checkout, invoices, proration or any
--   payment-gateway payload: billing always reads monthlyPrice/yearlyPrice.
--
-- Purely additive: no existing column or row is rewritten.
-- ============================================================

ALTER TABLE `saasplan`
  ADD COLUMN `monthlyStrikePrice` INTEGER NULL,
  ADD COLUMN `yearlyStrikePrice` INTEGER NULL;

CREATE TABLE `staffcompensation` (
  `id` VARCHAR(191) NOT NULL,
  `restaurantId` VARCHAR(191) NOT NULL,
  `branchId` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `scheme` ENUM('MONTHLY', 'DAILY', 'HOURLY') NOT NULL,
  `baseRate` INTEGER NOT NULL,
  `effectiveFrom` DATE NOT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `staffcompensation_userId_branchId_effectiveFrom_key`(`userId`, `branchId`, `effectiveFrom`),
  INDEX `staffcompensation_restaurantId_branchId_idx`(`restaurantId`, `branchId`),
  INDEX `staffcompensation_branchId_idx`(`branchId`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `payrollrun` (
  `id` VARCHAR(191) NOT NULL,
  `restaurantId` VARCHAR(191) NOT NULL,
  `branchId` VARCHAR(191) NOT NULL,
  `periodStart` DATE NOT NULL,
  `periodEnd` DATE NOT NULL,
  `status` ENUM('DRAFT', 'FINALIZED') NOT NULL DEFAULT 'DRAFT',
  `items` JSON NOT NULL,
  `totalPresentDays` INTEGER NOT NULL DEFAULT 0,
  `totalWorkedMinutes` INTEGER NOT NULL DEFAULT 0,
  `totalOpenSessions` INTEGER NOT NULL DEFAULT 0,
  `totalAmount` INTEGER NOT NULL DEFAULT 0,
  `createdByUserId` VARCHAR(191) NOT NULL,
  `finalizedByUserId` VARCHAR(191) NULL,
  `finalizedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `payrollrun_restaurantId_branchId_periodStart_periodEnd_key`(`restaurantId`, `branchId`, `periodStart`, `periodEnd`),
  INDEX `payrollrun_restaurantId_branchId_periodStart_periodEnd_idx`(`restaurantId`, `branchId`, `periodStart`, `periodEnd`),
  INDEX `payrollrun_restaurantId_status_idx`(`restaurantId`, `status`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `staffcompensation`
  ADD CONSTRAINT `staffcompensation_restaurantId_fkey`
  FOREIGN KEY (`restaurantId`) REFERENCES `restaurant`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `staffcompensation`
  ADD CONSTRAINT `staffcompensation_branchId_fkey`
  FOREIGN KEY (`branchId`) REFERENCES `branch`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `staffcompensation`
  ADD CONSTRAINT `staffcompensation_userId_fkey`
  FOREIGN KEY (`userId`) REFERENCES `user`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `payrollrun`
  ADD CONSTRAINT `payrollrun_restaurantId_fkey`
  FOREIGN KEY (`restaurantId`) REFERENCES `restaurant`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `payrollrun`
  ADD CONSTRAINT `payrollrun_branchId_fkey`
  FOREIGN KEY (`branchId`) REFERENCES `branch`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;
