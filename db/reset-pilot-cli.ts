/**
 * Pilot öncesi oyun verisini sıfırlayan komut. Mantık db/reset-pilot-state.ts'tedir;
 * bu dosya komut satırıdır.
 *
 *   npm run -s db:reset-pilot                          # kuru çalışma (varsayılan)
 *   npm run -s db:reset-pilot -- --apply --confirm <veritabanı adı>
 *   npm run -s db:reset-pilot -- --help
 *
 * -s bilerek: npm aksi hâlde komutu argümanlarıyla birlikte ekrana basar.
 *
 * KURU ÇALIŞMA hiçbir şeyi değiştirmez: aynı işlevi bir transaction içinde
 * çağırır ve transaction'ı geri sarar. Bastığı sayılar uygulanan sayıların
 * ta kendisidir.
 *
 * --apply öncesi UYGULAMAYI DURDURUN ve süren isteklerin bitmesini
 * bekleyin. Sıfırlama yazdığı her tabloyu tek deyimde kilitler; o anda yazan
 * biri varsa birkaç saniye bekler, sonra hiçbir şey değiştirmeden durur. Boşta
 * duran bir uygulama kilide takılmaz, yani komut onu fark edemez.
 *
 * --apply tek başına yetmez: ad denetimi YAZMADAN ÖNCE, transaction'ın
 * kendi bağlantısında yapılır; --confirm'in verdiği ad bağlı olunan
 * veritabanıyla (current_database()) birebir eşleşmeli. Yanlış ad: exit 1,
 * hiçbir satıra dokunulmaz.
 *
 * Çıktı güvenliği: hedef olarak yalnız pg'nin gerçekten bağlandığı
 * host:port ve veritabanı adı basılır — kullanıcı adı ve parola ASLA.
 * Argüman değerleri de ASLA yankılanmaz: yanlış --confirm değeri ya da
 * bilinmeyen bir bayrağa yapıştırılmış bir bağlantı dizisi ekrana
 * gelemez. Veritabanı hataları kod + kısa Türkçe cümle olarak basılır;
 * ham hata iletisi basılmaz (kimlik doğrulama hataları kullanıcı adı
 * içerebilir).
 *
 * Tekrar çalıştırmak güvenlidir: ikinci çalıştırma sıfırları raporlar.
 */
import "dotenv/config";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Client } from "pg";

import { resetPilotState, type PilotResetSummary } from "./reset-pilot-state";

const HELP = `Pilot öncesi oyun verisini sıfırlar.

  npm run -s db:reset-pilot
      Kuru çalışma: ne silineceğini gösterir, hiçbir şeyi değiştirmez.
  npm run -s db:reset-pilot -- --apply --confirm <veritabanı adı>
      Uygular. ÖNCE uygulamayı durdurun ve süren isteklerin bitmesini bekleyin.`;

/** Yanıt vermeyen sunucuda süreç asılı kalmasın. */
const CONNECT_TIMEOUT_MS = 10_000;

/**
 * Komut satırı: --apply bayrağı ve --confirm <ad> (veya --confirm=<ad>).
 * Bilinmeyen seçenek ya da fazladan bağımsız değişken hemen çıkar —
 * sessizce yok sayılan bir yazım hatası ("--aply") burada yanlışlıkla kuru
 * çalışmaya düşürür, fark edilmelidir. Değer ASLA yankılanmaz: bağımsız
 * değişkene yapıştırılmış bir bağlantı dizisi ekrana gelebilir.
 */
function parseArgs(argv: string[]): { apply: boolean; confirm: string | undefined } {
  let apply = false;
  let confirm: string | undefined;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help") {
      console.log(HELP);
      process.exit(0);
    } else if (arg === "--apply") {
      apply = true;
    } else if (arg === "--confirm") {
      confirm = argv[++i];
      if (confirm === undefined) {
        console.error("--confirm bir değer ister: --confirm <veritabanı adı>");
        process.exit(1);
      }
    } else if (arg.startsWith("--confirm=")) {
      confirm = arg.slice("--confirm=".length);
    } else {
      console.error("Bilinmeyen seçenek; güvenlik için değeri gösterilmez.");
      process.exit(1);
    }
  }

  return { apply, confirm };
}

/** --apply reddedildi: ad eşleşmedi. expected bağlı olunan veritabanının adıdır. */
class RefusedConfirm extends Error {
  constructor(readonly expected: string) {
    super("refused");
  }
}

/** Kuru çalışmanın işi bitince transaction'ı geri sarmak için fırlattığı işaret. */
class DryRunRollback extends Error {}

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
 * transaction geri sarıldı. 57P ve 08 bağlantı kopmasıdır, sonucu söylemez.
 */
