import type { JsonValue, ParameterField, ParameterIssue, ParameterSuggestion } from '../../contracts/types.js'

/** 内部定义：字段元数据直接来自真实 v7 / v18 模板首表第 4/5 行与数据验证。 */
export interface AdapterRowInput {
  id: string
  rowNumber: number
  active: boolean
  values: Record<string, JsonValue | null>
  readonlyFields: string[]
}

export interface ParameterAdapter {
  kind: 'enclosure' | 'heat'
  title: string
  version: string
  workbookFileName: string
  sheetName: string
  firstRow: number
  lastRow: number
  fields: ParameterField[]
  computedColumns: string[]
  countableFunctions: string[]
  isActive(values: Record<string, JsonValue | null>): boolean
  optionsFor(fieldKey: string, values: Record<string, JsonValue | null>): string[]
  normalize(fieldKey: string, value: JsonValue | undefined): JsonValue | null
  validate(rows: AdapterRowInput[]): Array<ParameterIssue & { active?: boolean }>
  suggestionsFor(row: AdapterRowInput): ParameterSuggestion[]
}

const text = (key: string, column: string, label: string, group: string, extra: Partial<ParameterField> = {}): ParameterField => ({
  key, column, label, group, control: 'text', ...extra,
})
const number = (key: string, column: string, label: string, group: string, unit?: string, extra: Partial<ParameterField> = {}): ParameterField => ({
  key, column, label, group, control: 'number', ...(unit ? { unit } : {}), ...extra,
})
const select = (key: string, column: string, label: string, group: string, options: string[], extra: Partial<ParameterField> = {}): ParameterField => ({
  key, column, label, group, control: 'select', options, ...extra,
})

export const W = 'W/(m²·K)'
export const DOOR_TYPES = ['无外门', '一道门', '两道门（有门斗）', '三道门（两个门斗）', '公共建筑主要出入口']
export const ENCLOSURE_DEFAULTS: Record<string, JsonValue> = {
  F: 26, G: 50, H: 20, I: 40, S: 0.5, T: 5, U: -5, V: -20, W: -5, X: 0, AB: 1,
}
export const HEAT_DEFAULTS: Record<string, JsonValue> = { AG: 17.4, AH: 12 }
export const HEAT_BUILDING_TYPES = ['公共建筑', '居民医疗', '高密度人群建筑']
export const HEAT_FUNCTIONS: Record<string, string[]> = {
  公共建筑: ['办公室', '客房', '大堂（四季厅）', '其他（公共）'],
  居民医疗: ['病房', '手术室', '医院办公室', '其他（医疗）'],
  高密度人群建筑: ['会议室', '多功能厅', '餐厅', '商场、超市', '教室', '图书馆', '体育馆', '健身房', '展览厅', '交通等候室', '其他（高密）'],
}
export const LABOR_LEVELS = ['静坐', '极轻', '轻', '中等', '重']
export const HEAT_Z_OPTIONS = ['电动机与设备均在空调区内', '只有电动机在空调区内', '只有工艺设备在空调区内']
export const TIME_SLOTS = [
  '5 小时（8:00-13:00）', '6 小时（8:00-14:00）', '7 小时（8:00-15:00）', '8 小时（8:00-16:00）',
  '9 小时（8:00-17:00）', '10 小时（8:00-18:00）', '12 小时（8:00-20:00）', '14 小时（8:00-22:00）',
  '16 小时（8:00-24:00）', '24 小时连续',
]

function fieldMap(fields: ParameterField[]): Map<string, ParameterField> {
  return new Map(fields.map((field) => [field.key, field]))
}

