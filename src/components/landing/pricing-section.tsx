"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, Check, Sparkles, Store } from "lucide-react";
import {
  PLAN_CATALOG,
  PLAN_ORDER,
  STARTER_TRIAL_DAYS,
  usableStrikePrice,
  type BillingCycleCode,
} from "@/lib/subscription";
import type { PublicPlan } from "@/services/saas/plan-catalog.service";
import { formatRupiah } from "./landing-data";

// ============================================================
// PRICING — interactive monthly/yearly toggle.
//
// Every number on this section is read from PLAN_CATALOG, exactly like
// /admin/billing. Extra branches follow ONE rule: 1× the active plan price of
// the selected cycle. No fixed add-on tariff is hardcoded here.
//
// Prices shown here are marketing PREVIEWS; the invoice amount is always
// recomputed server-side from the same catalog.
//
// Visual: paket unggulan tampil seperti kartu VIP — espresso dengan bingkai
// emas dan badge "Pilihan Terfavorit", bukan kartu SaaS generik.
// ============================================================

/** Static catalog shape used when the page renders without DB data. */
function fallbackPlans(): PublicPlan[] {
  return PLAN_ORDER.map((code, index) => {
    const plan = PLAN_CATALOG[code];
    return {
      code,
      name: plan.name,
      tagline: plan.tagline,
      monthlyPrice: plan.monthlyPrice,
      yearlyPrice: plan.yearlyPrice,
      monthlyStrikePrice: null,
      yearlyStrikePrice: null,
      maxOutlets: 1,
      maxStaff: plan.maxStaff,
      maxTransactionsPerMonth: plan.maxTransactionsPerMonth,
      highlights: plan.highlights,
      isActive: true,
      sortOrder: index * 10,
    };
  });
}

/**
 * `plans` comes from the DB catalog (managed in /super-admin/pricing/plans), so
 * a price edited by the platform owner is what visitors and merchants see.
 */