function isSqlState(code: string | undefined): boolean {
  return code !== undefined && /^[0-9A-Z]{5}$/.test(code) && !/^(08|57P)/.test(code);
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

function printSummary(summary: PilotResetSummary, target: string, applied: boolean): void {
  const bar = "=".repeat(64);
  const deletes: [string, number][] = [
    ["question_reviews", summary.deletes.questionReviews],
    ["question_reports", summary.deletes.questionReports],
    ["question_revisions", summary.deletes.questionRevisions],
    ["game_answers", summary.deletes.gameAnswers],
    ["game_sessions", summary.deletes.gameSessions],
    ["rejected_answers", summary.deletes.rejectedAnswers],
    ["question_stats", summary.deletes.questionStats],
    ["accepted_answers", summary.deletes.acceptedAnswers],
  ];

  console.log(bar);
  console.log(
    applied
      ? "ROLLA PİLOT SIFIRLAMA — UYGULANDI (tek transaction'da işlendi)"
      : "ROLLA PİLOT SIFIRLAMA — KURU ÇALIŞMA (hiçbir şey değişmedi)",
  );
  console.log(`Hedef : ${target} / ${summary.database}`);
  console.log(bar);

  console.log("Silinecek satırlar:");
  for (const [table, count] of deletes) {
    const note = table === "accepted_answers" ? "   (yalnız origin: moderator/consensus)" : "";
    console.log(`  ${table.padEnd(18)}: ${count}${note}`);
  }

  console.log("\nSıfırlanacak satırlar:");
  console.log(
    `  ${"users".padEnd(18)}: ${summary.usersReset}` +
      "   (trust_score 0.5, dört sayaç 0, contributions_revoked_at null)",
  );
  console.log(`  ${"questions".padEnd(18)}: ${summary.questionsActivated}   (quarantined → active)`);

  const { retired, draft, liveEdited } = summary.manual;
  console.log("\nELLE KARAR — silinmez, listelenir:");
  if (!retired.length && !draft.length && !liveEdited.length) {
    console.log("  (yok)");
  } else {
    if (retired.length) {
      console.log(`  retired (${retired.length}):`);
      for (const q of retired) console.log(`     ${q.id}  ${q.letter}  ${q.clue}`);
    }
    if (draft.length) {
      console.log(`  draft (${draft.length}):`);
      for (const q of draft) console.log(`     ${q.id}  ${q.letter}  ${q.clue}`);
    }
    if (liveEdited.length) {
      console.log(
        `  canlı revizyonla değişmiş (${liveEdited.length}) — revizyon silinince eski değerin kaydı da gider:`,
      );
      for (const q of liveEdited) {
        for (const edit of q.edits) {
          console.log(
            `     ${q.id}  ${q.letter}  ${q.clue}   [${edit.type}: ` +
              `${JSON.stringify(edit.before)} → ${JSON.stringify(edit.after)}]`,
          );
        }
      }
    }
  }

  console.log("");
  if (applied) {
    console.log("Uygulandı. Yukarıdaki 'ELLE KARAR' listesi hâlâ açık — bu komut onlara dokunmaz.");
  } else {
    console.log(`Uygulamak için: npm run -s db:reset-pilot -- --apply --confirm ${summary.database}`);
    console.log("UYARI: önce uygulamayı durdurun ve süren isteklerin bitmesini bekleyin.");
  }
}

// ---------------------------------------------------------------------------
// Ana akış — tek bağlantı (havuz değil): ad denetimi, kilitleme, yazma ve
// işleme aynı bağlantıda olur; pg'nin gerçekten bağlandığı host:port'u da
// bu bağlantı bilir, URL'i ikinci kez yorumlamaya gerek kalmaz.
// ---------------------------------------------------------------------------

const { apply, confirm } = parseArgs(process.argv.slice(2));

if (confirm !== undefined && !apply) {
  console.error("--confirm yalnızca --apply ile anlamlı; kuru çalışma zaten hiçbir şey değiştirmez.");
  process.exit(1);
}
if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL tanımlı değil — .env dosyasını kontrol edin.");
  process.exit(1);
}

let target = "";
let client: Client | undefined;
let summary: PilotResetSummary | undefined;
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
    // AD DENETİMİ: transaction'ın kendi bağlantısında, ilk yazmadan önce.
    // URL'i yorumlamak yerine bağlı olunan sunucuya sorulur; özetin adı da
    // aynı transaction'dan gelir, ikisi arasında fark oluşamaz.
    const nameResult = await tx.execute(sql`select current_database() as database`);
    const database = (nameResult.rows[0] as { database: string }).database;
    if (apply && confirm !== database) throw new RefusedConfirm(database);

    summary = await resetPilotState(tx);
    workFinished = apply;
    if (!apply) throw new DryRunRollback();
  });

  // Transaction çözüldü: drizzle COMMIT'i çalıştırdı, değişiklikler işlendi.
  printSummary(summary!, target, true);
} catch (error) {
  if (error instanceof DryRunRollback) {
    // Geri sarma drizzle'da oldu; özet yine elinde.
    printSummary(summary!, target, false);
  } else if (error instanceof RefusedConfirm) {
    console.error("--confirm adı bağlı olunan veritabanıyla eşleşmiyor; hiçbir şey değişmedi.");
    console.error(`Beklenen: --confirm ${error.expected}`);
    process.exitCode = 1;
  } else if (workFinished && !isSqlState(errorCode(error))) {
    // İş tamamlandı ama COMMIT'in yanıtı alınamadı: sonuç bilinmiyor —
    // bağlantı işleme sırasında kesildi. Veri kaybolmaz (sunucu ya işledi
    // ya geri sardı); durumu kuru çalışma gösterir.
    console.error("Değişiklikler işlenirken bağlantı kesildi: sonuç bilinmiyor.");
    console.error("Kuru çalışma (bayraksız çağrı) veritabanının durumunu gösterir.");
    process.exitCode = 1;
  } else {
    console.error(`Pilot sıfırlama durdu: ${describeError(error)}`);
    process.exitCode = 1;
  }
} finally {
  // Süreç her durumda bitsin: bağlantı kurulamadıysa da, BEGIN'de
  // patladıysa da buraya gelinir. end() ölü sokette hata fırlatabilir;
  // orijinal hatayı ezmesin.
  await client?.end().catch(() => {});
}
