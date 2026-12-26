import type { FormEvent } from 'react'
import { ArrowRight, ShieldCheck } from 'lucide-react'
import { t } from '@/lib/i18n'

type MobileServerAddFormProps = {
  hasSavedServers: boolean
  serverUrl: string
  aliasInput: string
  normalizedPreview: string
  error: string
  inputFieldClass: string
  onServerUrlChange: (value: string) => void
  onAliasInputChange: (value: string) => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  onSaveOnly: () => void
  onCollapse: () => void
}

/** 移动端服务器连接页的新增服务器表单区块。 */
export function MobileServerAddForm({
  hasSavedServers,
  serverUrl,
  aliasInput,
  normalizedPreview,
  error,
  inputFieldClass,
  onServerUrlChange,
  onAliasInputChange,
  onSubmit,
  onSaveOnly,
  onCollapse,
}: MobileServerAddFormProps) {
  return (
    <section className={hasSavedServers ? 'mt-6' : ''} aria-labelledby="quickforge-mobile-add-server">
      <div className="mb-2 flex items-center justify-between px-1">
        <h2 id="quickforge-mobile-add-server" className="text-xs font-medium text-muted-foreground">
          {hasSavedServers ? t('mobileServerAddServer') : t('mobileServerAddFirstServer')}
        </h2>
        {hasSavedServers ? (
          <button
            type="button"
            className="inline-flex min-h-[44px] items-center rounded-lg px-2.5 text-xs text-muted-foreground transition-colors duration-(--quickforge-dur-fast) hover:bg-muted hover:text-foreground"
            onClick={onCollapse}
          >
            {t('mobileServerCollapse')}
          </button>
        ) : null}
      </div>

      <form className="quickforge-mobile-connect-card rounded-2xl border border-[color-mix(in_oklab,var(--border)_60%,transparent)] bg-background p-4 shadow-quickforge" onSubmit={onSubmit}>
        <label className="block text-sm font-medium text-foreground" htmlFor="quickforge-mobile-server">
          {t('mobileServerAddressLabel')}
        </label>
        <input
          id="quickforge-mobile-server"
          autoCapitalize="none"
          autoCorrect="off"
          inputMode="url"
          spellCheck={false}
          value={serverUrl}
          onChange={(event) => onServerUrlChange(event.target.value)}
          placeholder="devbox.example.ts.net"
          className="quickforge-mobile-connect-input mt-2 min-h-[44px] w-full rounded-xl border border-input bg-background px-3.5 font-mono text-[16px] outline-none transition-[border-color,box-shadow] focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring"
        />
        {normalizedPreview ? (
          <p className="mt-2 flex items-center gap-1.5 break-all text-xs text-muted-foreground">
            <ShieldCheck className="size-3.5 shrink-0 text-[var(--success)]" aria-hidden="true" />
            <span>
              {t('mobileServerWillConnectBefore')} <span className="font-mono text-foreground">{normalizedPreview}</span>
            </span>
          </p>
        ) : (
          <p className="mt-2 text-xs leading-5 text-muted-foreground">
            {t('mobileServerAddressHintBefore')} <span className="font-mono">.ts.net</span> {t('mobileServerAddressHintMiddle')} <span className="font-mono">100.64.0.0/10</span> {t('mobileServerAddressHintAfter')}
          </p>
        )}

        <label className="mt-4 block text-sm font-medium text-foreground" htmlFor="quickforge-mobile-server-alias">
          {t('mobileServerAliasLabel')} <span className="font-normal text-muted-foreground">{t('mobileServerOptionalSuffix')}</span>
        </label>
        <input
          id="quickforge-mobile-server-alias"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          value={aliasInput}
          onChange={(event) => onAliasInputChange(event.target.value)}
          placeholder={t('mobileServerAliasPlaceholder')}
          className={inputFieldClass}
        />

        {error ? <p className="mt-3 text-xs font-medium text-destructive" role="alert">{error}</p> : null}

        <button
          type="submit"
          className="mt-5 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-medium text-primary-foreground transition-[opacity,transform] duration-(--quickforge-dur-fast) hover:opacity-92 active:scale-[0.98] active:opacity-85"
        >
          {t('mobileServerSaveAndConnect')}
          <ArrowRight className="size-4" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="mt-2 inline-flex min-h-[44px] w-full items-center justify-center rounded-xl text-sm text-muted-foreground transition-[background-color,color,transform] duration-(--quickforge-dur-fast) hover:bg-muted/60 hover:text-foreground active:scale-[0.98]"
          onClick={onSaveOnly}
        >
          {t('mobileServerSaveOnly')}
        </button>
      </form>
    </section>
  )
}
