-- Platform owner (SaaS) role. Additive enum value: every existing user keeps
-- its current role and default.
ALTER TABLE `user` MODIFY `role` ENUM('ADMIN', 'CASHIER', 'KITCHEN', 'SUPER_ADMIN') NOT NULL DEFAULT 'ADMIN';

-- A SUPER_ADMIN is the platform owner and is NOT bound to one restaurant, so
-- the tenant foreign key becomes optional. Existing rows keep their value.
ALTER TABLE `user` MODIFY `restaurantId` VARCHAR(191) NULL;

-- Platform-wide SaaS settings (single row, id = 'platform').
CREATE TABLE `platformsetting` (
    `id` VARCHAR(191) NOT NULL DEFAULT 'platform',
    `appName` VARCHAR(191) NOT NULL DEFAULT 'RestoPOS Cloud',
    `supportContact` VARCHAR(191) NULL,
    `registrationOpen` BOOLEAN NOT NULL DEFAULT true,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
