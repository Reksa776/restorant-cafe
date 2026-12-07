import type { Metadata } from "next";
import LegalArticle, {
  LegalCallout,
  LegalList,
  LegalParagraph,
  LegalSubheading,
  type LegalSection,
} from "@/components/legal/legal-article";
import { getPublicPlatformSettings } from "@/lib/platform-settings";
import { BUSINESS_LEGAL_NAME, LEGAL_LAST_UPDATED } from "@/lib/legal";
import { STARTER_TRIAL_DAYS } from "@/lib/subscription";

// ============================================================
// /refund-policy — Kebijakan Pengembalian Dana & Pembatalan (public).
//
// KYC requirement for payment gateways: cancellation rules, refund eligibility
// for duplicate/incorrect payments and system failures, the request procedure
// and a realistic processing-time estimate.
// ============================================================

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicPlatformSettings();

  return {
    title: `Kebijakan Pengembalian Dana & Pembatalan · ${settings.appName}`,
    description: `Ketentuan pembatalan langganan, syarat pengajuan refund ${settings.appName}, cara mengajukan, serta estimasi waktu proses pengembalian dana.`,
    alternates: { canonical: "/refund-policy" },
  };
}

export default async function RefundPolicyPage() {
  const settings = await getPublicPlatformSettings();
  const trialDays =
    settings.defaultTrialDays > 0 ? settings.defaultTrialDays : STARTER_TRIAL_DAYS;

  const sections: LegalSection[] = [
    {
      id: "ruang-lingkup",
      title: "Ruang Lingkup Kebijakan",
      content: (
        <>
          <LegalParagraph>
            Kebijakan ini mengatur pembatalan langganan dan pengembalian dana
            (refund) atas pembayaran paket berbayar, add-on cabang, dan biaya
            layanan lain pada platform {settings.appName} yang dioperasikan oleh{" "}
            {BUSINESS_LEGAL_NAME}. Kebijakan ini merupakan bagian dari Syarat
            &amp; Ketentuan yang Anda setujui saat mendaftar.
          </LegalParagraph>
          <LegalCallout>
            Kebijakan ini hanya berlaku untuk biaya langganan platform dan
            add-on cabang yang diproses melalui payment gateway resmi (QRIS dan
            Virtual Account). Pembayaran pesanan pelanggan di outlet atau toko
            online merchant bukan biaya langganan dan diselesaikan sesuai
            transaksi merchant. Kami tidak memproses pembayaran tunai, transfer
            langsung ke rekening pribadi, atau pembayaran di luar kanal resmi
            yang tercantum di halaman ini.
          </LegalCallout>
        </>
      ),
    },
    {
      id: "masa-coba",
      title: "Masa Coba Gratis",
      content: (
        <>
          <LegalParagraph>
            Akun baru memperoleh masa coba gratis {trialDays} hari. Masa coba
            tidak memerlukan pembayaran dan tidak menimbulkan kewajiban tagihan.
            Karena tidak ada biaya yang dibayarkan, tidak ada dana yang dapat
            dikembalikan pada periode ini.
          </LegalParagraph>
          <LegalParagraph>
            Anda dapat berhenti menggunakan layanan kapan saja selama masa coba
            tanpa biaya pembatalan. Data toko tetap tersimpan sesuai Kebijakan
            Privasi.
          </LegalParagraph>
        </>
      ),
    },
    {
      id: "pembatalan",
      title: "Pembatalan Langganan",
      content: (
        <>
          <LegalParagraph>
            Langganan bersifat prabayar untuk satu siklus (bulanan atau tahunan)
            dan tidak diperpanjang otomatis. Untuk berhenti berlangganan, Anda
            cukup tidak membuat invoice perpanjangan; akses fitur berbayar tetap
            aktif sampai akhir periode yang sudah dibayar. Untuk menutup akun
            secara permanen, ajukan melalui kanal bantuan resmi agar sesi dan
            kredensial dicabut serta PII pelanggan dianonimkan sesuai Kebijakan
            Privasi.
          </LegalParagraph>
          <LegalList
            items={[
              "Tidak ada penagihan otomatis pada periode berikutnya. Invoice perpanjangan hanya dibuat atas permintaan Anda dari menu Paket & Tagihan.",
              "Pembatalan di tengah periode tidak serta-merta menimbulkan hak refund; ketentuan refund mengikuti bagian berikutnya.",
              "Add-on cabang yang sudah dibeli mengikuti siklus paket aktif dan tidak dapat dibatalkan secara terpisah di tengah periode.",
              "Jika periode berakhir tanpa pembayaran, akun memasuki masa tenggang singkat yang tertera pada halaman Paket & Tagihan (default 3 hari). Setelah masa tenggang berakhir, paket otomatis turun ke Starter dan data transaksi tetap tersimpan.",
              "Penutupan akun tidak menghapus baris transaksi/keuangan yang wajib dipertahankan, tetapi PII pelanggan dianonimkan.",
            ]}
          />
        </>
      ),
    },
    {
      id: "syarat-refund",
      title: "Kondisi yang Dapat Dikembalikan",
      content: (
        <>
          <LegalParagraph>
            Kami akan meninjau setiap pengajuan refund secara adil. Pengembalian
            dana dapat disetujui apabila memenuhi salah satu kondisi berikut:
          </LegalParagraph>
          <LegalList
            items={[
              "Pembayaran ganda (duplikat) atas invoice yang sama, dibuktikan dengan dua transaksi berhasil pada payment gateway.",
              "Pembayaran berhasil namun paket atau add-on tidak aktif karena kesalahan sistem Kami, dan tidak dapat diaktifkan secara manual dalam 3 hari kerja.",
              "Nominal yang terpotong lebih besar dari tagihan yang seharusnya (kelebihan bayar), dengan bukti transaksi.",
              "Transaksi tidak sah yang terbukti dilakukan tanpa kewenangan pemilik akun dan telah dilaporkan kepada Kami serta pihak berwenang.",
              "Gangguan sistem berkepanjangan yang menyebabkan layanan tidak dapat digunakan sama sekali selama lebih dari 7x24 jam berturut-turut akibat kelalaian Kami, tanpa pemulihan yang memadai.",
            ]}
          />
          <LegalParagraph>
            Refund atas kondisi di atas diberikan untuk periode yang terdampak.
            Tidak ada perhitungan atau proration otomatis. Besaran pengembalian
            ditinjau secara manual berdasarkan sisa periode yang terdampak,
            tingkat penggunaan layanan, dan bukti transaksi; keputusan beserta
            alasannya disampaikan secara tertulis.
          </LegalParagraph>
        </>
      ),
    },
    {
      id: "tidak-dikembalikan",
      title: "Kondisi yang Tidak Dapat Dikembalikan",
      content: (
        <>
          <LegalParagraph>
            Untuk menjaga keadilan bagi seluruh pengguna, pengembalian dana tidak
            diberikan dalam kondisi berikut:
          </LegalParagraph>
          <LegalList
            items={[
              "Perubahan pikiran (change of mind) atau layanan sudah digunakan melebihi 7 hari kalender sejak paket aktif, kecuali diwajibkan hukum.",
              "Pembatalan di tengah periode karena bisnis berhenti, berganti aplikasi, atau alasan operasional pengguna.",
              "Ketidaksesuaian ekspektasi fitur yang sudah dijelaskan pada halaman harga, dokumentasi, atau demo sebelum pembelian.",
              "Gangguan yang disebabkan koneksi internet pengguna, perangkat kasir, listrik, atau penyedia layanan pihak ketiga di luar kendali Kami.",
              "Akun ditangguhkan atau diakhiri karena pelanggaran Syarat & Ketentuan, penyalahgunaan, atau aktivitas ilegal.",
              "Biaya pihak ketiga di luar tagihan Kami, seperti biaya transfer bank atau biaya layanan payment gateway yang sudah dikenakan.",
            ]}
          />
        </>
      ),
    },
    {
      id: "cara-mengajukan",
      title: "Cara Mengajukan Pengembalian Dana",
      content: (
        <>
          <LegalParagraph>
            Pengajuan refund harus disampaikan melalui email bantuan atau WhatsApp
            resmi yang tercantum di bagian <strong>Hubungi Kami</strong> pada
            halaman ini, dengan subjek{" "}
            <span className="font-mono text-[13px]">
              Refund — [Nama Usaha]
            </span>
            . Sertakan informasi berikut agar dapat kami verifikasi:
          </LegalParagraph>
          <LegalList
            items={[
              "Nama usaha dan email akun yang terdaftar.",
              "Nomor invoice atau ID transaksi, tanggal dan jam pembayaran, serta nominal.",
              "Alasan pengajuan dan penjelasan singkat kondisi yang terjadi.",
              "Bukti pembayaran (tangkapan layar atau mutasi) dan bukti pendukung lain, misalnya tangkapan layar galat sistem.",
              "Nama bank, nomor rekening, dan nama pemilik rekening untuk pengembalian dana (harus sesuai dengan data pemilik usaha).",
            ]}
          />
          <LegalParagraph>
            Pengajuan yang tidak lengkap akan kami kembalikan untuk dilengkapi.
            Pengajuan harus disampaikan paling lambat 30 hari kalender sejak
            tanggal pembayaran atau sejak gangguan sistem diketahui.
          </LegalParagraph>
        </>
      ),
    },
    {
      id: "verifikasi-waktu",
      title: "Verifikasi & Estimasi Waktu Proses",
      content: (
        <>
          <LegalSubheading>Alur verifikasi</LegalSubheading>
          <LegalList
            items={[
              "Hari kerja 1–2: Kami memeriksa kelengkapan dokumen dan mencocokkan data dengan catatan payment gateway.",
              "Hari kerja 3–5: Keputusan persetujuan atau penolakan beserta alasannya dikirim melalui email terdaftar.",
              "Setelah disetujui: dana dikembalikan ke rekening sumber pembayaran atau rekening bank yang Anda ajukan, sesuai kesepakatan.",
            ]}
          />
          <LegalSubheading>Estimasi waktu pengembalian dana</LegalSubheading>
          <LegalParagraph>
            Dana yang telah disetujui diproses dalam{" "}
            <strong>7–14 hari kerja</strong> sejak keputusan disetujui. Untuk
            pembayaran melalui payment gateway, tambahan waktu 1–7 hari kerja
            bergantung pada kebijakan bank penerbit dan penyedia pembayaran.
          </LegalParagraph>
          <LegalCallout>
            Pengembalian dana dilakukan dalam mata uang Rupiah ke rekening atas
            nama pemilik usaha. Permintaan pengiriman ke rekening pihak ketiga
            dapat ditolak demi keamanan. Biaya transfer bank yang timbul akibat
            refund ditanggung oleh Kami, kecuali refund terjadi karena kesalahan
            data rekening yang Anda berikan.
          </LegalCallout>
        </>
      ),
    },
    {
      id: "sengketa",
      title: "Sengketa & Kontak",
      content: (
        <>
          <LegalParagraph>
            Apabila pengajuan refund ditolak, Anda dapat mengajukan peninjauan
            ulang dalam 14 hari kalender dengan menyertakan bukti tambahan. Kami
            akan meninjau ulang secara menyeluruh dan menyampaikan keputusan
            tertulis.
          </LegalParagraph>
          <LegalParagraph>
            Sengketa yang tidak dapat diselesaikan secara musyawarah akan
            diselesaikan sesuai hukum Republik Indonesia dan ketentuan
            penyelesaian sengketa dalam Syarat &amp; Ketentuan. Kebijakan ini
            terakhir diperbarui pada {LEGAL_LAST_UPDATED}.
          </LegalParagraph>
          <LegalParagraph>
            Hubungi tim {settings.appName} melalui email bantuan atau WhatsApp
            resmi di bawah, atau melalui surat ke alamat {BUSINESS_LEGAL_NAME},
            pada hari kerja 09.00–17.00 WIB.
          </LegalParagraph>
        </>
      ),
    },
  ];

  return (
    <LegalArticle
      eyebrow="Tagihan & Refund"
      title="Kebijakan Pengembalian Dana"
      intro={`Ketentuan pembatalan langganan, syarat pengajuan pengembalian dana ${settings.appName}, serta estimasi waktu prosesnya. Kami berkomitmen menangani setiap pengajuan secara transparan.`}
      sections={sections}
      settings={settings}
      currentHref="/refund-policy"
    />
  );
}
