import type { AccountSecrets, HostAccount, HostConnection } from './types'

export const emptyAccountSecrets = (): AccountSecrets => ({
  password: '',
  privateKey: '',
  passphrase: ''
})

export const accountDisplayName = (account: HostAccount): string =>
  account.alias?.trim() || account.username

export function selectHostAccount(host: HostConnection, accountId?: string): HostAccount {
  const accounts = hostAccounts(host)
  const id = accountId ?? host.defaultAccountId ?? accounts[0].id
  const account = accounts.find((item) => item.id === id)
  if (!account)
    throw new Error(`Account not found: ${id}. Refresh list_hosts; do not use another account.`)
  return account
}

/** Stable identity until a legacy host is first saved with an account list. */
export function hostAccounts(
  host: Pick<HostConnection, 'accounts' | 'username' | 'authType'>
): HostAccount[] {
  return host.accounts?.length
    ? host.accounts
    : [{ id: 'default', username: host.username, authType: host.authType }]
}
