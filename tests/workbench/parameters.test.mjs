import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ENCLOSURE_ADAPTER, HEAT_ADAPTER, TIME_SLOTS } from '../../dist/workbench/esm/core/parameters/schema.js'
import { createParameterService, PARAMETER_HANDOFF_SEGMENTS } from '../../dist/workbench/esm/core/parameters/service.js'
import { openMainWorkbook } from '../../dist/workbench/esm/core/parameters/ooxml.js'

const TEMPLATE_DIR = process.env.NTFHJS_PARAMETER_TEMPLATES || path.join(os.homedir(), '.dsh', 'ntfhjs', '模板')
const TEMPLATE = { enclosure: '围护结构参数录入表_v7.xlsx', heat: '室内热源参数表_v18.xlsx' }
const hasTemplates = (await Promise.all(Object.values(TEMPLATE).map((name) => fsp.access(path.join(TEMPLATE_DIR, name)).then(() => true, () => false)))).every(Boolean)

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const errorReason = (reason) => (error) => error?.code === 'INVALID_INPUT' && error?.details?.reason === reason && error?.name === 'WorkbenchError'
const encValues = {
  A: 'ENC-01', C: 24, D: 3, F: 26, G: 50, H: 20, I: 40, J: 0.45, K: 2.5, L: 0.38, M: 0.35,
  N: 1.2, O: 3, P: 2.5, Q: 1.5, R: 0.5, S: 0.5, T: 5, U: -5, V: -20, W: -5, X: 0, AA: '一道门', AB: 1,
  AC: 1, AD: 2.1, AE: 2,
}

test('围护 v7 / 热源 v18 适配器固定行列、只读公式、选项与基础校验', () => {
  assert.equal(ENCLOSURE_ADAPTER.fields.length, 32)
  assert.equal(ENCLOSURE_ADAPTER.fields[0].column, 'A')
  assert.equal(ENCLOSURE_ADAPTER.fields.at(-1).column, 'AF')
  assert.deepEqual(ENCLOSURE_ADAPTER.computedColumns, ['E', 'AF'])
  assert.deepEqual([ENCLOSURE_ADAPTER.firstRow, ENCLOSURE_ADAPTER.lastRow], [5, 44])
  assert.equal(ENCLOSURE_ADAPTER.normalize('C', ' 24.5 '), 24.5)
  assert.equal(ENCLOSURE_ADAPTER.normalize('A', '  ENC-01  '), 'ENC-01')
  assert.equal(ENCLOSURE_ADAPTER.normalize('B', '   '), null)
  assert.throws(() => ENCLOSURE_ADAPTER.normalize('E', 99), /只读自动列/)
  assert.throws(() => ENCLOSURE_ADAPTER.normalize('AA', '不存在的外门'), /可选范围/)
  assert.throws(() => ENCLOSURE_ADAPTER.normalize('C', 'abc'), /有效数字/)

  assert.equal(HEAT_ADAPTER.fields.length, 34)
  assert.equal(HEAT_ADAPTER.fields[0].column, 'A')
  assert.equal(HEAT_ADAPTER.fields.at(-1).column, 'AH')
  assert.deepEqual(HEAT_ADAPTER.computedColumns, ['G', 'I', 'J', 'K', 'L', 'M'])
  assert.deepEqual([HEAT_ADAPTER.firstRow, HEAT_ADAPTER.lastRow], [6, 50])
  assert.throws(() => HEAT_ADAPTER.normalize('I', 61), /自动列/)
  assert.throws(() => HEAT_ADAPTER.normalize('D', '无此功能'), /可选范围/)
  assert.deepEqual(HEAT_ADAPTER.optionsFor('D', { C: '公共建筑' }), ['办公室', '客房', '大堂（四季厅）', '其他（公共）'])

  const emptyEnclosure = [{ ...structuredClone(encValues), rowNumber: 5, id: 'enclosure:5', active: false }]
  assert.equal(ENCLOSURE_ADAPTER.validate(emptyEnclosure).some((item) => item.code === 'NO_ACTIVE_ROOM'), true)
  const invalid = { ...encValues, S: 3.1, L: 1.4, G: 120 }
  const issues = ENCLOSURE_ADAPTER.validate([{ id: 'enclosure:5', rowNumber: 5, active: true, values: invalid }])
  // v7 的 S 数据验证只提示、不阻止录入；越界是复核提醒而不是自创硬阈值。
  assert.equal(issues.find((item) => item.code === 'RANGE_S')?.severity, 'warning')
  assert.equal(issues.find((item) => item.code === 'SHGC_RANGE')?.severity, 'warning')
  assert.equal(issues.find((item) => item.code === 'HUMIDITY_RANGE')?.severity, 'warning')
  assert.equal(ENCLOSURE_ADAPTER.validate([{ id: 'enclosure:5', rowNumber: 5, active: true, values: encValues }]).filter((item) => item.severity === 'error').length, 0)

  const office = { A: 'H-01', C: '公共建筑', D: '办公室', E: TIME_SLOTS[3], H: '极轻' }
  const hotIssues = HEAT_ADAPTER.validate([{ id: 'heat:6', rowNumber: 6, active: true, values: office }])
  assert.equal(hotIssues.filter((item) => item.severity === 'error').length, 0)
  const suggestions = HEAT_ADAPTER.suggestionsFor({ id: 'heat:6', rowNumber: 6, active: true, values: office })
  assert.ok(suggestions.length >= 3)
  assert.ok(suggestions.every((item) => item.requiresConfirmation === true && item.reason.length > 0))
  assert.ok(!suggestions.some((item) => ['I', 'J', 'K', 'L', 'M'].includes(item.fieldKey)))
})

