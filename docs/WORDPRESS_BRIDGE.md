# WordPress bridge (content-studio ↔ wp-seo-hub)

Canonical SEO/blog repo: [`metinbagdat/wp-seo-hub`](https://github.com/metinbagdat/wp-seo-hub)  
Product LMS: [`metinbagdat/learncon`](https://github.com/metinbagdat/learncon)

## Env (content-studio)

Public pages: `https://blog.egitim.today` (Next on Vercel).  
REST: `https://wp.egitim.today` (Hostinger). Do not add a Vercel rewrite of `/wp-json` — that proxies WordPress through the learning-center project and spends bandwidth. Call the CMS host directly.

```env
WP_BASE_URL=https://wp.egitim.today
WP_USERNAME=
WP_APP_PASSWORD=
CONNECT_STUDIO_API_KEY=
SAFE_SAMURAI_ENABLED=true
HPV_GATE_ENABLED=true
HPV_CRON_ENABLED=false
HPV_DAILY_LIMIT=8
DATAFORSEO_LOGIN=
DATAFORSEO_PASSWORD=
# GSC_SITE_URL=https://blog.egitim.today/
# GSC_ACCESS_TOKEN=
SEO_API_KEY=
SEO_API_BASE_URL=
```

## Implemented

| Piece | Path | Issue |
|-------|------|-------|
| Safe samurAI gate | `lib/wordpress/safeSamurai.ts` | #35 |
| Draft publisher | `lib/wordpress/publisher.ts` | #34 |
| Derived → validate → send | `lib/wordpress/sendDraft.ts` | #34/#35 |
| HPV / SEO topic trigger | `lib/seo/keywordOpportunity.ts` | #36 |
| WP publish webhook → SM | `POST /api/webhooks/wordpress-published` | #37 |
| Admin API | `POST /api/wordpress` | #34–#36 |

### Admin API (`x-admin-key`)

```http
GET  /api/wordpress
POST /api/wordpress
  { "action": "send-derived", "derivedId": "..." }
  { "action": "validate-only", "derivedId": "..." }
  { "action": "send-payload", "payload": { ... } }
  { "action": "score-topic", "title": "..." }
  { "action": "hpv-scan", "limit": 8 }
```

Always **draft** via `POST /wp-json/egitimtoday/v1/publish` + `X-API-Key`.

Supported `post_type` values: `article` | `podcast` | `anthem` | `video` | `career_insight`.

WP plugins (canonical: `metinbagdat/wp-seo-hub`):

- `wp-content/plugins/egitim-today-cpt/` — CPTs + ingest route
- `wp-content/plugins/safe-samurai-protocol/` — human approve gate + publish webhook

**Do not** paste plugin code into theme `functions.php`. Auth key lives in `wp-config.php`:

```php
define('CONNECT_STUDIO_API_KEY', '...'); // same as Vercel / CS CONNECT_STUDIO_API_KEY
```

Never hardcode keys inside plugin PHP.

HPV gate: HPV ≥ 75 **and** search volume ≥ 500 → WP adayı; aksi halde yalnız SM. Ücretli hacim sorgusu yalnızca `DATAFORSEO_ENABLED=true` iken gider; aksi halde `FALLBACK_KEYWORDS`. Günlük tarama `HPV_CRON_ENABLED=true` olmadan çalışmaz. `HPV_GATE_ENABLED=false` ile kapı atlanır.

### Publish webhook (WordPress → Content Studio)

```http
POST /api/webhooks/wordpress-published
# alias: POST /api/wordpress/webhook
x-wp-webhook-secret: $WP_PUBLISH_WEBHOOK_SECRET
```

Dedicated secret preferred (`WP_PUBLISH_WEBHOOK_SECRET`). Legacy: `X-API-Key: $CONNECT_STUDIO_API_KEY` still accepted until WP `CS_WEBHOOK_SECRET` is set.

WP (`wp-config.php` / Safe SamurAI plugin):

**Bugün (mevcut prod #58 — legacy auth):**

```php
define('CS_WEBHOOK_URL', 'https://studio.egitim.today/api/webhooks/wordpress-published');
define('CS_WEBHOOK_SECRET', '...'); // geçici: CONNECT_STUDIO_API_KEY ile AYNI değer
```

**Hedef (Vercel `WP_PUBLISH_WEBHOOK_SECRET` + redeploy sonrası):**

```php
define('CS_WEBHOOK_URL', 'https://studio.egitim.today/api/wordpress/webhook');
define('CS_WEBHOOK_SECRET', '...'); // = Vercel WP_PUBLISH_WEBHOOK_SECRET (64 char hex)
// isteğe bağlı — plugin default zaten doğru:
// define('CS_WEBHOOK_POST_TYPES', ['post', 'podcast_episode', 'anthem_song', 'video_script']);
```

Secret nereden: local `.env.local` → `WP_PUBLISH_WEBHOOK_SECRET` (64 char). Yoksa `openssl rand -hex 32` üret; aynı değeri Vercel env + wp-config'e koy.

Legacy alias (plugin hâlâ okur):

```php
// define('CONNECT_STUDIO_WEBHOOK_URL', 'https://studio.egitim.today/api/webhooks/wordpress-published');
// define('CONNECT_STUDIO_API_KEY', '...');
```

Idempotent on `post_id` (`wp-post:{id}` tag). Creates a `ContentSource` and queues the existing SM pipeline.

`safe-samurai-protocol.php` now resolves `CS_WEBHOOK_URL` / `CS_WEBHOOK_SECRET` first (falling back to `CONNECT_STUDIO_WEBHOOK_URL` / `CONNECT_STUDIO_API_KEY`), sends both `x-wp-webhook-secret` and `X-API-Key` when defined, honors `CS_WEBHOOK_POST_TYPES`, and echoes `_is_ai_generated`, `_safe_samurai_approved`, and `_cs_safe_samurai_validated` in `meta`. Upload the updated plugin ZIP to Hostinger after merging in `wp-seo-hub`.

The webhook receiver compares secrets with `crypto.timingSafeEqual` and forwards explicit `body.slug` to `notifyLearnconContentPublished`.

## Decision: no Soro autopilot

[Soro](https://trysoro.com) writes **and publishes** daily to WordPress. That bypasses Safe samurAI, fights Content Studio for the same URLs, and is not a HPV/volume API (`SEO_API_KEY` expects `/keywords?q=`).

Use: Rank Math + GSC now; DataForSEO later if we need keyword metrics. Soro only if ever as **Draft** in its dashboard — never auto-publish.

## Order of work (marketing)

1. ~~Hosting + plugins + DNS `blog.egitim.today`~~
2. ~~Real homepage (TT4, not Études/Hostinger AI demo); CTA → `egitim.today`~~
3. **Now — Rank Math wizard + Google Search Console** (`blog.egitim.today`). Submit `https://blog.egitim.today/sitemap_index.xml` (or Rank Math’s index). Check Performance → Queries before any Studio GSC OAuth work.
4. **Corpus — done:** WP `#15`, `#20`, `#23`–`#27` live; LearnCon long-form 301s merged.
5. **Then — HPV live API** = DataForSEO when creds exist; GSC overlay only after impressions. Durable OAuth = CS-WP-03b (not Rank Math wizard).
6. **LearnCon `/blog`:** long-form on WP only; Haberler stays on LearnCon (CS-WP-05 / learncon#1328).
7. **Then — LearnCon LC-G6** pillar pages (not this repo).
8. **Webhook / SM SEO** — keep shipping; Reach after search signal, same gate as GSC OAuth.


## LearnCon Growth webhook

After a successful WordPress publish ingest, Content Studio POSTs
`https://www.egitim.today/api/growth/content-published` (override with
`GROWTH_CONTENT_WEBHOOK_URL`) if `GROWTH_CONTENT_WEBHOOK_SECRET` is set.

Header: `x-growth-webhook-secret` (LearnCon also accepts Bearer / `x-api-key`).
Body: `{ "cs_source_id", "published_url", "platform" }`. The call is
non-blocking and time-limited; a LearnCon failure does not fail WP ingest.
`published_url` is normalized to `https://blog.egitim.today/yazilar/{slug}`.
