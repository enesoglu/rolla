/**
 * --apply --confirm kalıbındaki iki komutun (db:reset-pilot, db:sync-clues)
 * ortak motoru: argüman ayrıştırma, bağlanma, BEGIN, ad denetimi, kuru
 * çalışma ve hata sınıflandırma.
 *
 * Motor tek pg Client tutar — havuz değil: ad denetimi, kilitler ve yazma
 * AYNI bağlantıda olur. Sıra sabittir: bağlan → BEGIN → --confirm değerini
 * bağlanılan sunucuya sor (current_database()) → işlevi çalıştır → COMMIT
 * (ya da kuru çalışmada ROLLBACK).
 *
 * AD DENETİMİNİN YERİ sözleşmenin parçası: BEGIN'den SONRA, yazan bağlantının
 * kendisinde. URL'i yorumlamak yerine sunucuya sorulur; iki okuma arasında
 * fark oluşamaz ve denetim ile yazma aynı bağlantının aynı transaction'ına
 * hapsolur. Sıra db/sync-clues-cli.test.ts'teki sahte sunucuyla KANITLANIR:
 * her deyim kaydedilir; ilk deyim 'begin' olmalı, ad sorgusu ondan sonra
 * gelmeli ve sunucu BEGIN görülmeden sorulan ad sorgusuna BAŞKA bir ad döner
 * — denetim BEGIN'den önce taşınırsa komut o adı basar ve test düşer.
 *
 * Çağrı biçimi: npm run -s <komut> '--' <argümanlar>. Tırnak bilerek:
 * PowerShell'de tırnaksız -- npm'e ulaşmaz, npm --apply ile --confirm'i kendi
 * seçeneği sayıp komuta iletmez. Tırnaklı hâli Bash'te de çalışır.
 *
 * Çıktı güvenliği: hedef olarak yalnız pg'nin gerçekten bağlandığı host:port
 * ve veritabanı adı basılır — kullanıcı adı ve parola ASLA. Argüman değerleri
 * de ASLA yankılanmaz: yanlış --confirm değeri ya da bilinmeyen bir bayrağa
 * yapıştırılmış bir bağlantı dizisi ekrana gelemez. Veritabanı hataları kod
 * + kısa Türkçe cümle olarak basılır; ham hata iletisi basılmaz (kimlik
 * doğrulama hataları kullanıcı adı içerebilir).
 */
import "dotenv/config";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Client } from "pg";

import type { DbExecutor } from "../lib/db-executor";

/**
 * Motorun işlevlere verdiği tek şey: gerçek bir transaction tutamacı.
 * rollback() yalnız db.transaction'ın callback'ine verilen tutamacında var;
 * paylaşılan havuzda yok. Bu yüzden work(sharedDb) derlenmez.
 */
export type CommandTx = DbExecutor & { rollback(): never };

/** --apply reddedildi: ad eşleşmedi. expected bağlı olunan veritabanının adıdır. */
export class RefusedConfirm extends Error {
  constructor(readonly expected: string) {
    super("refused");
  }
}

/** Kuru çalışmanın işi bitince transaction'ı geri sarmak için fırlattığı işaret. */
export class DryRunRollback extends Error {}

/** Yanıt vermeyen sunucuda süreç asılı kalmasın. */
const CONNECT_TIMEOUT_MS = 10_000;

/**
 * Komut satırı: --apply bayrağı, --confirm <ad> (veya --confirm=<ad>) ve
 * komuta özel ek bayraklar/konumsal argümanlar. Bilinmeyen seçenek ya da
 * (allowPositional değilse) fazladan bağımsız değişken hemen çıkar — sessizce
 * yok sayılan bir yazım hatası ("--aply") burada yanlışlıkla kuru çalışmaya
 * düşürür, fark edilmelidir. Değerler ASLA yankılanmaz: bağımsız değişkene
 * yapıştırılmış bir bağlantı dizisi ekrana gelemez.
 */
export type ParsedApplyArgs = {
  apply: boolean;
  confirm: string | undefined;
  /** allowPositional ile toplanan konumsal argümanlar (ör. dosya yolları). */
  positional: string[];
  /** valueFlags'ta adı geçen bayrakların değerleri (ör. { locale: "tr" }). */
  flagValues: Record<string, string>;
};

