/**
 * 05 按房间出计算书 —— 服务、状态机、导出与存储安全测试。
 *
 * 夹具说明：tests/workbench/fixtures/05 下的 xlsx 与 .verify.json 是由已装真实
 * 生成器 fill_room_detail.py / verify_detail.py 对 rooms-real.json 两间房真实产出的
 * 快照；本文件的单元测试用替身工具执行器把快照写入暂存输出目录，避免每个用例都
 * 启动 Python。真实生成器的端到端链路由 05-room-sheets-real.test.mjs 单独覆盖。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ROOM_SHEET_WARNING_CODES,
  artifactsDirectory,
  buildRoomCatalog,
  classifyGeneratorWarning,
  collectRoomSheetWarnings,
  createRoomSheetsService,
  lookupCityWinterTemps,
  mergeGeneratorWarnings,
  parseRoomFile,
  parseGeneratorWarningLines,
  precheckRoomInput,
  readRecord,
  recordFile,
  recordShapeProblem,
  recordsDirectory,
  resolveRecordPaths,
  resolveRoomSheetToolchain,
  reviewInfoFromRecord,
  reviewInfoFromWarnings,
  roomCodeProblem,
  sheetsRoot,
  stagingDirectory,
  verifyRecordIntegrity,
} from '../../dist/workbench/esm/core/sheets/index.js'
import { WorkbenchError } from '../../dist/workbench/esm/contracts/errors.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const FIXTURES = path.join(HERE, 'fixtures', '05')
const REAL_ROOMS = JSON.parse(await readFile(path.join(FIXTURES, 'rooms-real.json'), 'utf8'))
const LOBBY = REAL_ROOMS.find((room) => room.code === '1F-01')
const OFFICE = REAL_ROOMS.find((room) => room.code === '2F-05')
/** 只在替身链路里使用的第三间房（真实生成器链路不需要它）。 */
const EXTRA = { ...LOBBY, code: '1F-02', name: '测试小房间', area: 20 }
const AT = '2026-12-27T00:00:00.000Z'
const TIMEOUT_MS = 5000

const sha256Hex = (data) => createHash('sha256').update(data).digest('hex')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function rejectsWith(promise, code, pattern) {
  await assert.rejects(promise, (error) => {
    assert.equal(error?.name, 'WorkbenchError', `应抛出 WorkbenchError，实际：${error}`)
    assert.equal(error?.code, code, `期望错误码 ${code}，实际 ${error?.code}：${error?.message}`)
    if (pattern instanceof RegExp) assert.match(error.message, pattern)
    else if (typeof pattern === 'string') {
      assert.ok(error.message.includes(pattern), `期望消息包含「${pattern}」，实际「${error.message}」`)
    }
    return true
  })
}

/** 把参数数组（脚本路径 + --flag value …）拆成 flag → value 便于断言。 */
function flagValues(args) {
  const values = {}
  for (let i = 1; i + 1 < args.length; i++) {
    if (String(args[i]).startsWith('--')) values[args[i]] = args[i + 1]
  }
  return values
}

function summaryFrom(rows, fingerprint) {
  return {
    status: 'ready',
    table: {
      columns: [{ key: 'peak', label: '夏季峰值', unit: 'W', precision: 1, kind: 'number' }],
      rows: rows.map((row) => ({ roomId: row.roomId, label: row.label, values: { peak: 1000 } })),
      totals: null,
      fingerprint,
      source: { file: 'E:/工作台测试/04_交付/负荷汇总.xlsx', modifiedAt: AT },
    },
  }
}

/** 在临时 home 下造一套假的技能/数据/Python 文件，让真实工具链解析逻辑走通。 */
async function createFakeToolchain(home) {
  const files = [
    path.join(home, 'skills', 'room-load-detail', 'tools', 'fill_room_detail.py'),
    path.join(home, 'skills', 'room-load-detail', 'tools', 'verify_detail.py'),
    path.join(home, 'skills', 'room-load-detail', 'assets', '房间负荷计算明细_模板v7.xlsx'),
    path.join(home, 'ntfhjs', '_data', '城市气象库.json'),
    path.join(home, 'ntfhjs', '_data', '规范参数库.json'),
    path.join(home, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe'),
  ]
  for (const file of files) {
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, `fake:${path.basename(file)}`, 'utf8')
  }
}

/**
 * 替身工具执行器：fill 阶段把夹具 xlsx + 侧车复制到 --out 目录（按请求的编号命名）；
 * verify 阶段写一份 --json 复核报告。行为可通过 world.behavior 按房间编号覆盖。
 */
function createFakeRunner(world) {
  const ok = () => ({ exitCode: 0, stdout: '', stderr: '', timedOut: false, aborted: false })
  return async (invocation) => {
    const pick = (flag) => {
      const index = invocation.args.indexOf(flag)
      return index >= 0 ? invocation.args[index + 1] : undefined
    }
    if (invocation.kind === 'fill') {
      const rooms = JSON.parse((await readFile(pick('--rooms'), 'utf8')).replace(/^\uFEFF/, ''))
      const code = rooms[0]?.code
      world.calls.push({ kind: 'fill', code, invocation })
      world.fillInputs.push(rooms)
      const behavior = world.behavior.get(code)?.fill
      if (behavior === 'fail') return { ...ok(), exitCode: 2, stderr: '模拟生成器错误：房间参数无效' }
      if (behavior === 'fail-stdout') return { ...ok(), exitCode: 1, stdout: 'Traceback: KeyError summer' }
      if (behavior === 'timeout') return { ...ok(), exitCode: null, timedOut: true }
      if (behavior === 'error') return { ...ok(), exitCode: null, error: 'spawn python ENOENT' }
      if (behavior === 'slow') await sleep(40)
      if (behavior === 'abortable') {
        await new Promise((resolve) => {
          if (invocation.signal.aborted) resolve(undefined)
          else invocation.signal.addEventListener('abort', () => resolve(undefined), { once: true })
        })
        return { ...ok(), exitCode: null, aborted: true }
      }
      const outDir = pick('--out')
      const fixtureCode = code === '2F-05' ? '2F-05' : '1F-01'
      const xlsxName = `房间负荷计算明细_${code}.xlsx`
      await copyFile(
        path.join(FIXTURES, `房间负荷计算明细_${fixtureCode}.xlsx`),
        path.join(outDir, xlsxName),
      )
      await copyFile(
        path.join(FIXTURES, `房间负荷计算明细_${fixtureCode}.verify.json`),
        path.join(outDir, `房间负荷计算明细_${code}.verify.json`),
      )
      if (behavior === 'extra-output') await writeFile(path.join(outDir, '额外的计算书.xlsx'), 'x')
      if (behavior === 'no-sidecar') await rm(path.join(outDir, `房间负荷计算明细_${code}.verify.json`), { force: true })
      if (behavior === 'warn-stdout') {
        // 模拟生成器在成功退出时仍打印了需要设计人确认的口径告警；产物本身有效。
        return { ...ok(), stdout: '! h_w 用 JSON 给的 89.0 重算为 90.0\n' }
      }
      return ok()
    }
    // 复核阶段：以 --dir 里的 xlsx 文件名推断编号并生成 --json 报告。
    const dir = pick('--dir')
    const reportPath = pick('--json')
    const names = await readdir(dir)
    const xlsxName = names.find((name) => name.toLowerCase().endsWith('.xlsx') && !name.startsWith('~$')) ?? ''
    const code = /^房间负荷计算明细_(.+)\.xlsx$/.exec(xlsxName)?.[1] ?? ''
    world.calls.push({ kind: 'verify', code, invocation })
    const behavior = world.behavior.get(code)?.verify
    if (behavior === 'fail-exit') {
      await writeFile(
        reportPath,
        JSON.stringify({
          total_fails: 1,
          files: [{ file: xlsxName, code, checks: 43, fails: [{ item: '合计=分项和', detail: '差 3.0' }] }],
        }),
        'utf8',
      )
      return { ...ok(), exitCode: 1, stderr: '复核发现 1 处不合格' }
    }
    if (behavior === 'fail-silent-exit') {
      // 退出码为 0 但报告里仍写着不合格 → 也必须拒绝。
      await writeFile(
        reportPath,
        JSON.stringify({ total_fails: 1, files: [{ file: xlsxName, code, checks: 43, fails: [] }] }),
        'utf8',
      )
      return ok()
    }
    if (behavior === 'wrong-code') {
      await writeFile(
        reportPath,
        JSON.stringify({ total_fails: 0, files: [{ file: xlsxName, code: 'OTHER-99', checks: 43, fails: [] }] }),
        'utf8',
      )
      return ok()
    }
    if (behavior === 'missing-report') return ok()
    await writeFile(
      reportPath,
      JSON.stringify({ total_fails: 0, files: [{ file: xlsxName, code, checks: 43, fails: [] }] }),
      'utf8',
    )
    return ok()
  }
}

/** 建一个临时工程 + 临时工具链 + 服务实例；t.after 自动清理。 */
async function makeWorld(t, options = {}) {
  const {
    rooms = [LOBBY, OFFICE],
    summaryRows,
    fingerprint = 'fp-1',
    withToolchain = true,
    overrides = {},
  } = options
  const root = await mkdtemp(path.join(os.tmpdir(), 'ntfhjs-05-'))
  const projectDir = path.join(root, '工程 目录')
  await mkdir(path.join(projectDir, '03_负荷'), { recursive: true })
  const roomsFile = path.join(projectDir, '03_负荷', 'rooms.json')
  await writeFile(roomsFile, JSON.stringify(rooms, null, 2), 'utf8')
  const home = path.join(root, 'home')
  if (withToolchain) await createFakeToolchain(home)
  const project = { id: 'p-05', name: '工作台测试工程', directory: projectDir, createdAt: AT, updatedAt: AT }
  const world = {
    root,
    projectDir,
    project,
    home,
    roomsFile,
    fingerprint,
    calls: [],
    fillInputs: [],
    registered: [],
    behavior: new Map(),
  }
  world.summary = summaryFrom(summaryRows ?? rooms.map((room) => ({ roomId: room.code, label: room.name })), fingerprint)
  world.runner = createFakeRunner(world)
  world.deps = {
    getProject: async (id) => {
      if (id !== project.id) throw new WorkbenchError('PROJECT_NOT_FOUND')
      return project
    },
    getSummary: async (id) => {
      if (id !== project.id) throw new WorkbenchError('PROJECT_NOT_FOUND')
      return world.summary
    },
    registerFile: (entry) => {
      world.registered.push(entry)
    },
    homeDirectory: home,
    env: {},
    platform: process.platform,
    timeoutMs: TIMEOUT_MS,
    toolRunner: world.runner,
    ...overrides,
  }
  world.service = createRoomSheetsService(world.deps)
  /** 模拟进程重启：丢弃内存任务表，只留磁盘状态。 */
  world.restart = (extra = {}) => {
    world.service.dispose()
    world.deps = { ...world.deps, ...extra }
    world.service = createRoomSheetsService(world.deps)
    return world.service
  }
  world.states = (roomIds, fp = world.fingerprint) => world.service.getRoomSheetStates(project.id, roomIds, fp)
  world.start = (roomIds, extra = {}) =>
    world.service.startRoomSheets({ projectId: project.id, roomIds, summaryFingerprint: world.fingerprint, ...extra })
  world.runJob = async (roomIds, extra = {}) => {
    const { jobId } = await world.start(roomIds, extra)
    await world.service.waitForIdle()
    return world.service.getRoomSheetJob(jobId)
  }
  world.setFingerprint = (next) => {
    world.fingerprint = next
    world.summary = { ...world.summary, table: { ...world.summary.table, fingerprint: next } }
  }
  world.setSummary = (view) => {
    world.summary = view
  }
  world.cleanup = async () => {
    world.service.dispose()
    await world.service.waitForIdle().catch(() => undefined)
    await rm(root, { recursive: true, force: true })
  }
  t.after(world.cleanup)
  return world
}

/** 把一条记录按路径解析成绝对路径（测试里用）。 */
const absFromRel = (projectDir, rel) => path.join(projectDir, ...rel.split('/'))

// ───────────────────────────── 纯函数：房间参数解析 / 编号 / 目录发现 ─────────────────────────────

test('解析房间数组：支持数组与 {rooms} 包装、BOM；非房间 JSON 与重复/缺编号被识别', () => {
  const fromArray = parseRoomFile(JSON.stringify([{ code: 'A-1', name: '甲' }]))
  assert.equal(fromArray.isRoomFile, true)
  assert.deepEqual(fromArray.entries.map((entry) => entry.code), ['A-1'])
  const wrapped = parseRoomFile(`\uFEFF${JSON.stringify({ rooms: [{ code: 'B-2' }] })}`)
  assert.equal(wrapped.isRoomFile, true)
  assert.deepEqual(wrapped.entries.map((entry) => entry.code), ['B-2'])

  assert.equal(parseRoomFile('{ not json').isRoomFile, false)
  assert.equal(parseRoomFile('[1, 2, 3]').isRoomFile, false)
  assert.equal(parseRoomFile('[{"name":"只是一份配置"}]').isRoomFile, false)
  assert.equal(parseRoomFile('{"rooms":[]}').isRoomFile, false)

  const duplicate = parseRoomFile(JSON.stringify([{ code: 'X' }, { code: 'X' }]))
  assert.equal(duplicate.isRoomFile, true)
  assert.equal(duplicate.entries.length, 0)
  assert.match(duplicate.problem, /重复编号 X/)

  const missing = parseRoomFile(JSON.stringify([{ code: 'X' }, { name: '没有编号' }]))
  assert.equal(missing.isRoomFile, true)
  assert.equal(missing.entries.length, 0)
  assert.match(missing.problem, /缺少编号/)
})

