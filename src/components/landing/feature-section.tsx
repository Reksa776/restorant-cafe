import { PLAN_CATALOG, STARTER_TRIAL_DAYS } from "@/lib/subscription";
import { LANDING_FEATURES, featureBadge } from "./landing-data";

/**
 * Curated feature showcase — disusun seperti bab katalog pameran:
 * nomor bab editorial, garis pemisah tipis, kartu linen hangat.
 *
 * Every badge is derived from PLAN_CATALOG (via `featureBadge`), so this page
 * can never advertise a capability on a plan that does not include it.
 */
export default function FeatureSection({
  trialDays = STARTER_TRIAL_DAYS,
}: {
  trialDays?: number;
}) {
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
              Mulai dari yang dasar, buka fitur lanjutan saat bisnis{" "}
              <em className="font-normal italic text-[#8A5A19]">tumbuh</em>
            </h2>
          </div>

          <div className="lg:col-span-7 lg:pt-10">
            <p className="max-w-xl text-[15px] leading-[1.85] text-[#6E655D]">
              Akun baru otomatis mendapat paket{" "}
              <strong className="font-semibold text-[#1F1B18]">
                {PLAN_CATALOG.STARTER.name}
              </strong>{" "}
              {trialDays > 0
                ? `dengan gratis coba ${trialDays} hari.`
                : "tanpa biaya."}{" "}
              Fitur operasional yang lebih dalam terbuka setelah Anda
              berlangganan — tanpa migrasi data, tanpa ganti aplikasi.
            </p>
          </div>
        </div>

        <div className="mt-14 grid gap-x-10 gap-y-0 sm:grid-cols-2">
          {LANDING_FEATURES.map((item, index) => {
            const badge = featureBadge(item);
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

                <span
                  className={`mt-4 ml-13 inline-flex w-fit items-center rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.1em] ${badge.className}`}
                >
                  {badge.label}
                </span>
              </article>
            );
          })}
        </div>
      </div>
    </section>
  );
}
