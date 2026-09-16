/**
 * Uygulama genelinde paylaşılan tek Drizzle/pg Pool bağlantısı.
 * `db/seed.ts` kendi Pool'unu açar, bilerek ayrı tutulur — bu modülle
 * karıştırılmaz.
 */
import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

export function createDb(connectionString: string | undefined) {
  if (!connectionString) {
    throw new Error("DATABASE_URL tanımlı değil — .env dosyasını kontrol edin.");
  }
  return drizzle(new Pool({ connectionString }));
}

export const db = createDb(process.env.DATABASE_URL);
