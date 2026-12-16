import { useEffect, useState } from 'react'
import { isMobileShell } from '@/lib/mobile-server'

export const MOBILE_VIEWPORT_MEDIA_QUERY = '(max-width: 767px)'
export const TOUCH_MOBILE_MEDIA_QUERY = '(max-width: 767px) and (pointer: coarse)'

function isMobileShellViewport(): boolean {
  if (typeof window === 'undefined' || typeof location === 'undefined') return false
  return isMobileShell()
}

/** 判断当前视口是否处于手机窄屏断点（< 768px），无浏览器环境时返回 false。 */
export function isMobileViewportNow(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia(MOBILE_VIEWPORT_MEDIA_QUERY).matches
}

/** 判断当前是否为触控手机设备，用于软键盘回车换行等触控专属交互。 */
export function isTouchMobileDevice(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia(TOUCH_MOBILE_MEDIA_QUERY).matches
}

/** 响应式订阅手机窄屏状态（< 768px），同时兼容原生移动壳强制开启。 */
export function useMobileViewport(forceMobile?: boolean): boolean {
  const effectiveForceMobile = forceMobile ?? isMobileShellViewport()
  const [narrowViewport, setNarrowViewport] = useState<boolean>(() => effectiveForceMobile || isMobileViewportNow())

  useEffect(() => {
    if (effectiveForceMobile) return undefined
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const query = window.matchMedia(MOBILE_VIEWPORT_MEDIA_QUERY)
    const update = () => setNarrowViewport(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [effectiveForceMobile])

  return effectiveForceMobile || narrowViewport
}
