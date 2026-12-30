# rolla

[English](README.en.md)

**rolla**, klasik *Pasaparola* formatından esinlenen çok dilli bir kelime oyunudur. Her tur beş dakika sürer; oyuncu alfabedeki her harf için bir ipucu görür, cevabı yazar ya da pas geçer. Pas geçilen harfler süre dolana veya tüm harfler yanıtlanana kadar yeniden sıraya gelir.

## Özellikler

- **İki dil havuzu**: 26 harfli Türkçe ve 25 harfli İngilizce (`X` hariç) soru havuzları ve ayrı oturumlar.
- **Misafir oyunu ve Google ile giriş**: `open` modunda misafirler giriş yapmadan oynayabilir; Auth.js v5 üzerinden Google hesabıyla giriş desteklenir.
- **Üç site modu (`/moderation/site`)**: Yönetici tarafından `open` (misafirler oynar), `login` (giriş zorunlu) ve `closed` (bakım ekranı; moderatör ve yöneticiler erişebilir) arasında değiştirilir. Yeni bir veritabanı `login` modunda başlar. Dakikada 60'tan fazla misafir oyunu başladığında sigorta (`guest fuse`) siteyi otomatik olarak `login` moduna geçirir. `ROLLA_SITE_MODE` ortam değişkeni panel seçimini geçersiz kılar.
- **Oyuncu bildirimleri**: Giriş yapmış oyuncular hatalı veya eksik gördükleri soruları isteğe bağlı bir notla bildirebilir.
- **Moderasyon paneli (`/moderation`, `/moderation/members`)**: Bildirimlerden, sık reddedilen cevap telemetrisinden ve inceleme hükümlerinden oluşan şüpheli soru listesi, bildirim kuyruğu, revizyon geçmişli soru düzenleyici ve katkı doğruluğu / tek işlemde geri alma destekli yönetici üye paneli.
- **İpucu inceleme (`/review`)**: Yalnızca moderatör ve yöneticilere açık inceleme kuyruğu. İnceleyiciler bitirdikleri oyunlardaki soruları sağlam veya hatalı olarak değerlendirir; yeterli sayıda hatalı oyu soruyu karantinaya alır.
- **Erken bitirme komutları**: Oyun sırasında Türkçe turlarda `bitir`, İngilizce turlarda `finish` yazarak turu erken sonlandırma desteği.
- **Web Audio ses efektleri**: Harici ses dosyası olmadan Web Audio API ile üretilen geri bildirim sesleri.
- **Hız limitleri ve güvenlik**: Her API uç noktasında kullanıcı ve eylem bazlı (misafirlerde IP bazlı) hız limitleri, gövde boyutu sınırları ve HTTP güvenlik başlıkları.

## Cevap eşleştirme

Hem kayıtlı cevaplar hem de oyuncunun girdisi `db/normalize.ts` içindeki `normalizeAnswer` fonksiyonundan geçer:

- Türkçe noktalı ve noktasız `i/İ/ı/I` harfleri normalize edilip `tr-TR` yereliyle küçük harfe çevrilir.
- Aksan ve işaretler sadeleştirilir (`ç ğ ö ş ü â î û` → `c g o s u a i u`).
- `a-z` ve `0-9` dışındaki tüm karakterler atılır; boşluk, tire ve kesme işaretleri sonucu etkilemez (`"baş üstüne"` ve `"BASUSTUNE"` aynı kabul edilir).

Her sorunun bir kanonik cevabı ve `accepted_answers` tablosunda ek kabul edilen cevapları bulunur. Sunucu, normalize edilmiş girdiyi bu kümeyle karşılaştırır.

## Teknoloji yığını

- Next.js 16 (App Router), React 19, TypeScript
- PostgreSQL 16, Drizzle ORM ve `drizzle-kit` migration'ları
- Auth.js v5 (`next-auth`) — veritabanı oturumları ve Google OAuth girişi
- Tailwind CSS v4
- Vitest
- Web Audio API

## Proje yapısı

