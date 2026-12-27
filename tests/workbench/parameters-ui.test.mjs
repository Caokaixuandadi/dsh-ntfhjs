/**
 * 参数录入表的界面闭环测试。
 * 使用真实 dist 组件 + 内存模拟 API，不连接真实项目目录。
 * 覆盖：fresh 热源表从空白行开始录入、C→D 联动后 G 条件只读解除、保存发布、
 *       draft 自动保存后重新挂载恢复，以及草稿基线不混入发布值。
 */
import './06-test-setup.mjs'
import test, { afterEach } from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'

const esm = '../../dist/workbench/esm'
const { ParameterWorkbench } = await import(`${esm}/ui/parameters/index.js`)
const { createMockWorkbenchApi, MOCK_PROJECT_IDS } = await import(`${esm}/mock/index.js`)

afterEach(() => {
  cleanup()
  document.body.innerHTML = ''
})

function renderWorkbench(api) {
  return render(createElement(ParameterWorkbench, { api, projectId: MOCK_PROJECT_IDS.ready }))
}

function editor(kind) {
  const node = document.querySelector(`[data-parameter-editor="${kind}"]`)
  assert.ok(node, `missing ${kind} editor`)
  return node
}

async function saveNow() {
  const button = screen.getByRole('button', { name: '立即保存草稿' })
  await waitFor(() => assert.equal(button.disabled, false, '保存按钮应可点'))
  fireEvent.click(button)
  await waitFor(() => assert.equal(button.disabled, true, '保存应完成并回到干净状态'))
}

test('fresh 热源表可从空白模板行录入，客房才放开 G 人数并成功发布', { timeout: 20000 }, async () => {
  const api = createMockWorkbenchApi()
  renderWorkbench(api)
  const heatCard = await waitFor(() => {
    const node = document.querySelector('[data-parameter-source="heat"]')
    assert.ok(node)
    return node
  })
  // 未导入之前没有假数据编辑区。
  assert.equal(document.querySelector('[data-parameter-editor="heat"]'), null)
  fireEvent.click(within(heatCard).getByRole('button', { name: /确认导入并编辑/ }))

  const heat = await waitFor(() => editor('heat'))
  assert.ok(heat.textContent.includes('室内热源参数录入表'))
  assert.ok(heat.textContent.includes('尚无已启用的参数行'))

  // v18 初始没有任何活动行；界面必须列出第 6 行等空白模板行供选择。
  const blank = await waitFor(() => {
    const node = document.querySelector('[data-blank-row="true"]')
    assert.ok(node)
    return node
  })
  assert.ok(blank.parentElement?.textContent.includes('第 6 行'))
  // 因选中第一条可见空白行，右侧应出现可编辑字段。
  await waitFor(() => assert.ok(document.getElementById('ntfp-heat-6-A')))
  const blanksBeforeStart = editor('heat').querySelectorAll('[data-blank-row="true"]').length
  // 空白行没有热源类型，G 自动保持只读。
  assert.equal(document.getElementById('ntfp-heat-6-G')?.getAttribute('aria-readonly'), 'true')

  // 先填 A 并用显式保存启动该空白行。
  fireEvent.change(document.getElementById('ntfp-heat-6-A'), { target: { value: '客房H01' } })
  await saveNow()
  await waitFor(() => assert.equal(editor('heat').querySelectorAll('[data-blank-row="true"]').length, blanksBeforeStart - 1))

  // 选 C 公共建筑→保存后 D 才应有选项。
  fireEvent.change(document.getElementById('ntfp-heat-6-C'), { target: { value: '公共建筑' } })
  await saveNow()
  await waitFor(() => {
    const d = document.getElementById('ntfp-heat-6-D')
    assert.equal(d.tagName, 'SELECT')
    assert.equal(d.disabled, false)
    assert.ok(d.textContent.includes('客房'))
  })
  fireEvent.change(document.getElementById('ntfp-heat-6-D'), { target: { value: '客房' } })
  await saveNow()

  // 条件只读：客房行 G 应变成 type=number 的输入框。
  await waitFor(() => {
    const g = document.getElementById('ntfp-heat-6-G')
    assert.equal(g.tagName, 'INPUT')
    assert.equal(g.type, 'number')
    assert.equal(g.disabled, false)
  })
  const e = document.getElementById('ntfp-heat-6-E')
  const h = document.getElementById('ntfp-heat-6-H')
  assert.equal(e.tagName, 'SELECT')
  assert.equal(h.tagName, 'SELECT')
  fireEvent.change(document.getElementById('ntfp-heat-6-G'), { target: { value: '2' } })
  fireEvent.change(e, { target: { value: e.options[1].value } })
  fireEvent.change(h, { target: { value: h.options[1].value } })
  await saveNow()
  assert.equal(document.getElementById('ntfp-heat-6-G').value, '2')
  const beforePublish = await api.getParameterForm(MOCK_PROJECT_IDS.ready, 'heat')
  assert.equal(beforePublish.errors, 0)
  assert.ok(editor('heat').textContent.includes('0 项错误'))

  fireEvent.click(screen.getByRole('button', { name: '保存并发布' }))
  await waitFor(() => assert.equal(editor('heat').dataset.parameterState, 'published'), { timeout: 5000 })
  assert.ok(editor('heat').textContent.includes('已发布到项目交接工作簿'))

  const detail = await api.getParameterForm(MOCK_PROJECT_IDS.ready, 'heat')
  const row = detail.rows.find((item) => item.id === 'heat:6')
  assert.ok(row?.active)
  assert.equal(row.values.G, 2)
  assert.equal(row.values.C, '公共建筑')
  assert.equal(row.values.D, '客房')
  const summary = await api.getParameterForms(MOCK_PROJECT_IDS.ready)
  const state = summary.items.find((item) => item.kind === 'heat')
  assert.equal(state.state, 'published')
  assert.equal(state.handoffPath, '工作台记录/输入/室内热源参数表_v18.xlsx')
  assert.equal(state.errors, 0)
  assert.equal(detail.errors, 0)
})

