// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { BrowserPage } from '../src/renderer/src/pages/BrowserPage'
import type { BrowserState, BrowserTab } from '../src/shared/browser'

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }))
vi.mock('../src/renderer/src/lib/useBrowserSurface', () => ({
  useBrowserSurface: () => ({ occluded: false, preview: null })
}))
afterEach(cleanup)

it('marks only tabs awaiting certificate review and clears attention with the certificate state', async () => {
  let changed!: (state: BrowserState) => void
  const tab: BrowserTab = {
    id: 'pending',
    title: 'Internal service',
    url: 'https://internal.test',
    loading: false,
    canGoBack: false,
    canGoForward: false
  }
  const other: BrowserTab = { ...tab, id: 'other', title: 'Other page', error: 'Network failed' }
  let state: BrowserState = { tabs: [other, tab], foregroundId: 'other' }
  const approveCertificate = vi.fn(async () => {})
  Object.assign(window, {
    aterm: {
      browser: {
        list: async () => state,
        bookmarks: {
          tree: async () => ({ bookmarks: [], folders: [] }),
          onTreeChanged: () => () => {}
        },
        onChanged: (callback: typeof changed) => {
          changed = callback
          return () => {}
        },
        onShow: () => () => {},
        approveCertificate
      }
    }
  })
  HTMLElement.prototype.scrollIntoView = vi.fn()
  render(
    <BrowserPage
      active
      obscured={false}
      onToast={vi.fn()}
      notification={null}
      onDismissNotification={vi.fn()}
      onHasContentChange={vi.fn()}
    />
  )
  const chip = (title: string): HTMLElement =>
    screen.getByRole('button', { name: title }).parentElement!
  await screen.findByRole('button', { name: tab.title })
  expect(chip(other.title).dataset.attention).toBeUndefined()
  const certificateError = {
    requestId: 'request',
    origin: tab.url,
    url: tab.url,
    error: 'ERR_CERT_AUTHORITY_INVALID',
    subject: 'internal.test',
    issuer: 'internal.test',
    fingerprint: 'fingerprint',
    validFrom: 0,
    validTo: 1000
  }
  await act(async () => {
    state = { ...state, tabs: [other, { ...tab, loading: true, certificateError }] }
    changed(state)
  })
  expect(chip(tab.title).dataset.attention).toBe('true')
  expect(chip(tab.title).querySelector('.animate-spin')).toBeNull()
  expect(chip(other.title).dataset.attention).toBeUndefined()
  expect(screen.queryByText('browser.certificateTitle')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: tab.title }))
  expect(chip(tab.title).dataset.attention).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: 'browser.certificateContinue' }))
  await waitFor(() => expect(approveCertificate).toHaveBeenCalledWith(tab.id, 'request'))
  expect(chip(tab.title).dataset.attention).toBe('true')
  await act(async () => changed({ ...state, tabs: [other, tab] }))
  expect(chip(tab.title).dataset.attention).toBeUndefined()
  expect(
    screen.getByRole('button', { name: tab.title }).getAttribute('aria-describedby')
  ).toBeNull()
  await act(async () => changed(state))
  expect(chip(tab.title).dataset.attention).toBe('true')
  await act(async () => changed({ tabs: [other], foregroundId: other.id }))
  expect(document.querySelector('[data-attention]')).toBeNull()
})
