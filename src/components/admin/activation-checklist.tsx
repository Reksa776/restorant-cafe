"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useUserRole } from "@/hooks/use-user-role";
import { cn } from "@/lib/utils";
import api from "@/lib/axios";
import { toast } from "sonner";
import {
  ArrowRight,
  CheckCircle2,
  Circle,
  Loader2,
  Sparkles,
  X,
} from "lucide-react";

// ============================================================
// ACTIVATION CHECKLIST (owner dashboard)
//
// Progress comes from /api/admin/onboarding, which counts real tenant rows.
// The card hides itself automatically when every step is complete, and the
// close button persists a per-tenant dismissal in the database.
// ============================================================

interface ActivationStep {
  key: string;
  title: string;
  description: string;
  href: string;
  done: boolean;
  count: number;
}

interface ActivationChecklistData {
  dismissed: boolean;
  completed: boolean;
  completedCount: number;
  totalCount: number;
  steps: ActivationStep[];
}

export function ActivationChecklist() {
  const { role } = useUserRole();
  const [data, setData] = useState<ActivationChecklistData | null>(null);
  const [isDismissing, setIsDismissing] = useState(false);

  useEffect(() => {
    if (role !== "ADMIN") return;
    let alive = true;
    (async () => {
      try {
        const response = await api.get("/admin/onboarding");
        if (alive) setData(response.data?.data ?? null);
      } catch {
        // Non-blocking: a checklist failure must never break the dashboard.
        if (alive) setData(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [role]);

  if (role !== "ADMIN" || !data || data.dismissed || data.completed) {
    return null;
  }

  const dismiss = async () => {
    setIsDismissing(true);
    try {
      await api.post("/admin/onboarding");
      setData((prev) => (prev ? { ...prev, dismissed: true } : prev));
    } catch {
      toast.error("Gagal menyembunyikan checklist");
    } finally {
      setIsDismissing(false);
    }
  };

  const progress = Math.round((data.completedCount / data.totalCount) * 100);

  return (
    <Card className="border-[#E6DFD3] bg-gradient-to-br from-[#FFFDF9] to-[#F8F1E6]">
      <CardHeader className="gap-3">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <CardTitle className="flex flex-wrap items-center gap-2 text-base">
              <Sparkles className="h-4 w-4 text-[#B08D57]" />
              Aktifkan kafe Anda
              <Badge variant="outline" className="text-[10px]">
                {data.completedCount}/{data.totalCount} selesai
              </Badge>
            </CardTitle>
            <p className="mt-1 text-xs leading-relaxed text-slate-500">
              Empat langkah singkat agar dashboard tidak kosong dan pelanggan
              bisa langsung memesan.
            </p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 text-slate-400 hover:text-slate-700"
            onClick={dismiss}
            disabled={isDismissing}
            aria-label="Sembunyikan checklist aktivasi"
          >
            {isDismissing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <X className="h-4 w-4" />
            )}
          </Button>
        </div>
        <div className="h-2 w-full overflow-hidden rounded-full bg-[#EFE8DC]">
          <div
            className="h-full rounded-full bg-[#B08D57] transition-[width] duration-500"
            style={{ width: `${progress}%` }}
          />
        </div>
      </CardHeader>
      <CardContent>
        <ul className="grid gap-2 sm:grid-cols-2">
          {data.steps.map((step) => (
            <li
              key={step.key}
              className={cn(
                "flex flex-col gap-2 rounded-lg border p-3 sm:flex-row sm:items-start sm:justify-between",
                step.done
                  ? "border-emerald-200 bg-emerald-50/50"
                  : "border-slate-200 bg-white"
              )}
            >
              <div className="flex min-w-0 items-start gap-2">
                {step.done ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                ) : (
                  <Circle className="mt-0.5 h-4 w-4 shrink-0 text-slate-300" />
                )}
                <div className="min-w-0">
                  <p
                    className={cn(
                      "text-sm font-medium",
                      step.done && "text-slate-500 line-through"
                    )}
                  >
                    {step.title}
                  </p>
                  <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">
                    {step.description}
                  </p>
                </div>
              </div>
              <Link
                href={step.href}
                className={cn(
                  buttonVariants({
                    variant: step.done ? "outline" : "default",
                    size: "sm",
                  }),
                  "shrink-0"
                )}
              >
                {step.done ? "Lihat" : "Lakukan"}
                <ArrowRight className="ml-1 h-3.5 w-3.5" />
              </Link>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
