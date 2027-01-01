export interface ContactCsvRow {
  id: string
  email: string
  fullName: string | null
  audienceRole: string
  status: string
  isMinor: boolean
  guardianName: string | null
  guardianEmail: string | null
  organizationName: string | null
  city: string | null
  gradeLevel: string | null
  sourcePage: string
  emailConsentStatus: string
  consentVersion: string
  confirmedAt: string | null
  withdrawnAt: string | null
  iysStatus: string
  createdAt: string
}

const FORMULA_PREFIX = /^[=+\-@\t\r]/

export function escapeCsvCell(value: string | boolean | null | undefined): string {
  if (value === null || value === undefined) return ''
  let s = String(value)
  if (FORMULA_PREFIX.test(s)) {
    s = "'" + s
  }
  if (/[",\n\r]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"'
  }
  return s
}

export function serializeContactsCsv(rows: ContactCsvRow[]): string {
  const headers = [
    'id',
    'email',
    'fullName',
    'audienceRole',
    'status',
    'isMinor',
    'guardianName',
    'guardianEmail',
    'organizationName',
    'city',
    'gradeLevel',
    'sourcePage',
    'emailConsentStatus',
    'consentVersion',
    'confirmedAt',
    'withdrawnAt',
    'iysStatus',
    'createdAt',
  ]

  const lines = [headers.join(',')]
  for (const row of rows) {
    lines.push(
      [
        row.id,
        row.email,
        row.fullName,
        row.audienceRole,
        row.status,
        row.isMinor ? 'EVET' : 'HAYIR',
        row.guardianName,
        row.guardianEmail,
        row.organizationName,
        row.city,
        row.gradeLevel,
        row.sourcePage,
        row.emailConsentStatus,
        row.consentVersion,
        row.confirmedAt,
        row.withdrawnAt,
        row.iysStatus,
        row.createdAt,
      ]
        .map(escapeCsvCell)
        .join(','),
    )
  }

  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}
