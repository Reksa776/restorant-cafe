import Link from "next/link";
import { ArrowRight, Receipt, Store, TrendingUp } from "lucide-react";
import { PLAN_CATALOG, STARTER_TRIAL_DAYS } from "@/lib/subscription";

const STEPS = [
  {
    icon: Store,
    title: "Daftar Gratis (1 Menit)",
    description: `Isi nama resto, email, dan password. Link toko online Anda dibuat otomatis beserta ${STARTER_TRIAL_DAYS} hari Free Trial paket ${PLAN_CATALOG.STARTER.name}.`,
  },
  {
    icon: Receipt,
    title: "Atur Menu & Mulai Transaksi",
    description:
      "Tambahkan menu dan harga, lalu langsung jualan lewat kasir. Pembayaran QRIS/VA dan laporan harian sudah aktif sejak hari pertama.",
  },
  {
    icon: TrendingUp,
    title: "Upgrade Paket / Tambah Cabang",
    description:
      "Butuh QR meja, resep & modal bahan (HPP), atau cabang baru? Aktifkan sendiri dari menu Paket & Tagihan — fitur langsung terbuka tanpa menunggu.",
  },
];

/** Three-step onboarding story, numbered like chapters. */
export default function HowItWorksSection() {
  return (
    <section
      id="cara-kerja"
      className="scroll-mt-24 bg-[#FAF7F2] py-20 sm:py-24"
    >
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <div className="max-w-2xl">
          <p className="eyebrow flex items-center gap-3 text-[#B08D57]">
            <span className="h-px w-8 bg-[#C5A46D]/70" />
            Alur Bergabung
          </p>
          <h2 className="mt-5 font-serif text-4xl font-semibold leading-[1.1] tracking-[-0.02em] text-[#1F1B18] sm:text-[2.6rem]">
            Dari daftar sampai transaksi pertama,{" "}
            <em className="font-normal italic text-[#8A5A19]">
              tiga langkah
            </em>{" "}
            saja
          </h2>
        </div>

        <ol className="mt-12 grid gap-px overflow-hidden rounded-xl border border-[#E6DFD3] bg-[#E6DFD3] md:grid-cols-3">
          {STEPS.map((step, index) => {
            const Icon = step.icon;
            return (
              <li
                key={step.title}
                className="flex flex-col bg-[#FFFDF9] p-7 transition-colors hover:bg-[#FBF9F5] sm:p-8"
              >
                <div className="flex items-center justify-between">
                  <span className="font-serif text-4xl font-normal italic leading-none text-[#C5A46D]">
                    0{index + 1}
                  </span>
                  <span className="grid h-10 w-10 place-items-center rounded-full border border-[#E6DFD3] bg-[#FAF7F2] text-[#4F6B49]">
                    <Icon className="h-4 w-4" />
                  </span>
                </div>
                <h3 className="mt-6 font-serif text-xl font-semibold text-[#1F1B18]">
                  {step.title}
                </h3>
                <p className="mt-2 text-[13px] leading-[1.8] text-[#6E655D]">
                  {step.description}
                </p>
              </li>
            );
          })}
        </ol>

        <div className="mt-10">
          <Link
            href="/register"
            className="inline-flex items-center gap-2 rounded-full bg-[#231E1A] px-7 py-3.5 text-sm font-semibold text-[#FAF7F2] shadow-[0_14px_30px_-18px_rgba(35,30,26,0.8)] transition-colors hover:bg-[#362F29]"
          >
            Buat Akun Resto Sekarang
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    </section>
  );
}
