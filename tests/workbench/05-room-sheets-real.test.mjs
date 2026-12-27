/**
 * 05 按房间出计算书 —— 真实工具链端到端测试。
 *
 * 与 05-room-sheets.test.mjs（替身执行器，永远运行）不同，本文件直接调用本机
 * 已装 room-load-detail 技能的 fill_room_detail.py / verify_detail.py 以及真实
 * Python，用两间真实房间（1F-01 大堂、2F-05 办公B）走完：
 *   fill → 生成器侧车 → verify_detail 复核 → current → 导出 → verify_detail 独立复核。
 * 机器上没有这套工具链时自动 skip（并给出原因），不视为失败。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ROOM_SHEET_WARNING_CODES,
  createRoomSheetsService,
  lookupCityWinterTemps,
  readRecord,
  resolveRoomSheetToolchain,
  stagingDirectory,
} from '../../dist/workbench/esm/core/sheets/index.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const FIXTURES = path.join(HERE, 'fixtures', '05')
const ROOMS = JSON.parse(await readFile(path.join(FIXTURES, 'rooms-real.json'), 'utf8'))
const AT = '2026-12-27T00:00:00.000Z'

const resolution = await resolveRoomSheetToolchain()
const skip = resolution.ok ? false : `本机缺少真实计算书工具链：${resolution.reason}`

function assertClose(actual, expected, tolerance, label) {
  assert.equal(typeof actual, 'number', `${label} 应为数值，实际：${actual}`)
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${label}：期望 ${expected} ± ${tolerance}，实际 ${actual}（差 ${actual - expected}）`,
  )
}

/** 读回记录指向的内部侧车（含已装 1.7.1 的 results / meta / winter）。 */
async function readSidecars(projectDir, records) {
  return Promise.all(
    records.map(async (record) =>
      JSON.parse(
        (await readFile(path.join(projectDir, ...record.sidecarRelPath.split('/')), 'utf8')).replace(/^\uFEFF/, ''),
      ),
    ),
  )
}

/**
 * 用真实已装技能走一遍 05 全流程（临时工程 + 临时副本），返回 job、记录与侧车。
 * rooms 必须是调用方给的临时副本；本函数不读也不写用户的真实工程。
 */
async function runRealGeneration(t, rooms, tag) {
  const root = await mkdtemp(path.join(os.tmpdir(), `ntfhjs-05-real-${tag}-`))
  const projectDir = path.join(root, '工程副本')
  await mkdir(path.join(projectDir, '03_负荷'), { recursive: true })
  await writeFile(path.join(projectDir, '03_负荷', 'rooms.json'), JSON.stringify(rooms, null, 2), 'utf8')
  const project = { id: `p-real-${tag}`, name: `真实链路-${tag}`, directory: projectDir, createdAt: AT, updatedAt: AT }
  const fingerprint = `fp-real-${tag}`
  const summary = {
    status: 'ready',
    table: {
      columns: [],
      rows: rooms.map((room) => ({ roomId: room.code, label: room.name, values: {} })),
      totals: null,
      fingerprint,
      source: { file: path.join(root, '负荷汇总.xlsx'), modifiedAt: AT },
    },
  }
  const deps = {
    getProject: async (id) => {
      if (id !== project.id) throw new Error('PROJECT_NOT_FOUND')
      return project
    },
    getSummary: async () => summary,
    registerFile: () => {},
  }
  let service = createRoomSheetsService(deps)
  t.after(async () => {
    try {
      service.dispose()
      await service.waitForIdle()
    } catch {
      // 清理阶段忽略
    }
    await rm(root, { recursive: true, force: true })
  })
  const ids = rooms.map((room) => room.code)
  const { jobId } = await service.startRoomSheets({ projectId: project.id, roomIds: ids, summaryFingerprint: fingerprint })
  await service.waitForIdle()
  const job = await service.getRoomSheetJob(jobId)
  const records = []
  for (const item of job.items) records.push((await readRecord(projectDir, item.roomId)).record)
  const sidecars = job.items.every((item) => item.status === 'succeeded') ? await readSidecars(projectDir, records) : []
  return { root, projectDir, job, records, sidecars }
}

