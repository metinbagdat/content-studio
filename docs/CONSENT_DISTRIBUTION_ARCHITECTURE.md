# İzinli İçerik Dağıtım Sistemi ve Kitle Veritabanı Mimarisi

> **Marka:** egitim.today / learnconnect.net · **Uygulama:** Content Studio (`studio.egitim.today`, `metinbagdat/content-studio`)
> **Durum:** Tasarım tamamlandı, Faz 1 (veritabanı, açılış sayfaları, çift onay, admin görünümü, toplu gönderim güvenlik kapısı) taslak PR olarak uygulanıyor.

---

## 1. Amaç ve Kapsam

Content Studio üzerinde üretilen içeriklerin (yazı, kullanım videosu, podcast, sosyal medya gönderisi, rehber/PDF bağlantıları) **öğrenci, veli, öğretmen, kurum (okul/dershane) ve üniversite** hedef kitlelerine **yalnızca açık rıza (opt-in) ile** ve **resmi platform API'leri** üzerinden ulaştırılması hedeflenir.

Temel ilkeler:
- **İzinsiz iletişim yok:** Kazıma (scraping), üçüncü taraftan liste satın alma veya izni olmayan kişilere mesaj gönderimi kesinlikle yasaktır.
- **KVKK (6698) ve 6563 sayılı ETK / İYS uyumu:** Vergi numarası ve İYS (İleti Yönetim Sistemi) kaydı tamamlanana kadar toplu/ticari e-posta ve SMS gönderimleri kod düzeyinde çift güvenlik bayrağıyla (`DISTRIBUTION_BULK_SEND_ENABLED=false`, `DISTRIBUTION_IYS_VERIFIED=false`) kapalı tutulur.
- **Şimdi açık olan akışlar:** (1) Rol bazlı açılış sayfalarından açık rıza toplama ve delil kaydı, (2) kullanıcının başlattığı bireysel çift-onay (double opt-in) doğrulama e-postası, (3) sahibin kendi sosyal medya hesaplarına/sayfalarına/kanallarına organik paylaşım.
- **Sıfır ek maliyet:** Yalnızca ücretsiz planlar kullanılır; Vercel ücretsiz plan cron sınırı nedeniyle `vercel.json` içine yeni cron eklenmez (`"crons": []` korunur).

---

## 2. Veritabanı Konumu Kararı ve Güvenlik

**Karar:** Kitle ve izin veritabanı, LearnCon'un üretim Supabase projesinde (`byghnzxatojxsmrgfcmq`) değil, **Content Studio'nun kendi PostgreSQL (Supabase) veritabanında** (`packages/db/prisma/schema.prisma`) tutulur.

**Gerekçeler:**
1. **KVKK amaçla sınırlılık ve veri izolasyonu:** LearnCon veritabanı LMS/eğitim hesabı verilerini (sınav, ilerleme, okul ilişkisi) tutar. Pazarlama ve içerik dağıtım izinlerinin ayrı tutulması amaçların karışmasını önler, silme/geri çekme taleplerini sadeleştirir.
2. **Üretim riski sıfır:** LearnCon üretim veritabanında şema veya RLS değişikliği yapılmaz.
3. **İçerik varlıklarıyla doğrudan ilişki:** Dağıtım kampanyaları ve gönderim kayıtları doğrudan Content Studio'daki `DerivedContent` ve `SocialMediaAccount` kayıtlarıyla ilişkilendirilebilir.
4. **En az ayrıcalık (RLS):** Tüm yeni tablolarda PostgreSQL Row Level Security (`ENABLE ROW LEVEL SECURITY`) açılır ve `anon` / `authenticated` rollerinden `REVOKE ALL` ile tüm yetkiler kaldırılır. Veritabanına yalnızca sunucu tarafı Prisma (`DATABASE_URL`) erişir.
5. **Gelecekte LearnCon entegrasyonu:** Bir LearnCon kullanıcısı uygulama içinden egitim.today bültenine açık rıza verirse, LearnCon sunucudan sunucuya doğrulamalı webhook ile Content Studio'ya kayıt iletir (`sourcePage = 'learncon_optin'`).