test('房间编号校验阻止路径穿越与 Windows 非法文件名', () => {
  for (const code of ['1F-01', 'A 2', '房间1', 'A.B']) assert.equal(roomCodeProblem(code), undefined, code)
  for (const code of [
    '',
    ' 1F',
    '1F ',
    'A/B',
    'A\\B',
    'A:B',
    'A*B',
    'A?B',
    'A"B',
    'A<B',
    'A|B',
    'A\u0001B',
    'NUL',
    'con',
    'COM1.txt',
    '尾点.',
    'x'.repeat(81),
  ]) {
    assert.ok(roomCodeProblem(code), `应拒绝 ${JSON.stringify(code)}`)
  }
})

test('房间参数目录发现：跳过隐藏/依赖目录，取最新文件，平手优先 03_负荷，支持显式文件', async (t) => {
  const touch = async (file, content, mtimeMs) => {
    await mkdir(path.dirname(file), { recursive: true })
    await writeFile(file, typeof content === 'string' ? content : JSON.stringify(content), 'utf8')
    const time = new Date(mtimeMs)
    await utimes(file, time, time)
  }
  const base = Date.now() - 60_000
  const dir = await mkdtemp(path.join(os.tmpdir(), 'ntfhjs-05-catalog-'))
  t.after(() => rm(dir, { recursive: true, force: true }))

  await touch(path.join(dir, '03_负荷', 'rooms-old.json'), [{ code: 'A', area: 1 }, { code: 'B', area: 2 }], base)
  await touch(path.join(dir, '03_负荷', 'rooms.json'), [{ code: 'A', area: 10 }], base + 10_000)
  await touch(path.join(dir, '其他', 'extra.json'), [{ code: 'C', area: 3 }], base + 5_000)
  await touch(path.join(dir, '其他', 'notes.json'), [{ name: '没有编号的配置' }], base + 5_000)
  await touch(path.join(dir, '其他', 'dup.json'), [{ code: 'D' }, { code: 'D' }], base + 5_000)
  await touch(path.join(dir, '其他', 'bad.json'), '{ not json', base + 5_000)
  await touch(path.join(dir, '其他', 'whatever.json.bak'), [{ code: 'Z' }], base + 5_000)
  await touch(path.join(dir, '其他', 'x.json.verify.json'), [{ code: 'Y' }], base + 5_000)
  await touch(path.join(dir, 'node_modules', 'pkg', 'rooms.json'), [{ code: 'Z' }], base + 50_000)
  await touch(path.join(dir, '.hidden', 'rooms.json'), [{ code: 'Z' }], base + 50_000)
  await touch(path.join(dir, '空', 'empty.json'), '', base + 5_000)
  await touch(path.join(dir, '深层', '子目录', 'rooms.json'), [{ code: 'E', area: 5 }, { code: 'A', area: 99 }], base + 3_000)

  const catalog = await buildRoomCatalog(dir)
  assert.deepEqual([...catalog.rooms.keys()].sort(), ['A', 'B', 'C', 'E'])
  assert.equal(catalog.rooms.get('A').raw.area, 10)
  assert.equal(catalog.rooms.get('A').fileRelPath, '03_负荷/rooms.json')
  assert.equal(catalog.rooms.get('B').fileRelPath, '03_负荷/rooms-old.json')
  assert.equal(catalog.rooms.get('C').fileRelPath, '其他/extra.json')
  assert.equal(catalog.rooms.get('E').fileRelPath, '深层/子目录/rooms.json')
  for (const hidden of ['D', 'Z', 'Y']) assert.ok(!catalog.rooms.has(hidden), hidden)
  assert.ok(catalog.issues.some((issue) => issue.includes('重复编号 D')))
  assert.ok(catalog.issues.every((issue) => !issue.includes('notes.json')), '普通配置 JSON 不应报为房间文件问题')
  assert.ok(catalog.roomFiles.includes('03_负荷/rooms.json'))
  assert.ok(catalog.roomFiles.includes('其他/extra.json'))
  assert.ok(catalog.scannedFiles >= 6)

  // 同 mtime：优先 `03_负荷` 路径。
  const tie = await mkdtemp(path.join(os.tmpdir(), 'ntfhjs-05-catalog-tie-'))
  t.after(() => rm(tie, { recursive: true, force: true }))
  await touch(path.join(tie, 'other', 'b.json'), [{ code: 'T', from: 'other' }], base)
  await touch(path.join(tie, '03_负荷', 'a.json'), [{ code: 'T', from: 'load' }], base)
  const tieCatalog = await buildRoomCatalog(tie)
  assert.equal(tieCatalog.rooms.get('T').raw.from, 'load')

  // 显式 roomInputFile：只看这一份（必须位于工程内）。
  const explicit = await buildRoomCatalog(dir, '03_负荷/rooms-old.json')
  assert.deepEqual([...explicit.rooms.keys()].sort(), ['A', 'B'])
  assert.equal(explicit.rooms.get('A').raw.area, 1)
  const escaping = await buildRoomCatalog(dir, '../outside-rooms.json')
  assert.equal(escaping.rooms.size, 0)
  assert.ok(escaping.issues.some((issue) => issue.includes('必须位于工程目录内')))
  const absent = await buildRoomCatalog(dir, '03_负荷/不存在.json')
  assert.equal(absent.rooms.size, 0)
  assert.ok(absent.issues.some((issue) => issue.includes('指定的房间参数文件不存在')))
  const missingDir = await buildRoomCatalog(path.join(dir, '不存在的目录'))
  assert.equal(missingDir.rooms.size, 0)
  assert.ok(missingDir.issues.includes('工程目录不存在或不可读。'))
})

test('记录形状校验与路径约束（纯函数）', () => {
  const valid = {
    schema: 'ntfhjs-workbench.room-sheet-record/1',
    projectId: 'p',
    roomId: 'r',
    roomLabel: '房间',
    roomCode: '1F-01',
    summaryFingerprint: 'fp',
    inputRelPath: '03_负荷/rooms.json',
    inputSha256: 'a'.repeat(64),
    artifactRelPath: '.ntfhjs-workbench/room-sheets/artifacts/room-x/build/x.xlsx',
    sidecarRelPath: '.ntfhjs-workbench/room-sheets/artifacts/room-x/build/x.verify.json',
    artifactBytes: 10,
    artifactSha256: 'b'.repeat(64),
    sidecarSha256: 'c'.repeat(64),
    generator: { tool: 'fill_room_detail.py', sha256: 'd'.repeat(64) },
    verification: { tool: 'verify_detail.py', passed: true, exitCode: 0, totalFails: 0, checks: 43 },
    createdAt: AT,
  }
  assert.equal(recordShapeProblem(valid), null)
  assert.ok(recordShapeProblem({ ...valid, schema: 'v2' }))
  assert.ok(recordShapeProblem({ ...valid, projectId: '' }))
  assert.ok(recordShapeProblem({ ...valid, artifactSha256: 'short' }))
  assert.ok(recordShapeProblem({ ...valid, artifactBytes: 0 }))
  assert.ok(recordShapeProblem({ ...valid, verification: { ...valid.verification, passed: false } }))
  assert.ok(recordShapeProblem({ ...valid, verification: { ...valid.verification, totalFails: 1 } }))
  assert.ok(recordShapeProblem({ ...valid, verification: { ...valid.verification, checks: -1 } }))
  assert.ok(recordShapeProblem({ ...valid, generator: { tool: 'other.py', sha256: 'd'.repeat(64) } }))

  const projectDir = path.join(os.tmpdir(), '示例工程')
  const resolved = resolveRecordPaths(projectDir, valid)
  assert.ok(resolved)
  assert.equal(path.resolve(resolved.artifactAbs), path.resolve(absFromRel(projectDir, valid.artifactRelPath)))
  assert.equal(resolveRecordPaths(projectDir, { ...valid, artifactRelPath: '03_负荷/rooms.json' }), null)
  assert.equal(resolveRecordPaths(projectDir, { ...valid, artifactRelPath: '../outside.xlsx' }), null)
  assert.equal(resolveRecordPaths(projectDir, { ...valid, artifactRelPath: 'E:/other/x.xlsx' }), null)
  assert.equal(resolveRecordPaths(projectDir, { ...valid, sidecarRelPath: 'staging/x.verify.json' }), null)
})

// ───────────────────────────── 状态、校验与任务生命周期 ─────────────────────────────

test('状态与参数校验：错误码与文案对齐 mock，未知工程原样上抛，类实例方法可展开', async (t) => {
  const world = await makeWorld(t)
  const svc = world.service
  const p = world.project.id

  assert.deepEqual(Object.keys(svc).sort(), [
    'dispose',
    'exportRoomSheets',
    'getRoomSheetJob',
    'getRoomSheetStates',
    'startRoomSheets',
    'waitForIdle',
  ])
  assert.equal(typeof { ...svc }.startRoomSheets, 'function')

  const states = await world.states([OFFICE.code, LOBBY.code, OFFICE.code])
  assert.deepEqual(states, [
    { roomId: OFFICE.code, state: 'needs_generation' },
    { roomId: LOBBY.code, state: 'needs_generation' },
  ])
  assert.deepEqual(await world.states([]), [])

  await rejectsWith(svc.getRoomSheetStates(p, LOBBY.code, world.fingerprint), 'INVALID_INPUT', '房间标识列表必须是数组。')
  await rejectsWith(svc.getRoomSheetStates(p, [LOBBY.code, ''], world.fingerprint), 'INVALID_INPUT', '房间标识列表中包含无效标识。')
  await rejectsWith(svc.getRoomSheetStates(p, ['不存在的房间'], world.fingerprint), 'INVALID_INPUT', '房间 不存在的房间 不在当前简略表中。')
  await rejectsWith(svc.getRoomSheetStates(p, [LOBBY.code], 'fp-wrong'), 'SUMMARY_CHANGED')
  await rejectsWith(svc.getRoomSheetStates(p, [LOBBY.code], 123), 'SUMMARY_CHANGED')
  await rejectsWith(svc.getRoomSheetStates('p-unknown', [LOBBY.code], world.fingerprint), 'PROJECT_NOT_FOUND')

  world.setSummary({ status: 'missing', reason: '尚未同步简略表' })
  await rejectsWith(world.states([LOBBY.code]), 'SUMMARY_MISSING', '尚未同步简略表')
  world.setSummary({ status: 'missing' })
  await rejectsWith(world.states([LOBBY.code]), 'SUMMARY_MISSING')
  world.setSummary({ status: 'invalid', reason: '简略表缺少房间名列' })
  await rejectsWith(world.states([LOBBY.code]), 'SUMMARY_INVALID', '简略表缺少房间名列')
  world.setSummary(summaryFrom([{ roomId: LOBBY.code, label: LOBBY.name }, { roomId: OFFICE.code, label: OFFICE.name }], world.fingerprint))

  await rejectsWith(svc.startRoomSheets(null), 'INVALID_INPUT', '房间计算书参数格式无效。')
  await rejectsWith(svc.startRoomSheets({ projectId: p, roomIds: [], summaryFingerprint: world.fingerprint }), 'INVALID_INPUT', '至少选择一个房间才能生成计算书。')
  await rejectsWith(svc.startRoomSheets({ projectId: p, roomIds: 'x', summaryFingerprint: world.fingerprint }), 'INVALID_INPUT', '房间标识列表必须是数组。')
  await rejectsWith(svc.startRoomSheets({ projectId: p, roomIds: [LOBBY.code], summaryFingerprint: 'fp-wrong' }), 'SUMMARY_CHANGED')
  await rejectsWith(svc.startRoomSheets({ projectId: p, roomIds: ['无此房间'], summaryFingerprint: world.fingerprint }), 'INVALID_INPUT', '房间 无此房间 不在当前简略表中。')
  await rejectsWith(svc.startRoomSheets({ projectId: 'p-unknown', roomIds: [LOBBY.code], summaryFingerprint: world.fingerprint }), 'PROJECT_NOT_FOUND')

  await rejectsWith(svc.getRoomSheetJob(''), 'INVALID_INPUT', '任务标识必须是非空文本。')
  await rejectsWith(svc.getRoomSheetJob('   '), 'INVALID_INPUT', '任务标识必须是非空文本。')
  await rejectsWith(svc.getRoomSheetJob(42), 'INVALID_INPUT', '任务标识必须是非空文本。')
  await rejectsWith(svc.getRoomSheetJob('no-such-job'), 'JOB_NOT_FOUND')

  await rejectsWith(svc.exportRoomSheets(null), 'INVALID_INPUT', '导出参数格式无效。')
  await rejectsWith(svc.exportRoomSheets({ jobId: '   ', destinationDirectory: 'C:\\out' }), 'INVALID_INPUT', '缺少生成任务标识。')
  await rejectsWith(svc.exportRoomSheets({ jobId: 'no-such-job', destinationDirectory: 'C:\\out' }), 'JOB_NOT_FOUND')

  assert.equal(world.calls.length, 0, '校验失败不应调用生成器')
})