test('真实链路：fill_room_detail → verify_detail → current → 导出 → verify_detail 独立复核', { skip }, async (t) => {
  const root = await mkdtemp(path.join(os.tmpdir(), 'ntfhjs-05-real-'))
  const projectDir = path.join(root, '北京五层办公测试工程')
  await mkdir(path.join(projectDir, '03_负荷'), { recursive: true })
  await writeFile(path.join(projectDir, '03_负荷', 'rooms.json'), JSON.stringify(ROOMS, null, 2), 'utf8')

  const project = { id: 'p-real-05', name: '工作台真实链路测试', directory: projectDir, createdAt: AT, updatedAt: AT }
  const fingerprint = 'fp-real-1'
  const summary = {
    status: 'ready',
    table: {
      columns: [],
      rows: ROOMS.map((room) => ({ roomId: room.code, label: room.name, values: {} })),
      totals: null,
      fingerprint,
      source: { file: path.join(root, '负荷汇总.xlsx'), modifiedAt: AT },
    },
  }
  const registered = []
  const deps = {
    getProject: async (id) => {
      if (id !== project.id) throw new Error('PROJECT_NOT_FOUND')
      return project
    },
    getSummary: async () => summary,
    registerFile: (entry) => {
      registered.push(entry)
    },
  }
  let service = createRoomSheetsService(deps)
  t.after(async () => {
    try {
      service.dispose()
      await service.waitForIdle()
    } catch {
      // 清理阶段忽略
    }
    await rm(root, { recursive: true, force: true })
  })

  const ids = ROOMS.map((room) => room.code)
  const before = await service.getRoomSheetStates(project.id, ids, fingerprint)
  assert.deepEqual(
    before.map((state) => state.state),
    ['needs_generation', 'needs_generation'],
  )

  const { jobId } = await service.startRoomSheets({ projectId: project.id, roomIds: ids, summaryFingerprint: fingerprint })
  await service.waitForIdle()
  const job = await service.getRoomSheetJob(jobId)
  assert.equal(job.status, 'completed', `真实生成失败：${JSON.stringify(job.items)}`)
  assert.equal(job.items.length, 2)

  for (const item of job.items) {
    assert.equal(item.status, 'succeeded', item.message)
    assert.ok(item.filePath && existsSync(item.filePath))
    assert.equal(path.basename(item.filePath), `房间负荷计算明细_${item.roomId}.xlsx`)
    const record = (await readRecord(projectDir, item.roomId)).record
    assert.equal(record.verification.passed, true)
    assert.equal(record.verification.exitCode, 0)
    assert.equal(record.verification.totalFails, 0)
    assert.ok(record.verification.checks > 0)
    assert.equal(record.artifactBytes, (await readFile(item.filePath)).length)
    assert.equal(item.needsReview, true, '原始 rooms 输入带未确认假设，不能标为无保留通过')
    assert.deepEqual(item.warnings, record.warnings, 'job 通道与记录的 warnings 应一致')
    assert.ok(item.warnings.length >= 6, `原始 1F-01/2F-05 至少命中六类口径风险，实际 ${item.warnings.length} 条`)
  }
  assert.deepEqual(await readdir(stagingDirectory(projectDir)), [], '暂存目录应在成功后清空')

  // 真实产出的两间房是本机已装技能 1.7.1 的结果：记录下峰值供人工对照样例的旧汇总。
  const records = []
  for (const item of job.items) records.push((await readRecord(projectDir, item.roomId)).record)
  assert.deepEqual(records.map((record) => record.roomCode), ['1F-01', '2F-05'])

  // —— 数值防回归：原始 rooms2.json 两间房在已装 1.7.1 下的复算基准 ——
  // 只用于防回归，不是已确认的设计结果；样例旧汇总（1F-01 旧冷指标 69.3 W/m²）来自旧生成器。
  const sidecars = await readSidecars(projectDir, records)
  const byCode = Object.fromEntries(
    records.map((record, index) => [record.roomCode, { record, sidecar: sidecars[index] }]),
  )
  assertClose(byCode['1F-01'].sidecar.results.peak, 41912.611, 0.01, '1F-01 原始输入夏季峰值 (W)')
  assert.equal(byCode['1F-01'].sidecar.meta.peak_hour, '15:00', '1F-01 峰值时刻')
  assertClose(byCode['1F-01'].sidecar.results.index_w_m2, 116.4239, 0.001, '1F-01 原始输入冷指标 (W/m²)')
  assertClose(byCode['1F-01'].sidecar.winter.total, 20801.713, 0.01, '1F-01 原始输入冬季热负荷 (W)')
  assert.equal(byCode['1F-01'].sidecar.meta.interior_coeff_working_hours, 24, '1F-01 原始输入按 24 h 全开')
  assert.equal(byCode['1F-01'].sidecar.meta.use_hours, null, '1F-01 原始输入没有 use_hours')
  assert.deepEqual(byCode['1F-01'].sidecar.meta.folded_hours, [], '1F-01 原始输入不折叠逐时列')
  assertClose(byCode['2F-05'].sidecar.results.peak, 14295.640, 0.01, '2F-05 原始输入夏季峰值 (W)')
  assert.equal(byCode['2F-05'].sidecar.meta.peak_hour, '14:00', '2F-05 峰值时刻')
  assertClose(byCode['2F-05'].sidecar.results.index_w_m2, 158.8404, 0.001, '2F-05 原始输入冷指标 (W/m²)')
  assertClose(byCode['2F-05'].sidecar.winter.total, 2951.508, 0.01, '2F-05 原始输入冬季热负荷 (W)')
  assert.equal(byCode['2F-05'].sidecar.meta.interior_coeff_working_hours, 24, '2F-05 原始输入按 24 h 全开')
  assert.equal(byCode['2F-05'].sidecar.meta.use_hours, null)
  assert.deepEqual(byCode['2F-05'].sidecar.meta.folded_hours, [])
  // 两间原始输入的面积与冬夏指标口径未被 05 悄悄改变。
  assert.equal(byCode['1F-01'].sidecar.meta.area, 360)
  assert.equal(byCode['2F-05'].sidecar.meta.area, 90)

  // —— 口径告警：真实 1.7.1 stdout + 05 前置检查都进记录；verify 的 passed/totalFails 口径不变 ——
  const installedTemps = await lookupCityWinterTemps(resolution.toolchain.cityDatabase, '北京')
  assert.deepEqual(installedTemps, { acTempC: -9.9, heatingTempC: -7.6 })
  const requiredCodes = [
    ROOM_SHEET_WARNING_CODES.useHoursMissing,
    ROOM_SHEET_WARNING_CODES.legacyHourlyFieldsIgnored,
    ROOM_SHEET_WARNING_CODES.lightingN0Mismatch,
    ROOM_SHEET_WARNING_CODES.roomHeightMissing,
    ROOM_SHEET_WARNING_CODES.wallOrientationInferred,
    ROOM_SHEET_WARNING_CODES.winterTwnCaliber,
  ]
  for (const record of records) {
    assert.equal(record.verification.passed, true, `${record.roomCode} 公式复核应通过`)
    assert.equal(record.verification.totalFails, 0)
    assert.ok(record.verification.checks >= 43, `每间至少 43 项通过，实际 ${record.verification.checks}`)
    assert.equal(record.needsReview, true, `${record.roomCode} 带警告记录不得标为无保留通过`)
    const codes = record.warnings.map((warning) => warning.code)
    for (const code of requiredCodes) {
      assert.ok(codes.includes(code), `${record.roomCode} 记录缺 ${code}，实际 ${codes.join(', ')}`)
    }
    for (const warning of record.warnings) {
      assert.ok(warning.message.length > 20, `${warning.code} 应写给调用方看的说明`)
      assert.ok(typeof warning.evidence === 'string' && warning.evidence.length > 0, `${warning.code} 应带证据`)
      assert.ok(['input', 'generator'].includes(warning.source), `${warning.code} source=${warning.source}`)
    }
    const height = record.warnings.find((warning) => warning.code === ROOM_SHEET_WARNING_CODES.roomHeightMissing)
    assert.equal(height.source, 'input', '前置检查已能给出净高告警，保留其更完整的说明')
    assert.match(height.evidence, /生成器原文：/, '真实 1.7.1 的净高 stdout 原文应合并进证据')
    const twn = record.warnings.find((warning) => warning.code === ROOM_SHEET_WARNING_CODES.winterTwnCaliber)
    assert.equal(twn.source, 'input')
    assert.match(twn.message, /-9\.9/, '应写出该城市气象库的空调室外计算温度')
    assert.match(twn.message, /-7\.6/, '应写出输入值')
    assert.match(twn.message, /不会自动改成 -9\.9/)
  }
  // 05 与测试都没有改写夹具中的原始输入（未补 use_hours/height/orient，n0 仍 0.8，twn 仍 -7.6）。
  for (const raw of ROOMS) {
    assert.equal(raw.use_hours, undefined)
    assert.equal(raw.height, undefined)
    assert.equal(raw.light.n0, 0.8)
    assert.equal(raw.winter.twn, -7.6)
    assert.equal(raw.envelope.wall[0].orient, undefined)
  }

  const after = await service.getRoomSheetStates(project.id, ids, fingerprint)
  assert.deepEqual(
    after.map((state) => state.state),
    ['current', 'current'],
  )
  assert.deepEqual(
    after.map((state) => state.filePath),
    job.items.map((item) => item.filePath),
  )
  for (const state of after) {
    assert.equal(state.needsReview, true, 'current 状态也要带口径是否需复核')
    assert.ok(state.warnings.length >= 6, '状态通道应带回同一批 warnings')
  }

  // 导出到全新目录，再用真实 verify_detail.py 独立复核导出件。
  const exportDir = path.join(root, '导出-复核')
  const exported = await service.exportRoomSheets({ jobId, destinationDirectory: exportDir })
  assert.equal(exported.files.length, 2)
  for (const file of exported.files) {
    assert.equal(file.needsReview, true, '导出条目同样标出需复核')
    assert.ok(file.warnings.length >= 6, '导出条目带同一批 warnings')
  }
  assert.deepEqual(
    (await readdir(exportDir)).sort(),
    exported.files.map((file) => path.basename(file.filePath)).sort(),
  )

  // 导出目录按契约只放计算书 xlsx（不含复核侧车）；verify_detail.py 需要同目录侧车，
  // 所以把导出件与各自的内部侧车副本放到一个临时目录里做独立复核。
  assert.deepEqual(
    (await readdir(exportDir)).sort(),
    ['房间负荷计算明细_1F-01.xlsx', '房间负荷计算明细_2F-05.xlsx'].sort(),
  )
  const checkDir = path.join(root, '独立复核-带侧车')
  await mkdir(checkDir, { recursive: true })
  for (const [index, file] of exported.files.entries()) {
    await copyFile(file.filePath, path.join(checkDir, path.basename(file.filePath)))
    const sidecarSource = path.join(projectDir, ...records[index].sidecarRelPath.split('/'))
    const stem = path.basename(file.filePath).replace(/\.xlsx$/i, '')
    await copyFile(sidecarSource, path.join(checkDir, `${stem}.verify.json`))
  }
  const reportPath = path.join(root, 'verify-report.json')
  const verify = spawnSync(
    resolution.toolchain.python,
    [resolution.toolchain.verifyScript, '--dir', checkDir, '--json', reportPath, '--quiet'],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    },
  )
  assert.equal(verify.status, 0, `verify_detail.py 复核导出目录失败：${verify.stderr || verify.stdout}`)
  const report = JSON.parse((await readFile(reportPath, 'utf8')).replace(/^\uFEFF/, ''))
  assert.equal(report.total_fails, 0, JSON.stringify(report).slice(0, 500))
  assert.equal(report.files.length, 2)
  assert.deepEqual(
    report.files.map((file) => file.code).sort(),
    [...ids].sort(),
  )
  assert.ok(registered.some((entry) => entry.path === exported.files[0].filePath), '导出件应登记为工程交付文件')

  // 模拟重启：新服务实例只靠磁盘记录恢复 current；旧 jobId 只存在内存中，重启后不可查。
  service.dispose()
  service = createRoomSheetsService(deps)
  const restarted = await service.getRoomSheetStates(project.id, ids, fingerprint)
  assert.deepEqual(
    restarted.map((state) => state.state),
    ['current', 'current'],
  )
  assert.deepEqual(
    restarted.map((state) => state.filePath),
    job.items.map((item) => item.filePath),
  )
  for (const state of restarted) {
    assert.equal(state.needsReview, true)
    assert.ok(state.warnings.length >= 6)
  }
  await assert.rejects(service.getRoomSheetJob(jobId), (error) => error?.code === 'JOB_NOT_FOUND')
})

