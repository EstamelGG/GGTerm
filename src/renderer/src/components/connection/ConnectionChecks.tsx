import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type {
  AccountTestInput,
  AccountTestResult,
  NetworkTestInput,
  NetworkTestResult
} from '@shared/connectionTest'
import { errorMessage } from '@shared/error'
import { Button } from '@/components/form/Buttons'

export function ConnectionChecks({
  target,
  accounts,
  disabled,
  onBusy
}: {
  target: NetworkTestInput
  accounts: AccountTestInput[]
  disabled: boolean
  onBusy: (busy: boolean) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const [running, setRunning] = useState<'network' | 'accounts' | null>(null)
  const [networkResult, setNetwork] = useState<NetworkTestResult | null>(null)
  const [accountResults, setResults] = useState<AccountTestResult[]>([])
  const [checkError, setError] = useState<string | null>(null)
  const [checkedInputs, setCheckedInputs] = useState({ target, accounts })
  const current = checkedInputs.target === target && checkedInputs.accounts === accounts
  const network = current ? networkResult : null
  const results = current ? accountResults : []
  const error = current ? checkError : null
  const active = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const canCheck =
    !disabled &&
    !running &&
    !!target.host &&
    Number.isInteger(target.port) &&
    target.port > 0 &&
    target.port <= 65535

  const run = async (mode: 'network' | 'accounts'): Promise<void> => {
    if (!canCheck || active.current) return
    active.current = true
    setCheckedInputs({ target, accounts })
    setRunning(mode)
    setError(null)
    setNetwork(null)
    setResults([])
    onBusy(true)
    try {
      if (mode === 'network') {
        const result = await window.aterm.ssh.testNetwork(target)
        if (mounted.current) setNetwork(result)
      } else {
        const result = await window.aterm.ssh.testAccounts({ ...target, accounts })
        if (mounted.current) {
          setNetwork(result.network)
          setResults(result.accounts)
        }
      }
    } catch (err) {
      if (mounted.current) setError(errorMessage(err))
    } finally {
      active.current = false
      if (mounted.current) {
        setRunning(null)
        onBusy(false)
      }
    }
  }

  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col gap-3">
      <section className="flex shrink-0 flex-col gap-1.5" aria-label={t('conn.checks.network')}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-body font-medium text-fg">{t('conn.checks.network')}</h3>
          <Button
            variant="ghost"
            title={t('conn.checks.checkNetwork')}
            disabled={!canCheck}
            onClick={() => void run('network')}
          />
        </div>
        <p role="status" className="break-words text-body text-fg">
          {running
            ? t('conn.checks.running')
            : network
              ? t(network.ok ? 'conn.checks.reachable' : 'conn.checks.unreachable')
              : t('conn.checks.notChecked')}
          {network?.ok && (
            <span className="ml-2 text-minor text-muted">{network.durationMs} ms</span>
          )}
        </p>
        {network?.error && (
          <details className="text-minor text-danger">
            <summary className="cursor-pointer rounded focus-visible:outline focus-visible:outline-at-accent">
              {t('conn.checks.errorDetails')}
            </summary>
            <p className="max-h-20 overflow-y-auto break-words pt-1">{network.error}</p>
          </details>
        )}
      </section>
      <section
        className="flex min-h-0 flex-1 flex-col gap-2 border-t border-line pt-3"
        aria-label={t('conn.checks.accounts')}
      >
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <h3 className="text-body font-medium text-fg">{t('conn.checks.accounts')}</h3>
          <Button
            variant="ghost"
            title={t('conn.checks.checkAccounts')}
            disabled={!canCheck || !accounts.length}
            onClick={() => void run('accounts')}
          />
        </div>
        <p role="status" className="shrink-0 text-minor text-muted">
          {results.length
            ? t('conn.checks.summary', {
                available: results.filter((result) => result.status === 'available').length,
                failed: results.filter((result) => result.status === 'failed').length,
                skipped: results.filter((result) => result.status === 'skipped').length
              })
            : t('conn.checks.hint')}
        </p>
        <ul
          className="min-h-0 flex-1 divide-y divide-line overflow-y-auto"
          aria-live="polite"
          aria-busy={running === 'accounts'}
        >
          {accounts.map((account, index) => {
            const result = results.find((item) => item.accountId === account.id)
            return (
              <li key={account.id} className="flex flex-col gap-1 py-2">
                <div className="flex flex-wrap justify-between gap-2 text-body text-fg">
                  <span className="min-w-0 break-all">
                    {index + 1}.{' '}
                    {account.alias
                      ? `${account.alias} (${account.username})`
                      : account.username || t('conn.checks.unnamed')}
                  </span>
                  <span>
                    {running === 'accounts'
                      ? t('conn.checks.running')
                      : t(
                          result
                            ? `conn.checks.${result.reason === 'network' ? 'networkSkipped' : (result.reason ?? result.status)}`
                            : 'conn.checks.notChecked'
                        )}
                  </span>
                </div>
                {result?.error && (
                  <details className="text-minor text-danger">
                    <summary className="cursor-pointer rounded focus-visible:outline focus-visible:outline-at-accent">
                      {t('conn.checks.errorDetails')}
                    </summary>
                    <p className="break-words pt-1">{result.error}</p>
                  </details>
                )}
              </li>
            )
          })}
        </ul>
      </section>
      <details className="shrink-0 border-t border-line pt-2 text-minor text-muted">
        <summary className="cursor-pointer rounded focus-visible:outline focus-visible:outline-at-accent">
          {t('conn.checks.details')}
        </summary>
        <div className="max-h-24 space-y-2 overflow-y-auto pt-2">
          <p>{t('conn.checks.networkHint')}</p>
          <p>{t('conn.checks.accountsHint')}</p>
        </div>
      </details>
      {error && (
        <p
          role="alert"
          className="max-h-24 shrink-0 overflow-y-auto break-words text-body text-danger"
        >
          {error}
        </p>
      )}
    </div>
  )
}
