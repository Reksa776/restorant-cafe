import type { Metadata } from "next";
import LegalArticle, {
  LegalCallout,
  LegalList,
  LegalParagraph,
  type LegalSection,
} from "@/components/legal/legal-article";
import { getPublicPlatformSettings } from "@/lib/platform-settings";
import { BUSINESS_LEGAL_NAME, LEGAL_LAST_UPDATED } from "@/lib/legal";
import { PLAN_CATALOG, STARTER_TRIAL_DAYS } from "@/lib/subscription";

// ============================================================
// /terms — Syarat & Ketentuan (public, no login).
//
// Required for payment-gateway KYC (Duitku / Midtrans / Xendit): explains the
// SaaS scope, user rights/obligations, subscription & billing rules and the
// limitation of liability. Brand, support email and WhatsApp come from
// PlatformSetting, so the page always shows the operator's real contacts.
// ============================================================

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicPlatformSettings();

  return {
    title: `Syarat & Ketentuan · ${settings.appName}`,
    description: `Syarat dan ketentuan penggunaan platform ${settings.appName}: ruang lingkup layanan, hak dan kewajiban pengguna, langganan, serta batasan tanggung jawab.`,
    alternates: { canonical: "/terms" },
  };
}

export default async function TermsPage() {
  const settings = await getPublicPlatformSettings();
  const trialDays = settings.defaultTrialDays > 0 ? settings.defaultTrialDays : STARTER_TRIAL_DAYS;
  const planNames = [
    PLAN_CATALOG.BASIC.name,
    PLAN_CATALOG.PRO.name,
    PLAN_CATALOG.ENTERPRISE.name,
  ].join(", ");

  const sections: LegalSection[] = [
    {
      id: "ruang-lingkup",
      title: "Ruang Lingkup Layanan",
      content: (
        <>
          <LegalParagraph>
            {settings.appName} adalah platform perangkat lunak berbasis langganan
            (<em>Software as a Service</em>) yang membantu pemilik restoran, kafe,
            kedai kopi, dan usaha kuliner lain mengelola operasional harian
            secara terpusat. Layanan mencakup, antara lain:
          </LegalParagraph>
          <LegalList
            items={[
              "Kasir (POS) untuk transaksi dine-in, take away, dan pesanan antar, termasuk pengelolaan shift dan buku kas.",
              "Pembayaran QRIS dan Virtual Account melalui penyedia payment gateway berizin, dengan pembaruan status pembayaran otomatis.",
              "QR self-order meja, denah meja, dan alur pesanan ke dapur.",
              "Manajemen menu, resep (BOM), stok bahan baku, purchasing, serta perhitungan HPP.",
              "Laporan penjualan, laporan laba rugi, laporan multi-cabang, dan ekspor data.",
              "Toko online pada subdomain milik merchant, reservasi meja, dan notifikasi WhatsApp.",
            ]}
          />
          <LegalParagraph>
            Layanan disediakan oleh {BUSINESS_LEGAL_NAME} (&ldquo;Kami&rdquo;).
            Dengan mendaftar, mengakses, atau menggunakan layanan, Anda
            (&ldquo;Pengguna&rdquo;) menyatakan telah membaca, memahami, dan
            menyetujui Syarat &amp; Ketentuan ini beserta Kebijakan Privasi dan
            Kebijakan Pengembalian Dana yang merupakan satu kesatuan dokumen.
          </LegalParagraph>
          <LegalCallout>
            Layanan hanya dapat digunakan oleh pelaku usaha yang cakap hukum dan
            berwenang mewakili usahanya. Jika Anda mendaftar atas nama badan
            usaha, Anda menyatakan berhak mengikat badan usaha tersebut.
          </LegalCallout>
          <LegalCallout>
            <strong>Model layanan.</strong> {settings.appName} adalah layanan
            perangkat lunak berlangganan B2B. Biaya langganan dibayar oleh
            pemilik usaha kepada {BUSINESS_LEGAL_NAME} untuk akses platform,
            bukan pembayaran pesanan pelanggan. Platform bukan marketplace,
            dompet digital, atau layanan penampungan dana antar-pengguna.
            Pembayaran pesanan pelanggan di outlet atau toko online merchant
            adalah transaksi merchant; dana diproses melalui payment gateway
            dan diselesaikan kepada merchant melalui mekanisme payout yang
            tercatat.
          </LegalCallout>
        </>
      ),
    },
    {
      id: "akun-keamanan",
      title: "Akun, Kredensial & Kewajiban Pengguna",
      content: (
        <>
          <LegalParagraph>
            Satu akun toko terdiri atas akun Pemilik Usaha sebagai pemegang
            kendali utama, ditambah akun staf (Kasir, Dapur, dan Co-Admin) yang
            dibuat sendiri oleh Pemilik Usaha. Anda wajib:
          </LegalParagraph>
          <LegalList
            items={[
              "Memberikan data pendaftaran yang benar, lengkap, dan terkini, termasuk nama usaha, alamat, email, dan nomor WhatsApp aktif.",
              "Menjaga kerahasiaan email, kata sandi, dan tautan akses staf, serta tidak membagikannya kepada pihak yang tidak berwenang.",
              "Segera memberi tahu Kami melalui kanal bantuan resmi apabila mencurigai akses tidak sah, kebocoran kredensial, atau penyalahgunaan akun.",
              "Bertanggung jawab atas seluruh transaksi, unggahan data, dan aktivitas yang dilakukan melalui akun toko Anda, termasuk oleh staf yang Anda buat.",
            ]}
          />
          <LegalParagraph>
            Kami berhak menonaktifkan sementara atau membatasi akun yang
            indikasinya menunjukkan penyalahgunaan, pelanggaran keamanan, atau
            aktivitas yang merugikan pengguna lain dan sistem.
          </LegalParagraph>
        </>
      ),
    },
    {
      id: "langganan",
      title: "Masa Coba, Langganan & Penagihan",
      content: (
        <>
          <LegalParagraph>
            Akun baru memperoleh masa coba gratis ({trialDays} hari) pada paket{" "}
            {PLAN_CATALOG.STARTER.name}. Selama masa coba, data toko, menu, dan
            pengaturan sudah dapat digunakan. Setelah masa coba berakhir,
            transaksi baru dan fitur berbayar memerlukan paket aktif; data tidak
            dihapus, tetapi dibatasi aksesnya sampai langganan diaktifkan.
          </LegalParagraph>
          <LegalList
            items={[
              <>Paket berbayar yang tersedia: {planNames}, dengan siklus bulanan atau tahunan. Harga, kuota transaksi, jumlah akun staf, dan add-on cabang tercantum pada halaman harga dan menu Paket &amp; Tagihan di dashboard.</>,
              "Langganan bersifat prabayar (dibayar di muka) untuk satu periode siklus dan tidak diperpanjang otomatis tanpa persetujuan Anda. Perpanjangan dilakukan melalui menu Paket & Tagihan.",
              "Masa aktif dimulai sejak pembayaran berhasil dikonfirmasi, bukan sejak invoice dibuat. Invoice yang belum dibayar hingga batas waktu akan kedaluwarsa.",
              "Upgrade paket aktif segera setelah invoice lunas dan membuka periode penuh sesuai siklus yang dipilih. Tidak ada kredit atau proration otomatis untuk sisa periode paket lama. Penurunan paket (downgrade) belum tersedia sebagai tindakan manual; paket otomatis turun ke Starter hanya setelah masa aktif dan masa tenggang berakhir tanpa pembayaran.",
              "Add-on cabang tambahan mengikuti siklus paket yang sedang aktif dan tidak dapat dipindahkan ke akun toko lain.",
            ]}
          />
          <LegalParagraph>
            Semua harga ditampilkan dalam Rupiah dan, kecuali dinyatakan lain,
            belum termasuk pajak yang berlaku. Kami dapat mengubah harga paket
            dengan pemberitahuan sekurang-kurangnya 14 hari sebelum periode
            penagihan berikutnya; perubahan tidak berlaku surut pada periode yang
            sudah dibayar.
          </LegalParagraph>
        </>
      ),
    },
    {
      id: "pembayaran",
      title: "Pembayaran & Konfirmasi",
      content: (
        <>
          <LegalParagraph>
            Pembayaran langganan dan add-on adalah pembayaran kepada platform
            dan diproses melalui penyedia payment gateway berizin yang bekerja
            sama dengan Kami. Pembayaran pesanan pelanggan untuk merchant
            merupakan transaksi terpisah dan tidak dianggap sebagai pembayaran
            langganan. Kami tidak menyimpan data kartu, PIN, OTP, atau
            kredensial perbankan Anda; data tersebut diproses langsung oleh
            penyedia pembayaran sesuai kebijakan mereka.
          </LegalParagraph>
          <LegalList
            items={[
              "Status pembayaran mengikuti notifikasi resmi (webhook) dari penyedia payment gateway. Bukti transfer manual bukan pengganti konfirmasi sistem.",
              "Apabila pembayaran sudah terpotong namun layanan belum aktif dalam 1x24 jam, hubungi kanal bantuan resmi dengan menyertakan nomor invoice, tanggal, nominal, dan bukti pembayaran.",
              "Kesalahan pembayaran, pembayaran ganda, atau kelebihan bayar ditangani sesuai Kebijakan Pengembalian Dana & Pembatalan.",
              "Biaya transaksi, biaya transfer antar bank, atau biaya layanan pihak ketiga yang timbul di luar tagihan Kami menjadi tanggung jawab pengirim.",
            ]}
          />
        </>
      ),
    },
    {
      id: "penggunaan-dilarang",
      title: "Penggunaan yang Dilarang",
      content: (
        <>
          <LegalParagraph>
            Anda dilarang menggunakan layanan untuk kegiatan yang melanggar hukum
            atau merugikan pihak lain, termasuk namun tidak terbatas pada:
          </LegalParagraph>
          <LegalList
            items={[
              "Menjual produk atau jasa yang dilarang oleh hukum, termasuk narkotika, obat terlarang, senjata, konten ilegal, atau praktik penipuan.",
              "Melakukan pencucian uang, pendanaan terorisme, transaksi fiktif, atau manipulasi data keuangan.",
              "Mengunggah kode berbahaya, mencoba mengakses data toko lain, memindai celah keamanan tanpa izin tertulis, atau mengganggu ketersediaan layanan.",
              "Menggandakan, menjual kembali, menyewakan, atau memberikan akses layanan kepada pihak lain tanpa persetujuan tertulis dari Kami.",
              "Mengirim pesan WhatsApp massal yang melanggar kebijakan penyedia layanan pesan atau tanpa persetujuan penerima.",
            ]}
          />
          <LegalParagraph>
            Pelanggaran dapat mengakibatkan penangguhan akun, penghapusan konten,
            dan/atau pengakhiran layanan tanpa pengembalian dana, sesuai tingkat
            pelanggaran dan ketentuan hukum yang berlaku.
          </LegalParagraph>
        </>
      ),
    },
    {
      id: "data-konten",
      title: "Data & Konten Pengguna",
      content: (
        <>
          <LegalParagraph>
            Seluruh data operasional yang Anda masukkan — data menu, harga, stok,
            transaksi, pelanggan, karyawan, dan laporan — tetap menjadi milik
            Anda. Kami hanya memproses data tersebut untuk menyediakan,
            memelihara, dan meningkatkan layanan sesuai Kebijakan Privasi.
          </LegalParagraph>
          <LegalList
            items={[
              "Anda bertanggung jawab atas keabsahan, kelengkapan, dan dasar hukum pemrosesan data pelanggan Anda yang dimasukkan ke platform.",
              "Kami tidak menggunakan data transaksi Anda untuk tujuan pemasaran pihak ketiga tanpa persetujuan.",
              "Anda dapat mengekspor data sesuai fitur yang tersedia. Setelah akun ditutup, data disimpan dan dihapus sesuai periode retensi pada Kebijakan Privasi.",
            ]}
          />
        </>
      ),
    },
    {
      id: "ketersediaan",
      title: "Ketersediaan, Pemeliharaan & Perubahan Layanan",
      content: (
        <>
          <LegalParagraph>
            Kami berupaya menjaga layanan tersedia 24 jam sehari, 7 hari
            seminggu, dengan target ketersediaan yang wajar. Namun layanan dapat
            terganggu sementara karena pemeliharaan terjadwal, pembaruan sistem,
            gangguan jaringan, atau keadaan di luar kendali Kami (<em>force
            majeure</em>).
          </LegalParagraph>
          <LegalList
            items={[
              "Pemeliharaan terjadwal diupayakan dilakukan di luar jam operasional ramai dan diberitahukan melalui dashboard atau kanal bantuan.",
              "Fitur dapat ditambah, diubah, atau dihentikan seiring pengembangan produk. Perubahan material yang mengurangi fitur berbayar akan diberitahukan sebelumnya.",
              "Layanan bergantung pada koneksi internet, perangkat, dan penyedia pihak ketiga (payment gateway, penyedia pesan, infrastruktur cloud). Kami tidak menjamin layanan bebas gangguan sepenuhnya.",
            ]}
          />
        </>
      ),
    },
    {
      id: "kekayaan-intelektual",
      title: "Kekayaan Intelektual",
      content: (
        <>
          <LegalParagraph>
            Perangkat lunak, kode sumber, desain antarmuka, merek, logo, dan
            dokumentasi {settings.appName} adalah milik {BUSINESS_LEGAL_NAME} dan
            dilindungi hukum kekayaan intelektual. Kami memberikan kepada Anda
            lisensi terbatas, tidak eksklusif, tidak dapat dipindahtangankan, dan
            dapat dicabut untuk menggunakan layanan selama langganan aktif.
          </LegalParagraph>
          <LegalParagraph>
            Lisensi ini tidak memberikan hak untuk menyalin, memodifikasi,
            mendekompilasi, atau membuat produk turunan dari perangkat lunak
            Kami. Merek dan konten usaha yang Anda unggah tetap menjadi milik
            Anda, dan Anda memberi Kami izin untuk menampilkannya sebatas
            kebutuhan layanan (misalnya nama toko pada halaman toko online).
          </LegalParagraph>
        </>
      ),
    },
    {
      id: "batasan-tanggung-jawab",
      title: "Batasan Tanggung Jawab",
      content: (
        <>
          <LegalParagraph>
            Layanan disediakan &ldquo;sebagaimana adanya&rdquo; dan
            &ldquo;sebagaimana tersedia&rdquo;. Sepanjang diizinkan hukum yang
            berlaku, Kami tidak bertanggung jawab atas kerugian tidak langsung,
            insidental, khusus, atau konsekuensial, termasuk kehilangan
            keuntungan, kehilangan data akibat kelalaian pengguna, atau kerugian
            yang timbul dari keputusan bisnis Anda.
          </LegalParagraph>
          <LegalList
            items={[
              "Kami tidak bertanggung jawab atas sengketa antara merchant dan pelanggannya, termasuk terkait kualitas produk, harga, atau layanan di outlet.",
              "Kami tidak menjamin keakuratan data yang dimasukkan pengguna maupun hasil laporan yang disusun dari data tersebut; laporan bersifat alat bantu manajemen, bukan pengganti pembukuan atau nasihat pajak profesional.",
              "Tanggung jawab Kami atas kerugian langsung yang terbukti disebabkan kelalaian Kami dibatasi maksimal sebesar total biaya langganan yang Anda bayarkan dalam 3 (tiga) bulan terakhir sebelum kejadian.",
              "Pembatasan ini tidak berlaku untuk kerugian yang tidak dapat dibatasi menurut hukum yang berlaku, termasuk kerugian akibat kesengajaan atau kelalaian berat.",
            ]}
          />
        </>
      ),
    },
    {
      id: "penangguhan",
      title: "Penangguhan & Pengakhiran",
      content: (
        <>
          <LegalParagraph>
            Anda dapat berhenti menggunakan layanan kapan saja dan mengajukan
            penutupan akun melalui kanal bantuan resmi. Kami dapat menangguhkan
            atau mengakhiri akses apabila terjadi pelanggaran Syarat &amp;
            Ketentuan, tunggakan pembayaran, aktivitas mencurigakan, atau
            kewajiban hukum yang mengharuskan demikian.
          </LegalParagraph>
          <LegalList
            items={[
              "Penutupan akun tidak menghapus kewajiban pembayaran atas periode yang sudah berjalan.",
              "Data dapat diekspor sebelum penutupan akun. Setelah akun ditutup, data dihapus atau dianonimkan sesuai Kebijakan Privasi dan kewajiban hukum penyimpanan.",
              "Ketentuan mengenai kekayaan intelektual, batasan tanggung jawab, dan penyelesaian sengketa tetap berlaku setelah layanan berakhir.",
            ]}
          />
        </>
      ),
    },
    {
      id: "perubahan-hukum",
      title: "Perubahan Ketentuan, Hukum & Kontak",
      content: (
        <>
          <LegalParagraph>
            Kami dapat memperbarui Syarat &amp; Ketentuan ini untuk menyesuaikan
            dengan perubahan layanan, teknologi, atau peraturan. Versi terbaru
            selalu tersedia di halaman ini dengan tanggal pembaruan{" "}
            {LEGAL_LAST_UPDATED}. Perubahan material akan diberitahukan melalui
            email terdaftar atau pemberitahuan di dashboard sekurang-kurangnya 7
            hari sebelum berlaku.
          </LegalParagraph>
          <LegalParagraph>
            Syarat &amp; Ketentuan ini diatur oleh hukum Republik Indonesia.
            Sengketa diupayakan diselesaikan secara musyawarah terlebih dahulu;
            apabila tidak tercapai kesepakatan, sengketa diselesaikan melalui
            pengadilan yang berwenang di wilayah domisili {BUSINESS_LEGAL_NAME}.
          </LegalParagraph>
          <LegalParagraph>
            Pertanyaan mengenai dokumen ini dapat disampaikan melalui email
            bantuan atau WhatsApp resmi yang tercantum di bawah, atau melalui
            surat ke alamat usaha {BUSINESS_LEGAL_NAME}.
          </LegalParagraph>
        </>
      ),
    },
  ];

  return (
    <LegalArticle
      eyebrow="Dokumen Legal"
      title="Syarat & Ketentuan"
      intro={`Ketentuan penggunaan platform ${settings.appName} bagi pemilik usaha, staf, dan pengunjung toko online. Dengan menggunakan layanan, Anda menyetujui ketentuan di bawah ini.`}
      sections={sections}
      settings={settings}
      currentHref="/terms"
    />
  );
}
