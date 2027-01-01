# Agent Handoff Log

Read `../cursor.md` first if you haven't. This file is a short, dated log of
**what the last few agent sessions did and what the next one should know** —
not a full changelog (git history + `docs/ROADMAP.md` cover that).

Keep entries short. Newest on top. When you finish a session that made
non-trivial progress, or hit friction another agent would otherwise
re-discover from scratch, add an entry here before you stop.

---

## 2026-12-26 — WP webhook sözleşme uyumu + hardening

- `wp-seo-hub` draft PR `#105`: `safe-samurai-protocol.php` artık `CS_WEBHOOK_URL`/`CS_WEBHOOK_SECRET` (fallback `CONNECT_STUDIO_*`), `x-wp-webhook-secret` + `X-API-Key`, `CS_WEBHOOK_POST_TYPES`, Safe SamurAI meta echo ve `publish_post`/`save_post` onay yarışı düzeltmesini içeriyor. Merge sonrası Hostinger'a güncel plugin ZIP yüklenmeli.
- `content-studio` (`fix/wp-webhook-hardening-slug`): `wordpress-published/route.ts` `crypto.timingSafeEqual`, `ingestPublished.ts` + `publishWebhook.ts` açık `slug` iletimi, `scripts/wp-webhook-smoke.mjs` sayısal `post_id` (`99YYMMDD`; önceki `smoke-...` `parsePostId()` tarafından reddediliyordu).

---

## 2026-12-11 — sync/ops: MP3, Arı video, Blob SENSITIVE, social soft-fail

