"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  customerService,
  type Customer,
} from "@/services/customer.service";
import {
  Search,
  Users,
  ShoppingCart,
  Wallet,
  UserRound,
  ArrowRight,
} from "lucide-react";
import { toast } from "sonner";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useBranchContext } from "@/hooks/use-branch-context";
import { useRealtimeListener } from "@/components/admin/realtime-provider";
import { REALTIME_EVENT_TYPES } from "@/lib/realtime/types";
import {
  EmptyStateCard,
  FilterToolbar,
  PageHeader,
  PageStack,
  SectionCard,
  StatCard,
  SummaryStatGrid,
  formatRupiah,
  formatTanggal,
} from "@/components/ui/saas-surface";

export default function CustomersPage() {
  const { isLoading: branchCtxLoading } = useBranchContext();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [search, setSearch] = useState("");

  // Teks pencarian terbaru, dibaca loader yang identitasnya stabil.
  const searchRef = useRef(search);
  useEffect(() => {
    searchRef.current = search;
  }, [search]);

  const loadCustomers = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const result = await customerService.getCustomers({
        search: searchRef.current || undefined,
      });
      setCustomers(result.items);
    } catch (error) {
      console.error("Failed to load customers:", error);
      toast.error("Gagal memuat data pelanggan");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    // Tunggu cabang aktif divalidasi agar tidak mengirim cabang lama.
    if (branchCtxLoading) return;
    loadCustomers();
  }, [branchCtxLoading, loadCustomers]);

  // Pelanggan baru dari QR meja langsung tampil tanpa muat ulang.
  useRealtimeListener(
    [
      REALTIME_EVENT_TYPES.CUSTOMER_CREATED,
      REALTIME_EVENT_TYPES.CUSTOMER_UPDATED,
      REALTIME_EVENT_TYPES.OFFLINE_POLL,
    ],
    () => {
      if (!isLoading) loadCustomers(true);
    }
  );

  const handleSearch = () => {
    loadCustomers();
  };

  const totalOrders = customers.reduce(
    (sum, customer) => sum + Number(customer.orderCount || 0),
    0
  );
  const totalSpent = customers.reduce(
    (sum, customer) => sum + Number(customer.totalSpent || 0),
    0
  );

  return (
    <PageStack>
      <PageHeader
        eyebrow="Operasional Harian"
        title="Pelanggan"
        description="Kenali pelanggan setia Anda: siapa yang sering datang dan berapa total belanjanya."
      />

      <SummaryStatGrid columns={3}>
        <StatCard
          label="Pelanggan Terdaftar"
          value={String(customers.length)}
          hint="Tamu yang pernah bertransaksi di toko"
          icon={Users}
          tone="indigo"
        />
        <StatCard
          label="Total Pesanan"
          value={String(totalOrders)}
          hint="Dari seluruh pelanggan yang tampil"
          icon={ShoppingCart}
          tone="emerald"
        />
        <StatCard
          label="Total Belanja"
          value={formatRupiah(totalSpent)}
          hint="Akumulasi belanja pelanggan"
          icon={Wallet}
          tone="amber"
        />
      </SummaryStatGrid>

      <FilterToolbar
        trailing={
          <Button onClick={handleSearch} className="w-full sm:w-auto">
            <Search className="mr-1.5 h-4 w-4" />
            Cari
          </Button>
        }
      >
        <div className="relative min-w-0 flex-1">
          <Search className="absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <Input
            placeholder="Cari nama atau nomor WhatsApp pelanggan…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            onKeyDown={(event) => event.key === "Enter" && handleSearch()}
            className="pl-10"
          />
        </div>
      </FilterToolbar>

      <SectionCard
        title="Daftar Pelanggan"
        description="Diurutkan dari pelanggan yang paling baru bertransaksi."
        padded={false}
      >
        {isLoading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 4 }).map((_, index) => (
              <div
                key={index}
                className="h-14 animate-pulse rounded-xl bg-slate-100"
              />
            ))}
          </div>
        ) : customers.length === 0 ? (
          <div className="p-5">
            <EmptyStateCard
              icon={UserRound}
              title={
                search.trim()
                  ? "Pelanggan tidak ditemukan"
                  : "Belum ada pelanggan"
              }
              description={
                search.trim()
                  ? "Coba cari dengan nama lain atau nomor WhatsApp yang berbeda."
                  : "Data pelanggan akan terisi otomatis saat ada pesanan masuk dari kasir maupun QR meja."
              }
              className="border-0 bg-transparent"
            />
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {customers.map((customer) => (
              <li
                key={customer.id}
                className="flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-slate-50/60 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-emerald-50 text-emerald-600">
                    <UserRound className="h-5 w-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-900">
                      {customer.name || "Tamu Tanpa Nama"}
                    </p>
                    <p className="truncate text-xs text-slate-500">
                      {customer.phone || "Nomor WhatsApp belum ada"}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-3 text-xs sm:flex sm:items-center sm:gap-6">
                  <div>
                    <p className="text-slate-400">Pesanan</p>
                    <p className="font-semibold text-slate-900 tabular-nums">
                      {customer.orderCount || 0}×
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-400">Total Belanja</p>
                    <p className="font-semibold text-slate-900 tabular-nums">
                      {formatRupiah(customer.totalSpent)}
                    </p>
                  </div>
                  <div>
                    <p className="text-slate-400">Terakhir Datang</p>
                    <p className="font-medium text-slate-600">
                      {customer.lastOrderAt
                        ? formatTanggal(customer.lastOrderAt)
                        : "Belum pernah"}
                    </p>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </SectionCard>

      {!isLoading && customers.length > 0 ? (
        <p className="flex items-center justify-center gap-1.5 text-xs text-slate-400">
          <ArrowRight className="h-3.5 w-3.5" />
          Menampilkan {customers.length} pelanggan terdaftar
        </p>
      ) : null}
    </PageStack>
  );
}
