import { getDistributionSafetyStatus } from './featureFlags'

export type DistributionEmailKind = 'double_opt_in_confirmation' | 'bulk_campaign'

export interface DistributionEmailMessage {
  kind: DistributionEmailKind
  to: string
  subject: string
  text: string
  html: string
  unsubscribeUrl?: string
}

export interface EmailSendResult {
  ok: boolean
  provider: string
  messageId?: string
  blockedByFlag?: boolean
  skipped?: boolean
  error?: string
}

export interface EmailProvider {
  readonly name: string
  send(message: DistributionEmailMessage): Promise<EmailSendResult>
}

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function buildDoubleOptInEmail(params: {
  to: string
  fullName?: string | null
  audienceLabel: string
  confirmUrl: string
  unsubscribeUrl: string
  isMinor?: boolean
  guardianName?: string | null
}): DistributionEmailMessage {
  const greeting = params.fullName ? 'Merhaba ' + params.fullName + ',' : 'Merhaba,'
  const minorNote = params.isMinor
    ? '\nNot: 18 yaş altı öğrenci kaydı için veli/vasi onayı beyan edilmiştir.'
    : ''

  const text = [
    greeting,
    '',
    'egitim.today (' + params.audienceLabel + ') izinli içerik listesine kayıt talebiniz alındı.',
    'Kaydınızın aktif olması için aşağıdaki bağlantıya tıklayarak e-posta adresinizi doğrulayın (bağlantı 48 saat geçerlidir):',
    '',
    params.confirmUrl,
    minorNote,
    '',
    'Bu talebi siz oluşturmadıysanız bu e-postayı yok sayabilir veya tek tıkla kaydı iptal edebilirsiniz:',
    params.unsubscribeUrl,
    '',
    'egitim.today / learnconnect.net · KVKK uyumlu izinli bilgilendirme',
  ].join('\n')

  const html = [
    '<div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:0 auto;color:#101828;line-height:1.6">',
    '<p>' + escapeHtml(greeting) + '</p>',
    '<p><strong>egitim.today (' + escapeHtml(params.audienceLabel) + ')</strong> izinli içerik listesine kayıt talebiniz alındı.</p>',
    '<p>Kaydınızın aktif olması için aşağıdaki düğmeye tıklayarak e-posta adresinizi doğrulayın (bağlantı 48 saat geçerlidir):</p>',
    '<p style="margin:24px 0"><a href="' + escapeHtml(params.confirmUrl) + '" style="background:#1f7ae0;color:#ffffff;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:600">E-posta Adresimi Doğrula</a></p>',
    params.isMinor
      ? '<p style="font-size:13px;color:#475467">Not: 18 yaş altı öğrenci kaydı için veli/vasi onayı beyan edilmiştir.</p>'
      : '',
    '<p style="font-size:13px;color:#475467">Bu talebi siz oluşturmadıysanız bu e-postayı yok sayabilir veya <a href="' + escapeHtml(params.unsubscribeUrl) + '">tek tıkla abonelikten çıkabilirsiniz</a>.</p>',
    '<hr style="border:none;border-top:1px solid #e4e7ec;margin:20px 0" />',
    '<p style="font-size:12px;color:#667085">egitim.today / learnconnect.net · KVKK uyumlu izinli içerik bilgilendirmesi</p>',
    '</div>',
  ].join('')

  return {
    kind: 'double_opt_in_confirmation',
    to: params.to,
    subject: 'egitim.today (' + params.audienceLabel + ') — E-posta doğrulama',
    text,
    html,
    unsubscribeUrl: params.unsubscribeUrl,
  }
}

export function createNoopEmailProvider(): EmailProvider {
  return {
    name: 'noop',
    async send() {
      return { ok: true, provider: 'noop', skipped: true }
    },
  }
}

export function createResendEmailProvider(
  apiKey: string,
  from: string,
  fetchFn: typeof fetch = fetch,
): EmailProvider {
  return {
    name: 'resend',
    async send(message) {
      const headers: Record<string, string> = {}
      if (message.unsubscribeUrl) {
        headers['List-Unsubscribe'] = '<' + message.unsubscribeUrl + '>'
        headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click'
      }
      const res = await fetchFn('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: message.html,
          headers: Object.keys(headers).length ? headers : undefined,
        }),
      })
      if (!res.ok) {
        const body = await res.text().catch(() => '')
        return {
          ok: false,
          provider: 'resend',
          error: 'Resend HTTP ' + res.status + ': ' + body.slice(0, 200),
        }
      }
      const data = (await res.json().catch(() => ({}))) as { id?: string }
      return { ok: true, provider: 'resend', messageId: data.id }
    },
  }
}

export function createBrevoEmailProvider(
  apiKey: string,
  fromEmail: string,
  fromName: string,
  fetchFn: typeof fetch = fetch,
): EmailProvider {
  return {
    name: 'brevo',
    async send(message) {
      const headers: Record<string, string> = {}
      if (message.unsubscribeUrl) {
        headers['List-Unsubscribe'] = '<' + message.unsubscribeUrl + '>'
        headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click'
      }
      const res = await fetchFn('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          sender: { email: fromEmail, name: fromName },
          to: [{ email: message.to }],
          subject: message.subject,
          textContent: message.text,
          htmlContent: message.html,
          headers: Object.keys(headers).length ? headers : undefined,
        }),
      })
      if (!res.ok) {
        const body = await res.text().catch(() => '')
        return {
          ok: false,
          provider: 'brevo',
          error: 'Brevo HTTP ' + res.status + ': ' + body.slice(0, 200),
        }
      }
      const data = (await res.json().catch(() => ({}))) as { messageId?: string }
      return { ok: true, provider: 'brevo', messageId: data.messageId }
    },
  }
}

export function resolveEmailProvider(env: NodeJS.ProcessEnv = process.env): EmailProvider {
  const mode = (env.DISTRIBUTION_EMAIL_PROVIDER || 'noop').trim().toLowerCase()
  const fromEmail = (env.DISTRIBUTION_EMAIL_FROM || 'bildirim@egitim.today').trim()
  const fromName = (env.DISTRIBUTION_EMAIL_FROM_NAME || 'egitim.today').trim()

  if (mode === 'resend' && env.RESEND_API_KEY?.trim()) {
    return createResendEmailProvider(
      env.RESEND_API_KEY.trim(),
      fromName + ' <' + fromEmail + '>',
    )
  }

  if (mode === 'brevo' && env.BREVO_API_KEY?.trim()) {
    return createBrevoEmailProvider(env.BREVO_API_KEY.trim(), fromEmail, fromName)
  }

  return createNoopEmailProvider()
}

export async function sendDistributionEmail(
  message: DistributionEmailMessage,
  opts?: { provider?: EmailProvider; env?: NodeJS.ProcessEnv },
): Promise<EmailSendResult> {
  const env = opts?.env ?? process.env
  const safety = getDistributionSafetyStatus(env)

  if (message.kind === 'bulk_campaign' && !safety.canSendBulkCampaigns) {
    return {
      ok: false,
      provider: opts?.provider?.name || safety.emailProvider,
      blockedByFlag: true,
      error: safety.blockReason || 'Toplu gönderim kapalı.',
    }
  }

  const provider = opts?.provider ?? resolveEmailProvider(env)
  return provider.send(message)
}
