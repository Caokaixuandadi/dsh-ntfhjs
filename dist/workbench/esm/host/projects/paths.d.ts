/**
 * 02 项目库在插件工作台数据区内的文件约定。
 *
 * 工作台数据根由 {@link resolveWorkbenchDataDir} 按宿主运行环境推导，不写死任何开发机绝对路径：
 *   - 显式 dataDir（测试/自定义部署）优先；
 *   - 否则按插件配置的 pluginDataDir（等同 index.js 的 config.dataDir）追加 workbench；
 *   - 否则按 DSH_HOME（再退回 ~/.dsh）下的 ntfhjs/workbench，与 index.js 的 dataDir(config) 规则一致。
 */
export declare const DSH_PLUGIN_DIR_NAME = "ntfhjs";
export declare const WORKBENCH_DATA_DIR_NAME = "workbench";
/** 工作台数据根下的布局。 */
export declare const PROJECT_CATALOG_FILE_NAME = "projects.json";
export declare const PROJECT_CATALOG_BACKUP_FILE_NAME = "projects.json.bak";
export declare const PROJECT_STATE_DIR_NAME = "state";
export declare const PROJECT_QUARANTINE_DIR_NAME = "backups";
export declare const PROJECT_CATALOG_SCHEMA_VERSION = 1;
export declare const PROJECT_ID_PREFIX = "prj_";
export declare const PROJECT_ID_PATTERN: RegExp;
export declare const PROJECT_NAME_MAX_LENGTH = 100;
export interface WorkbenchDataDirOptions {
    /** 工作台数据根目录直接覆盖（最高优先级；测试或自定义部署）。相对值按 cwd 解析后仍落在解析结果。 */
    dataDir?: string;
    /** 插件数据根，等同 index.js 的 config.dataDir；工作台数据落在 `<pluginDataDir>/workbench`。 */
    pluginDataDir?: string;
    /** DSH 主目录；默认取 env.DSH_HOME，再退回 ~/.dsh。工作台数据落在 `<dshHome>/ntfhjs/workbench`。 */
    dshHome?: string;
    /** 环境变量来源；默认 process.env。 */
    env?: Readonly<Record<string, string | undefined>>;
}
/**
 * 解析本插件自己的工作台数据根目录（存放项目库目录文件与各项目状态作用域）。
 * 该目录由宿主运行时环境推导，是项目元数据唯一的写入位置；用户工程目录只读或按需创建，从不写元数据。
 */
export declare function resolveWorkbenchDataDir(options?: WorkbenchDataDirOptions): string;
/** 路径比较键：绝对化；Windows 下大小写不敏感（另由 realpath 处理符号链接/短名等别名）。 */
export declare function pathIdentity(value: string): string;
export declare function isWindows(): boolean;
/** 判断 candidate 是否就是 parent 或位于 parent 之内（按路径比较键）。 */
export declare function isSameOrInsideDirectory(candidate: string, parent: string): boolean;
/**
 * 校验并规范化新建项目名称：去首尾空格后非空、无控制字符、长度（按 Unicode 码点）不超过
 * PROJECT_NAME_MAX_LENGTH；返回 trim 后的存储值（内部空白保留原样）。
 */
export declare function normalizeProjectNameInput(value: unknown): string;
/** 名称判重键：去首尾空格、Unicode NFC、不区分大小写（避免 Windows 用户眼里的“同名”绕过）。 */
export declare function nameConflictKey(name: string): string;
/**
 * 校验并规范化工程目录输入：
 *   - 必须是绝对路径、合法路径字符（Windows 盘符/UNC、拒绝 * ? < > " | 与控制字符等）；
 *   - 相对路径、设备路径、磁盘根目录明确拒绝；
 *   - 返回 path.resolve 后的绝对路径（去尾斜杠、消解 . 与 .. 段）。
 */
export declare function normalizeProjectDirectoryInput(value: unknown): string;
/** projectId 作为入参的形状校验；只要求非空文本，是否存在于目录由调用方查表。 */
export declare function assertProjectIdInput(projectId: unknown): asserts projectId is string;
/**
 * 校验项目工作台状态作用域内的文件名：只允许单层文件名，禁止分隔符、路径跳转、
 * 控制字符与 Windows 非法字符。绝不把调用方给的名字直接拼进任意路径。
 */
export declare function normalizeStateFileName(name: unknown): string;
