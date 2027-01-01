import { describe, expect, it, vi } from 'vitest'
import { AUDIENCE_SLUGS, getAudienceByRole, getAudienceBySlug, isDistributionRole } from './audiences'
import { getActiveConsentText } from './consentText'
import { escapeCsvCell, serializeContactsCsv } from './csvExport'
import {
  buildDoubleOptInEmail,
  createBrevoEmailProvider,
  createNoopEmailProvider,
  createResendEmailProvider,
  resolveEmailProvider,
  sendDistributionEmail,
} from './emailProvider'
import { getDistributionSafetyStatus, isBulkDistributionEnabled } from './featureFlags'
import { extractClientIp, generateSecureToken, hashEvidence, hashToken, resolveAppBaseUrl } from './tokens'
import { normalizeRoleFilter, optInPayloadSchema, unsubscribePayloadSchema } from './validation'

describe('distribution audiences & consent text', () => {
  it('exposes all 5 audiences by slug and role', () => {
    expect(AUDIENCE_SLUGS).toEqual(['ogrenci', 'veli', 'ogretmen', 'kurum', 'universite'])
    for (const slug of AUDIENCE_SLUGS) {
      const def = getAudienceBySlug(slug)
      expect(def).not.toBeNull()
      expect(getAudienceByRole(def!.role)?.slug).toBe(slug)
      expect(isDistributionRole(def!.role)).toBe(true)
    }
    expect(getAudienceBySlug('unknown')).toBeNull()
    expect(isDistributionRole('ADMIN')).toBe(false)
  })

  it('returns deterministic sha256 hash for active KVKK consent text', () => {
    const c1 = getActiveConsentText()
    const c2 = getActiveConsentText()
    expect(c1.version).toBe('1.0.0')
    expect(c1.sha256Hash).toHaveLength(64)
    expect(c1.sha256Hash).toBe(c2.sha256Hash)
    expect(c1.bodyMarkdown).toContain('6698')
    expect(c1.bodyMarkdown).toContain('İYS')
  })
})

describe('distribution tokens & evidence hashing', () => {
  it('generates unique tokens and hashes consistently without exposing raw values', () => {
    const t1 = generateSecureToken()
    const t2 = generateSecureToken()
    expect(t1).not.toBe(t2)
    expect(hashToken(t1)).toHaveLength(64)
    expect(hashToken(t1)).toBe(hashToken(' ' + t1 + ' '))
    expect(hashEvidence('198.51.100.10', 'salt')).not.toBe('198.51.100.10')
    expect(hashEvidence('', 'salt')).toBeNull()
  })

  it('extracts client IP from x-forwarded-for or x-real-ip', () => {
    const h1 = new Headers({ 'x-forwarded-for': '203.0.113.5, 10.0.0.1' })
    expect(extractClientIp(h1)).toBe('203.0.113.5')
    const h2 = new Headers({ 'x-real-ip': '198.51.100.7' })
    expect(extractClientIp(h2)).toBe('198.51.100.7')
    expect(extractClientIp(new Headers())).toBeNull()
  })

  it('resolves base URL cleanly', () => {
    expect(resolveAppBaseUrl({ NEXT_PUBLIC_APP_URL: 'https://studio.egitim.today/' })).toBe('https://studio.egitim.today')
    expect(resolveAppBaseUrl({ VERCEL_URL: 'studio.vercel.app' })).toBe('https://studio.vercel.app')
  })
})

describe('distribution opt-in validation (KVKK + minor parental consent)', () => {
  it('accepts valid adult opt-in and normalizes email', () => {
    const res = optInPayloadSchema.safeParse({
      email: '  Veli@Example.COM ',
      fullName: 'Ayşe Yılmaz',
      audienceRole: 'VELI',
      kvkkAcknowledged: true,
      emailConsentGranted: true,
    })
    expect(res.success).toBe(true)
    if (res.success) {
      expect(res.data.email).toBe('veli@example.com')
      expect(res.data.isMinor).toBe(false)
    }
  })

  it('rejects opt-in without explicit KVKK or email consent checkboxes', () => {
    const res = optInPayloadSchema.safeParse({
      email: 'ogretmen@example.com',
      audienceRole: 'OGRETMEN',
      kvkkAcknowledged: false,
      emailConsentGranted: false,
    })
    expect(res.success).toBe(false)
    if (!res.success) {
      const paths = res.error.issues.map((i) => i.path.join('.'))
      expect(paths).toContain('kvkkAcknowledged')
      expect(paths).toContain('emailConsentGranted')
    }
  })

  it('enforces guardian name, valid email, and parental consent for under-18 students', () => {
    const missing = optInPayloadSchema.safeParse({
      email: 'ogrenci@example.com',
      audienceRole: 'OGRENCI',
      isMinor: true,
      kvkkAcknowledged: true,
      emailConsentGranted: true,
    })
    expect(missing.success).toBe(false)
    if (!missing.success) {
      const paths = missing.error.issues.map((i) => i.path.join('.'))
      expect(paths).toContain('guardianName')
      expect(paths).toContain('guardianEmail')
      expect(paths).toContain('guardianConsentConfirmed')
    }

    const validMinor = optInPayloadSchema.safeParse({
      email: 'ogrenci@example.com',
      audienceRole: 'OGRENCI',
      isMinor: true,
      guardianName: 'Mehmet Kaya',
      guardianEmail: 'veli.kaya@example.com',
      guardianConsentConfirmed: true,
      kvkkAcknowledged: true,
      emailConsentGranted: true,
    })
    expect(validMinor.success).toBe(true)
  })

  it('validates unsubscribe payload and role filter helper', () => {
    expect(unsubscribePayloadSchema.safeParse({}).success).toBe(false)
    expect(unsubscribePayloadSchema.safeParse({ email: 'a@b.com' }).success).toBe(true)
    expect(normalizeRoleFilter('kurum')).toBe('KURUM')
    expect(normalizeRoleFilter('invalid')).toBeUndefined()
  })
})

