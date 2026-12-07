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

// ============================================================
// /privacy — Kebijakan Privasi (public, no login).
//
// KYC requirement: explains how owner accounts, operational transaction data
// and customer data are handled, where it is stored, how it is secured, and
// the data-subject rights granted by UU No. 27 Tahun 2022 (PDP).
// ============================================================

export async function generateMetadata(): Promise<Metadata> {
  const settings = await getPublicPlatformSettings();

  return {
    title: `Kebijakan Privasi · ${settings.appName}`,
    description: `Kebijakan privasi ${settings.appName}: data yang dikumpulkan, tujuan pemrosesan, keamanan penyimpanan, pembagian data, dan hak Anda sebagai subjek data pribadi.`,
    alternates: { canonical: "/privacy" },
  };
}

export default async function PrivacyPage() {
  const settings = await getPublicPlatformSettings();

  const sections: LegalSection[] = [
    {
      id: "ruang-lingkup",
      title: "Ruang Lingkup & Dasar Hukum",
      content: (
        <>
          <LegalParagraph>
            Kebijakan Privasi ini menjelaskan bagaimana {BUSINESS_LEGAL_NAME}{" "}
            (&ldquo;Kami&rdquo;) mengumpulkan, menggunakan, menyimpan, membagikan,
            dan melindungi data pribadi ketika Anda mendaftar, masuk, atau
            menggunakan platform {settings.appName} beserta toko online merchant
            di dalamnya.
          </LegalParagraph>
          <LegalParagraph>
            Kami memproses data pribadi dengan menghormati asas pelindungan data
            pribadi sebagaimana diatur dalam Undang-Undang Republik Indonesia
            Nomor 27 Tahun 2022 tentang Pelindungan Data Pribadi beserta peraturan
            pelaksananya, antara lain asas keterbatasan tujuan, minimisasi data,
            akurasi, keamanan, dan akuntabilitas.
          </LegalParagraph>
          <LegalCallout>
            Kebijakan ini berlaku untuk situs, dashboard pemilik usaha, portal
            kasir/dapur, halaman toko online merchant, dan formulir pendaftaran
            yang Kami sediakan. Layanan pihak ketiga yang Anda akses melalui tautan
            eksternal diatur oleh kebijakan privasi masing-masing.
          </LegalCallout>
        </>
      ),
    },
    {
      id: "data-yang-dikumpulkan",
      title: "Data Pribadi yang Kami Kumpulkan",
      content: (
        <>
          <LegalSubheading>a. Data akun pemilik usaha</LegalSubheading>
          <LegalParagraph>
            Nama lengkap pemilik, nama usaha, email, nomor WhatsApp, alamat dan
            kota usaha, jenis usaha, kata sandi (disimpan dalam bentuk hash), serta
            data peran dan cabang untuk setiap akun staf yang Anda buat.
          </LegalParagraph>

          <LegalSubheading>b. Data operasional & transaksi</LegalSubheading>
          <LegalParagraph>
            Data menu, harga, resep, stok bahan baku, pesanan, pembayaran, refund
            dan pembatalan, shift kasir, pengeluaran, laporan keuangan, serta
            riwayat aktivitas pengguna di dashboard (audit log).
          </LegalParagraph>

          <LegalSubheading>c. Data pelanggan merchant</LegalSubheading>
          <LegalParagraph>
            Nama, nomor WhatsApp, email, alamat pengiriman, dan catatan pesanan
            yang dimasukkan oleh merchant atau pelanggan saat memesan melalui toko
            online, termasuk data reservasi meja bila fitur tersebut digunakan.
          </LegalParagraph>

          <LegalSubheading>d. Data teknis & perangkat</LegalSubheading>
          <LegalParagraph>
            Alamat IP, jenis perangkat dan peramban, halaman yang diakses, waktu
            akses, serta cookie sesi yang diperlukan untuk menjaga autentikasi dan
            keamanan akun. Data ini dipakai secara agregat untuk keamanan dan
            perbaikan layanan.
          </LegalParagraph>
        </>
      ),
    },
    {
      id: "tujuan-pemrosesan",
      title: "Tujuan & Dasar Pemrosesan",
      content: (
        <>
          <LegalParagraph>
            Kami memproses data pribadi hanya untuk tujuan yang terbatas dan
            relevan, dengan dasar pemrosesan berupa pelaksanaan perjanjian layanan,
            kewajiban hukum, persetujuan Anda, dan/atau kepentingan sah yang wajar.
          </LegalParagraph>
          <LegalList
            items={[
              "Membuat dan mengelola akun toko, termasuk verifikasi email dan pemulihan akses.",
              "Menyediakan fitur operasional: kasir, pesanan, stok, laporan, toko online, reservasi, dan notifikasi WhatsApp.",
              "Memproses pembayaran langganan melalui payment gateway serta menerbitkan invoice dan bukti pembayaran.",
              "Mengirim informasi penting terkait layanan, perubahan kebijakan, tagihan, dan gangguan sistem.",
              "Menjaga keamanan platform, mendeteksi penyalahgunaan, serta memenuhi permintaan otoritas yang berwenang berdasarkan hukum.",
              "Menganalisis penggunaan secara agregat dan anonim untuk mengembangkan fitur dan meningkatkan kualitas layanan.",
            ]}
          />
          <LegalParagraph>
            Kami tidak menjual data pribadi Anda. Kami juga tidak mengirimkan
            promosi pihak ketiga kepada data pelanggan merchant tanpa dasar
            persetujuan yang sah.
          </LegalParagraph>
        </>
      ),
    },
    {
      id: "peran-pihak",
      title: "Peran Kami dan Peran Merchant",
      content: (
        <>
          <LegalParagraph>
            Untuk data akun pemilik usaha dan staf, Kami berperan sebagai
            pengendali data pribadi. Untuk data pelanggan yang dimasukkan merchant
            ke platform, merchant berperan sebagai pengendali data dan Kami
            berperan sebagai prosesor yang memproses data atas instruksi merchant.
          </LegalParagraph>
          <LegalList
            items={[
              "Merchant bertanggung jawab memastikan memiliki dasar hukum untuk mengumpulkan data pelanggannya dan memberikan informasi privasi kepada pelanggan tersebut.",
              "Kami memproses data pelanggan merchant hanya untuk menyediakan layanan (menyimpan pesanan, menampilkan riwayat, mengirim notifikasi terkait pesanan).",
              "Merchant dapat meminta ekspor, koreksi, atau penghapusan data pelanggannya sesuai fitur yang tersedia dan kebijakan internal merchant.",
            ]}
          />
        </>
      ),
    },
    {
      id: "pembagian-data",
      title: "Pembagian Data dengan Pihak Ketiga",
      content: (
        <>
          <LegalParagraph>
            Kami dapat membagikan data pribadi secara terbatas kepada pihak ketiga
            yang membantu penyediaan layanan, dengan kewajiban menjaga
            kerahasiaan dan hanya untuk tujuan yang telah ditentukan:
          </LegalParagraph>
          <LegalList
            items={[
              "Penyedia payment gateway berizin — untuk memproses pembayaran QRIS, Virtual Account, dan langganan, termasuk verifikasi status transaksi.",
              "Penyedia infrastruktur cloud, basis data, penyimpanan berkas, dan pengiriman email transaksional.",
              "Penyedia layanan pesan WhatsApp — untuk mengirim notifikasi pesanan, reservasi, dan kode verifikasi.",
              "Konsultan hukum, auditor, atau penasihat profesional yang terikat kewajiban kerahasiaan.",
              "Otoritas pemerintah atau penegak hukum, apabila diwajibkan oleh peraturan perundang-undangan yang berlaku.",
            ]}
          />
          <LegalParagraph>
            Pihak ketiga tersebut hanya menerima data yang diperlukan untuk
            menjalankan fungsinya dan dilarang menggunakan data untuk kepentingan
            lain. Apabila terjadi penggabungan, akuisisi, atau pengalihan usaha,
            data dapat dialihkan kepada penerus usaha dengan pemberitahuan kepada
            Anda.
          </LegalParagraph>
        </>
      ),
    },
    {
      id: "penyimpanan-retensi",
      title: "Penyimpanan, Lokasi & Retensi Data",
      content: (
        <>
          <LegalParagraph>
            Data disimpan pada pusat data penyedia infrastruktur cloud yang Kami
            gunakan, dengan lokasi yang diupayakan berada di wilayah hukum
            Indonesia atau negara yang memiliki tingkat pelindungan data yang
            setara. Setiap toko merchant memiliki ruang data yang terpisah secara
            logis sehingga data antar-merchant tidak dapat saling diakses.
          </LegalParagraph>
          <LegalList
            items={[
              "Data akun aktif disimpan selama akun masih digunakan dan langganan masih berjalan.",
              "Saat tenant ditutup, sesi dan kredensial staf dicabut, lalu nama, nomor telepon/WhatsApp, email, dan alamat pengiriman pelanggan dianonimkan. Tindakan ini dilakukan segera setelah penutupan yang sah, bukan menunggu 90 hari.",
              "Baris transaksi, total pesanan, snapshot HPP, pembayaran, dan catatan keuangan tetap disimpan karena diperlukan untuk integritas laporan, penyelesaian sengketa, serta kewajiban akuntansi/perpajakan. Baris tersebut tidak lagi memuat PII pelanggan setelah anonimisasi.",
              "Data akun/staf yang tidak lagi diperlukan untuk kewajiban hukum dapat diminta untuk dihapus melalui kanal bantuan resmi.",
              "Data cadangan (backup) mengikuti siklus retensi backup, memiliki checksum integritas, dan hanya diakses oleh personel yang berwenang.",
            ]}
          />
        </>
      ),
    },
    {
      id: "keamanan",
      title: "Keamanan Data",
      content: (
        <>
          <LegalParagraph>
            Kami menerapkan langkah teknis dan organisasi yang wajar untuk
            melindungi data pribadi dari akses tidak sah, perubahan, kebocoran, dan
            penghancuran, antara lain:
          </LegalParagraph>
          <LegalList
            items={[
              "Enkripsi data saat transit menggunakan HTTPS/TLS pada seluruh halaman dan API.",
              "Kata sandi disimpan dalam bentuk hash (algoritma bcrypt) dan tidak pernah ditampilkan kembali dalam bentuk asli.",
              "Kontrol akses berbasis peran (Pemilik Usaha, Kasir, Dapur, Co-Admin) dan isolasi data antar-toko pada setiap permintaan.",
              "Pencatatan audit log untuk aktivitas administratif tertentu serta pemantauan akses yang mencurigakan.",
              "Pembatasan akses data oleh karyawan Kami hanya untuk keperluan dukungan teknis yang sah dan tercatat.",
            ]}
          />
          <LegalParagraph>
            Meskipun demikian, tidak ada metode transmisi atau penyimpanan
            elektronik yang sepenuhnya bebas risiko. Anda tetap bertanggung jawab
            menjaga kerahasiaan kredensial akun dan perangkat yang digunakan untuk
            mengakses layanan.
          </LegalParagraph>
          <LegalCallout>
            Apabila terjadi kegagalan pelindungan data pribadi yang berisiko
            merugikan Anda, Kami akan memberitahukan secara tertulis paling lambat
            3x24 jam kepada Anda dan/atau otoritas pengawas sesuai ketentuan
            UU No. 27 Tahun 2022. Dugaan insiden dapat dilaporkan melalui email
            atau WhatsApp resmi di bagian <strong>Hubungi Kami</strong> dengan
            subjek &ldquo;Insiden Data Pribadi&rdquo;.
          </LegalCallout>
        </>
      ),
    },
    {
      id: "hak-anda",
      title: "Hak Anda sebagai Subjek Data",
      content: (
        <>
          <LegalParagraph>
            Sesuai peraturan pelindungan data pribadi, Anda berhak untuk:
          </LegalParagraph>
          <LegalList
            items={[
              "Meminta informasi tentang data pribadi yang Kami simpan dan tujuan pemrosesannya.",
              "Meminta salinan data (data portability) melalui fitur ekspor atau kanal bantuan resmi.",
              "Meminta pembaruan atau perbaikan data yang tidak akurat atau tidak lengkap.",
              "Meminta penghapusan data atau penutupan akun, dengan catatan kewajiban hukum tertentu dapat mengharuskan penyimpanan lebih lama.",
              "Menarik persetujuan atas pemrosesan yang didasarkan pada persetujuan, tanpa memengaruhi keabsahan pemrosesan sebelumnya.",
              "Mengajukan keberatan atas pemrosesan tertentu dan mengajukan keluhan kepada Kami atau kepada lembaga pengawas pelindungan data pribadi.",
            ]}
          />
          <LegalParagraph>
            Permintaan dapat disampaikan melalui email atau WhatsApp resmi dengan
            menyertakan identitas akun. Kami akan memverifikasi identitas dan
            menindaklanjuti permintaan paling lambat 14 hari kerja, kecuali
            diatur lain oleh hukum.
          </LegalParagraph>
          <LegalParagraph>
            Untuk data tenant, Pemilik Usaha dapat meminta ekspor JSON/CSV yang
            mencakup pelanggan, order, staf, dan audit log. Setiap ekspor dicatat
            dalam audit log dan hanya diberikan kepada Pemilik Usaha atau
            super-admin platform. Permintaan penutupan tenant diverifikasi
            terlebih dahulu; setelah disetujui, PII pelanggan dianonimkan dan
            data transaksi tetap dipertahankan sesuai batas pada bagian retensi.
          </LegalParagraph>
        </>
      ),
    },
    {
      id: "cookie",
      title: "Cookie & Teknologi Serupa",
      content: (
        <>
          <LegalParagraph>
            Kami menggunakan cookie yang diperlukan untuk menjaga sesi login,
            mengingat preferensi tampilan, dan melindungi formulir dari
            penyalahgunaan. Kami tidak menggunakan cookie iklan pihak ketiga untuk
            melacak Anda di luar layanan.
          </LegalParagraph>
          <LegalList
            items={[
              "Cookie sesi autentikasi bersifat esensial dan tidak dapat dinonaktifkan selama Anda menggunakan dashboard.",
              "Cookie preferensi (misalnya pilihan cabang atau tema) disimpan di peramban Anda dan dapat dihapus kapan saja.",
              "Menonaktifkan cookie melalui pengaturan peramban dapat membuat sebagian fitur tidak berfungsi sebagaimana mestinya.",
            ]}
          />
        </>
      ),
    },
    {
      id: "anak",
      title: "Anak di Bawah Umur",
      content: (
        <LegalParagraph>
          Layanan ini ditujukan untuk pelaku usaha dan staf yang telah dewasa
          menurut hukum Indonesia. Kami tidak dengan sengaja mengumpulkan data
          pribadi anak di bawah 18 tahun tanpa persetujuan orang tua atau wali.
          Apabila data tersebut diketahui telah Kami terima, Kami akan menghapusnya
          dalam waktu yang wajar.
        </LegalParagraph>
      ),
    },
    {
      id: "perubahan-kontak",
      title: "Perubahan Kebijakan & Kontak",
      content: (
        <>
          <LegalParagraph>
            Kebijakan ini dapat diperbarui seiring perubahan layanan, teknologi,
            atau peraturan. Versi terbaru selalu tersedia di halaman ini dengan
            tanggal pembaruan {LEGAL_LAST_UPDATED}. Perubahan material akan
            diberitahukan melalui email terdaftar atau pemberitahuan di dashboard
            sebelum berlaku.
          </LegalParagraph>
          <LegalParagraph>
            Pertanyaan, permintaan akses, atau keluhan terkait data pribadi dapat
            disampaikan kepada tim privasi {settings.appName} melalui email
            bantuan atau WhatsApp resmi yang tercantum di bagian Hubungi Kami,
            atau melalui surat ke alamat {BUSINESS_LEGAL_NAME}.
          </LegalParagraph>
        </>
      ),
    },
  ];

  return (
    <LegalArticle
      eyebrow="Privasi & Data"
      title="Kebijakan Privasi"
      intro={`Bagaimana ${settings.appName} mengelola data akun pemilik usaha, data transaksi operasional, dan data pelanggan merchant — serta cara Kami menjaga keamanannya.`}
      sections={sections}
      settings={settings}
      currentHref="/privacy"
    />
  );
}
