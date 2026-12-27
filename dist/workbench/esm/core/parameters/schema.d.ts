import type { JsonValue, ParameterField, ParameterIssue, ParameterSuggestion } from '../../contracts/types.js';
/** 内部定义：字段元数据直接来自真实 v7 / v18 模板首表第 4/5 行与数据验证。 */
export interface AdapterRowInput {
    id: string;
    rowNumber: number;
    active: boolean;
    values: Record<string, JsonValue | null>;
    readonlyFields: string[];
}
export interface ParameterAdapter {
    kind: 'enclosure' | 'heat';
    title: string;
    version: string;
    workbookFileName: string;
    sheetName: string;
    firstRow: number;
    lastRow: number;
    fields: ParameterField[];
    computedColumns: string[];
    countableFunctions: string[];
    isActive(values: Record<string, JsonValue | null>): boolean;
    optionsFor(fieldKey: string, values: Record<string, JsonValue | null>): string[];
    normalize(fieldKey: string, value: JsonValue | undefined): JsonValue | null;
    validate(rows: AdapterRowInput[]): Array<ParameterIssue & {
        active?: boolean;
    }>;
    suggestionsFor(row: AdapterRowInput): ParameterSuggestion[];
}
export declare const W = "W/(m\u00B2\u00B7K)";
export declare const DOOR_TYPES: string[];
export declare const ENCLOSURE_DEFAULTS: Record<string, JsonValue>;
export declare const HEAT_DEFAULTS: Record<string, JsonValue>;
export declare const HEAT_BUILDING_TYPES: string[];
export declare const HEAT_FUNCTIONS: Record<string, string[]>;
export declare const LABOR_LEVELS: string[];
export declare const HEAT_Z_OPTIONS: string[];
export declare const TIME_SLOTS: string[];
declare const enclosureFields: ParameterField[];
declare const heatFields: ParameterField[];
declare function isCountableFunction(functionName: JsonValue | null | undefined): boolean;
declare function numeric(value: JsonValue | null | undefined): number | null;
export declare const ENCLOSURE_ADAPTER: ParameterAdapter;
export declare const HEAT_ADAPTER: ParameterAdapter;
export declare const PARAMETER_ADAPTERS: {
    readonly enclosure: ParameterAdapter;
    readonly heat: ParameterAdapter;
};
export declare function adapterFor(kind: 'enclosure' | 'heat'): ParameterAdapter;
export declare function isCountableFunctionName(value: JsonValue | null | undefined): boolean;
export { heatFields, enclosureFields, numeric as finiteNumber, isCountableFunction };
