/**
 * 05 口径评估：把「输入里实际生效的假设」与「生成器 stdout 的告警」变成调用方看得见的 warnings[]。
 *
 * 边界（必须坚持）：
 *  - 只读房间 JSON、只解析生成器输出，不改任何输入字段、不补默认值、不重算负荷、不改模板；
 *  - warnings 不参与 verify 的 totalFails；`verification.passed` 只表示公式/表结构/内部一致性通过；
 *  - `needsReview === warnings.length > 0`：只要还有未确认口径，就不能对外称“无保留通过”。
 */
import { readFile } from 'node:fs/promises'
import type { RoomSheetReviewInfo, RoomSheetRecord, RoomSheetWarning } from './types.js'
import { isRecord } from './shared.js'

/** 稳定的机读告警码。改字面量视为接口变更，请同步测试与 README。 */
export const ROOM_SHEET_WARNING_CODES = {
  useHoursMissing: 'input.use_hours.missing',
  legacyHourlyFieldsIgnored: 'input.legacy_hourly_fields.ignored',
  lightingN0Mismatch: 'input.lighting.n0_mismatch',
  roomHeightMissing: 'input.room_height.missing',
  wallOrientationInferred: 'input.wall_orientation.inferred',
  winterTwnCaliber: 'input.winter.twn_caliber',
  freshEnthalpyRecomputed: 'generator.fresh_enthalpy.recomputed',
  infiltrationParamsMerged: 'generator.infiltration_params_merged',
  generatorUnclassified: 'generator.unclassified',
  legacyRecordUnassessed: 'record.legacy_unassessed',
} as const

/** 城市气象库中与冬季 t_w 口径相关的两个温度（℃）。 */
export interface CityWinterTemps {
  /** 冬季空调室外计算温度（技能要求的 t_w 口径）。 */
  acTempC: number | null
  /** 冬季供暖室外计算温度（旧输入常见的误用口径）。 */
  heatingTempC: number | null
}