async function environment(kinds = ['enclosure', 'heat']) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ntfhjs-params-'))
  const projectId = 'param-project'
  const projectDir = path.join(root, '工程')
  const stateRoot = path.join(root, '状态')
  const handoffDir = path.join(projectDir, ...PARAMETER_HANDOFF_SEGMENTS)
  await fsp.mkdir(handoffDir, { recursive: true })
  await fsp.mkdir(stateRoot, { recursive: true })
  for (const kind of kinds) await fsp.copyFile(path.join(TEMPLATE_DIR, TEMPLATE[kind]), path.join(handoffDir, TEMPLATE[kind]))
  const service = createParameterService({
    getProject: async (id) => {
      assert.equal(id, projectId)
      return { id, directory: projectDir }
    },
    getScope: async () => {
      const directory = path.join(stateRoot, encodeURIComponent(projectId))
      return {
        directory,
        filePath: (name) => path.join(directory, name),
        readJson: async (name) => {
          try { return JSON.parse(await fsp.readFile(path.join(directory, name), 'utf8')) }
          catch (error) { if (error?.code === 'ENOENT') return undefined; throw error }
        },
        writeJson: async (name, value) => {
          await fsp.mkdir(directory, { recursive: true })
          const target = path.join(directory, name)
          const temp = `${target}.${process.pid}.${Math.random().toString(16).slice(2)}.tmp`
          await fsp.writeFile(temp, JSON.stringify(value))
          await fsp.rename(temp, target)
        },
      }
    },
    now: () => new Date('2026-12-28T01:30:00.000Z'),
  })
  const handoff = (kind) => path.join(handoffDir, TEMPLATE[kind])
  return { root, projectId, projectDir, stateRoot, service, handoff }
}

