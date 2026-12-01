-- SaaS management — katalog paket, harga add-on, promo marketing, transaksi
-- langganan pemilik usaha, dan perluasan pengaturan aplikasi.
--
-- Purely additive: no existing column is dropped or renamed, and every
-- existing tenant keeps its current RestaurantSubscription row untouched.
-- Nominal uang disimpan sebagai INTEGER Rupiah (tanpa sen), sama seperti
-- SaasInvoice dan WalletLedger.

-- ------------------------------------------------------------
-- PlatformSetting — identitas, kontak, masa coba, mode perawatan,
-- dan info rekening pembayaran SaaS.
-- ------------------------------------------------------------
ALTER TABLE `platformsetting`
  ADD COLUMN `tagline` VARCHAR(191) NULL,
  ADD COLUMN `supportWhatsapp` VARCHAR(191) NULL,
  ADD COLUMN `supportEmail` VARCHAR(191) NULL,
  ADD COLUMN `defaultTrialDays` INTEGER NOT NULL DEFAULT 14,
  ADD COLUMN `maintenanceMode` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `bankName` VARCHAR(191) NULL,
  ADD COLUMN `bankAccountNumber` VARCHAR(191) NULL,
  ADD COLUMN `bankAccountHolder` VARCHAR(191) NULL,
  ADD COLUMN `paymentInstructions` TEXT NULL;

-- ------------------------------------------------------------
-- Katalog paket berlangganan (sumber harga landing page & billing).
-- ------------------------------------------------------------
CREATE TABLE `saasplan` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(191) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `description` TEXT NULL,
  `monthlyPrice` INTEGER NOT NULL DEFAULT 0,
  `yearlyPrice` INTEGER NOT NULL DEFAULT 0,
  `maxOutlets` INTEGER NULL,
  `maxStaff` INTEGER NULL,
  `features` JSON NOT NULL,
  `isActive` BOOLEAN NOT NULL DEFAULT true,
  `sortOrder` INTEGER NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `saasplan_code_key` (`code`),
  INDEX `saasplan_isActive_sortOrder_idx` (`isActive`, `sortOrder`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- ------------------------------------------------------------
-- Harga layanan tambahan / add-on.
-- ------------------------------------------------------------
CREATE TABLE `saasserviceprice` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(191) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `description` TEXT NULL,
  `price` INTEGER NOT NULL DEFAULT 0,
  `billingUnit` ENUM('PER_MONTH', 'ONE_TIME', 'PER_UNIT') NOT NULL DEFAULT 'ONE_TIME',
  `isActive` BOOLEAN NOT NULL DEFAULT true,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `saasserviceprice_code_key` (`code`),
  INDEX `saasserviceprice_isActive_idx` (`isActive`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- ------------------------------------------------------------
-- Promo & diskon pemasaran.
-- ------------------------------------------------------------
CREATE TABLE `saasmarketingpromo` (
  `id` VARCHAR(191) NOT NULL,
  `code` VARCHAR(191) NOT NULL,
  `title` VARCHAR(191) NOT NULL,
  `discountType` ENUM('PERCENT', 'FIXED') NOT NULL DEFAULT 'PERCENT',
  `discountValue` INTEGER NOT NULL DEFAULT 0,
  `validFrom` DATETIME(3) NULL,
  `validUntil` DATETIME(3) NULL,
  `maxUsage` INTEGER NOT NULL DEFAULT 0,
  `usedCount` INTEGER NOT NULL DEFAULT 0,
  `targetPlanCode` VARCHAR(191) NULL,
  `isActive` BOOLEAN NOT NULL DEFAULT true,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `saasmarketingpromo_code_key` (`code`),
  INDEX `saasmarketingpromo_isActive_idx` (`isActive`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- ------------------------------------------------------------
-- Transaksi langganan pemilik usaha.
-- ------------------------------------------------------------
CREATE TABLE `saassubscriptiontransaction` (
  `id` VARCHAR(191) NOT NULL,
  `invoiceNumber` VARCHAR(191) NOT NULL,
  `restaurantId` VARCHAR(191) NOT NULL,
  `planId` VARCHAR(191) NULL,
  `planName` VARCHAR(191) NOT NULL,
  `billingCycle` ENUM('MONTHLY', 'YEARLY') NOT NULL DEFAULT 'MONTHLY',
  `amount` INTEGER NOT NULL DEFAULT 0,
  `discountAmount` INTEGER NOT NULL DEFAULT 0,
  `promoCode` VARCHAR(191) NULL,
  `paymentMethod` VARCHAR(191) NULL,
  `status` ENUM('PENDING', 'PAID', 'FAILED', 'REFUNDED') NOT NULL DEFAULT 'PENDING',
  `paidAt` DATETIME(3) NULL,
  `periodStart` DATETIME(3) NOT NULL,
  `periodEnd` DATETIME(3) NOT NULL,
  `notes` TEXT NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `saassubscriptiontransaction_invoiceNumber_key` (`invoiceNumber`),
  INDEX `saassubscriptiontransaction_restaurantId_createdAt_idx` (`restaurantId`, `createdAt`),
  INDEX `saassubscriptiontransaction_status_createdAt_idx` (`status`, `createdAt`),
  INDEX `saassubscriptiontransaction_paidAt_idx` (`paidAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `saassubscriptiontransaction`
  ADD CONSTRAINT `saassubscriptiontransaction_restaurantId_fkey`
    FOREIGN KEY (`restaurantId`) REFERENCES `restaurant` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE `saassubscriptiontransaction`
  ADD CONSTRAINT `saassubscriptiontransaction_planId_fkey`
    FOREIGN KEY (`planId`) REFERENCES `saasplan` (`id`)
    ON DELETE SET NULL ON UPDATE CASCADE;
