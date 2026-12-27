import { describe, expect, it } from 'vitest'
import {
  ROLE_LEAD_MAGNETS,
  applyRoleLeadMagnetCta,
  audienceForSegment,
  roleLeadMagnetCtaUrl,
} from './roleLeadMagnetCta'
import { analizSmCtaLine, youtubeDescriptionFooter } from '../content/canonicalUrl'

describe('learncon #2171 role lead magnet CTA', () => {
  it('maps content segments to role audiences', () => {
    expect(audienceForSegment('tyt')).toBe('student')
    expect(audienceForSegment('ayt')).toBe('student')
    expect(audienceForSegment('lgs')).toBe('student')
    expect(audienceForSegment('genel')).toBe('student')
    expect(audienceForSegment('veli')).toBe('parent')
    expect(audienceForSegment('egitimci')).toBe('teacher')
  })

  it('lists 4 roles with magnet slug and first-party landing', () => {
    expect(ROLE_LEAD_MAGNETS.student.landingPath).toBe('/analiz')
    expect(ROLE_LEAD_MAGNETS.parent).toMatchObject({ landingPath: '/veli', magnetSlug: 'veli-haftalik-rapor' })
    expect(ROLE_LEAD_MAGNETS.teacher).toMatchObject({ landingPath: '/ogretmen', magnetSlug: 'ogretmen-sinif-analizi' })
    expect(ROLE_LEAD_MAGNETS.org).toMatchObject({ landingPath: '/kurumlar', magnetSlug: 'kurumlar-pilot' })
    for (const audience of ['student', 'parent', 'teacher', 'org'] as const) {
      const url = new URL(roleLeadMagnetCtaUrl(audience, 'INSTAGRAM'))
      expect(url.host).toBe('egitim.today')
      expect(url.pathname).toBe(ROLE_LEAD_MAGNETS[audience].landingPath)
      expect(url.searchParams.get('audience')).toBe(audience)
      expect(url.searchParams.get('utm_source')).toBe('instagram')
    }
  })

  it('keeps student share CTA on /analiz and adds audience=student', () => {
    const text = 'Kanca' + analizSmCtaLine('TIKTOK') + '\nYazı: https://blog.egitim.today/yazilar/tyt'
    const out = applyRoleLeadMagnetCta(text, 'tyt')
    expect(out).toContain('https://egitim.today/analiz?utm_source=tiktok&utm_medium=social&utm_campaign=sm_analiz&audience=student')
    expect(out).toContain('Yazı: https://blog.egitim.today/yazilar/tyt')
  })

  it('routes veli and egitimci segments to role landings', () => {
    const veli = applyRoleLeadMagnetCta('Veli' + analizSmCtaLine('INSTAGRAM'), 'veli')
    expect(veli).toContain('https://egitim.today/veli?utm_source=instagram&utm_medium=social&utm_campaign=sm_lead_magnet&audience=parent')
    expect(veli).not.toContain('/analiz?')
    const teacher = applyRoleLeadMagnetCta('Öğretmen' + analizSmCtaLine('LINKEDIN'), 'egitimci')
    expect(teacher).toContain('https://egitim.today/ogretmen?utm_source=linkedin&utm_medium=social&utm_campaign=sm_lead_magnet&audience=teacher')
  })

  it('rewrites the YouTube footer by segment', () => {
    const footer = youtubeDescriptionFooter('https://blog.egitim.today/yazilar/veli-rapor')
    expect(applyRoleLeadMagnetCta(footer, 'veli', 'YOUTUBE')).toContain('/veli?utm_source=youtube')
    expect(applyRoleLeadMagnetCta(footer, null, 'YOUTUBE')).toContain('/analiz?utm_source=youtube&utm_medium=social&utm_campaign=sm_analiz&audience=student')
  })

  it('leaves text without the SM CTA unchanged', () => {
    expect(applyRoleLeadMagnetCta('Sadece metin', 'veli')).toBe('Sadece metin')
  })
})