test('真实模板：预览→导入→草稿隔离→原子发布→保真→恢复模板值→冲突与外部改动', { skip: !hasTemplates && `未找到真实模板目录 ${TEMPLATE_DIR}` }, async (t) => {
  const env = await environment(['enclosure'])
  t.after(() => fsp.rm(env.root, { recursive: true, force: true }))
  const sourceBefore = await fsp.readFile(env.handoff('enclosure'))
  const original = openMainWorkbook(sourceBefore)

  const forms = await env.service.getParameterForms(env.projectId)
  assert.equal(forms.items.length, 2)
  assert.equal(forms.items.find((item) => item.kind === 'enclosure').state, 'ready_to_import')
  assert.equal(forms.items.find((item) => item.kind === 'heat').state, 'waiting_source')
  const preview = await env.service.getParameterForm(env.projectId, 'enclosure')
  assert.equal(preview.canImport, true)
  assert.equal(preview.rows.length, 0, '导入前不读取未确认的预填内容')
  assert.equal((await env.service.getParameterForm(env.projectId, 'heat')).state, 'waiting_source')

  let detail = await env.service.importParameterWorkbook(env.projectId, 'enclosure')
  assert.equal(detail.state, 'ready')
  assert.equal(detail.canEdit, true)
  assert.equal(detail.rows.length, 40)
  assert.equal(detail.errors, 0)
  assert.equal(detail.rows[0].values.A, '1F-01')
  assert.equal(detail.rows[0].values.C, 360)
  assert.equal(detail.rows[0].values.E, null, '旧公式缓存不能充当新体积')
  assert.equal(detail.rows[0].values.AF, null)
  assert.ok(detail.rows[0].readonlyFields.includes('E') && detail.rows[0].readonlyFields.includes('AF'))
  assert.equal(detail.rows[1].active, false)
  await assert.rejects(env.service.importParameterWorkbook(env.projectId, 'enclosure'), errorReason('ALREADY_IMPORTED'))
  await assert.rejects(env.service.saveParameterDraft(env.projectId, 'enclosure', { revision: 0, changes: [{ roomId: 'enclosure:5', fieldKey: 'E', value: 99 }] }), /只读自动列/)
  await assert.rejects(env.service.saveParameterDraft(env.projectId, 'enclosure', { revision: 0, changes: [{ roomId: 'enclosure:4', fieldKey: 'A', value: 'X' }] }), /有效行/)
  await assert.rejects(env.service.saveParameterDraft(env.projectId, 'enclosure', { revision: 0, changes: [{ roomId: 'enclosure:5', fieldKey: 'ZZ', value: 'X' }] }), /未知参数字段/)

  detail = await env.service.saveParameterDraft(env.projectId, 'enclosure', { revision: 0, changes: [{ roomId: 'enclosure:5', fieldKey: 'C', value: 420 }] })
  assert.equal(detail.state, 'draft')
  assert.equal(detail.isDirty, true)
  assert.equal(detail.draftRevision, 1)
  assert.equal(detail.rows[0].values.C, 420)
  assert.equal(detail.rows[0].values.E, null)
  assert.deepEqual(await fsp.readFile(env.handoff('enclosure')), sourceBefore, '保存草稿不得改写交接文件')
  await assert.rejects(env.service.saveParameterDraft(env.projectId, 'enclosure', { revision: 0, changes: [{ roomId: 'enclosure:5', fieldKey: 'C', value: 430 }] }), errorReason('REVISION_CONFLICT'))
  assert.equal((await env.service.getParameterForm(env.projectId, 'enclosure')).state, 'conflict')
  await assert.rejects(env.service.publishParameterForm(env.projectId, 'enclosure', { revision: 1 }), errorReason('CONFLICT'))
  detail = await env.service.discardParameterDraft(env.projectId, 'enclosure')
  assert.equal(detail.state, 'ready')
  assert.equal(detail.conflict, false)
  assert.equal(detail.isDirty, false)
  assert.equal(detail.rows[0].values.C, 360)

  detail = await env.service.saveParameterDraft(env.projectId, 'enclosure', { revision: 2, changes: [{ roomId: 'enclosure:5', fieldKey: 'C', value: 420 }] })
  assert.equal(detail.draftRevision, 3)
  detail = await env.service.publishParameterForm(env.projectId, 'enclosure', { revision: 3 })
  assert.equal(detail.state, 'published')
  assert.equal(detail.publishedAt, '2026-12-28T01:30:00.000Z')
  assert.equal(detail.publishedOverrides, undefined, '内部草稿存储不泄露到公共响应')
  assert.equal(detail.isDirty, false)
  const publishedBytes = await fsp.readFile(env.handoff('enclosure'))
  assert.notDeepEqual(publishedBytes, sourceBefore)
  const published = openMainWorkbook(publishedBytes)
  assert.equal(published.cells.get('C5').value, 420)
  assert.equal(published.cells.get('E5').formula, original.cells.get('E5').formula)
  assert.equal(published.cells.get('E5').value, null)
  assert.equal(published.cells.get('AF5').formula, original.cells.get('AF5').formula)
  assert.equal(published.cells.get('AF5').value, null)
  assert.match(published.zip.read('xl/workbook.xml').toString('utf8'), /fullCalcOnLoad="1"/)
  assert.deepEqual(published.zip.read('xl/worksheets/sheet2.xml'), original.zip.read('xl/worksheets/sheet2.xml'))
  assert.deepEqual(published.zip.read('xl/styles.xml'), original.zip.read('xl/styles.xml'))
  assert.match(published.cells.get('C5').raw, /<c[^>]*\br="C5"[^>]*>/)

  // 回归：已发布 C=420，再改回模板原值 360，草稿必须真正覆盖回 360。
  detail = await env.service.saveParameterDraft(env.projectId, 'enclosure', { revision: 4, changes: [{ roomId: 'enclosure:5', fieldKey: 'C', value: '360' }] })
  assert.equal(detail.state, 'draft')
  assert.equal(detail.rows[0].values.C, 360)
  assert.equal(detail.isDirty, true)
  assert.deepEqual(await fsp.readFile(env.handoff('enclosure')), publishedBytes, '草稿回退亦不得提前改写交接文件')
  detail = await env.service.publishParameterForm(env.projectId, 'enclosure', { revision: 5 })
  assert.equal(detail.state, 'published')
  assert.equal(detail.rows[0].values.C, 360)
  assert.equal(openMainWorkbook(await fsp.readFile(env.handoff('enclosure'))).cells.get('C5').value, 360)

  // 发布前校验：把面积改坏为负，校验错误应阻止写回。
  detail = await env.service.saveParameterDraft(env.projectId, 'enclosure', { revision: 6, changes: [{ roomId: 'enclosure:5', fieldKey: 'C', value: -1 }] })
  assert.ok(detail.errors > 0)
  const goodBytes = await fsp.readFile(env.handoff('enclosure'))
  await assert.rejects(env.service.publishParameterForm(env.projectId, 'enclosure', { revision: 7 }), errorReason('VALIDATION_FAILED'))
  assert.deepEqual(await fsp.readFile(env.handoff('enclosure')), goodBytes, '校验失败不得破坏已发布工作簿')
  detail = await env.service.saveParameterDraft(env.projectId, 'enclosure', { revision: 7, changes: [{ roomId: 'enclosure:5', fieldKey: 'C', value: 360 }] })
  assert.equal(detail.errors, 0)

  // 外部修改交接文件：不覆盖对方成果，进入 external_changed，并允许显式重新导入新文件。
  const external = await fsp.readFile(env.handoff('enclosure'))
  await fsp.writeFile(env.handoff('enclosure'), external)
  await fsp.appendFile(env.handoff('enclosure'), Buffer.from([0]))
  detail = await env.service.getParameterForm(env.projectId, 'enclosure')
  assert.equal(detail.state, 'external_changed')
  assert.equal(detail.sourceChanged, true)
  assert.equal(detail.canPublish, false)
  await assert.rejects(env.service.publishParameterForm(env.projectId, 'enclosure', { revision: 8 }), errorReason('EXTERNAL_CHANGED'))
  await fsp.copyFile(path.join(TEMPLATE_DIR, TEMPLATE.enclosure), env.handoff('enclosure'))
  detail = await env.service.importParameterWorkbook(env.projectId, 'enclosure')
  assert.equal(detail.state, 'ready')
  assert.equal(detail.isDirty, false)
  assert.equal(detail.rows[0].values.C, 360)

  // 交接文件缺失：明确停住，不静默重建；恢复后刷新即可继续。
  await fsp.rename(env.handoff('enclosure'), path.join(env.root, 'moved.xlsx'))
  detail = await env.service.getParameterForm(env.projectId, 'enclosure')
  assert.equal(detail.state, 'missing_source')
  await fsp.rename(path.join(env.root, 'moved.xlsx'), env.handoff('enclosure'))
  detail = await env.service.getParameterForm(env.projectId, 'enclosure')
  assert.equal(detail.state, 'ready')
})

