import "dotenv/config";
import { createInterface } from "node:readline/promises";
import { PrismaClient } from "@prisma/client";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import bcrypt from "bcryptjs";
import { parseDatabaseUrl } from "../src/lib/database-url";

// ============================================================
// DATABASE SEED — `npm run db:seed`
//
// 1. Platform owner (SUPER_ADMIN, restaurantId = null) — created or refreshed
//    interactively, or non-interactively when BOTH SUPERADMIN_EMAIL and
//    SUPERADMIN_PASSWORD are set in the environment.
// 2. DEMO tenant (`demo-resto`) + its staff — still seeded / skipped exactly
//    as before.
//
// WARNING: this seed also writes the demo tenant. On a production database,
// set the Superadmin variables and delete the demo seed section if the demo
// data must not exist there.
// ============================================================

// Parse DATABASE_URL — credentials are percent-decoded exactly once (F-2).
//
// FAIL-CLOSED: there is deliberately NO fallback to a localhost database. A
// silent fallback would "successfully" seed a different MySQL server than the
// one the app uses, printing success while `/admin` still reports the account
// as missing.
const url = process.env.DATABASE_URL;
if (!url) {
  console.error("❌ DATABASE_URL is not set — refusing to seed an unknown database.");
  console.error("   Export the production URL (or run from the app directory whose .env holds it).");
  process.exit(1);
}
const { host, port, user, password, database } = parseDatabaseUrl(url);
console.log(`🔌 Target database: ${host}:${port}/${database}`);
const adapter = new PrismaMariaDb({
  host,
  port,
  user,
  password,
  database,
  connectionLimit: 5,
});

const prisma = new PrismaClient({ adapter });

const DEFAULT_SUPERADMIN_NAME = "Super Admin";
const MIN_PASSWORD_LENGTH = 8;
const BCRYPT_ROUNDS = 12;

type SuperAdminInput = {
  name: string;
  email: string;
  password: string;
};

/**
 * Resolve the Superadmin credentials.
 *
 * Hybrid mode:
 * - both SUPERADMIN_EMAIL and SUPERADMIN_PASSWORD set → no prompt
 * - otherwise → prompt for the missing values with node:readline/promises
 */
async function resolveSuperAdminInput(): Promise<SuperAdminInput> {
  const envEmail = (process.env.SUPERADMIN_EMAIL ?? "").trim().toLowerCase();
  const envPassword = process.env.SUPERADMIN_PASSWORD ?? "";
  const envName = (process.env.SUPERADMIN_NAME ?? "").trim();

  if (envEmail && envPassword) {
    if (envPassword.length < MIN_PASSWORD_LENGTH) {
      throw new Error(
        `SUPERADMIN_PASSWORD terlalu pendek (${envPassword.length} karakter). Minimal ${MIN_PASSWORD_LENGTH} karakter.`
      );
    }
    console.log(
      "ℹ️  SUPERADMIN_EMAIL & SUPERADMIN_PASSWORD terdeteksi — melewati prompt interaktif."
    );
    return {
      name: envName || DEFAULT_SUPERADMIN_NAME,
      email: envEmail,
      password: envPassword,
    };
  }

  // A piped/redirected stdin (CI, docker run) closes on EOF without ever
  // resolving the prompt, which would let Node exit 0 having seeded nothing.
  // Fail closed instead and point at the non-interactive variables.
  if (!process.stdin.isTTY) {
    throw new Error(
      "Mode interaktif membutuhkan terminal (TTY). Set SUPERADMIN_EMAIL dan SUPERADMIN_PASSWORD untuk mode non-interaktif."
    );
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log("\n👤 Akun Superadmin (platform owner, restaurantId = null)");
    console.log("   Tekan Enter untuk memakai nilai default di dalam [kurung].\n");

    const nameAnswer = (
      await rl.question(`Nama Superadmin [${envName || DEFAULT_SUPERADMIN_NAME}]: `)
    ).trim();
    const name = nameAnswer || envName || DEFAULT_SUPERADMIN_NAME;

    let email = "";
    while (!email) {
      const suffix = envEmail ? ` [${envEmail}]` : "";
      const answer = (
        await rl.question(`Email Superadmin (wajib)${suffix}: `)
      )
        .trim()
        .toLowerCase();
      email = answer || envEmail;
      if (!email) console.log(`⚠️  Email wajib diisi.`);
    }

    let plainPassword = envPassword.length >= MIN_PASSWORD_LENGTH ? envPassword : "";
    if (envPassword && !plainPassword) {
      console.log(
        `⚠️  SUPERADMIN_PASSWORD kurang dari ${MIN_PASSWORD_LENGTH} karakter — silakan masukkan password baru.`
      );
    }
    while (plainPassword.length < MIN_PASSWORD_LENGTH) {
      if (plainPassword) {
        console.log(`⚠️  Password minimal ${MIN_PASSWORD_LENGTH} karakter.`);
      }
      plainPassword = await rl.question(
        `Password Superadmin (wajib, min. ${MIN_PASSWORD_LENGTH} karakter): `
      );
    }

    return { name, email, password: plainPassword };
  } finally {
    rl.close();
  }
}

