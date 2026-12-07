-- Onboarding kafe baru — purely additive.
--
-- `openingHours` lets the activation checklist verify that the owner has filled
-- in operating hours. `onboardingDismissedAt` stores the per-tenant dismissal
-- of the checklist in the database (not localStorage). Existing restaurants keep
-- working with NULL until the owner fills/dismisses them.

ALTER TABLE `restaurant`
  ADD COLUMN `openingHours` VARCHAR(191) NULL,
  ADD COLUMN `onboardingDismissedAt` DATETIME(3) NULL;
