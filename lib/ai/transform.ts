import { ContentType } from '@prisma/client'
import { brandCta } from '@content-studio/core/auth'
import { resolveLlm } from './llmClient'
import { captionMetadataWithImage } from '../social/brandImage'
import { fallbackPodcastScript, tryParsePodcastScript } from '../media/podcastSchema'
import { guardDraftOutput } from '../quality/draftOutputGuard'
import { lintPodcastScript, measurePodcastSpeech, podcastMinSeconds, podcastMinWords } from '../quality/podcastLint'
import { buildTransformMessages, formatTwitterThreadContent, sanitizeArticle, twitterThreadCtaUrl, type TransformKind, type TransformOptions } from './transformPrompt'

export type { TransformKind, TransformOptions }


function mockTransform(kind: TransformKind, title: string, content: string) {
  const snippet = content.slice(0, 280).replace(/\s+/g, ' ').trim()
  const cta = brandCta()
  switch (kind) {
    case 'SOCIAL_CAPTION':
      return {
        title: `Caption: ${title}`,
        content: `${title}\n\n${snippet}…${cta}\n\n#egitim #yks #ogrenme`,
        metadata: captionMetadataWithImage({ platformHints: ['TWITTER', 'LINKEDIN'], mock: true }),
      }
    case 'VIDEO_SCRIPT':
      return {
        title: `Video script: ${title}`,
        content: JSON.stringify(
          {
            hook: `3 sn: ${title}`,
            scenes: [
              { t: '0-5s', visual: 'Hook text', voice: snippet.slice(0, 80) },
              { t: '5-45s', visual: 'Key points', voice: snippet },
              { t: '45-60s', visual: 'CTA egitim.today', voice: 'Detay için egitim.today' },
            ],
            durationSec: 60,
          },
          null,
          2,
        ),
        metadata: { style: 'educational', mock: true },
      }
    case 'PODCAST_SCRIPT': {
      const script = fallbackPodcastScript(title, snippet)
      return {
        title: `Podcast: ${title}`,
        content: JSON.stringify(script, null, 2),
        metadata: { durationMin: script.durationMin, mock: true },
      }
    }
    case 'BLOG_POST':
      return {
        title: title,
        content: `# ${title}\n\n${snippet}\n\n## Özet\n\n${snippet}\n\n[egitim.today](https://egitim.today)`,
        metadata: {
          seo: {
            metaTitle: `${title} | egitim.today`,
            metaDescription: snippet.slice(0, 155),
            slug: title
              .toLowerCase()
              .replace(/[^a-z0-9ğüşıöç\s-]/gi, '')
              .trim()
              .replace(/\s+/g, '-')
              .slice(0, 80),
          },
          mock: true,
        },
      }
    case 'MARCH_LYRICS':
      return {
        title: `Marş: ${title}`,
        content: JSON.stringify(
          {
            verse1: ['Birlikte öğreniriz', 'Hedefe yürürüz'],
            chorus: ['egitim.today', 'Yarına hazırız'],
          },
          null,
          2,
        ),
        metadata: { style: 'motivational', mock: true },
      }
    case 'SONG_LYRICS':
      return {
        title: `Şarkı: ${title}`,
        content: JSON.stringify(
          {
            verse1: snippet.slice(0, 120),
            chorus: `${title} — öğren, büyü, paylaş`,
          },
          null,
          2,
        ),
        metadata: { genre: 'pop', mock: true },
      }
    case 'TWITTER_THREAD':
      return {
        title: `X thread: ${title}`,
        content: formatTwitterThreadContent(
          [
            title.slice(0, 270),
            snippet.slice(0, 280) || 'Kısa, ölçülebilir tekrar.',
            'Detay için egitim.today',
          ],
          twitterThreadCtaUrl(title) || undefined,
        ),
        metadata: { platform: 'TWITTER', mock: true },
      }
  }
}

