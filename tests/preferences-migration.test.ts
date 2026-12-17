import { beforeEach, expect, it, vi } from 'vitest'
const data = vi.hoisted(() => ({ ai: {} as unknown }))
vi.mock('electron-store', () => ({
  default: class {
    get(key: string): unknown {
      return key === 'ai' ? data.ai : undefined
    }
  }
}))
import { getPreferences } from '../src/main/data/prefs'
import { parseInput, preferencesSchema } from '../src/main/ipc/validation'
import { DEEPSEEK_CONTEXT_SETTINGS, DEEPSEEK_MODELS, modelSettingsKey } from '../src/shared/ai'
beforeEach(() => {
  data.ai = {}
})

it('keeps the legacy flat model and submodel attached to the default provider', () => {
  data.ai = {
    provider: 'Legacy',
    baseURL: 'http://localhost:1234',
    model: 'chat',
    subModel: 'judge'
  }
  const ai = getPreferences().ai
  expect(ai.providers).toEqual([
    { id: 'default', label: 'Legacy', baseURL: 'http://localhost:1234' }
  ])
  expect(ai.scenarios).toEqual({
    chat: { providerId: 'default', model: 'chat' },
    judge: { providerId: 'default', model: 'judge' }
  })
  expect(parseInput(preferencesSchema, { ai })).toEqual({ ai })
})
it('retains profile identifiers and active selection when migrating multiple legacy profiles', () => {
  data.ai = {
    profiles: [
      { id: 'one', label: 'First', baseURL: '', model: 'a' },
      { id: 'two', label: 'Second', baseURL: '', model: 'b' }
    ],
    activeProfileId: 'two'
  }
  const ai = getPreferences().ai
  expect(ai.providers.map((provider) => provider.id)).toEqual(['one', 'two'])
  expect(ai.scenarios.chat).toEqual({ providerId: 'two', model: 'b' })
  expect(parseInput(preferencesSchema, { ai })).toEqual({ ai })
})

it('upgrades the built-in DeepSeek model to the 1M agent context without overriding explicit settings', () => {
  data.ai = {
    providers: [
      {
        id: 'default',
        label: 'DeepSeek',
        baseURL: 'https://api.deepseek.com'
      }
    ],
    scenarios: { chat: { providerId: 'default', model: 'deepseek-chat' } },
    approvalLevel: 'default'
  }
  const ai = getPreferences().ai
  expect(ai.scenarios.chat).toEqual({
    providerId: 'default',
    model: 'deepseek-flash'
  })
  expect(ai.modelCache?.default).toEqual(DEEPSEEK_MODELS)
  const key = modelSettingsKey({ providerId: 'default', model: 'deepseek-flash' })
  expect(ai.modelSettings?.[key]).toEqual(DEEPSEEK_CONTEXT_SETTINGS)
  data.ai = {
    ...(data.ai as object),
    modelSettings: { [key]: { contextWindow: 65536, autoCompress: false } }
  }
  expect(getPreferences().ai.modelSettings?.[key]).toEqual({
    contextWindow: 65536,
    autoCompress: false
  })
})
