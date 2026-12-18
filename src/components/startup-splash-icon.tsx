/** 启动页共享镂空锻棱图标，复用 src/styles/startup.css 中的描绘与入场动画。 */
export function StartupSplashIcon() {
  return (
    <svg className="quickforge-startup-splash-icon" viewBox="0 0 64 64" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="startupIconStroke" x1="10" y1="6" x2="54" y2="58" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--muted-foreground)" stopOpacity="0.62" />
          <stop offset="100%" stopColor="var(--muted-foreground)" stopOpacity="0.96" />
        </linearGradient>
        <linearGradient id="startupIconBolt" x1="20" y1="12" x2="44" y2="52" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="var(--foreground)" stopOpacity="0.78" />
          <stop offset="100%" stopColor="var(--foreground)" />
        </linearGradient>
      </defs>
      <polygon
        className="quickforge-startup-splash-outline"
        points="32,5.5 54.95,18.75 54.95,45.25 32,58.5 9.05,45.25 9.05,18.75"
        pathLength={145}
        fill="none"
        stroke="url(#startupIconStroke)"
        strokeWidth="4.4"
        strokeLinejoin="round"
      />
      <polygon
        className="quickforge-startup-splash-outline-final"
        points="32,5.5 54.95,18.75 54.95,45.25 32,58.5 9.05,45.25 9.05,18.75"
        fill="none"
        stroke="url(#startupIconStroke)"
        strokeWidth="4.4"
        strokeLinejoin="round"
      />
      <path
        className="quickforge-startup-splash-bolt"
        d="M36.8 11.5 L20.5 34 L30.4 34 L27.2 52.5 L43.5 30 L33.6 30 Z"
        fill="url(#startupIconBolt)"
      />
      <path
        className="quickforge-startup-splash-bolt-trace"
        d="M36.8 11.5 L20.5 34 L30.4 34 L27.2 52.5 L43.5 30 L33.6 30 Z"
        pathLength={108}
        fill="none"
        stroke="var(--background)"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        className="quickforge-startup-splash-bolt-highlight"
        d="M36.8 11.5 L20.5 34 L30.4 34 L33.6 30 Z"
        fill="var(--background)"
      />
    </svg>
  )
}
