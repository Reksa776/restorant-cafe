import { prisma } from "@/lib/prisma";
import { NotFoundError } from "@/lib/errors";

// ============================================================
// ONBOARDING / ACTIVATION CHECKLIST
//
// Progress is computed from REAL tenant rows every time it is read — never
// from localStorage or a client counter. The only persisted UI state is the
// per-tenant dismissal timestamp on Restaurant.
// ============================================================

export type ActivationStepKey = "menu" | "table" | "openingHours" | "firstOrder";

export interface ActivationStep {
  key: ActivationStepKey;
  title: string;
  description: string;
  /** Direct link to the page where the owner completes this step. */
  href: string;
  done: boolean;
  /** Current real count backing the step (menu/table/order rows). */
  count: number;
}

export interface ActivationChecklist {
  dismissed: boolean;
  completed: boolean;
  completedCount: number;
  totalCount: number;
  steps: ActivationStep[];
}

export async function getActivationChecklist(
  restaurantId: string
): Promise<ActivationChecklist> {
  const restaurant = await prisma.restaurant.findUnique({
    where: { id: restaurantId },
    select: { openingHours: true, onboardingDismissedAt: true },
  });

  if (!restaurant) {
    throw new NotFoundError("Restoran tidak ditemukan");
  }

  const [menuCount, tableCount, firstOrderCount] = await prisma.$transaction([
    prisma.product.count({ where: { restaurantId, isActive: true } }),
    prisma.table.count({ where: { restaurantId, isActive: true } }),
    prisma.order.count({
      where: {
        restaurantId,
        status: { in: ["CONFIRMED", "COMPLETED"] },
      },
    }),
  ]);

  const openingHours = restaurant.openingHours?.trim() ?? "";

  const steps: ActivationStep[] = [
    {
      key: "menu",
      title: "Tambahkan menu pertama",
      description:
        "Minimal satu menu aktif agar pelanggan punya sesuatu untuk dipesan.",
      href: "/admin/menu",
      done: menuCount >= 1,
      count: menuCount,
    },
    {
      key: "table",
      title: "Buat meja & QR",
      description:
        "Minimal satu meja agar tamu bisa memesan langsung dari meja lewat QR.",
      href: "/admin/tables",
      done: tableCount >= 1,
      count: tableCount,
    },
    {
      key: "openingHours",
      title: "Isi jam buka",
      description:
        "Jam operasional membantu pelanggan tahu kapan kafe Anda menerima pesanan.",
      href: "/admin/settings",
      done: openingHours.length > 0,
      count: openingHours.length > 0 ? 1 : 0,
    },
    {
      key: "firstOrder",
      title: "Selesaikan pesanan pertama",
      description:
        "Buat satu pesanan lalu konfirmasi atau selesaikan untuk mencoba alur kasir.",
      href: "/admin/orders/new",
      done: firstOrderCount >= 1,
      count: firstOrderCount,
    },
  ];

  const completedCount = steps.filter((step) => step.done).length;

  return {
    dismissed: restaurant.onboardingDismissedAt !== null,
    completed: completedCount === steps.length,
    completedCount,
    totalCount: steps.length,
    steps,
  };
}

/** Persist the dismissal for THIS tenant (ownership enforced by the caller). */
export async function dismissActivationChecklist(
  restaurantId: string
): Promise<void> {
  await prisma.restaurant.update({
    where: { id: restaurantId },
    data: { onboardingDismissedAt: new Date() },
    select: { id: true },
  });
}
