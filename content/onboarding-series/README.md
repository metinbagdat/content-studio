# Rol bazlı kullanım videosu serisi (learncon #2805)

Epic: [learncon #2795](https://github.com/metinbagdat/learncon/issues/2795) · Issue: [learncon #2805](https://github.com/metinbagdat/learncon/issues/2805)

Öğrenci, veli, öğretmen ve kurum/okul kullanıcıları için egitim.today kullanım videolarının **senaryo ve üretim kiti**. Bu PR video render etmez ve hiçbir şey yayınlamaz; ekran kaydı, seslendirme, kurgu ve yayın insan onayıyla yapılır.

## İçerik

| # | Dosya | Rol | Tür | Tahmini süre |
|---|---|---|---|---|
| 1 | \`videos/01-ogrenci-rehberi.json\` | Öğrenci | Rehber | ~3:04 |
| 2 | \`videos/02-ogrenci-kisa-analiz-plan.json\` | Öğrenci | Kısa | ~1:06 |
| 3 | \`videos/03-veli-rehberi.json\` | Veli | Rehber | ~2:18 |
| 4 | \`videos/04-veli-kisa-baglama-rapor.json\` | Veli | Kısa | ~1:01 |
| 5 | \`videos/05-ogretmen-rehberi.json\` | Öğretmen | Rehber | ~2:52 |
| 6 | \`videos/06-ogretmen-kisa-sinif-icerik.json\` | Öğretmen | Kısa | ~1:08 |
| 7 | \`videos/07-kurum-rehberi.json\` | Kurum / Okul | Rehber | ~2:35 |
| 8 | \`videos/08-kurum-kisa-pilot-panel.json\` | Kurum / Okul | Kısa | ~1:03 |

Issue kabul kriteri "4 rol için en az 2'şer senaryo" olduğu için her rolde bir uzun rehber ve bir 60–120 sn kısa senaryo var.

Her video JSON'u şunları içerir:

- **Seslendirme metni** (Türkçe), sahne sahne ve \`narrationFull\`
- **Sahne / ekran kaydı listesi**: canlı \`https://www.egitim.today/...\` URL'leri, ekran adı, yapılacak işlem, giriş gerekip gerekmediği
- **Zaman damgalı altyazı blokları** (tahmini zamanlama)
- **YouTube metadata**: başlık, açıklama (bölümler/chapters dahil), etiketler, \`privacy: "public"\`
- **Ortak çalışma vurgusu**: "Birlikte çalışma sırasında ortaya çıkan kazanımların tamamı ortak çalışma kapsamında değerlendirilir ve yapılacak tüm işler egitim.today platformu çerçevesinde yürütülür."

Türetilmiş, okunabilir çıktılar (JSON'dan üretilir):

- \`scripts/*.md\` — seslendirme + shot list + altyazı + YouTube metadata
- \`subtitles/*.srt\` — YouTube'a yüklenebilir altyazı (tahmini zamanlama)
- \`youtube/*.youtube.txt\` — başlık / gizlilik / etiket / açıklama

## Komutlar

\`\`\`bash
npx tsx scripts/onboarding-series.ts --check          # seriyi doğrula
npx tsx scripts/onboarding-series.ts --write          # .md / .srt / .youtube.txt çıktıları JSON'dan yeniden üret
npx tsx scripts/onboarding-series.ts --check-exports  # commit'li çıktılar JSON ile aynı mı
npx vitest run lib/onboarding                        # birim testleri
\`\`\`

Doğrulayıcı (\`lib/onboarding/onboardingSeries.ts\`) şunları kontrol eder: rol başına ≥ 2 senaryo, süre hedefi, ardışık sahne zamanları, tüm shot URL'lerinin \`https://www.egitim.today/\` olması, altyazıların seslendirmeyi eksiksiz ve çakışmadan karşılaması, ortak çalışma vurgusu, YouTube başlık/açıklama/etiket sınırları, bölüm kuralları (ilk bölüm 00:00, aralık ≥ 10 sn) ve \`privacy: "public"\`.

## Üretim akışı (öneri, $0)

1. **Senaryo onayı:** \`scripts/*.md\` dosyalarını gözden geçir; gerekirse JSON'u düzenleyip \`--write\` çalıştır.
2. **Ekran kaydı:** Shot listesindeki URL'leri ilgili rolün **QA hesabıyla** aç (gerçek kullanıcı verisi görünmesin), 1920×1080 kaydet. Girişsiz kontrol (28.12.2026): herkese açık sayfalar 200, giriş gerektiren sayfalar \`/auth/login\`'e 307 dönüyor.
3. **Seslendirme:** Metni kendin seslendir veya mevcut ücretsiz Edge TTS hattını (\`lib/media/tts.ts\`) kullan. Ücretli TTS açma.
4. **Kurgu:** Ekran kaydı + seslendirme + \`subtitles/*.srt\` (altyazıyı gömmek veya YouTube'a ayrı yüklemek). Süreler tahminidir (~140 kelime/dk + geçiş/ekran beklemesi); gerçek seslendirmeye göre altyazı zamanlarını kaydır.
5. **İnsan onayı ve yayın:** Onaydan sonra YouTube'a \`youtube/*.youtube.txt\` metadata'sı ile yükle. \`YOUTUBE_PRIVACY\` ayarı **public** kalır (kullanıcı kararı, 2026-12-27).
6. **Bağlama (learncon):** Videolar learncon \`/kullanim-videolari\` sayfasında rol rol listelenir; \`/sss\`, footer, rol landing sayfaları (\`/veli\`, \`/ogretmen\`, \`/kurumlar\`) ve rol panelleri oraya bağlanır. Video YouTube'a yüklendikten sonra learncon \`lib/usageVideos/catalog.js\` içindeki ilgili kayda \`youtubeUrl\`, \`uploadDate\` ve \`thumbnailUrl\` yazılır; oynatıcı ve VideoObject yapısal verisi yalnız o zaman çıkar.
7. **Onay kuyruğu:** \`npx tsx scripts/onboarding-series.ts --review-payloads\` her senaryoyu \`/admin/review\` için IN_REVIEW taslağı olarak hazırlar (dosyaya yazar, DB'ye yazmaz).

## Bilinen bağımlılıklar

- \`/agreements\` sayfası canlıda (learncon #2808, 28.12.2026'da merge edildi).
- Akran mentorluğu ve öğrenci liderliği learncon #2803 ile \`/student/peer-program\` sayfasında; öğrenci rehberi bu sayfayı gösterir.
- Kurum ortaklığı, SLA takibi ve ortak eğitim programları learncon #2804 ile \`/school/partnership\` sayfasında (panelde "Ortaklık ve SLA" bağlantısı). DPA kaydı admin tarafında tutulur.
- Ücret, komisyon ve hakediş akışları kapalı; öğretmen kısa videosu bunu belirtir.

## Kısıtlar

- Ücretsiz plan: yeni Vercel cron yok (\`vercel.json\` değişmedi), ücretli API yok.
- YouTube gizliliği public; ilk videolar insan onayından geçer.