---

## 3. Veri Modeli

### Faz 1'de Oluşturulan Çekirdek Tablolar

| Tablo | Amaç | Önemli Alanlar |
|---|---|---|
| `AudienceContact` | Kitle veritabanının ana kişi tablosu | `id`, `email` (unique), `fullName`, `phone?`, `audienceRole` (`OGRENCI` / `VELI` / `OGRETMEN` / `KURUM` / `UNIVERSITE`), `status` (`PENDING_CONFIRMATION` / `ACTIVE` / `UNSUBSCRIBED` / `DELETED`), `isMinor`, `guardianName?`, `guardianEmail?`, `organizationName?`, `city?`, `gradeLevel?`, `sourcePage`, `utmSource/Medium/Campaign`, `unsubscribeTokenHash`, `unsubscribedAt` |
| `AudienceSegment` | Dinamik veya sabit hedef segmentler | `id`, `slug` (unique, örn. `ogrenci`, `veli`, `ogretmen`, `kurum`, `universite`), `name`, `audienceRole`, `description`, `isActive` |
| `ContactSegmentMembership` | Kişi ↔ Segment çoktan-çoğa eşleşmesi | `contactId`, `segmentId`, `assignedAt`, `assignedBy` (`opt_in` / `admin` / `rule`) |
| `ConsentTextVersion` | Sürümlü KVKK aydınlatma ve açık rıza metinleri | `id`, `code`, `version` (örn. `1.0.0`), `audienceRole?`, `channel`, `title`, `bodyMarkdown`, `sha256Hash`, `isActive`, `publishedAt` |
| `ContactConsent` | Kanal bazlı izin kaydı ve KVKK delilleri | `contactId`, `channel` (`EMAIL` / `WHATSAPP` / `TELEGRAM` / `SMS` / `SOCIAL_DM`), `status` (`PENDING` / `GRANTED` / `WITHDRAWN`), `consentTextVersionId`, `sourcePage`, `ipHash`, `userAgentHash`, `doubleOptInTokenHash`, `doubleOptInExpiresAt`, `confirmedAt`, `withdrawnAt`, `withdrawnReason`, `guardianConfirmed`, `iysStatus` (`NOT_APPLICABLE` / `PENDING_REGISTRATION` / `REGISTERED` / `REVOKED`) |
| `UnsubscribeEvent` | Tek tık abonelikten çıkma ve rıza geri çekme kayıtları | `id`, `contactId`, `channel`, `reason?`, `source` (`one_click_link` / `list_unsubscribe_post` / `web_form` / `admin`), `ipHash`, `userAgentHash`, `createdAt` |
| `DistributionAuditLog` | KVKK denetim izi (değiştirilemez olay kaydı) | `id`, `contactId?`, `action`, `actor` (`public` / `admin` / `system`), `metadata` (JSON), `ipHash?`, `createdAt` |

### Faz 2–3'te Eklenecek Dağıtım Tabloları

| Tablo | Amaç |
|---|---|
| `ChannelAccount` (mevcut `SocialMediaAccount` genişletmesi) | Bağlı sosyal medya OAuth hesapları ve e-posta gönderim profilleri |
| `DistributionCampaign` | `DerivedContent` bağlantılı dağıtım kampanyası (hedef segmentler, kanal, durum, onay, feature-flag kontrolü) |
| `DistributionDelivery` | Tekil gönderim izi (`campaignId`, `contactId` veya `socialPostId`, sağlayıcı mesaj ID, durum, hata, gönderim zamanı) |

**Delil Gizliliği:** Ham IP adresi ve ham User-Agent hiçbir tabloda saklanmaz; yalnızca tek yönlü SHA-256 özeti (`ipHash`, `userAgentHash`) tutulur. Çift onay ve abonelik iptal token'ları da veritabanında yalnızca SHA-256 hash olarak saklanır.

