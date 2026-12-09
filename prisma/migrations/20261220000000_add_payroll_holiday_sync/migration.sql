-- ============================================================
-- Payroll v1 — sinkronisasi hari libur (migrasi ke-50).
--
-- `staffcompensation.weeklyOffDay`
--   Hari libur mingguan tetap per staf per cabang (0 = Minggu … 6 = Sabtu).
--   NULL = tidak ada libur mingguan. Hanya dipakai skema MONTHLY: hari ini
--   tetap dibayar bila staf tidak masuk, dan tidak dihitung dua kali bila
--   staf tetap masuk.
--
-- `payrollrun.autoSyncNationalHolidays`
--   Toggle per run (default true) untuk menghitung libur nasional Indonesia
--   sebagai hari dibayar pada staf MONTHLY.
--
-- `payrollrun.holidayDatesJson`
--   Snapshot kalender libur nasional yang dipakai saat run dibuat/di-refresh,
--   mis. [{"date":"2026-01-01","name":"Tahun Baru 2026 Masehi"}]. Run yang
--   sudah FINALIZED tidak pernah menulis ulang kolom ini, sehingga perubahan
--   kalender libur eksternal di masa depan tidak mengubah angka yang terkunci.
--
-- Purely additive: no existing column, row or index is rewritten.
-- ============================================================

ALTER TABLE `staffcompensation`
  ADD COLUMN `weeklyOffDay` INTEGER NULL;

ALTER TABLE `payrollrun`
  ADD COLUMN `autoSyncNationalHolidays` BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN `holidayDatesJson` JSON NULL;