test('真实热源模板：导入为空→草稿校验和建议不落盘→人数例外/改回功能清理→发布读回', { skip: !hasTemplates && `未找到真实模板目录 ${TEMPLATE_DIR}` }, async (t) => {
  const env = await environment(['heat'])
  t.after(() => fsp.rm(env.root, { recursive: true, force: true }))
  const originalBytes = await fsp.readFile(env.handoff('heat'))
  const original = openMainWorkbook(originalBytes)
  let detail = await env.service.importParameterWorkbook(env.projectId, 'heat')
  assert.equal(detail.state, 'ready')
  assert.equal(detail.rows.length, 45)
  assert.equal(detail.errors >= 1, true)
  assert.ok(detail.issues.some((item) => item.code === 'NO_ACTIVE_ROOM'))
  assert.equal(detail.issues.some((item) => item.severity === 'warning'), false)
  assert.ok(detail.rows[0].readonlyFields.includes('I'))
  assert.equal(detail.rows[0].values.G, null)
  assert.equal(detail.rows[0].options.D.length, 0)

  const changes = [
    { roomId: 'heat:6', fieldKey: 'A', value: 'H-01' },
    { roomId: 'heat:6', fieldKey: 'C', value: '公共建筑' },
    { roomId: 'heat:6', fieldKey: 'D', value: '办公室' },
    { roomId: 'heat:6', fieldKey: 'E', value: TIME_SLOTS[3] },
    { roomId: 'heat:6', fieldKey: 'H', value: '极轻' },
  ]
  detail = await env.service.saveParameterDraft(env.projectId, 'heat', { revision: 0, changes })
  assert.equal(detail.state, 'draft')
  assert.equal(detail.errors, 0)
  assert.equal(detail.rows[0].active, true)
  assert.equal(detail.rows[0].values.G, null)
  assert.equal(detail.rows[0].values.I, null, '只显示公式来源，不把旧缓存当结果')
  assert.equal(detail.rows[0].options.D.includes('办公室'), true)
  assert.ok(detail.rows[0].suggestions.some((item) => item.fieldKey === 'H' && item.requiresConfirmation))
  assert.deepEqual(await fsp.readFile(env.handoff('heat')), originalBytes, '推荐值不得静默确认或写入')
  await assert.rejects(env.service.saveParameterDraft(env.projectId, 'heat', { revision: 1, changes: [{ roomId: 'heat:6', fieldKey: 'G', value: 2 }] }), /只有房间功能/)
  await assert.rejects(env.service.saveParameterDraft(env.projectId, 'heat', { revision: 1, changes: [{ roomId: 'heat:6', fieldKey: 'I', value: 60 }] }), /自动列/)

  // 把 C/D 配错，发布应被校验拒绝。
  detail = await env.service.saveParameterDraft(env.projectId, 'heat', { revision: 1, changes: [{ roomId: 'heat:6', fieldKey: 'D', value: '病房' }] })
  assert.ok(detail.issues.some((item) => item.code === 'ROOM_FUNCTION_MISMATCH'))
  await assert.rejects(env.service.publishParameterForm(env.projectId, 'heat', { revision: 2 }), errorReason('VALIDATION_FAILED'))
  assert.deepEqual(await fsp.readFile(env.handoff('heat')), originalBytes)
  detail = await env.service.saveParameterDraft(env.projectId, 'heat', { revision: 2, changes: [{ roomId: 'heat:6', fieldKey: 'D', value: '客房' }, { roomId: 'heat:6', fieldKey: 'H', value: '极轻' }] })
  assert.ok(detail.issues.some((item) => item.code === 'HEADCOUNT_REQUIRED'))
  assert.equal(detail.rows[0].values.G, null)
  detail = await env.service.saveParameterDraft(env.projectId, 'heat', { revision: 3, changes: [{ roomId: 'heat:6', fieldKey: 'G', value: 3 }] })
  assert.equal(detail.rows[0].values.G, 3)
  assert.equal(detail.errors, 0)
  detail = await env.service.publishParameterForm(env.projectId, 'heat', { revision: 4 })
  assert.equal(detail.state, 'published')
  assert.equal(detail.rows[0].values.G, 3)
  const publishedBytes = await fsp.readFile(env.handoff('heat'))
  assert.notDeepEqual(publishedBytes, originalBytes)
  const published = openMainWorkbook(publishedBytes)
  assert.equal(published.cells.get('A6').value, 'H-01')
  assert.equal(published.cells.get('D6').value, '客房')
  assert.equal(published.cells.get('G6').value, 3)
  const publishedG = published.zip.read('xl/worksheets/sheet1.xml').toString('utf8').match(/<c[^>]*\br="G6"[^>]*>[\s\S]*?<\/c>|<c[^>]*\br="G6"[^>]*\/>/)?.[0] ?? ''
  assert.equal(/<f(?:\s|>)/.test(publishedG), false, '客房 G 列允许直接填人数，发布后不再带原公式')
  for (const key of ['I', 'J', 'K', 'L', 'M']) {
    assert.equal(published.cells.get(`${key}6`).formula, original.cells.get(`${key}6`).formula)
    assert.equal(published.cells.get(`${key}6`).value, null)
  }
  assert.equal(published.cells.get('AG6').value, 17.4)
  assert.equal(published.cells.get('AH6').value, 12)
  assert.deepEqual(published.zip.read('xl/worksheets/sheet2.xml'), original.zip.read('xl/worksheets/sheet2.xml'))
  assert.match(published.zip.read('xl/workbook.xml').toString('utf8'), /fullCalcOnLoad="1"/)

  // 已发布 G=3 后改成非计数功能，必须清掉人数覆盖；中途改回时必须要求重新填人数。
  detail = await env.service.saveParameterDraft(env.projectId, 'heat', { revision: 5, changes: [{ roomId: 'heat:6', fieldKey: 'D', value: '办公室' }] })
  assert.equal(detail.rows[0].values.G, null)
  assert.equal(detail.rows[0].readonlyFields.includes('G'), true)
  assert.equal(detail.errors, 0)
  detail = await env.service.saveParameterDraft(env.projectId, 'heat', { revision: 6, changes: [{ roomId: 'heat:6', fieldKey: 'D', value: '客房' }] })
  assert.equal(detail.rows[0].values.G, null)
  assert.ok(detail.issues.some((item) => item.code === 'HEADCOUNT_REQUIRED'), '取消未发布的功能回归不得复活旧人数')
  detail = await env.service.saveParameterDraft(env.projectId, 'heat', { revision: 7, changes: [{ roomId: 'heat:6', fieldKey: 'D', value: '办公室' }] })
  assert.equal(detail.errors, 0)
  detail = await env.service.publishParameterForm(env.projectId, 'heat', { revision: 8 })
  assert.equal(detail.state, 'published')
  const restored = openMainWorkbook(await fsp.readFile(env.handoff('heat')))
  assert.equal(restored.cells.get('D6').value, '办公室')
  const gXml = restored.zip.read('xl/worksheets/sheet1.xml').toString('utf8').match(/<c[^>]*\br="G6"[^>]*>[\s\S]*?<\/c>|<c[^>]*\br="G6"[^>]*\/>/)?.[0] ?? ''
  assert.match(gXml, /<f[ >]/, '改回非计数功能后 G 恢复原模板自动公式')
  assert.ok(restored.cells.get('I6').formula)
})

