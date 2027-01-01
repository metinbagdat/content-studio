# Podcast ses yükleme ve podcast RSS

content-studio, PODCAST_SCRIPT kayıtlarına MP3 bağlar ve yayınlanmış bölümler için herkese açık bir podcast RSS 2.0 feed'i sunar.

## Uç noktalar

| Yöntem | Yol | Yetki | Açıklama |
|---|---|---|---|
| GET | `/api/podcast/audio` | `x-admin-key` | PODCAST_SCRIPT kayıtları + ses durumu + depo ayarı |
| GET | `/api/podcast/audio?id=<uuid>` | `x-admin-key` | Tek kaydın ses bilgisi |
| POST | `/api/podcast/audio` | `x-admin-key` | Sesi kayda bağlar (harici URL veya yüklenmiş Blob URL). JSON: `{ id, url, sizeBytes?, durationSeconds?, mimeType?, storage?, pathname?, originalFilename? }` |
| DELETE | `/api/podcast/audio?id=<uuid>` | `x-admin-key` | Ses bağlantısını kaldırır (Blob dosyası silinmez) |
| POST | `/api/podcast/audio/client-upload` | token isteği: `x-admin-key`; tamamlama callback'i: Vercel Blob imzası | `@vercel/blob/client` `handleUpload` — tarayıcıdan Blob'a doğrudan yükleme için istemci token'ı |
| GET | `/podcast.xml` | herkese açık | RSS 2.0 feed |
| — | `/admin/podcast` | admin arayüzü | Liste, MP3 yükleme, harici URL bağlama, kaldırma |

Ses bağlamak kaydın durumunu (DRAFT vb.) değiştirmez ve hiçbir şeyi yayınlamaz.

## Neden istemci yüklemesi?

Mevcut `/api/media/blob-upload` dosyayı fonksiyon gövdesinden geçirir; Vercel'de gövde sınırı ~4.5 MB. Podcast yüklemesi `@vercel/blob/client` `upload()` kullanır: tarayıcı önce `/api/podcast/audio/client-upload` adresinden kısa ömürlü bir istemci token'ı alır (admin anahtarıyla), sonra dosyayı doğrudan Vercel Blob'a yükler. Token yalnız `podcast-audio/{contentId}/…mp3` yoluna, `audio/mpeg` türüne ve `PODCAST_AUDIO_MAX_MB` sınırına izin verir; kayıt PODCAST_SCRIPT olmalıdır.

Akış:
1. `/admin/podcast` dosyayı seçer, tarayıcıda süreyi okur.
2. `upload('podcast-audio/{id}/{dosya}.mp3', file, { handleUploadUrl, headers: { 'x-admin-key' }, clientPayload })`.
3. Yükleme bitince tarayıcı `POST /api/podcast/audio` ile URL, boyut, süre ve mime bilgisini kayda yazar. (Yerelde Blob callback'i gelmez; prod'da `blob.upload-completed` callback'i de aynı bilgiyi idempotent olarak yazar.)

## metadata.podcastAudio

```json
{
  "url": "https://….public.blob.vercel-storage.com/podcast-audio/<id>/01-ogrenci-rehberi-<rastgele>.mp3",
  "mimeType": "audio/mpeg",
  "sizeBytes": 2715415,
  "durationSeconds": 143,
  "storage": "vercel-blob",
  "pathname": "podcast-audio/<id>/01-ogrenci-rehberi-<rastgele>.mp3",
  "originalFilename": "01-ogrenci-rehberi.mp3",
  "attachedAt": "2027-01-01T12:00:00.000Z"
}
```

Ayrıca `metadata.audioUploaded` true yapılır. Diğer metadata alanları korunur. `durationSeconds` verilmezse `metadata.duration` ("02:23") kullanılır.

## Depo seçimi ve kota riski

- `PODCAST_AUDIO_STORAGE=vercel-blob` (varsayılan): tarayıcıdan Blob'a doğrudan yükleme açık (BLOB_READ_WRITE_TOKEN gerekir). Harici URL bağlama da her zaman mümkündür.
- `PODCAST_AUDIO_STORAGE=external`: Blob'a yükleme kapalı (token isteği 409 döner). Yalnız harici https MP3 adresi bağlanır.

**Kota:** Vercel Blob ücretsiz (Hobby) depoda 1 GB sınır var; 01.01.2027 itibarıyla ~722.65/1000 MB dolu (~277 MB boş). Bu serinin 8 MP3'ü toplam ~15.3 MB, yani sığar. Ancak Blob görsel/video üretimiyle paylaşılıyor; dolarsa yüklemeler başarısız olur ve ücretsiz planda aşım ücretlendirilmez ama depolama durur. Öneri: yüklemeden önce `npm run blob:inventory` ile kullanımı kontrol edin; yer kalmazsa sesleri başka bir ücretsiz barındırmaya koyup harici URL olarak bağlayın (`storage: "external"`). Yeni ses yüklemek eskisini silmez; değiştirilen eski Blob dosyaları `/api/admin/blob-delete` ile temizlenebilir.

Harici URL koşulları: https olmalı, doğrudan MP3 vermeli (yönlendirme olabilir ama Spotify/Apple dosyayı indirebilmeli), `Content-Type: audio/mpeg`, byte-range desteklemeli. `sizeBytes` verilmezse bölüm feed'e girmez (enclosure length zorunlu).

## RSS feed

`https://studio.egitim.today/podcast.xml`

- Yalnız `status = PUBLISHED`, `contentType = PODCAST_SCRIPT` ve `metadata.podcastAudio.url` + `sizeBytes` olan kayıtlar.
- Kanal: `language` tr, `itunes:author` egitim.today, `itunes:image`, `itunes:category text="Education"`, `itunes:explicit` false, `atom:link rel="self"`.
- Bölüm: `enclosure` (url, length, type), `guid isPermaLink="false"`, `pubDate` (publishedAt, yoksa createdAt), `itunes:duration`, `itunes:episode` (seriesOrder), açıklama `metadata.showNotes` (yoksa içerik).
- Önbellek: CDN 5 dakika. Cron yok.

## Ortam değişkenleri

| Değişken | Varsayılan | Açıklama |
|---|---|---|
| `PODCAST_AUDIO_STORAGE` | `vercel-blob` | `external` = Blob yüklemesi kapalı |
| `PODCAST_AUDIO_MAX_MB` | `50` | İstemci yüklemesi üst sınırı |
| `PODCAST_FEED_IMAGE_URL` | `https://www.egitim.today/icons/icon-512x512.png` | Kanal kapağı. Varsayılan kare ama 512 px; Apple 1400–3000 px kare JPG/PNG ister. `cover-3000.jpg` herkese açık bir adrese konunca buraya yazılmalı |
| `PODCAST_FEED_TITLE` | `egitim.today Kullanım Rehberi (Podcast)` | |
| `PODCAST_FEED_DESCRIPTION` | kısa Türkçe açıklama | |
| `PODCAST_FEED_LINK` | `https://www.egitim.today/kullanim-videolari` | |
| `PODCAST_FEED_OWNER_EMAIL` | boş | Ayarlanırsa `itunes:owner` eklenir (Apple/Spotify doğrulama e-postası için önerilir) |
| `PODCAST_FEED_SITE_URL` | `NEXT_PUBLIC_APP_URL` / `https://studio.egitim.today` | Feed'in kendi adresi (atom:link) |
| `BLOB_READ_WRITE_TOKEN` | Vercel tarafından eklenir | Blob istemci yüklemesi için |

Yeni ücretli servis ve yeni cron yok.
