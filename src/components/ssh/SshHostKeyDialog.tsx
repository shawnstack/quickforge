import { ShieldAlert, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog } from '@/components/ui/dialog'
import { useSshStore } from '@/stores/ssh-store'
import type { SshHostKeyChallenge } from '@/lib/ssh-types'
import { t } from '@/lib/i18n'

type SshHostKeyDialogBodyProps = {
  challenge: SshHostKeyChallenge
  onRespond: (challengeId: string, accept: boolean) => Promise<void>
  onDismiss: (challengeId: string) => void
}

function SshHostKeyDialogBody({ challenge, onRespond, onDismiss }: SshHostKeyDialogBodyProps) {
  const titleId = useId()
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const handleDecision = async (accept: boolean) => {
    setSubmitting(true)
    setError(null)
    try {
      await onRespond(challenge.challengeId, accept)
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : String(err))
      }
    } finally {
      if (mountedRef.current) {
        setSubmitting(false)
      }
    }
  }

  return (
    <Dialog
      onClose={() => onDismiss(challenge.challengeId)}
      closeDisabled={submitting}
      closeOnBackdrop={false}
      ariaLabelledBy={titleId}
      panelClassName="max-w-md p-5"
    >
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-amber-500/12 text-amber-600 dark:text-amber-400">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <h2 id={titleId} className="text-sm font-semibold text-foreground">{t('sshHostKeyTitle')}</h2>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
              {t('sshHostKeyDescription')}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-7 w-7 shrink-0"
            data-ssh-host-key-dismiss="true"
            aria-label={t('close')}
            onClick={() => onDismiss(challenge.challengeId)}
          >
            <X className="h-4 w-4" />
          </Button>
        </div>

        <div className="mt-4 space-y-2 rounded-lg border border-border bg-muted/30 p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">{t('sshHostLabel')}</span>
            <span className="font-mono text-foreground">{challenge.host}:{challenge.port}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">{t('sshKeyType')}</span>
            <span className="font-mono text-foreground">{challenge.keyType}</span>
          </div>
          <div className="pt-1">
            <div className="text-muted-foreground">{t('sshFingerprint')}</div>
            <div className="mt-1 break-all rounded bg-background px-2 py-1.5 font-mono text-[11px] text-foreground">
              {challenge.fingerprint}
            </div>
          </div>
        </div>

        {error && (
          <div role="alert" className="mt-3 rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {error}
          </div>
        )}

        <div className="mt-4 flex items-center justify-end gap-2">
          <Button
            variant="outline"
            size="sm"
            disabled={submitting}
            onClick={() => void handleDecision(false)}
          >
            {t('sshHostKeyReject')}
          </Button>
          <Button
            size="sm"
            disabled={submitting}
            onClick={() => void handleDecision(true)}
          >
            {t('sshHostKeyTrust')}
          </Button>
        </div>
    </Dialog>
  )
}

/** Global modal prompting the user to verify an unknown SSH server host key fingerprint (TOFU). */
export function SshHostKeyDialog() {
  const challenge = useSshStore((s) => s.pendingChallenges[0] ?? null)
  const respondHostKeyChallenge = useSshStore((s) => s.respondHostKeyChallenge)
  const dismissHostKeyChallenge = useSshStore((s) => s.dismissHostKeyChallenge)

  if (!challenge) return null

  return (
    <SshHostKeyDialogBody
      key={challenge.challengeId}
      challenge={challenge}
      onRespond={respondHostKeyChallenge}
      onDismiss={dismissHostKeyChallenge}
    />
  )
}