export default function PricingSection({
  plans,
  registrationOpen = true,
  trialDays = STARTER_TRIAL_DAYS,
}: {
  plans?: PublicPlan[];
  /** PlatformSetting.registrationOpen — closed disables every sign-up CTA. */
  registrationOpen?: boolean;
  /** PlatformSetting.defaultTrialDays — shown on the free plan. */
  trialDays?: number;
}) {
  const [cycle, setCycle] = useState<BillingCycleCode>("MONTHLY");
  const isYearly = cycle === "YEARLY";
  const displayPlans = plans && plans.length > 0 ? plans : fallbackPlans();
  const planByCode = (code: string) =>
    displayPlans.find((plan) => plan.code === code);
  // One uniform branch rule: every extra branch costs 1× the ACTIVE plan
  // price of the selected cycle (never a fixed add-on tariff / strike price).
  const proPlan = planByCode("PRO") ?? PLAN_CATALOG.PRO;
  const proUnitPrice = isYearly ? proPlan.yearlyPrice : proPlan.monthlyPrice;
  const cycleLabel = isYearly ? "tahun" : "bulan";

  return (
    <section
      id="harga"
      className="scroll-mt-24 border-t border-[#E6DFD3] bg-[#FFFDF9] py-20 sm:py-24"
    >
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <div className="flex flex-col gap-8 md:flex-row md:items-end md:justify-between">
          <div className="max-w-2xl">
            <p className="eyebrow flex items-center gap-3 text-[#B08D57]">
              <span className="h-px w-8 bg-[#C5A46D]/70" />
              Harga Paket
            </p>
            <h2 className="mt-5 font-serif text-4xl font-semibold leading-[1.1] tracking-[-0.02em] text-[#1F1B18] sm:text-[2.6rem]">
              Harga transparan, tanpa biaya{" "}
              <em className="font-normal italic text-[#8A5A19]">
                tersembunyi
              </em>
            </h2>
            <p className="mt-4 text-[15px] leading-[1.85] text-[#6E655D]">
              Semua paket sudah termasuk 1 cabang utama. Tambah cabang baru
              lewat Add-On kapan saja dari menu Paket &amp; Billing.
            </p>
          </div>

          <div
            className="inline-flex w-fit items-center rounded-full border border-[#E6DFD3] bg-[#FAF7F2] p-1"
            role="group"
            aria-label="Siklus penagihan"
          >
            <button
              type="button"
              onClick={() => setCycle("MONTHLY")}
              aria-pressed={!isYearly}
              className={`rounded-full px-4 py-2 text-[13px] font-semibold transition-colors ${
                !isYearly
                  ? "bg-[#FFFDF9] text-[#1F1B18] shadow-sm"
                  : "text-[#8B8175] hover:text-[#443D36]"
              }`}
            >
              Bulanan
            </button>
            <button
              type="button"
              onClick={() => setCycle("YEARLY")}
              aria-pressed={isYearly}
              className={`rounded-full px-4 py-2 text-[13px] font-semibold transition-colors ${
                isYearly
                  ? "bg-[#FFFDF9] text-[#1F1B18] shadow-sm"
                  : "text-[#8B8175] hover:text-[#443D36]"
              }`}
            >
              Tahunan
              <span className="ml-1.5 text-[10px] font-bold text-[#A7761F]">
                Hemat 2 bulan
              </span>
            </button>
          </div>
        </div>

        <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {displayPlans.map((plan) => {
            const code = plan.code;
            const price =
              cycle === "YEARLY" ? plan.yearlyPrice : plan.monthlyPrice;
            const isPro = code === "PRO";
            const isFree = price === 0;
            // Display-only compare-at price. `usableStrikePrice` returns null
            // unless it is strictly greater than the active price of the SAME
            // cycle, so a bad value can never render a misleading strikethrough.
            const strikePrice = usableStrikePrice(
              isYearly ? plan.yearlyStrikePrice : plan.monthlyStrikePrice,
              price
            );
            const monthlyEquivalent =
              isYearly && plan.yearlyPrice > 0
                ? Math.round(plan.yearlyPrice / 12)
                : null;
            const savings =
              isYearly && plan.monthlyPrice > 0
                ? plan.monthlyPrice * 12 - plan.yearlyPrice
                : 0;

            return (
              <article
                key={code}
                className={`relative flex flex-col rounded-xl p-6 ${
                  isPro
                    ? "bg-[#231E1A] text-[#FAF7F2] shadow-[0_30px_60px_-36px_rgba(35,30,26,0.75)] ring-1 ring-[#C5A46D]/60 lg:-my-3 lg:py-9"
                    : "border border-[#E6DFD3] bg-[#FFFDF9]"
                }`}
              >
                {isPro && (
                  <>
                    <span
                      aria-hidden
                      className="pointer-events-none absolute inset-2 rounded-lg border border-[#C5A46D]/25"
                    />
                    <span className="absolute -top-3 left-1/2 z-10 inline-flex -translate-x-1/2 items-center gap-1 rounded-full bg-[#C5A46D] px-3 py-1 text-[9px] font-bold uppercase tracking-[0.16em] text-[#231E1A] shadow-sm">
                      <Sparkles className="h-3 w-3" />
                      Pilihan Terfavorit
                    </span>
                  </>
                )}

                <div className="relative flex flex-1 flex-col">
                  <h3
                    className={`eyebrow ${
                      isPro ? "text-[#C5A46D]" : "text-[#8B8175]"
                    }`}
                  >
                    {plan.name}
                  </h3>
                  <p
                    className={`mt-2 min-h-9 text-[12px] leading-relaxed ${
                      isPro ? "text-[#B3A79A]" : "text-[#6E655D]"
                    }`}
                  >
                    {plan.tagline}
                  </p>

                  <div className="mt-5 border-t border-current/10 pt-4">
                    {isFree ? (
                      <p
                        className={`display-number text-4xl ${
                          isPro ? "text-[#FAF7F2]" : "text-[#1F1B18]"
                        }`}
                      >
                        Gratis
                      </p>
                    ) : (
                      <>
                        {strikePrice !== null ? (
                          <p
                            className={`text-[12px] font-medium line-through ${
                              isPro ? "text-[#8B8175]" : "text-[#A69B8E]"
                            }`}
                          >
                            {formatRupiah(strikePrice)}
                          </p>
                        ) : null}
                        <p
                          className={`display-number text-4xl ${
                            isPro ? "text-[#FAF7F2]" : "text-[#1F1B18]"
                          }`}
                        >
                          {formatRupiah(price)}
                          <span
                            className={`ml-1 font-sans text-[11px] font-medium tracking-normal ${
                              isPro ? "text-[#B3A79A]" : "text-[#8B8175]"
                            }`}
                          >
                            /{isYearly ? "tahun" : "bulan"}
                          </span>
                        </p>
                      </>
                    )}

                    {isFree ? (
                      <p className="mt-1.5 text-[11px] font-medium text-[#A7761F]">
                        {trialDays > 0
                          ? `Gratis Coba ${trialDays} Hari`
                          : "Paket gratis"}
                      </p>
                    ) : monthlyEquivalent ? (
                      <p className="mt-1.5 text-[11px] font-medium text-[#A7761F]">
                        Setara {formatRupiah(monthlyEquivalent)}/bulan
                        {savings > 0 && ` · hemat ${formatRupiah(savings)}`}
                      </p>
                    ) : (
                      <p
                        className={`mt-1.5 text-[11px] ${
                          isPro ? "text-[#8B8175]" : "text-[#A69B8E]"
                        }`}
                      >
                        Tagihan bulanan, berhenti kapan saja
                      </p>
                    )}
                  </div>

                  <dl
                    className={`mt-4 space-y-1.5 border-y py-3 text-[11px] ${
                      isPro
                        ? "border-[#C5A46D]/20 text-[#B3A79A]"
                        : "border-[#EFE8DC] text-[#6E655D]"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <dt>Transaksi</dt>
                      <dd
                        className={`font-semibold ${
                          isPro ? "text-[#F4EFE6]" : "text-[#1F1B18]"
                        }`}
                      >
                        {plan.maxTransactionsPerMonth === null
                          ? "Unlimited"
                          : `${plan.maxTransactionsPerMonth}/bulan`}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt>Akun staf</dt>
                      <dd
                        className={`font-semibold ${
                          isPro ? "text-[#F4EFE6]" : "text-[#1F1B18]"
                        }`}
                      >
                        {plan.maxStaff === null
                          ? "Unlimited"
                          : `${plan.maxStaff} akun`}
                      </dd>
                    </div>
                    {plan.maxOutlets !== null ? (
                      <div className="flex items-center justify-between gap-2">
                        <dt>Batas cabang</dt>
                        <dd
                          className={`font-semibold ${
                            isPro ? "text-[#F4EFE6]" : "text-[#1F1B18]"
                          }`}
                        >
                          {plan.maxOutlets === 1
                            ? "1 cabang utama"
                            : `${plan.maxOutlets} cabang`}
                        </dd>
                      </div>
                    ) : null}
                  </dl>

                  <ul className="mt-4 flex-1 space-y-2">
                    {plan.highlights.map((item: string) => (
                      <li
                        key={item}
                        className={`flex items-start gap-1.5 text-[11px] leading-relaxed ${
                          isPro ? "text-[#C9BFB4]" : "text-[#6E655D]"
                        }`}
                      >
                        <Check
                          className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                            isPro ? "text-[#C5A46D]" : "text-[#4F6B49]"
                          }`}
                        />
                        {item}
                      </li>
                    ))}
                  </ul>

                  {registrationOpen ? (
                    <Link
                      href={`/register?plan=${code}`}
                      className={`mt-6 inline-flex items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-xs font-semibold transition-colors ${
                        isPro
                          ? "bg-[#C5A46D] text-[#231E1A] hover:bg-[#D3B47F]"
                          : "border border-[#D8CFC2] text-[#231E1A] hover:border-[#C5A46D] hover:bg-[#FAF7F2]"
                      }`}
                    >
                      {isFree ? "Mulai Gratis" : `Pilih ${plan.name}`}
                      <ArrowRight className="h-3.5 w-3.5" />
                    </Link>
                  ) : (
                    <span
                      aria-disabled="true"
                      className={`mt-6 inline-flex cursor-not-allowed items-center justify-center gap-1.5 rounded-full px-4 py-2.5 text-xs font-semibold ${
                        isPro
                          ? "bg-white/10 text-[#8B8175]"
                          : "bg-[#F4EFE6] text-[#A69B8E]"
                      }`}
                    >
                      Pendaftaran Ditutup
                    </span>
                  )}
                </div>
              </article>
            );
          })}
        </div>

        {/* Branch add-on — ONE uniform rule for every plan. */}
        <div className="mt-10 rounded-xl border border-[#E6DFD3] bg-[#FAF7F2] p-6 sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 font-serif text-xl font-semibold text-[#1F1B18]">
              <Store className="h-4 w-4 text-[#B08D57]" />
              Cabang Tambahan
            </h3>
            <span className="rounded-full border border-[#C5A46D]/50 bg-[#FFFDF9] px-3 py-1 text-[10px] font-bold uppercase tracking-[0.14em] text-[#8A5A19]">
              +1× harga paket / cabang
            </span>
          </div>

          <p className="mt-3 max-w-3xl text-xs leading-[1.85] text-[#6E655D]">
            Semua paket sudah termasuk{" "}
            <strong className="text-[#1F1B18]">1 cabang utama</strong>. Setiap
            cabang tambahan di atas kuota bawaan ditagih berulang sebesar{" "}
            <strong className="text-[#1F1B18]">1× harga paket aktif</strong> pada
            siklus yang sama — bukan tarif tetap yang berbeda-beda per paket.
            Tagihan disesuaikan otomatis saat jumlah cabang berubah; tagihan yang
            sudah lunas tidak diubah.
          </p>

          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-[#E6DFD3] bg-[#FFFDF9] px-4 py-3">
              <p className="text-[10px] uppercase tracking-[0.12em] text-[#8B8175]">
                Contoh {proPlan.name}
              </p>
              <p className="display-number mt-1 text-xl text-[#1F1B18]">
                {formatRupiah(proUnitPrice)}{" "}
                <span className="font-sans text-[11px] font-normal text-[#8B8175]">
                  /{cycleLabel} + 1 cabang = {formatRupiah(proUnitPrice * 2)}
                </span>
              </p>
              <p className="text-[11px] text-[#A69B8E]">
                2 cabang tambahan = 3× harga paket ({formatRupiah(proUnitPrice * 3)})
              </p>
            </div>
            <div className="rounded-lg border border-[#E6DFD3] bg-[#FFFDF9] px-4 py-3">
              <p className="text-[10px] uppercase tracking-[0.12em] text-[#8B8175]">
                Paket {planByCode("STARTER")?.name ?? PLAN_CATALOG.STARTER.name}
              </p>
              <p className="mt-1 text-xs leading-relaxed text-[#6E655D]">
                Hanya 1 cabang utama. Upgrade ke Basic atau lebih tinggi untuk
                membuka cabang tambahan.
              </p>
            </div>
          </div>
        </div>

        {/* KYC: Duitku reviewers need the business model in plain language. */}
        <div className="mt-10 rounded-xl border border-[#E6DFD3] bg-[#FFFDF9] p-6 sm:p-7">
          <h3 className="font-serif text-xl font-semibold text-[#1F1B18]">
            Model layanan SaaS
          </h3>
          <p className="mt-2 max-w-3xl text-xs leading-[1.85] text-[#6E655D]">
            Layanan ini adalah perangkat lunak operasional restoran/kafe
            berbasis langganan B2B. Pemilik usaha membayar biaya paket kepada
            pengelola platform untuk akses fitur POS, QR meja, dapur, stok/HPP,
            dan laporan. Biaya langganan bukan pembayaran pesanan pelanggan.
            Platform bukan marketplace, dompet digital, atau penampungan dana
            antar-pengguna. Pembayaran pesanan pelanggan di outlet/toko online
            merchant adalah transaksi merchant; dana diproses melalui payment
            gateway dan diselesaikan ke merchant melalui mekanisme payout yang
            tercatat.
          </p>
        </div>

        <p className="mt-6 text-center text-[11px] tracking-wide text-[#A69B8E]">
          Harga di atas adalah pratinjau. Nominal tagihan selalu dihitung ulang
          oleh server dari katalog paket saat invoice dibuat.
        </p>
      </div>
    </section>
  );
}