---

## 4. Temel Akışlar

### 4.1 Açılış Sayfası İzin Toplama → Çift Onay (Double Opt-In) → Segment
1. Kullanıcı rolüne uygun açılış sayfasına gelir: `/katil/ogrenci`, `/katil/veli`, `/katil/ogretmen`, `/katil/kurum` veya `/katil/universite` (genel vitrin: `/katil`).
2. KVKK aydınlatma metnini okur; önceden işaretli olmayan onay kutularını işaretler.
3. `ogrenci` rolünde kullanıcı 18 yaş altı olduğunu belirtirse **veli adı, veli e-posta adresi ve veli açık rıza onayı** zorunlu hale gelir; eksikse sunucu `400` döner.
4. `POST /api/distribution/opt-in` isteği kişi kaydını (`PENDING_CONFIRMATION`) ve kanal iznini (`PENDING`) oluşturur, `ConsentTextVersion` sürümünü bağlar, `ipHash`/`userAgentHash` kaydeder, `DistributionAuditLog` yazar.
5. Yalnızca bireysel **çift onay (double opt-in)** doğrulama e-postası gönderilir (sağlayıcı yapılandırılmamışsa `noop` modunda gerçek e-posta çıkmaz). E-postada hem onay bağlantısı (`/api/distribution/confirm?token=...`) hem tek tık abonelik iptal bağlantısı bulunur.
6. Kullanıcı bağlantıya tıkladığında izin `GRANTED`, kişi `ACTIVE` olur, rolüne karşılık gelen varsayılan segmente atanır ve `/katil/onay?status=ok` sayfasına yönlendirilir.

