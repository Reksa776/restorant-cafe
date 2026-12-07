-- Email verification + self-service password reset.
-- Purely additive: legacy users keep emailVerifiedAt = NULL and are exempt
-- from enforcement, so no existing tenant is locked out.

ALTER TABLE `user`
  ADD COLUMN `emailVerifiedAt` DATETIME(3) NULL;

CREATE TABLE `emailverificationtoken` (
  `id` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `tokenHash` VARCHAR(191) NOT NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `usedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  UNIQUE INDEX `emailverificationtoken_tokenHash_key` (`tokenHash`),
  INDEX `emailverificationtoken_userId_idx` (`userId`),
  INDEX `emailverificationtoken_expiresAt_idx` (`expiresAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `emailverificationtoken`
  ADD CONSTRAINT `emailverificationtoken_userId_fkey`
    FOREIGN KEY (`userId`) REFERENCES `user` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE `passwordresettoken` (
  `id` VARCHAR(191) NOT NULL,
  `userId` VARCHAR(191) NOT NULL,
  `tokenHash` VARCHAR(191) NOT NULL,
  `expiresAt` DATETIME(3) NOT NULL,
  `usedAt` DATETIME(3) NULL,
  `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

  UNIQUE INDEX `passwordresettoken_tokenHash_key` (`tokenHash`),
  INDEX `passwordresettoken_userId_idx` (`userId`),
  INDEX `passwordresettoken_expiresAt_idx` (`expiresAt`),
  PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `passwordresettoken`
  ADD CONSTRAINT `passwordresettoken_userId_fkey`
    FOREIGN KEY (`userId`) REFERENCES `user` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE;
