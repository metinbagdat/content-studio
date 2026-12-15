/**
 * Emergency brake for Vercel Blob growth (Hobby 1 GB limit): BLOB_UPLOADS_PAUSED=1 makes the
 * bulk/local drain scripts exit early. The normal admin upload and production generation are NOT affected.
 */
export const BLOB_UPLOADS_PAUSED_MESSAGE =
  '[blob] BLOB_UPLOADS_PAUSED=1 — Vercel Blob yüklemesi duraklatıldı; bu komut çalıştırılmadan çıkılıyor. ' +
  'Devam için ortam değişkenini kaldırın (PowerShell: Remove-Item Env:BLOB_UPLOADS_PAUSED).'

export function isBlobUploadsPaused(env: Record<string, string | undefined> = process.env): boolean {
  return ['1', 'true', 'yes'].includes((env.BLOB_UPLOADS_PAUSED ?? '').trim().toLowerCase())
}

/** Prints the message and exits with code 0 when paused. Returns false (and does nothing) otherwise. */
export function exitIfBlobUploadsPaused(
  label: string,
  env: Record<string, string | undefined> = process.env,
  exit: (code: number) => void = (c) => process.exit(c),
): boolean {
  if (!isBlobUploadsPaused(env)) return false
  console.log(BLOB_UPLOADS_PAUSED_MESSAGE + ' (' + label + ')')
  exit(0)
  return true
}
