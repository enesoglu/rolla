/**
 * DB'ye yazan her test dosyasının İLK import'u:
 *
 *   import "../tests/support/require-local-database";
 *
 * Yan etkili modül: import edildiği anda korumayı çalıştırır, güvenli değilse
 * fırlatır ve test dosyası hiçbir şey çalıştırılmadan başarısız olur. İlk
 * olmak zorunda — ES modülleri import sırasıyla değerlendirilir, böylece
 * `lib/db` (ve onu kullanan her şey) yüklenmeden önce hedef doğrulanmış olur.
 * Mantığın kendisi database-guard.ts'te; tests/db-test-guard.test.ts bu
 * import'un her DB testinde, doğru sırada bulunduğunu denetler.
 *
 * `dotenv/config`: DATABASE_URL'i lib/db.ts'in okuduğu .env'den aynı şekilde
 * yükler (zaten tanımlı bir değişkenin üstüne yazmaz).
 */
import "dotenv/config";

import { assertSafeTestDatabase } from "./database-guard";

assertSafeTestDatabase();
