import type { DistributionAudienceRole } from '../audiences'

export const ORGANIC_CHANNEL_IDS = [
  'TELEGRAM',
  'TWITTER',
  'LINKEDIN',
  'YOUTUBE',
  'FACEBOOK',
  'INSTAGRAM',
  'TIKTOK',
] as const

export type OrganicChannelId = (typeof ORGANIC_CHANNEL_IDS)[number]
export type ChannelCardId = OrganicChannelId | 'WHATSAPP'
export type ChannelContentMode = 'text_link' | 'image' | 'video'

export type ChannelConnectionState =
  | 'ready'
  | 'draft_mode'
  | 'needs_oauth'
  | 'unconfigured'
  | 'disabled'

export interface ChannelConfigValidation {
  configured: boolean
  missingEnvVars: string[]
  warnings: string[]
  modeNote: string
  freeTierLimit: string
  approvalRequirement: string
}

export interface ChannelAccountSummary {
  id: string
  platform: string
  accountName: string
  accountId: string
  isActive: boolean
  tokenExpiry: Date | null
  isDryRun?: boolean
}

export interface ChannelStatusCard {
  channel: ChannelCardId
  label: string
  state: ChannelConnectionState
  configured: boolean
  requiresOAuth: boolean
  contentModes: ChannelContentMode[]
  maxTextLength: number
  connectedAccountId: string | null
  connectedAccountName: string | null
  tokenExpired: boolean
  missingEnvVars: string[]
  requiredEnvVars: string[]
  optionalEnvVars: string[]
  oauthConnectPath: string | null
  warnings: string[]
  modeNote: string
  freeTierLimit: string
  approvalRequirement: string
}

export interface ChannelPreviewInput {
  title: string
  body: string
  audienceRole: DistributionAudienceRole
  baseUrl: string
  appendLandingLink?: boolean
  mediaUrls?: string[]
  hasVideoMedia?: boolean
  env?: NodeJS.ProcessEnv
}

export interface ChannelPreviewResult {
  channel: OrganicChannelId
  label: string
  text: string
  charCount: number
  maxChars: number
  truncated: boolean
  landingPageUrl: string | null
  mediaMode: 'text_link' | 'video'
  warnings: string[]
  canPublish: boolean
  blockingReasons: string[]
}

export interface DistributionChannelConnector {
  readonly id: OrganicChannelId
  readonly label: string
  readonly requiresOAuth: boolean
  readonly contentModes: ChannelContentMode[]
  readonly maxTextLength: number
  readonly requiredEnvVars: string[]
  readonly optionalEnvVars: string[]
  readonly oauthConnectPath: string | null
  validateConfig(env?: NodeJS.ProcessEnv): ChannelConfigValidation
  resolveStatus(
    env?: NodeJS.ProcessEnv,
    account?: ChannelAccountSummary | null,
  ): ChannelStatusCard
  buildPreview(input: ChannelPreviewInput): ChannelPreviewResult
}