/** Create or refresh the platform owner account. */
async function seedSuperAdmin(): Promise<void> {
  const input = await resolveSuperAdminInput();

  // Safety: never convert an existing owner/staff account into the platform
  // owner. The upsert below always sets `restaurantId: null`, so taking over
  // an ADMIN row would silently unbind that owner from their tenant — the
  // account would then vanish from the tenant's user list (`/admin/staff`)
  // and the owner could no longer sign in to the store portal.
  const existing = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true, role: true, restaurantId: true },
  });
  if (existing && existing.role !== "SUPER_ADMIN") {
    throw new Error(
      [
        `Email ${input.email} sudah dipakai akun ${existing.role}` +
          ` (restaurantId: ${existing.restaurantId ?? "-"}).`,
        "Pembuatan Superadmin dibatalkan agar akun Owner/staf tidak berubah",
        "menjadi SUPER_ADMIN dan terlepas dari tokonya.",
        "Gunakan email Superadmin lain.",
      ].join(" ")
    );
  }

  const passwordHash = await bcrypt.hash(input.password, BCRYPT_ROUNDS);

  const admin = await prisma.user.upsert({
    where: { email: input.email },
    create: {
      email: input.email,
      name: input.name,
      password: passwordHash,
      role: "SUPER_ADMIN",
      restaurantId: null,
      isActive: true,
    },
    update: {
      name: input.name,
      password: passwordHash,
      role: "SUPER_ADMIN",
      restaurantId: null,
      isActive: true,
    },
    select: { id: true, email: true, name: true, role: true },
  });

  console.log(
    `\n${existing ? "♻️  Akun Superadmin diperbarui" : "✅ Akun Superadmin dibuat"}`
  );
  console.log(`   ID    : ${admin.id}`);
  console.log(`   Nama  : ${admin.name}`);
  console.log(`   Email : ${admin.email}`);
  console.log(`   Peran : ${admin.role}`);
  console.log(`   Masuk : /login → otomatis diarahkan ke /super-admin`);
}

