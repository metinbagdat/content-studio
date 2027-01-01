import { prisma } from '@/lib/prisma'
import type { AudienceRole, ContactStatus } from '@prisma/client'
import { AUDIENCE_DEFINITIONS, getAudienceByRole } from './audiences'
import { getActiveConsentText } from './consentText'
import { buildDoubleOptInEmail, sendDistributionEmail } from './emailProvider'
import { serializeContactsCsv, type ContactCsvRow } from './csvExport'
import {
  DOUBLE_OPT_IN_TTL_MS,
  generateSecureToken,
  hashEvidence,
  hashToken,
  resolveAppBaseUrl,
} from './tokens'
import type { OptInPayload } from './validation'

export interface RequestEvidenceMeta {
  ip?: string | null
  userAgent?: string | null
}

export async function ensureDistributionDefaults() {
  const consentSpec = getActiveConsentText()
  const consentText = await prisma.consentTextVersion.upsert({
    where: {
      code_version: {
        code: consentSpec.code,
        version: consentSpec.version,
      },
    },
    update: {
      title: consentSpec.title,
      bodyMarkdown: consentSpec.bodyMarkdown,
      sha256Hash: consentSpec.sha256Hash,
      isActive: true,
    },
    create: {
      code: consentSpec.code,
      version: consentSpec.version,
      channel: 'EMAIL',
      title: consentSpec.title,
      bodyMarkdown: consentSpec.bodyMarkdown,
      sha256Hash: consentSpec.sha256Hash,
      isActive: true,
    },
  })

  for (const def of Object.values(AUDIENCE_DEFINITIONS)) {
    await prisma.audienceSegment.upsert({
      where: { slug: def.defaultSegmentSlug },
      update: {
        name: def.defaultSegmentName,
        audienceRole: def.role as AudienceRole,
        isActive: true,
      },
      create: {
        slug: def.defaultSegmentSlug,
        name: def.defaultSegmentName,
        audienceRole: def.role as AudienceRole,
        description: def.subtitle,
        isActive: true,
      },
    })
  }

  return { consentText }
}

