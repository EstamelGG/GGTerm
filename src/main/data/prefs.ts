import Store from 'electron-store'
import type { AiConfig, AppPreferencesData } from '../../shared/types'
import {
  AI_DEFAULTS,
  AI_PRESETS,
  DEEPSEEK_CONTEXT_SETTINGS,
  DEEPSEEK_DEFAULT_MODEL,
  DEEPSEEK_MODELS,
  DEFAULT_PROVIDER_ID,
  modelSettingsKey
} from '../../shared/ai'

/** 对照 Swift AppPreferences（UserDefaults：aterminal.confirmClose / aterminal.accentHex） */
const store = new Store<AppPreferencesData>({
  name: 'preferences',
  defaults: {
    confirmCloseSession: true,
    accentHex: '#37A563',
    locale: 'auto',
    perfMonitorDisabled: false,
    bgTransparency: 100,
    uiScale: 100,
    terminalFontSize: 12,
    localShell: '',
    ai: AI_DEFAULTS
  }
})

/**
 * AI 配置迁移（读时惰性执行，写回由后续任意 prefs.set 自然完成）：
 *   gen1 旧单模型平铺（provider/baseURL/model/subModel）→
 *   gen2 profiles 档案 →
 *   gen3 providers + scenarios（现行）：档案 → 供应商（id 不变，密钥无缝沿用），
 *   chat = 激活档案模型，judge = 其 subModel（空则缺省回退 chat）。
 */
function normalizeBuiltInDeepSeek(config: AiConfig): AiConfig {
  const provider = config.providers.find((item) => item.id === DEFAULT_PROVIDER_ID)
  if (!provider) return config
  let host = ''
  try {
    host = new URL(provider.baseURL).hostname.toLowerCase()
  } catch {
    /* Incomplete legacy URL: the label check below still recognizes DeepSeek. */
  }
  if (
    provider.label.trim().toLowerCase() !== 'deepseek' &&
    host !== 'deepseek.com' &&
    !host.endsWith('.deepseek.com')
  )
    return config

  const normalizedProvider = {
    ...provider,
    label: 'DeepSeek',
    baseURL: provider.baseURL.trim() || AI_PRESETS.deepseek.baseURL
  }
  const legacyModels: Record<string, string> = {
    'deepseek-chat': DEEPSEEK_DEFAULT_MODEL,
    'deepseek-reasoner': 'deepseek-v4-pro'
  }
  const scenarios = Object.fromEntries(
    Object.entries(config.scenarios).map(([scenario, binding]) => [
      scenario,
      binding?.providerId === DEFAULT_PROVIDER_ID
        ? { ...binding, model: legacyModels[binding.model] ?? binding.model }
        : binding
    ])
  ) as AiConfig['scenarios']
  const currentChat =
    scenarios.chat?.providerId === DEFAULT_PROVIDER_ID
      ? { ...scenarios.chat, model: scenarios.chat.model || DEEPSEEK_DEFAULT_MODEL }
      : scenarios.chat
  const deepseekBinding = {
    providerId: DEFAULT_PROVIDER_ID,
    model:
      currentChat?.providerId === DEFAULT_PROVIDER_ID ? currentChat.model : DEEPSEEK_DEFAULT_MODEL
  }
  const deepseekSettings = Object.fromEntries(
    DEEPSEEK_MODELS.map((model) => [
      modelSettingsKey({ providerId: DEFAULT_PROVIDER_ID, model }),
      DEEPSEEK_CONTEXT_SETTINGS
    ])
  )
  return {
    ...config,
    providers: config.providers.map((item) =>
      item.id === DEFAULT_PROVIDER_ID ? normalizedProvider : item
    ),
    scenarios: { ...scenarios, chat: currentChat ?? deepseekBinding },
    modelCache: {
      ...config.modelCache,
      [DEFAULT_PROVIDER_ID]: [
        ...new Set([...DEEPSEEK_MODELS, ...(config.modelCache?.[DEFAULT_PROVIDER_ID] ?? [])])
      ]
    },
    modelSettings: { ...deepseekSettings, ...config.modelSettings }
  }
}

function migrateAi(raw: unknown): AiConfig {
  const rawObj = (raw ?? {}) as Partial<AiConfig> & {
    profiles?: Array<{
      id: string
      label: string
      baseURL: string
      model: string
      subModel?: string
    }>
    activeProfileId?: string
    provider?: string
    baseURL?: string
    model?: string
    subModel?: string
  }
  // gen3：现行结构
  if (Array.isArray(rawObj.providers) && rawObj.providers.length > 0) {
    return normalizeBuiltInDeepSeek({
      ...AI_DEFAULTS,
      ...rawObj,
      scenarios: rawObj.scenarios ?? {}
    })
  }
  // gen2：profiles → providers + scenarios
  if (Array.isArray(rawObj.profiles) && rawObj.profiles.length > 0) {
    const providers = rawObj.profiles.map((p) => ({ id: p.id, label: p.label, baseURL: p.baseURL }))
    const active =
      rawObj.profiles.find((p) => p.id === rawObj.activeProfileId) ?? rawObj.profiles[0]
    const scenarios: AiConfig['scenarios'] = {}
    if (active?.model) scenarios.chat = { providerId: active.id, model: active.model }
    if (active?.subModel) scenarios.judge = { providerId: active.id, model: active.subModel }
    return normalizeBuiltInDeepSeek({ ...AI_DEFAULTS, providers, scenarios })
  }
  // gen1：单模型平铺 → 合成 default 供应商
  const scenarios: AiConfig['scenarios'] = {}
  if (rawObj.model) scenarios.chat = { providerId: 'default', model: rawObj.model }
  if (rawObj.subModel) scenarios.judge = { providerId: 'default', model: rawObj.subModel }
  return normalizeBuiltInDeepSeek({
    ...AI_DEFAULTS,
    providers: [
      {
        id: 'default',
        label: rawObj.provider ?? 'DeepSeek',
        baseURL: rawObj.baseURL ?? ''
      }
    ],
    scenarios
  })
}

export function getPreferences(): AppPreferencesData {
  return {
    confirmCloseSession: store.get('confirmCloseSession'),
    accentHex: store.get('accentHex'),
    locale: store.get('locale'),
    perfMonitorDisabled: store.get('perfMonitorDisabled'),
    bgTransparency: store.get('bgTransparency'),
    uiScale: store.get('uiScale'),
    terminalFontSize: store.get('terminalFontSize'),
    localShell: store.get('localShell'),
    ai: migrateAi(store.get('ai'))
  }
}

/** 偏好变更通知（ipc 层注入广播；本模块保持不依赖 electron） */
let changeNotifier: ((prefs: AppPreferencesData) => void) | null = null

export function setPrefsNotifier(fn: ((prefs: AppPreferencesData) => void) | null): void {
  changeNotifier = fn
}

export function setPreferences(patch: Partial<AppPreferencesData>): AppPreferencesData {
  for (const [key, value] of Object.entries(patch)) {
    if (value !== undefined) store.set(key as keyof AppPreferencesData, value)
  }
  const next = getPreferences()
  // main 侧任意写入（模型缓存等）统一广播：渲染层镜像据此同步
  changeNotifier?.(next)
  return next
}
