import crypto from 'node:crypto'

export const DOUBLE_OPT_IN_TTL_MS = 48 * 60 * 60 * 1000 // 48 hours

export function generateSecureToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url')
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken.trim(), 'utf8').digest('hex')
}

/**
 * One-way hash for IP address or User-Agent so raw PII is never stored in consent evidence.
 */
export function hashEvidence(value: string | null | undefined, salt = ''): string | null {
  const cleaned = (value || '').trim()
  if (!cleaned) return null
  return crypto
    .createHash('sha256')
    .update(salt + ':' + cleaned, 'utf8')
    .digest('hex')
}

export function extractClientIp(headers: Headers): string | null {
  const forwarded = headers.get('x-forwarded-for')
  if (forwarded) {
    const first = forwarded.split(',')[0]?.trim()
    if (first) return first
  }
  const realIp = headers.get('x-real-ip')?.trim()
  return realIp || null
}

export function resolveAppBaseUrl(env: NodeJS.ProcessEnv = process.env): string {
  const raw =
    env.NEXT_PUBLIC_APP_URL?.trim() ||
    env.CONTENT_STUDIO_URL?.trim() ||
    (env.VERCEL_URL ? 'https://' + env.VERCEL_URL.trim() : '') ||
    'http://localhost:3100'
  return raw.replace(/\/+$/, '')
}
