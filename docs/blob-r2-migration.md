# Vercel Blob boyutunu Vercel üzerinde küçültme: envanter → yerel yedek → gözden geçirilmiş silme (Türkçe kılavuz)

Bu kılavuz **Metin'in Windows makinesinde** (`C:\Users\mb\content-studio`) çalıştırılır. content-studio **Vercel'de kalır**; R2 şimdilik **gerekli değil** (isteğe bağlı/ileride, en alttaki bölüm).
Hiçbir komut Blob'a **yazmaz**; yalnız en sondaki `blob:delete-orphans --confirm` siler. Hepsi ücretsiz planlarla yapılır.

> Bağlam: Hobby Blob deposu `content-studio-blob` ≈ 914,8 MB / 1 GB, 1.576 nesne. Hobby limiti aşılırsa **Blob erişimi 30 gün kapanır**
> ([Vercel Blob Pricing → Hobby](https://vercel.com/docs/vercel-blob/usage-and-pricing)). Silme ücretsizdir; `list` Advanced Operation sayılır (1000 nesne/çağrı).

## Ana yol (sırayla)

| # | Komut | Ne yapar |
| --- | --- | --- |
| 0 | `$env:BLOB_UPLOADS_PAUSED = "1"` | (isteğe bağlı) toplu yerel yüklemeleri durdurur |
| 1 | `npm run blob:inventory -- --db-env-file=.env.prod.pull` | Salt-okunur envanter + sınıflandırma (R2 ayarı **gerekmez**) |
| 2 | `npm run blob:local-backup -- --dir=I:\blob-backup --dry-run` | Yedek planı (ne kadar indirilecek) |
| 3 | `npm run blob:local-backup -- --dir=I:\blob-backup` | Tüm blob'ları yerel klasöre indirir (tekrar çalıştırmak güvenli) |
| 4 | CSV'yi gözden geçir, `sil` kolonuna `evet` yaz | Elle onay |
| 5 | `npm run blob:delete-orphans -- --csv=blob-r2-out\blob-inventory.csv --verify=local --backup-dir=I:\blob-backup` | **Dry-run** (varsayılan) |
| 6 | aynı komut + `--confirm` | Gerçek silme (≤100/çalıştırma, 20'şerli gruplar) |

## 0. Hazırlık (bir kez)

```powershell
cd C:\Users\mb\content-studio
git fetch origin
git checkout main
git pull
npm install
```

`.env` dosyanızda `BLOB_READ_WRITE_TOKEN` (gerçek değer, `[SENSITIVE]` değil) olmalı. Prod DB adresi için:
`npx vercel env pull .env.prod.pull --environment=production`. **Hiçbir anahtarı/token'ı bana veya PR'a yapıştırmayın**; yalnızca özet dosyalarını yapıştırın.

## 1. Büyümeyi durdur (isteğe bağlı ama önerilir)

```powershell
$env:BLOB_UPLOADS_PAUSED = "1"      # bu PowerShell oturumu için
# kalıcı: setx BLOB_UPLOADS_PAUSED 1   (yeni pencere açın); geri almak: Remove-Item Env:BLOB_UPLOADS_PAUSED
```

Etkilenenler: `ops:daily` video/audio/drain adımları, `prod-video-drain`, `prod-audio-drain`, `upload-videos-to-blob`, `upload-audio-to-blob`, `push-local-video-to-prod-blob`, `regenerate-podcasts`, `regenerate-and-publish-youtube`, `prod-media-drain drain*`.
**Etkilenmeyenler:** admin panelinden yükleme ve Vercel'deki üretim sunucusunun kendi ürettikleri; büyüme tamamen durmaz, yalnız toplu yerel boşaltmalar durur.

## 2. Envanter (salt-okunur, R2 gerekmez)

```powershell
npm run blob:inventory -- --db-env-file=.env.prod.pull
```

- Blob'lar **prod** veritabanına bağlıdır; yerel Docker DB yanlış sonuç verir, betik reddeder. `--db-env-file` yalnız `DATABASE_URL/DIRECT_URL` alır.
- Maliyet: ~2 `list` çağrısı. DB tarafı yalnız eşleşmeleri döndürür (Supabase egress'i çok küçük).
- Taranan: `public` şemadaki tüm text/varchar/json/jsonb (ve dizi) kolonları (token/secret/password hariç) + yayınlanmış WordPress içeriği (`wp.egitim.today`; taslaklar taranamaz; atlamak için `--no-wp`).
- Sınıflar: **referenced** (DB'de referans var), **orphan** (hiçbir yerde referans yok, ≥48 saat eski, anahtar `videos|audio|images/{uuid}.ext`), **belirsiz** (şüpheli her durum). **Belirsiz asla orphan sayılmaz.**
- Çıktı: `blob-r2-out\blob-inventory.csv` (`;` ayraçlı, UTF-8 BOM) ve `blob-r2-out\blob-inventory-summary.txt`.

**Bana yapıştırın:** `blob-inventory-summary.txt` (anahtar/token içermez).

### Günlük rapor: `ops:daily health`

`npm run ops:daily -- health` (salt-okunur kol) artık `[blob]` satırlarıyla toplam boyutu ve **yaklaşık** bağlı/sahipsiz/belirsiz sayısını yazar (2 list çağrısı, yeni cron/workflow yok). WordPress taranmadığı için sayım yaklaşıktır; kesin liste için `blob:inventory`. Kapatmak: `--no-blob`.

## 3. Yerel yedek (yalnız indirme; Blob'a dokunmaz)

```powershell
npm run blob:local-backup -- --dir=I:\blob-backup --dry-run     # plan
npm run blob:local-backup -- --dir=I:\blob-backup --limit=5     # (isteğe bağlı) 5 nesneyle deneme
npm run blob:local-backup -- --dir=I:\blob-backup               # tam yedek
npm run blob:local-backup -- --dir=I:\blob-backup --verify-only # yalnız sayı + bayt doğrulaması
```

- Anahtar yolları korunur (`I:\blob-backup\videos\…`, `audio\…`, `images\…`). **İdempotent:** aynı yol + aynı boyut varsa atlanır; farklıysa yeniden indirilir. Dosyalar `.part` olarak yazılıp tamamlanınca yeniden adlandırılır (yarım dosya kalmaz).
- **Blob maliyeti:** her nesne bir kez indirilir → ilk tam çalıştırmada ≈ **0,9 GB Blob Data Transfer** (Hobby: 10 GB). Yeniden çalıştırmalar yalnız eksikleri indirir. `--concurrency=2` ile bellek/ağ yükü azaltılabilir (varsayılan 3).
- Sonunda klasör yeniden taranır; **dosya sayısı ve toplam bayt Blob ile eşleşmeli**. Çıktı: klasörde `_backup-summary.txt`, `_backup-manifest.csv` (kopya: `blob-r2-out\local-backup-summary.txt`). Çıkış kodu 2 = eksik var, komutu tekrar çalıştırın.

**Bana yapıştırın:** `_backup-summary.txt`.

## 4. Sahipsizleri silme (HENÜZ ÇALIŞTIRMAYIN — önce Adım 2 ve 3 çıktılarını paylaşın)

1. `blob-inventory.csv` dosyasını Excel/Sheets'te açın, **orphan** satırlarını gözden geçirin. Onayladığınız satırların `sil` kolonuna `evet` yazın; CSV (UTF-8) kaydedin.
2. **Dry-run** (varsayılan, hiçbir şey silmez):
```powershell
npm run blob:delete-orphans -- --csv=blob-r2-out\blob-inventory.csv --verify=local --backup-dir=I:\blob-backup
```
3. Gerçek silme yalnız **açık onayla**: aynı komuta `--confirm` eklenir. Kodda zorunlu kurallar: yalnız `sil` işaretli **orphan** satırlar; `referenced` asla; `belirsiz` yalnız `--include-belirsiz` ile; her anahtar **yedekte aynı boyutla** bulunmalı (yerel dosya canlı kontrol edilir); 20'şerli gruplar, grup arası 1 sn, çalıştırma başına `--max=100`; günlük: `blob-r2-out\deleted-log.csv`.
   - Doğrulama modu: R2 ayarı yoksa **yerel** (varsayılan); `--verify=r2` yalnız dört `R2_*` değişkeni varsa. `--backup-dir` yerine `BLOB_BACKUP_DIR` da kullanılabilir.

## Kök neden düzeltmesi: yeni sahipsizler oluşmasın

Eski dosyalar, her yeniden üretimde **yeni** `MediaFile` id'si (= yeni Blob anahtarı) oluşup satırın silinmesi ama dosyanın hiç silinmemesi yüzünden birikti.
Artık `lib/media/blobCleanup.ts` ortak yardımcısı tüm MediaFile/DerivedContent/ContentSource silme-değiştirme noktalarında kullanılır:

- Önce **DB değişikliği** başarılı olur, sonra blob silinir; hata olursa yalnız loglanır, akışı bozmaz.
- Yalnız **bizim Blob host'umuzdaki** URL'ler (`BLOB_STORE_ID` veya token'dan türetilir) silinir; başka host'a dokunulmaz.
- DB'de **başka herhangi bir yerde** (makale metni, sosyal gönderi, kuyruk payload'ı…) anahtar veya uuid hâlâ geçiyorsa blob **korunur**.
- `DerivedContent`/`ContentSource` silinince cascade ile giden satırların blob'ları da temizlenir; DB kaydı başarısız yüklemeden kalan `{id}` anahtarı da denenir.
- Yerel (localhost) DB ile çalışırken atlanır (prod'un neye referans verdiğini bilemez); bilerek açmak için `BLOB_CLEANUP_ALLOW_LOCAL=1`. Acil kapatma: `BLOB_CLEANUP_DISABLED=1`.
- `lib/media/blobCleanup.guard.test.ts` statik koruma testi: yardımcı dışında `mediaFile/derivedContent/contentSource.delete(Many)`, bu tablolara ham `DELETE FROM` veya `@vercel/blob del` kullanımı testi **kırar**.

**Kapsam dışı:** halihazırdaki sahipsizler (yukarıdaki envanter→yedek→silme akışı), DB'yi doğrudan SQL ile silmek, Vercel'de sunucusuz üretimin yeni dosya yazması.

**"Gönderilen/yayınlanan postlar Blob'u azaltmaz mı?"** Hayır: yayından sonra hiçbir şey silinmez. YouTube/sosyal yayın sonrası video silmek **isteğe bağlı bir ileri politika** olarak not edilmiştir, uygulanmamıştır: yeniden yayın, başka platformlar ve `fileUrl` referansı bozulur.

## Sorun giderme

| Belirti | Çözüm |
| --- | --- |
| `BLOB_READ_WRITE_TOKEN gerekli` | `.env` içinde gerçek token'ı kontrol edin; `[SENSITIVE]` olamaz. |
| `DATABASE_URL yerel Docker gibi…` | `--db-env-file=.env.prod.pull` ile prod URL'sini verin. |
| `Yerel doğrulama için --backup-dir… gerekli` | `--backup-dir=I:\blob-backup` ekleyin. |
| Blob indirme `HTTP 403` | Hobby limiti aşılmış olabilir (mağaza bloklu). Dashboard → Storage → Blob banner'ını kontrol edin. |
| Yedek çıkış kodu 2 | Komutu tekrar çalıştırın; yalnız eksikler indirilir. |
| WordPress taraması başarısız | Orphan adayları otomatik *belirsiz* olur; ağı kontrol edin veya `--no-wp` . |

## İsteğe bağlı / ileride: Cloudflare R2

Şimdilik **gerekli değil**. İleride ikinci bir yedek/depo istenirse (R2 ücretsiz katman: 10 GB-ay Standard depolama, 1 milyon Class A, 10 milyon Class B, çıkış ücretsiz — [R2 Pricing](https://developers.cloudflare.com/r2/pricing/)):

1. Dashboard → R2 → bucket `content-studio-media` (Standard, özel) — [Create buckets](https://developers.cloudflare.com/r2/buckets/create-buckets/); Object Read & Write API token (yalnız bu bucket) — [API tokens](https://developers.cloudflare.com/r2/api/tokens/).
2. `.env`: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET` (EU bucket ise `R2_JURISDICTION=eu`).
3. `npm run blob:r2-backup -- --dry-run`, ardından `npm run blob:r2-backup` (aynı idempotent/doğrulamalı akış, ≈ 0,9 GB Blob transferi); silmede `--verify=r2` kullanılır.

## Kaynaklar (resmi)

- Vercel Blob fiyat/limit: https://vercel.com/docs/vercel-blob/usage-and-pricing
- Vercel Blob SDK (list/del): https://vercel.com/docs/vercel-blob/using-blob-sdk
- R2 fiyatlandırma: https://developers.cloudflare.com/r2/pricing/
- R2 API token: https://developers.cloudflare.com/r2/api/tokens/
- R2 S3 API uyumluluğu: https://developers.cloudflare.com/r2/api/s3/api/