test('重新导入已发布的热源工作簿：合法人数常量可识别，不把它误判成损坏模板', { skip: !hasTemplates && `未找到真实模板目录 ${TEMPLATE_DIR}` }, async (t) => {
  const env = await environment(['heat'])
  t.after(() => fsp.rm(env.root, { recursive: true, force: true }))
  await env.service.importParameterWorkbook(env.projectId, 'heat')
  const detail = await env.service.saveParameterDraft(env.projectId, 'heat', {
    revision: 0,
    changes: [
      { roomId: 'heat:6', fieldKey: 'A', value: '客房-01' },
      { roomId: 'heat:6', fieldKey: 'C', value: '公共建筑' },
      { roomId: 'heat:6', fieldKey: 'D', value: '客房' },
      { roomId: 'heat:6', fieldKey: 'E', value: TIME_SLOTS.at(-1) },
      { roomId: 'heat:6', fieldKey: 'H', value: '极轻' },
      { roomId: 'heat:6', fieldKey: 'G', value: 2 },
    ],
  })
  assert.equal(detail.errors, 0)
  await env.service.publishParameterForm(env.projectId, 'heat', { revision: 1 })
  const bytes = await fsp.readFile(env.handoff('heat'))
  // 模拟换机/清空应用状态后只剩交接包：重新导入已发布文件也必须能识别合法人数常量。
  const stateDir = path.join(env.stateRoot, env.projectId)
  await fsp.rm(stateDir, { recursive: true, force: true })
  const form = await env.service.getParameterForm(env.projectId, 'heat')
  assert.equal(form.state, 'ready_to_import')
  assert.equal(form.canEdit, false)
  const again = await env.service.importParameterWorkbook(env.projectId, 'heat')
  assert.equal(again.state, 'ready')
  assert.equal(again.rows[0].values.D, '客房')
  assert.equal(again.rows[0].values.G, 2)
  assert.equal(again.errors, 0)
  assert.deepEqual(await fsp.readFile(env.handoff('heat')), bytes)
})

