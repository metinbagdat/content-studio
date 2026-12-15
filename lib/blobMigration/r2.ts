import { AwsClient } from 'aws4fetch'

export type R2Config = {
  accountId: string
  accessKeyId: string
  secretAccessKey: string
  bucket: string
  /** Optional: eu | fedramp | us (only for buckets created with a jurisdiction). */
  jurisdiction?: string
}

export type R2Object = { key: string; size: number }

export function r2ConfigFromEnv(env: Record<string, string | undefined> = process.env): R2Config {
  const need = ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET'] as const
  const missing = need.filter((k) => !env[k]?.trim())
  if (missing.length) throw new Error('Eksik ortam değişkenleri: ' + missing.join(', '))
  const j = env.R2_JURISDICTION?.trim().toLowerCase()
  if (j && !['eu', 'fedramp', 'us'].includes(j)) throw new Error('R2_JURISDICTION yalnız eu | fedramp | us olabilir')
  return {
    accountId: env.R2_ACCOUNT_ID!.trim(),
    accessKeyId: env.R2_ACCESS_KEY_ID!.trim(),
    secretAccessKey: env.R2_SECRET_ACCESS_KEY!.trim(),
    bucket: env.R2_BUCKET!.trim(),
    jurisdiction: j || undefined,
  }
}

export function encodeKey(key: string): string {
  return key.split('/').map(encodeURIComponent).join('/')
}

function xmlUnescape(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

export function parseListXml(xml: string): { objects: R2Object[]; truncated: boolean; nextToken?: string } {
  const objects: R2Object[] = []
  for (const m of xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)) {
    const key = /<Key>([\s\S]*?)<\/Key>/.exec(m[1])?.[1]
    const size = /<Size>(\d+)<\/Size>/.exec(m[1])?.[1]
    if (key !== undefined && size !== undefined) objects.push({ key: xmlUnescape(key), size: Number(size) })
  }
  const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml)
  const next = /<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/.exec(xml)?.[1]
  return { objects, truncated, nextToken: next ? xmlUnescape(next) : undefined }
}

type FetchLike = (req: Request) => Promise<Response>

/** Tiny S3-compatible client for R2 (list / head / put) over aws4fetch SigV4. */
export class R2Client {
  readonly endpoint: string
  private aws: AwsClient
  /** Class A operations issued (list/put) — R2 free tier: 1M per month. */
  classA = 0
  /** Class B operations issued (head/get). Free tier: 10M per month. */
  classB = 0

  constructor(
    private cfg: R2Config,
    private doFetch: FetchLike = (r) => fetch(r),
  ) {
    const jur = cfg.jurisdiction ? cfg.jurisdiction + '.' : ''
    this.endpoint = 'https://' + cfg.accountId + '.' + jur + 'r2.cloudflarestorage.com'
    this.aws = new AwsClient({
      accessKeyId: cfg.accessKeyId,
      secretAccessKey: cfg.secretAccessKey,
      service: 's3',
      region: 'auto',
    })
  }

  private objectUrl(key: string) {
    return this.endpoint + '/' + this.cfg.bucket + '/' + encodeKey(key)
  }

  private async send(url: string, init: RequestInit): Promise<Response> {
    const signed = await this.aws.sign(url, init)
    return this.doFetch(signed)
  }

  async listAll(prefix = ''): Promise<R2Object[]> {
    const out: R2Object[] = []
    let token: string | undefined
    do {
      const q = new URLSearchParams({ 'list-type': '2', 'max-keys': '1000' })
      if (prefix) q.set('prefix', prefix)
      if (token) q.set('continuation-token', token)
      this.classA++
      const res = await this.send(this.endpoint + '/' + this.cfg.bucket + '?' + q.toString(), { method: 'GET' })
      if (!res.ok) throw new Error('R2 list HTTP ' + res.status + ' ' + (await res.text()).slice(0, 200))
      const page = parseListXml(await res.text())
      out.push(...page.objects)
      token = page.truncated ? page.nextToken : undefined
    } while (token)
    return out
  }

  async head(key: string): Promise<{ size: number } | null> {
    this.classB++
    const res = await this.send(this.objectUrl(key), { method: 'HEAD' })
    if (res.status === 404) return null
    if (!res.ok) throw new Error('R2 head HTTP ' + res.status)
    return { size: Number(res.headers.get('content-length') ?? NaN) }
  }

  async put(key: string, body: Uint8Array, contentType: string): Promise<void> {
    this.classA++
    const res = await this.send(this.objectUrl(key), {
      method: 'PUT',
      body: body as unknown as BodyInit,
      headers: { 'content-type': contentType },
    })
    if (!res.ok) throw new Error('R2 put HTTP ' + res.status + ' ' + (await res.text()).slice(0, 200))
  }
}

export function contentTypeForKey(key: string): string {
  const ext = key.split('.').pop()?.toLowerCase()
  switch (ext) {
    case 'mp4':
      return 'video/mp4'
    case 'mp3':
      return 'audio/mpeg'
    case 'png':
      return 'image/png'
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg'
    default:
      return 'application/octet-stream'
  }
}
