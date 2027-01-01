import { z } from 'zod'
import { DISTRIBUTION_ROLES, type DistributionAudienceRole } from './audiences'

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Geçerli bir e-posta adresi girin.')
  .max(254, 'E-posta adresi çok uzun.')

const optionalShortText = (max = 120) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v && v.length > 0 ? v : undefined))

export const optInPayloadSchema = z
  .object({
    email: emailSchema,
    fullName: optionalShortText(120),
    phone: optionalShortText(30),
    audienceRole: z.enum(DISTRIBUTION_ROLES),
    isMinor: z.boolean().optional().default(false),
    guardianName: optionalShortText(120),
    guardianEmail: z
      .string()
      .trim()
      .toLowerCase()
      .optional()
      .transform((v) => (v && v.length > 0 ? v : undefined)),
    guardianConsentConfirmed: z.boolean().optional().default(false),
    organizationName: optionalShortText(160),
    city: optionalShortText(80),
    gradeLevel: optionalShortText(80),
    sourcePage: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .optional()
      .default('/katil'),
    utmSource: optionalShortText(100),
    utmMedium: optionalShortText(100),
    utmCampaign: optionalShortText(100),
    kvkkAcknowledged: z.boolean(),
    emailConsentGranted: z.boolean(),
  })
  .superRefine((data, ctx) => {
    if (!data.kvkkAcknowledged) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['kvkkAcknowledged'],
        message: 'Devam etmek için KVKK Aydınlatma Metnini okuduğunuzu onaylamalısınız.',
      })
    }

    if (!data.emailConsentGranted) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['emailConsentGranted'],
        message: 'E-posta ile içerik bilgilendirmesi için açık rıza kutusunu işaretlemelisiniz.',
      })
    }

    const requiresGuardian = data.audienceRole === 'OGRENCI' && data.isMinor
    if (requiresGuardian) {
      if (!data.guardianName) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['guardianName'],
          message: '18 yaş altı öğrenciler için veli/vasi adı zorunludur.',
        })
      }
      if (!data.guardianEmail || !emailSchema.safeParse(data.guardianEmail).success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['guardianEmail'],
          message: '18 yaş altı öğrenciler için geçerli bir veli/vasi e-posta adresi zorunludur.',
        })
      }
      if (!data.guardianConsentConfirmed) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['guardianConsentConfirmed'],
          message: '18 yaş altı öğrenciler için veli/vasi açık rıza onayı zorunludur.',
        })
      }
    }
  })

export type OptInPayload = z.infer<typeof optInPayloadSchema>

export const unsubscribePayloadSchema = z
  .object({
    token: z.string().trim().min(10).max(200).optional(),
    email: emailSchema.optional(),
    reason: optionalShortText(300),
  })
  .superRefine((data, ctx) => {
    if (!data.token && !data.email) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['email'],
        message: 'Abonelik iptali için geçerli bir bağlantı tokenı veya e-posta adresi gerekir.',
      })
    }
  })

export type UnsubscribePayload = z.infer<typeof unsubscribePayloadSchema>

export function normalizeRoleFilter(raw: string | null | undefined): DistributionAudienceRole | undefined {
  if (!raw) return undefined
  const upper = raw.trim().toUpperCase()
  return (DISTRIBUTION_ROLES as readonly string[]).includes(upper)
    ? (upper as DistributionAudienceRole)
    : undefined
}