test('生成全流程：两间房产出 xlsx+侧车并 current，二次任务复用，导出子集且冲突零写入', async (t) => {
  const world = await makeWorld(t)
  const svc = world.service
  const { jobId } = await world.start([LOBBY.code, OFFICE.code, LOBBY.code])
  assert.equal(typeof jobId, 'string')
  assert.ok(jobId.length > 0)

  const running = await svc.getRoomSheetJob(jobId)
  assert.equal(running.status, 'running')
  assert.deepEqual(running.items.map((item) => item.roomId), [LOBBY.code, OFFICE.code])
  assert.equal(running.finishedAt, undefined)
  // 第一间已被队列取出并开始处理（running），其余仍排队。
  assert.deepEqual(running.items.map((item) => item.status), ['running', 'queued'])
  assert.ok(running.items.every((item) => item.filePath === undefined))

  await svc.waitForIdle()
  const job = await svc.getRoomSheetJob(jobId)
  assert.equal(job.status, 'completed')
  assert.equal(job.projectId, world.project.id)
  assert.equal(job.summaryFingerprint, world.fingerprint)
  assert.ok(job.startedAt.length > 0)
  assert.ok(job.finishedAt && job.finishedAt >= job.startedAt)
  assert.deepEqual(
    job.items.map((item) => ({ roomId: item.roomId, roomLabel: item.roomLabel, status: item.status })),
    [
      { roomId: '1F-01', roomLabel: '大堂', status: 'succeeded' },
      { roomId: '2F-05', roomLabel: '办公B', status: 'succeeded' },
    ],
  )
  for (const item of job.items) {
    assert.ok(item.filePath && existsSync(item.filePath))
    assert.ok(item.filePath.startsWith(artifactsDirectory(world.projectDir) + path.sep))
    assert.equal(item.message, undefined)
    assert.equal(path.basename(item.filePath), `房间负荷计算明细_${item.roomId}.xlsx`)
  }

  // 工程自有状态目录的结构与卫生。
  const sheetRoot = sheetsRoot(world.projectDir)
  assert.deepEqual((await readdir(sheetRoot)).sort(), ['artifacts', 'records', 'staging'])
  assert.deepEqual(await readdir(stagingDirectory(world.projectDir)), [])
  assert.equal((await readdir(recordsDirectory(world.projectDir))).length, 2)

  // 调用次序：逐间 fill → verify。
  assert.deepEqual(world.calls.map((call) => `${call.kind}:${call.code}`), [
    'fill:1F-01',
    'verify:1F-01',
    'fill:2F-05',
    'verify:2F-05',
  ])
  for (const call of world.calls) {
    assert.equal(call.invocation.cwd, world.projectDir)
    assert.equal(
      call.invocation.command,
      path.join(world.home, 'dsh-runtimes', 'dsh-primary-runtime', 'dependencies', 'python', 'python.exe'),
    )
    assert.equal(call.invocation.env.PYTHONIOENCODING, 'utf-8')
    assert.equal(call.invocation.timeoutMs, TIMEOUT_MS)
  }
  const fillStep = world.calls[0].invocation
  const fillFlags = flagValues(fillStep.args)
  assert.equal(fillStep.args[0], path.join(world.home, 'skills', 'room-load-detail', 'tools', 'fill_room_detail.py'))
  assert.equal(fillFlags['--project'], '工作台测试工程')
  assert.equal(fillFlags['--city-db'], path.join(world.home, 'ntfhjs', '_data', '城市气象库.json'))
  assert.equal(fillFlags['--param-db'], path.join(world.home, 'ntfhjs', '_data', '规范参数库.json'))
  assert.equal(
    fillFlags['--template'],
    path.join(world.home, 'skills', 'room-load-detail', 'assets', '房间负荷计算明细_模板v7.xlsx'),
  )
  assert.ok(path.resolve(fillFlags['--out']).startsWith(stagingDirectory(world.projectDir) + path.sep))
  assert.deepEqual(world.fillInputs[0], [LOBBY], '传给生成器的只能是这一间房的原始输入')
  assert.deepEqual(world.fillInputs[1], [OFFICE])
  const verifyStep = world.calls[1].invocation
  const verifyFlags = flagValues(verifyStep.args)
  assert.equal(verifyStep.args[0], path.join(world.home, 'skills', 'room-load-detail', 'tools', 'verify_detail.py'))
  assert.ok(path.resolve(verifyFlags['--dir']).startsWith(stagingDirectory(world.projectDir) + path.sep))
  assert.ok(path.resolve(verifyFlags['--json']).startsWith(stagingDirectory(world.projectDir) + path.sep))
  assert.equal(verifyStep.args.at(-1), '--quiet')

  // 来源记录与落盘内容相符。
  const stored = await readRecord(world.projectDir, LOBBY.code)
  assert.equal(stored.status, 'ok')
  const record = stored.record
  assert.equal(record.schema, 'ntfhjs-workbench.room-sheet-record/1')
  assert.equal(record.projectId, 'p-05')
  assert.equal(record.roomId, LOBBY.code)
  assert.equal(record.roomLabel, '大堂')
  assert.equal(record.roomCode, LOBBY.code)
  assert.equal(record.summaryFingerprint, 'fp-1')
  assert.equal(record.inputRelPath, '03_负荷/rooms.json')
  assert.equal(record.generator.tool, 'fill_room_detail.py')
  assert.equal(record.verification.tool, 'verify_detail.py')
  assert.equal(record.verification.passed, true)
  assert.equal(record.verification.exitCode, 0)
  assert.equal(record.verification.totalFails, 0)
  assert.equal(record.verification.checks, 43)
  const artifactAbs = job.items[0].filePath
  const xlsxBytes = await readFile(artifactAbs)
  assert.equal(xlsxBytes.length, record.artifactBytes)
  assert.equal(sha256Hex(xlsxBytes), record.artifactSha256)
  assert.equal(xlsxBytes.subarray(0, 2).toString('latin1'), 'PK')
  assert.ok(record.artifactRelPath.startsWith('.ntfhjs-workbench/room-sheets/artifacts/room-'))
  assert.equal(record.artifactRelPath.split('/').at(-1), '房间负荷计算明细_1F-01.xlsx')
  const resolvedPaths = resolveRecordPaths(world.projectDir, record)
  assert.ok(resolvedPaths)
  assert.equal(path.resolve(resolvedPaths.artifactAbs), path.resolve(artifactAbs))
  assert.equal((await readFile(resolvedPaths.sidecarAbs)).length > 0, true)
  assert.equal((await verifyRecordIntegrity(world.projectDir, record)).ok, true)

  // 状态查询：current 带文件路径，不调用生成器。
  const after = await world.states([OFFICE.code, LOBBY.code])
  assert.deepEqual(after.map((state) => state.state), ['current', 'current'])
  assert.equal(after[1].filePath, job.items[0].filePath)
  assert.equal(after[0].filePath, job.items[1].filePath)
  assert.equal(world.calls.length, 4, '状态查询不应调用生成器')
  assert.ok(world.registered.some((entry) => entry.path === job.items[0].filePath))

  // 第二个任务：结果仍是 current，直接复用，不重复生成。
  const secondJob = await world.runJob([LOBBY.code, OFFICE.code])
  assert.equal(secondJob.status, 'completed')
  assert.equal(world.calls.length, 4, '当前结果应直接复用，不重复生成')
  assert.equal(secondJob.items[0].filePath, job.items[0].filePath)
  assert.equal(secondJob.items[1].filePath, job.items[1].filePath)

  // 导出到不存在的多级目录（目录名带空格/中文）。
  const dest = path.join(world.root, '导出 目录', '第一批')
  const exported = await svc.exportRoomSheets({ jobId, destinationDirectory: dest })
  assert.equal(exported.jobId, jobId)
  assert.equal(exported.directory, path.resolve(dest))
  assert.deepEqual(
    exported.files.map((file) => ({ roomId: file.roomId, roomLabel: file.roomLabel })),
    [
      { roomId: LOBBY.code, roomLabel: '大堂' },
      { roomId: OFFICE.code, roomLabel: '办公B' },
    ],
  )
  for (const [index, file] of exported.files.entries()) {
    assert.equal(path.dirname(file.filePath), path.resolve(dest))
    assert.equal(sha256Hex(await readFile(file.filePath)), sha256Hex(await readFile(job.items[index].filePath)))
  }
  assert.deepEqual((await readdir(dest)).sort(), ['房间负荷计算明细_1F-01.xlsx', '房间负荷计算明细_2F-05.xlsx'].sort())
  const exportedRegistration = world.registered.find((entry) => entry.path === exported.files[0].filePath)
  assert.ok(exportedRegistration)
  assert.equal(exportedRegistration.projectId, world.project.id)
  assert.equal(exportedRegistration.label, '大堂 计算书')

  // 同名冲突：整体拒绝，不覆盖、不新增任何文件。
  const existingContent = await readFile(exported.files[0].filePath)
  let conflictError
  await assert.rejects(svc.exportRoomSheets({ jobId, destinationDirectory: dest }), (error) => {
    conflictError = error
    return true
  })
  assert.equal(conflictError?.code, 'EXPORT_CONFLICT')
  assert.deepEqual(conflictError.details, {
    directory: path.resolve(dest),
    conflicts: ['房间负荷计算明细_1F-01.xlsx', '房间负荷计算明细_2F-05.xlsx'],
  })
  assert.deepEqual(await readFile(exported.files[0].filePath), existingContent)
  assert.equal((await readdir(dest)).length, 2)

  // 只导出子集（roomIds 可重复）。
  const destSubset = path.join(world.root, '导出-子集')
  const subset = await svc.exportRoomSheets({ jobId, roomIds: [OFFICE.code, OFFICE.code], destinationDirectory: destSubset })
  assert.deepEqual(subset.files.map((file) => file.roomId), [OFFICE.code])
  assert.deepEqual(await readdir(destSubset), ['房间负荷计算明细_2F-05.xlsx'])

  // 参数错误。
  await rejectsWith(
    svc.exportRoomSheets({ jobId, roomIds: ['不存在的房间'], destinationDirectory: path.join(world.root, 'x1') }),
    'INVALID_INPUT',
    '房间 不存在的房间 不属于这个生成任务。',
  )
  await rejectsWith(
    svc.exportRoomSheets({ jobId, roomIds: [], destinationDirectory: path.join(world.root, 'x2') }),
    'SHEET_GENERATION_FAILED',
    '这个任务没有可导出的成功计算书。',
  )
  await rejectsWith(svc.exportRoomSheets({ jobId, destinationDirectory: 'relative-out' }), 'INVALID_INPUT', '导出目录必须是绝对路径。')
  await rejectsWith(svc.exportRoomSheets({ jobId, destinationDirectory: '   ' }), 'INVALID_INPUT', '导出目录必须是绝对路径。')
  const occupied = path.join(world.root, '其实是个文件.txt')
  await writeFile(occupied, 'x', 'utf8')
  await rejectsWith(
    svc.exportRoomSheets({ jobId, destinationDirectory: occupied }),
    'INVALID_INPUT',
    '导出目录路径已被文件占用，无法作为目录。',
  )
  assert.equal(existsSync(path.join(world.root, 'x1')), false)
  assert.equal(existsSync(path.join(world.root, 'x2')), false)

  // 目标目录已有其中一个同名文件：另一个也不得被写入。
  const destConflict = path.join(world.root, '导出-已有同名')
  await mkdir(destConflict, { recursive: true })
  const preexisting = path.join(destConflict, '房间负荷计算明细_2F-05.xlsx')
  await writeFile(preexisting, '旧文件不能被覆盖', 'utf8')
  await rejectsWith(svc.exportRoomSheets({ jobId, destinationDirectory: destConflict }), 'EXPORT_CONFLICT', /2F-05/)
  assert.equal(await readFile(preexisting, 'utf8'), '旧文件不能被覆盖')
  assert.equal(existsSync(path.join(destConflict, '房间负荷计算明细_1F-01.xlsx')), false)
})

