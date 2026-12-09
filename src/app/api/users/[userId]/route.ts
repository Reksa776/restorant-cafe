import { NextRequest } from "next/server";
import { z } from "zod";
import { successResponse, errorResponse } from "@/lib/api-response";
import { AppError, ValidationError } from "@/lib/errors";
import { assertBranchInScope, requireAdmin } from "@/lib/auth-helpers";
import { userService } from "@/services/user/user.service";

type Params = { params: Promise<{ userId: string }> };

// ============================================================
// PATCH /api/users/[userId]
//
// Edit a staff account (name/email/role/branch/active) and optionally reset
// its password. ADMIN only.
//
// Tenant isolation lives on the SERVER: `requireAdmin()` reads restaurantId
// from the session's DB row and the service always filters the target by it —
// a `restaurantId` in the body is impossible to use. The branch id, when
// supplied, is validated against the actor's tenant by `assertBranchInScope`.
//
// `role` is intentionally a free string here so that an attempt to grant
// SUPER_ADMIN is answered with 403 by the service (not a generic 400).
// `newPassword` is optional: absent/"" = leave the current hash untouched.
// ============================================================

const UpdateStaffUserSchema = z.object({
  name: z.string().trim().min(2, "Nama minimal 2 karakter").max(80, "Nama maksimal 80 karakter").optional(),
  email: z
    .string()
    .trim()
    .email("Email tidak valid")
    .max(190, "Email maksimal 190 karakter")
    .optional(),
  role: z.string().optional(),
  isActive: z.boolean().optional(),
  branchId: z.union([z.string(), z.null()]).optional(),
  newPassword: z.union([z.string(), z.null()]).optional(),
});

export async function PATCH(request: NextRequest, { params }: Params) {
  try {
    const ctx = await requireAdmin();
    const { userId } = await params;

    const body = (await request.json().catch(() => null)) as unknown;
    if (!body || typeof body !== "object") {
      throw new ValidationError("Body tidak valid");
    }

    const parsed = UpdateStaffUserSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError(
        parsed.error.issues[0]?.message ?? "Data tidak valid"
      );
    }

    // A branch id from the client must belong to THIS tenant (and, for a
    // branch-scoped actor, to their assignments).
    if (typeof parsed.data.branchId === "string" && parsed.data.branchId.trim()) {
      await assertBranchInScope(ctx, parsed.data.branchId.trim());
    }

    const user = await userService.updateStaffUser({
      restaurantId: ctx.restaurantId,
      adminId: ctx.userId,
      userId,
      name: parsed.data.name,
      email: parsed.data.email,
      role: parsed.data.role,
      isActive: parsed.data.isActive,
      branchId: parsed.data.branchId,
      newPassword: parsed.data.newPassword,
    });

    return successResponse(user, "Data pengguna diperbarui");
  } catch (error) {
    if (error instanceof AppError) {
      return errorResponse(error.message, error.code, error.statusCode);
    }
    console.error("Error updating user:", error);
    return errorResponse("Gagal memperbarui pengguna", "INTERNAL_ERROR", 500);
  }
}
