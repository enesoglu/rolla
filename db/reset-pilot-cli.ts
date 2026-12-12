/**
 * Pilot öncesi oyun verisini sıfırlayan komut. Mantık db/reset-pilot-state.ts'tedir;
 * komut satırı motoru (bağlanma, BEGIN'den sonraki ad denetimi, kuru çalışma,
 * hata sınıflandırma) db/apply-command.ts'tedir ve db:sync-clues ile paylaşılır.
 *
 *   npm run -s db:reset-pilot                          # kuru çalışma (varsayılan)
 *   npm run -s db:reset-pilot '--' --apply --confirm <veritabanı adı>
 *   npm run -s db:reset-pilot '--' --help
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
 * --apply tek başına yetmez: ad denetimi motorun transaction'ının kendi
 * bağlantısında, BEGIN'den sonra yapılır; --confirm'in verdiği ad bağlı olunan
 * veritabanıyla (current_database()) birebir eşleşmeli. Yanlış ad: exit 1,
 * hiçbir satıra dokunulmaz.
 *
 * Çıktı güvenliği: hedef olarak yalnız pg'nin gerçekten bağlandığı host:port
 * ve veritabanı adı basılır — kullanıcı adı ve parola ASLA. Argüman değerleri
 * de ASLA yankılanmaz. Sıra db/sync-clues-cli.test.ts'teki sahte sunucuyla
 * kanıtlanır.
 *
 * Tekrar çalıştırmak güvenlidir: ikinci çalıştırma sıfırları raporlar.
 */
import { resetPilotState, type PilotResetSummary } from "./reset-pilot-state";
import { parseApplyArgs, runTransactionalCommand } from "./apply-command";

const HELP = `Pilot öncesi oyun verisini sıfırlar.

  npm run -s db:reset-pilot
      Kuru çalışma: ne silineceğini gösterir, hiçbir şeyi değiştirmez.
  npm run -s db:reset-pilot '--' --apply --confirm <veritabanı adı>
      Uygular. ÖNCE uygulamayı durdurun ve süren isteklerin bitmesini bekleyin.`;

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
    console.log(`Uygulamak için: npm run -s db:reset-pilot '--' --apply --confirm ${summary.database}`);
    console.log("UYARI: önce uygulamayı durdurun ve süren isteklerin bitmesini bekleyin.");
  }
}

const { apply, confirm } = parseApplyArgs(process.argv.slice(2), { help: HELP });

await runTransactionalCommand({ label: "Pilot sıfırlama", work: resetPilotState, print: printSummary }, { apply, confirm });
