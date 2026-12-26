import assert from 'node:assert/strict'
import { analizSmCtaUrl, canonicalArticleUrl, shareCtaBlock, withShareCta, youtubeDescriptionFooter } from './canonicalUrl'

const wp = 'https://blog.egitim.today/egitimde-yeni-akis-yapay-zeka-etkilesim/'
assert.equal(canonicalArticleUrl([`wp-link:${wp}`, 'wp-published', 'blog:ignored-slug']), wp)
assert.equal(
  canonicalArticleUrl(['blog:zamani-zafere-donusturmek']),
  'https://www.egitim.today/blog/zamani-zafere-donusturmek',
)
assert.equal(canonicalArticleUrl(['wp-published']), undefined)
assert.equal(canonicalArticleUrl([]), undefined)

const cta = shareCtaBlock(wp)
assert.match(cta, /egitim\.today\/analiz\?utm_source=social&utm_medium=social&utm_campaign=sm_analiz/)
assert.match(cta, /Yazı: https:\/\/blog\.egitim\.today\//)
assert.doesNotMatch(cta, /www\.egitim\.today\/blog/)

const twitter = withShareCta('x'.repeat(400), wp, 'TWITTER')
const [twitterBody, twitterLink] = twitter.split('\nYazı: ')
assert.ok(twitterBody.length <= 280)
assert.equal(twitterLink, wp)
assert.doesNotMatch(twitterBody, /https?:\/\//)

console.log('canonicalUrl ok')

assert.equal(
  analizSmCtaUrl('TIKTOK'),
  'https://egitim.today/analiz?utm_source=tiktok&utm_medium=social&utm_campaign=sm_analiz',
)
const ig = withShareCta('Kanca', wp, 'INSTAGRAM')
assert.match(ig, /egitim\.today\/analiz\?utm_source=instagram&utm_medium=social/)
assert.match(ig, /Yazı: https:\/\/blog\.egitim\.today\//)
assert.match(youtubeDescriptionFooter(wp), /utm_source=youtube&utm_medium=social/)
console.log('canonicalUrl 2153 ok')
