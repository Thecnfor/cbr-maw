// 共享：定位仓库根、下载 tla2tools.jar 到 .local-workspace/formal-tools（不入库）。
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const formalDir = join(repoRoot, 'formal')
export const toolsDir = join(repoRoot, '.local-workspace', 'formal-tools')
export const tlcJar = join(toolsDir, 'tla2tools.jar')
export const QUINT_BIN = process.env.QUINT_BIN ?? 'quint'
export const JAVA_BIN = process.env.JAVA_BIN ?? 'java'
export const tlcStatesDir = join(toolsDir, 'tlc-states')

const TLA2TOOLS_URL = 'https://github.com/tlaplus/tlaplus/releases/download/v1.8.0/tla2tools.jar'

export function ensureTlc() {
  if (existsSync(tlcJar)) return tlcJar
  mkdirSync(toolsDir, { recursive: true })
  console.log(`[formal] 下载 tla2tools.jar -> ${tlcJar}`)
  execFileSync('curl', ['-fsSL', '--max-time', '120', '-o', tlcJar, TLA2TOOLS_URL], { stdio: 'inherit' })
  return tlcJar
}
