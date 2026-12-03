import { NextResponse } from "next/server";
import { requireRoles } from "@/lib/auth-helpers";
import { isSuperAdminEmail } from "@/lib/superadmin";
import { prisma } from "@/lib/prisma";
import { branchService } from "@/services/branch/branch.service";

/**
 * GET /api/auth/session
 *
 * Returns the authenticated restaurant user's public-safe profile for
 * role-aware UI (sidebar visibility, guards) plus branch context:
 *
 *   {
 *     success, data: {
 *       userId, restaurantId, role, email,
 *       name, avatarUrl,        // identitas kartu profil mini sidebar
 *       branchName,             // cabang penugasan utama (label "Kasir · …")
 *       branches: [...],        // branches the user may access
 *       branchId: string|null,  // active branch (validated server-side)
 *       branchScoped: boolean
 *     }
 *   }
 *
 * No secrets, no payment data. 401 when not authenticated; 403 when the
 * session role is not allowed.
 */
export async function GET() {
  try {
    // KITCHEN is included so the kitchen screen can resolve its own role for a
  // staff-only navigation (no owner menus).
  const ctx = await requireRoles(["ADMIN", "CASHIER", "KITCHEN"]);

    const [branchResult, account] = await Promise.all([
      branchService.listBranches(
        ctx.restaurantId,
        ctx.branchScoped ? ctx.branchIds : undefined
      ),
      // Hanya tiga kolom publik — tidak ada hash kata sandi di respons ini.
      prisma.user.findUnique({
        where: { id: ctx.userId },
        select: { name: true, avatarUrl: true },
      }),
    ]);

    // Cabang penugasan utama: konteks header (divalidasi guard) → penugasan
    // pertama → cabang pertama yang boleh diakses. Hanya label UI.
    const activeBranch =
      branchResult.items.find((branch) => branch.id === ctx.branchId) ??
      branchResult.items.find((branch) =>
        ctx.branchIds.includes(branch.id)
      ) ??
      branchResult.items[0] ??
      null;

    return NextResponse.json({
      success: true,
      data: {
        userId: ctx.userId,
        restaurantId: ctx.restaurantId,
        role: ctx.role,
        email: ctx.email,
        name: account?.name ?? null,
        avatarUrl: account?.avatarUrl ?? null,
        branchName: activeBranch?.name ?? null,
        // Navigation-only flag: the API guard (requireSuperAdmin) re-checks
        // the SUPERADMIN_EMAILS allow-list on every request.
        isSuperAdmin: isSuperAdminEmail(ctx.email),
        branches: branchResult.items,
        branchId: null,
        branchScoped: ctx.branchScoped,
      },
    });
  } catch {
    return NextResponse.json(
      { success: false, message: "Unauthorized" },
      { status: 401 }
    );
  }
}