#!/usr/bin/env node
/* eslint-disable no-console */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const workspaceRoot = path.resolve(scriptDir, '..', '..')
const templatesRoot = path.join(workspaceRoot, 'node_modules/app-builder-lib/templates/nsis')

const patches = [
  {
    name: 'installUtil.nsh: "app cannot be closed" retry dialog removed',
    file: path.join(templatesRoot, 'include/installUtil.nsh'),
    oldText: [
      '    ${if} $R5 > 5',
      '      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY OneMoreAttempt',
      '      Return',
      '    ${endIf}',
      '',
      '  OneMoreAttempt:',
    ].join('\n'),
    newText: [
      '    ${if} $R5 > 5',
      '      # [QuickForge patch] Old uninstaller failed 6 times: do not block the user with',
      '      # the "app cannot be closed" retry dialog. Log it and fall through to',
      '      # handleUninstallResult, which continues with an overwrite install.',
      '      DetailPrint "Old uninstaller did not finish after 6 attempts; continuing with overwrite install."',
      '      Return',
      '    ${endIf}',
    ].join('\n'),
  },
  {
    name: 'installSection.nsh: uninstallerIcon.ico write is non-fatal',
    file: path.join(templatesRoot, 'installSection.nsh'),
    oldText: [
      '!ifdef UNINSTALLER_ICON',
      '  File /oname=uninstallerIcon.ico "${UNINSTALLER_ICON}"',
      '!endif',
    ].join('\n'),
    newText: [
      '!ifdef UNINSTALLER_ICON',
      '  # [QuickForge patch] Cosmetic file: if Windows holds it open for a moment',
      '  # (icon cache / Explorer / antivirus), skip the write instead of aborting the',
      '  # whole upgrade with the Abort/Retry/Ignore "cannot open file for writing"',
      '  # dialog. The previously installed icon stays in place.',
      '  File /nonfatal /oname=uninstallerIcon.ico "${UNINSTALLER_ICON}"',
      '!endif',
    ].join('\n'),
  },
]

let failed = false

for (const patch of patches) {
  if (!fs.existsSync(patch.file)) {
    console.error(`[nsis-patch] target template not found: ${patch.file}`)
    console.error('[nsis-patch] run "npm install" first (electron-builder is a dependency).')
    failed = true
    continue
  }

  const source = fs.readFileSync(patch.file, 'utf8')

  if (source.includes(patch.newText)) {
    console.log(`[nsis-patch] already patched: ${patch.name}`)
    continue
  }

  const occurrences = source.split(patch.oldText).length - 1
  if (occurrences !== 1) {
    console.error(`[nsis-patch] expected exactly 1 match for ${patch.name}, found ${occurrences}.`)
    console.error('[nsis-patch] the bundled template changed (app-builder-lib upgrade?); update this script.')
    failed = true
    continue
  }

  fs.writeFileSync(patch.file, source.replace(patch.oldText, patch.newText), 'utf8')
  console.log(`[nsis-patch] patched: ${patch.name}`)
}

if (failed) process.exit(1)

console.log('[nsis-patch] all template patches applied.')