- `app/` — sayfalar ve API rotaları (`play/`, giriş sayfası `login/`, üye incelemesi `review/`, moderasyon ve yönetici panelleri `moderation/`, API uç noktaları `api/`)
- `lib/` — oyun akışı, cevap eşleştirme, hız limitleri, moderasyon kuralları, oturum ve yetki yardımcıları
- `db/` — Drizzle şeması, migration'lar, cevap normalizasyonu, seed ve ipucu eşitleme komutları
- `tests/` — uçtan uca/entegrasyon testleri ve test destek yardımcıları (veritabanı koruması dahil); birim testler ilgili modüllerin yanındadır
- `tools/` — sözlük kaynaklarından ipucu havuzu üreten Python betikleri
- `data/` — minimal örnek ipucu dosyası (`data/sample_clues.jsonl`)
- `types/` — Auth.js tip genişletmeleri
- `auth.ts` — Auth.js yapılandırması
- `Dockerfile`, `docker-compose.yml`, `compose.production.yml` — yerel veritabanı ve üretim yığını

## Yerel kurulum

Gereksinimler: Node.js 24, Docker.

1. `.env.example` dosyasını `.env` olarak kopyalayıp doldurun (`cp .env.example .env`). `DATABASE_URL` içindeki kullanıcı, parola, veritabanı adı ve `POSTGRES_HOST_PORT` (varsayılan `55432`) değerleri `POSTGRES_*` değişkenleriyle aynı olmalıdır. `AUTH_SECRET` için `npx auth secret` çalıştırabilirsiniz.
2. PostgreSQL'i başlatın:
   ```bash
   docker compose up -d
   ```
3. Bağımlılıkları yükleyin:
   ```bash
   npm ci
   ```
4. Tabloları oluşturun:
   ```bash
   npm run db:migrate
   ```
5. Örnek ipuçlarını yükleyin (`data/sample_clues.jsonl` dosyasını okur):
   ```bash
   npm run db:seed
   ```
6. Geliştirme sunucusunu başlatın ve http://localhost:3000 adresini açın:
   ```bash
   npm run dev
   ```

Giriş için Google OAuth kullanılır. Yerelde Google yapılandırması olmadan giriş yapmak için `.env` dosyasına `ALLOW_DEV_LOGIN=1` ekleyebilirsiniz; `/login` sayfasında parolasız geliştirici girişi görünür (`NODE_ENV=production` ortamında kapalıdır). Moderatör ve yönetici yetkileri `users.role` sütunundan (`user`, `moderator`, `admin`) SQL ile atanır.

Diğer komutlar: `npm run build`, `npm start`, `npm run db:generate`, `npm run db:studio`, `npm run db:sync-clues` (varsayılan olarak dry-run) ve `npm run db:reset-pilot` (varsayılan olarak dry-run). PowerShell'de `--` sonrası bayrakları `npm run db:seed '--' dosya.jsonl` şeklinde tırnak içine alın.

## Testler

```bash
npm test
```

Vitest test paketini çalıştırır. Veritabanı testleri geçici veritabanları kullanır ve kurulum sırasında migration'ları uygular. `DATABASE_URL` içindeki kullanıcının 2. adımdaki yerel PostgreSQL örneğinde veritabanı oluşturma yetkisi olmalıdır. `tests/support/database-guard.ts` koruması, `NODE_ENV=production` ise veya `DATABASE_URL` `localhost`/loopback/Unix soketi dışında bir hedefi gösteriyorsa veritabanı testlerinin çalışmasını reddeder.

## Veri araçları (`tools/`)

`tools/` altındaki Python betikleri sözlük kaynaklarından ipucu havuzu hazırlamak içindir; oyunu çalıştırmak için gerekli değildir. Çalışma zamanında ipuçları PostgreSQL veritabanında tutulur.

- `tdk_extractor.py` — TDK Türkçe sözlük verisini harf bazlı JSONL dosyalarına aktarır.
- `tdk_refine.py` — Çıktıyı oynanabilir aday havuzuna süzer; döngüsel/türemiş tanımları eler ve cevap sızıntılarını işaretler.
- `wn_extractor.py` — Open English WordNet verisini sıklık bilgisiyle JSONL olarak çıkarır.
- `wn_refine.py` — WordNet çıktısını oynanabilir İngilizce adaylara süzer ve zorluk atar.
- `validate_clues.py` — Üretilen ipucu dosyalarını içe aktarmadan önce kaynak sözlüğe karşı doğrular.

Tam ipucu havuzu bu depoya dahil değildir; `data/sample_clues.jsonl` yalnızca minimal bir örnek içerir.

## Lisans

[MIT](LICENSE)
