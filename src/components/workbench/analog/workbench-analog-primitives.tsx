import { Fragment } from 'react'
import { cn } from '@/lib/utils'
import { pad } from '../workbench-format'

/** 翻页钟：数字变化时重新挂载该页，触发 CSS 翻页动画。 */
export function FlapClock({ now }: { now: number }) {
  const d = new Date(now)
  const text = `${pad(d.getHours())}${pad(d.getMinutes())}`
  return (
    <div className="qf-wb9__flapclock" role="timer" aria-live="off" aria-label={`${pad(d.getHours())}:${pad(d.getMinutes())}`}>
      {text.split('').map((ch, i) => (
        <Fragment key={i}>
          {i === 2 ? <span className="qf-wb9__flap qf-wb9__flap--colon"><span>:</span></span> : null}
          <span key={`${i}-${ch}`} className="qf-wb9__flap"><span>{ch}</span></span>
        </Fragment>
      ))}
    </div>
  )
}

export function Switch({ checked, disabled, label, title, onChange }: {
  checked: boolean
  disabled?: boolean
  label: string
  title?: string
  onChange: (next: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={title}
      disabled={disabled}
      className={cn('qf-wb9__switch', checked && 'qf-wb9__is-on')}
      onClick={() => onChange(!checked)}
    >
      <i />
    </button>
  )
}

export function PlusIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M12 5v14M5 12h14" />
    </svg>
  )
}

export function RefreshIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 12a9 9 0 1 1-2.64-6.36" /><path d="M21 3v6h-6" />
    </svg>
  )
}

export function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  )
}

export function SearchIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" />
    </svg>
  )
}