- Dashboard 2 eksik MP3 (`3cd906c8`, `d3b6a441`): kısa stub’du; Groq regenerate ~5–6 dk, kalite kapısı 480 altı → `allowLowQuality` ile seslendirildi (`needsAudioHint=0`).
- Arı short drain: 10/10 ok (Blob). Long: ayrı parti. Kalan short ~134.
- `.env.prod.pull` `BLOB_READ_WRITE_TOKEN=[SENSITIVE]` gerçek token’ı eziyordu → `ops-daily` artık SENSITIVE’i yok sayıyor, `.env` token kullanıyor. `--env-file=.env.prod.pull` ile Blob çağırma.
- `ADMIN_API_KEY` `.env`’den okunuyor. `social` sync-drafts Vercel Hobby timeout’ta soft-fail; LI/FB bulk devam.
- X: kredi/402 kullanıcıda (console.x.com). Telegram/FB hesap bağlama dashboard’da.
- Queue (#196 sonrası cherry-pick) main’e PR ile gelmeli: `npm run ops:daily -- queue`.

---

## 2026-12-09 — podcast regenerate kuyruğu (otomatik)

- `npm run ops:daily -- queue -- --limit=4 --max-hours=12`: regenerate → kapıyı geçenleri Edge TTS ile seslendir → Groq TPD’de `parseGroqRetryMs` kadar uyu → devam. OpenAI yok.
- `regenerateAttempts≥3` olan satırlar atlanır (sonsuz döngü yok). Tekrar kopyalar ve kaynak <500 atlanır.
- `lib/quality/groqRetry.ts` saf. Parent spawn timeout = max-hours+1.

---

## 2026-12-09 — LLM regenerate (seçenek 2) + Groq→OpenAI failover

- `--regenerate` artık APPROVED/PUBLISHED kapı-altı satırları da işler (yalnız IN_REVIEW değil); soft kaynak tabanı 500 karakter; tekrar kopyaları atlar; `previousContent` + `needsReVoice`.
- `chatCompletionWithFailover`: Groq 429/TPD/TPM → OpenAI. **Prod `.env` içinde `OPENAI_API_KEY=""`** — failover çalışmaz; Groq free TPD 200k bitince durur.
- Bugün: ücretsiz rebuild 11 + LLM regenerate ~5 kapı geçti ve seslendirildi → health `ok=16`. Kalan ~58 kısa; bir kısmı kaynak <500 (LLM ile dürüstçe doldurulamaz). Devam için: OpenAI anahtarı veya Groq kotası yenilenmesi + `npm run ops:daily -- triage -- --regenerate --limit=8` sonra `audio`.

---

## 2026-12-04 — podcast kalite sistemi (2–4/4) + kendi kendine ayarlanan kapı

- **Otomatik kapı** (`lib/quality/adaptiveGate.ts` saf, `podcastCalibration.ts` DB+10 dk cache): inceleme kararlarından (APPROVED/PUBLISHED = kabul, REJECTED = ret) en iyi kesim noktasını (dengeli doğruluk) öğrenir; sert sınırlar [180, 600] sn, hedef 480. Her sınıftan < 8 örnek ya da ayrım < 0.65 ise varsayılana düşer. `PODCAST_MIN_SECONDS` verilirse sabit (öğrenme kapalı). Prod'da bugün: onay 71 / red 0 → varsayılan 480 (kasıtlı: yalnız onaylardan öğrenmez).
- **Üretim**: `tryParsePodcastScript` (yedek metne sessiz düşmez); `generateTransform` kısa/geçersiz çıktıda 1 genişletme denemesi, hâlâ olmazsa `metadata.scriptFallback`; prompt'a kelime hedefi + "düz konuşma cümlesi" kuralı (`transformPrompt.ts`).
- **Girdi uygunluğu** (`inputEligibility.ts`): < 1000 karakter ya da Outline/Hook'lu Reels taslağı kaynağından podcast üretilmez (pipeline atlar + log). Aynı kaynak+başlık+içerik tekrarı oluşturulmaz.
- **Ses kapısı**: `generatePodcastAudio` kısa/JSON-dışı script'i seslendirmez (`allowLowQuality` ile aşılır); `prod-audio-drain` bunları atlar ve sayısını yazar.
- **Ops**: `npm run ops:daily -- health` (salt-okunur rapor), `-- triage -- --apply` (IN_REVIEW kapı-altı → Arı, tekrar kopyalar → REJECTED), `-- triage -- --regenerate --limit=3` (LLM token harcar).
- Prod bulgusu: 72 podcast'in 72'si APPROVED/PUBLISHED, 71'i kapı altı, 19 tekrar grubu (29 fazla kopya). `--apply` yalnız IN_REVIEW'a dokunduğu için **bugün hiçbir şey değiştirmez**; onaylı/yayındaki eski podcast'ler için karar kullanıcıda (arşivle / yeniden üret).
- Review sayfasında skorun yanında "kalite kapısı" açıklaması var.

---

## 2026-12-04 — podcast kalite kapısı (sistematik çözüm 1/4)

- Prod ölçüm: 72 podcast'in 69'u < 2 dk (prompt 8–10 dk ister); çoğu ~48 sn'lik yedek metin. `PODCAST_SCRIPT` alt sınırı yalnız 80 karakterdi.
- `lib/quality/podcastLint.ts` (`lintPodcastScript`, saf): JSON değil / < `PODCAST_MIN_SECONDS` (varsayılan 480 sn) / < 3 bölüm / `Outline:`-ok kalıntısı → ceza. `lintDraft` PODCAST_SCRIPT için çağırır; mevcut `stampDraftQuality` skoru + review sayfasındaki "Skor / incelemeye alındı" nedenleri otomatik gösterir. Kasıtlı olarak `parsePodcastScript` kullanmaz (yedek metin sorunu gizlerdi).
- Sıradaki (onay bekliyor): 2) girdi uygunluğu + yineleme elemesi (Reels taslağından podcast üretme), 3) mevcut 69 kısa podcast için tek seferlik arıya al + yeniden üret, 4) `ops:daily -- health` raporu.
- Yerelde `vite` yok → `npm test` başlamıyor; kurallar `tsx` ile elle doğrulandı, CI testi çalıştırır.

---

## 2026-12-04 — yerel Arı video + podcast MP3 tek komut

