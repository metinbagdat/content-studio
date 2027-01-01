import crypto from 'node:crypto'

export const CONSENT_TEXT_CODE = 'egitim_today_distribution_kvkk'
export const CONSENT_TEXT_VERSION = '1.0.0'

export interface ConsentTextSpec {
  code: string
  version: string
  title: string
  summaryBullets: string[]
  bodyMarkdown: string
  sha256Hash: string
}

const BODY_MARKDOWN = [
  '### egitim.today / learnconnect.net — KVKK Aydınlatma Metni ve Açık Rıza Beyanı (v1.0.0)',
  '',
  '**Veri Sorumlusu:** egitim.today / learnconnect.net (Metin Bağdat — bireysel eğitim araştırmacısı ve platform kurucusu; resmi şirket kuruluşu tamamlandığında güncel unvan bu metnin yeni sürümünde yayınlanır).',
  '',
  '**İşlenen Kişisel Veriler:** E-posta adresiniz, isteğe bağlı ad-soyad, seçtiğiniz kitle rolü (öğrenci, veli, öğretmen, kurum, üniversite), isteğe bağlı kurum/sınıf/şehir bilgisi ve izin delili verileri (izin zaman damgası, metin sürümü, kaynak sayfa, tek yönlü özetlenmiş IP ve tarayıcı bilgisi). 18 yaş altı öğrenciler için veli/vasi adı ve e-posta adresi de alınır.',
  '',
  '**İşleme Amacı ve Hukuki Sebep:** 6698 sayılı KVKK m. 5/1 kapsamında yalnızca açık rızanıza dayanarak; egitim.today eğitim yazıları, kullanım videoları, podcast bölümleri ve rehber bağlantılarının seçtiğiniz kanaldan iletilmesi ve rıza kayıtlarının mevzuata uygun şekilde saklanması amacıyla işlenir.',
  '',
  '**Çift Onay (Double Opt-In) ve İYS Uyumluluğu:** Kayıt sonrasında adresinizi doğrulamanız için tek seferlik bir onay e-postası gönderilir. 6563 sayılı Elektronik Ticaretin Düzenlenmesi Hakkında Kanun ve İYS (İleti Yönetim Sistemi) yükümlülükleri gereği, resmi şirket/vergi kaydı ve İYS entegrasyonu tamamlanmadan toplu ticari ileti gönderimi yapılmaz.',
  '',
  '**Aktarım ve Veri Güvenliği:** Verileriniz üçüncü taraflara satılmaz, kiralanmaz veya izinsiz paylaşılmaz. Yalnızca barındırma ve e-posta doğrulama altyapı sağlayıcılarıyla en az ayrıcalık ve şifreleme ilkeleriyle sınırlı olarak işlenir.',
  '',
  '**18 Yaş Altı Öğrenciler:** 18 yaşından küçük öğrencilerin kayıt olabilmesi için veli veya yasal temsilcisinin açık rızası zorunludur.',
  '',
  '**Haklarınız (KVKK m. 11):** Her gönderide yer alan tek tık abonelik iptali bağlantısı veya /abonelik-iptal sayfası üzerinden rızanızı dilediğiniz an ücretsiz geri çekebilir; verilerinizin silinmesini, düzeltilmesini veya bilgi verilmesini talep edebilirsiniz.',
].join('\n')

export function computeTextHash(text: string): string {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex')
}

export function getActiveConsentText(): ConsentTextSpec {
  return {
    code: CONSENT_TEXT_CODE,
    version: CONSENT_TEXT_VERSION,
    title: 'KVKK Aydınlatma Metni ve İzinli İçerik Bilgilendirme Rızası',
    summaryBullets: [
      'Verileriniz yalnızca egitim.today eğitim içeriklerini iletmek için işlenir; asla satılmaz veya üçüncü taraflarla izinsiz paylaşılmaz.',
      'Kaydınızın aktif olması için e-postanıza gelen çift onay (double opt-in) bağlantısını onaylamanız gerekir.',
      '18 yaş altı öğrenciler için veli/vasi açık rızası zorunludur.',
      'İstediğiniz an tek tıkla abonelikten çıkabilir ve rızanızı geri çekebilirsiniz.',
    ],
    bodyMarkdown: BODY_MARKDOWN,
    sha256Hash: computeTextHash(BODY_MARKDOWN),
  }
}
