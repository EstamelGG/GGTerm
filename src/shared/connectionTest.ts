import type { AccountSecrets, HostAccount } from './types'

export interface NetworkTestInput {
  host: string
  port: number
  connectTimeout: number
  strictKex?: boolean
  jumpHostIds: string[]
}

export interface SshTestInput extends NetworkTestInput, AccountSecrets {
  authType: HostAccount['authType']
  username: string
}

export interface AccountTestInput extends HostAccount, AccountSecrets {}

export interface NetworkTestResult {
  ok: boolean
  durationMs: number
  error?: string
}

export interface AccountTestResult {
  accountId: string
  status: 'available' | 'failed' | 'skipped'
  reason?: 'manual' | 'incomplete' | 'network' | 'authentication' | 'connection'
  error?: string
}

export interface AccountsTestResult {
  network: NetworkTestResult
  accounts: AccountTestResult[]
}