describe('distribution feature flags & email provider guard', () => {
  it('keeps bulk sending strictly disabled by default and requires BOTH flags', () => {
    expect(isBulkDistributionEnabled({})).toBe(false)
    expect(isBulkDistributionEnabled({ DISTRIBUTION_BULK_SEND_ENABLED: 'true' })).toBe(false)
    expect(isBulkDistributionEnabled({ DISTRIBUTION_IYS_VERIFIED: 'true' })).toBe(false)
    expect(
      isBulkDistributionEnabled({
        DISTRIBUTION_BULK_SEND_ENABLED: 'true',
        DISTRIBUTION_IYS_VERIFIED: 'true',
      }),
    ).toBe(true)

    const status = getDistributionSafetyStatus({})
    expect(status.canSendBulkCampaigns).toBe(false)
    expect(status.blockReason).toContain('İYS')
  })

  it('blocks bulk_campaign emails at provider guard while allowing double_opt_in_confirmation', async () => {
    const spySend = vi.fn().mockResolvedValue({ ok: true, provider: 'mock', messageId: 'm1' })
    const mockProvider = { name: 'mock', send: spySend }

    const bulkRes = await sendDistributionEmail(
      {
        kind: 'bulk_campaign',
        to: 'user@example.com',
        subject: 'Newsletter',
        text: 'Hello',
        html: '<p>Hello</p>',
      },
      { provider: mockProvider, env: {} },
    )
    expect(bulkRes.ok).toBe(false)
    expect(bulkRes.blockedByFlag).toBe(true)
    expect(spySend).not.toHaveBeenCalled()

    const confirmMsg = buildDoubleOptInEmail({
      to: 'user@example.com',
      fullName: 'Ali',
      audienceLabel: 'Veli',
      confirmUrl: 'https://studio.egitim.today/api/distribution/confirm?token=abc',
      unsubscribeUrl: 'https://studio.egitim.today/api/distribution/unsubscribe?token=xyz',
    })
    const confirmRes = await sendDistributionEmail(confirmMsg, { provider: mockProvider, env: {} })
    expect(confirmRes.ok).toBe(true)
    expect(spySend).toHaveBeenCalledTimes(1)
  })

  it('defaults to noop provider and supports Resend / Brevo REST payloads with List-Unsubscribe headers', async () => {
    const noop = resolveEmailProvider({})
    expect(noop.name).toBe('noop')
    const noopRes = await createNoopEmailProvider().send({
      kind: 'double_opt_in_confirmation',
      to: 'a@b.com',
      subject: 'Test',
      text: 't',
      html: '<p>t</p>',
    })
    expect(noopRes.skipped).toBe(true)

    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: 're_123', messageId: 'br_456' }),
    }) as unknown as typeof fetch

    const resend = createResendEmailProvider('re_key', 'egitim.today <bildirim@egitim.today>', mockFetch)
    const r1 = await resend.send({
      kind: 'double_opt_in_confirmation',
      to: 'a@b.com',
      subject: 'Doğrula',
      text: 'Link',
      html: '<p>Link</p>',
      unsubscribeUrl: 'https://studio.egitim.today/api/distribution/unsubscribe?token=t1',
    })
    expect(r1.ok).toBe(true)
    expect(r1.messageId).toBe('re_123')

    const brevo = createBrevoEmailProvider('br_key', 'bildirim@egitim.today', 'egitim.today', mockFetch)
    const r2 = await brevo.send({
      kind: 'double_opt_in_confirmation',
      to: 'a@b.com',
      subject: 'Doğrula',
      text: 'Link',
      html: '<p>Link</p>',
      unsubscribeUrl: 'https://studio.egitim.today/api/distribution/unsubscribe?token=t1',
    })
    expect(r2.ok).toBe(true)
    expect(r2.messageId).toBe('br_456')
  })
  it('falls back to noop when provider is brevo but BREVO_API_KEY is unset, and uses brevo when key is set', () => {
    expect(resolveEmailProvider({ DISTRIBUTION_EMAIL_PROVIDER: 'brevo' }).name).toBe('noop')
    expect(resolveEmailProvider({ DISTRIBUTION_EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'xkeysib-test' }).name).toBe('brevo')
  })
})

describe('distribution CSV export', () => {
  it('escapes formula injection prefixes and quotes commas properly', () => {
    expect(escapeCsvCell('=CMD()')).toBe("'=CMD()")
    expect(escapeCsvCell('+123')).toBe("'+123")
    expect(escapeCsvCell('Ad, Soyad')).toBe('"Ad, Soyad"')
    const csv = serializeContactsCsv([
      {
        id: '1',
        email: 'a@b.com',
        fullName: 'Ayşe, Yılmaz',
        audienceRole: 'VELI',
        status: 'ACTIVE',
        isMinor: false,
        guardianName: null,
        guardianEmail: null,
        organizationName: null,
        city: 'İstanbul',
        gradeLevel: null,
        sourcePage: '/katil/veli',
        emailConsentStatus: 'GRANTED',
        consentVersion: '1.0.0',
        confirmedAt: '2027-01-01T10:00:00.000Z',
        withdrawnAt: null,
        iysStatus: 'PENDING_REGISTRATION',
        createdAt: '2027-01-01T09:00:00.000Z',
      },
    ])
    expect(csv.startsWith('\uFEFF')).toBe(true)
    expect(csv).toContain('"Ayşe, Yılmaz"')
    expect(csv).toContain('İstanbul')
  })
})