export async function submitAudienceOptIn(
  payload: OptInPayload,
  meta: RequestEvidenceMeta,
) {
  const { consentText } = await ensureDistributionDefaults()
  const audience = getAudienceByRole(payload.audienceRole)
  const salt = process.env.DISTRIBUTION_EVIDENCE_SALT || 'egitim-today-kvkk'
  const ipHash = hashEvidence(meta.ip, salt)
  const userAgentHash = hashEvidence(meta.userAgent, salt)

  const rawDoubleOptInToken = generateSecureToken(32)
  const doubleOptInTokenHash = hashToken(rawDoubleOptInToken)
  const doubleOptInExpiresAt = new Date(Date.now() + DOUBLE_OPT_IN_TTL_MS)

  const rawUnsubToken = generateSecureToken(32)
  const unsubscribeTokenHash = hashToken(rawUnsubToken)

  const isMinorStudent = payload.audienceRole === 'OGRENCI' && Boolean(payload.isMinor)

  const contact = await prisma.audienceContact.upsert({
    where: { email: payload.email },
    update: {
      fullName: payload.fullName ?? undefined,
      phone: payload.phone ?? undefined,
      audienceRole: payload.audienceRole as AudienceRole,
      status: 'PENDING_CONFIRMATION',
      isMinor: isMinorStudent,
      guardianName: isMinorStudent ? payload.guardianName ?? null : null,
      guardianEmail: isMinorStudent ? payload.guardianEmail ?? null : null,
      organizationName: payload.organizationName ?? undefined,
      city: payload.city ?? undefined,
      gradeLevel: payload.gradeLevel ?? undefined,
      sourcePage: payload.sourcePage,
      utmSource: payload.utmSource ?? undefined,
      utmMedium: payload.utmMedium ?? undefined,
      utmCampaign: payload.utmCampaign ?? undefined,
      unsubscribeTokenHash,
      unsubscribedAt: null,
    },
    create: {
      email: payload.email,
      fullName: payload.fullName ?? null,
      phone: payload.phone ?? null,
      audienceRole: payload.audienceRole as AudienceRole,
      status: 'PENDING_CONFIRMATION',
      isMinor: isMinorStudent,
      guardianName: isMinorStudent ? payload.guardianName ?? null : null,
      guardianEmail: isMinorStudent ? payload.guardianEmail ?? null : null,
      organizationName: payload.organizationName ?? null,
      city: payload.city ?? null,
      gradeLevel: payload.gradeLevel ?? null,
      sourcePage: payload.sourcePage,
      utmSource: payload.utmSource ?? null,
      utmMedium: payload.utmMedium ?? null,
      utmCampaign: payload.utmCampaign ?? null,
      unsubscribeTokenHash,
    },
  })

  await prisma.contactConsent.upsert({
    where: {
      contactId_channel: {
        contactId: contact.id,
        channel: 'EMAIL',
      },
    },
    update: {
      status: 'PENDING',
      consentTextVersionId: consentText.id,
      sourcePage: payload.sourcePage,
      ipHash,
      userAgentHash,
      doubleOptInTokenHash,
      doubleOptInExpiresAt,
      withdrawnAt: null,
      withdrawnReason: null,
      guardianConfirmed: isMinorStudent ? Boolean(payload.guardianConsentConfirmed) : false,
      iysStatus: 'PENDING_REGISTRATION',
    },
    create: {
      contactId: contact.id,
      channel: 'EMAIL',
      status: 'PENDING',
      consentTextVersionId: consentText.id,
      sourcePage: payload.sourcePage,
      ipHash,
      userAgentHash,
      doubleOptInTokenHash,
      doubleOptInExpiresAt,
      guardianConfirmed: isMinorStudent ? Boolean(payload.guardianConsentConfirmed) : false,
      iysStatus: 'PENDING_REGISTRATION',
    },
  })

  await prisma.distributionAuditLog.create({
    data: {
      contactId: contact.id,
      action: 'opt_in_submitted',
      actor: 'public',
      ipHash,
      metadata: {
        audienceRole: payload.audienceRole,
        channel: 'EMAIL',
        sourcePage: payload.sourcePage,
        consentVersion: consentText.version,
        isMinor: isMinorStudent,
      },
    },
  })

  const baseUrl = resolveAppBaseUrl()
  const confirmUrl = baseUrl + '/api/distribution/confirm?token=' + encodeURIComponent(rawDoubleOptInToken)
  const unsubscribeUrl = baseUrl + '/api/distribution/unsubscribe?token=' + encodeURIComponent(rawUnsubToken)

  const confirmationEmail = buildDoubleOptInEmail({
    to: contact.email,
    fullName: contact.fullName,
    audienceLabel: audience?.label || payload.audienceRole,
    confirmUrl,
    unsubscribeUrl,
    isMinor: isMinorStudent,
    guardianName: contact.guardianName,
  })

  const sendResult = await sendDistributionEmail(confirmationEmail)

  return {
    contactId: contact.id,
    status: 'PENDING_CONFIRMATION' as const,
    emailDelivery: {
      ok: sendResult.ok,
      provider: sendResult.provider,
      skipped: Boolean(sendResult.skipped),
      error: sendResult.error,
    },
  }
}

