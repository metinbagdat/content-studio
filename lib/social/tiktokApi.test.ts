import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchTikTokUser } from './tiktokApi'

function mockJson(status: number, body: unknown) {
  const fn = vi.fn(async () =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json' },
    }),
  )
  vi.stubGlobal('fetch', fn)
  return fn
}

describe('fetchTikTokUser', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('TikTok v2 başarı yanıtındaki error.code="ok" nesnesini hata saymaz', async () => {
    const fn = mockJson(200, {
      data: { user: { open_id: 'open-123', display_name: 'egitim.today', avatar_url: 'https://x/a.png' } },
      error: { code: 'ok', message: '', log_id: '20270102051125ABC' },
    })
    const user = await fetchTikTokUser('token')
    expect(user.open_id).toBe('open-123')
    expect(user.display_name).toBe('egitim.today')
    expect(String((fn.mock.calls[0] as unknown[] | undefined)?.[0])).toContain('/user/info/')
  })

  it('error nesnesi olmayan 200 yanıtını kabul eder', async () => {
    mockJson(200, { data: { user: { open_id: 'open-456' } } })
    await expect(fetchTikTokUser('token')).resolves.toMatchObject({ open_id: 'open-456' })
  })

  it('gerçek API hatasında hata fırlatır', async () => {
    mockJson(401, {
      error: { code: 'access_token_invalid', message: 'Access token is invalid', log_id: 'x' },
    })
    await expect(fetchTikTokUser('bad')).rejects.toThrow('TikTok user info 401: Access token is invalid')
  })

  it('200 dönse bile error.code "ok" değilse hata fırlatır', async () => {
    mockJson(200, { data: {}, error: { code: 'scope_not_authorized', message: '' } })
    await expect(fetchTikTokUser('token')).rejects.toThrow('TikTok user info 200: scope_not_authorized')
  })
})
