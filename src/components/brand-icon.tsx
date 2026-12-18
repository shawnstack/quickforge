import { useId } from 'react'

/** 平台通用镂空锻棱图标，跟随当前浅/深主题色彩并保持居中对称几何。 */
export function QuickForgeBrandIcon({ className }: { className?: string }) {
  const uid = useId()
  const hexId = `${uid}-hex`
  const boltId = `${uid}-bolt`

  return (
    <svg className={className} viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id={hexId} x1="10" y1="6" x2="54" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--muted-foreground)" stopOpacity="0.62" />
          <stop offset="100%" stopColor="var(--muted-foreground)" stopOpacity="0.96" />
        </linearGradient>
        <linearGradient id={boltId} x1="20" y1="12" x2="44" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--foreground)" stopOpacity="0.78" />
          <stop offset="100%" stopColor="var(--foreground)" />
        </linearGradient>
      </defs>
      <polygon points="32,5.5 54.95,18.75 54.95,45.25 32,58.5 9.05,45.25 9.05,18.75" stroke={`url(#${hexId})`} strokeWidth="4.4" strokeLinejoin="round" />
      <path d="M36.8 11.5 L20.5 34 L30.4 34 L27.2 52.5 L43.5 30 L33.6 30 Z" fill={`url(#${boltId})`} />
      <path d="M36.8 11.5 L20.5 34 L30.4 34 L33.6 30 Z" fill="var(--background)" opacity="0.28" />
    </svg>
  )
}
