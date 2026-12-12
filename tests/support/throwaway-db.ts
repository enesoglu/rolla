/**
 * Pilot sıfırlama testlerinin tek kullanımlık veritabanı.
 *
 * Testler artık paylaşılan rolla_test'i KİLİTLEMİYOR: o veritabanında başka
 * test dosyaları yazıyor ve geniş silmelerin/dışı kilitlerin orada yarış
 * doğurduğu görüldü. Bunun yerine her test dosyası kendi veritabanını açar
 * (adı rastgele: yalnız KENDİ yarattığını düşürür), drizzle-kit'in db/migrations altındaki
 * migration'larını orada uygular, işini yapar ve sonunda — hata alsa bile —
 * veritabanını düşürür. Böylece sayılar "en az" değil KESİN olur ve gerçek
 * `--apply --confirm <ad>` koşusu denenebilir: silinen satırlar başka
 * dosyanın satırı değildir.
 *
 * Bağlantı dizisi ASLA basılmaz: içinde kimlik bilgisi vardır. Yardımcı da
 * hiçbir şey basmaz; yalnız veritabanının ADI ve pg'nin gerçekten
 * bağlandığı host:port etiketi döner — ikisi de komutun çıktısında
 * görünmesi gereken şeylerdir.
 */
import "dotenv/config";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Client } from "pg";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1"]);

/** drizzle-kit'in migration SQL'leri (drizzle.config.ts'in out dizini). */
const MIGRATIONS_DIR = "db/migrations";

export type ThrowawayDb = {
  /** Veritabanının adı: --confirm bunu ister, çıktıda da görünür. */
  name: string;
  /** Bu veritabanına bağlı drizzle örneği. */
  db: NodePgDatabase;
  /** pg'nin gerçekten bağlandığı host(:port) — çıktı denetimi için. */
  hostLabel: string;
  /** Bağlantı dizisi — ASLA basılmaz, yalnız alt sürecin DATABASE_URL'i olur. */
  url: string;
  /** Veritabanını düşürür; kendi bağlantısını da kapatır. */
  drop: () => Promise<void>;
};

/** Yeni veritabanının adı: yalnızca küçük harf, rakam, alt çizgi. */
function databaseName(label: string): string {
  const name = `rolla_pilot_${label}_${process.pid}_${randomBytes(4).toString("hex")}`.toLowerCase();
  if (!/^[a-z0-9_]+$/.test(name)) {
    throw new Error(`Geçersiz tek kullanımlık veritabanı adı etiketi: ${label}`);
  }
  return name;
}

/**
 * Tek kullanımlık veritabanı yaratır. Yaratma başarısız olursa (test
 * kullanıcısının izni yoksa) hata fırlar; adım yarısında kalınmışsa
 * yarattığını düşürmeyi dener, iz bırakmaz.
 */
export async function createThrowawayDatabase(label: string): Promise<ThrowawayDb> {
  const base = process.env.DATABASE_URL;
  if (!base) throw new Error("DATABASE_URL tanımlı değil — .env dosyasını kontrol edin.");

  const name = databaseName(label);
  const url = new URL(base);
  url.pathname = `/${name}`;

  const admin = new Client({ connectionString: base });
  await admin.connect();
  try {
    // URL'i değil pg'nin gerçekten bağlandığı yeri denetle: PGHOST gibi
    // ayarlar URL'in söylediğinden başka bir sunucuya götürebilir.
    if (!LOCAL_HOSTS.has(admin.host) && !admin.host.startsWith("/")) {
      throw new Error("Tek kullanımlık veritabanı yalnız yerel sunucuda yaratılır.");
    }
    await admin.query(`create database ${name}`);
  } finally {
    await admin.end();
  }

  const client = new Client({ connectionString: url.toString() });
  try {
    await client.connect();
    const { rows } = await client.query("select current_database() as database");
    if (rows[0].database !== name) throw new Error("Beklenen veritabanına bağlanılmadı.");
    // Migration'lar dosya adı sırasıyla (drizzle-kit sıralı üretir).
    // pg çok deyimli metni tek sorguda çalıştırır; --> statement-breakpoint
    // satırları SQL yorumudur, engel değildir.
    const migrations = readdirSync(MIGRATIONS_DIR)
      .filter((file) => file.endsWith(".sql"))
      .sort();
    if (!migrations.length) throw new Error(`${MIGRATIONS_DIR} içinde migration yok.`);
    for (const file of migrations) {
      await client.query(readFileSync(join(MIGRATIONS_DIR, file), "utf-8"));
    }
  } catch (error) {
    await client.end().catch(() => {});
    const dropper = new Client({ connectionString: base });
    await dropper.connect();
    try {
      await dropper.query(`drop database if exists ${name} with (force)`);
    } finally {
      await dropper.end();
    }
    throw error;
  }

  const hostLabel = client.port ? `${client.host}:${client.port}` : client.host;

  return {
    name,
    db: drizzle(client),
    hostLabel,
    url: url.toString(),
    drop: async () => {
      await client.end().catch(() => {});
      const dropper = new Client({ connectionString: base });
      await dropper.connect();
      try {
        await dropper.query(`drop database if exists ${name} with (force)`);
      } finally {
        await dropper.end();
      }
    },
  };
}
