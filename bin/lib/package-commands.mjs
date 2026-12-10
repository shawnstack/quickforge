import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const packageJsonPath = path.resolve(__dirname, '..', '..', 'package.json')

async function getPackageInfo() {
  try {
    const text = await fs.readFile(packageJsonPath, 'utf8')
    const pkg = JSON.parse(text)
    return {
      name: pkg.name || 'quickforge',
      version: pkg.version || '0.0.0',
    }
  } catch (err) {
    throw new Error(`Unable to read package metadata: ${err.message}`)
  }
}

function normalizeVersion(version) {
  return String(version || '').trim().replace(/^v/i, '')
}

function parseVersion(version) {
  const [main, prerelease = ''] = normalizeVersion(version).split('-', 2)
  const numbers = main.split('.').slice(0, 3).map((part) => {
    const value = Number(part)
    return Number.isFinite(value) ? value : 0
  })

  while (numbers.length < 3) numbers.push(0)
  return { numbers, prerelease }
}

function comparePrerelease(left, right) {
  if (left === right) return 0
  if (!left) return 1
  if (!right) return -1

  const leftParts = left.split('.')
  const rightParts = right.split('.')
  const maxLength = Math.max(leftParts.length, rightParts.length)

  for (let i = 0; i < maxLength; i += 1) {
    const leftPart = leftParts[i]
    const rightPart = rightParts[i]
    if (leftPart === rightPart) continue
    if (leftPart === undefined) return -1
    if (rightPart === undefined) return 1

    const leftNumber = /^\d+$/.test(leftPart) ? Number(leftPart) : null
    const rightNumber = /^\d+$/.test(rightPart) ? Number(rightPart) : null

    if (leftNumber !== null && rightNumber !== null) return leftNumber > rightNumber ? 1 : -1
    if (leftNumber !== null) return -1
    if (rightNumber !== null) return 1

    return leftPart > rightPart ? 1 : -1
  }

  return 0
}

function compareVersions(left, right) {
  const parsedLeft = parseVersion(left)
  const parsedRight = parseVersion(right)

  for (let i = 0; i < 3; i += 1) {
    if (parsedLeft.numbers[i] > parsedRight.numbers[i]) return 1
    if (parsedLeft.numbers[i] < parsedRight.numbers[i]) return -1
  }

  return comparePrerelease(parsedLeft.prerelease, parsedRight.prerelease)
}

async function fetchLatestVersion(packageName) {
  const { initializeNetworkProxy } = await import('../../server/network-proxy.mjs')
  await initializeNetworkProxy()
  const { fetchLatestVersion: fetchLatestRegistryVersion } = await import('../../server/utils/package-update.mjs')
  return fetchLatestRegistryVersion(packageName)
}

/**
 * Show installed QuickForge version, package name, and Node.js version.
 */
export async function cmdVersion() {
  const pkg = await getPackageInfo()
  console.log(`QuickForge ${pkg.version}`)
  console.log(`Package: ${pkg.name}`)
  console.log(`Node: ${process.version}`)
}

/**
 * Query npm registry for a newer QuickForge release without installing.
 */
export async function cmdCheckUpdate() {
  const pkg = await getPackageInfo()

  try {
    const latest = await fetchLatestVersion(pkg.name)

    const versionComparison = compareVersions(pkg.version, latest)

    if (versionComparison > 0) {
      console.log('QuickForge local version is newer than npm latest.')
      console.log(`Current: ${pkg.version}`)
      console.log(`Latest:  ${latest}`)
      return
    }

    if (versionComparison === 0) {
      console.log('QuickForge is up to date.')
      console.log(`Current: ${pkg.version}`)
      console.log(`Latest:  ${latest}`)
      return
    }

    console.log('A new QuickForge version is available.')
    console.log('')
    console.log(`Current: ${pkg.version}`)
    console.log(`Latest:  ${latest}`)
    console.log('')
    console.log('Upgrade:')
    console.log(`  npm install -g ${pkg.name}@latest`)
  } catch (err) {
    console.log('Unable to check for updates.')
    console.log(`Current: ${pkg.version}`)
    console.log(`Reason: ${err.message}`)
    console.log('')
    console.log('You can check manually:')
    console.log(`  npm view ${pkg.name} version`)
  }
}

function getNpmCommand() {
  return process.platform === 'win32' ? 'npm.cmd' : 'npm'
}

function installLatestVersion(packageName) {
  const target = `${packageName}@latest`
  const child = spawn(getNpmCommand(), ['install', '-g', target], {
    stdio: 'inherit',
    shell: process.platform === 'win32',
    windowsHide: false,
  })

  return new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('exit', (code) => {
      if (code === 0) {
        resolve()
        return
      }
      reject(new Error(`npm install exited with code ${code}`))
    })
  })
}

/**
 * Install the latest QuickForge release globally via npm.
 */
export async function cmdUpdate() {
  const pkg = await getPackageInfo()

  try {
    console.log(`Installing ${pkg.name}@latest ...`)
    await installLatestVersion(pkg.name)
    console.log('')
    console.log('QuickForge update completed.')
    console.log('Run "qf --version" in a new terminal to verify the installed version.')
  } catch (err) {
    console.log('Unable to update QuickForge.')
    console.log(`Current: ${pkg.version}`)
    console.log(`Reason: ${err.message}`)
    console.log('')
    console.log('You can update manually:')
    console.log(`  npm install -g ${pkg.name}@latest`)
    process.exitCode = 1
  }
}