test('草稿自动保存后重新挂载可恢复；discard 回最近发布基线而非未保存草稿', { timeout: 20000 }, async () => {
  const api = createMockWorkbenchApi()
  renderWorkbench(api)
  const card = await waitFor(() => {
    const node = document.querySelector('[data-parameter-source="enclosure"]')
    assert.ok(node)
    return node
  })
  fireEvent.click(within(card).getByRole('button', { name: /确认导入并编辑/ }))
  await waitFor(() => editor('enclosure'))
  // v7 的默认模板没有活动房间；先选择第 5 行空白模板行再录入，不能依赖预置假数据。
  assert.ok(editor('enclosure').textContent.includes('尚无已启用的参数行'))
  fireEvent.click(within(editor('enclosure')).getByRole('button', { name: /第 5 行（空白）/ }))
  const b = await waitFor(() => {
    const node = document.getElementById('ntfp-enclosure-5-B')
    assert.ok(node)
    return node
  })
  assert.equal(b.tagName, 'INPUT')
  assert.equal(b.disabled, false)
  fireEvent.change(b, { target: { value: '现场二次核对' } })
  // 不点保存，等 600ms 防抖自动保存。
  await waitFor(() => assert.equal(editor('enclosure').dataset.parameterState, 'draft'), { timeout: 4000 })
  const savedBeforeReload = await api.getParameterForm(MOCK_PROJECT_IDS.ready, 'enclosure')
  assert.equal(savedBeforeReload.rows.find((item) => item.id === 'enclosure:5').values.B, '现场二次核对')
  await waitFor(() => assert.ok(editor('enclosure').textContent.includes('草稿'), { timeout: 3000 }))

  // 模拟刷新：完整卸载后用同一后端（api 的内存状态）重新挂载。
  cleanup()
  document.body.innerHTML = ''
  renderWorkbench(api)
  const cardAfter = await waitFor(() => {
    const node = document.querySelector('[data-parameter-source="enclosure"]')
    assert.ok(node)
    return node
  })
  await waitFor(() => assert.ok(cardAfter.textContent.includes('草稿')))
  const reopen = within(cardAfter).queryByRole('button', { name: '打开编辑' })
  assert.ok(reopen, '草稿应提供重新打开入口')
  fireEvent.click(reopen)
  await waitFor(() => editor('enclosure'))
  await waitFor(() => assert.equal(document.getElementById('ntfp-enclosure-5-B').value, '现场二次核对'))

  // 再来一个未保存草稿 B 并显式丢弃，恢复应是空草稿中的自动保存内容（草稿是唯一落盘内容）。
  fireEvent.change(document.getElementById('ntfp-enclosure-5-B'), { target: { value: '丢弃测试' } })
  await saveNow()
  const discard = screen.getByRole('button', { name: '放弃草稿' })
  fireEvent.click(discard)
  // 破坏性操作需要二次确认，不能点击一次就误丢用户草稿。
  fireEvent.click(screen.getByRole('button', { name: '再次点击确认放弃草稿' }))
  await waitFor(() => assert.equal(editor('enclosure').dataset.parameterState, 'ready'))
  const afterDiscard = await api.getParameterForm(MOCK_PROJECT_IDS.ready, 'enclosure')
  assert.notEqual(afterDiscard.rows.find((item) => item.id === 'enclosure:5').values.B, '丢弃测试')
})
