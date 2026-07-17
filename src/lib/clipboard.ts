/**
 * Write text to clipboard for Hermes Workspace terminal.
 *
 * Strategy (both paths — do not trust either alone):
 *  1. Browser clipboard (navigator.clipboard / execCommand)
 *  2. Host pasteboard via POST /api/host-clipboard → pbcopy on the Mac Mini
 *
 * Grok TUI "Copied" toasts often only update one of these; dual-write fixes
 * "ขึ้น Copied แต่ Cmd+V ว่าง".
 */
export async function writeTextToClipboard(text: string): Promise<void> {
  const value = typeof text === 'string' ? text : String(text ?? '')
  if (!value) {
    throw new Error('Nothing to copy')
  }

  const browserOk = await writeBrowserClipboard(value)
  const hostOk = await writeHostClipboardApi(value)

  if (browserOk || hostOk) return

  throw new Error(
    'Clipboard unavailable — refresh the page, use http://localhost:3000, then Option+drag and Copy',
  )
}

async function writeHostClipboardApi(text: string): Promise<boolean> {
  try {
    const res = await fetch('/api/host-clipboard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      credentials: 'same-origin',
    })
    if (!res.ok) {
      if (typeof console !== 'undefined') {
        console.warn('[clipboard] host-clipboard HTTP', res.status)
      }
      return false
    }
    const data = (await res.json().catch(() => null)) as { ok?: boolean } | null
    return data?.ok === true
  } catch (error) {
    if (typeof console !== 'undefined') {
      console.warn('[clipboard] host-clipboard fetch failed:', error)
    }
    return false
  }
}

async function writeBrowserClipboard(text: string): Promise<boolean> {
  const secure =
    typeof window !== 'undefined' &&
    (window.isSecureContext ||
      location.protocol === 'https:' ||
      location.hostname === 'localhost' ||
      location.hostname === '127.0.0.1')

  if (
    secure &&
    typeof navigator !== 'undefined' &&
    navigator.clipboard?.writeText
  ) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch (error) {
      if (typeof console !== 'undefined') {
        console.warn('[clipboard] writeText failed:', error)
      }
    }
  }

  if (typeof document === 'undefined') return false

  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.setAttribute('readonly', 'true')
  textarea.style.position = 'fixed'
  textarea.style.top = '0'
  textarea.style.left = '0'
  textarea.style.width = '2em'
  textarea.style.height = '2em'
  textarea.style.padding = '0'
  textarea.style.border = 'none'
  textarea.style.outline = 'none'
  textarea.style.boxShadow = 'none'
  textarea.style.background = 'transparent'
  textarea.style.opacity = '0'
  textarea.style.zIndex = '-1'
  document.body.appendChild(textarea)

  let copied = false
  try {
    textarea.focus()
    textarea.select()
    textarea.setSelectionRange(0, text.length)
    const range = document.createRange()
    range.selectNodeContents(textarea)
    const sel = window.getSelection()
    sel?.removeAllRanges()
    sel?.addRange(range)
    copied = document.execCommand('copy')
  } catch (error) {
    if (typeof console !== 'undefined') {
      console.warn('[clipboard] execCommand threw:', error)
    }
  } finally {
    textarea.remove()
  }

  return copied
}