test('部分失败隔离：失败项不影响其他房间；重试只补失败房间；全失败任务标 failed', async (t) => {
  const world = await makeWorld(t, { rooms: [LOBBY, EXTRA, OFFICE] })
  world.behavior.set(EXTRA.code, { fill: 'fail' })

  const job = await world.runJob([LOBBY.code, EXTRA.code, OFFICE.code])
  assert.equal(job.status, 'completed_with_errors')
  assert.deepEqual(job.items.map((item) => item.status), ['succeeded', 'failed', 'succeeded'])
  const failedItem = job.items[1]
  assert.equal(failedItem.filePath, undefined)
  assert.match(failedItem.message, /计算书生成失败（退出码 2）：模拟生成器错误：房间参数无效/)
  assert.deepEqual(world.calls.map((call) => `${call.kind}:${call.code}`), [
    'fill:1F-01',
    'verify:1F-01',
    'fill:1F-02',
    'fill:2F-05',
    'verify:2F-05',
  ])
  assert.equal((await readRecord(world.projectDir, EXTRA.code)).status, 'missing')
  assert.deepEqual(await readdir(stagingDirectory(world.projectDir)), [])
  assert.equal((await readdir(recordsDirectory(world.projectDir))).length, 2)

  const states = await world.states([LOBBY.code, EXTRA.code, OFFICE.code])
  assert.deepEqual(states.map((item) => item.state), ['current', 'needs_generation', 'current'])
  assert.equal(states[1].filePath, undefined)

  // 清除故障后只重试失败的那一间：其余两间不重复调用生成器。
  world.behavior.delete(EXTRA.code)
  const fillsBefore = world.calls.filter((call) => call.kind === 'fill').length
  assert.equal(fillsBefore, 3)
  const retry = await world.runJob([EXTRA.code])
  assert.equal(retry.status, 'completed')
  assert.equal(retry.items[0].status, 'succeeded')
  assert.ok(existsSync(retry.items[0].filePath))
  assert.equal(world.calls.filter((call) => call.kind === 'fill').length, 4)
  const afterRetry = await world.states([LOBBY.code, EXTRA.code, OFFICE.code])
  assert.deepEqual(afterRetry.map((item) => item.state), ['current', 'current', 'current'])

  // 全部失败：任务状态为 failed（不是 completed_with_errors）。
  const failing = await makeWorld(t, { rooms: [LOBBY] })
  failing.behavior.set(LOBBY.code, { fill: 'fail' })
  const failedJob = await failing.runJob([LOBBY.code])
  assert.equal(failedJob.status, 'failed')
  assert.equal(failedJob.items[0].status, 'failed')
  assert.equal(failedJob.items[0].filePath, undefined)
  assert.deepEqual(await failing.states([LOBBY.code]), [{ roomId: LOBBY.code, state: 'needs_generation' }])
})

test('生成器异常形态：超时、无法启动、输出异常、复核失败均逐间失败且不落记录', async (t) => {
  const cases = [
    { name: '生成超时', behavior: { fill: 'timeout' }, pattern: /计算书生成超时（5 秒）。/ },
    { name: '无法启动', behavior: { fill: 'error' }, pattern: /无法启动计算书生成程序：spawn python ENOENT/ },
    { name: 'stdout 兜底报错', behavior: { fill: 'fail-stdout' }, pattern: /计算书生成失败（退出码 1）：Traceback: KeyError summer/ },
    { name: '多份 xlsx', behavior: { fill: 'extra-output' }, pattern: /生成器输出异常：应恰好产生一个计算书 xlsx，实际 2 个。/ },
    { name: '缺校验侧车', behavior: { fill: 'no-sidecar' }, pattern: /生成器未产生计算书校验侧车文件（\.verify\.json）。/ },
    { name: '复核退出码非零', behavior: { verify: 'fail-exit' }, pattern: /生成的计算书未通过复核（退出码 1）：合计=分项和（差 3\.0）/ },
    { name: '复核报告计数不一致', behavior: { verify: 'fail-silent-exit' }, pattern: /生成的计算书未通过复核：复核报告存在 1 处不合格/ },
    { name: '复核编号不一致', behavior: { verify: 'wrong-code' }, pattern: /复核报告的房间编号与生成请求不一致/ },
    { name: '复核报告缺失', behavior: { verify: 'missing-report' }, pattern: /复核报告缺失或不是有效 JSON/ },
  ]
  for (const scenario of cases) {
    const world = await makeWorld(t, { rooms: [LOBBY] })
    world.behavior.set(LOBBY.code, scenario.behavior)
    const job = await world.runJob([LOBBY.code])
    assert.equal(job.status, 'failed', scenario.name)
    assert.equal(job.items[0].status, 'failed', scenario.name)
    assert.equal(job.items[0].filePath, undefined, scenario.name)
    assert.match(job.items[0].message, scenario.pattern, scenario.name)
    assert.equal((await readRecord(world.projectDir, LOBBY.code)).status, 'missing', scenario.name)
    assert.equal(existsSync(artifactsDirectory(world.projectDir)), false, scenario.name)
    const recordDir = recordsDirectory(world.projectDir)
    assert.equal(existsSync(recordDir) ? (await readdir(recordDir)).length : 0, 0, scenario.name)
    assert.deepEqual(await readdir(stagingDirectory(world.projectDir)), [], scenario.name)
    assert.deepEqual((await world.states([LOBBY.code])).map((state) => state.state), ['needs_generation'], scenario.name)
  }
})

test('简略表指纹变化：旧结果 stale、旧任务拒绝导出，重新生成替换旧产物且不影响其他房间，重启后恢复 current', async (t) => {
  const world = await makeWorld(t)
  const svc = world.service
  const job1 = await world.runJob([LOBBY.code, OFFICE.code])
  assert.equal(job1.status, 'completed')
  const oldLobby = job1.items[0].filePath
  const oldOffice = job1.items[1].filePath

  world.setFingerprint('fp-2')
  const stale = await world.states([LOBBY.code, OFFICE.code])
  assert.deepEqual(stale.map((state) => state.state), ['stale', 'stale'])
  for (const [index, state] of stale.entries()) {
    assert.match(state.reason, /简略表已更新，原计算书需要重新生成。/)
    assert.equal(state.filePath, job1.items[index].filePath)
    assert.ok(existsSync(state.filePath))
  }
  await rejectsWith(world.states([LOBBY.code], 'fp-1'), 'SUMMARY_CHANGED')
  await rejectsWith(
    svc.startRoomSheets({ projectId: world.project.id, roomIds: [LOBBY.code], summaryFingerprint: 'fp-1' }),
    'SUMMARY_CHANGED',
  )
  await rejectsWith(
    svc.exportRoomSheets({ jobId: job1.jobId, destinationDirectory: path.join(world.root, '不应创建') }),
    'SUMMARY_CHANGED',
  )
  assert.equal(existsSync(path.join(world.root, '不应创建')), false)

  // 只重新生成 LOBBY。
  const callsBefore = world.calls.length
  const job2 = await world.runJob([LOBBY.code])
  assert.equal(job2.status, 'completed')
  assert.equal(job2.summaryFingerprint, 'fp-2')
  const newLobby = job2.items[0].filePath
  assert.notEqual(newLobby, oldLobby)
  assert.ok(existsSync(newLobby))
  assert.equal(existsSync(oldLobby), false)
  assert.ok(existsSync(oldOffice), '未重新生成的其他房间旧产物不应被删除')
  assert.equal(world.calls.length, callsBefore + 2)

  const states2 = await world.states([LOBBY.code, OFFICE.code])
  assert.deepEqual(states2.map((state) => state.state), ['current', 'stale'])
  assert.equal(states2[0].filePath, newLobby)
  assert.equal(states2[1].filePath, oldOffice)

  await rejectsWith(
    svc.exportRoomSheets({ jobId: job1.jobId, destinationDirectory: path.join(world.root, '旧任务导出') }),
    'SUMMARY_CHANGED',
  )
  const out = path.join(world.root, '新任务导出')
  const exported = await svc.exportRoomSheets({ jobId: job2.jobId, destinationDirectory: out })
  assert.deepEqual(exported.files.map((file) => file.roomId), [LOBBY.code])
  assert.equal(sha256Hex(await readFile(exported.files[0].filePath)), sha256Hex(await readFile(newLobby)))

  // 模拟重启：新服务实例只靠磁盘记录就能识别 current，旧任务只存在内存 → JOB_NOT_FOUND。
  world.restart()
  const afterRestart = await world.states([LOBBY.code])
  // current 状态是 05 的读取通道之一：追加的 warnings/needsReview 会随记录一起恢复（见口径评估测试）。
  assert.equal(afterRestart.length, 1)
  assert.equal(afterRestart[0].roomId, LOBBY.code)
  assert.equal(afterRestart[0].state, 'current')
  assert.equal(afterRestart[0].filePath, newLobby)
  assert.equal(afterRestart[0].needsReview, true)
  assert.ok(Array.isArray(afterRestart[0].warnings))
  assert.equal(world.calls.length, callsBefore + 2)
  await rejectsWith(world.service.getRoomSheetJob(job2.jobId), 'JOB_NOT_FOUND')
  const restartedOffice = await world.states([OFFICE.code])
  assert.equal(restartedOffice[0].state, 'stale')
  assert.match(restartedOffice[0].reason, /简略表已更新/)
})

test('房间负荷输入变化：键序重排不失效；数值变化变 stale 并阻止旧任务导出；重新生成入新目录', async (t) => {
  const world = await makeWorld(t)
  const svc = world.service
  const job = await world.runJob([LOBBY.code])
  const oldFile = job.items[0].filePath
  const oldRecord = (await readRecord(world.projectDir, LOBBY.code)).record

  // 键序/缩进变化 → 规范化散列不变。
  const reversed = [Object.fromEntries(Object.entries(LOBBY).reverse())]
  await writeFile(world.roomsFile, JSON.stringify(reversed, null, 4), 'utf8')
  const afterReorder = await world.states([LOBBY.code])
  assert.equal(afterReorder[0].state, 'current')
  assert.equal(afterReorder[0].filePath, oldFile)

  // 数值变化 → stale，旧任务不能再导出。
  await writeFile(world.roomsFile, JSON.stringify([{ ...LOBBY, area: LOBBY.area + 1 }], null, 2), 'utf8')
  const stale = await world.states([LOBBY.code])
  assert.equal(stale[0].state, 'stale')
  assert.equal(stale[0].reason, '房间负荷输入已更新，原计算书需要重新生成。')
  assert.equal(stale[0].filePath, oldFile)
  await rejectsWith(
    svc.exportRoomSheets({ jobId: job.jobId, destinationDirectory: path.join(world.root, '不应导出') }),
    'SHEET_GENERATION_FAILED',
    /不能导出该计算书：房间负荷输入已更新/,
  )
  assert.equal(existsSync(path.join(world.root, '不应导出')), false)

  const regenerated = await world.runJob([LOBBY.code])
  assert.equal(regenerated.status, 'completed')
  const newFile = regenerated.items[0].filePath
  assert.notEqual(newFile, oldFile)
  assert.ok(existsSync(newFile))
  assert.equal(existsSync(oldFile), false)
  const newRecord = (await readRecord(world.projectDir, LOBBY.code)).record
  assert.notEqual(newRecord.inputSha256, oldRecord.inputSha256)
  assert.equal(newRecord.artifactSha256, oldRecord.artifactSha256, '替身夹具内容相同，只是输入散列不同')
  const regeneratedState = (await world.states([LOBBY.code]))[0]
  assert.equal(regeneratedState.roomId, LOBBY.code)
  assert.equal(regeneratedState.state, 'current')
  assert.equal(regeneratedState.filePath, newFile)
  assert.equal(regeneratedState.needsReview, true)

  // 参数文件被移走后：原结果 stale。
  await rm(world.roomsFile, { force: true })
  const afterRemoval = await world.states([LOBBY.code])
  assert.equal(afterRemoval[0].state, 'stale')
  assert.equal(afterRemoval[0].reason, '当前房间负荷输入已不存在，原计算书需要重新生成。')
})