export async function generateTransform(
  kind: TransformKind,
  title: string,
  article: string,
  options: TransformOptions = {},
): Promise<{ title: string; content: string; metadata: Record<string, unknown> }> {
  const { client: llm, provider, model } = resolveLlm()
  const epTotal = options.episodeTotal && options.episodeTotal > 1 ? options.episodeTotal : 1
  const epIndex = options.episodeIndex || 1
  const safeArticle = sanitizeArticle(article)

  if (!llm) {
    const mock = mockTransform(kind, title, safeArticle)
    if (kind === 'PODCAST_SCRIPT' && epTotal > 1) {
      return {
        ...mock,
        content: guardDraftOutput(mock.content).text,
        title: `Podcast ${epIndex}/${epTotal}: ${title}`,
        metadata: {
          ...mock.metadata,
          episodeIndex: epIndex,
          episodeTotal: epTotal,
          episodeFocus: options.episodeFocus || '',
        },
      }
    }
    return {
      ...mock,
      content: guardDraftOutput(mock.content).text,
    }
  }

  const built = buildTransformMessages(kind, title, article, options)
  const res = await llm.chat.completions.create({
    model,
    messages: [
      { role: 'system', content: built.system },
      { role: 'user', content: built.user },
    ],
    temperature: 0.7,
  })

  const guarded = guardDraftOutput(res.choices[0]?.message?.content?.trim() || '')
  if (!guarded.ok) {
    return {
      title: `${kind}: ${title}`,
      content: guarded.text,
      metadata: { model, provider, mock: false, guarded: true },
    }
  }
  const text = guarded.text

  if (kind === 'PODCAST_SCRIPT') {
    const excerpt = article.slice(0, 600)
    const minSeconds = options.podcastMinSeconds ?? podcastMinSeconds()
    let script = tryParsePodcastScript(text, title, excerpt)
    let expanded = false
    // One expansion retry when the model returned something unusable or too short.
    if (!script || lintPodcastScript(JSON.stringify(script), { minSeconds }).length > 0) {
      expanded = true
      const shortNote = script
        ? `Önceki çıktı yaklaşık ${measurePodcastSpeech(JSON.stringify(script))?.seconds ?? 0} sn konuşma içeriyordu.`
        : 'Önceki çıktı geçerli JSON değildi.'
      const retry = await llm.chat.completions.create({
        model,
        messages: [
          { role: 'system', content: built.system },
          { role: 'user', content: built.user },
          { role: 'assistant', content: text.slice(0, 6000) },
          {
            role: 'user',
            content: `${shortNote} Hedef en az ${minSeconds} sn (en az ${podcastMinWords(minSeconds)} kelime) konuşma metni. Aynı JSON şemasıyla, en az 3 bölüm ve her bölümde ayrıntılı konuşma cümleleriyle baştan yaz. Yalnızca JSON.`,
          },
        ],
        temperature: 0.7,
      })
      const retryText = guardDraftOutput(retry.choices[0]?.message?.content?.trim() || '').text
      const retried = tryParsePodcastScript(retryText, title, excerpt)
      if (retried) script = retried
    }
    // Still nothing usable: keep the stub so the pipeline continues, but say so loudly —
    // the quality gate then holds it in review with the reason shown.
    const scriptFallback = !script
    if (!script) script = fallbackPodcastScript(title, excerpt)
    return {
      title: epTotal > 1 ? `Podcast ${epIndex}/${epTotal}: ${title}` : `Podcast: ${title}`,
      content: JSON.stringify(script, null, 2),
      metadata: {
        model,
        provider,
        mock: false,
        ...(expanded ? { podcastRetried: true } : {}),
        ...(scriptFallback ? { scriptFallback: true } : {}),
        durationMin: script.durationMin,
        segmentCount: script.segments.length,
        episodeIndex: epIndex,
        episodeTotal: epTotal,
        episodeFocus: options.episodeFocus || '',
        seriesTitle: title,
      },
    }
  }

  const metadata =
    kind === 'SOCIAL_CAPTION'
      ? captionMetadataWithImage({ model, provider, mock: false })
      : { model, provider, mock: false }
  return {
    // BLOG_POST titles go to WordPress verbatim (title + slug) — no internal kind label.
    title: kind === 'BLOG_POST' ? title : `${kind}: ${title}`,
    content: text + (kind === 'SOCIAL_CAPTION' ? brandCta() : ''),
    metadata,
  }
}

export const FAZ1_KINDS: TransformKind[] = [
  'SOCIAL_CAPTION',
  'VIDEO_SCRIPT',
  'PODCAST_SCRIPT',
  'BLOG_POST',
]

export function toContentType(kind: TransformKind): ContentType {
  return kind as ContentType
}