test('隔离与输入防护：无效模板、非法 kind、未导入及不同工程互不串写', async (t) => {
  const env = await environment(['enclosure'])
  t.after(() => fsp.rm(env.root, { recursive: true, force: true }))
  await assert.rejects(env.service.getParameterForm(env.projectId, 'all'), /参数录入表类型/)
  await assert.rejects(env.service.saveParameterDraft(env.projectId, 'enclosure', { revision: 0, changes: [] }), errorReason('NOT_IMPORTED'))
  await assert.rejects(env.service.publishParameterForm(env.projectId, 'enclosure', { revision: 0 }), errorReason('NOT_IMPORTED'))
  await fsp.writeFile(env.handoff('enclosure'), '这不是 xlsx 文件')
  await assert.rejects(env.service.importParameterWorkbook(env.projectId, 'enclosure'), errorReason('INVALID_TEMPLATE'))
  let detail = await env.service.getParameterForm(env.projectId, 'enclosure')
  assert.equal(detail.state, 'invalid_template')
  assert.equal(detail.rows.length, 0)
  assert.equal(await fsp.readFile(env.handoff('enclosure'), 'utf8'), '这不是 xlsx 文件', '无效模板不被写回或替换')
  // 换成真实模板但破坏一条公式，仍应拒绝导入。
  if (hasTemplates) {
    const good = openMainWorkbook(await fsp.readFile(path.join(TEMPLATE_DIR, TEMPLATE.enclosure)))
    const broken = good.zip.rebuild(new Map([['xl/worksheets/sheet1.xml', Buffer.from(good.worksheetXml.replace(/\$C5\*\$D5/, '$C5+$D5'), 'utf8')]]))
    await fsp.writeFile(env.handoff('enclosure'), broken)
    await assert.rejects(env.service.importParameterWorkbook(env.projectId, 'enclosure'), /模板公式蓝图不完整/)
  }
  await assert.rejects(env.service.saveParameterDraft(env.projectId, 'enclosure', { revision: 0, changes: [] }), errorReason('NOT_IMPORTED'))
})

