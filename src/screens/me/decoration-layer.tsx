/**
 * Free-form mood-board decoration layer for /me. Renders user-uploaded
 * stickers as absolutely-positioned images on top of the page.
 *
 * - When `editMode` is false: pointer-events: none — decorations are
 *   purely visual and clicks pass through to widgets underneath.
 * - When `editMode` is true: each sticker is drag-to-move with corner
 *   resize handle and top rotate handle; bottom toolbar adds new stickers
 *   (uploaded via /api/hub-image-upload) and deletes the selected one.
 *
 * Live drag state is held in `liveDecorations` so we don't fire a yaml
 * write on every pixel — the parent's onChange runs once on pointerup.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import {
  Cancel01Icon,
  Delete02Icon,
  ImageAdd01Icon,
} from '@hugeicons/core-free-icons'

export type Decoration = {
  id: string
  image_url: string
  x: number
  y: number
  width: number
  rotation: number
  z: number
}

type DragMode = 'move' | 'resize' | 'rotate'

type DragState = {
  mode: DragMode
  id: string
  startPointerX: number
  startPointerY: number
  startX: number
  startY: number
  startWidth: number
  startRotation: number
  centerX: number
  centerY: number
}

export function DecorationLayer({
  decorations,
  editMode,
  onChange,
  onExitEditMode,
}: {
  decorations: Array<Decoration>
  editMode: boolean
  onChange: (next: Array<Decoration>) => void
  onExitEditMode: () => void
}) {
  const layerRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<DragState | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [liveDecorations, setLiveDecorations] = useState<Array<Decoration> | null>(null)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const view = liveDecorations ?? decorations

  useEffect(
    function clearOnExit() {
      if (!editMode) {
        setSelectedId(null)
        setLiveDecorations(null)
        dragRef.current = null
        setError(null)
      }
    },
    [editMode],
  )

  const beginDrag = useCallback(
    function beginDrag(mode: DragMode, id: string, e: React.PointerEvent) {
      if (!editMode) return
      e.stopPropagation()
      e.preventDefault()
      const target = view.find((d) => d.id === id)
      const layerBox = layerRef.current?.getBoundingClientRect()
      if (!target || !layerBox) return

      dragRef.current = {
        mode,
        id,
        startPointerX: e.clientX,
        startPointerY: e.clientY,
        startX: target.x,
        startY: target.y,
        startWidth: target.width,
        startRotation: target.rotation,
        centerX: layerBox.left + target.x + target.width / 2,
        centerY: layerBox.top + target.y + target.width / 2,
      }
      setLiveDecorations(view.map((d) => ({ ...d })))
      setSelectedId(id)
      try {
        ;(e.target as Element).setPointerCapture(e.pointerId)
      } catch {
        // setPointerCapture can throw on detached nodes — safe to ignore
      }
    },
    [editMode, view],
  )

  const moveDrag = useCallback(function moveDrag(e: React.PointerEvent) {
    const drag = dragRef.current
    if (!drag) return
    const dx = e.clientX - drag.startPointerX
    const dy = e.clientY - drag.startPointerY

    setLiveDecorations(function applyDrag(prev) {
      const list = prev ?? view
      return list.map((d) => {
        if (d.id !== drag.id) return d
        if (drag.mode === 'move') {
          return {
            ...d,
            x: Math.max(0, drag.startX + dx),
            y: Math.max(0, drag.startY + dy),
          }
        }
        if (drag.mode === 'resize') {
          // Average dx and dy so dragging diagonally feels natural; clamp.
          const delta = (dx + dy) / 2
          return { ...d, width: Math.max(40, Math.min(800, drag.startWidth + delta)) }
        }
        // rotate
        const cur =
          (Math.atan2(e.clientY - drag.centerY, e.clientX - drag.centerX) *
            180) /
          Math.PI
        const start =
          (Math.atan2(
            drag.startPointerY - drag.centerY,
            drag.startPointerX - drag.centerX,
          ) *
            180) /
          Math.PI
        return { ...d, rotation: drag.startRotation + (cur - start) }
      })
    })
  }, [view])

  const endDrag = useCallback(
    function endDrag() {
      const drag = dragRef.current
      if (!drag) return
      dragRef.current = null
      setLiveDecorations(function commit(prev) {
        if (prev) onChange(prev)
        return null
      })
    },
    [onChange],
  )

  const onAddSticker = useCallback(
    async function onAddSticker(file: File) {
      setError(null)
      setUploading(true)
      try {
        const form = new FormData()
        form.append('file', file)
        const res = await fetch('/api/hub-image-upload', {
          method: 'POST',
          credentials: 'same-origin',
          body: form,
        })
        const body = (await res.json().catch(() => ({}))) as {
          ok?: boolean
          url?: string
          error?: string
        }
        if (!res.ok || !body.ok || !body.url) {
          throw new Error(body.error ?? `upload ${res.status}`)
        }
        const maxZ = view.reduce((m, d) => Math.max(m, d.z), 0)
        const offset = view.length * 16
        const sticker: Decoration = {
          id: `sticker-${Date.now()}-${Math.floor(Math.random() * 9999)}`,
          image_url: body.url,
          x: 80 + offset,
          y: 80 + offset,
          width: 160,
          rotation: 0,
          z: maxZ + 1,
        }
        onChange([...decorations, sticker])
        setSelectedId(sticker.id)
      } catch (err) {
        setError((err as Error).message)
      } finally {
        setUploading(false)
      }
    },
    [decorations, onChange, view],
  )

  const removeSelected = useCallback(
    function removeSelected() {
      if (!selectedId) return
      onChange(decorations.filter((d) => d.id !== selectedId))
      setSelectedId(null)
    },
    [decorations, onChange, selectedId],
  )

  const bringToFront = useCallback(
    function bringToFront(id: string) {
      const maxZ = decorations.reduce((m, d) => Math.max(m, d.z), 0)
      const target = decorations.find((d) => d.id === id)
      if (!target || target.z >= maxZ) return
      onChange(
        decorations.map((d) => (d.id === id ? { ...d, z: maxZ + 1 } : d)),
      )
    },
    [decorations, onChange],
  )

  return (
    <div
      ref={layerRef}
      className="absolute inset-0"
      style={{
        pointerEvents: editMode ? 'auto' : 'none',
      }}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onPointerDown={(e) => {
        // Click empty layer = deselect
        if (e.target === e.currentTarget) {
          setSelectedId(null)
        }
      }}
    >
      {view.map((d) => (
        <DecorationItem
          key={d.id}
          dec={d}
          editMode={editMode}
          selected={selectedId === d.id}
          onSelect={() => {
            setSelectedId(d.id)
            bringToFront(d.id)
          }}
          onMovePointerDown={(e) => beginDrag('move', d.id, e)}
          onResizePointerDown={(e) => beginDrag('resize', d.id, e)}
          onRotatePointerDown={(e) => beginDrag('rotate', d.id, e)}
        />
      ))}

      {editMode ? (
        <DecorationToolbar
          uploading={uploading}
          hasSelection={!!selectedId}
          error={error}
          onAddClick={() => fileInputRef.current?.click()}
          onDelete={removeSelected}
          onExit={onExitEditMode}
        />
      ) : null}

      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ''
          if (file) void onAddSticker(file)
        }}
      />
    </div>
  )
}

function DecorationItem({
  dec,
  editMode,
  selected,
  onSelect,
  onMovePointerDown,
  onResizePointerDown,
  onRotatePointerDown,
}: {
  dec: Decoration
  editMode: boolean
  selected: boolean
  onSelect: () => void
  onMovePointerDown: (e: React.PointerEvent) => void
  onResizePointerDown: (e: React.PointerEvent) => void
  onRotatePointerDown: (e: React.PointerEvent) => void
}) {
  return (
    <div
      style={{
        position: 'absolute',
        left: dec.x,
        top: dec.y,
        width: dec.width,
        zIndex: dec.z,
        transform: `rotate(${dec.rotation}deg)`,
        transformOrigin: 'center center',
        touchAction: 'none',
      }}
      className={
        editMode
          ? selected
            ? 'rounded-md outline outline-2 outline-amber-400 outline-offset-2'
            : 'rounded-md hover:outline hover:outline-2 hover:outline-amber-300/50 hover:outline-offset-2'
          : ''
      }
      onPointerDown={(e) => {
        if (!editMode) return
        onSelect()
        onMovePointerDown(e)
      }}
    >
      <img
        src={dec.image_url}
        alt=""
        draggable={false}
        className="block h-auto w-full select-none rounded-md"
        style={{
          cursor: editMode ? 'move' : 'default',
          userSelect: 'none',
        }}
      />
      {editMode && selected ? (
        <>
          {/* resize handle (bottom-right) */}
          <div
            role="button"
            aria-label="Resize"
            onPointerDown={onResizePointerDown}
            style={{ touchAction: 'none' }}
            className="absolute -bottom-2 -right-2 size-4 cursor-nwse-resize rounded-full bg-amber-400 ring-2 ring-black"
          />
          {/* rotate handle (top center) */}
          <div
            role="button"
            aria-label="Rotate"
            onPointerDown={onRotatePointerDown}
            style={{ touchAction: 'none' }}
            className="absolute -top-7 left-1/2 size-4 -translate-x-1/2 cursor-grab rounded-full bg-cyan-400 ring-2 ring-black"
          />
          <div className="pointer-events-none absolute -top-7 left-1/2 h-7 w-px -translate-x-1/2 bg-cyan-400/40" />
        </>
      ) : null}
    </div>
  )
}