export async function confirmDoubleOptInToken(
  rawToken: string,
  meta: RequestEvidenceMeta,
): Promise<{ status: 'ok' | 'expired' | 'invalid'; audienceRole?: AudienceRole }> {
  const cleaned = rawToken.trim()
  if (cleaned.length < 16) return { status: 'invalid' }

  const tokenHash = hashToken(cleaned)
  const consent = await prisma.contactConsent.findUnique({
    where: { doubleOptInTokenHash: tokenHash },
    include: { contact: true },
  })

  if (!consent) return { status: 'invalid' }

  if (consent.doubleOptInExpiresAt && consent.doubleOptInExpiresAt.getTime() < Date.now()) {
    return { status: 'expired', audienceRole: consent.contact.audienceRole }
  }

  const salt = process.env.DISTRIBUTION_EVIDENCE_SALT || 'egitim-today-kvkk'
  const ipHash = hashEvidence(meta.ip, salt)
  const now = new Date()

  await prisma.$transaction(async (tx) => {
    await tx.contactConsent.update({
      where: { id: consent.id },
      data: {
        status: 'GRANTED',
        confirmedAt: now,
        doubleOptInTokenHash: null,
        doubleOptInExpiresAt: null,
      },
    })

    await tx.audienceContact.update({
      where: { id: consent.contactId },
      data: {
        status: 'ACTIVE',
        unsubscribedAt: null,
      },
    })

    const audienceDef = getAudienceByRole(consent.contact.audienceRole)
    if (audienceDef) {
      const seg = await tx.audienceSegment.findUnique({
        where: { slug: audienceDef.defaultSegmentSlug },
      })
      if (seg) {
        await tx.contactSegmentMembership.upsert({
          where: {
            contactId_segmentId: {
              contactId: consent.contactId,
              segmentId: seg.id,
            },
          },
          update: {},
          create: {
            contactId: consent.contactId,
            segmentId: seg.id,
            assignedBy: 'opt_in',
          },
        })
      }
    }

    await tx.distributionAuditLog.create({
      data: {
        contactId: consent.contactId,
        action: 'double_opt_in_confirmed',
        actor: 'public',
        ipHash,
        metadata: {
          channel: consent.channel,
          audienceRole: consent.contact.audienceRole,
        },
      },
    })
  })

  return { status: 'ok', audienceRole: consent.contact.audienceRole }
}

export async function processAudienceUnsubscribe(params: {
  token?: string
  email?: string
  reason?: string
  source: 'one_click_link' | 'list_unsubscribe_post' | 'web_form' | 'admin'
  meta: RequestEvidenceMeta
}): Promise<{ ok: boolean; found: boolean }> {
  const salt = process.env.DISTRIBUTION_EVIDENCE_SALT || 'egitim-today-kvkk'
  const ipHash = hashEvidence(params.meta.ip, salt)
  const userAgentHash = hashEvidence(params.meta.userAgent, salt)

  let contact = null
  if (params.token) {
    contact = await prisma.audienceContact.findUnique({
      where: { unsubscribeTokenHash: hashToken(params.token) },
    })
  } else if (params.email) {
    contact = await prisma.audienceContact.findUnique({
      where: { email: params.email.trim().toLowerCase() },
    })
  }

  if (!contact) {
    return { ok: true, found: false }
  }

  const now = new Date()

  await prisma.$transaction(async (tx) => {
    await tx.contactConsent.updateMany({
      where: { contactId: contact.id, channel: 'EMAIL' },
      data: {
        status: 'WITHDRAWN',
        withdrawnAt: now,
        withdrawnReason: params.reason ?? null,
        doubleOptInTokenHash: null,
        doubleOptInExpiresAt: null,
        iysStatus: 'REVOKED',
      },
    })

    await tx.audienceContact.update({
      where: { id: contact.id },
      data: {
        status: 'UNSUBSCRIBED',
        unsubscribedAt: now,
      },
    })

    await tx.unsubscribeEvent.create({
      data: {
        contactId: contact.id,
        channel: 'EMAIL',
        reason: params.reason ?? null,
        source: params.source,
        ipHash,
        userAgentHash,
      },
    })

    await tx.distributionAuditLog.create({
      data: {
        contactId: contact.id,
        action: 'consent_withdrawn',
        actor: params.source === 'admin' ? 'admin' : 'public',
        ipHash,
        metadata: {
          channel: 'EMAIL',
          source: params.source,
          reason: params.reason ?? null,
        },
      },
    })
  })

  return { ok: true, found: true }
}

export interface AdminContactListFilters {
  role?: AudienceRole
  status?: ContactStatus
  search?: string
  limit?: number
}

