// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { DeepSeekSettings } from '../src/renderer/src/components/ai/DeepSeekSettings'
import { usePrefsStore } from '../src/renderer/src/stores/prefs'
import {
  DEEPSEEK_CONTEXT_SETTINGS,
  DEEPSEEK_DEFAULT_MODEL,
  DEFAULT_PROVIDER_ID,
  modelSettingsKey
} from '../src/shared/ai'
import type { AppPreferencesData } from '../src/shared/types'

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) =>
      values ? `${key} ${JSON.stringify(values)}` : key
  })
}))

let saved: AppPreferencesData
const setPrefs = vi.fn(async (patch: Partial<AppPreferencesData>) => {
  saved = { ...saved, ...structuredClone(patch) }
  return saved
})
const setApiKey = vi.fn(async () => {})
const listModels = vi.fn(async () => [DEEPSEEK_DEFAULT_MODEL])
const hasApiKey = vi.fn(async () => false)

beforeEach(() => {
  vi.clearAllMocks()
  saved = {
    confirmCloseSession: true,
    accentHex: '#37A563',
    locale: 'auto',
    perfMonitorDisabled: false,
    bgTransparency: 100,
    uiScale: 100,
    terminalFontSize: 12,
    ai: {
      providers: [{ id: 'custom', label: 'Custom', baseURL: 'http://localhost:1234/v1' }],
      scenarios: { chat: { providerId: 'custom', model: 'custom-chat' } },
      approvalLevel: 'default'
    }
  }
  Object.defineProperty(window, 'aterm', {
    configurable: true,
    value: {
      prefs: { set: setPrefs },
      ai: { hasApiKey, setApiKey, listModels }
    }
  })
  usePrefsStore.setState({ data: structuredClone(saved) })
})

afterEach(cleanup)

it('saves only the token and installs the built-in DeepSeek agent defaults', async () => {
  const onToast = vi.fn()
  render(<DeepSeekSettings onToast={onToast} />)
  await waitFor(() => expect(hasApiKey).toHaveBeenCalledWith(DEFAULT_PROVIDER_ID))

  fireEvent.change(screen.getByLabelText('settings.deepseekToken', { exact: false }), {
    target: { value: '  sk-deepseek  ' }
  })
  fireEvent.click(screen.getByRole('button', { name: 'settings.deepseekSave' }))

  await waitFor(() => expect(listModels).toHaveBeenCalledWith(DEFAULT_PROVIDER_ID))
  expect(setApiKey).toHaveBeenCalledWith(DEFAULT_PROVIDER_ID, 'sk-deepseek')
  expect(saved.ai.providers[0]).toEqual({
    id: DEFAULT_PROVIDER_ID,
    label: 'DeepSeek',
    baseURL: 'https://api.deepseek.com'
  })
  expect(saved.ai.scenarios.chat).toEqual({
    providerId: DEFAULT_PROVIDER_ID,
    model: DEEPSEEK_DEFAULT_MODEL
  })
  expect(
    saved.ai.modelSettings?.[
      modelSettingsKey({ providerId: DEFAULT_PROVIDER_ID, model: DEEPSEEK_DEFAULT_MODEL })
    ]
  ).toEqual(DEEPSEEK_CONTEXT_SETTINGS)
  expect(
    (screen.getByLabelText('settings.deepseekToken', { exact: false }) as HTMLInputElement).value
  ).toBe('')
  expect(onToast).toHaveBeenCalledWith('settings.deepseekSaved')
})
