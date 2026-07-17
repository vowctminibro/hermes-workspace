/**
 * A terminal must never be fit()/resized while its container is hidden
 * (display:none, e.g. an inactive tab). xterm's FitAddon then measures the
 * parent via getComputedStyle and reads 0/NaN dimensions, resizing the buffer
 * to a bogus size — which corrupts the scrollback: text disappears or rewraps
 * out of order when you switch back to the tab. Gate every fit()/resize on this.
 *
 * `offsetParent === null` is the reliable signal for display:none (an element
 * and its ancestors); the size checks guard against zero-area-but-attached
 * cases mid-layout.
 */
export function isElementVisible(el: HTMLElement | null | undefined): boolean {
  return (
    !!el &&
    el.offsetParent !== null &&
    el.clientWidth > 0 &&
    el.clientHeight > 0
  )
}
