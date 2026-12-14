import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";

import { Wordmark } from "../wordmark";

export const metadata: Metadata = {
  title: "Gizlilik politikası · Privacy policy — rolla",
};

const CONTACT = "yildiz_enes@hotmail.com";
const UPDATED_TR = "14 Aralık 2026";
const UPDATED_EN = "14 December 2026";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-sm">
      <h3 className="text-xl font-bold leading-tight">{title}</h3>
      {children}
    </section>
  );
}

function List({ items }: { items: ReactNode[] }) {
  return (
    <ul className="flex list-disc flex-col gap-xs pl-lg">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}

const mail = (
  <a href={`mailto:${CONTACT}`} className="font-bold text-accent hover:underline">
    {CONTACT}
  </a>
);

export default function PrivacyPolicyPage() {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-text flex-col items-start gap-lg px-md py-lg leading-relaxed sm:p-lg">
      <Link href="/" aria-label="rolla ana sayfa">
        <Wordmark />
      </Link>

      <article lang="tr" className="flex flex-col gap-md">
        <h2 className="text-3xl leading-tight sm:text-4xl">Gizlilik politikası</h2>
        <p className="text-muted">Son güncelleme: {UPDATED_TR}</p>
        <p>
          rolla, bir Türkçe kelime oyunudur ve kişisel olarak işletilir. Giriş yapmadan misafir
          olarak ya da Google hesabınızla oynayabilirsiniz. Bu sayfa hangi verileri neden
          tuttuğumuzu anlatır. Sorularınız için: {mail}
        </p>

        <Section title="Topladığımız veriler">
          <List
            items={[
              <>
                <strong>Google hesabı bilgileri:</strong> Google ile giriş yaptığınızda adınız,
                e-posta adresiniz, profil fotoğrafınızın adresi ve Google hesap kimliğiniz. Yalnızca
                temel profil izinleri (openid, email, profile) istenir; Gmail, Drive, kişiler gibi
                başka Google verilerine erişilmez.
              </>,
              <>
                <strong>Oyun verileri:</strong> oynadığınız oyunlar, yazdığınız cevaplar, pas
                geçtiğiniz harfler, süreler ve skorlar.
              </>,
              <>
                <strong>Misafir oyunları:</strong> giriş yapmadan oynadığınızda oyununuz hiçbir
                hesaba bağlanmadan saklanır. Tarayıcınıza rastgele bir anahtar içeren bir çerez
                konur; sunucuda bu anahtarın kendisi değil, yalnızca geri çevrilemeyen özeti
                tutulur. Bu çerez yalnızca oyununuzun size ait olduğunu doğrulamak içindir.
              </>,
              <>
                <strong>Katkılarınız:</strong> hatalı bulduğunuz ipuçları için gönderdiğiniz
                bildirimler ve notlar; moderatörler için &quot;Sözlük kontrolü&quot; bölümünde
                verilen kararlar.
              </>,
              <>
                <strong>Yanlış cevap istatistiği:</strong> bir soruya verilen yanlış cevaplar
                hesabınızdan ayrılmış, normalize edilmiş metin olarak sayılır; ipuçlarını düzeltmek
                için kullanılır.
              </>,
            ]}
          />
        </Section>

        <Section title="Çerezler ve tarayıcı depolaması">
          <p>
            Yalnızca oturumunuzu açık tutmak, giriş işlemini güvenli yapmak ve misafir oyununuzu
            size bağlamak için zorunlu çerezler kullanılır. Ses ayarınız tarayıcınızın yerel depolamasında tutulur. Reklam, analiz ya
            da izleme çerezi yoktur.
          </p>
        </Section>

        <Section title="Verileri nasıl kullanıyoruz">
          <List
            items={[
              "Google ile giriş yapmanızı sağlamak.",
              "Oyunu oynatmak, cevaplarınızı kontrol etmek ve sonuçlarınızı göstermek.",
              "Hatalı ipuçlarını bulup düzeltmek; bunun için bildirimleriniz ve kararlarınız moderatörler tarafından görülebilir.",
              "Kötüye kullanımı önlemek: istek sınırları için IP adresiniz kısa süreliğine yalnızca sunucu belleğinde tutulur; veritabanına ya da kayıtlara yazılmaz.",
            ]}
          />
          <p>
            Verilerinizi satmıyoruz, reklam için kullanmıyoruz ve üçüncü taraflarla
            paylaşmıyoruz. Yasal bir zorunluluk olursa bu sayfada belirtilir.
          </p>
        </Section>

        <Section title="Google kullanıcı verileri">
          <p>
            rolla&apos;nın Google API&apos;lerinden aldığı bilgileri kullanması ve başka bir yere
            aktarması, sınırlı kullanım (Limited Use) koşulları dahil olmak üzere{" "}
            <a
              href="https://developers.google.com/terms/api-services-user-data-policy"
              className="font-bold text-accent hover:underline"
            >
              Google API Services User Data Policy
            </a>
            &apos;ye uyar. Google verileri yalnızca giriş ve hesap tanıma için kullanılır.
          </p>
        </Section>

        <Section title="Nerede saklanıyor ve ne kadar süre">
          <p>
            Veriler Almanya&apos;daki bir sunucuda (Netcup) tutulur. Site trafiği Cloudflare
            üzerinden geçer; Cloudflare bu sırada IP adresiniz gibi teknik bağlantı bilgilerini
            işler. Hesabınız ve oyun verileriniz, siz silinmesini isteyene kadar saklanır.
            Veritabanı yedekleri 14 gün sonra otomatik olarak silinir.
          </p>
        </Section>

        <Section title="Haklarınız">
          <p>
            Verilerinizin bir kopyasını istemek, düzeltilmesini ya da hesabınızla birlikte
            silinmesini istemek için {mail} adresine yazın. Talebinizi 30 gün içinde yanıtlarız.
            Google hesabınızın rolla erişimini dilediğiniz zaman{" "}
            <a
              href="https://myaccount.google.com/permissions"
              className="font-bold text-accent hover:underline"
            >
              Google hesap ayarlarınızdan
            </a>{" "}
            kaldırabilirsiniz.
          </p>
        </Section>

        <Section title="Çocuklar">
          <p>rolla 13 yaşından küçük çocuklara yönelik değildir.</p>
        </Section>

        <Section title="Değişiklikler">
          <p>
            Bu politika değişirse yeni hali bu sayfada, güncelleme tarihiyle birlikte yayımlanır.
          </p>
        </Section>
      </article>

      <hr className="w-full border-border" />

      <article lang="en" className="flex flex-col gap-md">
        <h2 className="text-3xl leading-tight sm:text-4xl">Privacy policy</h2>
        <p className="text-muted">Last updated: {UPDATED_EN}</p>
        <p>
          rolla is a Turkish word game run by an individual. You can play as a guest without
          signing in, or with your Google account. This page explains what data we keep and why.
          Questions: {mail}
        </p>

        <Section title="Data we collect">
          <List
            items={[
              <>
                <strong>Google account information:</strong> when you sign in with Google, your
                name, email address, profile picture URL and Google account ID. Only the basic
                profile scopes (openid, email, profile) are requested; no other Google data such as
                Gmail, Drive or contacts is accessed.
              </>,
              <>
                <strong>Gameplay data:</strong> the games you play, the answers you type, the
                letters you pass, times and scores.
              </>,
              <>
                <strong>Guest games:</strong> when you play without signing in, your game is stored
                without any account. Your browser gets a cookie holding a random key; the server
                keeps only a one-way hash of it, never the key itself. The cookie only proves the
                game is yours.
              </>,
              <>
                <strong>Your contributions:</strong> reports and notes you send about clues you
                think are wrong; for moderators, verdicts given in the clue review section.
              </>,
              <>
                <strong>Wrong-answer statistics:</strong> wrong answers to a clue are counted as
                normalised text, detached from your account, to help fix clues.
              </>,
            ]}
          />
        </Section>

        <Section title="Cookies and browser storage">
          <p>
            We only use cookies that are needed to keep you signed in, to make sign-in secure and
            to tie a guest game to your browser.
            Your sound setting is kept in your browser&apos;s local storage. There are no
            advertising, analytics or tracking cookies.
          </p>
        </Section>

        <Section title="How we use data">
          <List
            items={[
              "To sign you in with Google.",
              "To run the game, check your answers and show your results.",
              "To find and fix wrong clues; moderators can see your reports and verdicts for this.",
              "To prevent abuse: for request rate limits your IP address is held briefly in server memory only; it is never written to the database or to logs.",
            ]}
          />
          <p>
            We do not sell your data, use it for advertising or share it with third parties. If a
            legal obligation ever requires otherwise, it will be stated on this page.
          </p>
        </Section>

        <Section title="Google user data">
          <p>
            rolla&apos;s use and transfer of information received from Google APIs adheres to the{" "}
            <a
              href="https://developers.google.com/terms/api-services-user-data-policy"
              className="font-bold text-accent hover:underline"
            >
              Google API Services User Data Policy
            </a>
            , including the Limited Use requirements. Google data is used only to sign you in and
            identify your account.
          </p>
        </Section>

        <Section title="Where data is stored and for how long">
          <p>
            Data is stored on a server in Germany (Netcup). Site traffic passes through Cloudflare,
            which processes technical connection data such as your IP address. Your account and
            gameplay data are kept until you ask for them to be deleted. Database backups are
            deleted automatically after 14 days.
          </p>
        </Section>

        <Section title="Your rights">
          <p>
            To get a copy of your data, have it corrected, or have it deleted together with your
            account, email {mail}. We reply within 30 days. You can remove rolla&apos;s access to
            your Google account at any time in your{" "}
            <a
              href="https://myaccount.google.com/permissions"
              className="font-bold text-accent hover:underline"
            >
              Google account settings
            </a>
            .
          </p>
        </Section>

        <Section title="Children">
          <p>rolla is not directed at children under 13.</p>
        </Section>

        <Section title="Changes">
          <p>If this policy changes, the new version is published on this page with its date.</p>
        </Section>
      </article>
    </main>
  );
}
