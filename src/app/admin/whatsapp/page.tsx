"use client";

import { useState, useEffect, useCallback } from "react";
import Image from "next/image";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { toast } from "sonner";
import {
  MessageSquare,
  Wifi,
  WifiOff,
  QrCode,
  Phone,
  RefreshCw,
  Loader2,
  CheckCircle,
  XCircle,
  AlertTriangle,
  Clock,
  Send,
} from "lucide-react";
import {
  whatsappService,
  type WhatsAppStatus,
  type ConnectionStatus,
} from "@/services/whatsapp.service";

// ============================================================
// Timing — live while pairing, calm once settled
// ============================================================

/** While connecting / waiting for a scan, follow the backend every 2 seconds. */
const LIVE_POLL_MS = 2_000;
/** Idle polling: cheap safety net when nothing is happening. */
const IDLE_POLL_MS = 10_000;

const LIVE_STATUSES: ConnectionStatus[] = [
  "CONNECTING",
  "QR_REQUIRED",
  "RECONNECTING",
];

// ============================================================
// Status Config
// ============================================================

const STATUS_CONFIG: Record<
  ConnectionStatus,
  {
    label: string;
    color: "default" | "secondary" | "destructive" | "outline";
    icon: typeof Wifi;
    description: string;
  }
> = {
  DISCONNECTED: {
    label: "Terputus",
    color: "secondary",
    icon: WifiOff,
    description: "WhatsApp toko ini belum terhubung.",
  },
  CONNECTING: {
    label: "Menghubungkan",
    color: "outline",
    icon: Loader2,
    description: "Sedang menyiapkan koneksi ke WhatsApp...",
  },
  QR_REQUIRED: {
    label: "Perlu QR",
    color: "default",
    icon: QrCode,
    description: "Pindai QR code dengan WhatsApp di HP Anda.",
  },
  CONNECTED: {
    label: "Terhubung",
    color: "default",
    icon: CheckCircle,
    description: "WhatsApp toko ini sudah terhubung dan siap mengirim pesan.",
  },
  RECONNECTING: {
    label: "Menghubungkan Ulang",
    color: "outline",
    icon: RefreshCw,
    description: "Sedang menyambungkan kembali koneksi WhatsApp...",
  },
  ERROR: {
    label: "Gagal",
    color: "destructive",
    icon: XCircle,
    description: "Terjadi masalah saat menghubungkan WhatsApp.",
  },
};

/** Pull the friendly API message out of an axios error without using `any`. */
function getErrorMessage(error: unknown, fallback: string): string {
  const apiMessage = (
    error as { response?: { data?: { message?: string } } } | undefined
  )?.response?.data?.message;
  if (typeof apiMessage === "string" && apiMessage.trim()) {
    return apiMessage;
  }
  return error instanceof Error ? error.message : fallback;
}

// ============================================================
// Main Page Component
// ============================================================

