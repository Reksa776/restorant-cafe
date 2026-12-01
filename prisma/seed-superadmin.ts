import "dotenv/config";
import { randomBytes } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { PrismaMariaDb } from "@prisma/adapter-mariadb";
import bcrypt from "bcryptjs";
import { parseDatabaseUrl } from "../src/lib/database-url";

// ============================================================
// SUPER ADMIN SEED — `npm run seed:superadmin`
//
// Creates (or refreshes) the platform-owner account:
//   role          = SUPER_ADMIN
//   restaurantId  = null   (not bound to any tenant)
//
// Credentials:
//   SUPERADMIN_EMAIL    (default superadmin@demosolusisejalan.my.id)
//   SUPERADMIN_PASSWORD (when unset, a random password is generated and
//                        printed ONCE by this script — copy it immediately)
//   SUPERADMIN_NAME     (default "Pengelola Aplikasi")
//
// Safe to re-run: the account is upserted, the role/restaurant binding are
// always corrected, and the password is reset to the chosen value.
// ============================================================

// FAIL-CLOSED: never fall back to a localhost database. A silent fallback
// would seed a different MySQL server than the one the app reads, print
// success, and leave the real deployment without a Superadmin.
const url = process.env.DATABASE_URL;
if (!url) {
  console.error(
    "❌ DATABASE_URL is not set — refusing to seed an unknown database."
  );
  console.error(
    "   Export the production URL (or run from the directory whose .env holds it)."
  );
  process.exit(1);
}
const { host, port, user, password, database } = parseDatabaseUrl(url);
console.log(`🔌 Seeding database on ${host}:${port}/${database}`);
const adapter = new PrismaMariaDb({
  host,
  port,
  user,
  password,
  database,
  connectionLimit: 5,
});

const prisma = new PrismaClient({ adapter });

/** Readable random password (no 0/O/1/l/I ambiguity). */
function generatePassword(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";
  const bytes = randomBytes(14);
  let out = "";
  for (const byte of bytes) out += alphabet[byte % alphabet.length];
  return `${out.slice(0, 6)}-${out.slice(6)}`;
}

async function main() {
  const email = (
    process.env.SUPERADMIN_EMAIL || "superadmin@demosolusisejalan.my.id"
  )
    .trim()
    .toLowerCase();
  const generated = !process.env.SUPERADMIN_PASSWORD;
  const plainPassword = process.env.SUPERADMIN_PASSWORD || generatePassword();
  const name = (process.env.SUPERADMIN_NAME || "Pengelola Aplikasi").trim();

  const passwordHash = await bcrypt.hash(plainPassword, 12);

  // Safety: never convert an existing owner/staff account into the platform
  // owner. The upsert below always sets `restaurantId: null`, so taking over
  // an ADMIN row would silently unbind that owner from their tenant — the
  // account would then vanish from the tenant's user list (`/admin/staff`)
  // and the owner could no longer sign in to the store portal.
  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true, role: true, restaurantId: true },
  });
  if (existing && existing.role !== "SUPER_ADMIN") {
    throw new Error(
      [
        `Email ${email} sudah dipakai akun ${existing.role}` +
          ` (restaurantId: ${existing.restaurantId ?? "-"}).`,
        "Seed Superadmin dibatalkan agar akun Owner/staf tidak berubah menjadi",
        "SUPER_ADMIN dan terlepas dari tokonya.",
        "Gunakan SUPERADMIN_EMAIL lain, atau ubah role akun tersebut secara",
        "manual bila perpindahan peran memang disengaja.",
      ].join(" ")
    );
  }

  const admin = await prisma.user.upsert({
    where: { email },
    create: {
      email,
      name,
      password: passwordHash,
      role: "SUPER_ADMIN",
      restaurantId: null,
      isActive: true,
    },
    update: {
      name,
      password: passwordHash,
      role: "SUPER_ADMIN",
      restaurantId: null,
      isActive: true,
    },
    select: { id: true, email: true, name: true, role: true },
  });

  console.log("✅ Akun Super Admin siap digunakan");
  console.log(`   ID    : ${admin.id}`);
  console.log(`   Nama  : ${admin.name}`);
  console.log(`   Email : ${admin.email}`);
  console.log(`   Peran : ${admin.role}`);
  if (generated) {
    console.log("");
    console.log("🔑 Kata sandi sementara (hanya dicetak sekali):");
    console.log(`   ${plainPassword}`);
    console.log(
      "   Simpan sekarang, lalu ganti lewat /super-admin/settings setelah masuk."
    );
  } else {
    console.log("   Kata sandi: diambil dari variabel SUPERADMIN_PASSWORD");
  }
  console.log("");
  console.log("   Masuk di: <ROOT_DOMAIN>/login → otomatis diarahkan ke /super-admin");
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