const enclosureFields: ParameterField[] = [
  text('A', 'A', '房间名称（编号）', '房间', { required: true, hint: '每行一个房间；同一张表内编号须唯一，并与热源表、房间明细表一致。' }),
  text('B', 'B', '楼层', '房间', { hint: '层；仅用于标注，不参与围护计算。' }),
  number('C', 'C', '房间面积', '房间', 'm²', { required: true, hint: '来自施工图或围护结构详细页的房间面积。' }),
  number('D', 'D', '净高', '房间', 'm', { required: true }),
  number('E', 'E', '体积', '房间', 'm³', { readonly: true, hint: '模板自动计算：E=C×D；留空/重算由 Excel/WPS 完成。' }),
  number('F', 'F', '夏季室内温度', '室内设计参数', '℃', { required: true }),
  number('G', 'G', '夏季相对湿度', '室内设计参数', '%', { required: true }),
  number('H', 'H', '冬季室内温度', '室内设计参数', '℃', { required: true }),
  number('I', 'I', '冬季相对湿度', '室内设计参数', '%', { required: true }),
  number('J', 'J', '外墙 K', '传热', W, { required: true }),
  number('K', 'K', '幕墙 K', '传热', W, { required: true }),
  number('L', 'L', '幕墙 SHGC', '传热', '—', { required: true, hint: '太阳得热系数；若只有 SC，模板说明按 SHGC=0.87×SC 换算。' }),
  number('M', 'M', '屋面 K', '传热', W, { required: true }),
  number('N', 'N', '内墙 K', '传热', W, { required: true }),
  number('O', 'O', '内窗 K', '传热', W, { required: true }),
  number('P', 'P', '内门 K', '传热', W, { required: true }),
  number('Q', 'Q', '楼板 K', '传热', W, { required: true }),
  number('R', 'R', '地面 K', '传热', W, { required: true }),
  number('S', 'S', '换气次数 K', '渗透', '次/h', { required: true, hint: '模板数据验证范围 0～3。' }),
  number('T', 'T', '朝向修正 北', '冬季附加', '%', { required: true }),
  number('U', 'U', '朝向修正 东', '冬季附加', '%', { required: true }),
  number('V', 'V', '朝向修正 南', '冬季附加', '%', { required: true }),
  number('W', 'W', '朝向修正 西', '冬季附加', '%', { required: true }),
  number('X', 'X', '风力附加', '冬季附加', '%', { required: true }),
  number('Y', 'Y', '高度附加（留空自动）', '冬季附加', '%', { hint: '模板表头标注“留空自动”，但该格没有公式；本工作台不会代填默认值。可留空交下游按现行技能口径处理，或填写本项目实际采用的附加率。' }),
  number('Z', 'Z', '间歇附加（留空自动）', '冬季附加', '%', { hint: '模板表头标注“留空自动”，但该格没有公式；本工作台不会代填默认值。可留空交下游按现行技能口径处理，或填写本项目实际采用的附加率。' }),
  select('AA', 'AA', '外门类型', '外门', DOOR_TYPES, { required: true, hint: '模板下拉；无外门时外门附加率为空。' }),
  number('AB', 'AB', '建筑物楼层数 n', '外门', '层', { hint: '外门类型非「无外门」时必填；按建筑物总楼层数而非当前所在层。' }),
  number('AC', 'AC', '外门宽', '外门', 'm'),
  number('AD', 'AD', '外门高', '外门', 'm'),
  number('AE', 'AE', '外门 K', '外门', W),
  number('AF', 'AF', '外门附加率', '外门', '%', { readonly: true, hint: '模板按外门类型与建筑物楼层数 n 自动计算；无需手填。' }),
]

const heatFields: ParameterField[] = [
  text('A', 'A', '房间名称（编号）', '房间', { required: true, hint: '与围护录入表、房间明细表保持一致；同一张表内编号须唯一。' }),
  text('B', 'B', '备注', '房间', { hint: '可写「与 AC-01 参数相同」等核对提示，不参与计算。' }),
  select('C', 'C', '建筑类型', '建筑类型与人员', HEAT_BUILDING_TYPES, { required: true, hint: '公共建筑 / 居民医疗 / 高密度人群建筑；房间功能选项随此变化。' }),
  select('D', 'D', '房间功能', '建筑类型与人员', Object.values(HEAT_FUNCTIONS).flat(), { required: true, hint: '模板按建筑类型给出对应功能；不要跨类型混选。' }),
  select('E', 'E', '房间使用时段', '建筑类型与人员', TIME_SLOTS, { required: true, hint: '决定人员、照明、设备的逐时冷负荷系数。' }),
  text('F', 'F', '使用时段备注', '建筑类型与人员', { hint: '仅 5～8 小时且不是 8:00 开始时写具体钟点，如「12:00-16:00」；空白按 8:00 起算。' }),
  number('G', 'G', '人员密度 / 人数', '建筑类型与人员', '人/m² 或 人', { hint: '普通过程房间由模板按房间功能计算人员密度，为只读；客房、病房由本行状态改为可编辑，请直接填床位数/人数。' }),
  select('H', 'H', '劳动强度', '建筑类型与人员', LABOR_LEVELS, { required: true, hint: '模板必选项；决定显热、潜热、散湿自动取值。' }),
  number('I', 'I', '显热', '建筑类型与人员', 'W/人', { readonly: true, hint: '模板按劳动强度自动取值；请勿在 Excel 中改写公式。' }),
  number('J', 'J', '潜热', '建筑类型与人员', 'W/人', { readonly: true }),
  number('K', 'K', '散湿', '建筑类型与人员', 'g/(h·人)', { readonly: true }),
  number('L', 'L', '群集系数 φ', '建筑类型与人员', '—', { readonly: true }),
  number('M', 'M', '最小新风量', '建筑类型与人员', 'm³/(h·人)', { readonly: true, hint: '模板按建筑类型、房间功能与人员密度自动取值或给出换气次数法提示。' }),
  number('N', 'N', '同时使用系数 n1', '照明·白炽灯（明装荧光灯）', '—', { hint: '与灯具安装功率密度 O 配套填写。' }),
  number('O', 'O', '灯具安装功率密度', '照明·白炽灯（明装荧光灯）', 'W/m²', { hint: '三种照明做法选一，与同时使用系数 N 配套。' }),
  number('P', 'P', '同时使用系数 n1', '照明·荧光灯（镇流器在区内）', '—', { hint: '与灯具安装功率密度 Q 配套填写。' }),
  number('Q', 'Q', '灯具安装功率密度', '照明·荧光灯（镇流器在区内）', 'W/m²'),
  number('R', 'R', '同时使用系数 n1', '照明·暗装荧光灯（吊顶玻璃罩内）', '—', { hint: '与灯具安装功率密度 T、玻璃反射及罩内通风系数 S 配套填写。' }),
  number('S', 'S', '玻璃反射及罩内通风系数 n0', '照明·暗装荧光灯（吊顶玻璃罩内）', '—'),
  number('T', 'T', '灯具安装功率密度', '照明·暗装荧光灯（吊顶玻璃罩内）', 'W/m²'),
  number('U', 'U', '同时使用系数 n1', '设备·电热工艺设备', '—', { hint: '与安装系数 V、负荷系数 W、通风保温系数 X、安装功率密度 Y 配套填写。' }),
  number('V', 'V', '安装系数 n2', '设备·电热工艺设备', '—'),
  number('W', 'W', '负荷系数 n3', '设备·电热工艺设备', '—'),
  number('X', 'X', '通风保温系数 n4', '设备·电热工艺设备', '—'),
  number('Y', 'Y', '安装功率密度', '设备·电热工艺设备', 'W/m²'),
  select('Z', 'Z', '电动机与设备所在位置', '设备·电动工艺设备', HEAT_Z_OPTIONS, { hint: '仅电动工艺设备需要；与 AA～AD 配套填写。' }),
  number('AA', 'AA', '同时使用系数 n1', '设备·电动工艺设备', '—'),
  number('AB', 'AB', '安装系数 n2', '设备·电动工艺设备', '—'),
  number('AC', 'AC', '负荷系数 n3', '设备·电动工艺设备', '—'),
  number('AD', 'AD', '电动机效率 η', '设备·电动工艺设备', '—'),
  number('AE', 'AE', '安装功率密度', '设备·办公及电器设备', 'W/m²'),
  number('AF', 'AF', '单位面积功率 q_f', '设备·办公及电器设备', 'W/m²', { hint: '模板的该格没有公式，本工作台及 Excel/WPS 不会自动算得。已知 q_f 时请填写；留空表示未提供，下游不得把缺失当成已算出或静默按 0 处理。' }),
  number('AG', 'AG', '单位散热量', '食物', 'W/人', { hint: '模板默认 17.4，可覆盖。' }),
  number('AH', 'AH', '单位散湿量', '食物', 'g/(h·人)', { hint: '模板默认 12，可覆盖。' }),
]

