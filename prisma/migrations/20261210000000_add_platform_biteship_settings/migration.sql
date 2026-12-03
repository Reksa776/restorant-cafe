-- Integrasi pengiriman instan PLATFORM (Biteship — GoSend & GrabExpress).
--
-- Pusat kredensial pindah dari tenant (restaurantsettings.deliveryApiKey)
-- ke pengaturan global SaaS (platformsetting), dikelola Super Admin di
-- /super-admin/settings.
--
-- Purely additive: three NULL/default columns on the single-row
-- `platformsetting` table. No existing column is dropped or rewritten, no
-- backfill is needed, and every query that does not select them keeps working
-- if this migration is applied ahead of the code.
--
--   biteshipEnabled       — sakelar platform; default false (opt-in).
--   biteshipApiKey        — API key Biteship TERENKRIPSI (AES-256-GCM,
--                           src/lib/secret-box.ts). TEXT agar ciphertext
--                           tidak terpotong.
--   biteshipWebhookSecret — secret header X-Biteship-Signature, juga
--                           terenkripsi; NULL = pakai env BITESHIP_WEBHOOK_SECRET.

ALTER TABLE `platformsetting`
  ADD COLUMN `biteshipEnabled` BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN `biteshipApiKey` TEXT NULL,
  ADD COLUMN `biteshipWebhookSecret` TEXT NULL;
