export const DIALOG_OVERLAY = 'quickforge-dialog-backdrop-in fixed inset-0 z-50 flex items-center justify-center bg-black/45 px-4 py-6 backdrop-blur-[2px]'
export const DIALOG_CARD = 'quickforge-dialog-panel-in flex max-h-[min(88vh,46rem)] w-full flex-col overflow-hidden rounded-2xl border border-border bg-popover text-popover-foreground shadow-quickforge'
export const DIALOG_FIELD = 'w-full rounded-lg border border-border bg-background px-3 py-2 text-sm outline-none transition-colors focus-visible:border-ring'
export const DIALOG_BUTTON = 'inline-flex h-8 cursor-pointer items-center justify-center rounded-lg px-3 text-sm transition-colors'
export const DIALOG_PRIMARY = `${DIALOG_BUTTON} bg-primary text-primary-foreground hover:bg-primary/90`
export const DIALOG_GHOST = `${DIALOG_BUTTON} border border-border text-muted-foreground hover:bg-muted hover:text-foreground`
