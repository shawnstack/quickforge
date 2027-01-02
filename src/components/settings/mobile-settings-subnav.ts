import { useEffect, useRef, useSyncExternalStore } from 'react'

export type MobileSettingsSubNav = {
  title: string
  onBack: () => void
}

type Subscriber = () => void

let currentSubNav: MobileSettingsSubNav | null = null
let activeOwner: symbol | null = null
const listeners = new Set<Subscriber>()

function emit() {
  for (const listener of listeners) listener()
}

function subscribe(listener: Subscriber) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshot() {
  return currentSubNav
}

/** 订阅当前移动端设置子页注册的顶栏标题与返回回调。 */
export function useMobileSettingsSubNav(): MobileSettingsSubNav | null {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

/** 设置子页（如提供商详情）在移动端向壳层顶栏注册二级标题与返回动作，避免双返回按钮。 */
export function useRegisterMobileSettingsSubNav(title: string | null, onBack: (() => void) | null) {
  const ownerRef = useRef<symbol | null>(null)
  const onBackRef = useRef(onBack)
  useEffect(() => {
    onBackRef.current = onBack
  })

  const hasBack = Boolean(onBack)
  useEffect(() => {
    if (!ownerRef.current) ownerRef.current = Symbol('mobile-settings-subnav')
    const owner = ownerRef.current
    if (!title || !hasBack) {
      if (activeOwner === owner) {
        activeOwner = null
        currentSubNav = null
        emit()
      }
      return undefined
    }
    activeOwner = owner
    currentSubNav = {
      title,
      onBack: () => onBackRef.current?.(),
    }
    emit()
    return () => {
      if (activeOwner === owner) {
        activeOwner = null
        currentSubNav = null
        emit()
      }
    }
  }, [title, hasBack])
}
