import { expect } from 'vitest'

import { highlightCode, type CodeHighlightSegment } from '../../../src/lib/code-highlight'

/** Non-plain segments of a highlighted block. */
export function colored(code: string, language: string): CodeHighlightSegment[] {
  return highlightCode(code, language).filter((segment) => segment.token !== 'plain')
}

/** Asserts the token stream reassembles into the exact source text. */
export function expectRoundTrip(code: string, language: string) {
  const joined = highlightCode(code, language).map((segment) => segment.text).join('')
  expect(joined).toBe(code)
}

/** Asserts a specific segment exists verbatim. */
export function expectSegment(code: string, language: string, text: string, token: string) {
  const segments = highlightCode(code, language)
  expect(segments).toContainEqual({ text, token })
}
