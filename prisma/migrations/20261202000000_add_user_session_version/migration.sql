-- Server-side session revocation — `user.sessionVersion` default 1.
--
-- The column itself already exists (20260907_hardening_session_payment) with
-- `DEFAULT 0`. This migration ONLY changes the default to 1 so every account
-- created from now on starts at version 1 and a JWT whose `sessionVersion`
-- claim is missing can never be mistaken for a valid session
-- (`src/auth.config.ts` stamps 1 as the fallback).
--
-- Safe / non-destructive:
--   • no data rewrite — MySQL 8 and MariaDB both apply a DEFAULT change as
--     metadata only;
--   • existing rows KEEP their current value (0), and their existing JWTs keep
--     matching it, so nobody is logged out by this migration;
--   • MODIFY COLUMN is used (instead of `ALTER COLUMN ... SET DEFAULT`) because
--     it is accepted by both MySQL 8 and MariaDB; the definition is repeated
--     exactly as Prisma declares it (INT NOT NULL DEFAULT).

ALTER TABLE `user`
  MODIFY COLUMN `sessionVersion` INT NOT NULL DEFAULT 1;
