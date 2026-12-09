import { t, type AppTextKey } from '@/lib/i18n'

export type TodoStatus = 'pending' | 'in_progress' | 'completed'

export const TODO_STATUS_LABEL_KEY: Record<TodoStatus, AppTextKey> = {
  completed: 'todoWriteStatusCompleted',
  in_progress: 'todoWriteStatusInProgress',
  pending: 'todoWriteStatusPending',
}

export const TODO_STATUS_GLYPH_CLASS: Record<TodoStatus, string> = {
  pending: 'quickforge-todo-glyph',
  in_progress: 'quickforge-todo-glyph quickforge-todo-glyph--in_progress',
  completed: 'quickforge-todo-glyph quickforge-todo-glyph--completed',
}

export function todoStatusLabel(status: TodoStatus): string {
  return t(TODO_STATUS_LABEL_KEY[status])
}