export function parseApplyArgs(
  argv: readonly string[],
  options: { help: string; valueFlags?: readonly string[]; allowPositional?: boolean },
): ParsedApplyArgs {
  const valueFlags = options.valueFlags ?? [];
  const parsed: ParsedApplyArgs = { apply: false, confirm: undefined, positional: [], flagValues: {} };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help") {
      console.log(options.help);
      process.exit(0);
    } else if (arg === "--apply") {
      parsed.apply = true;
    } else if (arg === "--confirm") {
      parsed.confirm = argv[++i];
      if (parsed.confirm === undefined) {
        console.error("--confirm bir değer ister: --confirm <veritabanı adı>");
        process.exit(1);
      }
    } else if (arg.startsWith("--confirm=")) {
      parsed.confirm = arg.slice("--confirm=".length);
    } else {
      const valueFlag = valueFlags.find((flag) => arg === `--${flag}` || arg.startsWith(`--${flag}=`));
      if (valueFlag) {
        const value = arg.includes("=") ? arg.slice(`--${valueFlag}=`.length) : argv[++i];
        if (value === undefined) {
          console.error(`--${valueFlag} bir değer ister: --${valueFlag} <değer>`);
          process.exit(1);
        }
        parsed.flagValues[valueFlag] = value;
      } else if (arg.startsWith("--")) {
        console.error("Bilinmeyen seçenek; güvenlik için değeri gösterilmez.");
        process.exit(1);
      } else if (options.allowPositional) {
        parsed.positional.push(arg);
      } else {
        // Konumsal argüman kabul etmeyen komut için de aynı cümle: değer
        // ekrana gelmez.
        console.error("Bilinmeyen seçenek; güvenlik için değeri gösterilmez.");
        process.exit(1);
      }
    }
  }

  return parsed;
}

/**
 * Hata iletisi ASLA olduğu gibi basılmaz: kimlik doğrulama hataları kullanıcı
 * adı içerebilir, argümanlar bağlantı dizisi taşıyabilir. Kod + kısa Türkçe
 * cümle. Drizzle hatayı sarmalayabilir; kod cause zincirinden aranır.
 */
function errorCode(error: unknown): string | undefined {
  let current = error as { code?: string; cause?: unknown } | undefined;
  while (current) {
    if (typeof current.code === "string") return current.code;
    current = current.cause as { code?: string; cause?: unknown } | undefined;
  }
  return undefined;
}

/**
 * Beş karakterlik SQLSTATE: hatayı sunucu bildirdi, yani COMMIT reddedildi ve
 * transaction geri sarıldı. 57P ve 08 bağlantı kopmasıdır, 40003 ise "sonuç
 * bilinmiyor" demektir: üçü de sonucu söylemez.
 */
export function commitWasRejected(code: string | undefined): boolean {
  return code !== undefined && /^[0-9A-Z]{5}$/.test(code) && !/^(08|57P|40003)/.test(code);
}

const ERROR_SENTENCES: Record<string, string> = {
  ECONNREFUSED: "Sunucuya bağlanılamadı; adres ve portu kontrol edin.",
  ECONNRESET: "Bağlantı kesildi.",
  ETIMEDOUT: "Bağlantı zaman aşımına uğradı.",
  ENOTFOUND: "Sunucu adı çözümlenemedi.",
  "28P01": "Kimlik doğrulama başarısız.",
  "3D000": "Veritabanı bulunamadı.",
  "53300": "Sunucunun bağlantı limiti dolu.",
  "55P03": "Tablo kilitleri alınamadı: uygulama çalışıyor olabilir. Uygulamayı durdurup tekrar deneyin.",
  "40P01": "Kilitlenme: uygulama çalışıyor olabilir. Uygulamayı durdurup tekrar deneyin.",
  "57P01": "Bağlantı sunucu tarafından kesildi.",
};

function describeError(error: unknown): string {
  const code = errorCode(error);
  const sentence = (code && ERROR_SENTENCES[code]) || "Veritabanı hatası.";
  return code ? `${sentence} (kod ${code})` : sentence;
}

/** Motorun çalıştırdığı komut: etiketi, işlevi ve özetini basma biçimi. */
export type TransactionalCommand<Summary> = {
  /** Hata cümlelerinde geçen komut adı: "<label> durdu: ...". */
  label: string;
  /** Uygulanan iş: verilen transaction içinde çalışır. */
  work: (tx: CommandTx) => Promise<Summary>;
  /** Özet: applied=true (işlendi) veya false (kuru çalışma, geri sarıldı). */
  print: (summary: Summary, target: string, applied: boolean) => void;
};

