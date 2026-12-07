import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowUpRight, Mail, MapPin, MessageCircle, Scale } from "lucide-react";
import {
  buildSupportEmailUrl,
  buildWhatsappUrl,
  type PublicPlatformSettings,
} from "@/lib/platform-settings.shared";
import {
  BUSINESS_ADDRESS,
  BUSINESS_LEGAL_NAME,
  BUSINESS_SUPPORT_EMAIL,
  BUSINESS_SUPPORT_WHATSAPP,
  LEGAL_LAST_UPDATED,
  LEGAL_LINKS,
} from "@/lib/legal";

// ============================================================
// LEGAL DOCUMENT — Editorial Luxury shell shared by /terms, /privacy and
// /refund-policy.
//
// Same canvas (#FAF7F2), serif headings, champagne-gold hairlines and
// numbering as the landing page, so a KYC reviewer sees one consistent site.
// Content is passed as ReactNode sections; the table of contents is derived
// from `id` + `title`, so anchors can never drift from the rendered headings.
//
// Server component: no client JS, works with `dynamic = "force-dynamic"`.
// ============================================================

export interface LegalSection {
  /** Anchor id — must be unique inside one document. */
  id: string;
  title: string;
  content: ReactNode;
}

export function LegalParagraph({ children }: { children: ReactNode }) {
  return (
    <p className="text-[15px] leading-[1.9] text-[#574F48]">{children}</p>
  );
}

export function LegalList({ items }: { items: ReactNode[] }) {
  return (
    <ul className="space-y-2.5">
      {items.map((item, index) => (
        <li
          key={index}
          className="relative pl-5 text-[15px] leading-[1.85] text-[#574F48] before:absolute before:left-0 before:top-[0.72em] before:h-px before:w-2.5 before:bg-[#B08D57]"
        >
          {item}
        </li>
      ))}
    </ul>
  );
}