export default function WhatsAppPage() {
  const [status, setStatus] = useState<WhatsAppStatus | null>(null);
  const [qrCode, setQrCode] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [testPhone, setTestPhone] = useState("");
  const [isSendingTest, setIsSendingTest] = useState(false);

  // ============================================================
  // Fetch Status (status + QR arrive together, so one request is enough)
  // ============================================================

  const fetchStatus = useCallback(async (): Promise<WhatsAppStatus | null> => {
    try {
      const data = await whatsappService.getStatus();
      setStatus(data);
      setQrCode(data.qrCode ?? null);
      return data;
    } catch {
      // A transient network error must not wipe the QR currently on screen.
      return null;
    }
  }, []);

  // ============================================================
  // Connect / fresh QR
  // ============================================================

  const handleConnect = useCallback(
    async (resetSession = false) => {
      setIsConnecting(true);
      setQrCode(null);

      // Show the loading state immediately — the socket needs a moment before
      // the first QR event reaches the server.
      setStatus((previous) =>
        previous
          ? { ...previous, status: "CONNECTING", qrCode: null, lastError: null }
          : previous
      );

      try {
        const data = await whatsappService.connect(resetSession);
        setStatus(data);
        setQrCode(data.qrCode ?? null);
        toast.success(
          resetSession
            ? "QR code baru sedang dibuat. Mohon tunggu sebentar."
            : "Menghubungkan WhatsApp toko ini. QR code akan muncul sebentar lagi."
        );
      } catch (error: unknown) {
        toast.error(
          getErrorMessage(error, "Gagal menghubungkan WhatsApp toko ini.")
        );
        await fetchStatus();
      } finally {
        setIsConnecting(false);
      }
    },
    [fetchStatus]
  );

  // ============================================================
  // Disconnect
  // ============================================================

  const handleDisconnect = async () => {
    setIsDisconnecting(true);
    try {
      await whatsappService.disconnect();
      setQrCode(null);
      toast.success("WhatsApp toko ini berhasil diputuskan.");
      await fetchStatus();
    } catch (error: unknown) {
      toast.error(
        getErrorMessage(error, "Gagal memutuskan WhatsApp toko ini.")
      );
    } finally {
      setIsDisconnecting(false);
    }
  };

  // ============================================================
  // Reconnect (after ERROR)
  // ============================================================

  const handleReconnect = async () => {
    setIsReconnecting(true);
    setQrCode(null);
    try {
      await whatsappService.reconnect();
      toast.success("Menyambungkan ulang WhatsApp toko ini...");
      await fetchStatus();
    } catch (error: unknown) {
      toast.error(
        getErrorMessage(error, "Gagal menyambungkan ulang WhatsApp toko ini.")
      );
    } finally {
      setIsReconnecting(false);
    }
  };

  // ============================================================
  // Send Test Message
  // ============================================================

  const handleSendTest = async () => {
    const target = testPhone.trim();
    if (!target) {
      toast.error("Isi nomor WhatsApp tujuan terlebih dahulu.");
      return;
    }
    setIsSendingTest(true);
    try {
      await whatsappService.sendTest(target);
      toast.success("Pesan uji coba terkirim. Silakan cek WhatsApp tujuan.");
    } catch (error: unknown) {
      toast.error(
        getErrorMessage(error, "Gagal mengirim pesan uji coba.")
      );
    } finally {
      setIsSendingTest(false);
    }
  };

  // ============================================================
  // Refresh Status
  // ============================================================

  const handleRefresh = async () => {
    setIsLoading(true);
    await fetchStatus();
    setIsLoading(false);
  };

  // ============================================================
  // Initial load + adaptive polling
  // 2s while connecting/pairing, 10s once connected or idle.
  // ============================================================

  const isLive =
    status !== null && LIVE_STATUSES.includes(status.status);

  useEffect(() => {
    void fetchStatus().finally(() => setIsLoading(false));

    const interval = setInterval(
      () => {
        void fetchStatus();
      },
      isLive ? LIVE_POLL_MS : IDLE_POLL_MS
    );

    return () => clearInterval(interval);
  }, [isLive, fetchStatus]);

  // ============================================================
  // Render
  // ============================================================

  const statusConfig = status
    ? STATUS_CONFIG[status.status]
    : STATUS_CONFIG.DISCONNECTED;
  const StatusIcon = statusConfig.icon;
  const phoneNumber = status?.phoneNumber ?? status?.phone ?? null;
  const isPairing =
    status?.status === "CONNECTING" ||
    status?.status === "QR_REQUIRED" ||
    status?.status === "RECONNECTING";
  const showQr = isPairing && Boolean(qrCode);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-[28px] flex items-center gap-2">
            <MessageSquare className="h-8 w-8" />
            WhatsApp
          </h1>
          <p className="text-slate-500">
            Koneksi WhatsApp khusus untuk toko ini — nomor dan sesi Anda tidak
            dipakai bersama toko lain.
          </p>
        </div>
        <Button
          variant="outline"
          onClick={handleRefresh}
          disabled={isLoading}
          className="w-full sm:w-auto"
        >
          <RefreshCw
            className={`h-4 w-4 mr-2 ${isLoading ? "animate-spin" : ""}`}
          />
          Refresh
        </Button>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        {/* Connection Status Card */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <StatusIcon
                className={`h-5 w-5 ${
                  status?.status === "CONNECTING" ||
                  status?.status === "RECONNECTING"
                    ? "animate-spin"
                    : ""
                }`}
              />
              Status Koneksi
            </CardTitle>
            <CardDescription>Informasi koneksi WhatsApp</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Status Badge */}
            <div className="flex items-center gap-3">
              <span className="text-sm font-medium">Status:</span>
              <Badge variant={statusConfig.color}>
                {statusConfig.label}
              </Badge>
            </div>

            {/* Status Description */}
            <p className="text-sm text-slate-600">
              {statusConfig.description}
            </p>

            {/* Connected Phone */}
            {phoneNumber && (
              <div className="flex items-center gap-2 text-sm">
                <Phone className="h-4 w-4 text-slate-500" />
                <span className="font-medium">Nomor:</span>
                <span>{phoneNumber}</span>
              </div>
            )}

            {/* Last Error */}
            {status?.lastError && (
              <div className="flex items-start gap-2 rounded-md bg-red-50 p-3 text-sm text-red-700">
                <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                <span>{status.lastError}</span>
              </div>
            )}

            {/* Last Active */}
            {status?.updatedAt && (
              <div className="flex items-center gap-2 text-sm text-slate-500">
                <Clock className="h-4 w-4" />
                <span>
                  Terakhir diperbarui:{" "}
                  {new Date(status.updatedAt).toLocaleString("id-ID")}
                </span>
              </div>
            )}

            <Separator />

            {/* Action Buttons */}
            <div className="flex gap-2">
              {/* DISCONNECTED / ERROR — Show Connect/Reconnect */}
              {(status?.status === "DISCONNECTED" ||
                status?.status === "ERROR" ||
                status === null) && (
                <Button
                  onClick={
                    status?.status === "ERROR"
                      ? handleReconnect
                      : () => handleConnect(false)
                  }
                  disabled={isConnecting || isReconnecting}
                  className="flex-1"
                >
                  {isConnecting || isReconnecting ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <Wifi className="h-4 w-4 mr-2" />
                  )}
                  {status?.status === "ERROR"
                    ? "Hubungkan Ulang"
                    : isConnecting
                      ? "Menyiapkan QR..."
                      : "Hubungkan WhatsApp"}
                </Button>
              )}

              {/* CONNECTING / QR_REQUIRED / RECONNECTING — Show Cancel */}
              {isPairing && (
                <Button
                  variant="destructive"
                  onClick={handleDisconnect}
                  disabled={isDisconnecting}
                  className="flex-1"
                >
                  {isDisconnecting ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <WifiOff className="h-4 w-4 mr-2" />
                  )}
                  Batalkan
                </Button>
              )}

              {/* CONNECTED — Show Disconnect */}
              {status?.status === "CONNECTED" && (
                <Button
                  variant="destructive"
                  onClick={handleDisconnect}
                  disabled={isDisconnecting}
                  className="flex-1"
                >
                  {isDisconnecting ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <WifiOff className="h-4 w-4 mr-2" />
                  )}
                  Putuskan Koneksi
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        {/* QR Code Card */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <QrCode className="h-5 w-5" />
              QR Code
            </CardTitle>
            <CardDescription>
              Pindai QR code untuk menautkan WhatsApp toko ini
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col items-center justify-center min-h-[340px]">
            {showQr ? (
              <div className="w-full space-y-4">
                {/* QR Code Image */}
                <div className="mx-auto w-fit rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
                  <Image
                    src={qrCode as string}
                    alt="QR code WhatsApp toko ini"
                    width={320}
                    height={320}
                    unoptimized
                    priority
                    className="h-60 w-60 sm:h-72 sm:w-72 max-w-full"
                  />
                </div>

                <p className="mx-auto max-w-xs text-center text-sm leading-relaxed text-slate-600">
                  Buka WhatsApp di HP Anda →{" "}
                  <span className="font-medium">Perangkat Tertaut</span> →{" "}
                  <span className="font-medium">Tautkan Perangkat</span> →
                  arahkan kamera ke kode QR ini.
                </p>

                <p className="text-center text-xs text-slate-400">
                  QR code berganti otomatis. Bila kedaluwarsa, klik Buat QR
                  Baru.
                </p>

                {/* QR Actions */}
                <div className="flex flex-wrap gap-2 justify-center">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleConnect(true)}
                    disabled={isConnecting}
                  >
                    <RefreshCw
                      className={`h-4 w-4 mr-2 ${isConnecting ? "animate-spin" : ""}`}
                    />
                    Buat QR Baru
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={handleDisconnect}
                    disabled={isDisconnecting}
                  >
                    <XCircle className="h-4 w-4 mr-2" />
                    Batalkan
                  </Button>
                </div>
              </div>
            ) : isPairing ? (
              <div className="text-center space-y-3">
                <Loader2 className="h-16 w-16 text-blue-500 mx-auto animate-spin" />
                <p className="text-lg font-medium text-blue-700">
                  {status?.status === "RECONNECTING"
                    ? "Menyambungkan kembali..."
                    : "Menyiapkan QR code..."}
                </p>
                <p className="text-sm text-slate-600">
                  Halaman ini menyegarkan sendiri setiap 2 detik. QR code akan
                  muncul di sini.
                </p>
              </div>
            ) : status?.status === "CONNECTED" ? (
              <div className="text-center space-y-3">
                <CheckCircle className="h-16 w-16 text-green-500 mx-auto" />
                <p className="text-lg font-medium text-green-700">
                  WhatsApp Terhubung
                </p>
                {phoneNumber && (
                  <p className="text-sm text-slate-600">
                    Nomor: <span className="font-medium">{phoneNumber}</span>
                  </p>
                )}
                <p className="mx-auto max-w-xs text-sm text-slate-500">
                  Notifikasi struk, reservasi, dan status pesanan akan dikirim
                  dari nomor ini.
                </p>
              </div>
            ) : status?.status === "ERROR" ? (
              <div className="text-center space-y-3">
                <XCircle className="h-16 w-16 text-red-500 mx-auto" />
                <p className="text-lg font-medium text-red-700">
                  Koneksi Gagal
                </p>
                <p className="mx-auto max-w-xs text-sm text-slate-600">
                  {status.lastError ||
                    "Terjadi kesalahan saat menghubungkan WhatsApp."}
                </p>
                <Button onClick={handleReconnect} disabled={isReconnecting}>
                  {isReconnecting ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <RefreshCw className="h-4 w-4 mr-2" />
                  )}
                  Hubungkan Ulang
                </Button>
              </div>
            ) : (
              <div className="text-center space-y-3">
                <WifiOff className="h-16 w-16 text-slate-400 mx-auto" />
                <p className="text-lg font-medium text-slate-700">
                  Belum Terhubung
                </p>
                <p className="mx-auto max-w-xs text-sm text-slate-600">
                  Klik &quot;Hubungkan WhatsApp&quot; untuk menampilkan QR code,
                  lalu pindai dengan HP Anda.
                </p>
                <Button onClick={() => handleConnect(false)} disabled={isConnecting}>
                  {isConnecting ? (
                    <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  ) : (
                    <QrCode className="h-4 w-4 mr-2" />
                  )}
                  Tampilkan QR Code
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Test Message */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Send className="h-5 w-5" />
            Kirim Pesan Uji Coba
          </CardTitle>
          <CardDescription>
            Pastikan notifikasi otomatis (struk, reservasi, status pesanan)
            benar-benar sampai ke pelanggan. Pesan dikirim dari nomor WhatsApp
            toko ini.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {status?.status === "CONNECTED" ? (
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
              <div className="flex-1 space-y-1.5">
                <Label htmlFor="whatsapp-test-phone">Nomor tujuan</Label>
                <Input
                  id="whatsapp-test-phone"
                  type="tel"
                  inputMode="tel"
                  value={testPhone}
                  onChange={(e) => setTestPhone(e.target.value)}
                  placeholder="081234567890"
                />
                <p className="text-xs text-slate-500">
                  Boleh nomor Anda sendiri. Gunakan format 08… atau 62…
                </p>
              </div>
              <Button
                onClick={handleSendTest}
                disabled={isSendingTest || !testPhone.trim()}
              >
                {isSendingTest ? (
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                ) : (
                  <Send className="h-4 w-4 mr-2" />
                )}
                Kirim Pesan Uji Coba
              </Button>
            </div>
          ) : (
            <p className="text-sm text-slate-600">
              Hubungkan WhatsApp toko ini terlebih dahulu, lalu tombol uji coba
              akan aktif.
            </p>
          )}
        </CardContent>
      </Card>

      {/* Queue Stats */}
      {status?.queue && (
        <Card>
          <CardHeader>
            <CardTitle>Status Antrean</CardTitle>
            <CardDescription>Status antrian pesan WhatsApp</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
              <div className="text-center">
                <p className="text-2xl font-bold">{status.queue.waiting}</p>
                <p className="text-sm text-slate-500">Menunggu</p>
              </div>
              <div className="text-center">
                <p className="text-2xl font-bold">{status.queue.active}</p>
                <p className="text-sm text-slate-500">Aktif</p>
              </div>
              <div className="text-center">
                <p className="text-2xl font-bold text-green-600">
                  {status.queue.completed}
                </p>
                <p className="text-sm text-slate-500">Selesai</p>
              </div>
              <div className="text-center">
                <p className="text-2xl font-bold text-red-600">
                  {status.queue.failed}
                </p>
                <p className="text-sm text-slate-500">Gagal</p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