function warning(code: string, source: RoomSheetWarning['source'], message: string, evidence?: string): RoomSheetWarning {
  return { code, source, message, ...(evidence !== undefined ? { evidence } : {}) }
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function displayNumber(value: number): string {
  return String(Math.round(value * 1000) / 1000)
}

function normalizeCityName(value: string): string {
  return value.trim().replace(/市$/, '')
}

/**
 * 只读解析城市气象库，取该城市的冬季空调/供暖室外计算温度。
 * 任何失败（文件不存在、JSON 损坏、城市找不到）都返回 null：口径检查只是附加提示，绝不阻断生成。
 */
export async function lookupCityWinterTemps(cityDatabaseFile: unknown, city: unknown): Promise<CityWinterTemps | null> {
  if (typeof cityDatabaseFile !== 'string' || !cityDatabaseFile.trim()) return null
  if (typeof city !== 'string' || !city.trim()) return null
  const wanted = normalizeCityName(city)
  if (!wanted) return null
  let parsed: unknown
  try {
    const text = await readFile(cityDatabaseFile, 'utf8')
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
  if (!isRecord(parsed) || !isRecord(parsed.cities)) return null
  let hit: Record<string, unknown> | undefined
  for (const entry of Object.values(parsed.cities)) {
    if (!isRecord(entry)) continue
    if (typeof entry.name === 'string' && normalizeCityName(entry.name) === wanted) {
      hit = entry
      break
    }
  }
  if (!hit || !isRecord(hit.winter)) return null
  const acTempC = finiteNumber(hit.winter.ac_temp_C)
  const heatingTempC = finiteNumber(hit.winter.heating_temp_C)
  if (acTempC === null && heatingTempC === null) return null
  return { acTempC, heatingTempC }
}

export interface RoomSheetPrecheckOptions {
  /** 已解析的城市气象库冬季温度；为 null/undefined 时跳过 twn 口径比对。 */
  cityTemps?: CityWinterTemps | null
}

/** 某个旧逐时字段是否存在且非空（空数组/空串/null 视为未写）。 */
function legacyFieldPresent(value: unknown): boolean {
  if (value === undefined || value === null) return false
  if (typeof value === 'string') return value.trim() !== ''
  if (Array.isArray(value)) return value.length > 0
  return true
}

/**
 * 05 自己的前置检查（纯函数，只读 raw）。返回的每条告警说明：实际采用什么、影响什么、请谁确认。
 * 这些检查不会修改 raw，也不会因告警而阻止生成或把 verify 判失败。
 */
export function precheckRoomInput(raw: Record<string, unknown>, options: RoomSheetPrecheckOptions = {}): RoomSheetWarning[] {
  const warnings: RoomSheetWarning[] = []
  const winter = isRecord(raw.winter) ? raw.winter : undefined
  const light = isRecord(raw.light) ? raw.light : undefined
  const people = isRecord(raw.people) ? raw.people : undefined
  const equip = isRecord(raw.equip) ? raw.equip : undefined
  const envelope = isRecord(raw.envelope) ? raw.envelope : undefined

  // (a) 未写 use_hours → 24 小时全开。
  if (!legacyFieldPresent(raw.use_hours)) {
    warnings.push(
      warning(
        ROOM_SHEET_WARNING_CODES.useHoursMissing,
        'input',
        '未写 use_hours：实际按 24 小时全开计算——人员、照明、设备的逐时冷负荷系数取 GB 50736 表 H.0.5 第 24 行（各时刻 1.00），不折叠非使用时段列。当前逐时分布、夏季峰值和冷指标反映的是 24 小时全开假设，不是该房间真实使用时段的结果。请设计人在房间 JSON 中补 use_hours（单一连续区间，如 "8:00-18:00"）；05 不会自动假定使用时段。',
        'room.use_hours 未写',
      ),
    )
  }

  // (b) 旧逐时字段存在但已不再参与计算。
  const legacyNames: string[] = []
  if (legacyFieldPresent(people?.clq)) legacyNames.push('people.clq')
  if (legacyFieldPresent(light?.X)) legacyNames.push('light.X')
  if (legacyFieldPresent(equip?.X)) legacyNames.push('equip.X')
  if (legacyNames.length > 0) {
    const hourlyBasis = legacyFieldPresent(raw.use_hours)
      ? '实际逐时系数改由 use_hours 与 GB 50736 表 H.0.5 决定'
      : '实际按 24 小时全开计算（所有时刻系数 1.00）'
    warnings.push(
      warning(
        ROOM_SHEET_WARNING_CODES.legacyHourlyFieldsIgnored,
        'input',
        `房间 JSON 含旧逐时字段 ${legacyNames.join('、')}，已安装的 room-load-detail 1.7.1 生成器不再读取它们：${hourlyBasis}。若这些旧字段承载的是设计人期望的作息或逐时曲线，当前结果的逐时分布不会体现；请设计人确认并改用 use_hours 表达使用时段（或删除旧字段以免误读），再由 05 重新生成。`,
        legacyNames.join(', '),
      ),
    )
  }

  // (c) scheme=3 的 n0 偏离当前技能推荐默认值 0.35。
  const scheme = finiteNumber(light?.scheme)
  const n0 = finiteNumber(light?.n0)
  if (scheme === 3 && n0 !== null && Math.abs(n0 - 0.35) > 1e-9) {
    const ratio = n0 / 0.35
    warnings.push(
      warning(
        ROOM_SHEET_WARNING_CODES.lightingN0Mismatch,
        'input',
        `照明 light.scheme=3（暗装吊顶玻璃罩）且 light.n0=${displayNumber(n0)}，偏离已安装 room-load-detail 1.7.1 的推荐值 0.35（其 SKILL.md 写明 n0 默认 0.35、不要写 0.8）。生成器仍按输入 n0=${displayNumber(n0)} 计算；照明散热与照明冷负荷与 n0 成正比，当前照明冷负荷约为推荐默认口径的 ${displayNumber(ratio)} 倍，会抬高夏季峰值与冷指标。请设计人确认灯罩做法并给出与做法一致的 n0（若为玻璃罩默认做法应为 0.35）；05 不会自动把 ${displayNumber(n0)} 改成 0.35。`,
        `room.light.scheme=3, room.light.n0=${displayNumber(n0)}`,
      ),
    )
  }

  // (d) 缺净高（room.height / winter.height）→ 房高附加按 0、换气体积按面积×3.3 估算。
  const height = finiteNumber(raw.height)
  const winterHeight = finiteNumber(winter?.height)
  const hasHeight = (height !== null && height > 0) || (winterHeight !== null && winterHeight > 0)
  if (!hasHeight) {
    const area = finiteNumber(raw.area)
    const estimate =
      area !== null && area > 0
        ? `换气体积按房间面积 ${displayNumber(area)} m² × 3.3 m = ${displayNumber(area * 3.3)} m³ 估算`
        : '换气体积按房间面积 × 3.3 m 估算'
    warnings.push(
      warning(
        ROOM_SHEET_WARNING_CODES.roomHeightMissing,
        'input',
        `未给净高（room.height / winter.height 均缺失）：实际冬季房高附加按 0 计，${estimate}。实际净高高于 4 m 时冬季围护热负荷本应有 2(H−4)% 的房高附加，当前未计；冬季渗透/换气量取决于这个估算值（净高不等于 3.3 m 时会偏差）。请设计人补充设计净高（m）；05 不会编造房高。`,
        'room.height 与 winter.height 均未写',
      ),
    )
  }

  // (e) 外墙缺 orient → 生成器按窗朝向自动分配。
  const wallList = envelope && Array.isArray(envelope.wall) ? envelope.wall : []
  const walls = wallList.filter(isRecord)
  const missingOrientation = walls.filter((w) => {
    const f = finiteNumber(w.F)
    const hasArea = f !== null && f > 0
    const hasOrient = typeof w.orient === 'string' && w.orient.trim() !== ''
    return hasArea && !hasOrient
  })
  if (missingOrientation.length > 0) {
    warnings.push(
      warning(
        ROOM_SHEET_WARNING_CODES.wallOrientationInferred,
        'input',
        `外墙未写朝向：envelope.wall 中有 ${missingOrientation.length} 项未给 orient。实际由生成器按「窗在哪面墙、墙就是那个朝向」用各朝向窗面积占比自动拆分外墙面积（实际分配的朝向与面积见生成器原文）。朝向决定外墙的逐时太阳辐射得热、温差传热与冬季朝向修正，当前朝向分布是推断值；请设计人核对窗墙对应关系并在 room JSON 为每项 wall 写 orient（例如 "E"/"S"/"W"/"N"）；05 不会自动补。`,
        `envelope.wall 缺 orient 的项：${missingOrientation.map((w) => `F=${displayNumber(finiteNumber(w.F) as number)} m²`).join('、')}`,
      ),
    )
  }

  // (f) 冬季 t_w 口径：输入 twn 与城市气象库的冬季空调室外计算温度不一致。
  const twn = finiteNumber(winter?.twn)
  const cityTemps = options.cityTemps ?? null
  if (twn !== null && cityTemps && cityTemps.acTempC !== null) {
    const ac = cityTemps.acTempC
    if (Math.abs(twn - ac) > 1e-9) {
      const heating = cityTemps.heatingTempC
      const isHeating = heating !== null && Math.abs(twn - heating) < 1e-9
      const cityName = typeof raw.city === 'string' && raw.city.trim() ? raw.city.trim() : '该城市'
      const direction = twn > ac ? '偏低' : '偏高'
      warnings.push(
        warning(
          ROOM_SHEET_WARNING_CODES.winterTwnCaliber,
          'input',
          `${cityName}冬季室外计算温度口径：输入 winter.twn=${displayNumber(twn)}℃${isHeating ? ' 与城市气象库的供暖室外计算温度 heating_temp_C 相同' : ''}，而已安装 room-load-detail 1.7.1 的技能口径要求冬季 t_w 用冬季空调室外计算温度（该城市气象库 ac_temp_C=${displayNumber(ac)}℃）。生成器仍按输入 ${displayNumber(twn)}℃ 计算，冬季围护与冷风渗透负荷相对空调口径${direction}。请设计人确认应采用的室外计算温度口径并在 room JSON 中修正 winter.twn；05 不会自动改成 ${displayNumber(ac)}。`,
          `room.winter.twn=${displayNumber(twn)}${heating !== null ? `, heating_temp_C=${displayNumber(heating)}` : ''}, ac_temp_C=${displayNumber(ac)}`,
        ),
      )
    }
  }

  return warnings
}

/** 解析生成器 stdout 中以 `!` 开头的告警原文（去掉前缀与首尾空白）。 */
export function parseGeneratorWarningLines(stdout: string): string[] {
  const lines: string[] = []
  for (const line of stdout.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const match = /^\s*!\s+(\S.*?)\s*$/.exec(line)
    if (match && match[1]) lines.push(match[1])
  }
  return lines
}

interface GeneratorWarningClass {
  code: string
  /** 与 05 前置检查同码的类别（生成器原文只作为证据补充，不重复成两条）。 */
  shared: boolean
}

/** 把生成器原文归类到稳定告警码；不能识别的 `!` 行一律保留为 generator.unclassified。 */
export function classifyGeneratorWarning(text: string): GeneratorWarningClass {
  if (/未给净高/.test(text)) return { code: ROOM_SHEET_WARNING_CODES.roomHeightMissing, shared: true }
  if (/外墙没有写朝向/.test(text)) return { code: ROOM_SHEET_WARNING_CODES.wallOrientationInferred, shared: true }
  if (/^h_w\s+用\s+JSON\s*给的/.test(text) || (/h_w/.test(text) && /重算/.test(text))) {
    return { code: ROOM_SHEET_WARNING_CODES.freshEnthalpyRecomputed, shared: false }
  }
  if (/冷风渗透/.test(text) && /参数表|留空/.test(text)) {
    return { code: ROOM_SHEET_WARNING_CODES.infiltrationParamsMerged, shared: false }
  }
  return { code: ROOM_SHEET_WARNING_CODES.generatorUnclassified, shared: false }
}

function generatorWarningMessage(code: string, text: string): string {
  switch (code) {
    case ROOM_SHEET_WARNING_CODES.roomHeightMissing:
      return `生成器告警：${text}。实际冬季房高附加按 0 计、换气体积按面积×3.3 估算；请设计人补充净高。`
    case ROOM_SHEET_WARNING_CODES.wallOrientationInferred:
      return `生成器告警：${text}。外墙朝向是由窗朝向推断的，请设计人为每项 wall 写明 orient。`
    case ROOM_SHEET_WARNING_CODES.freshEnthalpyRecomputed:
      return `生成器复核新风焓：房间 JSON 自带的 h_w 与按温度、含湿量重算的值不同，实际新风负荷按重算值计算，JSON 给出的焓值被忽略（原文：${text}）。焓差直接改变新风显热/潜热或冬季新风热负荷；请设计人确认室外温湿度与所填 h_w 的取值口径。`
    case ROOM_SHEET_WARNING_CODES.infiltrationParamsMerged:
      return `生成器的呈现口径提示（原文：${text}）。冬季冷风渗透合计 Q 写入参数表 D52(Q)/C59，而 l1/a1/b/ΔCf 等逐项参数格留空并注明；公式与数值已通过 verify，但查阅计算书时不要把留空的参数格误读为漏填。请审阅人知悉并按需在设计说明中交代。`
    default:
      return `生成器告警：${text}。该提示尚未被 05 归类，请按原文核对生成器口径与房间输入，必要时由设计人确认后重新生成；它不计入 verify 的公式失败。`
  }
}

/**
 * 合并生成器 stdout 的告警：
 *  - 与前置检查同码的（缺净高 / 外墙朝向）：不重复计条，把生成器原文追加进该条 evidence；
 *  - 其余 `!` 行：按类别追加为 source='generator' 的警告，原文始终保留在 evidence；
 *  - 生成器若在 05 前置检查之外报了缺净高/朝向（防御性）：仍追加，不丢告警。
 * 返回传入的 warnings 数组（原地追加）以便调用方继续使用。
 */
export function mergeGeneratorWarnings(warnings: RoomSheetWarning[], stdout: string): RoomSheetWarning[] {
  for (const text of parseGeneratorWarningLines(stdout)) {
    const cls = classifyGeneratorWarning(text)
    if (cls.shared) {
      const existing = warnings.find((w) => w.code === cls.code)
      if (existing) {
        const marker = `生成器原文：${text}`
        if (!existing.evidence || !existing.evidence.includes(marker)) {
          existing.evidence = existing.evidence ? `${existing.evidence}｜${marker}` : marker
        }
        continue
      }
      warnings.push(warning(cls.code, 'generator', generatorWarningMessage(cls.code, text), text))
      continue
    }
    // 同一原文只收一次（防御重复打印）；不同房间的内容不同，本来就会各自记录。
    if (warnings.some((w) => w.code === cls.code && w.evidence === text)) continue
    warnings.push(warning(cls.code, 'generator', generatorWarningMessage(cls.code, text), text))
  }
  return warnings
}

/**
 * 05 生成一间房时的完整口径评估：前置检查（raw + 城市库温度）→ 合并生成器 stdout 告警。
 * 只读，不修改 raw。
 */
export function collectRoomSheetWarnings(input: {
  raw: Record<string, unknown>
  stdout?: string
  cityTemps?: CityWinterTemps | null
}): RoomSheetWarning[] {
  const warnings = precheckRoomInput(input.raw, { cityTemps: input.cityTemps ?? null })
  if (input.stdout) mergeGeneratorWarnings(warnings, input.stdout)
  return warnings
}

/** 由 warnings 得到对外口径信息：needsReview 是派生值，不单独维护。 */
export function reviewInfoFromWarnings(warnings: RoomSheetWarning[]): RoomSheetReviewInfo {
  const copy = warnings.map((w) => ({ ...w }))
  return { warnings: copy, needsReview: copy.length > 0 }
}

const LEGACY_RECORD_WARNING: RoomSheetWarning = {
  code: ROOM_SHEET_WARNING_CODES.legacyRecordUnassessed,
  source: 'record',
  message:
    '该记录由旧版 05 生成，没有保存生成时的输入口径与生成器告警评估，无法确认是否存在未确认假设。verify_detail 通过只说明公式、表结构和内部一致性通过，不等于业务口径已确认。请重新生成该房间（不会改动输入）以取得口径评估。',
}

/**
 * 从落盘记录恢复口径信息（读取、状态评估、复用任务、导出共用）：
 *  - 旧记录（无 warnings 字段）：追加一条 record 来源告警并置 needsReview=true，不谎称“无保留通过”；
 *  - 新记录：直接使用落盘的 warnings；needsReview 以 warnings 有无为准，若落盘标了 needsReview=true 也保守地保留。
 * 记录校验（recordShapeProblem）已保证 warnings 条目的形状；这里再防御一次。
 */
export function reviewInfoFromRecord(record: RoomSheetRecord): RoomSheetReviewInfo {
  const rawWarnings = Array.isArray(record.warnings) ? record.warnings : undefined
  if (!rawWarnings) {
    return reviewInfoFromWarnings([LEGACY_RECORD_WARNING])
  }
  const warnings: RoomSheetWarning[] = []
  for (const item of rawWarnings) {
    if (!isRecord(item) || typeof item.code !== 'string' || typeof item.message !== 'string') continue
    const source: RoomSheetWarning['source'] =
      item.source === 'input' || item.source === 'generator' || item.source === 'record' ? item.source : 'record'
    warnings.push({
      code: item.code,
      source,
      message: item.message,
      ...(typeof item.evidence === 'string' ? { evidence: item.evidence } : {}),
    })
  }
  const needsReview = warnings.length > 0 || record.needsReview === true
  return { warnings, needsReview }
}
