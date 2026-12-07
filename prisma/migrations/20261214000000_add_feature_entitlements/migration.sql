-- ============================================================
-- Feature entitlement separated from plan code + 1-branch base quota.
--
-- 1. SaaSPlan carries the DB-owned catalog values used by the runtime:
--    includedBranches (always 1) and optional add-on prices. NULL add-on
--    price = fall back to the built-in default for that plan code.
-- 2. restaurantfeatureoverride stores per-tenant INHERIT/FORCE_ON/FORCE_OFF.
-- 3. platformauditlog records Super Admin catalog/override changes (the tenant
--    auditlog table requires a restaurant id and cannot hold platform edits).
-- ============================================================

ALTER TABLE `saasplan`
  ADD COLUMN `includedBranches` INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN `addonBranchMonthly` INTEGER NULL,
  ADD COLUMN `addonBranchYearly` INTEGER NULL;

-- One bundled branch per plan, no exceptions. Existing `maxOutlets` values
-- (3/10/unlimited) were never enforced and must not imply free branches.
UPDATE `saasplan` SET `includedBranches` = 1, `maxOutlets` = 1;

-- Seed the current add-on prices once so the Super Admin editor shows the
-- real numbers instead of an empty field. They stay editable afterwards.
UPDATE `saasplan`
SET
  `addonBranchMonthly` = CASE `code`
    WHEN 'BASIC' THEN 59000
    WHEN 'PRO' THEN 89000
    WHEN 'ENTERPRISE' THEN 119000
    ELSE 0
  END,
  `addonBranchYearly` = CASE `code`
    WHEN 'BASIC' THEN 590000
    WHEN 'PRO' THEN 890000
    WHEN 'ENTERPRISE' THEN 1190000
    ELSE 0
  END
WHERE `code` IN ('STARTER', 'BASIC', 'PRO', 'ENTERPRISE');

CREATE TABLE `restaurantfeatureoverride` (
  `id` VARCHAR(191) NOT NULL,
  `restaurantId` VARCHAR(191) NOT NULL,
  `featureKey` VARCHAR(191) NOT NULL,
  `mode` ENUM('INHERIT', 'FORCE_ON', 'FORCE_OFF') NOT NULL DEFAULT 'INHERIT',
  `note` TEXT NULL,
  `updatedBy` VARCHAR(191) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  `updatedAt` DATETIME(3) NOT NULL,

  UNIQUE INDEX `restaurantfeatureoverride_restaurantId_featureKey_key`(`restaurantId`, `featureKey`),
  INDEX `restaurantfeatureoverride_restaurantId_idx`(`restaurantId`),
  INDEX `restaurantfeatureoverride_featureKey_idx`(`featureKey`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

CREATE TABLE `platformauditlog` (
  `id` VARCHAR(191) NOT NULL,
  `actorId` VARCHAR(191) NULL,
  `action` VARCHAR(191) NOT NULL,
  `entityType` VARCHAR(191) NOT NULL,
  `entityId` VARCHAR(191) NULL,
  `restaurantId` VARCHAR(191) NULL,
  `details` JSON NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  INDEX `platformauditlog_restaurantId_idx`(`restaurantId`),
  INDEX `platformauditlog_action_idx`(`action`),
  INDEX `platformauditlog_createdAt_idx`(`createdAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `restaurantfeatureoverride`
  ADD CONSTRAINT `restaurantfeatureoverride_restaurantId_fkey`
  FOREIGN KEY (`restaurantId`) REFERENCES `restaurant`(`id`)
  ON DELETE CASCADE ON UPDATE CASCADE;
