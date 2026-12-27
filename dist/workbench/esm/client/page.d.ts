import type { WorkbenchApi } from '../contracts/api.js';
import type { DirectoryPicker } from '../ui/directory-choice.js';
/** 左侧栏图标也使用同一个线稿，保证深浅主题都随 currentColor 变化。 */
export declare function WorkbenchIcon({ size }: {
    size?: number;
    active?: boolean;
}): import("react").JSX.Element;
export interface WorkbenchPageProps {
    /** 默认就是生产传输门面；只有测试/开发预览才会显式传入模拟适配器。 */
    api?: WorkbenchApi;
    /**
     * 文件夹选择器。不传时使用 client 插件从 DSH 注入的默认实现；显式传 null
     * 可关闭选择按钮（保留手动填写），供没有原生选择能力的宿主/测试使用。
     */
    pickDirectory?: DirectoryPicker | null;
}
/**
 * 09 组装后的工作台主页面：
 *   项目库（06）→ 点击工程 → 详情内的八步流程（07）与结果出书（08）→ 返回项目库。
 *
 * 页面只持有“当前工程 id”这一项导航状态；所有业务状态仍归三个模块组件，经同一个
 * WorkbenchApi 访问宿主。这里不读写文件、不生成假数据，也不复制它们的业务规则。
 */
export declare function WorkbenchPage({ api, pickDirectory }?: WorkbenchPageProps): import("react").JSX.Element;
export default WorkbenchPage;
