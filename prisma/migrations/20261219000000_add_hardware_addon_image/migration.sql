-- Optional catalog picture for an add-on HARDWARE row
-- (Super Admin -> /super-admin/pricing/hardware, shown on the landing page).
-- Purely additive and nullable: existing rows without a picture keep working.
-- The column stores ONLY an internal upload path
-- (`/uploads/platform/hardware/<uuid>.<ext>`) or NULL — validated server-side.
ALTER TABLE `hardwareaddon`
  ADD COLUMN `imageUrl` VARCHAR(191) NULL;
