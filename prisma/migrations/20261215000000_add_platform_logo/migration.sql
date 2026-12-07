-- Platform application logo (Super Admin -> /super-admin/settings).
-- Purely additive: existing rows keep NULL which means "use the built-in
-- text/icon brand". The stored value is a storage-adapter URL, never base64.
ALTER TABLE `platformsetting`
  ADD COLUMN `logoUrl` VARCHAR(191) NULL,
  ADD COLUMN `logoUpdatedAt` DATETIME(3) NULL;
