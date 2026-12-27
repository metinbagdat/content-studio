# Rol segment brief — SM lead magnet (learncon #2171)

Bağlı epic: [content-studio #31](https://github.com/metinbagdat/content-studio/issues/31) (hedef kitle odaklı SM pazarlama).
Üst issue: [learncon #2171](https://github.com/metinbagdat/learncon/issues/2171) — rol bazlı SM lead magnet operasyonu.

## Segment → rol → birinci taraf landing

| CS segmenti (#31 / CS-SM-01) | Rol | audience | Magnet | Magnet slug (learncon) | Landing (birinci taraf opt-in) |
|---|---|---|---|---|---|
| tyt / ayt / lgs / genel | Öğrenci | `student` | Analiz sonucu / kişisel plan | `ogrenci-calisma-plani` | `/analiz` |
| veli | Veli | `parent` | Örnek haftalık veli raporu | `veli-haftalik-rapor` | `/veli` |
| egitimci | Öğretmen | `teacher` | Sınıf kazanım / Risk Radar önizleme | `ogretmen-sinif-analizi` | `/ogretmen` |
| (kurum şablonları) | Kurum | `org` | Pilot başvurusu + ROI | `kurumlar-pilot` | `/kurumlar` |

## Uygulama

- Kod: `lib/growth/roleLeadMagnetCta.ts`.
- Atomization türevleri (`generateAllDerivatives`) ve pipeline `SOCIAL_CAPTION` çıktısı kaydedilmeden önce #2153 `/analiz` SM CTA'sı segmente göre çevrilir: veli → `/veli?…&audience=parent`, eğitimci → `/ogretmen?…&audience=teacher`, diğerleri → `/analiz?…&utm_campaign=sm_analiz&audience=student`.
- YouTube açıklama alt bilgisi (`buildYouTubeMetadata`) türevin `metadata.segment` değerine göre aynı kuralı uygular.
- Veli / çapraz rol şablonlarındaki `/veli`, `/ogretmen`, `/kurumlar` CTA'ları `audience=` taşır.

## Uyum

- CTA yalnız egitim.today birinci taraf opt-in formlarına gider. SM veya üçüncü taraf içeriklerden e-posta/telefon toplama ya da çıkarım yok.
- Form sonrası çift onay (learncon #2763) tamamlanmadan nurture gönderilmez.
- Ücretli araç yok; yeni cron yok.
