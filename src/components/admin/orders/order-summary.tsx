"use client";

import { Clock, ChefHat, Package, CheckCircle } from "lucide-react";
import {
  StatCard,
  SummaryStatGrid,
  type StatTone,
} from "@/components/ui/saas-surface";

interface OrderSummaryProps {
  pending: number;
  processing: number;
  ready: number;
  todayTotal: number;
}

export function OrderSummary({
  pending,
  processing,
  ready,
  todayTotal,
}: OrderSummaryProps) {
  const items: Array<{
    label: string;
    value: number;
    icon: typeof Clock;
    tone: StatTone;
    hint: string;
  }> = [
    {
      label: "Menunggu Konfirmasi",
      value: pending,
      icon: Clock,
      tone: "amber",
      hint: "Pesanan baru yang perlu diterima",
    },
    {
      label: "Sedang Dibuat",
      value: processing,
      icon: ChefHat,
      tone: "violet",
      hint: "Sedang dikerjakan dapur",
    },
    {
      label: "Siap Disajikan",
      value: ready,
      icon: Package,
      tone: "sky",
      hint: "Sudah matang, siap diantar",
    },
    {
      label: "Pesanan Hari Ini",
      value: todayTotal,
      icon: CheckCircle,
      tone: "emerald",
      hint: "Total pesanan yang masuk hari ini",
    },
  ];

  return (
    <SummaryStatGrid>
      {items.map((item) => (
        <StatCard
          key={item.label}
          label={item.label}
          value={String(item.value)}
          hint={item.hint}
          icon={item.icon}
          tone={item.tone}
        />
      ))}
    </SummaryStatGrid>
  );
}
