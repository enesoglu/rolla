import "dotenv/config";
import { defineConfig } from "drizzle-kit";

/**
 * drizzle-kit yapılandırması.
 *
 * Proje KÖKÜNDEN çalıştırılır (db/ içinden değil):
 *   npx drizzle-kit generate   -> db/migrations/ altına SQL üretir (DB gerekmez)
 *   npx drizzle-kit migrate    -> migration'ları uygular (DB gerekir)
 *   npx drizzle-kit studio     -> tarayıcıda tablo gezgini
 *
 * generate için DATABASE_URL gerekmez; şemadan SQL üretir. Yalnızca
 * migrate/push/studio canlı bağlantı ister.
 */
export default defineConfig({
  dialect: "postgresql",
  schema: "./db/schema.ts",
  out: "./db/migrations",
  dbCredentials: {
    url: process.env.DATABASE_URL!,
  },
  verbose: true,
  strict: true,
});
