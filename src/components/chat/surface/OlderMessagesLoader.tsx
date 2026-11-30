import { Loader2 } from 'lucide-react'
import { t } from '@/lib/i18n'

/**
 * 「正在加载更早的对话」浮动指示器。
 *
 * 位置与生命周期都由 `ChatSurface` 决定，这里只负责画：它**不参与文档流**
 * （绝对定位于面板顶部、`pointer-events: none`），所以出现/消失都不会改变
 * `scrollHeight`，也就不会和向上翻页的阅读锚点打架——这正是它不能做成
 * `MessageList` 第一行的原因（那会让内容整体下移一次，视口跟着跳）。
 *
 * 常驻挂载、用 `data-visible` 切换：收起要走淡出过渡，卸载式条件渲染没有过渡。
 */
export function OlderMessagesLoader({ visible }: { visible: boolean }) {
  return (
    <div
      className="quickforge-older-loader"
      data-visible={visible ? 'true' : 'false'}
      role="status"
      aria-live="polite"
      aria-hidden={visible ? undefined : true}
    >
      <Loader2 className="quickforge-older-loader-icon" aria-hidden="true" />
      <span className="quickforge-older-loader-text">{t('olderMessagesLoading')}</span>
    </div>
  )
}
