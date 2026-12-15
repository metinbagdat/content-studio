/** Parse KEY=VALUE lines (dotenv subset). Values are never logged by callers. */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const i = line.indexOf('=')
    if (i < 1) continue
    const k = line.slice(0, i).trim().replace(/^export\s+/, '')
    let v = line.slice(i + 1).trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1)
    out[k] = v
  }
  return out
}

/** Host[:port]/dbname only — never user or password. */
export function dbFingerprint(url: string | undefined): string {
  if (!url) return '(yok)'
  try {
    const u = new URL(url.replace(/^postgres(ql)?:/, 'http:'))
    return u.host + u.pathname
  } catch {
    return '(çözümlenemedi)'
  }
}

export function isLocalDb(url: string | undefined): boolean {
  return !!url && /(^|[@/])(localhost|127\.0\.0\.1|host\.docker\.internal)(:|\/|$)/i.test(url)
}