test('口径候选值防回归：只在临时副本补 use_hours / 改 light.n0，05 数值随之变化且原始输入不被改写', { skip }, async (t) => {
  const originalSnapshot = JSON.stringify(ROOMS)

  // ① 只补 use_hours（1F-01 8:00–20:00；2F-05 8:00–18:00）→ 逐时列折叠、峰值下降，冬季不变。
  const withHours = JSON.parse(JSON.stringify(ROOMS))
  withHours[0].use_hours = '8:00-20:00'
  withHours[1].use_hours = '8:00-18:00'
  const a = await runRealGeneration(t, withHours, 'hours')
  assert.equal(a.job.status, 'completed', JSON.stringify(a.job.items.map((item) => [item.roomId, item.status, item.message])))
  for (const item of a.job.items) assert.equal(item.status, 'succeeded', item.message)
  const aByCode = Object.fromEntries(a.records.map((record, index) => [record.roomCode, a.sidecars[index]]))
  const aRecordByCode = Object.fromEntries(a.records.map((record) => [record.roomCode, record]))
  assertClose(aByCode['1F-01'].results.peak, 41024.880, 0.02, '1F-01 补 use_hours 8:00–20:00 后夏季峰值 (W)')
  assert.equal(aByCode['1F-01'].meta.peak_hour, '15:00')
  assert.equal(aByCode['1F-01'].meta.folded_hours.length, 12, '1F-01 8:00–20:00 应折叠 12 列')
  assertClose(aByCode['1F-01'].winter.total, 20801.713, 0.01, '1F-01 补 use_hours 后冬季热负荷应不变 (W)')
  assertClose(aByCode['2F-05'].results.peak, 14011.322, 0.02, '2F-05 补 use_hours 8:00–18:00 后夏季峰值 (W)')
  assert.equal(aByCode['2F-05'].meta.peak_hour, '14:00')
  assert.equal(aByCode['2F-05'].meta.folded_hours.length, 14, '2F-05 8:00–18:00 应折叠 14 列')
  assertClose(aByCode['2F-05'].winter.total, 2951.508, 0.01, '2F-05 补 use_hours 后冬季热负荷应不变 (W)')
  for (const record of a.records) {
    assert.equal(record.verification.passed, true)
    assert.equal(record.needsReview, true, '补了 use_hours 仍因 n0 / 净高 / 朝向 / twn 口径带警告')
    const codes = record.warnings.map((warning) => warning.code)
    assert.equal(codes.includes(ROOM_SHEET_WARNING_CODES.useHoursMissing), false, '补了 use_hours 后不应再报缺失')
    assert.ok(codes.includes(ROOM_SHEET_WARNING_CODES.legacyHourlyFieldsIgnored), '旧逐时字段仍在 JSON 中但被忽略')
    assert.ok(codes.includes(ROOM_SHEET_WARNING_CODES.lightingN0Mismatch))
    assert.ok(codes.includes(ROOM_SHEET_WARNING_CODES.winterTwnCaliber))
  }

  // ② 在临时副本上再把 light.n0 0.8 → 0.35（当前技能推荐的玻璃罩默认值）→ 照明冷负荷下降。
  const corrected = JSON.parse(JSON.stringify(withHours))
  corrected[0].light.n0 = 0.35
  corrected[1].light.n0 = 0.35
  const b = await runRealGeneration(t, corrected, 'n035')
  assert.equal(b.job.status, 'completed', JSON.stringify(b.job.items.map((item) => [item.roomId, item.status, item.message])))
  for (const item of b.job.items) assert.equal(item.status, 'succeeded', item.message)
  const bByCode = Object.fromEntries(b.records.map((record, index) => [record.roomCode, b.sidecars[index]]))
  assertClose(bByCode['1F-01'].results.peak, 38886.480, 0.05, '1F-01 补 use_hours + n0=0.35 后夏季峰值 (W)')
  assertClose(bByCode['1F-01'].results.index_w_m2, 108.0180, 0.001, '1F-01 补 use_hours + n0=0.35 后冷指标 (W/m²)')
  assertClose(bByCode['2F-05'].results.peak, 13628.192, 0.05, '2F-05 补 use_hours + n0=0.35 后夏季峰值 (W)')
  assertClose(bByCode['2F-05'].results.index_w_m2, 151.4240, 0.001, '2F-05 补 use_hours + n0=0.35 后冷指标 (W/m²)')
  assertClose(bByCode['1F-01'].winter.total, 20801.713, 0.01, '改 n0 不应影响冬季热负荷 (W)')
  assertClose(bByCode['2F-05'].winter.total, 2951.508, 0.01, '改 n0 不应影响冬季热负荷 (W)')
  const drop1 = (bByCode['1F-01'].results.peak / 41912.61139724305 - 1) * 100
  const drop2 = (bByCode['2F-05'].results.peak / 14295.640314139458 - 1) * 100
  assert.ok(Math.abs(drop1 + 7.22) < 0.01, `1F-01 较原始输入应下降 7.22%，实际 ${drop1.toFixed(3)}%`)
  assert.ok(Math.abs(drop2 + 4.67) < 0.01, `2F-05 较原始输入应下降 4.67%，实际 ${drop2.toFixed(3)}%`)
  for (const record of b.records) {
    assert.equal(record.verification.passed, true)
    assert.equal(record.needsReview, true, 'n0 改对后仍有净高 / 朝向 / twn 口径待确认')
    const codes = record.warnings.map((warning) => warning.code)
    assert.equal(codes.includes(ROOM_SHEET_WARNING_CODES.lightingN0Mismatch), false, 'n0=0.35 与当前技能推荐一致，不再报灯罩口径告警')
    assert.ok(codes.includes(ROOM_SHEET_WARNING_CODES.roomHeightMissing))
    assert.ok(codes.includes(ROOM_SHEET_WARNING_CODES.winterTwnCaliber))
  }

  // 候选修改只存在于临时副本：夹具原始房间（以及用户工程）从未被写入。
  assert.equal(JSON.stringify(ROOMS), originalSnapshot)
})
