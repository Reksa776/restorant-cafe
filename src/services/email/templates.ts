function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function rupiah(value: number): string {
  return `Rp${Number(value || 0).toLocaleString("id-ID")}`;
}

function layout(title: string, body: string): string {
  return `<!doctype html>
<html lang="id"><body style="margin:0;background:#f8fafc;font-family:Arial,Helvetica,sans-serif;color:#0f172a">
  <div style="max-width:560px;margin:24px auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
    <div style="background:#0f172a;color:#fff;padding:20px 24px">
      <strong style="font-size:18px">RestoPOS Cloud</strong>
    </div>
    <div style="padding:24px">
      <h1 style="font-size:20px;margin:0 0 12px">${escapeHtml(title)}</h1>
      ${body}
      <p style="margin-top:24px;font-size:12px;color:#64748b">
        Email ini dikirim otomatis. Jangan balas email ini.
      </p>
    </div>
  </div>
</body></html>`;
}

function button(label: string, url: string): string {
  return `<p style="margin:20px 0"><a href="${escapeHtml(url)}" style="display:inline-block;background:#0f172a;color:#fff;text-decoration:none;padding:11px 18px;border-radius:8px;font-weight:bold">${escapeHtml(label)}</a></p>
  <p style="font-size:12px;color:#64748b;word-break:break-all">${escapeHtml(url)}</p>`;
}

export function verificationEmail(input: {
  name: string;
  url: string;
  graceDays: number;
}): { subject: string; html: string; text: string } {
  const subject = "Verifikasi email akun RestoPOS Cloud Anda";
  return {
    subject,
    text: `Halo ${input.name}, verifikasi email Anda: ${input.url}. Link berlaku 24 jam. Anda tetap dapat memakai aplikasi selama ${input.graceDays} hari masa tenggang.`,
    html: layout(
      "Verifikasi email Anda",
      `<p>Halo <strong>${escapeHtml(input.name)}</strong>,</p>
       <p>Klik tombol di bawah untuk memverifikasi email akun pemilik usaha Anda. Link ini berlaku 24 jam dan hanya dapat dipakai sekali.</p>
       ${button("Verifikasi email", input.url)}
       <p style="font-size:13px;color:#475569">Anda tetap dapat masuk selama masa tenggang ${input.graceDays} hari, sehingga verifikasi tidak memutus operasional toko.</p>`
    ),
  };
}

export function passwordResetEmail(input: {
  name: string;
  url: string;
  expiresMinutes: number;
}): { subject: string; html: string; text: string } {
  const subject = "Atur ulang password RestoPOS Cloud";
  return {
    subject,
    text: `Halo ${input.name}, atur ulang password Anda: ${input.url}. Link berlaku ${input.expiresMinutes} menit dan hanya sekali pakai. Abaikan email ini jika Anda tidak meminta reset.`,
    html: layout(
      "Atur ulang password",
      `<p>Halo <strong>${escapeHtml(input.name)}</strong>,</p>
       <p>Kami menerima permintaan untuk mengatur ulang password akun Anda. Link berlaku ${input.expiresMinutes} menit dan hanya dapat dipakai sekali.</p>
       ${button("Atur ulang password", input.url)}
       <p style="font-size:13px;color:#475569">Jika Anda tidak meminta reset, abaikan email ini. Password lama tetap berlaku.</p>`
    ),
  };
}

export function billingReceiptEmail(input: {
  restaurantName: string;
  invoiceNumber: string;
  amount: number;
  targetPlanCode: string;
  billingCycle: string;
  paidAt: Date;
}): { subject: string; html: string; text: string } {
  const subject = `Kuitansi pembayaran ${input.invoiceNumber} — RestoPOS Cloud`;
  const paidAt = input.paidAt.toLocaleString("id-ID", {
    dateStyle: "medium",
    timeStyle: "short",
  });
  return {
    subject,
    text: `Terima kasih. Invoice ${input.invoiceNumber} sebesar ${rupiah(
      input.amount
    )} telah lunas pada ${paidAt}. Paket: ${input.targetPlanCode} (${input.billingCycle}).`,
    html: layout(
      "Pembayaran diterima",
      `<p>Terima kasih, <strong>${escapeHtml(input.restaurantName)}</strong>.</p>
       <table style="width:100%;border-collapse:collapse;font-size:14px">
         <tr><td style="padding:6px 0;color:#64748b">Invoice</td><td style="text-align:right;font-family:monospace">${escapeHtml(input.invoiceNumber)}</td></tr>
         <tr><td style="padding:6px 0;color:#64748b">Paket</td><td style="text-align:right">${escapeHtml(input.targetPlanCode)} · ${escapeHtml(input.billingCycle)}</td></tr>
         <tr><td style="padding:6px 0;color:#64748b">Nominal</td><td style="text-align:right;font-weight:bold">${rupiah(input.amount)}</td></tr>
         <tr><td style="padding:6px 0;color:#64748b">Dibayar</td><td style="text-align:right">${escapeHtml(paidAt)}</td></tr>
       </table>
       <p style="font-size:13px;color:#475569">Kuitansi ini sah sebagai bukti pembayaran langganan SaaS Anda.</p>`
    ),
  };
}

export function billingReminderEmail(input: {
  restaurantName: string;
  planName: string;
  periodEnd: Date;
  daysRemaining: number;
  billingUrl: string;
}): { subject: string; html: string; text: string } {
  const end = input.periodEnd.toLocaleDateString("id-ID", {
    dateStyle: "long",
  });
  const when =
    input.daysRemaining > 0
      ? `berakhir dalam ${input.daysRemaining} hari (${end})`
      : `telah berakhir pada ${end}`;
  const subject =
    input.daysRemaining > 0
      ? `Pengingat perpanjangan paket — ${input.daysRemaining} hari lagi`
      : "Masa langganan Anda telah berakhir";
  return {
    subject,
    text: `Halo ${input.restaurantName}, paket ${input.planName} ${when}. Perpanjang di ${input.billingUrl}. Data Anda tetap aman.`,
    html: layout(
      "Pengingat langganan",
      `<p>Halo <strong>${escapeHtml(input.restaurantName)}</strong>,</p>
       <p>Paket <strong>${escapeHtml(input.planName)}</strong> ${escapeHtml(when)}.</p>
       <p>Perpanjang sekarang agar operasional toko tidak dibatasi. Data transaksi, stok, dan laporan tetap aman meskipun paket berakhir.</p>
       ${button("Buka Paket & Tagihan", input.billingUrl)}`
    ),
  };
}