test('文件完整性：产物/侧车被改或缺失、记录损坏或越界都判定 stale 并拒绝导出', async (t) => {
  const world = await makeWorld(t, { rooms: [LOBBY] })
  const svc = world.service
  const job = await world.runJob([LOBBY.code])
  const firstFile = job.items[0].filePath
  const firstRecord = (await readRecord(world.projectDir, LOBBY.code)).record

  // 1) 产物被追加字节 → 大小变化 → stale。
  const original = await readFile(firstFile)
  await writeFile(firstFile, Buffer.concat([original, Buffer.from(' ')]))
  let state = (await world.states([LOBBY.code]))[0]
  assert.equal(state.state, 'stale')
  assert.match(state.reason, /原计算书文件大小已变化/)
  assert.equal(state.filePath, firstFile)
  await rejectsWith(
    svc.exportRoomSheets({ jobId: job.jobId, destinationDirectory: path.join(world.root, 'e1') }),
    'SHEET_GENERATION_FAILED',
    /不能导出该计算书：原计算书文件大小已变化/,
  )
  assert.equal(existsSync(path.join(world.root, 'e1')), false)

  // 重新生成：同指纹同夹具字节，但旧目录仍被替换（不原地覆盖）。
  const second = await world.runJob([LOBBY.code])
  assert.equal(second.status, 'completed')
  const secondFile = second.items[0].filePath
  assert.notEqual(secondFile, firstFile)
  assert.ok(existsSync(secondFile))
  assert.equal(existsSync(firstFile), false)

  // 2) 侧车首字符被替换（长度不变）→ 散列不一致 → stale。
  const secondRecord = (await readRecord(world.projectDir, LOBBY.code)).record
  const secondSidecar = absFromRel(world.projectDir, secondRecord.sidecarRelPath)
  const sidecarText = await readFile(secondSidecar, 'utf8')
  await writeFile(secondSidecar, (sidecarText[0] === '{' ? '[' : '{') + sidecarText.slice(1), 'utf8')
  state = (await world.states([LOBBY.code]))[0]
  assert.equal(state.state, 'stale')
  assert.match(state.reason, /原计算书校验侧车文件内容已变化/)
  assert.equal(state.filePath, secondFile)

  // 3) 重新生成后删除侧车；4) 再删产物。
  const third = await world.runJob([LOBBY.code])
  assert.equal(third.status, 'completed')
  const thirdFile = third.items[0].filePath
  const thirdRecord = (await readRecord(world.projectDir, LOBBY.code)).record
  const thirdSidecar = absFromRel(world.projectDir, thirdRecord.sidecarRelPath)
  await rm(thirdSidecar)
  state = (await world.states([LOBBY.code]))[0]
  assert.equal(state.state, 'stale')
  assert.match(state.reason, /原计算书校验侧车文件已不存在/)
  assert.equal(state.filePath, thirdFile)
  await rm(thirdFile)
  state = (await world.states([LOBBY.code]))[0]
  assert.equal(state.state, 'stale')
  assert.match(state.reason, /原计算书文件已不存在/)
  assert.equal(state.filePath, undefined)

  // 5) 重新生成后把记录写坏。
  const fourth = await world.runJob([LOBBY.code])
  assert.equal(fourth.status, 'completed')
  const recordPath = recordFile(world.projectDir, LOBBY.code)
  const savedRecordText = await readFile(recordPath, 'utf8')
  await writeFile(recordPath, '{ 这不是 JSON', 'utf8')
  assert.equal((await readRecord(world.projectDir, LOBBY.code)).status, 'invalid')
  state = (await world.states([LOBBY.code]))[0]
  assert.equal(state.state, 'stale')
  assert.match(state.reason, /原计算书记录已损坏或无效/)
  assert.equal(state.filePath, undefined)
  await rejectsWith(
    svc.exportRoomSheets({ jobId: fourth.jobId, destinationDirectory: path.join(world.root, 'e4') }),
    'SHEET_GENERATION_FAILED',
    /不能导出该计算书：原计算书记录已损坏或无效/,
  )
  assert.equal(existsSync(path.join(world.root, 'e4')), false)

  // 形状不对的记录同样是 invalid。
  await writeFile(recordPath, JSON.stringify({ schema: 'x' }), 'utf8')
  assert.equal((await readRecord(world.projectDir, LOBBY.code)).status, 'invalid')

  // 6) 记录形状合法但指向工程内非产物位置（被篡改）→ 拒绝。
  const forged = JSON.parse(savedRecordText)
  forged.artifactRelPath = '03_负荷/rooms.json'
  assert.equal(recordShapeProblem(forged), null)
  assert.equal(resolveRecordPaths(world.projectDir, forged), null)
  await writeFile(recordPath, JSON.stringify(forged), 'utf8')
  state = (await world.states([LOBBY.code]))[0]
  assert.equal(state.state, 'stale')
  assert.match(state.reason, /不在工作台产物目录内/)
  assert.equal(state.filePath, undefined)
  await rejectsWith(
    svc.exportRoomSheets({ jobId: fourth.jobId, destinationDirectory: path.join(world.root, 'e6') }),
    'SHEET_GENERATION_FAILED',
    /不能导出该计算书：原计算书记录的文件位置不在工作台产物目录内/,
  )
  assert.equal(existsSync(path.join(world.root, 'e6')), false)
})

test('可用性：缺生成器/缺房间输入/非法编号 → unavailable；启动任务按项失败；映射与显式输入钩子', async (t) => {
  // A) 没有工具链（临时 home 为空）。
  const noTools = await makeWorld(t, { rooms: [LOBBY], withToolchain: false })
  const statesA = await noTools.states([LOBBY.code])
  assert.equal(statesA[0].state, 'unavailable')
  assert.match(statesA[0].reason, /^没有可用的计算书生成器：/)
  assert.match(statesA[0].reason, /缺少房间计算书生成脚本/)
  assert.ok(!('filePath' in statesA[0]))
  const jobA = await noTools.runJob([LOBBY.code])
  assert.equal(jobA.status, 'failed')
  assert.equal(jobA.items[0].status, 'failed')
  assert.match(jobA.items[0].message, /^没有可用的计算书生成器：/)
  assert.equal(noTools.calls.length, 0)
  assert.equal(existsSync(stagingDirectory(noTools.projectDir)), false)
  assert.equal(existsSync(artifactsDirectory(noTools.projectDir)), false)

  // B) 简略表里有这间房，但工程里找不到对应编号的参数 JSON。
  const missing = await makeWorld(t, {
    rooms: [LOBBY],
    summaryRows: [
      { roomId: LOBBY.code, label: LOBBY.name },
      { roomId: OFFICE.code, label: OFFICE.name },
    ],
  })
  const statesB = await missing.states([LOBBY.code, OFFICE.code])
  assert.equal(statesB[0].state, 'needs_generation')
  assert.equal(statesB[1].state, 'unavailable')
  assert.match(statesB[1].reason, /在工程目录内未找到编号为 2F-05 的房间负荷参数 JSON/)
  const jobB = await missing.runJob([OFFICE.code])
  assert.equal(jobB.status, 'failed')
  assert.match(jobB.items[0].message, /未找到编号为 2F-05/)
  assert.equal(missing.calls.length, 0)

  // C) 非法房间编号（来自房间参数）→ 不可用，不会写出越界路径。
  const badRoom = { ...LOBBY, code: '坏/编号', name: '坏房' }
  const bad = await makeWorld(t, { rooms: [badRoom], summaryRows: [{ roomId: '坏/编号', label: '坏房' }] })
  const statesC = await bad.states(['坏/编号'])
  assert.equal(statesC[0].state, 'unavailable')
  assert.match(statesC[0].reason, /房间编号包含文件名不允许的字符，无法生成计算书文件。/)
  const jobC = await bad.runJob(['坏/编号'])
  assert.equal(jobC.status, 'failed')
  assert.match(jobC.items[0].message, /房间编号包含文件名不允许的字符/)
  assert.equal(existsSync(path.join(bad.projectDir, '坏')), false)
  assert.equal(bad.calls.length, 0)

  // D) resolveRoomCode 钩子：简略表 roomId 与房间参数编号不同。
  const mapped = await makeWorld(t, { rooms: [LOBBY], summaryRows: [{ roomId: 'room-uuid-7', label: '大堂' }] })
  let statesD = await mapped.states(['room-uuid-7'])
  assert.equal(statesD[0].state, 'unavailable')
  assert.match(statesD[0].reason, /在工程目录内未找到编号为 room-uuid-7 的房间负荷参数 JSON/)
  mapped.restart({ resolveRoomCode: ({ roomId }) => (roomId === 'room-uuid-7' ? '1F-01' : undefined) })
  statesD = await mapped.states(['room-uuid-7'])
  assert.equal(statesD[0].state, 'needs_generation')
  const jobD = await mapped.runJob(['room-uuid-7'])
  assert.equal(jobD.status, 'completed')
  assert.equal(jobD.items[0].roomId, 'room-uuid-7')
  assert.equal(jobD.items[0].roomLabel, '大堂')
  assert.equal(path.basename(jobD.items[0].filePath), '房间负荷计算明细_1F-01.xlsx')
  const recordD = (await readRecord(mapped.projectDir, 'room-uuid-7')).record
  assert.equal(recordD.roomId, 'room-uuid-7')
  assert.equal(recordD.roomCode, '1F-01')
  assert.equal(sha256Hex(await readFile(jobD.items[0].filePath)), recordD.artifactSha256)
  assert.equal((await mapped.states(['room-uuid-7']))[0].state, 'current')

  // 映射抛错：已有旧结果时按“无法确定编号”判 stale 并说明原因。
  mapped.restart({
    resolveRoomCode: () => {
      throw new Error('映射失败')
    },
  })
  const mappedError = await mapped.states(['room-uuid-7'])
  assert.equal(mappedError[0].state, 'stale')
  assert.match(mappedError[0].reason, /无法确定当前房间参数编号（映射失败）/)

  // E) roomInputFile 显式指定另一份参数文件（仍须在工程内）。
  const explicit = await makeWorld(t, {
    rooms: [LOBBY],
    summaryRows: [
      { roomId: LOBBY.code, label: LOBBY.name },
      { roomId: OFFICE.code, label: OFFICE.name },
    ],
    overrides: { roomInputFile: '其他参数/rooms-alt.json' },
  })
  let statesE = await explicit.states([LOBBY.code, OFFICE.code])
  assert.equal(statesE[0].state, 'unavailable')
  assert.equal(statesE[1].state, 'unavailable')
  assert.match(statesE[0].reason, /指定的房间参数文件不存在/)
  await mkdir(path.join(explicit.projectDir, '其他参数'), { recursive: true })
  await writeFile(path.join(explicit.projectDir, '其他参数', 'rooms-alt.json'), JSON.stringify([OFFICE]), 'utf8')
  statesE = await explicit.states([LOBBY.code, OFFICE.code])
  assert.equal(statesE[0].state, 'unavailable', '默认 rooms.json 应被显式指定覆盖')
  assert.equal(statesE[1].state, 'needs_generation')
  const jobE = await explicit.runJob([OFFICE.code])
  assert.equal(jobE.status, 'completed')
  const recordE = (await readRecord(explicit.projectDir, OFFICE.code)).record
  assert.equal(recordE.inputRelPath, '其他参数/rooms-alt.json')

  // F) 工具链解析的纯函数路径：缺工具链时给出可读 problems。
  const resolution = await resolveRoomSheetToolchain({ homeDirectory: path.join(explicit.root, '不存在的home'), env: {} })
  assert.equal(resolution.ok, false)
  assert.ok(resolution.problems.length >= 5)
  assert.ok(resolution.problems.some((problem) => problem.includes('缺少城市气象库')))
})

test('队列串行与中止：同房间并发任务只生成一次；dispose 中止在跑任务、其余标记失败并拒绝新任务', async (t) => {
  const world = await makeWorld(t, { rooms: [LOBBY, OFFICE] })
  world.behavior.set(LOBBY.code, { fill: 'slow' })
  const first = await world.start([LOBBY.code, OFFICE.code])
  const second = await world.start([LOBBY.code, OFFICE.code])
  await world.service.waitForIdle()
  const job1 = await world.service.getRoomSheetJob(first.jobId)
  const job2 = await world.service.getRoomSheetJob(second.jobId)
  assert.equal(job1.status, 'completed')
  assert.equal(job2.status, 'completed')
  assert.deepEqual(job2.items.map((item) => item.filePath), job1.items.map((item) => item.filePath))
  assert.deepEqual(
    world.calls.map((call) => `${call.kind}:${call.code}`),
    ['fill:1F-01', 'verify:1F-01', 'fill:2F-05', 'verify:2F-05'],
    '第二个任务应复用第一个任务刚落定的结果，不再调用生成器',
  )

  const w2 = await makeWorld(t, { rooms: [LOBBY, OFFICE] })
  w2.behavior.set(LOBBY.code, { fill: 'abortable' })
  const started = await w2.start([LOBBY.code, OFFICE.code])
  const deadline = Date.now() + 3000
  while (w2.calls.length === 0 && Date.now() < deadline) await sleep(10)
  assert.equal(w2.calls.length, 1)
  assert.equal(w2.calls[0].kind, 'fill')
  assert.equal(w2.calls[0].code, LOBBY.code)

  w2.service.dispose()
  await w2.service.waitForIdle()
  const abortedJob = await w2.service.getRoomSheetJob(started.jobId)
  assert.equal(abortedJob.status, 'failed')
  assert.deepEqual(abortedJob.items.map((item) => item.status), ['failed', 'failed'])
  for (const item of abortedJob.items) {
    assert.equal(item.message, '计算书生成已中止。')
    assert.equal(item.filePath, undefined)
  }
  assert.equal(w2.calls.length, 1, '中止后不应继续启动后续房间的生成')
  assert.equal(existsSync(artifactsDirectory(w2.projectDir)), false)
  assert.deepEqual(await readdir(stagingDirectory(w2.projectDir)), [])
  await rejectsWith(
    w2.service.startRoomSheets({ projectId: w2.project.id, roomIds: [LOBBY.code], summaryFingerprint: w2.fingerprint }),
    'SHEET_GENERATION_FAILED',
    '计算书服务已停止，无法开始新的生成。',
  )
})

// ---------------------------------------------------------------------------
// 口径评估（warnings / needsReview）：只警告、不改数；verify 通过 ≠ 口径已确认。
// ---------------------------------------------------------------------------

/** 无口径风险的对照房间：把原始 1F-01 中被检查的六处输入逐项补齐/改对（仅测试用，不是生产默认值）。 */
function makeCleanRoom(base) {
  const room = JSON.parse(JSON.stringify(base))
  room.use_hours = '8:00-18:00'
  delete room.people.clq
  delete room.light.X
  delete room.equip.X
  room.light.scheme = 3
  room.light.n0 = 0.35
  room.height = 4
  room.envelope.wall[0].orient = 'E'
  room.winter.twn = -9.9
  return room
}

const BEIJING_TEMPS = { acTempC: -9.9, heatingTempC: -7.6 }