function isCountableFunction(functionName: JsonValue | null | undefined): boolean {
  return functionName === '客房' || functionName === '病房'
}

function activeBy(values: Record<string, JsonValue | null>, editableKeys: string[], defaults: Record<string, JsonValue>): boolean {
  const name = values.A
  if (typeof name === 'string' && name.trim() !== '') return true
  return editableKeys.some((key) => {
    const current = values[key] ?? null
    if (Object.prototype.hasOwnProperty.call(defaults, key)) return current !== defaults[key]
    return current !== null && current !== ''
  })
}

function issueFor(row: AdapterRowInput, fieldKey: string | null, severity: 'error' | 'warning', code: string, message: string): ParameterIssue & { active?: boolean } {
  const name = typeof row.values.A === 'string' && row.values.A.trim() ? row.values.A.trim() : `第 ${row.rowNumber} 行`
  return { roomId: row.active ? row.id : null, roomLabel: name, fieldKey, severity, code, message, ...(row.active ? {} : { active: false }) }
}

function numeric(value: JsonValue | null | undefined): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  return null
}

const enclosureMap = fieldMap(enclosureFields)
const heatMap = fieldMap(heatFields)
const enclosureEditable = enclosureFields.filter((field) => !field.readonly && field.key !== 'Y' && field.key !== 'Z').map((field) => field.key)
const heatEditable = heatFields.filter((field) => field.key !== 'G' && field.key !== 'I' && field.key !== 'J' && field.key !== 'K' && field.key !== 'L' && field.key !== 'M').map((field) => field.key)

// 真实 v7 模板只预填 F–I、S–X、AB；J–R 等围护构造在房间没有该界面时按模板留空即可。
// 不能把黄色可填格当成必填：只有房间标识/基本尺寸与门型是工作台发布所需的最小硬条件；
// 换气次数、K/SHGC 的常见范围只是软提醒（模板数据验证也未开启错误拦截）。
const ENCLOSURE_REQUIRED = ['A', 'C', 'D', 'F', 'G', 'H', 'I', 'T', 'U', 'V', 'W', 'X', 'AA']