export async function listAudienceContactsForAdmin(filters: AdminContactListFilters) {
  const limit = Math.min(Math.max(filters.limit ?? 200, 1), 1000)
  const where: {
    audienceRole?: AudienceRole
    status?: ContactStatus
    OR?: Array<Record<string, unknown>>
  } = {}

  if (filters.role) where.audienceRole = filters.role
  if (filters.status) where.status = filters.status
  if (filters.search?.trim()) {
    const q = filters.search.trim()
    where.OR = [
      { email: { contains: q, mode: 'insensitive' } },
      { fullName: { contains: q, mode: 'insensitive' } },
      { organizationName: { contains: q, mode: 'insensitive' } },
    ]
  }

  const [contacts, byRole, byStatus] = await Promise.all([
    prisma.audienceContact.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
      include: {
        consents: {
          include: {
            consentTextVersion: { select: { code: true, version: true } },
          },
        },
        segments: {
          include: {
            segment: { select: { slug: true, name: true } },
          },
        },
      },
    }),
    prisma.audienceContact.groupBy({
      by: ['audienceRole'],
      _count: { _all: true },
    }),
    prisma.audienceContact.groupBy({
      by: ['status'],
      _count: { _all: true },
    }),
  ])

  const roleCounts: Record<string, number> = {
    OGRENCI: 0,
    VELI: 0,
    OGRETMEN: 0,
    KURUM: 0,
    UNIVERSITE: 0,
  }
  for (const r of byRole) roleCounts[r.audienceRole] = r._count._all

  const statusCounts: Record<string, number> = {
    PENDING_CONFIRMATION: 0,
    ACTIVE: 0,
    UNSUBSCRIBED: 0,
    DELETED: 0,
  }
  for (const s of byStatus) statusCounts[s.status] = s._count._all

  return {
    contacts: contacts.map((c) => {
      const emailConsent = c.consents.find((x) => x.channel === 'EMAIL')
      return {
        id: c.id,
        email: c.email,
        fullName: c.fullName,
        audienceRole: c.audienceRole,
        status: c.status,
        isMinor: c.isMinor,
        guardianName: c.guardianName,
        guardianEmail: c.guardianEmail,
        organizationName: c.organizationName,
        city: c.city,
        gradeLevel: c.gradeLevel,
        sourcePage: c.sourcePage,
        segments: c.segments.map((m) => m.segment.slug),
        emailConsentStatus: emailConsent?.status ?? 'NONE',
        consentVersion: emailConsent?.consentTextVersion.version ?? '-',
        confirmedAt: emailConsent?.confirmedAt?.toISOString() ?? null,
        withdrawnAt: emailConsent?.withdrawnAt?.toISOString() ?? null,
        iysStatus: emailConsent?.iysStatus ?? 'NOT_APPLICABLE',
        createdAt: c.createdAt.toISOString(),
      }
    }),
    summary: {
      total: Object.values(statusCounts).reduce((a, b) => a + b, 0),
      byRole: roleCounts,
      byStatus: statusCounts,
    },
  }
}

export async function exportAudienceContactsCsvForAdmin(filters: AdminContactListFilters) {
  const data = await listAudienceContactsForAdmin({ ...filters, limit: 1000 })
  const rows: ContactCsvRow[] = data.contacts.map((c) => ({
    id: c.id,
    email: c.email,
    fullName: c.fullName,
    audienceRole: c.audienceRole,
    status: c.status,
    isMinor: c.isMinor,
    guardianName: c.guardianName,
    guardianEmail: c.guardianEmail,
    organizationName: c.organizationName,
    city: c.city,
    gradeLevel: c.gradeLevel,
    sourcePage: c.sourcePage,
    emailConsentStatus: c.emailConsentStatus,
    consentVersion: c.consentVersion,
    confirmedAt: c.confirmedAt,
    withdrawnAt: c.withdrawnAt,
    iysStatus: c.iysStatus,
    createdAt: c.createdAt,
  }))
  return serializeContactsCsv(rows)
}