test('口径前置检查（纯函数）：六类风险逐条可读、只警告不改数；无风险输入零告警', () => {
  const raw = JSON.parse(JSON.stringify(LOBBY))
  const snapshot = JSON.stringify(raw)
  const warnings = precheckRoomInput(raw)
  assert.deepEqual(
    warnings.map((w) => w.code),
    [
      ROOM_SHEET_WARNING_CODES.useHoursMissing,
      ROOM_SHEET_WARNING_CODES.legacyHourlyFieldsIgnored,
      ROOM_SHEET_WARNING_CODES.lightingN0Mismatch,
      ROOM_SHEET_WARNING_CODES.roomHeightMissing,
      ROOM_SHEET_WARNING_CODES.wallOrientationInferred,
    ],
  )
  for (const w of warnings) {
    assert.equal(w.source, 'input')
    assert.ok(w.message.length > 40, `${w.code} 的说明应写清实际值/影响/确认人`)
    assert.ok(typeof w.evidence === 'string' && w.evidence.length > 0, `${w.code} 应带证据`)
  }
  assert.equal(JSON.stringify(raw), snapshot, '前置检查不得修改输入')
  assert.equal(raw.light.n0, 0.8)
  assert.equal(raw.winter.twn, -7.6)

  const byCode = Object.fromEntries(warnings.map((w) => [w.code, w]))
  assert.match(byCode[ROOM_SHEET_WARNING_CODES.useHoursMissing].message, /24 小时全开/)
  assert.match(byCode[ROOM_SHEET_WARNING_CODES.useHoursMissing].message, /use_hours/)
  assert.match(byCode[ROOM_SHEET_WARNING_CODES.useHoursMissing].message, /H\.0\.5/)
  assert.match(byCode[ROOM_SHEET_WARNING_CODES.legacyHourlyFieldsIgnored].message, /不再读取/)
  assert.match(byCode[ROOM_SHEET_WARNING_CODES.legacyHourlyFieldsIgnored].message, /people\.clq、light\.X、equip\.X/)
  assert.equal(byCode[ROOM_SHEET_WARNING_CODES.legacyHourlyFieldsIgnored].evidence, 'people.clq, light.X, equip.X')
  assert.match(byCode[ROOM_SHEET_WARNING_CODES.lightingN0Mismatch].message, /0\.8/)
  assert.match(byCode[ROOM_SHEET_WARNING_CODES.lightingN0Mismatch].message, /0\.35/)
  assert.match(byCode[ROOM_SHEET_WARNING_CODES.lightingN0Mismatch].message, /2\.286/)
  assert.match(byCode[ROOM_SHEET_WARNING_CODES.lightingN0Mismatch].message, /不会自动把 0\.8 改成 0\.35/)
  assert.match(byCode[ROOM_SHEET_WARNING_CODES.roomHeightMissing].message, /360 m² × 3\.3 m = 1188 m³/)
  assert.match(byCode[ROOM_SHEET_WARNING_CODES.roomHeightMissing].message, /房高附加按 0/)
  assert.match(byCode[ROOM_SHEET_WARNING_CODES.wallOrientationInferred].message, /orient/)
  assert.match(byCode[ROOM_SHEET_WARNING_CODES.wallOrientationInferred].evidence, /F=116 m²/)

  // needsReview 只由 warnings 派生；返回的警告是拷贝。
  const info = reviewInfoFromWarnings(warnings)
  assert.equal(info.needsReview, true)
  assert.deepEqual(info.warnings, warnings)
  assert.notEqual(info.warnings[0], warnings[0])
  assert.deepEqual(reviewInfoFromWarnings([]), { warnings: [], needsReview: false })

  // 冬季 t_w 口径：输入 -7.6（供暖温度）≠ 技能要求的空调温度 -9.9 → 只警告。
  const withCity = precheckRoomInput(raw, { cityTemps: BEIJING_TEMPS })
  assert.deepEqual(
    withCity.map((w) => w.code),
    [...warnings.map((w) => w.code), ROOM_SHEET_WARNING_CODES.winterTwnCaliber],
  )
  const twn = withCity.at(-1)
  assert.equal(twn.source, 'input')
  assert.match(twn.message, /-7\.6/)
  assert.match(twn.message, /-9\.9/)
  assert.match(twn.message, /偏低/)
  assert.match(twn.message, /heating_temp_C/)
  assert.match(twn.message, /不会自动改成 -9\.9/)
  assert.match(twn.evidence, /room\.winter\.twn=-7\.6/)
  assert.match(twn.evidence, /ac_temp_C=-9\.9/)
  assert.equal(JSON.stringify(raw), snapshot, '城市口径检查也不得修改输入')
  // twn 已是空调温度口径 → 无该条告警；城市温度未知（null）→ 跳过该检查。
  assert.equal(
    precheckRoomInput(raw, { cityTemps: { acTempC: -7.6, heatingTempC: -7.6 } }).some(
      (w) => w.code === ROOM_SHEET_WARNING_CODES.winterTwnCaliber,
    ),
    false,
  )
  assert.equal(
    precheckRoomInput(raw, { cityTemps: null }).some((w) => w.code === ROOM_SHEET_WARNING_CODES.winterTwnCaliber),
    false,
  )

  // 已补齐的正常房间：一条都不报（对无警告的正常输入不误报）。
  const clean = makeCleanRoom(LOBBY)
  assert.deepEqual(precheckRoomInput(clean, { cityTemps: BEIJING_TEMPS }), [])
  assert.equal(reviewInfoFromWarnings(precheckRoomInput(clean)).needsReview, false)
  // 有 use_hours 时旧字段仍被忽略，但提示的口径改为 use_hours；仅 scheme=3 才检查 n0。
  const withHours = JSON.parse(JSON.stringify(LOBBY))
  withHours.use_hours = '8:00-18:00'
  const withHoursCodes = precheckRoomInput(withHours).map((w) => w.code)
  assert.equal(withHoursCodes.includes(ROOM_SHEET_WARNING_CODES.useHoursMissing), false)
  assert.equal(withHoursCodes.includes(ROOM_SHEET_WARNING_CODES.legacyHourlyFieldsIgnored), true)
  const scheme2 = JSON.parse(JSON.stringify(LOBBY))
  scheme2.light.scheme = 2
  assert.equal(
    precheckRoomInput(scheme2).some((w) => w.code === ROOM_SHEET_WARNING_CODES.lightingN0Mismatch),
    false,
  )
})

test('生成器 stdout 告警：解析 ! 行、归类、同码合并进证据、未知提示保留但不计公式失败', () => {
  const raw = JSON.parse(JSON.stringify(LOBBY))
  const lines = [
    '开始生成 1F-01',
    '  ! 1F-01 未给净高（room.height / winter.height）：冬季房高附加按 0 计、换气体积按 面积×3.3 估算，请在侧车补净高',
    '! 外墙没有写朝向，已按「窗在哪面墙、墙就是那个朝向」分配外墙面积：东 18.0 m²、南 80.0 m²、西 18.0 m²（要精确请给 wall 每项加 orient）',
    '! h_w 用 JSON 给的 89.0 kJ/kg 与按「33.5℃、含湿量 18.91 g/kg」重算的 82.2 差 6.8，已按温度+湿度重算（湿度变了它会跟着变）',
    '! 1F-01 冷风渗透 1 项合计 5633 W → 参数表 D52(Q) 与 C59；l1/a1/b/ΔCf 等逐项参数留空（多窗合并时无法对应单组参数）',
    '! 一条尚未见过的新提示',
    '普通日志行不收集',
  ]
  const stdout = `\uFEFF${lines.join('\r\n')}`
  const parsed = parseGeneratorWarningLines(stdout)
  assert.equal(parsed.length, 5)
  assert.equal(parsed[0].startsWith('1F-01 未给净高'), true)
  assert.equal(parsed[4], '一条尚未见过的新提示')

  assert.equal(classifyGeneratorWarning(parsed[0]).code, ROOM_SHEET_WARNING_CODES.roomHeightMissing)
  assert.equal(classifyGeneratorWarning(parsed[1]).code, ROOM_SHEET_WARNING_CODES.wallOrientationInferred)
  assert.equal(classifyGeneratorWarning(parsed[2]).code, ROOM_SHEET_WARNING_CODES.freshEnthalpyRecomputed)
  assert.equal(classifyGeneratorWarning(parsed[3]).code, ROOM_SHEET_WARNING_CODES.infiltrationParamsMerged)
  assert.deepEqual(classifyGeneratorWarning(parsed[4]), {
    code: ROOM_SHEET_WARNING_CODES.generatorUnclassified,
    shared: false,
  })

  const warnings = collectRoomSheetWarnings({ raw, stdout })
  const byCode = new Map(warnings.map((w) => [w.code, w]))
  assert.equal(warnings.length, 8, '5 条前置检查 + 3 条前端未覆盖的生成器提示（净高/朝向已合并，不重复计条）')
  for (const code of Object.values(ROOM_SHEET_WARNING_CODES)) {
    assert.equal(
      warnings.some((w) => w.code === code) || ![ROOM_SHEET_WARNING_CODES.roomHeightMissing, ROOM_SHEET_WARNING_CODES.wallOrientationInferred].includes(code),
      true,
      `${code} 应为稳定告警码`,
    )
  }
  // 与前置检查同码：保留 input 来源的说明，生成器原文追加进 evidence。
  const height = byCode.get(ROOM_SHEET_WARNING_CODES.roomHeightMissing)
  assert.equal(height.source, 'input')
  assert.match(height.evidence, /未给净高/)
  assert.match(height.evidence, /生成器原文：1F-01 未给净高/)
  const orientation = byCode.get(ROOM_SHEET_WARNING_CODES.wallOrientationInferred)
  assert.equal(orientation.source, 'input')
  assert.match(orientation.evidence, /生成器原文：外墙没有写朝向/)
  // 新风焓被忽略：原文保留，说明写清实际按重算值、输入被忽略。
  const enthalpy = byCode.get(ROOM_SHEET_WARNING_CODES.freshEnthalpyRecomputed)
  assert.equal(enthalpy.source, 'generator')
  assert.equal(enthalpy.evidence, parsed[2])
  assert.match(enthalpy.message, /重算/)
  assert.match(enthalpy.message, /被忽略/)
  assert.match(enthalpy.message, /89\.0/)
  // 渗透参数合并写入：属于呈现口径提示，不是公式失败。
  const infiltration = byCode.get(ROOM_SHEET_WARNING_CODES.infiltrationParamsMerged)
  assert.equal(infiltration.source, 'generator')
  assert.equal(infiltration.evidence, parsed[3])
  assert.match(infiltration.message, /D52\(Q\)/)
  assert.match(infiltration.message, /通过 verify/)
  // 未归类提示：不吞掉原文。
  const unclassified = byCode.get(ROOM_SHEET_WARNING_CODES.generatorUnclassified)
  assert.equal(unclassified.source, 'generator')
  assert.equal(unclassified.evidence, '一条尚未见过的新提示')
  assert.match(unclassified.message, /尚未被 05 归类/)
  assert.match(unclassified.message, /不计入 verify 的公式失败/)
  assert.equal(reviewInfoFromWarnings(warnings).needsReview, true)

  // 重复 stdout：非合并类告警只收一次；合并类不会把同一原文重复追加进 evidence。
  const twice = collectRoomSheetWarnings({ raw, stdout: `${stdout}\r\n${stdout}` })
  assert.equal(twice.filter((w) => w.code === ROOM_SHEET_WARNING_CODES.freshEnthalpyRecomputed).length, 1)
  assert.equal(twice.filter((w) => w.code === ROOM_SHEET_WARNING_CODES.generatorUnclassified).length, 1)
  const heightTwice = twice.find((w) => w.code === ROOM_SHEET_WARNING_CODES.roomHeightMissing)
  assert.equal(heightTwice.evidence.split('生成器原文：1F-01 未给净高').length - 1, 1)

  // 防御性：生成器单独报了前置检查没覆盖到的「净高」，也要收下而不是丢掉。
  const onlyGenerator = mergeGeneratorWarnings([], `  ! ${parsed[0]}`)
  assert.equal(onlyGenerator.length, 1)
  assert.equal(onlyGenerator[0].code, ROOM_SHEET_WARNING_CODES.roomHeightMissing)
  assert.equal(onlyGenerator[0].source, 'generator')
})

test('城市气象库冬季温度查找：只读容错，坏文件/缺城市一律返回 null', async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ntfhjs-05-city-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const db = path.join(root, '城市气象库.json')
  await writeFile(
    db,
    JSON.stringify({
      cities: {
        bj: { name: '北京市', winter: { ac_temp_C: -9.9, heating_temp_C: -7.6 } },
        gz: { name: '广州', winter: { ac_temp_C: 6.3 } },
        none: { name: '无温度', winter: {} },
      },
    }),
    'utf8',
  )
  assert.deepEqual(await lookupCityWinterTemps(db, '北京'), BEIJING_TEMPS)
  assert.deepEqual(await lookupCityWinterTemps(db, '北京市'), BEIJING_TEMPS, '城市名末尾的「市」应兼容')
  assert.deepEqual(await lookupCityWinterTemps(db, '广州市'), { acTempC: 6.3, heatingTempC: null })
  assert.equal(await lookupCityWinterTemps(db, '不存在'), null)
  assert.equal(await lookupCityWinterTemps(db, '无温度'), null)
  assert.equal(await lookupCityWinterTemps(path.join(root, 'missing.json'), '北京'), null)
  const bad = path.join(root, 'bad.json')
  await writeFile(bad, '{ 这不是 JSON', 'utf8')
  assert.equal(await lookupCityWinterTemps(bad, '北京'), null)
  assert.equal(await lookupCityWinterTemps(db, '   '), null)
  assert.equal(await lookupCityWinterTemps(undefined, '北京'), null)
})

