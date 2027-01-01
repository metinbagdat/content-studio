export interface DistributionSafetyStatus {
  bulkSendEnabled: boolean
  iysVerified: boolean
  canSendBulkCampaigns: boolean
  emailProvider: string
  doubleOptInEnabled: boolean
  blockReason: string | null
}

function isTruthyFlag(val: string | undefined): boolean {
  return (val || '').trim().toLowerCase() === 'true'
}

/**
 * Double safety gate for Turkish Law No. 6563 & IYS (Ileti Yonetim Sistemi):
 * Bulk/commercial sending is ONLY permitted when BOTH flags are explicitly set to 'true'.
 * Default is strictly false.
 */
export function isBulkDistributionEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return (
    isTruthyFlag(env.DISTRIBUTION_BULK_SEND_ENABLED) &&
    isTruthyFlag(env.DISTRIBUTION_IYS_VERIFIED)
  )
}

export function getDistributionSafetyStatus(
  env: NodeJS.ProcessEnv = process.env,
): DistributionSafetyStatus {
  const bulkSendEnabled = isTruthyFlag(env.DISTRIBUTION_BULK_SEND_ENABLED)
  const iysVerified = isTruthyFlag(env.DISTRIBUTION_IYS_VERIFIED)
  const canSendBulkCampaigns = bulkSendEnabled && iysVerified
  const emailProvider = (env.DISTRIBUTION_EMAIL_PROVIDER || 'noop').trim().toLowerCase()

  let blockReason: string | null = null
  if (!canSendBulkCampaigns) {
    if (!iysVerified && !bulkSendEnabled) {
      blockReason =
        'Toplu/ticari gönderim kapalı: 6563 sayılı Kanun ve İYS kaydı (vergi numarası) tamamlanmadan toplu kampanya gönderilemez (DISTRIBUTION_BULK_SEND_ENABLED=false, DISTRIBUTION_IYS_VERIFIED=false).'
    } else if (!iysVerified) {
      blockReason =
        'Toplu/ticari gönderim kapalı: İYS doğrulaması tamamlanmadı (DISTRIBUTION_IYS_VERIFIED=false).'
    } else {
      blockReason =
        'Toplu/ticari gönderim özellik bayrağı ile kapalı (DISTRIBUTION_BULK_SEND_ENABLED=false).'
    }
  }

  return {
    bulkSendEnabled,
    iysVerified,
    canSendBulkCampaigns,
    emailProvider,
    doubleOptInEnabled: true,
    blockReason,
  }
}