function validateNumericInputs(
  row: { id: string; rowNumber: number; active: boolean; values: Record<string, JsonValue | null>; readonlyFields: string[] },
  fields: ParameterField[],
  issues: Array<ParameterIssue & { active?: boolean }>,
): void {
  for (const field of fields) {
    if (field.control !== 'number') continue
    const value = row.values[field.key]
    if (value === null || value === undefined || value === '') continue
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      issues.push(issueFor(row, field.key, 'error', 'INVALID_NUMBER', `「${field.label}」（${field.column}${row.rowNumber}）须为有效数字；当前文本无法参与计算，请改填数字或留空。`))
    }
  }
}
function normalizedForAdapter(kind: 'enclosure' | 'heat', field: ParameterField, value: JsonValue | undefined): JsonValue | null {
  if (value === undefined || value === null) return null
  if (field.control === 'number') {
    let candidate: number
    if (typeof value === 'number') candidate = value
    else if (typeof value === 'string' && value.trim() !== '') candidate = Number(value.trim())
    else throw new Error(`「${field.label}」须填写数字，留空请传 null。`)
    if (!Number.isFinite(candidate)) throw new Error(`「${field.label}」须为有效数字。`)
    return candidate
  }
  if (typeof value !== 'string') throw new Error(`「${field.label}」须为文本。`)
  const trimmed = value.trim()
  if (trimmed === '') return null
  if (trimmed.length > 2000) throw new Error(`「${field.label}」过长。`)
  if (field.control === 'select') {
    let allowed: string[]
    if (kind === 'heat' && field.key === 'D') allowed = Object.values(HEAT_FUNCTIONS).flat()
    else allowed = field.options ?? []
    if (!allowed.includes(trimmed)) throw new Error(`「${field.label}」的取值不在模板可选范围内。`)
    return trimmed
  }
  return trimmed
}

export const ENCLOSURE_ADAPTER: ParameterAdapter = {
  kind: 'enclosure', title: '围护结构参数录入表', version: 'v7', workbookFileName: '围护结构参数录入表_v7.xlsx',
  sheetName: '围护参数', firstRow: 5, lastRow: 44, fields: enclosureFields,
  computedColumns: ['E', 'AF'], countableFunctions: [],
  isActive(values) { return activeBy(values, enclosureEditable, ENCLOSURE_DEFAULTS) },
  optionsFor(fieldKey) { return enclosureMap.get(fieldKey)?.options ?? [] },
  normalize(fieldKey, value) {
    const field = enclosureMap.get(fieldKey)
    if (!field) throw new Error(`未知的围护参数字段：${fieldKey}`)
    if (field.readonly) throw new Error(`「${field.label}」为只读自动列，不能在参数工作台改写。`)
    return normalizedForAdapter('enclosure', field, value)
  },
  validate(rows) {
    const issues: Array<ParameterIssue & { active?: boolean }> = []
    const counts = new Map<string, number>()
    for (const row of rows.filter((item) => item.active)) {
      const name = typeof row.values.A === 'string' ? row.values.A.trim() : ''
      if (name) counts.set(name, (counts.get(name) ?? 0) + 1)
      for (const key of ENCLOSURE_REQUIRED) {
        const value = row.values[key]
        if (value === null || value === undefined || value === '') {
          const field = enclosureMap.get(key)!
          issues.push(issueFor(row, key, 'error', 'REQUIRED', `「${field.label}」为必填项（${field.column}${row.rowNumber}）。`))
        }
      }
      validateNumericInputs(row, enclosureFields, issues)
      const doorValue = row.values.AA
      const doorField = enclosureMap.get('AA')!
      if (doorValue !== null && doorValue !== undefined && doorValue !== '' && (typeof doorValue !== 'string' || !(doorField.options ?? []).includes(doorValue.trim()))) {
        issues.push(issueFor(row, 'AA', 'error', 'INVALID_OPTION', `「${doorField.label}」须从模板下拉选项中选择；未知值会使外门附加率公式误走默认分支。`))
      }
      const area = numeric(row.values.C)
      if (area !== null && area <= 0) issues.push(issueFor(row, 'C', 'error', 'POSITIVE', '房间面积须大于 0。'))
      const height = numeric(row.values.D)
      if (height !== null && height <= 0) issues.push(issueFor(row, 'D', 'error', 'POSITIVE', '净高须大于 0。'))
      const air = numeric(row.values.S)
      if (row.values.S === null || row.values.S === undefined || row.values.S === '') {
        issues.push(issueFor(row, 'S', 'warning', 'S_RECOMMENDED', '换气次数未填；模板常见范围为 0～3 次/h，请复核是否按默认值 0.5 次/h 计算。'))
      } else if (air !== null && (air < 0 || air > 3)) {
        issues.push(issueFor(row, 'S', 'warning', 'RANGE_S', `换气次数 ${air} 次/h 超出常见范围 0～3 次/h，请复核；当前提醒不阻止保存，模板也未将该范围设为强制拦截。`))
      }
      for (const key of ['G', 'I']) {
        const value = numeric(row.values[key])
        if (value !== null && (value < 0 || value > 100)) issues.push(issueFor(row, key, 'warning', 'HUMIDITY_RANGE', `相对湿度 ${value}% 超出常见范围 0～100%，请复核。`))
      }
      const shgc = numeric(row.values.L)
      if (shgc !== null && (shgc < 0 || shgc > 1)) issues.push(issueFor(row, 'L', 'warning', 'SHGC_RANGE', '幕墙 SHGC 通常在 0～1 之间；如手持的是 SC，请按 SHGC=0.87×SC 换算后复核。'))
      const door = row.values.AA
      if (door === '无外门') {
        const filledDoorFields = ['AC', 'AD', 'AE'].filter((key) => row.values[key] !== null && row.values[key] !== undefined)
        if (filledDoorFields.length > 0) issues.push(issueFor(row, 'AA', 'warning', 'DOOR_NOT_APPLICABLE', '外门类型为「无外门」；门宽、门高、外门 K 不参与计算，可清空以免误读。'))
      } else if (typeof door === 'string' && door !== '') {
        const floorsRaw = row.values.AB
        if (floorsRaw === null || floorsRaw === undefined || floorsRaw === '') {
          const field = enclosureMap.get('AB')!
          issues.push(issueFor(row, 'AB', 'error', 'DOOR_REQUIRED', `外门类型非「无外门」时须填写「${field.label}」（AB${row.rowNumber}）；模板外门附加率公式按该列计算。门宽、门高、外门 K 不参与此公式，可留空。`))
        }
        const floors = numeric(row.values.AB)
        if (floors !== null && (!Number.isInteger(floors) || floors < 1)) issues.push(issueFor(row, 'AB', 'error', 'FLOORS', '建筑物楼层数 n 须为正整数。'))
      }
    }
    for (const row of rows.filter((item) => item.active)) {
      const name = typeof row.values.A === 'string' ? row.values.A.trim() : ''
      if (name && (counts.get(name) ?? 0) > 1) issues.push(issueFor(row, 'A', 'error', 'DUPLICATE_ROOM', `房间名称/编号「${name}」在本表重复；请保持编号唯一。`))
    }
    if (rows.filter((item) => item.active).length === 0) {
      issues.push({ roomId: null, roomLabel: '整张围护参数表', fieldKey: null, severity: 'error', code: 'NO_ACTIVE_ROOM', message: '尚未识别到已填写的房间。至少完整录入一行房间（名称、面积、净高及必填参数）后才可发布。' })
    }
    return issues
  },
  suggestionsFor() { return [] },
}

