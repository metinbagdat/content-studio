/**
 * lib/podcast/podcastAudioDb.ts — podcast ses bilgisini DerivedContent.metadata içine yazar/okur.
 * Kaydın durumunu (DRAFT/PUBLISHED vb.) asla değiştirmez, hiçbir şeyi yayınlamaz.
 */

import type { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import {
  PodcastAudioError,
  asRecord,
  buildPodcastAudio,
  readPodcastAudio,
  withPodcastAudio,
  type AttachInput,
  type PodcastAudio,
} from './podcastAudio'

const select = {
  id: true,
  title: true,
  contentType: true,
  status: true,
  metadata: true,
  publishedAt: true,
  createdAt: true,
} as const

async function loadPodcastRecord(id: string) {
  const record = await prisma.derivedContent.findUnique({ where: { id }, select })
  if (!record) throw new PodcastAudioError('Kayıt bulunamadı', 404)
  if (record.contentType !== 'PODCAST_SCRIPT') {
    throw new PodcastAudioError('Yalnız PODCAST_SCRIPT kayıtlarına ses eklenebilir', 400)
  }
  return record
}

export async function getPodcastAudio(id: string) {
  const record = await loadPodcastRecord(id)
  return { record: summarize(record), audio: readPodcastAudio(record.metadata) }
}

function summarize(record: {
  id: string
  title: string
  contentType: string
  status: string
  metadata: unknown
}) {
  const meta = asRecord(record.metadata)
  return {
    id: record.id,
    title: record.title,
    contentType: record.contentType,
    status: record.status,
    audioFile: typeof meta.audioFile === 'string' ? meta.audioFile : null,
    duration: typeof meta.duration === 'string' ? meta.duration : null,
    seriesOrder: typeof meta.seriesOrder === 'number' ? meta.seriesOrder : null,
  }
}

export async function attachPodcastAudio(id: string, input: AttachInput) {
  const record = await loadPodcastRecord(id)
  const meta = asRecord(record.metadata)
  const audio: PodcastAudio = buildPodcastAudio(input, meta.duration)
  const next = withPodcastAudio(record.metadata, audio)
  const updated = await prisma.derivedContent.update({
    where: { id },
    data: { metadata: next as Prisma.InputJsonValue },
    select,
  })
  return { record: summarize(updated), audio, previous: readPodcastAudio(record.metadata) }
}

export async function detachPodcastAudio(id: string) {
  const record = await loadPodcastRecord(id)
  const previous = readPodcastAudio(record.metadata)
  const next = withPodcastAudio(record.metadata, null)
  const updated = await prisma.derivedContent.update({
    where: { id },
    data: { metadata: next as Prisma.InputJsonValue },
    select,
  })
  // Blob dosyası silinmez (yanlışlıkla silmeye karşı); gerekirse /api/admin/blob-delete ile.
  return { record: summarize(updated), previous }
}

export async function listPodcastRecords() {
  const rows = await prisma.derivedContent.findMany({
    where: { contentType: 'PODCAST_SCRIPT' },
    orderBy: { createdAt: 'desc' },
    take: 500,
    select,
  })
  return rows
    .map((r) => ({ ...summarize(r), createdAt: r.createdAt, publishedAt: r.publishedAt, audio: readPodcastAudio(r.metadata) }))
    .sort((a, b) => (a.seriesOrder ?? 999) - (b.seriesOrder ?? 999))
}

export async function listPublishedPodcastRecords() {
  return prisma.derivedContent.findMany({
    where: { contentType: 'PODCAST_SCRIPT', status: 'PUBLISHED' },
    orderBy: [{ publishedAt: 'desc' }, { createdAt: 'desc' }],
    take: 1000,
    select: { ...select, content: true },
  })
}
