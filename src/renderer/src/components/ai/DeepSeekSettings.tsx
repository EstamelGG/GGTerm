import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Sparkles } from 'lucide-react'
import type { AiConfig, AppPreferencesData } from '@shared/types'
import {
  AI_PRESETS,
  DEEPSEEK_CONTEXT_SETTINGS,
  DEEPSEEK_DEFAULT_MODEL,
  DEEPSEEK_MODELS,
  DEFAULT_PROVIDER_ID,
  modelSettingsKey
} from '@shared/ai'
import { errorMessage } from '@shared/error'
import { Button, ATField } from '@/components/form/Buttons'
import { SecretField } from '@/components/form/Secrets'
import { usePrefsStore } from '@/stores/prefs'

function deepSeekConfig(ai: AiConfig): AiConfig {
  const binding = { providerId: DEFAULT_PROVIDER_ID, model: DEEPSEEK_DEFAULT_MODEL }
  const provider = {
    id: DEFAULT_PROVIDER_ID,
    label: 'DeepSeek',
    baseURL: AI_PRESETS.deepseek.baseURL
  }
  return {
    ...ai,
    providers: ai.providers.some((item) => item.id === DEFAULT_PROVIDER_ID)
      ? ai.providers.map((item) => (item.id === DEFAULT_PROVIDER_ID ? provider : item))
      : [provider, ...ai.providers],
    scenarios: { ...ai.scenarios, chat: binding },
    modelCache: {
      ...ai.modelCache,
      [DEFAULT_PROVIDER_ID]: [
        ...new Set([...DEEPSEEK_MODELS, ...(ai.modelCache?.[DEFAULT_PROVIDER_ID] ?? [])])
      ]
    },
    modelSettings: {
      ...ai.modelSettings,
      [modelSettingsKey(binding)]: DEEPSEEK_CONTEXT_SETTINGS
    }
  }
}

export function DeepSeekSettings({
  onToast
}: {
  onToast?: (text: string, danger?: boolean) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const prefs = usePrefsStore((s) => s.data)
  const [token, setToken] = useState('')
  const [hasKey, setHasKey] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let alive = true
    window.aterm.ai
      .hasApiKey(DEFAULT_PROVIDER_ID)
      .then((value) => {
        if (alive) setHasKey(value)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [])

  const save = (): void => {
    const value = token.trim()
    if (!prefs || !value || busy) return
    const ai = deepSeekConfig(prefs.ai)
    const next: AppPreferencesData = { ...prefs, ai }
    setBusy(true)
    setError(null)
    void window.aterm.ai
      .setApiKey(DEFAULT_PROVIDER_ID, value)
      .then(() => window.aterm.prefs.set({ ai }))
      .then(() => {
        usePrefsStore.setState({ data: next })
        return window.aterm.ai.listModels(DEFAULT_PROVIDER_ID)
      })
      .then(() => {
        setToken('')
        setHasKey(true)
        onToast?.(t('settings.deepseekSaved'))
      })
      .catch((err: unknown) => {
        const message = `${t('settings.aiKeyVerifyFailed')}: ${errorMessage(err)}`
        setError(message)
        onToast?.(message, true)
      })
      .finally(() => setBusy(false))
  }

  return (
    <div className="rounded-lg border border-line bg-surface/35 p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md bg-at-accent/10 text-at-accent">
            <Sparkles size={13} strokeWidth={2.2} />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="text-body font-semibold text-fg">DeepSeek</span>
              <span className="rounded bg-at-accent/10 px-1.5 py-0.5 text-caption font-medium text-at-accent">
                {t('settings.deepseekBuiltIn')}
              </span>
            </div>
            <p className="mt-0.5 text-caption leading-relaxed text-muted">
              {t('settings.deepseekHint')}
            </p>
          </div>
        </div>
        {hasKey && (
          <span className="flex items-center gap-1 text-caption text-ok">
            <Check size={11} strokeWidth={2.5} />
            {t('settings.deepseekConfigured')}
          </span>
        )}
      </div>

      <div className="mt-3">
        <ATField
          title={t('settings.deepseekToken')}
          required={!hasKey}
          hint={
            hasKey ? (
              <span className="text-caption text-muted">{t('settings.aiApiKeySet')}</span>
            ) : undefined
          }
        >
          <div className="flex items-center gap-2">
            <SecretField
              value={token}
              onChange={setToken}
              placeholder={
                hasKey ? t('settings.deepseekTokenKeep') : t('settings.deepseekTokenPlaceholder')
              }
              className="min-w-0 flex-1"
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  save()
                }
              }}
            />
            <Button
              variant="accent"
              size="sm"
              title={busy ? t('settings.deepseekSaving') : t('settings.deepseekSave')}
              disabled={!prefs || !token.trim() || busy}
              className="shrink-0"
              onClick={save}
            />
          </div>
        </ATField>
        {error && (
          <p role="alert" className="mt-2 break-words text-caption text-danger">
            {error}
          </p>
        )}
      </div>

      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 border-t border-line pt-2.5 text-caption text-muted">
        <span>
          {t('settings.deepseekModel')}:{' '}
          <span className="font-mono text-fg/90">{DEEPSEEK_DEFAULT_MODEL}</span>
        </span>
        <span>
          {t('settings.deepseekContext')}: <span className="text-fg/90">1M tokens</span>
        </span>
        <span>
          {t('settings.deepseekCompression')}:{' '}
          <span className="text-fg/90">{t('settings.deepseekOn')}</span>
        </span>
      </div>
    </div>
  )
}