test('口径警告经 job/状态/读取/导出全通道可见；verify 仍 passed；05 不改写发给生成器的原始输入', async (t) => {
  const world = await makeWorld(t, { rooms: [LOBBY, OFFICE] })
  const job = await world.runJob([LOBBY.code, OFFICE.code])
  assert.equal(job.status, 'completed')
  const expected = {
    [LOBBY.code]: precheckRoomInput(LOBBY),
    [OFFICE.code]: precheckRoomInput(OFFICE),
  }
  for (const item of job.items) {
    assert.equal(item.status, 'succeeded')
    // 公式复核通过 与 业务口径已确认 是两件事：两者同时成立也不矛盾。
    const record = (await readRecord(world.projectDir, item.roomId)).record
    assert.equal(record.verification.passed, true)
    assert.equal(record.verification.exitCode, 0)
    assert.equal(record.verification.totalFails, 0)
    assert.equal(record.verification.checks, 43)
    assert.equal(record.needsReview, true)
    assert.deepEqual(record.warnings, expected[item.roomId])
    assert.ok(record.warnings.length >= 5)
    assert.ok(record.warnings.every((w) => w.source === 'input' && typeof w.message === 'string' && w.message.length > 0))
    // job 通道
    assert.equal(item.needsReview, true)
    assert.deepEqual(item.warnings, record.warnings)
    assert.ok(item.warnings.some((w) => w.code === ROOM_SHEET_WARNING_CODES.useHoursMissing))
    assert.ok(item.warnings.some((w) => w.code === ROOM_SHEET_WARNING_CODES.lightingN0Mismatch))
    assert.ok(item.warnings.some((w) => w.code === ROOM_SHEET_WARNING_CODES.winterTwnCaliber) === false, '测试替身没有真实城市库，twn 检查不可用时不误报')
  }
  // 发给生成器的是未经改动的原始房间 JSON：n0 仍是 0.8、没有 use_hours / height、twn 仍是 -7.6。
  assert.deepEqual(world.fillInputs[0], [LOBBY])
  assert.deepEqual(world.fillInputs[1], [OFFICE])
  assert.equal(world.fillInputs[0][0].light.n0, 0.8)
  assert.equal(world.fillInputs[0][0].winter.twn, -7.6)
  assert.equal('use_hours' in world.fillInputs[0][0], false)
  assert.equal('height' in world.fillInputs[0][0], false)

  // 状态通道
  const states = await world.states([LOBBY.code, OFFICE.code])
  for (const state of states) {
    assert.equal(state.state, 'current')
    assert.equal(state.needsReview, true)
    assert.deepEqual(state.warnings, expected[state.roomId])
  }

  // job DTO 是深拷贝：调用方改了拿到的数组/条目，不影响服务内存中的任务。
  const got = await world.service.getRoomSheetJob(job.jobId)
  const originalMessage = got.items[0].warnings[0].message
  got.items[0].warnings[0].message = '被调用方改写'
  got.items[0].warnings.push({ code: 'x', source: 'input', message: 'x' })
  got.items[0].needsReview = false
  const again = await world.service.getRoomSheetJob(job.jobId)
  assert.equal(again.items[0].warnings[0].message, originalMessage)
  assert.deepEqual(again.items[0].warnings, expected[LOBBY.code])
  assert.equal(again.items[0].needsReview, true)

  // 重启后复用 current：不重新生成，警告仍随记录恢复。
  world.restart()
  const callsBefore = world.calls.length
  const reused = await world.runJob([LOBBY.code])
  assert.equal(world.calls.length, callsBefore, '带警告的 current 结果仍可直接复用，不需要也无权自动重算')
  assert.equal(reused.status, 'completed')
  assert.equal(reused.items[0].filePath, job.items[0].filePath)
  assert.equal(reused.items[0].needsReview, true)
  assert.deepEqual(reused.items[0].warnings, expected[LOBBY.code])

  // 导出通道
  const dest = path.join(world.root, '导出-带警告')
  const exported = await world.service.exportRoomSheets({ jobId: reused.jobId, destinationDirectory: dest })
  assert.equal(exported.files.length, 1)
  assert.equal(exported.files[0].roomId, LOBBY.code)
  assert.equal(exported.files[0].needsReview, true)
  assert.deepEqual(exported.files[0].warnings, expected[LOBBY.code])
  assert.deepEqual(await readdir(dest), ['房间负荷计算明细_1F-01.xlsx'], '导出目录仍只放计算书 xlsx')
})

test('旧记录兼容：无 warnings/needsReview 的历史记录仍判 current，但读出标 record.legacy_unassessed，不误报为无保留通过', async (t) => {
  const world = await makeWorld(t, { rooms: [LOBBY] })
  const job = await world.runJob([LOBBY.code])
  assert.equal(job.items[0].needsReview, true)
  const recordPath = recordFile(world.projectDir, LOBBY.code)
  const stored = JSON.parse(await readFile(recordPath, 'utf8'))
  delete stored.warnings
  delete stored.needsReview
  await writeFile(recordPath, JSON.stringify(stored, null, 2), 'utf8')

  // 旧字段缺失：形状校验通过、readRecord 仍 ok。
  const legacyRead = await readRecord(world.projectDir, LOBBY.code)
  assert.equal(legacyRead.status, 'ok')
  assert.equal('warnings' in legacyRead.record, false)
  assert.equal('needsReview' in legacyRead.record, false)
  assert.equal(recordShapeProblem(legacyRead.record), null)

  // 状态通道：仍是 current（兼容），但必须标出无法确认口径。
  world.restart()
  const callsBefore = world.calls.length
  const states = await world.states([LOBBY.code])
  assert.equal(states.length, 1)
  assert.equal(states[0].state, 'current')
  assert.equal(states[0].filePath, job.items[0].filePath)
  assert.equal(states[0].needsReview, true)
  assert.equal(states[0].warnings.length, 1)
  assert.equal(states[0].warnings[0].code, ROOM_SHEET_WARNING_CODES.legacyRecordUnassessed)
  assert.equal(states[0].warnings[0].source, 'record')
  assert.match(states[0].warnings[0].message, /旧版 05/)
  assert.match(states[0].warnings[0].message, /不等于业务口径已确认/)

  // 任务通道：旧 current 记录直接复用（不悄悄重生成），但结果标 needsReview。
  const reused = await world.runJob([LOBBY.code])
  assert.equal(reused.status, 'completed')
  assert.equal(reused.items[0].status, 'succeeded')
  assert.equal(world.calls.length, callsBefore, '兼容旧记录：可直接复用，不重新调用生成器')
  assert.equal(reused.items[0].filePath, job.items[0].filePath)
  assert.equal(reused.items[0].needsReview, true)
  assert.deepEqual(reused.items[0].warnings.map((w) => w.code), [ROOM_SHEET_WARNING_CODES.legacyRecordUnassessed])

  // 导出通道同样带 needsReview，不谎称无保留通过。
  const exported = await world.service.exportRoomSheets({
    jobId: reused.jobId,
    destinationDirectory: path.join(world.root, '旧记录导出'),
  })
  assert.equal(exported.files.length, 1)
  assert.equal(exported.files[0].needsReview, true)
  assert.deepEqual(exported.files[0].warnings.map((w) => w.code), [ROOM_SHEET_WARNING_CODES.legacyRecordUnassessed])

  // 读/状态/复用不会偷偷回写记录；只有真正重新生成才写入新格式。
  const stillOld = JSON.parse(await readFile(recordPath, 'utf8'))
  assert.equal('warnings' in stillOld, false)
  assert.equal('needsReview' in stillOld, false)
  const changedRoom = { ...LOBBY, area: 361 }
  await writeFile(world.roomsFile, JSON.stringify([changedRoom], null, 2), 'utf8')
  const regenerated = await world.service.startRoomSheets({
    projectId: world.project.id,
    roomIds: [LOBBY.code],
    summaryFingerprint: world.fingerprint,
  })
  await world.service.waitForIdle()
  const regeneratedJob = await world.service.getRoomSheetJob(regenerated.jobId)
  assert.equal(regeneratedJob.status, 'completed')
  assert.equal(regeneratedJob.items[0].status, 'succeeded')
  assert.equal(regeneratedJob.items[0].needsReview, true)
  assert.equal(
    regeneratedJob.items[0].warnings.some((w) => w.code === ROOM_SHEET_WARNING_CODES.legacyRecordUnassessed),
    false,
    '重新生成后应写入真实的输入口径评估，而非 legacy 占位告警',
  )
  assert.ok(regeneratedJob.items[0].warnings.some((w) => w.code === ROOM_SHEET_WARNING_CODES.useHoursMissing))
  const fresh = JSON.parse(await readFile(recordPath, 'utf8'))
  assert.equal(fresh.needsReview, true)
  assert.deepEqual(fresh.warnings, regeneratedJob.items[0].warnings)
})

test('记录口径字段形状校验：新记录可带 warnings/needsReview，字段非法判记录无效；缺失仍兼容', async (t) => {
  const world = await makeWorld(t, { rooms: [OFFICE] })
  const job = await world.runJob([OFFICE.code])
  assert.equal(job.items[0].status, 'succeeded')
  const record = (await readRecord(world.projectDir, OFFICE.code)).record
  assert.equal(recordShapeProblem(record), null)
  const { warnings: _warnings, needsReview: _needsReview, ...legacy } = record
  assert.equal(recordShapeProblem(legacy), null)
  assert.equal(recordShapeProblem({ ...record, warnings: [] }), null)
  assert.equal(recordShapeProblem({ ...record, warnings: 'not-an-array' }), '记录字段 warnings 无效')
  assert.equal(recordShapeProblem({ ...record, warnings: [null] }), '记录字段 warnings 无效')
  assert.equal(
    recordShapeProblem({ ...record, warnings: [{ code: 'x', source: '别的来源', message: 'm' }] }),
    '记录字段 warnings 无效',
  )
  assert.equal(recordShapeProblem({ ...record, warnings: [{ code: 'x', source: 'input' }] }), '记录字段 warnings 无效')
  assert.equal(recordShapeProblem({ ...record, warnings: [{ code: '', source: 'input', message: 'm' }] }), '记录字段 warnings 无效')
  assert.equal(
    recordShapeProblem({ ...record, warnings: [{ code: 'x', source: 'input', message: 'm', evidence: 5 }] }),
    '记录字段 warnings 无效',
  )
  assert.equal(recordShapeProblem({ ...record, needsReview: 'yes' }), '记录字段 needsReview 无效')

  // reviewInfoFromRecord：新记录原样恢复；空告警且未标复核 → 无保留；空告警但标了 needsReview → 保守保留。
  const recovered = reviewInfoFromRecord(record)
  assert.equal(recovered.needsReview, true)
  assert.deepEqual(recovered.warnings, record.warnings)
  assert.notEqual(recovered.warnings[0], record.warnings[0], '应为拷贝')
  assert.equal(reviewInfoFromRecord({ ...record, warnings: [], needsReview: false }).needsReview, false)
  assert.deepEqual(reviewInfoFromRecord({ ...record, warnings: [], needsReview: false }).warnings, [])
  assert.equal(reviewInfoFromRecord({ ...record, warnings: [], needsReview: true }).needsReview, true)
  const legacyInfo = reviewInfoFromRecord(legacy)
  assert.equal(legacyInfo.needsReview, true)
  assert.equal(legacyInfo.warnings.length, 1)
  assert.equal(legacyInfo.warnings[0].code, ROOM_SHEET_WARNING_CODES.legacyRecordUnassessed)
  assert.equal(legacyInfo.warnings[0].source, 'record')

  // 篡改落盘记录里的口径字段 → readRecord 判 invalid（不把畸形告警当成正常记录展示）。
  const recordPath = recordFile(world.projectDir, OFFICE.code)
  const tampered = JSON.parse(await readFile(recordPath, 'utf8'))
  tampered.warnings = [{ code: 'x', source: 'input', message: 'm' }]
  tampered.warnings[0].source = '伪造来源'
  await writeFile(recordPath, JSON.stringify(tampered), 'utf8')
  assert.equal((await readRecord(world.projectDir, OFFICE.code)).status, 'invalid')
})

test('无口径风险的正常房间不退化：warnings=[]、needsReview=false，各通道字段存在且为空', async (t) => {
  const clean = makeCleanRoom(LOBBY)
  const world = await makeWorld(t, { rooms: [clean] })
  const job = await world.runJob([clean.code])
  assert.equal(job.status, 'completed')
  assert.equal(job.items[0].status, 'succeeded')
  assert.equal(job.items[0].needsReview, false)
  assert.deepEqual(job.items[0].warnings, [])
  const record = (await readRecord(world.projectDir, clean.code)).record
  assert.equal(record.verification.passed, true)
  assert.equal(record.verification.totalFails, 0)
  assert.equal(record.needsReview, false)
  assert.deepEqual(record.warnings, [])

  const states = await world.states([clean.code])
  assert.equal(states[0].state, 'current')
  assert.equal(states[0].needsReview, false)
  assert.deepEqual(states[0].warnings, [])

  world.restart()
  const reused = await world.runJob([clean.code])
  assert.equal(reused.items[0].needsReview, false)
  assert.deepEqual(reused.items[0].warnings, [])
  const exported = await world.service.exportRoomSheets({
    jobId: reused.jobId,
    destinationDirectory: path.join(world.root, '干净导出'),
  })
  assert.equal(exported.files[0].needsReview, false)
  assert.deepEqual(exported.files[0].warnings, [])
})

