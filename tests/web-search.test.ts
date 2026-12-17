import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  ai: {} as Record<string, unknown>,
  apiKey: 'sk-test'
}))

vi.mock('../src/main/ai/tools/shared', async () => {
  const { z } = await import('zod')
  return {
    defineTool: (name: string, definition: object) => ({ name, ...definition }),
    intentSchema: z.string().optional()
  }
})
vi.mock('../src/main/data/prefs', () => ({ getPreferences: () => ({ ai: state.ai }) }))
vi.mock('../src/main/data/aiSecrets', () => ({
  getApiKey: (id: string) => (id === 'deepseek' ? state.apiKey : '')
}))

import { deepseekToolEndpoint, webTools } from '../src/main/ai/tools/web'

const invocation = {
  sessionId: 'session',
  toolCallId: 'call',
  signal: new AbortController().signal
}

beforeEach(() => {
  state.apiKey = 'sk-test'
  state.ai = {
    providers: [{ id: 'deepseek', label: 'DeepSeek', baseURL: 'https://api.deepseek.com/v1' }],
    scenarios: { chat: { providerId: 'deepseek', model: 'deepseek-chat' } },
    approvalLevel: 'default'
  }
})

afterEach(() => {
  vi.unstubAllGlobals()
})

it('builds the official endpoint from base URLs with or without /v1', () => {
  expect(deepseekToolEndpoint('https://api.deepseek.com', 'search')).toBe(
    'https://api.deepseek.com/v1/tools/search'
  )
  expect(deepseekToolEndpoint('https://api.deepseek.com/v1/', 'search')).toBe(
    'https://api.deepseek.com/v1/tools/search'
  )
})

it('uses the saved DeepSeek key and returns ranked live search results', async () => {
  const fetchMock = vi.fn().mockResolvedValue(
    new Response(
      JSON.stringify({
        results: [
          {
            title: 'DeepSeek release',
            url: 'https://example.com/release',
            snippet: 'Short snippet',
            summary: 'Detailed summary',
            site_name: 'Example',
            date: '2026-12-14T00:00:00Z',
            authority: 3,
            rerank_score: 2.4
          }
        ]
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  )
  vi.stubGlobal('fetch', fetchMock)

  const result = (await webTools[0].handler(
    { query: 'DeepSeek release', count: 3 },
    invocation
  )) as {
    results: Array<{ title: string; url: string; summary: string; authority: number }>
  }

  expect(fetchMock).toHaveBeenCalledOnce()
  const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
  expect(url).toBe('https://api.deepseek.com/v1/tools/search')
  expect(init.headers).toMatchObject({
    Authorization: 'Bearer sk-test',
    'Content-Type': 'application/json'
  })
  expect(JSON.parse(String(init.body))).toEqual({
    query: 'DeepSeek release',
    count: 3,
    need_content: false
  })
  expect(result.results).toEqual([
    {
      title: 'DeepSeek release',
      url: 'https://example.com/release',
      snippet: 'Short snippet',
      summary: 'Detailed summary',
      siteName: 'Example',
      date: '2026-12-14T00:00:00Z',
      authority: 3,
      score: 2.4
    }
  ])
})

it('fails clearly when no DeepSeek provider has a usable key', async () => {
  state.ai = {
    providers: [{ id: 'local', label: 'Ollama', baseURL: 'http://localhost:11434/v1' }],
    scenarios: { chat: { providerId: 'local', model: 'qwen' } },
    approvalLevel: 'default'
  }
  await expect(webTools[0].handler({ query: 'current news' }, invocation)).rejects.toThrow(
    'DeepSeek provider with an API key'
  )
})
