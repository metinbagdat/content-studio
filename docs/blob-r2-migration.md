# Vercel Blob → Cloudflare R2: yedek, envanter, güvenli temizlik (Türkçe çalıştırma kılavuzu)

Bu kılavuz **Metin'in Windows makinesinde** (`C:\Users\mb\content-studio`) çalıştırılır. Hiçbir komut Blob'a **yazmaz/silmez**,
sadece `blob:delete-orphans --confirm` (en sonda, isteğe bağlı) siler. Ücretsiz planlar yeterlidir (R2 ücretsiz katman: 10 GB-ay depolama,
1 milyon Class A, 10 milyon Class B işlem, çıkış (egress) ücretsiz — [R2 Pricing](https://developers.cloudflare.com/r2/pricing/)).

> Bağlam: Hobby Blob deposu `content-studio-blob` ≈ 914,8 MB / 1 GB, 1.576 nesne. Hobby limiti aşılırsa **Blob erişimi 30 gün kapanır**
> ([Vercel Blob Pricing → Hobby](https://vercel.com/docs/vercel-blob/usage-and-pricing)). Bu yüzden önce **yedek**, sonra temizlik.

## 0. Hazırlık (bir kez)

```powershell
cd C:\Users\mb\content-studio
git fetch origin
git checkout feat/blob-r2-backup-prep      # draft PR dalı; main'e dokunmaz
npm install                                # yeni bağımlılık: aws4fetch (küçük, SigV4)
```

`.env` dosyanızda şunlar olmalı: `BLOB_READ_WRITE_TOKEN` (gerçek değer, `[SENSITIVE]` değil) ve R2 değişkenleri (aşağıda, Adım 1).
**Hiçbir anahtarı/token'ı bana veya PR'a yapıştırmayın**; yalnızca komut çıktılarını (özet dosyaları) yapıştırın.

## 1. Büyümeyi durdur (isteğe bağlı ama önerilir)

```powershell
$env:BLOB_UPLOADS_PAUSED = "1"      # bu PowerShell oturumu için
# kalıcı: setx BLOB_UPLOADS_PAUSED 1   (yeni pencere açın)
# geri almak: Remove-Item Env:BLOB_UPLOADS_PAUSED
```

Etkilenen yerel/toplu komutlar (mesaj yazıp çıkar, hata vermez): `ops:daily` video/audio/drain adımları, `prod-video-drain`, `prod-audio-drain`, `upload-videos-to-blob`, `upload-audio-to-blob`, `push-local-video-to-prod-blob`, `regenerate-podcasts`, `regenerate-and-publish-youtube`, `prod-media-drain drain*`.
**Etkilenmeyenler:** admin panelinden normal yükleme (`/api/media/blob-upload`) ve Vercel'deki üretim sunucusunun kendi ürettiği görsel/ses/video. Yani büyüme *tamamen* durmaz; sadece toplu yerel boşaltmalar durur.

## 2. Cloudflare R2: bucket ve API token (Dashboard)

1. [Cloudflare Dashboard](https://dash.cloudflare.com) → **Storage & databases → R2 object storage → Overview**. R2 aboneliği yoksa checkout'u tamamlayın (ücretsiz katman içinde ücret çıkmaz) — [Get started](https://developers.cloudflare.com/r2/get-started/).
2. **Create bucket** → ad: `content-studio-media` (küçük harf, rakam, tire; 3–63 karakter), sınıf **Standard** (ücretsiz katman yalnız Standard için geçerli). Bucket'ı **public yapmayın** (varsayılan özel). Kaynak: [Create new buckets](https://developers.cloudflare.com/r2/buckets/create-buckets/). Menü adları arayüze göre değişebilir.
   - Alternatif: `npx wrangler r2 bucket create content-studio-media`.
3. **Account ID**: R2 Overview sayfasında sağdaki *Account Details* bölümünde.
4. **API token**: R2 Overview → *Account Details* → **API Tokens → Manage** → **Create Account API token** → izin **Object Read & Write** → *Specify bucket(s)* ile yalnız `content-studio-media` → oluştur. **Access Key ID** ve **Secret Access Key** yalnız bir kez gösterilir; kaydedin. Kaynak: [R2 Authentication / API tokens](https://developers.cloudflare.com/r2/api/tokens/).
   - Bucket'ı AB (EU) jurisdiction ile oluşturduysanız `R2_JURISDICTION=eu` ekleyin (endpoint farklıdır, aynı sayfa).
5. `.env` dosyasına ekleyin (`.env` git'e girmez):

```
R2_ACCOUNT_ID=...
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
R2_BUCKET=content-studio-media
# R2_JURISDICTION=eu   (yalnız jurisdiction'lı bucket için)
```

## 3. Envanter (salt-okunur)

Blob'lar **prod** veritabanına bağlıdır; yerel Docker DB (localhost:5434) yanlış sonuç verir, betik reddeder. Prod DB adresi için mevcut akış:

```powershell
npx vercel env pull .env.prod.pull --environment=production
npm run blob:inventory -- --db-env-file=.env.prod.pull
```

- `--db-env-file` yalnız `DATABASE_URL/DIRECT_URL` alır; `BLOB_READ_WRITE_TOKEN` `.env` dosyasından gelir (pull dosyasında `[SENSITIVE]` olabilir, yok sayılır).
- Maliyet: ~2 `list` çağrısı (Advanced Operation; 1000 nesne/çağrı). DB tarafı yalnız eşleşmeleri döndürür (Supabase egress'i çok küçük).
- Taranan: tüm `public` şemadaki text/varchar/json/jsonb (ve dizi) kolonları (token/secret/password kolonları hariç): MediaFile.fileUrl/thumbnailUrl, SocialMediaPost.postContent/mediaUrls, DerivedContent.content/metadata, QueueJob.payload/result, ContentSource.content, …; ayrıca yayınlanmış WordPress içeriği (`wp.egitim.today` REST; taslaklar taranamaz; atlamak için `--no-wp`).
- Sınıflar: **referenced** (DB'de tam URL referansı var), **orphan** (hiçbir yerde referans yok, ≥48 saat eski, anahtar biçimi `videos|audio|images/{uuid}.ext`), **belirsiz** (satır var ama URL boş/başka, uuid DB'de başka yerde geçiyor, `/api/media/{id}` referansı, çok yeni, beklenmeyen ad, WP taraması başarısız). **Belirsiz asla orphan sayılmaz.**
- Çıktı: `blob-r2-out\blob-inventory.csv` (ayraç `;`, UTF-8 BOM, Excel uyumlu) ve `blob-r2-out\blob-inventory-summary.txt`.

**Bana yapıştırın:** `blob-r2-out\blob-inventory-summary.txt` dosyasının tamamı (anahtar/token içermez).

## 4. R2'ye yedek (yalnız kopyalama; Blob'a dokunmaz)

```powershell
npm run blob:r2-backup -- --dry-run          # plan: kaç nesne/bayt kopyalanacak
npm run blob:r2-backup -- --limit=5          # (isteğe bağlı) 5 nesneyle deneme
npm run blob:r2-backup                       # tam kopya (tekrar çalıştırmak güvenli)
npm run blob:r2-backup -- --verify-only      # yalnız sayı + bayt doğrulaması
```

- İdempotent: R2'de **aynı anahtar + aynı boyut** varsa atlanır; boyut farklıysa yeniden kopyalanır. Yollar aynen korunur (`videos/…`, `audio/…`, `images/…`).
- **Blob maliyeti:** her nesne bir kez indirilir → ilk tam çalıştırmada ≈ **0,9 GB Blob Data Transfer** (Hobby: ilk 10 GB). R2 tarafı: ~1.600 PUT (Class A, 1 milyon ücretsiz) ve birkaç liste çağrısı. Deneme/yeniden çalıştırmalar yalnız eksikleri indirir.
- Bellek: büyük videolar için `--concurrency=2` kullanabilirsiniz (varsayılan 3).
- Sonunda R2 yeniden listelenir; **nesne sayısı ve toplam bayt Blob ile eşleşmeli**. Çıktı: `blob-r2-out\r2-backup-summary.txt` ve `r2-backup-manifest.csv`. Çıkış kodu 2 ise eksik var; komutu tekrar çalıştırın.

**Bana yapıştırın:** `blob-r2-out\r2-backup-summary.txt`.

## 5. Sahipsizleri silme (HENÜZ ÇALIŞTIRMAYIN — önce Adım 3 ve 4 çıktılarını paylaşın)

1. `blob-inventory.csv` dosyasını Excel/Google Sheets'te açın, **orphan** satırlarını gözden geçirin (en büyükleri ve yüklenme tarihini kontrol edin). Silinmesini onayladığınız satırların `sil` kolonuna `evet` yazın; CSV (UTF-8) olarak kaydedin.
2. Önce **dry-run** (varsayılan, hiçbir şey silmez):
```powershell
npm run blob:delete-orphans -- --csv=blob-r2-out\blob-inventory.csv
```
3. Gerçek silme yalnız **açık onayla**: aynı komuta `--confirm` eklenir. Kurallar kodda zorunlu: yalnız `sil` işaretli ve **orphan** satırlar; `referenced` asla; `belirsiz` yalnız `--include-belirsiz` ile; her anahtar **R2'de aynı boyutla** bulunmalı (canlı HEAD kontrolü); 20'şerli gruplar, grup arası 1 sn, çalıştırma başına `--max=100` (artırılabilir); günlük: `blob-r2-out\deleted-log.csv`. Blob silme işlemleri ücretsizdir.

## Sorun giderme

| Belirti | Çözüm |
| --- | --- |
| `BLOB_READ_WRITE_TOKEN gerekli` | `.env` içinde gerçek token'ı kontrol edin; `[SENSITIVE]` olamaz. |
| `DATABASE_URL yerel Docker gibi…` | `--db-env-file=.env.prod.pull` ile prod URL'sini verin. |
| `Eksik ortam değişkenleri: R2_…` | Adım 2.5'teki dört değişkeni `.env` içine ekleyin. |
| R2 `HTTP 403` | Token izni *Object Read & Write* ve bucket kapsamı doğru mu? EU bucket ise `R2_JURISDICTION=eu`. |
| Blob indirme `HTTP 403` | Hobby limiti aşılmış olabilir (mağaza bloklu). Dashboard → Storage → Blob banner'ını kontrol edin. |
| WordPress taraması başarısız | Orphan adayları otomatik *belirsiz* olur; ağı kontrol edin veya `--no-wp` (tüm orphan'lar WP açısından doğrulanmamış kalır). |

## Kaynaklar (resmi)

- Vercel Blob fiyat/limit (Hobby sınırı aşılınca 30 gün erişim yok; silme ücretsiz; list = Advanced Operation): https://vercel.com/docs/vercel-blob/usage-and-pricing
- Vercel Blob SDK (list/del): https://vercel.com/docs/vercel-blob/using-blob-sdk
- R2 fiyatlandırma / ücretsiz katman: https://developers.cloudflare.com/r2/pricing/
- R2 bucket oluşturma: https://developers.cloudflare.com/r2/buckets/create-buckets/
- R2 API token (S3 erişim anahtarı): https://developers.cloudflare.com/r2/api/tokens/
- R2 S3 API uyumluluğu: https://developers.cloudflare.com/r2/api/s3/api/
- R2 limitler (r2.dev üretim için uygun değil, özel alan adı kullanın): https://developers.cloudflare.com/r2/platform/limits/

## Sonraki fazlar (bu PR'da yok)

Depolama soyutlaması (Blob/R2 seçilebilir), `MediaFile` URL'lerinin R2 alan adına taşınması ve MediaFile silinince dosyanın da silinmesi (kök neden düzeltmesi) ayrı PR'larda yapılacak.