test('重新生成参数校验与向后兼容：regenerate 缺省/false 时 current 仍复用，非布尔值返回 INVALID_INPUT', async (t) => {
  const clean = makeCleanRoom(LOBBY)
  const world = await makeWorld(t, { rooms: [clean] })
  const first = await world.runJob([clean.code])
  assert.equal(first.status, 'completed')
  assert.equal(first.items[0].status, 'succeeded')
  assert.equal(first.items[0].needsReview, false)
  assert.equal(world.calls.length, 2)
  assert.deepEqual(world.calls.map((call) => call.kind), ['fill', 'verify'])

  const reused = await world.runJob([clean.code])
  assert.equal(world.calls.length, 2, '缺省 regenerate 不得调用生成器或复核器')
  assert.equal(reused.status, 'completed')
  assert.equal(reused.items[0].filePath, first.items[0].filePath)
  assert.equal(reused.items[0].needsReview, false)
  assert.deepEqual(reused.items[0].warnings, [])
  const reusedExplicitFalse = await world.runJob([clean.code], { regenerate: false })
  assert.equal(world.calls.length, 2, 'regenerate=false 与缺省一致，复用 current')
  assert.equal(reusedExplicitFalse.items[0].filePath, first.items[0].filePath)

  for (const bad of ['true', 'false', 1, 0, null, {}, []]) {
    await rejectsWith(world.start([clean.code], { regenerate: bad }), 'INVALID_INPUT', /regenerate/)
  }
  await world.service.waitForIdle()
  assert.equal(world.calls.length, 2, '非法 regenerate 必须在调度生成前被拒绝')
  const states = await world.states([clean.code])
  assert.equal(states[0].state, 'current')
  assert.equal(states[0].needsReview, false)
  assert.deepEqual(states[0].warnings, [])
})

test('强制重新生成会绕过 current 复用：实际调用 fill/verify、写入新记录并重新得出告警', async (t) => {
  const world = await makeWorld(t, { rooms: [LOBBY] })
  const first = await world.runJob([LOBBY.code])
  assert.equal(first.status, 'completed')
  assert.equal(first.items[0].status, 'succeeded')
  assert.equal(first.items[0].needsReview, true)
  const oldCodes = first.items[0].warnings.map((warning) => warning.code)
  assert.ok(oldCodes.length >= 5)
  const oldRecord = JSON.parse(await readFile(recordFile(world.projectDir, LOBBY.code), 'utf8'))
  assert.equal(oldRecord.needsReview, true)
  assert.deepEqual(oldRecord.warnings, first.items[0].warnings)
  const callsAfterFirst = world.calls.length

  // 不带 regenerate：仍是 current 复用，不调用生成器/复核器。
  const reused = await world.runJob([LOBBY.code])
  assert.equal(world.calls.length, callsAfterFirst)
  assert.equal(reused.items[0].filePath, first.items[0].filePath)
  assert.equal(reused.items[0].needsReview, true)
  assert.deepEqual(reused.items[0].warnings, first.items[0].warnings)

  // regenerate=true：即使评估为 current 且文件存在，也必须真正重跑 fill + verify。
  const forced = await world.runJob([LOBBY.code], { regenerate: true })
  assert.equal(forced.status, 'completed')
  assert.equal(forced.items[0].status, 'succeeded')
  assert.equal(forced.items[0].needsReview, true, '新输出仍有警告时必须继续待核对')
  assert.ok(forced.items[0].warnings.length >= 5)
  assert.deepEqual(forced.items[0].warnings.map((warning) => warning.code), oldCodes)
  assert.equal(
    forced.items[0].warnings.every((warning) => warning.source === 'input' && warning.code && warning.message),
    true,
  )
  assert.notEqual(forced.items[0].filePath, first.items[0].filePath, '应为新构建的计算书，不是原样返回旧文件')
  const newCalls = world.calls.slice(callsAfterFirst)
  assert.deepEqual(newCalls.map((call) => call.kind), ['fill', 'verify'], '必须有新的生成与复核调用')
  assert.equal(newCalls.every((call) => call.code === LOBBY.code), true)
  assert.equal(world.fillInputs.length, 2, 'fill 实际收到了第二次房间输入')

  const newRecord = JSON.parse(await readFile(recordFile(world.projectDir, LOBBY.code), 'utf8'))
  assert.notEqual(newRecord.artifactRelPath, oldRecord.artifactRelPath, '必须写出新的构建目录')
  assert.equal(newRecord.verification.passed, true)
  assert.equal(newRecord.verification.totalFails, 0)
  assert.equal(newRecord.verification.checks, 43)
  assert.equal(newRecord.needsReview, true)
  assert.deepEqual(newRecord.warnings, forced.items[0].warnings)
  assert.equal(existsSync(forced.items[0].filePath), true)

  const states = await world.states([LOBBY.code])
  assert.equal(states[0].state, 'current')
  assert.equal(states[0].needsReview, true)
  assert.deepEqual(states[0].warnings, forced.items[0].warnings)
  const exported = await world.service.exportRoomSheets({
    jobId: forced.jobId,
    destinationDirectory: path.join(world.root, '强制重生成导出'),
  })
  assert.equal(exported.files[0].needsReview, true)
  assert.deepEqual(exported.files[0].warnings, forced.items[0].warnings)
})

test('重新生成仍警告则保持待核对，只有新结果无警告时才转绿（状态/任务/导出一致）', async (t) => {
  const clean = makeCleanRoom(LOBBY)
  const world = await makeWorld(t, { rooms: [clean] })
  world.behavior.set(clean.code, { fill: 'warn-stdout' })
  const warned = await world.runJob([clean.code])
  assert.equal(warned.status, 'completed')
  assert.equal(warned.items[0].status, 'succeeded')
  assert.equal(warned.items[0].needsReview, true)
  assert.equal(warned.items[0].warnings.length, 1)
  assert.equal(warned.items[0].warnings[0].code, ROOM_SHEET_WARNING_CODES.freshEnthalpyRecomputed)
  assert.equal(warned.items[0].warnings[0].source, 'generator')
  assert.match(warned.items[0].warnings[0].message, /生成器/)
  let state = (await world.states([clean.code]))[0]
  assert.equal(state.state, 'current')
  assert.equal(state.needsReview, true)
  assert.deepEqual(state.warnings, warned.items[0].warnings)
  const exportedWarned = await world.service.exportRoomSheets({
    jobId: warned.jobId,
    destinationDirectory: path.join(world.root, '警告导出'),
  })
  assert.equal(exportedWarned.files[0].needsReview, true)
  assert.equal(exportedWarned.files[0].warnings.length, 1)
  const recordWarned = JSON.parse(await readFile(recordFile(world.projectDir, clean.code), 'utf8'))
  assert.equal(recordWarned.needsReview, true)
  assert.equal(recordWarned.warnings.length, 1)

  // 生成器仍打印同一告警：工具确实重跑，但“用户点了重新生成”不能清掉警告。
  const callsBefore = world.calls.length
  const stillWarned = await world.runJob([clean.code], { regenerate: true })
  assert.equal(stillWarned.items[0].status, 'succeeded')
  assert.equal(stillWarned.items[0].needsReview, true)
  assert.equal(stillWarned.items[0].warnings.length, 1)
  assert.equal(stillWarned.items[0].warnings[0].code, ROOM_SHEET_WARNING_CODES.freshEnthalpyRecomputed)
  assert.deepEqual(world.calls.slice(callsBefore).map((call) => call.kind), ['fill', 'verify'])
  state = (await world.states([clean.code]))[0]
  assert.equal(state.needsReview, true)
  assert.deepEqual(state.warnings, stillWarned.items[0].warnings)

  // 生成器本轮输出不再含告警：只有这时才允许转绿。
  world.behavior.delete(clean.code)
  const fixed = await world.runJob([clean.code], { regenerate: true })
  assert.equal(fixed.status, 'completed')
  assert.equal(fixed.items[0].status, 'succeeded')
  assert.equal(fixed.items[0].needsReview, false)
  assert.deepEqual(fixed.items[0].warnings, [])
  const recordFixed = JSON.parse(await readFile(recordFile(world.projectDir, clean.code), 'utf8'))
  assert.equal(recordFixed.needsReview, false)
  assert.deepEqual(recordFixed.warnings, [])
  state = (await world.states([clean.code]))[0]
  assert.equal(state.state, 'current')
  assert.equal(state.needsReview, false)
  assert.deepEqual(state.warnings, [])
  const exportedFixed = await world.service.exportRoomSheets({
    jobId: fixed.jobId,
    destinationDirectory: path.join(world.root, '修复导出'),
  })
  assert.equal(exportedFixed.files[0].needsReview, false)
  assert.deepEqual(exportedFixed.files[0].warnings, [])
  // 之后的普通任务直接复用干净记录，保持无待核对。
  const callsAfterFixed = world.calls.length
  const reusedClean = await world.runJob([clean.code])
  assert.equal(world.calls.length, callsAfterFixed)
  assert.equal(reusedClean.items[0].needsReview, false)
  assert.equal(reusedClean.items[0].filePath, fixed.items[0].filePath)
})

test('重新生成失败如实失败且不损坏原记录：fill/verify 失败保留旧记录与原文件', async (t) => {
  const world = await makeWorld(t, { rooms: [LOBBY] })
  const first = await world.runJob([LOBBY.code])
  assert.equal(first.items[0].status, 'succeeded')
  assert.equal(first.items[0].needsReview, true)
  const recordPath = recordFile(world.projectDir, LOBBY.code)
  const recordBeforeText = await readFile(recordPath, 'utf8')
  const recordBefore = JSON.parse(recordBeforeText)
  const artifactBefore = await readFile(first.items[0].filePath)
  const registeredPathsAfterFirst = new Set(world.registered.map((entry) => entry.path))

  // fill 失败：如实 failed，不写新记录，旧记录/旧文件原样可读。
  world.behavior.set(LOBBY.code, { fill: 'fail' })
  const fillFailed = await world.runJob([LOBBY.code], { regenerate: true })
  assert.equal(fillFailed.status, 'failed')
  assert.equal(fillFailed.items[0].status, 'failed')
  assert.match(fillFailed.items[0].message, /模拟生成器错误/)
  assert.equal(fillFailed.items[0].filePath, undefined)
  assert.equal(fillFailed.items[0].warnings, undefined)
  assert.equal(fillFailed.items[0].needsReview, undefined)
  assert.equal(await readFile(recordPath, 'utf8'), recordBeforeText)
  assert.deepEqual(await readFile(first.items[0].filePath), artifactBefore)
  // 读取旧 current 记录时允许再次登记同一个旧文件；失败的生成绝不能登记任何新路径。
  assert.ok(
    world.registered.every((entry) => registeredPathsAfterFirst.has(entry.path)),
    '失败的生成不应登记新文件',
  )
  const afterFillFailure = (await world.states([LOBBY.code]))[0]
  assert.equal(afterFillFailure.state, 'current')
  assert.equal(afterFillFailure.filePath, first.items[0].filePath)
  assert.equal(afterFillFailure.needsReview, true)
  assert.deepEqual(afterFillFailure.warnings, first.items[0].warnings)

  // verify 失败：fill 已产出暂存文件，但校验未通过 → 仍不得替换记录或旧产物。
  world.behavior.set(LOBBY.code, { verify: 'fail-exit' })
  const verifyFailed = await world.runJob([LOBBY.code], { regenerate: true })
  assert.equal(verifyFailed.status, 'failed')
  assert.equal(verifyFailed.items[0].status, 'failed')
  assert.match(verifyFailed.items[0].message, /复核|不合格|失败/)
  assert.equal(verifyFailed.items[0].filePath, undefined)
  assert.equal(verifyFailed.items[0].warnings, undefined)
  assert.equal(verifyFailed.items[0].needsReview, undefined)
  assert.equal(await readFile(recordPath, 'utf8'), recordBeforeText)
  assert.deepEqual(await readFile(first.items[0].filePath), artifactBefore)
  const afterVerifyFailure = (await world.states([LOBBY.code]))[0]
  assert.equal(afterVerifyFailure.state, 'current')
  assert.equal(afterVerifyFailure.needsReview, true)
  assert.equal(afterVerifyFailure.filePath, first.items[0].filePath)
  assert.deepEqual(afterVerifyFailure.warnings, first.items[0].warnings)
  assert.ok(
    world.registered.every((entry) => registeredPathsAfterFirst.has(entry.path)),
    '失败的重生成不应登记新文件',
  )

  // 失败后普通任务仍能读取并复用旧记录（一次失败不能丢记录）。
  world.behavior.delete(LOBBY.code)
  const reused = await world.runJob([LOBBY.code])
  assert.equal(reused.status, 'completed')
  assert.equal(reused.items[0].status, 'succeeded')
  assert.equal(reused.items[0].filePath, first.items[0].filePath)
  assert.equal(reused.items[0].needsReview, true)
  assert.deepEqual(reused.items[0].warnings, first.items[0].warnings)

  // 再次强制重生成成功：新记录校验通过后才替换旧记录。
  const forced = await world.runJob([LOBBY.code], { regenerate: true })
  assert.equal(forced.status, 'completed')
  assert.equal(forced.items[0].status, 'succeeded')
  assert.notEqual(forced.items[0].filePath, first.items[0].filePath)
  const recordAfter = JSON.parse(await readFile(recordPath, 'utf8'))
  assert.notEqual(recordAfter.artifactRelPath, recordBefore.artifactRelPath)
  assert.equal(recordAfter.verification.passed, true)
  assert.equal(recordAfter.needsReview, true)
})
