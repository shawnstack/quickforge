import type { Element, ElementContent, Parent, Root, RootContent, Text } from 'hast'
import { splitLocalFilePaths } from '../panel-decoration/local-file-path-links'
import { resolveMarkdownLocalFileTarget } from './markdown-links'

const SKIP_TAGS = new Set(['code', 'pre', 'a', 'button', 'textarea', 'input', 'select'])

const FILE_PATH_TAG = 'qf-file-path'

function shouldSkip(parent: Element | Root): boolean {
  if (parent.type === 'root') return false
  return parent.tagName === FILE_PATH_TAG || SKIP_TAGS.has(parent.tagName)
}

function splitTextNode(node: Text): RootContent[] | null {
  const segments = splitLocalFilePaths(node.value)
  if (segments.length === 1 && segments[0].kind === 'text') return null
  return segments.map((segment): RootContent => (
    segment.kind === 'path'
      ? ({
          type: 'element',
          tagName: FILE_PATH_TAG,
          properties: {
            'data-path': segment.path,
            ...(segment.line ? { 'data-line': String(segment.line) } : {}),
          },
          children: [{ type: 'text', value: segment.path }],
        } as Element)
      : { type: 'text', value: segment.value }
  ))
}

function convertLocalFileAnchor(node: Element): Element | null {
  if (node.tagName !== 'a') return null
  const href = node.properties?.href
  if (typeof href !== 'string') return null
  const target = resolveMarkdownLocalFileTarget(href)
  if (!target) return null
  return {
    type: 'element',
    tagName: FILE_PATH_TAG,
    properties: {
      'data-path': target.path,
      'data-link': 'true',
      ...(target.line ? { 'data-line': String(target.line) } : {}),
    },
    children: node.children,
  }
}

/**
 * Walk the tree once, depth-first. Children produced by this pass are never
 * revisited (the loop below recurses into the *original* children only), so the
 * transform is idempotent by construction rather than by luck.
 */
function transformChildren(parent: Parent): void {
  if (shouldSkip(parent as Element)) return
  const original = parent.children as RootContent[]
  let next: RootContent[] | null = null
  const produced = new Set<RootContent>()
  for (let index = 0; index < original.length; index++) {
    const child = original[index]
    if (child.type === 'text') {
      const replaced = splitTextNode(child)
      if (replaced) {
        if (!next) next = original.slice(0, index)
        next.push(...replaced)
        for (const node of replaced) produced.add(node)
        continue
      }
    } else if (child.type === 'element' && child.tagName === 'a') {
      const converted = convertLocalFileAnchor(child)
      if (converted) {
        if (!next) next = original.slice(0, index)
        next.push(converted)
        produced.add(converted)
        continue
      }
    }
    if (next) next.push(child)
  }
  if (next) parent.children = next as ElementContent[]

  for (const child of parent.children) {
    if (child.type !== 'element' || child.children.length === 0) continue
    if (produced.has(child)) continue
    transformChildren(child as Parent)
  }
}

/** Rehype plugin entry point: mutate the hast tree in place. */
export function rehypeQfLocalFilePaths() {
  return (tree: Root) => {
    transformChildren(tree)
  }
}
