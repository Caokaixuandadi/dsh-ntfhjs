import { WorkbenchError } from '../contracts/errors.js'
import type { WorkbenchApi } from '../contracts/api.js'
import type {
  JsonValue, ParameterField, ParameterFormDetail, ParameterFormsView, ParameterIssue,
  ParameterRow, ParameterWorkbookKind, PublishParameterFormInput, SaveParameterDraftInput,
} from '../contracts/types.js'
import { ENCLOSURE_DEFAULTS, HEAT_DEFAULTS, PARAMETER_ADAPTERS, adapterFor } from '../core/parameters/schema.js'

type ParameterMethods = Pick<WorkbenchApi,
  | 'getParameterForms' | 'getParameterForm' | 'importParameterWorkbook'
  | 'saveParameterDraft' | 'discardParameterDraft' | 'publishParameterForm'>

interface MockParameterState {
  imported: boolean
  revision: number
  values: Record<string, JsonValue | null>
  publishedValues: Record<string, JsonValue | null>
  draft: Set<string>
  published: boolean
}

/**
 * 仅用于界面/协议演示的纯内存参数表。它不读写任何 Excel，也不作为生产回退。
 * 真实模板、公式、校验与文件写回只在 Host 的 createParameterService 中实现。
 */
export function createMockParameterApi(assertProject: (projectId: string) => void): ParameterMethods {
  const states = new Map<string, MockParameterState>()
  const keyOf = (projectId: string, kind: ParameterWorkbookKind) => `${projectId}\u0000${kind}`
  const cellKey = (kind: ParameterWorkbookKind, row: number, key: string) => `${kind}:${row}:${key}`

  function stateOf(projectId: string, kind: ParameterWorkbookKind): MockParameterState {
    if (kind !== 'enclosure' && kind !== 'heat') throw new WorkbenchError('INVALID_INPUT', '参数录入表类型无效（模拟）。')
    assertProject(projectId)
    const key = keyOf(projectId, kind)
    let state = states.get(key)
    if (!state) {
      state = { imported: false, revision: 0, values: {}, publishedValues: {}, draft: new Set(), published: false }
      states.set(key, state)
    }
    return state
  }

  function buildDetail(projectId: string, kind: ParameterWorkbookKind): ParameterFormDetail {
    const adapter = adapterFor(kind)
    const state = stateOf(projectId, kind)
    const rows: ParameterRow[] = []
    const issues: ParameterIssue[] = []
    if (state.imported) {
      for (let rowNumber = adapter.firstRow; rowNumber <= adapter.lastRow; rowNumber += 1) {
        const id = `${kind}:${rowNumber}`
        const base: Record<string, JsonValue | null> = { ...(kind === 'enclosure' ? ENCLOSURE_DEFAULTS : HEAT_DEFAULTS) }
        for (const field of adapter.fields) {
          const key = cellKey(kind, rowNumber, field.key)
          if (Object.prototype.hasOwnProperty.call(state.values, key)) base[field.key] = state.values[key]
        }
        const active = adapter.isActive(base)
        const countable = kind === 'heat' && (base.D === '客房' || base.D === '病房')
        const readonlyFields = adapter.fields.filter((field) => (field.readonly && !(kind === 'heat' && field.key === 'G')) || (kind === 'heat' && field.key === 'G' && !countable)).map((field) => field.key)
        const values: Record<string, JsonValue | null> = {}
        for (const field of adapter.fields) {
          if (field.readonly && !(kind === 'heat' && field.key === 'G' && countable)) values[field.key] = null
          else values[field.key] = base[field.key] ?? null
        }
        const options: Record<string, string[]> = {}
        for (const field of adapter.fields) if (field.control === 'select') options[field.key] = adapter.optionsFor(field.key, base)
        rows.push({
          id, rowNumber, roomLabel: typeof base.A === 'string' && base.A.trim() ? base.A : `第 ${rowNumber} 行（空白）`,
          active, values: values as Record<string, JsonValue>, readonlyFields, options, references: [], suggestions: [], issues: [],
        })
      }
      const activeRows = rows.filter((row) => row.active)
      const computed = adapter.validate(activeRows.map((row) => ({ id: row.id, rowNumber: row.rowNumber, active: row.active, values: row.values, readonlyFields: row.readonlyFields })))
      issues.push(...computed)
      const labels = new Map(rows.map((row) => [row.id, row.roomLabel]))
      for (const issue of issues) {
        if (issue.roomLabel.startsWith('整张')) continue
        issue.roomLabel = issue.roomId ? labels.get(issue.roomId) ?? issue.roomLabel : issue.roomLabel
        if (issue.roomId) rows.find((row) => row.id === issue.roomId)?.issues.push(issue)
      }
    }
    const errors = issues.filter((issue) => issue.severity === 'error').length
    const warnings = issues.filter((issue) => issue.severity === 'warning').length
    const stateName: ParameterFormDetail['state'] = !state.imported ? 'ready_to_import' : state.draft.size > 0 ? 'draft' : state.published ? 'published' : 'ready'
    const fileName = adapter.workbookFileName
    return {
      kind, title: adapter.title, version: adapter.version, workbookFileName: fileName,
      handoffPath: `工作台记录/输入/${fileName}`,
      state: stateName,
      stateLabel: !state.imported ? '找到预填工作簿，可导入工作台（模拟）' : state.draft.size > 0 ? '草稿已自动保存，尚未发布（模拟）' : state.published ? '已发布到交接工作簿（模拟）' : '已导入工作台工作副本（模拟）',
      message: state.imported ? '这是界面联调的内存模拟，不读写 Excel。真实字段校验、自动公式、并发与发布写回由正式宿主的参数服务负责。' : '模拟模式：点击导入只建立内存中的空白工作副本，不会修改磁盘。',
      canImport: !state.imported, canEdit: state.imported, canPublish: state.imported, isDirty: state.draft.size > 0,
      sourceChanged: false, conflict: false, draftRevision: state.revision, updatedAt: null, publishedAt: null,
      errors, warnings, requiresExcelRecalculation: state.imported,
      fields: adapter.fields, rows, issues, importSource: state.imported ? `工作台记录/输入/${fileName}` : null,
    }
  }

  return {
    getParameterForms: async (projectId): Promise<ParameterFormsView> => {
      assertProject(projectId)
      return {
        projectId,
        notice: '模拟模式：以下两张表是内存演示数据，不代表真实工程文件已导入或已校验。',
        items: (['enclosure', 'heat'] as const).map((kind) => {
          const { fields: _f, rows: _r, issues: _i, importSource: _s, ...summary } = buildDetail(projectId, kind)
          return summary
        }),
      }
    },
    getParameterForm: async (projectId, kind) => buildDetail(projectId, kind),
    importParameterWorkbook: async (projectId, kind) => {
      const state = stateOf(projectId, kind)
      if (state.imported) throw new WorkbenchError('INVALID_INPUT', '模拟工作副本已存在，无需重复导入。')
      state.imported = true
      return buildDetail(projectId, kind)
    },
    saveParameterDraft: async (projectId, kind, input: SaveParameterDraftInput) => {
      const state = stateOf(projectId, kind)
      if (!state.imported) throw new WorkbenchError('INVALID_INPUT', '尚未导入工作副本（模拟）。')
      if (!input || !Number.isInteger(input.revision) || input.revision !== state.revision || !Array.isArray(input.changes)) {
        throw new WorkbenchError('INVALID_INPUT', '草稿版本已过期或输入无效（模拟）。')
      }
      for (const change of input.changes) {
        const match = /^(enclosure|heat):(\d+)$/.exec(change.roomId)
        if (!match || match[1] !== kind || Number(match[2]) < adapterFor(kind).firstRow || Number(match[2]) > adapterFor(kind).lastRow) throw new WorkbenchError('INVALID_INPUT', '无效行标识（模拟）。')
        state.values[cellKey(kind, Number(match[2]), change.fieldKey)] = change.value
        state.draft.add(`${change.roomId}:${change.fieldKey}`)
      }
      state.revision += 1
      return buildDetail(projectId, kind)
    },
    discardParameterDraft: async (projectId, kind) => {
      const state = stateOf(projectId, kind)
      if (!state.imported) throw new WorkbenchError('INVALID_INPUT', '尚未导入工作副本（模拟）。')
      // 丢弃的只是当前尚未发布的改动；已发布的版本仍是工作草稿的基线。
      state.values = { ...state.publishedValues }
      state.draft.clear()
      state.revision += 1
      return buildDetail(projectId, kind)
    },
    publishParameterForm: async (projectId, kind, input: PublishParameterFormInput) => {
      const state = stateOf(projectId, kind)
      if (!state.imported) throw new WorkbenchError('INVALID_INPUT', '尚未导入工作副本（模拟）。')
      if (!input || input.revision !== state.revision) throw new WorkbenchError('INVALID_INPUT', '发布版本已过期（模拟）。')
      const detail = buildDetail(projectId, kind)
      if (detail.errors > 0) throw new WorkbenchError('INVALID_INPUT', `发布前校验有 ${detail.errors} 项错误（模拟）。`)
      state.publishedValues = { ...state.values }
      state.draft.clear()
      state.published = true
      state.revision += 1
      return buildDetail(projectId, kind)
    },
  }
}
