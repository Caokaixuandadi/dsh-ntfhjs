import { spawn } from 'node:child_process'
import { stat } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type {
  RoomSheetToolInvocation,
  RoomSheetToolResult,
  RoomSheetToolRunner,
  RoomSheetToolchain,
  RoomSheetToolchainResolution,
} from './types.js'
import { cappedCollector } from './shared.js'

export interface RoomSheetToolchainOptions {
  python?: string
  skillsDirectory?: string
  dataDirectory?: string
  templateFile?: string
  cityDatabaseFile?: string
  parameterDatabaseFile?: string
  homeDirectory?: string
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
}

async function sizeOf(file: string): Promise<number> {
  try {
    const info = await stat(file)
    return info.isFile() ? info.size : 0
  } catch {
    return 0
  }
}

/**
 * 解析真实工具链：房间负荷明细生成器（fill_room_detail.py）、复核器（verify_detail.py）、
 * v7 模板、城市气象库与规范参数库、Python 解释器。任一项缺失都给出可读原因，
 * 由调用方把房间状态标为 `unavailable`。
 */
export async function resolveRoomSheetToolchain(
  options: RoomSheetToolchainOptions = {},
): Promise<RoomSheetToolchainResolution> {
  const env = options.env ?? process.env
  const platform = options.platform ?? process.platform
  const home = path.resolve(options.homeDirectory ?? env.DSH_HOME ?? path.join(os.homedir(), '.dsh'))
  const skillsDirectory = path.resolve(options.skillsDirectory ?? path.join(home, 'skills'))
  const skillDirectory = path.join(skillsDirectory, 'room-load-detail')
  const fillScript = path.join(skillDirectory, 'tools', 'fill_room_detail.py')
  const verifyScript = path.join(skillDirectory, 'tools', 'verify_detail.py')
  const templateFile = path.resolve(
    options.templateFile ?? path.join(skillDirectory, 'assets', '房间负荷计算明细_模板v7.xlsx'),
  )
  const dataDirectory = path.resolve(options.dataDirectory ?? path.join(home, 'ntfhjs', '_data'))
  const cityDatabase = path.resolve(options.cityDatabaseFile ?? path.join(dataDirectory, '城市气象库.json'))
  const parameterDatabase = path.resolve(options.parameterDatabaseFile ?? path.join(dataDirectory, '规范参数库.json'))

  const problems: string[] = []

  // 1. Python 解释器：显式注入 > NTFHJS_PY > DSH 自带运行时 > PATH。
  const pythonCandidates: string[] = []
  const explicit = options.python?.trim()
  if (explicit) pythonCandidates.push(path.resolve(explicit))
  else {
    const fromEnv = env.NTFHJS_PY?.trim()
    if (fromEnv) pythonCandidates.push(path.resolve(fromEnv))
    pythonCandidates.push(path.join(home, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe'))
    const pathValue = env.PATH ?? env.Path ?? ''
    const names = platform === 'win32' ? ['python.exe', 'python3.exe', 'python'] : ['python3', 'python']
    for (const directory of pathValue.split(path.delimiter)) {
      if (!directory.trim()) continue
      for (const name of names) pythonCandidates.push(path.join(directory.replace(/^"|"$/g, ''), name))
    }
  }
  const seen = new Set<string>()
  let python: string | undefined
  for (const candidate of pythonCandidates) {
    const key = platform === 'win32' ? candidate.toLowerCase() : candidate
    if (seen.has(key)) continue
    seen.add(key)
    const size = await sizeOf(candidate)
    if (size > 0) {
      python = candidate
      break
    }
  }
  if (!python) {
    problems.push(
      explicit
        ? `指定的 Python 解释器不存在或不可读：${path.resolve(explicit)}`
        : '未找到可用的 Python 解释器（已检查 DSH 自带运行时、NTFHJS_PY 与 PATH）',
    )
  }

  const toolchain: RoomSheetToolchain = {
    python: python ?? '',
    fillScript,
    verifyScript,
    templateFile,
    cityDatabase,
    parameterDatabase,
  }

  try {
    if ((await sizeOf(fillScript)) <= 0) problems.push(`缺少房间计算书生成脚本：${fillScript}`)
    if ((await sizeOf(verifyScript)) <= 0) problems.push(`缺少房间计算书复核脚本：${verifyScript}`)
    if ((await sizeOf(templateFile)) <= 0) problems.push(`缺少计算书模板：${templateFile}`)
    if ((await sizeOf(cityDatabase)) <= 0) problems.push(`缺少城市气象库：${cityDatabase}`)
    if ((await sizeOf(parameterDatabase)) <= 0) problems.push(`缺少规范参数库：${parameterDatabase}`)
  } catch {
    problems.push('计算书生成器所需文件无法读取')
  }

  if (problems.length > 0) return { ok: false, reason: problems.join('；'), problems }
  return { ok: true, toolchain, problems: [] }
}

/** 把 Node 的 ProcessEnv（可能含 undefined）转成可传给 spawn 的纯字符串表。 */
export function childEnvironment(extra?: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (typeof value === 'string') env[key] = value
  }
  env.PYTHONIOENCODING = 'utf-8'
  env.PYTHONUTF8 = '1'
  env.PYTHONDONTWRITEBYTECODE = '1'
  if (extra) Object.assign(env, extra)
  return env
}

/**
 * 默认工具执行器：直接 spawn（不经过 shell，避免中文/空格参数注入与转义问题），
 * 捕获 stdout/stderr，支持超时与中止；Windows 下隐藏控制台窗口。
 */
export const runToolProcess: RoomSheetToolRunner = async (
  invocation: RoomSheetToolInvocation,
): Promise<RoomSheetToolResult> => {
  return await new Promise<RoomSheetToolResult>((resolve) => {
    const stdout = cappedCollector()
    const stderr = cappedCollector()
    let settled = false
    let timedOut = false
    let aborted = false
    let spawnError: string | undefined

    let child: ReturnType<typeof spawn>
    try {
      child = spawn(invocation.command, invocation.args, {
        cwd: invocation.cwd,
        env: invocation.env,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      resolve({
        exitCode: null,
        stdout: '',
        stderr: '',
        timedOut: false,
        aborted: invocation.signal.aborted,
        error: error instanceof Error ? error.message : String(error),
      })
      return
    }

    const finish = (exitCode: number | null): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      invocation.signal.removeEventListener('abort', onAbort)
      resolve({
        exitCode,
        stdout: stdout.text(),
        stderr: stderr.text(),
        timedOut,
        aborted: aborted || invocation.signal.aborted,
        ...(spawnError ? { error: spawnError } : {}),
      })
    }

    const kill = (): void => {
      try {
        child.kill('SIGKILL')
      } catch {
        // 子进程可能已经退出。
      }
    }
    const onAbort = (): void => {
      aborted = true
      kill()
    }
    const timer = setTimeout(() => {
      timedOut = true
      kill()
    }, Math.max(1, invocation.timeoutMs))

    if (invocation.signal.aborted) onAbort()
    else invocation.signal.addEventListener('abort', onAbort, { once: true })

    child.stdout?.setEncoding('utf8')
    child.stderr?.setEncoding('utf8')
    child.stdout?.on('data', (chunk: string | Buffer) => stdout.push(String(chunk)))
    child.stderr?.on('data', (chunk: string | Buffer) => stderr.push(String(chunk)))
    child.on('error', (error: Error) => {
      spawnError = error.message
      finish(null)
    })
    child.on('close', (code: number | null) => finish(code))
  })
}