- Kök neden: yerelde `node_modules/ffmpeg-static/ffmpeg.exe` yoktu (paketin kendi indirme adımı sessizce atlanmış). Prod Vercel video/MP3'te timeout/ffmpeg yüzünden Arı'ya düşer; çözüm yerel one-shot.
- `npm run ffmpeg:ensure` — binary yoksa indirir. `ops:daily` drain komutları bunu otomatik çağırır.
- `npm run ops:daily -- drain` → podcast MP3 (`scripts/prod-audio-drain.ts`) + Arı short + Arı long. `-- --approve` opt-in. `audio -- --dry-run` yalnız listeler.
- CS_ALLOW yalnız child process'te (kural değişmedi). Önkoşul: `.env.prod.pull` (`npx vercel env pull`) + `.env` içinde `BLOB_READ_WRITE_TOKEN`.
- Sürekli worker yok (Hobby egress); günde bir elle `drain`.
- Ek düzeltme (drain sağlamlığı): ilk koşuda 5 "Reels" podcast `Stream closed … no turn.end` ile düştü. Kök neden ağ değil, metin: `->`, `&`, `=` (`?utm_source=…&utm_medium=…`) Edge TTS SSML'ini bozuyor → `lib/media/ttsSanitize.ts` (`sanitizeForSpeech`) konuşma öncesi temizler. `edgeTts` ayrıca geçici hatada 3 deneme + `tts.close()`.
- Drain betikleri (`prod-audio-drain.ts`, `prod-video-drain.ts`) bitince `process.exit`; açık soket parent `spawnSync`'i sonsuza kadar bloklıyordu. `ops:daily` adım başına zaman aşımı: `OPS_DRAIN_STEP_TIMEOUT_MIN` (varsayılan 60 dk).
- Not: yerel `node_modules`'ta `vite` eksik → `npm test` başlamıyor (`npm ci` gerekir); sanitizer `tsx` ile elle doğrulandı.

---

## 2026-11-28 — CS-07 workflow takvim otomatik

- GitHub **#4 / CS-07** zaten kapalı: `/admin/calendar` + `POST /api/scheduling`.
- `runWorkflowContinueStep`: onay sonrası ilk uygun pipeline için `applyDistributionSchedule` (`distributionAppliedAt` yok, `readyCount>0`); bulk yayınlamadan önce.

---

## 2026-11-18 — X link reply

- `main` @ #182: X ana post ve thread tweetlerinde URL yok.
- Yazı linki zincirin son yanıtında (`Yazı: <url>`). Kayıtlı taslaklar yayın anında ayrılır.
- `lib/social/twitterFormat.test.ts` 4 test.

---

## 2026-11-17 — local migrate baseline + RLS Docker-safe

- `main` @ `#180` (content-matched images + RLS migration).
- Local Docker (`localhost:5434`): baseline 4 older migrations as applied, then
  deploy `20261117120000_enable_rls_server_only`.
- REVOKE `anon`/`authenticated` must be role-gated — plain REVOKE fails on
  local Postgres (no Supabase roles). Migration SQL updated accordingly.
- Supabase prod RLS already on; no re-run needed there.
- `npx prisma migrate deploy` now clean locally after `npm run db:up`.

---

## 2026-11-15 — CS-INST-04 veli toplantısı kurumsal (merged #179)

`/admin/institution-parent-meeting` + `LEARNCON-INST-04` on main.

---

## 2026-11-08 — CS-OS-02/03 loop + cross-role (merged #178)

Seeds hub’a OS-02/03 eklendi; CI typecheck fix sonrası merge.

---

## 2026-11-08 — batch seeds hub + PAR/TCH/INST/OS-01 (merged)

Nav **Seed’ler** → `/admin/seeds`; PAR-02…OS-01 sprint-1 paketleri main’de.

---

## 2026-11-08 — CS-PAR-01 örnek veli raporu

Branch `feat/cs-par-01-parent-report-sample`: Ali 11. sınıf +3 net / %38, chart
JSON, konuşma önerisi, Noto Sans HTML PDF şablonu, `/admin/parent-report`,
export `LEARNCON-PAR-V3`. LearnCon `/veli/rapor-ornegi` tüketir. CS-STU-02
#175 merged (`done`).

---

## 2026-11-06 — CS-STU-02 önkoşul grafiği

Branch `feat/cs-stu-02-prereq-graph`: ContentSource `prereq-graph`, TYT Mat
18 konu + AYT `12.1.2.1.`→`12.1.1.1.`→`tyt_mat_uslu_koklu`, admin tree
`/admin/prereq`, export `LEARNCON-STU-prereq` (`/api/prereq?format=learncon`).
Traversal LearnCon #1753’te kalır. CS-STU-01 #174 merged (`done`).

---

## 2026-11-05 — Telegram enum prod + CS-STU-01 bank start

Prod `SocialPlatform` lacked `TELEGRAM` → connect-telegram 22P02. Applied
`20261019120000_add_telegram_platform` via pooler `:5432` (direct `:5432` and
pooler `:5434` unreachable from this box). Re-try **Kanalı bağla** on
studio.egitim.today. Branch `feat/cs-stu-01-diagnostic-bank`: ContentSource
`diagnostic-question` + seed 8 + `/admin/diagnostic` + LearnCon export
`?format=learncon` (LEARNCON-STU-02). OKUL codes `OKUL.MAT.7.*` studio
placeholders until LearnCon nodes exist.

