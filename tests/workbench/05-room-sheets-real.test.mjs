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
  createRoomSheetsService,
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
  }
  assert.deepEqual(await readdir(stagingDirectory(projectDir)), [], '暂存目录应在成功后清空')

  // 真实产出的两间房是本机已装技能 1.7.1 的结果：记录下峰值供人工对照样例的旧汇总。
  const records = []
  for (const item of job.items) records.push((await readRecord(projectDir, item.roomId)).record)
  assert.deepEqual(records.map((record) => record.roomCode), ['1F-01', '2F-05'])

  const after = await service.getRoomSheetStates(project.id, ids, fingerprint)
  assert.deepEqual(
    after.map((state) => state.state),
    ['current', 'current'],
  )
  assert.deepEqual(
    after.map((state) => state.filePath),
    job.items.map((item) => item.filePath),
  )

  // 导出到全新目录，再用真实 verify_detail.py 独立复核导出件。
  const exportDir = path.join(root, '导出-复核')
  const exported = await service.exportRoomSheets({ jobId, destinationDirectory: exportDir })
  assert.equal(exported.files.length, 2)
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
  await assert.rejects(service.getRoomSheetJob(jobId), (error) => error?.code === 'JOB_NOT_FOUND')
})
