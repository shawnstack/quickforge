import { describe, expect, it } from 'vitest'
import { buildTodoWriteHistoryViewModel } from '../../src/lib/todo-write-history'

const todo = (content: string, status: 'pending' | 'in_progress' | 'completed') => ({ content, status })

describe('TodoWrite history view model', () => {
  it('reports running and error without claiming a pinned-summary sync', () => {
    expect(buildTodoWriteHistoryViewModel({
      result: { details: { todos: [todo('Stale input', 'completed')] } },
      isStreaming: true,
    })).toEqual({ status: 'running', summaryKey: 'todoWriteHistoryRunning', snapshot: null })

    expect(buildTodoWriteHistoryViewModel({
      result: { isError: true, details: { todos: [todo('Not applied', 'completed')] } },
    })).toEqual({ status: 'error', summaryKey: 'todoWriteHistoryFailed', snapshot: null })
  })

  it('uses only the successful QuickForge result details as the applied snapshot', () => {
    const applied = [todo('Applied', 'completed'), todo('Next', 'pending')]
    expect(buildTodoWriteHistoryViewModel({
      result: { details: { todos: applied } },
    })).toEqual({
      status: 'done',
      summaryKey: 'todoWriteHistorySummary',
      summaryParams: { completed: 1, total: 2 },
      snapshot: applied,
    })
  })

  it('distinguishes a successful clear from invalid or absent snapshots', () => {
    expect(buildTodoWriteHistoryViewModel({
      result: { details: { todos: [] } },
    })).toEqual({ status: 'done', summaryKey: 'todoWriteHistoryCleared', snapshot: [] })

    expect(buildTodoWriteHistoryViewModel({
      result: { details: { todos: [{ content: '', status: 'completed' }] } },
    })).toEqual({ status: 'done', summaryKey: 'todoWriteHistoryNeutral', snapshot: null })

    expect(buildTodoWriteHistoryViewModel({})).toEqual({ status: 'called', summaryKey: 'todoWriteHistoryNeutral', snapshot: null })
  })
})
