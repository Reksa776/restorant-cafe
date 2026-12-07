import { ChevronDown } from "lucide-react";
import { PLAN_CATALOG, STARTER_TRIAL_DAYS } from "@/lib/subscription";

const FAQS = [
  {
    question: "Apakah bisa dipakai di HP atau tablet?",
    answer:
      "Bisa melalui browser di HP maupun tablet; tidak perlu memasang aplikasi native. Pelanggan cukup memindai QR meja atau membuka link toko dari browser.",
  },
  {
    question: "Apakah ini marketplace atau penampungan dana?",
    answer:
      "Bukan. Ini layanan SaaS operasional resto/kafe: pemilik usaha membayar biaya langganan kepada pengelola platform untuk akses aplikasi. Pembayaran pesanan pelanggan adalah transaksi merchant yang diproses melalui payment gateway dan diselesaikan ke merchant melalui mekanisme payout, bukan dana antar-pengguna.",
  },
  {
    question: "Bagaimana cara kerja pembayaran QRIS?",
    answer:
      "Setiap pesanan yang dibayar online membuat tagihan QRIS atau Virtual Account. Setelah pelanggan membayar, status pembayaran diperbarui otomatis — kasir tidak perlu mencocokkan mutasi satu per satu. Pembayaran tunai/manual juga tetap tersedia.",
  },
  {
    question: "Bagaimana cara menambah cabang baru?",
    answer: `Setiap paket sudah termasuk 1 cabang utama. Untuk cabang tambahan, beli tambahan cabang di menu Paket & Tagihan (tersedia pada paket ${PLAN_CATALOG.BASIC.name}, ${PLAN_CATALOG.PRO.name}, dan ${PLAN_CATALOG.ENTERPRISE.name}), lalu buat cabangnya di Pengaturan Toko → Cabang. Paket ${PLAN_CATALOG.STARTER.name} perlu ditingkatkan dulu.`,
  },
  {
    question: "Apakah data setiap kafe aman dan terpisah?",
    answer:
      "Ya. Setiap toko punya halaman dan datanya sendiri. Menu, pesanan, stok, dan laporan hanya bisa dibuka oleh akun toko tersebut, jadi satu kafe tidak bisa melihat atau mengubah data kafe lain.",
  },
  {
    question: `Apa yang terjadi setelah ${STARTER_TRIAL_DAYS} hari Free Trial berakhir?`,
    answer:
      "Data, menu, dan pengaturan tetap tersimpan. Transaksi baru serta fitur berbayar memerlukan paket aktif, jadi aktifkan langganan dari menu Paket & Billing sebelum masa trial habis — bisa bulanan atau tahunan (hemat 2 bulan).",
  },
];

/** Native `<details>` accordion — no client JS needed. */
export default function FaqSection() {
  return (
    <section
      id="faq"
      className="scroll-mt-24 border-t border-[#E6DFD3] bg-[#FAF7F2] py-20 sm:py-24"
    >
      <div className="mx-auto max-w-3xl px-5 sm:px-8">
        <div className="text-center">
          <p className="eyebrow flex items-center justify-center gap-3 text-[#B08D57]">
            <span className="h-px w-6 bg-[#C5A46D]/70" />
            Tanya Jawab
            <span className="h-px w-6 bg-[#C5A46D]/70" />
          </p>
          <h2 className="mt-5 font-serif text-4xl font-semibold leading-[1.12] tracking-[-0.02em] text-[#1F1B18] sm:text-[2.4rem]">
            Pertanyaan yang sering ditanyakan{" "}
            <em className="font-normal italic text-[#8A5A19]">
              pemilik kafe
            </em>
          </h2>
        </div>

        <div className="mt-12 border-t border-[#E6DFD3]">
          {FAQS.map((faq) => (
            <details
              key={faq.question}
              className="group border-b border-[#E6DFD3] py-5"
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-serif text-lg font-medium text-[#1F1B18] marker:hidden sm:text-xl">
                {faq.question}
                <ChevronDown className="h-4 w-4 shrink-0 text-[#B08D57] transition-transform group-open:rotate-180" />
              </summary>
              <p className="mt-3 max-w-2xl text-sm leading-[1.85] text-[#6E655D]">
                {faq.answer}
              </p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
