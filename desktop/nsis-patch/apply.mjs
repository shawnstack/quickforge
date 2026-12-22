#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const workspaceRoot = path.resolve(scriptDir, '..', '..')
const defaultTemplatesRoot = path.join(workspaceRoot, 'node_modules/app-builder-lib/templates/nsis')

const installUtilLoopSuffix = [
  '    ExecWait \'"$uninstallerFileNameTemp" /S /KEEP_APP_DATA $0 _?=$installationDir\' $R0',
  '    ifErrors TryInPlace CheckResult',
  '',
  '    TryInPlace:',
  '      # the execution failed - might have been caused by some group policy restrictions',
  '      # we try to execute the uninstaller in place',
  '      ExecWait \'"$uninstallerFileName" /S /KEEP_APP_DATA $0 _?=$installationDir\' $R0',
  '      ifErrors DoesNotExist',
  '',
  '    CheckResult:',
  '      ${if} $R0 == 0',
  '        Return',
  '      ${endIf}',
]

/** Build the ordered list of NSIS template patches rooted at templatesRoot. */
export function buildNsisPatches(templatesRoot = defaultTemplatesRoot) {
  return [
    {
      name: 'installUtil.nsh: bounded 2-attempt old uninstaller retry without dialog',
      file: path.join(templatesRoot, 'include/installUtil.nsh'),
      oldTexts: [
        [
          '    ${if} $R5 > 5',
          '      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY OneMoreAttempt',
          '      Return',
          '    ${endIf}',
          '',
          '  OneMoreAttempt:',
          ...installUtilLoopSuffix,
          '',
          '    Sleep 1000',
        ].join('\n'),
        [
          '    ${if} $R5 > 5',
          '      # [QuickForge patch] Old uninstaller failed 6 times: do not block the user with',
          '      # the "app cannot be closed" retry dialog. Log it and fall through to',
          '      # handleUninstallResult, which continues with an overwrite install.',
          '      DetailPrint "Old uninstaller did not finish after 6 attempts; continuing with overwrite install."',
          '      Return',
          '    ${endIf}',
          ...installUtilLoopSuffix,
          '',
          '    Sleep 1000',
        ].join('\n'),
      ],
      newText: [
        '    ${if} $R5 > 2',
        '      # [QuickForge patch] Old uninstaller failed after 2 attempts: do not block the user',
        '      # with the "app cannot be closed" dialog or stall for 5 retries. Fall through to',
        '      # handleUninstallResult, which continues with an overwrite install.',
        '      DetailPrint "Old uninstaller did not finish after 2 attempts; continuing with overwrite install."',
        '      Return',
        '    ${endIf}',
        ...installUtilLoopSuffix,
        '',
        '    Sleep 500',
      ].join('\n'),
    },
    {
      name: 'installSection.nsh: uninstallerIcon.ico write is non-fatal',
      file: path.join(templatesRoot, 'installSection.nsh'),
      oldTexts: [
        [
          '!ifdef UNINSTALLER_ICON',
          '  File /oname=uninstallerIcon.ico "${UNINSTALLER_ICON}"',
          '!endif',
        ].join('\n'),
      ],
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
}

/** Apply all QuickForge patches to electron-builder NSIS templates idempotently. */
export function applyNsisPatches(templatesRoot = defaultTemplatesRoot, logger = console) {
  const patches = buildNsisPatches(templatesRoot)
  let failed = false
  const results = []

  for (const patch of patches) {
    if (!fs.existsSync(patch.file)) {
      logger.error(`[nsis-patch] target template not found: ${patch.file}`)
      logger.error('[nsis-patch] run "npm install" first (electron-builder is a dependency).')
      failed = true
      results.push({ name: patch.name, status: 'missing' })
      continue
    }

    const source = fs.readFileSync(patch.file, 'utf8')

    if (source.includes(patch.newText)) {
      logger.log(`[nsis-patch] already patched: ${patch.name}`)
      results.push({ name: patch.name, status: 'already-patched' })
      continue
    }

    const matchedText = patch.oldTexts.find((candidate) => source.split(candidate).length - 1 === 1)
    if (!matchedText) {
      logger.error(`[nsis-patch] expected exactly 1 match for ${patch.name}.`)
      logger.error('[nsis-patch] the bundled template changed (app-builder-lib upgrade?); update this script.')
      failed = true
      results.push({ name: patch.name, status: 'mismatch' })
      continue
    }

    fs.writeFileSync(patch.file, source.replace(matchedText, patch.newText), 'utf8')
    logger.log(`[nsis-patch] patched: ${patch.name}`)
    results.push({ name: patch.name, status: 'patched' })
  }

  if (!failed) {
    logger.log('[nsis-patch] all template patches applied.')
  }

  return { ok: !failed, results }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isDirectRun) {
  const { ok } = applyNsisPatches()
  if (!ok) process.exit(1)
}
