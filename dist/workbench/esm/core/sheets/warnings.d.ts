import type { RoomSheetReviewInfo, RoomSheetRecord, RoomSheetWarning } from './types.js';
/** 稳定的机读告警码。改字面量视为接口变更，请同步测试与 README。 */
export declare const ROOM_SHEET_WARNING_CODES: {
    readonly useHoursMissing: "input.use_hours.missing";
    readonly legacyHourlyFieldsIgnored: "input.legacy_hourly_fields.ignored";
    readonly lightingN0Mismatch: "input.lighting.n0_mismatch";
    readonly roomHeightMissing: "input.room_height.missing";
    readonly wallOrientationInferred: "input.wall_orientation.inferred";
    readonly winterTwnCaliber: "input.winter.twn_caliber";
    readonly freshEnthalpyRecomputed: "generator.fresh_enthalpy.recomputed";
    readonly infiltrationParamsMerged: "generator.infiltration_params_merged";
    readonly generatorUnclassified: "generator.unclassified";
    readonly legacyRecordUnassessed: "record.legacy_unassessed";
};
/** 城市气象库中与冬季 t_w 口径相关的两个温度（℃）。 */
export interface CityWinterTemps {
    /** 冬季空调室外计算温度（技能要求的 t_w 口径）。 */
    acTempC: number | null;
    /** 冬季供暖室外计算温度（旧输入常见的误用口径）。 */
    heatingTempC: number | null;
}
/**
 * 只读解析城市气象库，取该城市的冬季空调/供暖室外计算温度。
 * 任何失败（文件不存在、JSON 损坏、城市找不到）都返回 null：口径检查只是附加提示，绝不阻断生成。
 */
export declare function lookupCityWinterTemps(cityDatabaseFile: unknown, city: unknown): Promise<CityWinterTemps | null>;
export interface RoomSheetPrecheckOptions {
    /** 已解析的城市气象库冬季温度；为 null/undefined 时跳过 twn 口径比对。 */
    cityTemps?: CityWinterTemps | null;
}
/**
 * 05 自己的前置检查（纯函数，只读 raw）。返回的每条告警说明：实际采用什么、影响什么、请谁确认。
 * 这些检查不会修改 raw，也不会因告警而阻止生成或把 verify 判失败。
 */
export declare function precheckRoomInput(raw: Record<string, unknown>, options?: RoomSheetPrecheckOptions): RoomSheetWarning[];
/** 解析生成器 stdout 中以 `!` 开头的告警原文（去掉前缀与首尾空白）。 */
export declare function parseGeneratorWarningLines(stdout: string): string[];
interface GeneratorWarningClass {
    code: string;
    /** 与 05 前置检查同码的类别（生成器原文只作为证据补充，不重复成两条）。 */
    shared: boolean;
}
/** 把生成器原文归类到稳定告警码；不能识别的 `!` 行一律保留为 generator.unclassified。 */
export declare function classifyGeneratorWarning(text: string): GeneratorWarningClass;
/**
 * 合并生成器 stdout 的告警：
 *  - 与前置检查同码的（缺净高 / 外墙朝向）：不重复计条，把生成器原文追加进该条 evidence；
 *  - 其余 `!` 行：按类别追加为 source='generator' 的警告，原文始终保留在 evidence；
 *  - 生成器若在 05 前置检查之外报了缺净高/朝向（防御性）：仍追加，不丢告警。
 * 返回传入的 warnings 数组（原地追加）以便调用方继续使用。
 */
export declare function mergeGeneratorWarnings(warnings: RoomSheetWarning[], stdout: string): RoomSheetWarning[];
/**
 * 05 生成一间房时的完整口径评估：前置检查（raw + 城市库温度）→ 合并生成器 stdout 告警。
 * 只读，不修改 raw。
 */
export declare function collectRoomSheetWarnings(input: {
    raw: Record<string, unknown>;
    stdout?: string;
    cityTemps?: CityWinterTemps | null;
}): RoomSheetWarning[];
/** 由 warnings 得到对外口径信息：needsReview 是派生值，不单独维护。 */
export declare function reviewInfoFromWarnings(warnings: RoomSheetWarning[]): RoomSheetReviewInfo;
/**
 * 从落盘记录恢复口径信息（读取、状态评估、复用任务、导出共用）：
 *  - 旧记录（无 warnings 字段）：追加一条 record 来源告警并置 needsReview=true，不谎称“无保留通过”；
 *  - 新记录：直接使用落盘的 warnings；needsReview 以 warnings 有无为准，若落盘标了 needsReview=true 也保守地保留。
 * 记录校验（recordShapeProblem）已保证 warnings 条目的形状；这里再防御一次。
 */
export declare function reviewInfoFromRecord(record: RoomSheetRecord): RoomSheetReviewInfo;
export {};
