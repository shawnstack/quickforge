import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

type FocusRingExemption = {
  file: string
  tag: string
  classNameIncludes: string
  reason: string
}

const EXEMPTIONS: FocusRingExemption[] = [
  {
    file: 'src/App.tsx',
    tag: 'div',
    classNameIncludes: 'md:hidden',
    reason: '移动端抽屉容器（role="dialog" + tabIndex={-1}），只为消除程序化聚焦轮廓，不是可聚焦控件；焦点落在内部侧栏。',
  },
  {
    file: 'src/components/chat/surface/ComposerTextarea.tsx',
    tag: 'textarea',
    classNameIncludes: 'resize-none',
    reason: 'Composer 输入框，焦点反馈由 .quickforge-composer:focus-within 的边框/阴影承接（见 src/styles/chat/composer.css）；再加环会与设计里的一整块 composer 描边重复。',
  },
  {
    file: 'src/components/preview/WebPreviewContent.tsx',
    tag: 'input',
    classNameIncludes: 'text-center',
    reason: 'URL 输入框自身去环，焦点环由外层胶囊 <label> 的 focus-within:ring-2 承接。',
  },
  {
    file: 'src/components/sidebar/chat-sidebar/SidebarSearchDialog.tsx',
    tag: 'input',
    classNameIncludes: 'flex-1 bg-transparent',
    reason: '会话搜索输入框自身去环，焦点环由外层容器 div 的 focus-within:ring-2 承接。',
  },
  {
    file: 'src/components/workspace/WorkspaceTreePanel.tsx',
    tag: 'input',
    classNameIncludes: 'flex-1 bg-transparent',
    reason: '工作区过滤输入框自身去环，焦点环由外层 <label> 的 focus-within:ring-2 承接。',
  },
]

type Candidate = {
  file: string
  tag: string
  line: number
  classNameText: string
}

const SRC_ROOT = join(process.cwd(), 'src')

function listTsxFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return listTsxFiles(path)
    return entry.name.endsWith('.tsx') ? [path] : []
  })
}

function classNameAttributeText(sourceFile: ts.SourceFile, element: ts.JsxOpeningElement | ts.JsxSelfClosingElement): string | null {
  for (const attribute of element.attributes.properties) {
    if (!ts.isJsxAttribute(attribute)) continue
    if (attribute.name.getText(sourceFile) !== 'className') continue
    return attribute.getText(sourceFile)
  }
  return null
}

function collectCandidates(): Candidate[] {
  const candidates: Candidate[] = []

  for (const path of listTsxFiles(SRC_ROOT)) {
    const source = readFileSync(path, 'utf8')
    const sourceFile = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const file = relative(process.cwd(), path).split('\\').join('/')

    const visit = (node: ts.Node): void => {
      if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
        const classNameText = classNameAttributeText(sourceFile, node)
        if (
          classNameText
          && /\boutline-none\b/.test(classNameText)
          && !/focus-visible:|focus:|focus-within:/.test(classNameText)
        ) {
          candidates.push({
            file,
            tag: node.tagName.getText(sourceFile),
            line: sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1,
            classNameText,
          })
        }
      }
      ts.forEachChild(node, visit)
    }

    visit(sourceFile)
  }

  return candidates
}

describe('focus ring invariant', () => {
  it('every element that removes the outline either ships a focus ring or is a documented container-focus exemption', () => {
    const candidates = collectCandidates()
    const unexplained = candidates.filter((candidate) => !EXEMPTIONS.some((exemption) => (
      exemption.file === candidate.file
      && exemption.tag === candidate.tag
      && candidate.classNameText.includes(exemption.classNameIncludes)
    )))

    const report = unexplained
      .map((candidate) => `  ${candidate.file}:${candidate.line} <${candidate.tag}>`)
      .join('\n')

    expect(
      unexplained,
      `以下元素移除了默认焦点环但没有焦点替代：\n${report}\n\n`
      + '修法（二选一）：① 在同一 className 上补 '
      + '`focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring`'
      + '（无边框容器的内联编辑用 `focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset`）；'
      + '② 焦点由容器承接时，给容器补 `focus-within:border-ring focus-within:ring-2 focus-within:ring-ring`，'
      + '并把该元素登记到本文件的 EXEMPTIONS（写明理由）。',
    ).toEqual([])
  })

  it('keeps the exemption list honest: every entry still matches a current element', () => {
    const candidates = collectCandidates()

    const stale = EXEMPTIONS.filter((exemption) => !candidates.some((candidate) => (
      exemption.file === candidate.file
      && exemption.tag === candidate.tag
      && candidate.classNameText.includes(exemption.classNameIncludes)
    )))

    expect(
      stale.map((exemption) => `${exemption.file} <${exemption.tag}>`),
      '这些豁免条目已经不再命中任何元素（元素被删掉或已自带焦点环），请从 EXEMPTIONS 里移除。',
    ).toEqual([])
  })
})
