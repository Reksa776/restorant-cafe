import Link from "next/link";
import {
  ArrowRight,
  Check,
  LayoutGrid,
  MessageCircle,
  QrCode,
  Sparkles,
  TrendingUp,
  UtensilsCrossed,
} from "lucide-react";
import {
  buildWhatsappUrl,
  type PublicPlatformSettings,
} from "@/lib/platform-settings.shared";
import { DEMO_STORE_PATH, EXAMPLE_STOREFRONT, formatRupiah } from "./landing-data";

const TRUST_POINTS = [
  "Kasir & shift karyawan",
  "QRIS + Virtual Account",
  "Stok bahan baku otomatis",
];

/**
 * Above-the-fold hero — editorial invitation, not a SaaS gradient banner.
 *
 * The right-hand panel is an ILLUSTRATION of the product (hardcoded sample
 * numbers), not live data — hence `aria-hidden` on the mockup and the
 * "Ilustrasi" caption underneath.
 */
export default function HeroSection({
  settings,
}: {
  settings: PublicPlatformSettings;
}) {
  const trialDays = settings.defaultTrialDays;
  const whatsappUrl = buildWhatsappUrl(
    settings.supportWhatsapp,
    `Halo Admin ${settings.appName}, saya ingin bertanya tentang pendaftaran toko baru.`
  );

  return (
    <section className="relative overflow-hidden bg-[#FAF7F2]">
      {/* Ornamen editorial: garis emas tipis + cahaya hangat. */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute left-1/2 top-0 h-[38rem] w-[38rem] -translate-x-1/2 rounded-full bg-[#B08D57]/[0.06] blur-3xl" />
        <div className="absolute inset-y-0 left-[46%] hidden w-px bg-gradient-to-b from-transparent via-[#C5A46D]/30 to-transparent lg:block" />
        <div className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-[#E6DFD3] to-transparent" />
      </div>

      <div className="relative mx-auto max-w-6xl px-5 pb-20 pt-14 sm:px-8 sm:pb-24 sm:pt-20">
        <div className="grid items-center gap-14 lg:grid-cols-12 lg:gap-12">
          <div className="lg:col-span-6">
            {/* Brand identity — comes from /super-admin/settings. */}
            {/* <div className="flex items-center gap-3">
              <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-[#231E1A] text-[#F4EFE6] ring-1 ring-[#C5A46D]/50 ring-offset-2 ring-offset-[#FAF7F2]">
                <UtensilsCrossed className="h-4.5 w-4.5" />
              </span>
              <div className="min-w-0">
                <p className="truncate font-serif text-xl font-semibold tracking-[-0.01em] text-[#1F1B18]">
                  {settings.appName}
                </p>
                <p className="truncate text-[11px] uppercase tracking-[0.16em] text-[#8B8175]">
                  {settings.tagline}
                </p>
              </div>
            </div> */}

            <p className="eyebrow mt-10 flex items-center gap-3 text-[#B08D57]">
              <span className="h-px w-8 bg-[#C5A46D]/70" />
              {trialDays > 0
                ? `Coba gratis ${trialDays} hari · tanpa biaya setup`
                : "Tanpa biaya setup"}
            </p>

            <h1 className="mt-5 font-serif text-[2.6rem] font-semibold leading-[1.04] tracking-[-0.025em] text-[#1F1B18] sm:text-6xl">
              Kelola kasir, QR order meja, &amp; stok bahan baku dalam{" "}
              <em className="font-normal italic text-[#8A5A19]">
                satu platform
              </em>
              .
            </h1>
            {/* Slogan Aplikasi dari /super-admin/settings — dibiarkan utuh
                (tanpa truncate/line-clamp) dan disembunyikan bila kosong. */}
            {settings.tagline ? (
              <p className="mt-6 whitespace-normal break-words text-[11px] uppercase leading-relaxed tracking-[0.16em] text-[#8B8175]">
                {settings.tagline}
              </p>
            ) : null}

            <p className="mt-6 max-w-xl text-[15px] leading-[1.85] text-[#6E655D] sm:text-base">
              {/* Daftar sekali, toko online resto Anda langsung aktif di{" "}
              <span className="font-mono text-[13px] font-medium text-[#231E1A] underline decoration-[#C5A46D]/60 decoration-1 underline-offset-4">
                {EXAMPLE_STOREFRONT}
              </span>
              . Pembayaran QRIS &amp; Virtual Account terkonfirmasi otomatis,
              stok bahan baku terpotong sendiri — tanpa install aplikasi. */}
              Satu platform untuk mengelola {" "}
              <span className="font-mono text-[13px] font-medium text-[#231E1A] underline decoration-[#C5A46D]/60 decoration-1 underline-offset-4">
                kasir, QR order, pembayaran digital, dan stok bahan baku.
              </span>

              Pesanan tercatat otomatis, pembayaran terkonfirmasi, dan stok terbarui setiap transaksi. Semua dalam satu sistem yang praktis.
            </p>

            <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              {settings.registrationOpen ? (
                <Link
                  href="/register"
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-[#231E1A] px-7 py-3.5 text-sm font-semibold tracking-wide text-[#FAF7F2] shadow-[0_14px_30px_-16px_rgba(35,30,26,0.7)] transition-colors hover:bg-[#362F29]"
                >
                  {trialDays > 0
                    ? `Mulai Gratis ${trialDays} Hari`
                    : "Mulai Gratis Sekarang"}
                  <ArrowRight className="h-4 w-4" />
                </Link>
              ) : (
                <span
                  aria-disabled="true"
                  className="inline-flex cursor-not-allowed items-center justify-center gap-2 rounded-full bg-[#E6DFD3] px-7 py-3.5 text-sm font-semibold text-[#8B8175]"
                >
                  Pendaftaran Toko Baru Sementara Ditutup
                </span>
              )}
              {!settings.registrationOpen && whatsappUrl ? (
                <a
                  href={whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 rounded-full bg-[#231E1A] px-7 py-3.5 text-sm font-semibold text-[#FAF7F2] transition-colors hover:bg-[#362F29]"
                >
                  <MessageCircle className="h-4 w-4" />
                  Hubungi Bantuan WhatsApp
                </a>
              ) : null}
              <Link
                href={DEMO_STORE_PATH}
                className="inline-flex items-center justify-center gap-2 rounded-full border border-[#D8CFC2] bg-transparent px-6 py-3.5 text-sm font-semibold text-[#231E1A] transition-colors hover:border-[#C5A46D] hover:bg-[#FFFDF9]"
              >
                <QrCode className="h-4 w-4" />
                Lihat Demo Toko
              </Link>
            </div>

            <p className="mt-4 text-xs tracking-wide text-[#8B8175]">
              {settings.registrationOpen
                ? "Tanpa Setup · Tanpa Ribet · Langsung Jalan"
                : "Pendaftaran dibuka kembali setelah pengumuman dari admin."}
            </p>

            <ul className="mt-8 flex flex-wrap gap-x-6 gap-y-2 border-t border-[#E6DFD3] pt-6">
              {TRUST_POINTS.map((point) => (
                <li
                  key={point}
                  className="flex items-center gap-2 text-xs font-medium tracking-wide text-[#574F48]"
                >
                  <Check className="h-3.5 w-3.5 text-[#B08D57]" />
                  {point}
                </li>
              ))}
            </ul>
          </div>

          {/* Product illustration — dibingkai seperti kartu undangan. */}
          <div className="lg:col-span-6">
            <div aria-hidden className="relative">
              <div className="rounded-[1.75rem] border border-[#C5A46D]/40 bg-[#FFFDF9]/60 p-2 shadow-[0_40px_80px_-50px_rgba(35,30,26,0.5)] sm:p-3">
                <div className="overflow-hidden rounded-[1.25rem] border border-[#E6DFD3] bg-[#FFFDF9]">
                  {/* Browser chrome */}
                  <div className="flex items-center gap-2 border-b border-[#EFE8DC] bg-[#F4EFE6]/70 px-3.5 py-2.5">
                    <span className="h-2 w-2 rounded-full bg-[#D9A6A1]" />
                    <span className="h-2 w-2 rounded-full bg-[#E0C088]" />
                    <span className="h-2 w-2 rounded-full bg-[#A9C0A3]" />
                    <div className="ml-2 flex min-w-0 flex-1 items-center gap-1.5 rounded-md bg-[#FFFDF9] px-2 py-1 text-[11px] text-[#6E655D] ring-1 ring-[#E6DFD3]">
                      <span className="h-2 w-2 shrink-0 rounded-full bg-[#4F6B49]" />
                      <span className="truncate font-mono">
                        {EXAMPLE_STOREFRONT}
                      </span>
                    </div>
                  </div>

                  <div className="space-y-3.5 p-4 sm:p-5">
                    <div className="flex items-end justify-between">
                      <div>
                        <p className="eyebrow text-[10px] text-[#B08D57]">
                          Ringkasan hari ini
                        </p>
                        <p className="mt-1 font-serif text-2xl font-semibold text-[#1F1B18]">
                          Selamat bertugas
                        </p>
                      </div>
                      <span className="inline-flex items-center gap-1 rounded-full border border-[#C9D8C5] bg-[#EEF3EC] px-2 py-0.5 text-[10px] font-semibold text-[#2F4F34]">
                        <TrendingUp className="h-3 w-3" />
                        Live
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-lg border border-[#E6DFD3] bg-[#FAF7F2] p-3">
                        <p className="text-[10px] uppercase tracking-[0.12em] text-[#8B8175]">
                          Penjualan
                        </p>
                        <p className="display-number mt-1 text-xl text-[#1F1B18]">
                          {formatRupiah(4_850_000)}
                        </p>
                        <p className="text-[11px] text-[#2F4F34]">
                          +18% vs kemarin
                        </p>
                      </div>
                      <div className="rounded-lg border border-[#E6DFD3] bg-[#FAF7F2] p-3">
                        <p className="text-[10px] uppercase tracking-[0.12em] text-[#8B8175]">
                          Transaksi
                        </p>
                        <p className="display-number mt-1 text-xl text-[#1F1B18]">
                          128
                        </p>
                        <p className="text-[11px] text-[#8B8175]">
                          42 via QR meja
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 rounded-lg border border-[#E6DFD3] p-3">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#231E1A] text-[#F4EFE6]">
                        <QrCode className="h-4 w-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-semibold text-[#1F1B18]">
                          QR Meja 12 — self order
                        </p>
                        <p className="text-[11px] text-[#6E655D]">
                          3 pesanan baru masuk dapur
                        </p>
                      </div>
                      <span className="rounded-full border border-[#C9D8C5] bg-[#EEF3EC] px-2 py-0.5 text-[10px] font-bold text-[#2F4F34]">
                        Aktif
                      </span>
                    </div>

                    <div className="rounded-lg border border-[#E6DFD3] p-3">
                      <div className="flex items-center justify-between">
                        <p className="flex items-center gap-1.5 text-xs font-semibold text-[#1F1B18]">
                          <Sparkles className="h-3.5 w-3.5 text-[#B08D57]" />
                          Paket Pro
                        </p>
                        <span className="text-[11px] text-[#8B8175]">
                          26 hari tersisa
                        </span>
                      </div>
                      <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-[#F0EAE0]">
                        <div className="h-full w-[72%] rounded-full bg-[#B08D57]" />
                      </div>
                      <p className="mt-2 flex items-center gap-1 text-[11px] text-[#6E655D]">
                        <LayoutGrid className="h-3 w-3" />
                        QR order, resep HPP, reservasi — aktif
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <p className="mt-4 text-center text-[11px] uppercase tracking-[0.18em] text-[#A69B8E]">
              Ilustrasi dashboard admin — data contoh
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}
