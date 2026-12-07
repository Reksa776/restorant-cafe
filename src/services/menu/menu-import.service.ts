import { prisma } from "@/lib/prisma";
import { ValidationError } from "@/lib/errors";
import {
  parseMenuCsv,
  type MenuCsvIssue,
  type MenuCsvRow,
  type MenuImportMode,
} from "@/lib/menu-csv";
import {
  assertSubscriptionUsable,
  getOrCreateSubscription,
} from "@/services/billing/plan-guard.service";

// ============================================================
// MENU CSV IMPORT (tenant-scoped, atomic)
//
// Isolation rules:
//   - `restaurantId` ALWAYS comes from the authenticated session;
//   - every lookup/insert is filtered/created with that restaurantId;
//   - categories are matched/created only inside this tenant, so an import can
//     never attach a product to another merchant's category.
//
// All-or-nothing vs valid-only is an EXPLICIT caller choice:
//   ALL_OR_NOTHING — any invalid row (file syntax, duplicate, DB conflict)
//                    rejects the whole batch; nothing is written.
//   VALID_ONLY     — only rows that pass every check are written; the skipped
//                    rows are returned with their line numbers.
// There is no third "silently import half" mode.
// ============================================================

/** Safety cap so one request can never write an unbounded number of products. */
export const MAX_MENU_IMPORT_ROWS = 500;

export interface MenuImportResult {
  mode: MenuImportMode;
  imported: number;
  categoriesCreated: number;
  /** Rows that were rejected, with their original line numbers. */
  skipped: MenuCsvIssue[];
  totalRows: number;
}

function issueSummary(issues: MenuCsvIssue[]): string {
  const lines = issues.slice(0, 5).map((issue) => `baris ${issue.line}: ${issue.message}`);
  const more = issues.length > 5 ? ` (+${issues.length - 5} error lainnya)` : "";
  return `${issues.length} baris bermasalah — ${lines.join("; ")}${more}`;
}

export async function importMenuCsv(
  restaurantId: string,
  input: { csv: string; mode: MenuImportMode }
): Promise<MenuImportResult> {
  const parsed = parseMenuCsv(input.csv);

  if (parsed.rows.length > MAX_MENU_IMPORT_ROWS) {
    throw new ValidationError(
      `Maksimal ${MAX_MENU_IMPORT_ROWS} menu per import. File berisi ${parsed.rows.length} baris valid.`
    );
  }

  // Respect the existing plan guard: a lapsed/cancelled subscription cannot
  // perform a bulk catalog write (same guard used by branch/staff/order writes).
  const subscription = await getOrCreateSubscription(restaurantId);
  await assertSubscriptionUsable(subscription);

  return prisma.$transaction(
    async (tx) => {
      // Load the tenant's current catalog ONCE inside the transaction so the
      // duplicate checks and the writes see a consistent snapshot.
      const existingCategories = await tx.category.findMany({
        where: { restaurantId },
        select: { id: true, name: true, sortOrder: true },
      });
      const existingProducts = await tx.product.findMany({
        where: { restaurantId },
        select: { name: true, categoryId: true },
      });

      const categoryIdByName = new Map<string, string>();
      for (const category of existingCategories) {
        categoryIdByName.set(category.name.trim().toLowerCase(), category.id);
      }
      const productKeys = new Set(
        existingProducts.map(
          (product) => `${product.categoryId}|${product.name.trim().toLowerCase()}`
        )
      );

      const issues: MenuCsvIssue[] = [...parsed.issues];
      const candidates: MenuCsvRow[] = [];

      for (const row of parsed.rows) {
        const categoryKey = row.category.trim().toLowerCase();
        const categoryId = categoryIdByName.get(categoryKey);

        // A product can only duplicate an EXISTING category row. Rows that add
        // a new category are unique by definition (the parser already rejects
        // duplicate name+category pairs inside the file).
        if (categoryId) {
          const key = `${categoryId}|${row.name.trim().toLowerCase()}`;
          if (productKeys.has(key)) {
            issues.push({
              line: row.line,
              message: `Menu "${row.name}" sudah ada di kategori "${row.category}"`,
            });
            continue;
          }
          // Also block the same new product appearing twice in this batch via
          // an existing category (defence in depth; parser catches the shape).
          productKeys.add(key);
        }

        candidates.push(row);
      }

      if (candidates.length === 0) {
        throw new ValidationError(
          issues.length > 0
            ? `Tidak ada baris valid untuk diimpor. ${issueSummary(issues)}`
            : "Tidak ada baris menu untuk diimpor."
        );
      }

      if (input.mode === "ALL_OR_NOTHING" && issues.length > 0) {
        // Nothing has been written yet, so the transaction is a no-op rollback.
        throw new ValidationError(
          `Import dibatalkan karena ada baris bermasalah. ${issueSummary(issues)}`
        );
      }

      // Create only the categories actually referenced by rows being imported.
      let nextSortOrder =
        existingCategories.reduce((max, category) => Math.max(max, category.sortOrder), 0) + 1;
      let categoriesCreated = 0;
      for (const row of candidates) {
        const key = row.category.trim().toLowerCase();
        if (categoryIdByName.has(key)) continue;

        const created = await tx.category.create({
          data: {
            restaurantId,
            name: row.category.trim(),
            sortOrder: nextSortOrder,
          },
          select: { id: true },
        });
        nextSortOrder += 1;
        categoriesCreated += 1;
        categoryIdByName.set(key, created.id);
      }

      await tx.product.createMany({
        data: candidates.map((row) => ({
          restaurantId,
          categoryId: categoryIdByName.get(row.category.trim().toLowerCase()) as string,
          name: row.name.trim(),
          price: row.price,
          description: row.description ?? null,
          isActive: row.isActive,
          isAvailable: row.isAvailable,
        })),
      });

      return {
        mode: input.mode,
        imported: candidates.length,
        categoriesCreated,
        skipped: issues,
        totalRows: parsed.rows.length + parsed.issues.length,
      };
    },
    { timeout: 20_000 }
  );
}
