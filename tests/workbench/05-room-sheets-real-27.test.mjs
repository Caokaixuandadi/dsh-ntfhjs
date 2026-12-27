/**
 * 05 按房间出计算书 —— 真实已装 room-load-detail 1.7.1 的 27 间全量复跑。
 *
 * 夹具 tests/workbench/fixtures/05/rooms-27.json 是用户工程 03_负荷/rooms2.json 的
 * 只读快照（去 BOM 后逐对象原样保存，未补 use_hours / height / orient，未改 n0、twn）。
 * 本测试只在系统临时目录里建工程副本，不读也不写用户工程，不修改已装技能。
 *
 * 断言的是【分析结论】而非“新值就是设计结果”：
 *   - 27/27 生成成功，05 记录里的 verify_detail 公式复核 passed、totalFails=0；
 *   - 每间记录都带 warnings 且 needsReview=true（含灯罩 n0、净高、朝向、t_w 口径等）；
 *   - 导出件与侧车再经 verify_detail.py 对整目录独立复核 total_fails=0；
 *   - 原始 rooms2.json 在已装 1.7.1 下的合计用于防回归（不是旧汇总的金标准）。
 *
 * 机器上没有这套工具链时自动 skip（并给出原因），不视为失败。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ROOM_SHEET_WARNING_CODES,
  createRoomSheetsService,
  readRecord,
  resolveRoomSheetToolchain,
  stagingDirectory,
} from '../../dist/workbench/esm/core/sheets/index.js'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const FIXTURES = path.join(HERE, 'fixtures', '05')
const ROOMS = JSON.parse((await readFile(path.join(FIXTURES, 'rooms-27.json'), 'utf8')).replace(/^\uFEFF/, ''))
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

test('真实 27 间全量复跑：27/27 生成成功、公式复核通过、警告可见、合计防回归', { skip }, async (t) => {
  // 夹具本身就是原始 rooms2.json 的 27 间快照：先确认前提，避免夹具被谁悄悄“修正”后测试失去意义。
  assert.equal(ROOMS.length, 27)
  const ids = ROOMS.map((room) => room.code)
  assert.equal(new Set(ids).size, 27, '27 个房间编号应互不重复')
  for (const raw of ROOMS) {
    assert.equal(raw.use_hours, undefined, `${raw.code} 原始输入不应有 use_hours`)
    assert.equal(raw.height, undefined, `${raw.code} 原始输入不应有 height`)
    assert.equal(raw.winter?.height, undefined, `${raw.code} 原始输入不应有 winter.height`)
    assert.equal(raw.light?.scheme, 3, `${raw.code} 原始输入照明做法为 scheme=3`)
    assert.equal(raw.light?.n0, 0.8, `${raw.code} 原始输入 n0=0.8`)
    assert.equal(raw.winter?.twn, -7.6, `${raw.code} 原始输入 twn=-7.6`)
    assert.ok((raw.envelope?.wall ?? []).every((wall) => wall.orient === undefined), `${raw.code} 原始外墙不应有 orient`)
  }

  const root = await mkdtemp(path.join(os.tmpdir(), 'ntfhjs-05-real27-'))
  const projectDir = path.join(root, '北京五层办公临时副本')
  await mkdir(path.join(projectDir, '03_负荷'), { recursive: true })
  await writeFile(path.join(projectDir, '03_负荷', 'rooms.json'), JSON.stringify(ROOMS, null, 2), 'utf8')
  const project = { id: 'p-real-27', name: '真实 27 间全量复跑（临时副本）', directory: projectDir, createdAt: AT, updatedAt: AT }
  const fingerprint = 'fp-real-27'
  const summary = {
    status: 'ready',
    table: {
      columns: [],
      rows: ROOMS.map((room) => ({ roomId: room.code, label: room.name, values: {} })),
      totals: null,
      fingerprint,
      source: { file: path.join(root, '04_交付', '负荷汇总.xlsx'), modifiedAt: AT },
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

  const before = await service.getRoomSheetStates(project.id, ids, fingerprint)
  assert.deepEqual(
    before.map((state) => state.state),
    Array(27).fill('needs_generation'),
  )

  const { jobId } = await service.startRoomSheets({ projectId: project.id, roomIds: ids, summaryFingerprint: fingerprint })
  await service.waitForIdle()
  const job = await service.getRoomSheetJob(jobId)
  assert.equal(job.status, 'completed', `真实生成失败：${JSON.stringify(job.items.filter((item) => item.status !== 'succeeded').map((item) => [item.roomId, item.status, item.message]))}`)
  assert.equal(job.items.length, 27)
  const byId = new Map(job.items.map((item) => [item.roomId, item]))
  for (const id of ids) assert.ok(byId.has(id), `任务结果缺房间 ${id}`)

  // 每间都必须带的口径告警：原始输入六类中与城市无关的 5 类逐间命中；朝向每间输入都缺 → 05 前置检查必报。
  const commonCodes = [
    ROOM_SHEET_WARNING_CODES.useHoursMissing,
    ROOM_SHEET_WARNING_CODES.legacyHourlyFieldsIgnored,
    ROOM_SHEET_WARNING_CODES.lightingN0Mismatch,
    ROOM_SHEET_WARNING_CODES.roomHeightMissing,
    ROOM_SHEET_WARNING_CODES.wallOrientationInferred,
    ROOM_SHEET_WARNING_CODES.winterTwnCaliber,
  ]

  const records = []
  const sidecars = []
  let succeeded = 0
  let verifiedPassed = 0
  let reviewFlagged = 0
  let warningTotal = 0
  const warningCountByCode = {}
  const roomsWithTwnWarning = []
  const roomsWithOrientationGeneratorEvidence = []
  for (const id of ids) {
    const item = byId.get(id)
    assert.equal(item.status, 'succeeded', `${id} 生成失败：${item.message}`)
    succeeded += 1
    assert.ok(item.filePath && path.basename(item.filePath) === `房间负荷计算明细_${id}.xlsx`)
    assert.equal(existsSync(item.filePath), true, `${id} 计算书文件不存在`)
    assert.equal(item.needsReview, true, `${id} 原始输入带未确认口径，不能被标成无保留通过`)
    assert.ok(item.warnings.length >= commonCodes.length, `${id} warnings 过少`)

    const record = (await readRecord(projectDir, id)).record
    assert.equal(record.roomCode, id)
    assert.equal(record.verification.passed, true, `${id} verify passed 应为 true`)
    assert.equal(record.verification.exitCode, 0, `${id} verify 退出码`)
    assert.equal(record.verification.totalFails, 0, `${id} verify totalFails 应为 0（警告不算公式失败）`)
    assert.ok(record.verification.checks >= 43, `${id} 复核项数应 ≥ 43，实际 ${record.verification.checks}`)
    verifiedPassed += 1
    assert.equal(record.artifactBytes, (await readFile(item.filePath)).length)
    assert.equal(record.needsReview, true)
    assert.deepEqual(record.warnings, item.warnings, `${id} 记录与 job 通道的 warnings 应一致`)
    assert.deepEqual(item.warnings, job.items.find((entry) => entry.roomId === id).warnings)
    if (record.needsReview) reviewFlagged += 1
    const codes = record.warnings.map((warning) => warning.code)
    for (const code of commonCodes) {
      assert.ok(codes.includes(code), `${id} 记录缺 ${code}，实际 ${codes.join(', ')}`)
    }
    for (const warning of record.warnings) {
      warningTotal += 1
      warningCountByCode[warning.code] = (warningCountByCode[warning.code] ?? 0) + 1
      assert.ok(['input', 'generator'].includes(warning.source), `${id} ${warning.code} source 非法`)
      assert.ok(warning.message.length > 20, `${id} ${warning.code} 说明不可为空`)
      assert.ok(typeof warning.evidence === 'string' && warning.evidence.length > 0, `${id} ${warning.code} 应带证据`)
    }
    const twn = record.warnings.find((warning) => warning.code === ROOM_SHEET_WARNING_CODES.winterTwnCaliber)
    assert.match(twn.message, /-9\.9/, `${id} 应写出北京冬季空调室外计算温度 -9.9℃`)
    assert.match(twn.message, /-7\.6/, `${id} 应写出输入值 -7.6℃`)
    assert.match(twn.message, /偏低/, `${id} 输入 -7.6 高于空调温度 -9.9 → 冬季负荷应偏低`)
    roomsWithTwnWarning.push(id)
    const orientation = record.warnings.find((warning) => warning.code === ROOM_SHEET_WARNING_CODES.wallOrientationInferred)
    assert.equal(orientation.source, 'input', `${id} 外墙未写朝向应由 05 前置检查给出，不能因生成器没打印就漏报`)
    if (String(orientation.evidence).includes('生成器原文：')) roomsWithOrientationGeneratorEvidence.push(id)

    records.push(record)
    const sidecar = JSON.parse(
      (await readFile(path.join(projectDir, ...record.sidecarRelPath.split('/')), 'utf8')).replace(/^\uFEFF/, ''),
    )
    sidecars.push(sidecar)
  }
  assert.equal(succeeded, 27)
  assert.equal(verifiedPassed, 27)
  assert.equal(reviewFlagged, 27)
  assert.equal(roomsWithTwnWarning.length, 27)
  assert.equal(records.length, 27)
  assert.ok(
    roomsWithOrientationGeneratorEvidence.length >= 1,
    '至少有一间的生成器 stdout 传出“外墙没有写朝向”原文（并合并进 05 的告警证据）',
  )
  assert.ok(warningCountByCode[ROOM_SHEET_WARNING_CODES.roomHeightMissing] === 27, '净高缺失应由 05 逐间报出（生成器原文合并后仍计一条）')
  assert.ok(warningCountByCode[ROOM_SHEET_WARNING_CODES.lightingN0Mismatch] === 27)
  assert.ok(warningCountByCode[ROOM_SHEET_WARNING_CODES.winterTwnCaliber] === 27)
  assert.ok(warningTotal >= 27 * commonCodes.length, `27 间应有足量告警，实际合计 ${warningTotal} 条`)
  assert.deepEqual(await readdir(stagingDirectory(projectDir)), [], '暂存目录应在成功后清空')

  // —— 防回归合计：原始 rooms2.json 在已装 1.7.1 下的复算值（不是已确认设计结果，旧汇总是旧生成器）——
  // 夏季：27 间峰值合计 ≈ 507493 W（旧汇总 494939 W，+2.54%）；冬季：合计 ≈ 142420 W（旧 90131 W，+58.0%）。
  const peakSum = sidecars.reduce((sum, sidecar) => sum + sidecar.results.peak, 0)
  const winterSum = sidecars.reduce((sum, sidecar) => sum + sidecar.winter.total, 0)
  assertClose(peakSum, 507493, 2, '27 间夏季峰值合计 (W)')
  assertClose(winterSum, 142420, 2, '27 间冬季热负荷合计 (W)')
  // 逐间数值保持 1.7.1 口径：1F-01、2F-05 与两间真实测试的基准一致。
  assertClose(sidecars[ids.indexOf('1F-01')].results.peak, 41912.611, 0.01, '1F-01 夏季峰值')
  assertClose(sidecars[ids.indexOf('1F-01')].winter.total, 20801.713, 0.01, '1F-01 冬季热负荷')
  assertClose(sidecars[ids.indexOf('2F-05')].results.peak, 14295.640, 0.01, '2F-05 夏季峰值')
  assertClose(sidecars[ids.indexOf('2F-05')].winter.total, 2951.508, 0.01, '2F-05 冬季热负荷')
  for (const sidecar of sidecars) {
    assert.equal(sidecar.meta.use_hours, null, '原始 27 间均未写 use_hours')
    assert.equal(sidecar.meta.interior_coeff_working_hours, 24, '原始 27 间实际均按 24 h 全开')
    assert.deepEqual(sidecar.meta.folded_hours, [])
  }

  // 状态通道：27/27 current，且仍带 needsReview / warnings。
  const after = await service.getRoomSheetStates(project.id, ids, fingerprint)
  assert.deepEqual(
    after.map((state) => state.state),
    Array(27).fill('current'),
  )
  for (const state of after) {
    assert.equal(state.needsReview, true, `${state.roomId} current 状态也应提示需复核`)
    assert.ok(state.warnings.length >= commonCodes.length)
    assert.equal(state.filePath, byId.get(state.roomId).filePath)
  }

  // 导出 27 间 → 目录里只有 27 个 xlsx；导出条目带 warnings / needsReview。
  const exportDir = path.join(root, '导出-27间')
  const exported = await service.exportRoomSheets({ jobId, destinationDirectory: exportDir })
  assert.equal(exported.files.length, 27)
  const exportNames = (await readdir(exportDir)).sort()
  assert.equal(exportNames.length, 27)
  assert.deepEqual(exportNames, ids.map((id) => `房间负荷计算明细_${id}.xlsx`).sort())
  for (const file of exported.files) {
    assert.equal(file.needsReview, true)
    assert.ok(file.warnings.length >= commonCodes.length)
    assert.ok(existsSync(file.filePath))
  }
  assert.ok(registered.some((entry) => entry.path === exported.files[0].filePath), '导出件应登记为工程交付文件')

  // 独立复核：导出件 + 各自内部侧车副本放进临时检查目录，整目录跑一次真实 verify_detail.py。
  const checkDir = path.join(root, '独立复核-27间')
  await mkdir(checkDir, { recursive: true })
  for (const [index, file] of exported.files.entries()) {
    await copyFile(file.filePath, path.join(checkDir, path.basename(file.filePath)))
    const sidecarSource = path.join(projectDir, ...records[index].sidecarRelPath.split('/'))
    const stem = path.basename(file.filePath).replace(/\.xlsx$/i, '')
    await copyFile(sidecarSource, path.join(checkDir, `${stem}.verify.json`))
  }
  const reportPath = path.join(root, 'verify-report-27.json')
  const verify = spawnSync(
    resolution.toolchain.python,
    [resolution.toolchain.verifyScript, '--dir', checkDir, '--json', reportPath, '--quiet'],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    },
  )
  assert.equal(verify.status, 0, `verify_detail.py 复核 27 间失败：${verify.stderr || verify.stdout}`)
  const report = JSON.parse((await readFile(reportPath, 'utf8')).replace(/^\uFEFF/, ''))
  assert.equal(report.total_fails, 0, JSON.stringify(report).slice(0, 500))
  assert.equal(report.files.length, 27, `应复核 27 间，实际 ${report.files.length}`)
  assert.deepEqual(
    report.files.map((file) => file.code).sort(),
    [...ids].sort(),
  )
  for (const file of report.files) {
    assert.equal(file.fails?.length ?? 0, 0, `${file.code} 独立复核不应有失败项`)
    assert.ok(file.checks >= 43, `${file.code} 独立复核项数`)
  }

  // 模拟重启：新实例只靠磁盘记录恢复 27/27 current，且 warnings / needsReview 仍在。
  service.dispose()
  service = createRoomSheetsService(deps)
  const restarted = await service.getRoomSheetStates(project.id, ids, fingerprint)
  assert.deepEqual(
    restarted.map((state) => state.state),
    Array(27).fill('current'),
  )
  for (const state of restarted) {
    assert.equal(state.needsReview, true)
    assert.ok(state.warnings.length >= commonCodes.length)
  }
  await assert.rejects(service.getRoomSheetJob(jobId), (error) => error?.code === 'JOB_NOT_FOUND')
})
