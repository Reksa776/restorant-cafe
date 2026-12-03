import { LANDING_FEATURES } from "./landing-data";

/**
 * Curated feature showcase — disusun seperti bab katalog pameran:
 * nomor bab editorial, garis pemisah tipis, kartu linen hangat.
 *
 * Fitur ditampilkan sebagai keunggulan produk yang utuh: tanpa lencana
 * tingkatan paket, agar calon pembeli menilai nilai operasionalnya.
 */
export default function FeatureSection() {
  return (
    <section
      id="fitur"
      className="relative scroll-mt-24 border-y border-[#E6DFD3] bg-[#FFFDF9] py-20 sm:py-24"
    >
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <div className="grid gap-8 lg:grid-cols-12">
          <div className="lg:col-span-5">
            <p className="eyebrow flex items-center gap-3 text-[#B08D57]">
              <span className="h-px w-8 bg-[#C5A46D]/70" />
              Koleksi Fitur
            </p>
            <h2 className="mt-5 font-serif text-4xl font-semibold leading-[1.1] tracking-[-0.02em] text-[#1F1B18] sm:text-[2.85rem]">
              Dari kasir depan sampai laporan laba, semua dalam{" "}
              <em className="font-normal italic text-[#8A5A19]">satu sistem</em>
            </h2>
          </div>

          <div className="lg:col-span-7 lg:pt-10">
            <p className="max-w-xl text-[15px] leading-[1.85] text-[#6E655D]">
              Semua kebutuhan operasional restoran dan kafe dalam satu sistem
              terpadu—mulai dari kasir depan, pemesanan QR meja, hingga kontrol
              stok bahan baku dan laporan laba bersih. Tanpa pindah aplikasi,
              tanpa mengetik ulang data.
            </p>
          </div>
        </div>

        <div className="mt-14 grid gap-x-10 gap-y-0 sm:grid-cols-2">
          {LANDING_FEATURES.map((item, index) => {
            const Icon = item.icon;
            return (
              <article
                key={item.title}
                className="group relative flex flex-col border-t border-[#E6DFD3] py-7 transition-colors hover:border-[#C5A46D]/70"
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full border border-[#E6DFD3] bg-[#FAF7F2] text-[#B08D57] transition-colors group-hover:border-[#C5A46D]/60 group-hover:bg-[#F4EFE6]">
                      <Icon className="h-4 w-4" />
                    </span>
                    <h3 className="font-serif text-xl font-semibold leading-snug text-[#1F1B18]">
                      {item.title}
                    </h3>
                  </div>
                  <span
                    aria-hidden
                    className="font-serif text-2xl font-normal italic text-[#D8CFC2] transition-colors group-hover:text-[#C5A46D]"
                  >
                    {String(index + 1).padStart(2, "0")}
                  </span>
                </div>

                <p className="mt-3 pl-13 text-[13px] leading-[1.8] text-[#6E655D]">
                  {item.description}
                </p>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