### 4.2 Tek Tık Abonelikten Çıkma (One-Click Unsubscribe)
- Her e-postada `List-Unsubscribe` ve `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (RFC 8058) başlıkları ile görünür iptal bağlantısı bulunur.
- `GET/POST /api/distribution/unsubscribe` veya `/abonelik-iptal` formu üzerinden izin anında `WITHDRAWN` olur, `UnsubscribeEvent` ve `DistributionAuditLog` kaydedilir.

### 4.3 İçerik Kaydından Sosyal Medya Organik Paylaşımı (Mevcut + Faz 2)
- `DerivedContent` (onaylı içerik) → hedef segment eşleşmesi → sahibin kendi OAuth bağlı `SocialMediaAccount` hesaplarına (`SocialMediaPost`) paylaşım.
- Kişisel takipçilere otomatik DM veya izinsiz etiketleme yapılmaz; yalnızca sahibin kendi profil/sayfa/kanallarına organik içerik yayınlanır.

### 4.4 E-posta Bülten / Toplu Gönderim Akışı (Feature Flag ile Kapalı)
- `POST /api/admin/distribution/campaigns/send` ve e-posta sağlayıcı katmanı iki bayrağı birden zorunlu kılar:
  - `DISTRIBUTION_BULK_SEND_ENABLED="true"`
  - `DISTRIBUTION_IYS_VERIFIED="true"`
- İkisi birden `true` olmadıkça toplu gönderim `403` ile reddedilir ve sağlayıcıya hiçbir istek gitmez.

---

## 5. Platform Matrisi (Resmi API'ler, Gereksinimler ve Ücretsiz Limitler)

| Platform | Resmi API & Bağlantı | Gerekli Onay / Doğrulama | Ücretsiz Plan Limitleri | Durum (Content Studio) |
|---|---|---|---|---|
| **X (Twitter)** | X API v2 (OAuth 2.0 PKCE) | Developer Portal Free/Basic uygulama kaydı; kendi hesabı | Free: ~500 gönderi/ay (sadece yazma ağırlıklı; okuma kısıtlı) | OAuth + yayın kodu mevcut (`lib/social/`) |
| **Facebook Page** | Meta Graph API (OAuth) | Meta App Review (`pages_manage_posts`, `pages_show_list`), Gizlilik/Koşul URL'leri | Ücretsiz (sayfa rate limit dahilinde) | OAuth + yayın kodu mevcut; App Review gerekiyor |
| **Instagram Business** | Meta Graph API (IG Professional hesap + FB Page bağı) | Meta App Review (`instagram_basic`, `instagram_content_publish`), IG hesabının Business/Creator olması | Ücretsiz (25–50 API gönderisi / 24 saat) | OAuth + yayın kodu mevcut; App Review gerekiyor |
| **YouTube** | YouTube Data API v3 (OAuth 2.0) | Google Cloud OAuth consent screen (video yükleme için doğrulama; doğrulamasızda videolar gizli yüklenir) | Ücretsiz: 10.000 kota birimi/gün (~6 video yükleme/gün) | OAuth + video akışı mevcut; kanal telefon doğrulaması tamamlandı |
| **Telegram** | Telegram Bot API (`@BotFather`) | Bot oluşturma + kendi kanal/grubuna yönetici ekleme (App Review yok) | Ücretsiz (kanal gönderilerinde pratikte cömert limit, ~30 mesaj/sn) | Kod mevcut (`lib/social/telegramChannel.ts`); bot token + kanal ID ile anında açılır |
| **TikTok** | TikTok Content Posting API (OAuth 2.0) | TikTok Developer App Review (onaysız: yalnızca Taslak/Inbox `video.upload`; doğrudan yayın `video.publish` için audit gerekir) | Ücretsiz (günlük gönderi sınırı uygulanır) | OAuth + `video.upload` kodu mevcut; doğrudan yayın için audit gerekir |
| **LinkedIn** | LinkedIn Share / Posts API (OAuth 2.0) | LinkedIn Developer App + "Share on LinkedIn" ürünü (kurumsal sayfa için Community Management API onayı gerekir) | Ücretsiz | OAuth + carousel/post kodu mevcut |
| **WhatsApp Business** | Meta WhatsApp Business Cloud API | **Meta İşletme Doğrulaması (Business Verification)** + onaylı mesaj şablonları + ticari kullanım koşulları | Ücretsiz katman yalnızca kullanıcı başlattığı servis konuşmalarında sınırlı; **pazarlama/duyuru mesajları konuşma başına ücretlidir** | **KAPALI tutulur** — vergi no, işletme doğrulaması ve bütçe onayı olmadan açılmaz |
| **E-posta (Pluggable)** | **Brevo REST API (varsayılan, 300/gün ücretsiz)** · Resend REST API · `noop` (API anahtarı yoksa otomatik güvenli yedek) · (mevcut Hostinger Reach kişi senkronu) | Gönderen alan adı DNS doğrulaması (SPF, DKIM, DMARC — Vercel DNS üzerinde `egitim.today`) | Resend Free: 3.000/ay (100/gün) · Brevo Free: 300/gün · Hostinger Reach: mevcut plan | Faz 1'de pluggable katman hazır; **yalnızca çift onay (double opt-in) e-postası** açık, toplu bülten kapalı |

### 5.1 Brevo Ücretsiz Kurulum ve `egitim.today` Alan Adı Doğrulaması (Varsayılan Çift Onay Sağlayıcısı)

Bireysel çift onay (double opt-in) doğrulama e-postaları için varsayılan seçili sağlayıcı **Brevo Ücretsiz Plan (günde 300 e-posta)** olarak belirlenmiştir. `BREVO_API_KEY` tanımlı değilse çalışma zamanı otomatik olarak güvenli `noop` moduna düşer ve gerçek e-posta göndermez.

Kurulum adımları (kullanıcı tarafından manuel yapılır; DNS kayıtlarına otomatik müdahale edilmez):
1. **Ücretsiz Brevo hesabı aç:** [brevo.com](https://www.brevo.com) üzerinden ücretsiz hesap oluştur (300 e-posta/gün, kredi kartı gerekmez).
2. **API anahtarı oluştur:** Brevo panelinde **SMTP & API → API Keys → Generate a new API key** adımıyla anahtarı kopyala.
3. **Ortam değişkenlerini gir (Vercel Production/Preview + yerel `.env`):**
   - `DISTRIBUTION_EMAIL_PROVIDER="brevo"`
   - `BREVO_API_KEY="xkeysib-..."`
   - `DISTRIBUTION_EMAIL_FROM="bildirim@egitim.today"`
   - `DISTRIBUTION_EMAIL_FROM_NAME="egitim.today"`
   - (Toplu gönderim bayrakları kapalı kalır: `DISTRIBUTION_BULK_SEND_ENABLED="false"`, `DISTRIBUTION_IYS_VERIFIED="false"`)
4. **Gönderen alan adını doğrula (`egitim.today`):** Brevo → **Senders, Domains & Dedicated IPs → Domains → Add a domain** ekranında `egitim.today` ekle. Brevo'nun gösterdiği **SPF**, **DKIM** (TXT/CNAME) ve **DMARC** (`_dmarc.egitim.today`) kayıtlarını **Vercel DNS** paneline manuel ekleyip Brevo üzerinden **Authenticate** ile doğrula.


### 5.2 Faz 2 Kanal Kurulum Kontrol Listesi (Env Değişkenleri)

Her kanal ilgili ortam değişkenleri girilene kadar **kapalı** kalır (`unconfigured`). Hiçbir kanaldan kişilere DM atılmaz; yalnızca sahibin kendi hesap/kanallarına organik paylaşım yapılır.

- **Telegram:** `@BotFather` ile bot aç, kanala yönetici ekle → `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHANNEL_ID`.
- **X (Twitter):** X Developer Portal (Free ~500 gönderi/ay) → `X_CLIENT_ID`, `X_CLIENT_SECRET`, isteğe bağlı `X_CALLBACK_URL` → `/admin/social` OAuth.
- **LinkedIn:** LinkedIn Developer App + Share on LinkedIn → `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET` (kurum sayfası için `LINKEDIN_ORG_POST=true`, `LINKEDIN_ORGANIZATION_ID`) → `/admin/social` OAuth.
- **YouTube:** Google Cloud OAuth 2.0 (YouTube Data API v3, 10.000 kota/gün) → `YOUTUBE_CLIENT_ID`, `YOUTUBE_CLIENT_SECRET`, doğrulanana kadar videolar özel kalır (`YOUTUBE_VERIFIED_APP="false"`) → `/admin/social` OAuth.
- **Facebook Page + Instagram Business:** Meta Developer App + App Review (`pages_show_list`, `pages_manage_posts`, `instagram_basic`, `instagram_content_publish`) → `META_APP_ID`, `META_APP_SECRET`, isteğe bağlı `META_PAGE_ID` → `/admin/social` OAuth.
- **TikTok:** TikTok for Developers App → `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`, audit öncesi `TIKTOK_AUDITED="false"` (Taslak/Inbox `video.upload` modu) → `/admin/social` OAuth.
- **WhatsApp Business:** Meta İşletme Doğrulaması + ücretli şablon maliyeti nedeniyle **kapalı** tutulur.

---

## 6. KVKK (6698) ve 6563 Sayılı ETK / İYS Uyum Çerçevesi

1. **Veri Sorumlusu ve Şeffaflık:** Henüz resmi şirket kuruluşu tamamlanmadığından aydınlatma metninde veri sorumlusu `egitim.today / learnconnect.net (Metin Bağdat)` olarak açıkça belirtilir; şirket kuruluşu sonrası unvan ve MERSİS/vergi bilgileri yeni `ConsentTextVersion` sürümüyle (`v2.0.0`) güncellenir.
2. **Açık Rıza & Önceden İşaretli Kutu Yasağı:** Hiçbir rıza kutusu varsayılan olarak işaretli değildir. Aydınlatma metni onayı ile iletişim açık rızası ayrı kutulardır.
3. **18 Yaş Altı Öğrenciler (Çocukların Kişisel Verileri):** `ogrenci` açılış sayfasında yaş kontrolü bulunur. 18 yaş altı öğrenciler için veli/vasi adı, veli e-posta adresi ve veli açık rıza onayı zorunludur.
4. **Veri Minimizasyonu ve Delil Saklama:** Yalnızca amaca uygun alanlar toplanır. İzin delili olarak: kanal, zaman damgası, kaynak sayfa, metin sürümü (`ConsentTextVersion`), `ipHash`, `userAgentHash`, çift onay zamanı ve geri çekme zamanı saklanır.
5. **6563 Sayılı Kanun ve İYS (İleti Yönetim Sistemi):** Ticari elektronik ileti (toplu bülten, tanıtım, kampanya e-postası/SMS/arama) göndermek için İYS kaydı zorunludur ve İYS kaydı vergi numarası gerektirir. Bu nedenle:
   - Toplu gönderim varsayılan olarak **kapalıdır** (`DISTRIBUTION_BULK_SEND_ENABLED=false` ve `DISTRIBUTION_IYS_VERIFIED=false`).
   - Her rıza kaydında `iysStatus` alanı tutulur (`PENDING_REGISTRATION`); vergi numarası ve İYS hesabı açıldığında mevcut rızalar İYS'ye aktarılarak `REGISTERED` durumuna alınır.
6. **İlgili Kişi Hakları (KVKK m. 11):** Tek tık abonelikten çıkma hemen çalışır; veri dışa aktarma (admin CSV) Faz 1'de, self-servis silme/anonimleştirme Faz 4'te yer alır.

---

## 7. Maliyet ve Operasyon Kısıtları

- **Ücretli sağlayıcı yok:** Resend/Brevo ücretsiz katmanları ve mevcut ücretsiz sosyal API kotaları kullanılır; WhatsApp gibi ücretli kanallar kapalı kalır.
- **Yeni Vercel Cron yok:** `vercel.json` içindeki `"crons": []` kuralı korunur. Zamanlama gerektiren işler mevcut manuel tetiklemeler veya günlük operasyon betiğine (`npm run ops:daily`) eklenir.
- **Minimum GitHub Actions maliyeti:** Yeni CI iş akışı eklenmez; tüm yeni birim testleri mevcut `npm test` (Vitest, DB'siz/ağsız) içine dahil edilir.

---

## 8. Faz Planı

- **Faz 1 (Bu PR — Temel Altyapı & İzin Toplama):** Prisma şeması + RLS migration, 5 hedef kitle açılış sayfası (`/katil/[role]`), KVKK aydınlatma + 18 yaş altı veli onayı, çift onaylı e-posta doğrulama (pluggable sağlayıcı), tek tık abonelik iptali (`/abonelik-iptal`), admin kişi/izin listesi ve CSV dışa aktarma (`/admin/audience`), toplu gönderim çift güvenlik kapısı, birim testleri.
- **Faz 2 (Organik Sosyal Medya Dağıtım Köprüsü):** Onaylı `DerivedContent` kayıtlarının hedef segmentlere göre sahibin bağlı sosyal medya hesaplarına (X, FB, IG, YouTube, Telegram, TikTok, LinkedIn) planlı/manuel dağıtımı ve platform bazlı yayın/durum takibi.
- **Faz 3 (E-posta Bülten Motoru & İYS Hazırlık):** `DistributionCampaign` ve `DistributionDelivery` tabloları, rol bazlı bülten şablonları, önizleme/dry-run, İYS toplu aktarım CSV/API hazırlığı (toplu gönderim hâlâ feature flag arkasında).
- **Faz 4 (İYS Sonrası Canlı Aktivasyon, KVKK Self-Servis & Analitik):** Vergi no + İYS aktivasyonu sonrası toplu gönderim açılışı, KVKK self-servis silme/anonimleştirme akışı, WhatsApp Business Cloud API değerlendirmesi (bütçe + işletme doğrulaması sonrası), dönüşüm/etkileşim raporları.
