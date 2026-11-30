import { DatabaseSync } from 'node:sqlite'
import os from 'node:os'
import path from 'node:path'
import { it } from 'vitest'

import {
  buildConversationTrace,
  layoutTraceSpans,
  traceRows,
  traceRowMatches,
} from '../../src/lib/conversation-trace'

/**
 * Throwaway probe (not part of the suite): measures the trace projection and the
 * search scan on the biggest real bot session in the local store.
 */

const SESSION = 'bot-b9c0e755-757f-4538-8c12-c9ea11d2d44d-e15fc553'

function heapMb() {
  return Math.round((process.memoryUsage().heapUsed / 1024 / 1024) * 10) / 10
}

function rssMb() {
  return Math.round((process.memoryUsage().rss / 1024 / 1024) * 10) / 10
}

it('probe', () => {
  const db = new DatabaseSync(path.join(os.homedir(), '.quickforge', 'storage', 'quickforge.sqlite3'), { readOnly: true })
  const t0 = Date.now()
  const rowsDb = db.prepare('select message_json from session_messages where session_id = ? order by seq asc').all(SESSION) as { message_json: string }[]
  const readMs = Date.now() - t0
  let jsonChars = 0
  for (const row of rowsDb) jsonChars += row.message_json.length
  const t1 = Date.now()
  const messages = rowsDb.map((row) => JSON.parse(row.message_json)) as never[]
  const parseMs = Date.now() - t1
  const afterParse = heapMb()

  const t2 = Date.now()
  const model = buildConversationTrace(messages as never)
  const buildMs = Date.now() - t2

  let resultChars = 0
  let maxResult = 0
  let argChars = 0
  let steps = 0
  let tools = 0
  for (const turn of model.turns) {
    for (const step of turn.steps) {
      steps += 1
      for (const tool of step.tools) {
        tools += 1
        resultChars += tool.resultText.length
        maxResult = Math.max(maxResult, tool.resultText.length)
        argChars += tool.argsSummary.length
      }
    }
  }
  const afterBuild = heapMb()

  const t3 = Date.now()
  const rows = traceRows(model)
  const rowsMs = Date.now() - t3

  const t4 = Date.now()
  const spans = layoutTraceSpans(model, 'duration')
  const spansMs = Date.now() - t4

  const scan = (query: string) => {
    const start = Date.now()
    let matched = 0
    for (const row of rows) if (traceRowMatches(row, query)) matched += 1
    return { ms: Date.now() - start, matched }
  }
  const scanA = scan('a')
  const scanRead = scan('read_file')
  const scanDeep = scan('npm run test')

  // What the view actually does per keystroke: dimmedIds + matchCount => 2 scans.
  console.log(JSON.stringify({
    messages: messages.length,
    readMs,
    jsonChars,
    parseMs,
    heapAfterParse: afterParse,
    rssAfterParse: rssMb(),
    buildMs,
    turns: model.turns.length,
    steps,
    tools,
    resultChars,
    maxResult,
    argChars,
    heapAfterBuild: afterBuild,
    rssAfterBuild: rssMb(),
    rows: rows.length,
    rowsMs,
    spans: spans.length,
    spansMs,
    scanA,
    scanRead,
    scanDeep,
    heapEnd: heapMb(),
    rssEnd: rssMb(),
  }))
})