interface HeatRef {
  density: number
  labor: string
  phi: number
  freshPublic: number
  freshLow?: number
  freshMid?: number
  freshHigh?: number
  lpd: number
  lightType: string
  equipment: number
  equipmentType: string
  n1: number
  n0: number
  basis: string
}

const heatRefs: Record<string, HeatRef> = {
  办公室: { density: .25, labor: '极轻', phi: .89, freshPublic: 30, lpd: 11, lightType: '暗装荧光灯', equipment: 15, equipmentType: '办公及电器', n1: .8, n0: .35, basis: '公共建筑·办公室' },
  客房: { density: .067, labor: '极轻', phi: .93, freshPublic: 30, lpd: 15, lightType: '白炽灯', equipment: 20, equipmentType: '办公及电器', n1: .8, n0: 1, basis: '公共建筑·客房；人数请直接填床位数' },
  '大堂（四季厅）': { density: .2, labor: '轻', phi: .89, freshPublic: 10, lpd: 15, lightType: '暗装荧光灯', equipment: 5, equipmentType: '办公及电器', n1: .8, n0: .35, basis: '公共建筑·大堂（四季厅）' },
  '其他（公共）': { density: .1, labor: '轻', phi: .89, freshPublic: 30, lpd: 9, lightType: '暗装荧光灯', equipment: 5, equipmentType: '办公及电器', n1: .8, n0: .35, basis: '公共建筑·未列功能（模板类比值）' },
  病房: { density: 0, labor: '极轻', phi: .89, freshPublic: 30, lpd: 7, lightType: '荧光灯', equipment: 15, equipmentType: '办公及电器', n1: .8, n0: 1, basis: '居民医疗·病房；按换气次数法，人数请直接填床位数' },
  手术室: { density: 0, labor: '中等', phi: .89, freshPublic: 60, lpd: 15, lightType: '暗装荧光灯', equipment: 25, equipmentType: '电热工艺设备', n1: .8, n0: .35, basis: '居民医疗·手术室' },
  医院办公室: { density: .25, labor: '极轻', phi: .89, freshPublic: 30, lpd: 11, lightType: '暗装荧光灯', equipment: 15, equipmentType: '办公及电器', n1: .8, n0: .35, basis: '居民医疗·医院办公室（模板类比办公室）' },
  '其他（医疗）': { density: .1, labor: '轻', phi: .89, freshPublic: 30, lpd: 9, lightType: '暗装荧光灯', equipment: 5, equipmentType: '办公及电器', n1: .8, n0: .35, basis: '居民医疗·其他' },
  会议室: { density: .4, labor: '极轻', phi: .89, freshPublic: 30, freshLow: 14, freshMid: 12, freshHigh: 11, lpd: 11, lightType: '暗装荧光灯', equipment: 5, equipmentType: '办公及电器', n1: .8, n0: .35, basis: '高密度人群建筑·会议室' },
  多功能厅: { density: .2, labor: '轻', phi: .89, freshPublic: 30, freshLow: 14, freshMid: 12, freshHigh: 11, lpd: 9, lightType: '暗装荧光灯', equipment: 5, equipmentType: '办公及电器', n1: .8, n0: .35, basis: '高密度人群建筑·多功能厅' },
  餐厅: { density: .4, labor: '轻', phi: .93, freshPublic: 30, freshLow: 30, freshMid: 25, freshHigh: 23, lpd: 13, lightType: '暗装荧光灯', equipment: 5, equipmentType: '电热工艺设备', n1: .8, n0: .35, basis: '高密度人群建筑·餐厅' },
  '商场、超市': { density: .33, labor: '轻', phi: .89, freshPublic: 20, freshLow: 19, freshMid: 16, freshHigh: 15, lpd: 12, lightType: '暗装荧光灯', equipment: 10, equipmentType: '办公及电器', n1: .8, n0: .35, basis: '高密度人群建筑·商场、超市' },
  教室: { density: .4, labor: '极轻', phi: .89, freshPublic: 30, freshLow: 28, freshMid: 24, freshHigh: 22, lpd: 11, lightType: '暗装荧光灯', equipment: 5, equipmentType: '办公及电器', n1: .8, n0: .35, basis: '高密度人群建筑·教室' },
  图书馆: { density: .2, labor: '极轻', phi: .96, freshPublic: 30, freshLow: 20, freshMid: 17, freshHigh: 16, lpd: 11, lightType: '暗装荧光灯', equipment: 5, equipmentType: '办公及电器', n1: .8, n0: .35, basis: '高密度人群建筑·图书馆' },
  体育馆: { density: .5, labor: '轻', phi: .92, freshPublic: 30, freshLow: 19, freshMid: 16, freshHigh: 15, lpd: 10, lightType: '暗装荧光灯', equipment: 5, equipmentType: '办公及电器', n1: .8, n0: .35, basis: '高密度人群建筑·体育馆' },
  健身房: { density: .5, labor: '重', phi: .89, freshPublic: 30, freshLow: 40, freshMid: 38, freshHigh: 37, lpd: 10, lightType: '暗装荧光灯', equipment: 5, equipmentType: '办公及电器', n1: .8, n0: .35, basis: '高密度人群建筑·健身房' },
  展览厅: { density: .33, labor: '轻', phi: .89, freshPublic: 30, freshLow: 19, freshMid: 16, freshHigh: 15, lpd: 12, lightType: '暗装荧光灯', equipment: 5, equipmentType: '办公及电器', n1: .8, n0: .35, basis: '高密度人群建筑·展览厅' },
  交通等候室: { density: .5, labor: '轻', phi: .89, freshPublic: 30, freshLow: 19, freshMid: 16, freshHigh: 15, lpd: 9, lightType: '暗装荧光灯', equipment: 5, equipmentType: '办公及电器', n1: .8, n0: .35, basis: '高密度人群建筑·交通等候室' },
  '其他（高密）': { density: .5, labor: '轻', phi: .89, freshPublic: 30, freshLow: 19, freshMid: 16, freshHigh: 15, lpd: 9, lightType: '暗装荧光灯', equipment: 5, equipmentType: '办公及电器', n1: .8, n0: .35, basis: '高密度人群建筑·其他（模板类比值，使用前请核对原表）' },
}

