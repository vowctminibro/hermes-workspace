import { describe, expect, it } from 'vitest'
import { isElementVisible } from './terminal-visibility'

/** Build a minimal element-like object — isElementVisible only reads props. */
function fakeEl(
  offsetParent: Element | null,
  clientWidth: number,
  clientHeight: number,
): HTMLElement {
  return { offsetParent, clientWidth, clientHeight } as unknown as HTMLElement
}

const PARENT = {} as Element

describe('isElementVisible', () => {
  it('is true for an attached, non-zero-size element', () => {
    expect(isElementVisible(fakeEl(PARENT, 800, 400))).toBe(true)
  })

  it('is false when hidden (display:none → offsetParent null)', () => {
    expect(isElementVisible(fakeEl(null, 800, 400))).toBe(false)
  })

  it('is false when the element has zero width or height', () => {
    expect(isElementVisible(fakeEl(PARENT, 0, 400))).toBe(false)
    expect(isElementVisible(fakeEl(PARENT, 800, 0))).toBe(false)
  })

  it('is false for null / undefined', () => {
    expect(isElementVisible(null)).toBe(false)
    expect(isElementVisible(undefined)).toBe(false)
  })
})
