/**
 * PageIntro — friendly explainer header that sits above developer-style
 * pages (files, jobs, tasks, conductor, operations) so a non-dev user
 * understands what the page is for and what it can do for them.
 *
 * Layout:
 *   - Hero strip: gradient + icon + Thai title + one-line purpose
 *   - 3 use-case cards: each is a concrete "what this helps you do"
 *
 * The existing page UI renders below as-is — advanced users still get
 * the dev affordances; the intro just provides the on-ramp.
 */
import type { ReactNode } from 'react'
import { HugeiconsIcon } from '@hugeicons/react'
import type { IconSvgElement } from '@hugeicons/react'
import { cn } from '@/lib/utils'

export type PageIntroUseCase = {
  icon: IconSvgElement
  title: string
  body: string
}

type Props = {
  /** Big icon shown in the hero. */
  icon: IconSvgElement
  /** Page title in Thai (or whatever language Vow prefers for that surface). */
  title: string
  /** One-sentence purpose, plain language, non-dev friendly. */
  purpose: string
  /** 3 concrete "what you can do here" cards. */
  useCases: Array<PageIntroUseCase>
  /** Optional extra footer node (links, hints). */
  footer?: ReactNode
  className?: string
}

export function PageIntro({
  icon,
  title,
  purpose,
  useCases,
  footer,
  className,
}: Props) {
  return (
    <section
      className={cn('mb-6 space-y-3 sm:mb-8 sm:space-y-4', className)}
    >
      {/* Hero */}
      <div
        className="overflow-hidden rounded-2xl border p-5 sm:p-6"
        style={{
          background:
            'radial-gradient(900px 400px at 0% 0%, rgba(20, 184, 166, 0.18), transparent 55%), linear-gradient(135deg, rgba(20, 184, 166, 0.08), rgba(8, 145, 178, 0.04))',
          borderColor: 'var(--theme-border)',
        }}
      >
        <div className="flex items-start gap-4">
          <div
            className="flex size-12 shrink-0 items-center justify-center rounded-xl text-teal-300 ring-1 ring-teal-400/30"
            style={{ background: 'rgba(20, 184, 166, 0.12)' }}
          >
            <HugeiconsIcon icon={icon} size={22} strokeWidth={1.5} />
          </div>
          <div className="min-w-0 space-y-1">
            <h1 className="text-xl font-semibold text-[var(--theme-text)] sm:text-2xl">
              {title}
            </h1>
            <p className="text-sm leading-relaxed text-[var(--theme-muted)] sm:text-[15px]">
              {purpose}
            </p>
          </div>
        </div>
      </div>

      {/* Use-case cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {useCases.map((u, i) => (
          <div
            key={i}
            className="rounded-xl border p-4"
            style={{
              background: 'var(--theme-card)',
              borderColor: 'var(--theme-border)',
            }}
          >
            <div className="mb-2 flex size-8 items-center justify-center rounded-lg bg-teal-500/10 text-teal-300">
              <HugeiconsIcon icon={u.icon} size={16} strokeWidth={1.5} />
            </div>
            <h3 className="mb-1 text-[13px] font-semibold text-[var(--theme-text)]">
              {u.title}
            </h3>
            <p className="text-[12px] leading-relaxed text-[var(--theme-muted)]">
              {u.body}
            </p>
          </div>
        ))}
      </div>

      {footer ? (
        <div className="text-[11px] text-[var(--theme-muted)]">{footer}</div>
      ) : null}
    </section>
  )
}