function DecorationToolbar({
  uploading,
  hasSelection,
  error,
  onAddClick,
  onDelete,
  onExit,
}: {
  uploading: boolean
  hasSelection: boolean
  error: string | null
  onAddClick: () => void
  onDelete: () => void
  onExit: () => void
}) {
  return (
    <div
      className="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 items-center gap-2 rounded-full border border-amber-500/30 bg-black/85 px-3 py-2 shadow-2xl backdrop-blur"
      // Toolbar is inside layer; layer's pointer-events:auto in editMode
      // so this is interactive automatically.
    >
      <button
        type="button"
        onClick={onAddClick}
        disabled={uploading}
        className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/20 px-3 py-1.5 text-[12px] text-amber-100 hover:bg-amber-500/30 disabled:opacity-50"
      >
        <HugeiconsIcon icon={ImageAdd01Icon} size={14} strokeWidth={1.5} />
        {uploading ? 'Uploading…' : 'Add sticker'}
      </button>

      <button
        type="button"
        onClick={onDelete}
        disabled={!hasSelection}
        className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/15 px-3 py-1.5 text-[12px] text-rose-200 hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-30"
      >
        <HugeiconsIcon icon={Delete02Icon} size={14} strokeWidth={1.5} />
        Delete
      </button>

      <span className="mx-1 h-4 w-px bg-amber-500/30" />

      <button
        type="button"
        onClick={onExit}
        className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] text-amber-100/70 hover:bg-amber-500/10 hover:text-amber-100"
      >
        <HugeiconsIcon icon={Cancel01Icon} size={14} strokeWidth={1.5} />
        Done
      </button>

      {error ? (
        <span className="px-2 text-[11px] text-rose-300" title={error}>
          {error.slice(0, 40)}
        </span>
      ) : null}
    </div>
  )
}