const laborPeak: Record<string, { sensible: number; latent: number; moisture: number }> = {
  静坐: { sensible: 62, latent: 46, moisture: 68 },
  极轻: { sensible: 61, latent: 73, moisture: 109 },
  轻: { sensible: 58, latent: 123, moisture: 184 },
  中等: { sensible: 74, latent: 161, moisture: 240 },
  重: { sensible: 134, latent: 273, moisture: 408 },
}

export const HEAT_ADAPTER: ParameterAdapter = {
  kind: 'heat', title: '室内热源参数录入表', version: 'v18', workbookFileName: '室内热源参数表_v18.xlsx',
  sheetName: '参数录入', firstRow: 6, lastRow: 50, fields: heatFields,
  computedColumns: ['G', 'I', 'J', 'K', 'L', 'M'], countableFunctions: ['客房', '病房'],
  isActive(values) { return activeBy(values, heatEditable, HEAT_DEFAULTS) },
  optionsFor(fieldKey, values) {
    if (fieldKey === 'D') {
      const type = values.C
      return typeof type === 'string' && Object.prototype.hasOwnProperty.call(HEAT_FUNCTIONS, type) ? [...HEAT_FUNCTIONS[type]] : []
    }
    return heatMap.get(fieldKey)?.options ?? []
  },
  normalize(fieldKey, value) {
    const field = heatMap.get(fieldKey)
    if (!field) throw new Error(`未知的室内热源参数字段：${fieldKey}`)
    if (field.readonly && fieldKey !== 'G') throw new Error(`「${field.label}」为模板自动列，不能在参数工作台改写。`)
    return normalizedForAdapter('heat', field, value)
  },
  validate(rows) {
    const issues: Array<ParameterIssue & { active?: boolean }> = []
    const active = rows.filter((item) => item.active)
    const counts = new Map<string, number>()
    for (const row of active) {
      const name = typeof row.values.A === 'string' ? row.values.A.trim() : ''
      if (name) counts.set(name, (counts.get(name) ?? 0) + 1)
      for (const key of ['A', 'C', 'D', 'E', 'H']) {
        const value = row.values[key]
        if (value === null || value === undefined || value === '') {
          const field = heatMap.get(key)!
          issues.push(issueFor(row, key, 'error', 'REQUIRED', `「${field.label}」为必填项（${field.column}${row.rowNumber}）。`))
        }
      }
      validateNumericInputs(row, heatFields, issues)
      // 导入的原始单元格同样必须属于模板目录；否则旧缓存/过期 VLOOKUP 结果会被误当成合法输入。
      for (const field of heatFields) {
        if (field.control !== 'select' || field.key === 'D') continue
        const value = row.values[field.key]
        if (value === null || value === undefined || value === '') continue
        const allowed = HEAT_ADAPTER.optionsFor(field.key, row.values)
        if (typeof value !== 'string' || !allowed.includes(value.trim())) {
          issues.push(issueFor(row, field.key, 'error', 'INVALID_OPTION', `「${field.label}」（${field.column}${row.rowNumber}）的取值不在模板可选范围内，请从下拉重新选择；不会把旧公式缓存当作合法结果。`))
        }
      }
      const type = typeof row.values.C === 'string' ? row.values.C : ''
      const fn = typeof row.values.D === 'string' ? row.values.D : ''
      const typeValid = Object.prototype.hasOwnProperty.call(HEAT_FUNCTIONS, type)
      const allFunctions = Object.values(HEAT_FUNCTIONS).flat()
      if (fn && !allFunctions.includes(fn)) {
        issues.push(issueFor(row, 'D', 'error', 'INVALID_OPTION', `房间功能「${fn}」不在模板任一建筑类型的下拉目录中，请重新选择。`))
      } else if (typeValid && fn && !(HEAT_FUNCTIONS[type] ?? []).includes(fn)) {
        issues.push(issueFor(row, 'D', 'error', 'ROOM_FUNCTION_MISMATCH', `房间功能「${fn}」不属于建筑类型「${type}」的模板选项；请先改 C 列建筑类型，再选 D 列功能。`))
      }
      if (fn === '客房' || fn === '病房') {
        const headcount = row.values.G
        if (headcount === null || headcount === undefined || headcount === '') issues.push(issueFor(row, 'G', 'error', 'HEADCOUNT_REQUIRED', `「${fn}」人员密度由模板留空，须在 G${row.rowNumber} 直接填人数（床位数）。`))
        else if (typeof headcount !== 'number' || !Number.isFinite(headcount) || headcount <= 0) issues.push(issueFor(row, 'G', 'error', 'HEADCOUNT_POSITIVE', '客房/病房的 G 列须填正数人数或床位数，不能填人员密度。'))
      }
      const groups: Array<{ field: string; requiredWith: string[]; label: string }> = [
        { field: 'N', requiredWith: ['O'], label: '照明（白炽灯/明装荧光灯）' },
        { field: 'O', requiredWith: ['N'], label: '照明（白炽灯/明装荧光灯）' },
        { field: 'P', requiredWith: ['Q'], label: '照明（荧光灯/镇流器在区内）' },
        { field: 'Q', requiredWith: ['P'], label: '照明（荧光灯/镇流器在区内）' },
        { field: 'R', requiredWith: ['S', 'T'], label: '照明（暗装荧光灯/吊顶玻璃罩内）' },
        { field: 'S', requiredWith: ['R', 'T'], label: '照明（暗装荧光灯/吊顶玻璃罩内）' },
        { field: 'T', requiredWith: ['R', 'S'], label: '照明（暗装荧光灯/吊顶玻璃罩内）' },
        { field: 'U', requiredWith: ['V', 'W', 'X', 'Y'], label: '电热工艺设备' },
        { field: 'V', requiredWith: ['U', 'W', 'X', 'Y'], label: '电热工艺设备' },
        { field: 'W', requiredWith: ['U', 'V', 'X', 'Y'], label: '电热工艺设备' },
        { field: 'X', requiredWith: ['U', 'V', 'W', 'Y'], label: '电热工艺设备' },
        { field: 'Y', requiredWith: ['U', 'V', 'W', 'X'], label: '电热工艺设备' },
        { field: 'Z', requiredWith: ['AA', 'AB', 'AC', 'AD'], label: '电动工艺设备' },
        { field: 'AA', requiredWith: ['Z', 'AB', 'AC', 'AD'], label: '电动工艺设备' },
        { field: 'AB', requiredWith: ['Z', 'AA', 'AC', 'AD'], label: '电动工艺设备' },
        { field: 'AC', requiredWith: ['Z', 'AA', 'AB', 'AD'], label: '电动工艺设备' },
        { field: 'AD', requiredWith: ['Z', 'AA', 'AB', 'AC'], label: '电动工艺设备' },
      ]
      const warned = new Set<string>()
      for (const group of groups) {
        if (row.values[group.field] === null || row.values[group.field] === undefined) continue
        const missing = group.requiredWith.filter((key) => row.values[key] === null || row.values[key] === undefined)
        if (missing.length === 0 || warned.has(group.label + group.requiredWith.join())) continue
        warned.add(group.label + group.requiredWith.join())
        const cols = [...new Set([group.field, ...missing])].sort().map((key) => `${heatMap.get(key)!.label}（${key}${row.rowNumber}）`).join('、')
        issues.push(issueFor(row, group.field, 'warning', 'LOAD_GROUP_INCOMPLETE', `${group.label}参数建议成组填写：已填一部分，请复核 ${cols}。这些系数并非模板强制必填；留空时下游计算技能可能采用 1.0、0.35、0.9 等默认值，请确认是否符合实际。`))
      }
    }
    for (const row of active) {
      const name = typeof row.values.A === 'string' ? row.values.A.trim() : ''
      if (name && (counts.get(name) ?? 0) > 1) issues.push(issueFor(row, 'A', 'error', 'DUPLICATE_ROOM', `房间名称/编号「${name}」在本表重复；请与围护表、房间明细表保持一致并使用唯一编号。`))
    }
    if (active.length === 0) {
      issues.push({ roomId: null, roomLabel: '整张室内热源表', fieldKey: null, severity: 'error', code: 'NO_ACTIVE_ROOM', message: '尚未识别到已填写的房间。至少录入一个房间的建筑类型、房间功能、使用时段与劳动强度后才可发布。' })
    }
    return issues
  },
  suggestionsFor(row) {
    if (!row.active) return []
    const suggestions: ParameterSuggestion[] = []
    const fn = typeof row.values.D === 'string' ? row.values.D : ''
    const ref = fn ? heatRefs[fn] : undefined
    const add = (fieldKey: string, label: string, value: string | number, reason: string) => suggestions.push({ fieldKey, label, value, reason, requiresConfirmation: true })
    if (ref) {
      const labor = laborPeak[ref.labor]
      const laborNote = labor ? `该劳动强度峰值约为显热 ${labor.sensible} W/人、潜热 ${labor.latent} W/人、散湿 ${labor.moisture} g/(h·人)；I/J/K 自动列由模板计算，不能手填。` : ''
      add('H', '劳动强度', ref.labor, `真实 v18 模板「推荐参数取值」：仅供参考，仍以房间实际劳动强度为准。${laborNote}`)
      // 功率密度建议：只给核心输入/安装功率密度，系数保留模板或让用户确认，不静默灌入。
      if (ref.lightType === '白炽灯') add('O', '灯具安装功率密度', ref.lpd, `真实模板推荐「${fn}」照明 LPD ${ref.lpd} W/m²（白炽灯/明装荧光灯）；另建议 n1=${ref.n1}，请按项目确认。`)
      if (ref.lightType === '荧光灯') add('Q', '灯具安装功率密度', ref.lpd, `真实模板推荐「${fn}」照明 LPD ${ref.lpd} W/m²（荧光灯/镇流器在区内）；另建议 n1=${ref.n1}，请按项目确认。`)
      if (ref.lightType === '暗装荧光灯') add('T', '灯具安装功率密度', ref.lpd, `真实模板推荐「${fn}」照明 LPD ${ref.lpd} W/m²（暗装荧光灯）；另建议 n1=${ref.n1}、n0=${ref.n0}，请按项目确认。`)
      if (ref.equipmentType === '办公及电器') add('AE', '办公及电器设备安装功率密度', ref.equipment, `真实模板推荐「${fn}」设备 ${ref.equipment} W/m²（办公及电器）；请按实际设备核对。`)
      else add('Y', '电热工艺设备安装功率密度', ref.equipment, `真实模板推荐「${fn}」设备 ${ref.equipment} W/m²（${ref.equipmentType}）；请按实际设备核对。`)
    }
    return suggestions
  },
}

export const PARAMETER_ADAPTERS = { enclosure: ENCLOSURE_ADAPTER, heat: HEAT_ADAPTER } as const

export function adapterFor(kind: 'enclosure' | 'heat'): ParameterAdapter {
  return PARAMETER_ADAPTERS[kind]
}

export function isCountableFunctionName(value: JsonValue | null | undefined): boolean {
  return isCountableFunction(value)
}

export { heatFields, enclosureFields, numeric as finiteNumber, isCountableFunction }
