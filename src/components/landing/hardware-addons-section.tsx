import { Cpu } from "lucide-react";
import { formatRupiah } from "./landing-data";

// ============================================================
// ADD-ON HARDWARE — katalog sekali beli, TERPISAH dari langganan.
//
// Hanya baris `isActive` yang dikirim server (urut `sortOrder ASC, createdAt
// ASC`). Harga di sini tidak pernah masuk total langganan, invoice SaaS, atau
// payload payment gateway — pembelian dilakukan terpisah bersama tim.
// ============================================================

export interface PublicHardwareAddon {
  id: string;
  name: string;
  slug: string;
  price: number;
  unitLabel: string;
  description: string | null;
  imageUrl: string | null;
}

export default function HardwareAddonsSection({
  addons,
}: {
  addons: PublicHardwareAddon[];
}) {
  if (addons.length === 0) return null;

  return (
    <section
      id="hardware"
      className="scroll-mt-24 border-t border-[#E6DFD3] bg-[#FAF7F2] py-16 sm:py-20"
    >
      <div className="mx-auto max-w-6xl px-5 sm:px-8">
        <div className="max-w-2xl">
          <p className="eyebrow flex items-center gap-3 text-[#B08D57]">
            <span className="h-px w-8 bg-[#C5A46D]/70" />
            Add-On Hardware
          </p>
          <h2 className="mt-5 font-serif text-3xl font-semibold leading-[1.15] tracking-[-0.02em] text-[#1F1B18] sm:text-4xl">
            Perangkat pendukung,{" "}
            <em className="font-normal italic text-[#8A5A19]">beli terpisah</em>
          </h2>
          <p className="mt-3 text-[13px] leading-[1.85] text-[#6E655D]">
            Add-on hardware dibeli sekali dan <strong>tidak termasuk</strong>{" "}
            biaya langganan bulanan/tahunan. Harga belum termasuk ongkir dan
            instalasi.
          </p>
        </div>

        <div className="mt-9 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {addons.map((addon) => (
            <article
              key={addon.id}
              className="flex flex-col rounded-xl border border-[#E6DFD3] bg-[#FFFDF9] p-5"
            >
              {/* Rasio tetap + object-cover: kartu tidak "loncat" saat gambar
                  ada/tiada. Baris lama tanpa gambar memakai placeholder netral. */}
              <div className="mb-4 aspect-[4/3] overflow-hidden rounded-lg border border-[#EDE6DA] bg-[#F2ECE2]">
                {addon.imageUrl ? (
                  // Plain <img>: the URL is a local upload path (or S3 public
                  // object) validated server-side, and the landing page is
                  // static-friendly — no image optimizer round trip.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={addon.imageUrl}
                    alt={addon.name}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center">
                    <Cpu className="h-7 w-7 text-[#C0AE95]" aria-hidden="true" />
                  </div>
                )}
              </div>
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#1F1B18]">
                  {addon.name}
                </h3>
                <Cpu className="h-4 w-4 shrink-0 text-[#B08D57]" />
              </div>
              {addon.description ? (
                <p className="mt-1.5 flex-1 text-[11px] leading-relaxed text-[#6E655D]">
                  {addon.description}
                </p>
              ) : (
                <div className="flex-1" />
              )}
              <p className="mt-4 font-serif text-xl font-semibold text-[#1F1B18]">
                {formatRupiah(addon.price)}
                <span className="ml-1 font-sans text-[11px] font-normal text-[#8B8175]">
                  /{addon.unitLabel || "unit"}
                </span>
              </p>
              <p className="mt-1 text-[10px] font-medium uppercase tracking-[0.12em] text-[#A7761F]">
                Sekali beli · terpisah dari langganan
              </p>
            </article>
          ))}
        </div>

        <p className="mt-5 text-[11px] leading-relaxed text-[#8B8175]">
          Pemesanan hardware dilakukan terpisah dari paket langganan. Hubungi
          tim kami untuk ketersediaan, ongkir, dan instalasi.
        </p>
      </div>
    </section>
  );
}