/** Demo tenant seed (unchanged behaviour). */
async function seedDemoTenant(): Promise<void> {
  console.log("\n🌱 Seeding tenant demo...");

  // Idempotency guard. `npm run db:seed` / `prisma db seed` is routinely run
  // twice (or after a restore); re-creating the demo tenant would abort the
  // whole script on the unique slug with a confusing P2002. An already-seeded
  // database is a no-op instead of an error.
  //
  // A P2022 here (`restaurant.slug` missing) means pending migrations — run
  // `npm run db:deploy` first; that is the real problem, not the seed.
  const existingDemo = await prisma.restaurant.findUnique({
    where: { slug: "demo-resto" },
    select: { id: true },
  });
  if (existingDemo) {
    console.log(
      "ℹ️  Tenant demo (/r/demo-resto) sudah ada — seed dilewati, tidak ada data yang diubah."
    );
    return;
  }

  // Create restaurant
  const restaurant = await prisma.restaurant.create({
    data: {
      // Phase 2 — public tenant identifier. This is the demo tenant's store
      // URL: /r/demo-resto
      slug: "demo-resto",
      name: "Restoran Bahagia",
      address: "Jl. Contoh No. 123, Jakarta",
      phone: "+6281234567890",
      email: "info@restobahagia.com",
    },
  });

  console.log(`✅ Restaurant created: ${restaurant.name} (/r/${restaurant.slug})`);

  // Phase 2 — default finance categories so the demo tenant can record
  // expenses immediately (the self-service registration creates the same set).
  await prisma.expenseCategory.createMany({
    data: [
      { restaurantId: restaurant.id, name: "Bahan Baku" },
      { restaurantId: restaurant.id, name: "Operasional" },
      { restaurantId: restaurant.id, name: "Gaji" },
      { restaurantId: restaurant.id, name: "Sewa & Utilitas" },
      { restaurantId: restaurant.id, name: "Lainnya" },
    ],
  });
  console.log(`✅ Expense categories created: 5`);

  // Phase 2 — the demo tenant's first branch (same shape the self-service
  // registration creates). Tables are assigned to it below so the branch
  // selector and branch-scoped menu work out of the box.
  const mainBranch = await prisma.branch.create({
    data: {
      restaurantId: restaurant.id,
      code: "PUSAT",
      name: "Cabang Utama",
      address: "Jl. Contoh No. 123, Jakarta",
      phone: "+6281234567890",
      // Phase 3 — courier pickup origin (Monas, Jakarta Pusat). The delivery
      // flow is usable out of the box with the MOCK provider (no API key).
      latitude: -6.1753924,
      longitude: 106.8271528,
      postalCode: "10110",
      contactPhone: "+6281234567890",
      isActive: true,
    },
  });
  console.log(`✅ Branch created: ${mainBranch.name} (${mainBranch.code})`);

  // Phase 3 — demo delivery configuration (BYOK mock provider, dispatch when
  // paid). Tenants can switch to Biteship + their own API key in
  // /admin/settings.
  await prisma.restaurantSettings.create({
    data: {
      restaurantId: restaurant.id,
      deliveryEnabled: true,
      deliveryProvider: "MOCK",
      deliveryAutoDispatchOn: "PAID",
    },
  });
  console.log("✅ Delivery settings created: MOCK (dispatch on PAID)");

  // Phase 4 — the demo tenant runs PRO for a full year with 2 paid branch
  // add-ons (quota = 1 main + 2 = 3 branches) so every paid feature (QR
  // self-order, layout, BOM/HPP, purchasing, P&L, reservations, WhatsApp,
  // multi-outlet reports, custom branding) can be explored out of the box.
  await prisma.restaurantSubscription.create({
    data: {
      restaurantId: restaurant.id,
      planCode: "PRO",
      billingCycle: "YEARLY",
      status: "ACTIVE",
      extraBranchesCount: 2,
      currentPeriodStart: new Date(),
      currentPeriodEnd: new Date(Date.now() + 365 * 24 * 60 * 60 * 1000),
    },
  });
  console.log("✅ Subscription created: PRO (yearly, +2 branch add-ons)");

  // Create admin user
  const hashedPassword = await bcrypt.hash("admin123", BCRYPT_ROUNDS);
  const admin = await prisma.user.create({
    data: {
      restaurantId: restaurant.id,
      name: "Admin",
      email: "admin@restobahagia.com",
      password: hashedPassword,
      role: "ADMIN",
    },
  });

  console.log(`✅ Admin user created: ${admin.email}`);

  // Create cashier user (RBAC) — operational role for the cash drawer flow.
  const cashierPassword = process.env.SEED_CASHIER_PASSWORD || "kasir123";
  const cashier = await prisma.user.create({
    data: {
      restaurantId: restaurant.id,
      name: "Kasir",
      email: "kasir@restobahagia.com",
      password: await bcrypt.hash(cashierPassword, BCRYPT_ROUNDS),
      role: "CASHIER",
    },
  });
  console.log(`✅ Cashier user created: ${cashier.email}`);

  // Explicit branch assignments (multi-branch RBAC) apply to STAFF only.
  // The ADMIN owner is deliberately left unassigned so the owner keeps access
  // to every branch of the restaurant (including branches created later).
  await prisma.userBranch.create({
    data: { userId: cashier.id, branchId: mainBranch.id },
  });
  console.log(`✅ UserBranch assignment created for cashier`);

  // Create categories
  const categories = await Promise.all([
    prisma.category.create({
      data: {
        restaurantId: restaurant.id,
        name: "Makanan",
        description: "Menu makanan utama",
        sortOrder: 1,
      },
    }),
    prisma.category.create({
      data: {
        restaurantId: restaurant.id,
        name: "Minuman",
        description: "Menu minuman",
        sortOrder: 2,
      },
    }),
    prisma.category.create({
      data: {
        restaurantId: restaurant.id,
        name: "Snack",
        description: "Camilan ringan",
        sortOrder: 3,
      },
    }),
  ]);

  console.log(`✅ Categories created: ${categories.length}`);

  // Create products
  const makananCategory = categories[0];
  const minumanCategory = categories[1];
  const snackCategory = categories[2];

  const products = await Promise.all([
    prisma.product.create({
      data: {
        restaurantId: restaurant.id,
        categoryId: makananCategory.id,
        name: "Nasi Goreng",
        description: "Nasi goreng spesial dengan telur dan ayam",
        price: 25000,
        isAvailable: true,
      },
    }),
    prisma.product.create({
      data: {
        restaurantId: restaurant.id,
        categoryId: makananCategory.id,
        name: "Ayam Geprek",
        description: "Ayam goreng dengan sambal geprek",
        price: 30000,
        isAvailable: true,
      },
    }),
    prisma.product.create({
      data: {
        restaurantId: restaurant.id,
        categoryId: makananCategory.id,
        name: "Mie Ayam",
        description: "Mie ayam dengan pangsit",
        price: 22000,
        isAvailable: true,
      },
    }),
    prisma.product.create({
      data: {
        restaurantId: restaurant.id,
        categoryId: minumanCategory.id,
        name: "Es Teh",
        description: "Teh manis dingin",
        price: 8000,
        isAvailable: true,
      },
    }),
    prisma.product.create({
      data: {
        restaurantId: restaurant.id,
        categoryId: minumanCategory.id,
        name: "Es Jeruk",
        description: "Jeruk segar dingin",
        price: 10000,
        isAvailable: true,
      },
    }),
    prisma.product.create({
      data: {
        restaurantId: restaurant.id,
        categoryId: snackCategory.id,
        name: "Kentang Goreng",
        description: "Kentang goreng renyah",
        price: 15000,
        isAvailable: true,
      },
    }),
  ]);

  console.log(`✅ Products created: ${products.length}`);

  // Create tables
  const tables = await Promise.all(
    Array.from({ length: 10 }, (_, i) =>
      prisma.table.create({
        data: {
          restaurantId: restaurant.id,
          branchId: mainBranch.id,
          number: i + 1,
          name: `Table ${String(i + 1).padStart(2, "0")}`,
          capacity: i < 6 ? 4 : 6,
          status: "AVAILABLE",
        },
      })
    )
  );

  console.log(`✅ Tables created: ${tables.length}`);

  // Create demo promos (F3) — tenant-scoped marketing engine. Customers can
  // claim these from the menu after logging in, then use the code at checkout.
  const promos = await Promise.all([
    prisma.promo.create({
      data: {
        restaurantId: restaurant.id,
        code: "HEMAT10",
        name: "Diskon 10%",
        description: "Nikmati potongan 10% untuk semua pesanan.",
        type: "PERCENT",
        value: 10,
        minOrder: 50000,
        maxDiscount: 20000,
        perCustomerLimit: 1,
        maxUsage: 0,
        isActive: true,
      },
    }),
    prisma.promo.create({
      data: {
        restaurantId: restaurant.id,
        code: "GRATIS5K",
        name: "Potongan Rp5.000",
        description: "Potongan langsung Rp5.000 tanpa syarat minimum.",
        type: "FIXED",
        value: 5000,
        minOrder: 0,
        perCustomerLimit: 1,
        maxUsage: 100,
        isActive: true,
      },
    }),
  ]);

  console.log(`✅ Promos created: ${promos.map((p) => p.code).join(", ")}`);

  console.log("\n🎉 Seeding tenant demo selesai!");
  console.log("\n🎟️ Promo codes:");
  console.log("   HEMAT10 (10% maks Rp20.000, min order Rp50.000)");
  console.log("   GRATIS5K (Rp5.000, kuota 100)");

  console.log("\n📋 Login credentials:");
  console.log("   Email: admin@restobahagia.com");
  console.log("   Password: admin123");
  console.log("   Email: kasir@restobahagia.com");
  console.log("   Password: kasir123");
}

async function main() {
  await seedSuperAdmin();
  await seedDemoTenant();
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (e) => {
    console.error(e instanceof Error ? `❌ ${e.message}` : e);
    await prisma.$disconnect();
    process.exit(1);
  });
