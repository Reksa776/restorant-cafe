-- Add-on HARDWARE (Super Admin -> /super-admin/pricing/hardware).
-- Purely additive: a separate catalog sold one-time, never part of the SaaS
-- subscription total/invoice/gateway payload. Money is integer Rupiah.
CREATE TABLE `hardwareaddon` (
  `id` VARCHAR(191) NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `slug` VARCHAR(191) NOT NULL,
  `price` INTEGER NOT NULL,
  `unitLabel` VARCHAR(191) NOT NULL DEFAULT 'unit',
  `description` TEXT NULL,
  `isActive` BOOLEAN NOT NULL DEFAULT true,
  `sortOrder` INTEGER NOT NULL DEFAULT 0,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `hardwareaddon_slug_key`(`slug`),
  INDEX `hardwareaddon_isActive_sortOrder_idx`(`isActive`, `sortOrder`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