export function LegalCallout({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-r-xl border-l-2 border-[#B08D57] bg-[#F4EFE6]/70 px-4 py-3.5 text-[13.5px] leading-[1.8] text-[#574F48]">
      {children}
    </div>
  );
}

export function LegalSubheading({ children }: { children: ReactNode }) {
  return (
    <h3 className="font-serif text-lg font-semibold tracking-[-0.01em] text-[#1F1B18]">
      {children}
    </h3>
  );
}

export default function LegalArticle({
  eyebrow,
  title,
  intro,
  sections,
  settings,
  currentHref,
}: {
  eyebrow: string;
  title: string;
  intro: string;
  sections: LegalSection[];
  settings: PublicPlatformSettings;
  /** Canonical route of this document, used to omit its own related link. */
  currentHref: string;
}) {
  const emailUrl = buildSupportEmailUrl(settings.supportEmail);
  const whatsappUrl = buildWhatsappUrl(
    settings.supportWhatsapp,
    `Halo ${settings.appName}, saya ingin bertanya tentang ${title}.`
  );
  const displayEmail = settings.supportEmail ?? BUSINESS_SUPPORT_EMAIL;
  const displayWhatsapp =
    settings.supportWhatsapp ?? BUSINESS_SUPPORT_WHATSAPP;
  const related = LEGAL_LINKS.filter((doc) => doc.href !== currentHref);

  return (
    <article>
      {/* ============ Header ============ */}
      <header className="border-b border-[#E6DFD3]">
        <div className="mx-auto max-w-5xl px-5 pb-12 pt-14 sm:px-8 sm:pb-14 sm:pt-16">
          <p className="eyebrow flex items-center gap-3 text-[#B08D57]">
            <span className="h-px w-6 bg-[#C5A46D]/70" />
            {eyebrow}
          </p>
          <h1 className="mt-5 max-w-3xl font-serif text-4xl font-semibold leading-[1.1] tracking-[-0.02em] text-[#1F1B18] sm:text-[3.1rem]">
            {title}
          </h1>
          <p className="mt-5 max-w-2xl text-[15px] leading-[1.85] text-[#6E655D]">
            {intro}
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 text-[11px] font-medium uppercase tracking-[0.14em] text-[#8B8175]">
            <span className="inline-flex items-center gap-1.5">
              <Scale className="h-3.5 w-3.5 text-[#B08D57]" />
              {settings.appName}
            </span>
            <span className="h-3 w-px bg-[#DDD5C7]" aria-hidden />
            <span>Terakhir diperbarui {LEGAL_LAST_UPDATED}</span>
            <span className="h-3 w-px bg-[#DDD5C7]" aria-hidden />
            <span>Berlaku untuk seluruh pengguna</span>
          </div>
        </div>
      </header>

      {/* ============ Body ============ */}
      <div className="mx-auto max-w-5xl px-5 py-14 sm:px-8 sm:py-16">
        <div className="lg:grid lg:grid-cols-[15rem_1fr] lg:gap-14">
          {/* Table of contents */}
          <nav
            aria-label="Daftar isi"
            className="mb-12 hidden lg:sticky lg:top-28 lg:mb-0 lg:block lg:self-start"
          >
            <p className="eyebrow text-[#B08D57]">Daftar Isi</p>
            <ol className="mt-4 space-y-2.5 border-l border-[#E6DFD3] pl-4">
              {sections.map((section, index) => (
                <li key={section.id}>
                  <a
                    href={`#${section.id}`}
                    className="group flex gap-2 text-[12.5px] leading-snug text-[#6E655D] transition-colors hover:text-[#1F1B18]"
                  >
                    <span className="font-mono text-[10px] text-[#B08D57]">
                      {String(index + 1).padStart(2, "0")}
                    </span>
                    <span className="group-hover:underline group-hover:decoration-[#C5A46D]/60 group-hover:underline-offset-2">
                      {section.title}
                    </span>
                  </a>
                </li>
              ))}
            </ol>
          </nav>

          {/* Sections */}
          <div className="min-w-0">
            {sections.map((section, index) => (
              <section
                key={section.id}
                id={section.id}
                className="scroll-mt-28 border-t border-[#E6DFD3] py-9 first:border-t-0 first:pt-0 first:pb-9"
              >
                <div className="flex items-baseline gap-3">
                  <span className="font-mono text-[11px] font-medium text-[#B08D57]">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <h2 className="font-serif text-[1.55rem] font-semibold leading-tight tracking-[-0.015em] text-[#1F1B18]">
                    {section.title}
                  </h2>
                </div>
                <div className="mt-4 space-y-4 sm:pl-8">{section.content}</div>
              </section>
            ))}
          </div>
        </div>

        {/* ============ Contact ============ */}
        <section
          id="kontak"
          className="mt-14 overflow-hidden rounded-2xl border border-[#DDD5C7] bg-[#1F1B18] px-6 py-8 text-[#B3A79A] sm:px-9 sm:py-10"
        >
          <p className="eyebrow text-[#C5A46D]">Hubungi Kami</p>
          <h2 className="mt-3 font-serif text-2xl font-semibold tracking-[-0.01em] text-[#FAF7F2] sm:text-[1.8rem]">
            Pertanyaan tentang dokumen ini?
          </h2>
          <p className="mt-3 max-w-xl text-sm leading-[1.85]">
            Tim {settings.appName} siap membantu pertanyaan seputar syarat
            layanan, data pribadi, tagihan, maupun pengembalian dana pada hari
            kerja 09.00–17.00 WIB.
          </p>

          <div className="mt-7 grid gap-5 sm:grid-cols-2">
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#8B8175]">
                Alamat Usaha
              </p>
              <p className="mt-1.5 flex items-start gap-2 text-[13px] leading-relaxed text-[#E8E0D5]">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#C5A46D]" />
                <span>
                  {BUSINESS_LEGAL_NAME}
                  <br />
                  {BUSINESS_ADDRESS}
                </span>
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#8B8175]">
                  Email Bantuan
                </p>
                {emailUrl ? (
                  <a
                    href={emailUrl}
                    className="mt-1.5 inline-flex items-center gap-2 text-[13px] text-[#E8E0D5] transition-colors hover:text-[#C5A46D]"
                  >
                    <Mail className="h-4 w-4 shrink-0 text-[#C5A46D]" />
                    {settings.supportEmail}
                  </a>
                ) : (
                  <p className="mt-1.5 font-mono text-[12px] text-[#E8E0D5]">
                    {displayEmail}
                  </p>
                )}
              </div>

              <div>
                <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-[#8B8175]">
                  WhatsApp Resmi
                </p>
                {whatsappUrl ? (
                  <a
                    href={whatsappUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1.5 inline-flex items-center gap-2 text-[13px] text-[#E8E0D5] transition-colors hover:text-[#C5A46D]"
                  >
                    <MessageCircle className="h-4 w-4 shrink-0 text-[#C5A46D]" />
                    {settings.supportWhatsapp}
                  </a>
                ) : (
                  <p className="mt-1.5 font-mono text-[12px] text-[#E8E0D5]">
                    {displayWhatsapp}
                  </p>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* ============ Related documents ============ */}
        <div className="mt-10 flex flex-wrap items-center gap-3 border-t border-[#E6DFD3] pt-7">
          <span className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#8B8175]">
            Dokumen terkait
          </span>
          {related.map((doc) => (
            <Link
              key={doc.href}
              href={doc.href}
              className="inline-flex items-center gap-1 rounded-full border border-[#DDD5C7] bg-[#FFFDF9] px-3.5 py-1.5 text-xs font-medium text-[#574F48] transition-colors hover:border-[#C5A46D] hover:text-[#1F1B18]"
            >
              {doc.label}
              <ArrowUpRight className="h-3 w-3 text-[#B08D57]" />
            </Link>
          ))}
        </div>
      </div>
    </article>
  );
}