/**
 * Komutu çalıştırır: tek bağlantı (havuz değil) — ad denetimi, kilitleme,
 * yazma ve işleme aynı bağlantıda olur; pg'nin gerçekten bağlandığı
 * host:port'u da bu bağlantı bilir, URL'i ikinci kez yorumlamaya gerek
 * kalmaz.
 */
export async function runTransactionalCommand<Summary>(
  command: TransactionalCommand<Summary>,
  flags: { apply: boolean; confirm: string | undefined },
): Promise<void> {
  if (flags.confirm !== undefined && !flags.apply) {
    console.error("--confirm yalnızca --apply ile anlamlı; kuru çalışma zaten hiçbir şeyi değiştirmez.");
    process.exit(1);
  }
  if (!process.env.DATABASE_URL) {
    console.error("DATABASE_URL tanımlı değil — .env dosyasını kontrol edin.");
    process.exit(1);
  }

  let target = "";
  let client: Client | undefined;
  let summary: Summary | undefined;
  /** --apply işini bitirdi, yalnız COMMIT kaldı: bundan sonraki hatada sonuç bilinmez. */
  let workFinished = false;

  try {
    // Kurucu da burada: bozuk bir DATABASE_URL'in ham hatası da ekrana gelmesin.
    client = new Client({
      connectionString: process.env.DATABASE_URL,
      connectionTimeoutMillis: CONNECT_TIMEOUT_MS,
    });
    // Sorgu dışında kopan bağlantı 'error' olayı yayar; dinleyen yoksa Node ham
    // iletiyi basıp süreci öldürür. Kopma zaten sıradaki sorguda hata olarak döner.
    client.on("error", () => {});
    const db = drizzle(client);
    await client.connect();
    target = client.port ? `${client.host}:${client.port}` : client.host;

    await db.transaction(async (tx) => {
      // AD DENETİMİ: transaction'ın kendi bağlantısında, BEGIN'den SONRA,
      // ilk yazmadan önce. URL'i yorumlamak yerine bağlı olunan sunucuya
      // sorulur; özetin adı da aynı transaction'dan gelir, ikisi arasında
      // fark oluşamaz.
      const nameResult = await tx.execute(sql`select current_database() as database`);
      const database = (nameResult.rows[0] as { database: string }).database;
      if (flags.apply && flags.confirm !== database) throw new RefusedConfirm(database);

      summary = await command.work(tx);
      workFinished = flags.apply;
      if (!flags.apply) throw new DryRunRollback();
    });

    // Transaction çözüldü: drizzle COMMIT'i çalıştırdı, değişiklikler işlendi.
    command.print(summary!, target, true);
  } catch (error) {
    if (error instanceof DryRunRollback) {
      // Geri sarma drizzle'da oldu; özet yine elinde.
      command.print(summary!, target, false);
    } else if (error instanceof RefusedConfirm) {
      console.error("--confirm adı bağlı olunan veritabanıyla eşleşmiyor; hiçbir şey değişmedi.");
      console.error(`Beklenen: --confirm ${error.expected}`);
      process.exitCode = 1;
    } else if (workFinished && !commitWasRejected(errorCode(error))) {
      // İş tamamlandı ama COMMIT'in yanıtı alınamadı: sonuç bilinmiyor —
      // bağlantı işleme sırasında kesildi. Veri kaybolmaz (sunucu ya işledi
      // ya geri sardı); durumu kuru çalışma gösterir.
      console.error("Değişiklikler işlenirken bağlantı kesildi: sonuç bilinmiyor.");
      console.error("Kuru çalışma (bayraksız çağrı) veritabanının durumunu gösterir.");
      process.exitCode = 1;
    } else {
      console.error(`${command.label} durdu: ${describeError(error)}`);
      process.exitCode = 1;
    }
  } finally {
    // Süreç her durumda bitsin: bağlantı kurulamadıysa da, BEGIN'de
    // patladıysa da buraya gelinir. end() ölü sokette hata fırlatabilir;
    // orijinal hatayı ezmesin.
    await client?.end().catch(() => {});
  }
}