---

## 2026-10-29 — Growth OS birleşik omurga CS-OS-01…03

LearnCon plan [#2228](https://github.com/metinbagdat/learncon/issues/2228). Studio [#171](https://github.com/metinbagdat/content-studio/issues/171)–[#173](https://github.com/metinbagdat/content-studio/issues/173). Sprint 1 = metrik sözlüğü. `/admin/growth` Studio’da değil. wp-seo-hub yok. Roadmap § B6.

---

## 2026-10-29 — Kurumsal hunisi CS-INST-01…04

LearnCon plan [#2220](https://github.com/metinbagdat/learncon/issues/2220). Studio [#167](https://github.com/metinbagdat/content-studio/issues/167)–[#170](https://github.com/metinbagdat/content-studio/issues/170). Sprint 1 = pilot rehber + örnek kurum raporu. `/kurumsal` UI Studio’da değil. Roadmap § B5.

---

## 2026-10-29 — Öğretmen hunisi CS-TCH-01…05

LearnCon plan [#2206](https://github.com/metinbagdat/learncon/issues/2206). Studio [#162](https://github.com/metinbagdat/content-studio/issues/162)–[#166](https://github.com/metinbagdat/content-studio/issues/166). Sprint 1 = Excel şablon + örnek analiz. `/ogretmen` UI Studio’da değil. Roadmap § B4.

---

## 2026-10-29 — Veli hunisi CS-PAR-01…05

LearnCon plan [#2192](https://github.com/metinbagdat/learncon/issues/2192). Studio [#157](https://github.com/metinbagdat/content-studio/issues/157)–[#161](https://github.com/metinbagdat/content-studio/issues/161). Sprint 1 = örnek rapor + V1/e-posta şablonları. `/veli` UI Studio’da değil. Roadmap § B3.

---

## 2026-10-29 — Öğrenci hunisi CS-STU-01…05

LearnCon plan [#2185](https://github.com/metinbagdat/learncon/issues/2185) / epic [#2163](https://github.com/metinbagdat/learncon/issues/2163). Studio issues: [#152](https://github.com/metinbagdat/content-studio/issues/152)–[#156](https://github.com/metinbagdat/content-studio/issues/156). Sprint 1 = CS-STU-01/02 (soru bankası + önkoşul graph). Ürün `/analiz` UI Studio’da değil. Roadmap § B2.

---

## 2026-10-09 — Keyword research row, no new table

`lib/seo/keywordRecord.ts` maps a keyword onto `ContentSource` (`category=seo-keyword`).
`volume_source=unverified` cannot carry a number. Ahrefs stays `ahrefs-third-party` and unverified.
Social derivative is `IN_REVIEW` only after human approval and quality ≥ 90. No email or TikTok job.

---

## 2026-10-06 — Content lint publish gate (#136)

Added `lib/quality/contentLint.ts` (pure, Vitest-covered): title/body floors,
single-H1 / title≠H1, empty headings, broken markdown links, light TR slips
(`herşey`, `birşey`, …), placeholder text. Wired as a fail-closed gate in
`preparePostForPublish`, `publishPost` (sets `post.error` + review fault), and
`sendDerivedToWordPressDraft` (returns `validation.approved=false` + Arı fault)
before Safe Samurai. Branch: `cursor/content-lint-publish-gate-c79f`.

---

## 2026-10-06 — Durable podcast/song audio via Vercel Blob

Audio had the same ephemeral-`/tmp` gap images/videos already fixed:
`generatePodcast` / `generateSong` wrote only to disk and stored
`fileUrl=/api/media/{id}/file`, which 404s on a later Vercel instance.
Added `lib/media/audioStorage.ts` with `persistGeneratedAudio` (disk +
`audio/{id}.mp3` Blob when token/serverless), `ensureAudioDiskPath` for
FFmpeg reuse, and `/api/media/[id]/file` 302-to-Blob. Admin player uses
durable `fileUrl` directly when present. Merged as [#145](https://github.com/metinbagdat/content-studio/pull/145).
Backfill for pre-fix COMPLETED rows: `scripts/upload-audio-to-blob.ts`
(mirrors `upload-videos-to-blob.ts`).

---

## 2026-10-05 — CI gate: lint + typecheck + vitest on PR/main (#139)

Closed [#139](https://github.com/metinbagdat/content-studio/issues/139).
`.github/workflows/ci.yml` now runs `npm ci` + `npm run lint` +
`npm run typecheck` + `npm test` on every PR and on push to `main`. None of
the three checks need a live DB or network.

`npm run lint` (`next lint`) had never actually been runnable — ESLint
wasn't installed at all. Added `eslint@9.39.5` + `eslint-config-next@15.5.27`
(pinned to the `next@15.5.25` track) to `apps/web`, plus
`apps/web/eslint.config.mjs` using `FlatCompat` (`eslint-config-next@15.5.27`
still ships a legacy `.eslintrc`-shaped config, not flat-config-native, so
`compat.extends('next/core-web-vitals')` is required — a plain flat-config
array import does not work with this version). Lint now exits 0 with only
pre-existing `no-img-element` warnings (5 files, cosmetic/perf only).

Also found 48 → **78** unit tests currently pass (other sessions added
`lib/image/providers/providers.test.ts` and `lib/wordpress/slug.test.ts`
independently, on top of the original 37 from #123 — the "37 unit tests"
text below is stale, corrected here).

**Accepted risk, not fixed:** `npm audit` flags `braces`/`micromatch`/
`fast-glob` (high) via `eslint-config-next`'s `@next/eslint-plugin-next`.
`braces@3.0.3` is already the latest release and has no upstream fix yet
(GHSA-vfj7-8cjw-p6xm) — npm's only "fix" is downgrading
`eslint-config-next` to the Next-14 line, which is not a real fix for a
Next-15 app. This chain is dev-only lint tooling, never shipped to
production. Re-check when `eslint-config-next` next gets bumped.

Issue #139 also listed two follow-ups explicitly scoped as "next step", not
done here: a coverage-report artifact, and Vitest integration tests for the
prompt-builder / format-validator / generate→draft→publish pipeline.

---

## 2026-09-14 (later same day) — First test suite (Vitest)

Repo had zero automated tests. Opened [#123](https://github.com/metinbagdat/content-studio/pull/123):
Vitest (`npm test`, root `vitest.config.mts`) + 37 unit tests for pure logic
(`packages/core/src/platforms/{limits,formats}.test.ts`,
`lib/scheduling/postingTimes.test.ts`, `lib/image/platformSizes.test.ts`,
`lib/discovery/articleFingerprint.test.ts`). Extracted
`lib/discovery/articleFingerprint.ts` (`normalizeTitle`/`hashContent`/
`isLikelyHubPage`) out of `duplicateDetection.ts` so it's testable without a
live DB — `duplicateDetection.ts` re-exports the same names, no call sites
changed. **Pattern for future work:** keep DB-touching code in its own file,
separate from pure logic, so it stays unit-testable.

---

## 2026-09-14 — Cloud sandbox drift + dep security fix + Docker-less setup

**Context:** A prior Cursor Cloud session had a long conversation building
features (podcast schema, infographics, review-queue reordering, dark theme,
etc.) but was working off a **stale branch** that predated the `apps/web` /
`apps/worker` / `packages/db` monorepo migration (CS-M1/CS-M2). When asked to
"continue with the logical next step" in a *new* session, that stale
context was almost acted on — but `origin/main` had moved ~500 files / ~49k
lines ahead in the meantime (real production work: YouTube publish, video
pipeline, WordPress bridge, Hostinger Reach, etc.). **Lesson:** don't trust a
conversation summary's idea of "current work" — always re-sync with
`origin/main` and re-check `docs/ROADMAP.md` + `gh issue list` first.

**What shipped this session:**
- [#121](https://github.com/metinbagdat/content-studio/pull/121) (merged) —
  `next` 15.5.22→15.5.25, `sharp` →0.35.4. Fixed 1 critical (Next.js RCE:
  Windows-hosted servers + AVIF Image Optimization) + 1 high (sharp/libheif)
  `npm audit` finding. Verified via `npm run typecheck` + `npm run build`.
  Remaining `npm audit` finding (`prisma`→`@prisma/config`→`deepmerge-ts`,
  stack-exhaustion DoS) has no non-major fix yet; it's CLI/dev-tooling only
  (not shipped to the deployed runtime) — left as-is.
- [#122](https://github.com/metinbagdat/content-studio/pull/122) — Cloud
  sandbox VM has **no Docker, no PostgreSQL preinstalled**. `npm run dev` /
  `npm run worker`'s `predev`/`preworker` hooks shell out to `docker` and
  fail hard here. Fix: install PostgreSQL natively (`apt-get install
  postgresql`), create `content`/`content` role + `content_studio` db on
  `127.0.0.1:5432` (not the docker-compose port 5434 from `.env.example`),
  and run with `SKIP_LOCAL_DOCKER=true` (existing env flag, was previously
  undocumented) to skip the Docker-only predev/preworker checks. Documented
  in `AGENTS.md`. Also flipped `CS-M0`/`CS-M1` from stale `doing` → `done`
  (every scope/done-when box was already checked or freshly verified).
- Added this file + root `cursor.md` so the "stale context" problem above is
  less likely to recur for any agent (cloud or local IDE) working here.

**Open issues checked and found blocked on non-code work** (do not restart
these without a real trigger — see the linked issue for the actual gate):
[#51](https://github.com/metinbagdat/content-studio/issues/51) GSC OAuth
refresh (wait for GSC impressions), [#36](https://github.com/metinbagdat/content-studio/issues/36)
SEO HPV trigger (needs DataForSEO/Soro creds), [#32](https://github.com/metinbagdat/content-studio/issues/32)
Meta App Review (manual developer-console workflow), [#7](https://github.com/metinbagdat/content-studio/issues/7)
Suno/Udio sung audio (paid API), [#108](https://github.com/metinbagdat/content-studio/issues/108)/[#109](https://github.com/metinbagdat/content-studio/issues/109)
Growth epics (cross-repo with `learncon`, need product direction first).

**Next step suggestion (not started):** nothing code-shaped was obviously
unblocked at the time of writing. Ask the maintainer which of the
blocked-on-manual-step items (Meta App Review checklist, GSC impressions,
DataForSEO creds) has since become unblocked, or for a new feature.

## 2026-11-30 — Podcast/song audio: Edge TTS 403 fixed

- Symptom: /admin/media "Hepsini üret" → all PODCAST_SCRIPT rows failed (49 hata). Vercel runtime logs unavailable on Hobby (no 1h+ retention), so reproduced locally.
- Root cause: msedge-tts@2.0.7 → Microsoft Edge read-aloud WebSocket returns 403 Unexpected server response (also reproduces on the dev box, so not Vercel-specific). msedge-tts@2.1.1 synthesizes fine (probe: 37 KB MP3 in 2.3 s).
- Fix: bump msedge-tts to ^2.1.1; lock updated by hand for msedge-tts and top-level ws (8.21.2 → 8.23.1, required by ^8.21.3). A plain 
pm install also pruned unrelated rolldown optional binaries, so it was not used.
- Verify after deploy: click "Hepsini üret" on /admin/media; expect OK count instead of 49 hata.


## 2026-12-28 — Rol bazlı kullanım videosu serisi kiti (learncon #2805)

- `content/onboarding-series/`: 4 rol (öğrenci, veli, öğretmen, kurum) × 2 senaryo (rehber + 60–120 sn kısa). JSON kaynak; `scripts/*.md`, `subtitles/*.srt`, `youtube/*.youtube.txt` türetilmiş çıktılar.
- Doğrulama/üretim: `npx tsx scripts/onboarding-series.ts --check | --write | --check-exports`; test: `lib/onboarding/onboardingSeries.test.ts`.
- Render/yayın yok; insan onayı sonrası. `YOUTUBE_PRIVACY` public kalır. Yeni cron / ücretli API yok.
- `/agreements` çekimleri learncon #2808 merge + deploy sonrası yapılmalı (şu an canlıda 404).

## 2027-01-01 — Podcast ses yükleme + podcast RSS

- Admin: `/admin/podcast`, `GET/POST/DELETE /api/podcast/audio`, `POST /api/podcast/audio/client-upload` (Vercel Blob client upload; 4.5 MB gövde sınırını aşar). Ses `metadata.podcastAudio` içine yazılır; durum değişmez.
- Herkese açık feed: `/podcast.xml` (yalnız PUBLISHED + sesi bağlı PODCAST_SCRIPT). Ayrıntı: `docs/PODCAST_AUDIO_RSS.md`.
- Blob kotası ~722.65/1000 MB; harici URL seçeneği var (`PODCAST_AUDIO_STORAGE=external`). Kapak için `PODCAST_FEED_IMAGE_URL` ayarlanmalı. Yeni cron / ücretli servis yok.