test('不同工程同文件名状态/工作副本互不影响，真实模板可独立导入', { skip: !hasTemplates && `未找到真实模板目录 ${TEMPLATE_DIR}` }, async (t) => {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), 'ntfhjs-params-multi-'))
  t.after(() => fsp.rm(root, { recursive: true, force: true }))
  const stateRoot = path.join(root, '状态')
  const projects = new Map()
  for (const [id, area] of [['p-a', 111], ['p-b', 222]]) {
    const directory = path.join(root, id)
    const handoffDir = path.join(directory, ...PARAMETER_HANDOFF_SEGMENTS)
    await fsp.mkdir(handoffDir, { recursive: true })
    await fsp.copyFile(path.join(TEMPLATE_DIR, TEMPLATE.enclosure), path.join(handoffDir, TEMPLATE.enclosure))
    projects.set(id, directory)
  }
  const service = createParameterService({
    getProject: async (id) => ({ id, directory: projects.get(id) }),
    getScope: async (id) => {
      const directory = path.join(stateRoot, id)
      return {
        directory,
        filePath: (name) => path.join(directory, name),
        readJson: async (name) => {
          try { return JSON.parse(await fsp.readFile(path.join(directory, name), 'utf8')) } catch (error) { if (error?.code === 'ENOENT') return undefined; throw error }
        },
        writeJson: async (name, value) => { await fsp.mkdir(directory, { recursive: true }); await fsp.writeFile(path.join(directory, name), JSON.stringify(value)) },
      }
    },
  })
  for (const [id, area] of [['p-a', 111], ['p-b', 222]]) {
    await service.importParameterWorkbook(id, 'enclosure')
    await service.saveParameterDraft(id, 'enclosure', { revision: 0, changes: [{ roomId: 'enclosure:6', fieldKey: 'A', value: `ROOM-${id}` }, { roomId: 'enclosure:6', fieldKey: 'C', value: area }, { roomId: 'enclosure:6', fieldKey: 'D', value: 3 }, { roomId: 'enclosure:6', fieldKey: 'J', value: 1.5 }, { roomId: 'enclosure:6', fieldKey: 'K', value: 3 }, { roomId: 'enclosure:6', fieldKey: 'L', value: 0.4 }, { roomId: 'enclosure:6', fieldKey: 'M', value: 0.5 }, { roomId: 'enclosure:6', fieldKey: 'N', value: 1 }, { roomId: 'enclosure:6', fieldKey: 'O', value: 2 }, { roomId: 'enclosure:6', fieldKey: 'P', value: 2 }, { roomId: 'enclosure:6', fieldKey: 'Q', value: 1 }, { roomId: 'enclosure:6', fieldKey: 'R', value: 0.5 }, { roomId: 'enclosure:6', fieldKey: 'AA', value: '无外门' }] })
    const published = await service.publishParameterForm(id, 'enclosure', { revision: 1 })
    assert.equal(published.rows[1].values.A, `ROOM-${id}`)
    assert.equal(published.rows[1].values.C, area)
  }
  for (const [id, area] of [['p-a', 111], ['p-b', 222]]) {
    const round = openMainWorkbook(await fsp.readFile(path.join(projects.get(id), ...PARAMETER_HANDOFF_SEGMENTS, TEMPLATE.enclosure)))
    const row = openMainWorkbook(await fsp.readFile(path.join(projects.get(id), ...PARAMETER_HANDOFF_SEGMENTS, TEMPLATE.enclosure)))
    assert.equal(row.cells.get('C6').value, area)
    assert.equal(round.cells.get('A6').value, `ROOM-${id}`)
  }
})
