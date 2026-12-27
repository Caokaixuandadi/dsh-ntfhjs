import type { WorkbenchPageProps } from './page.js'
import { WorkbenchIcon, WorkbenchPage } from './page.js'
import { installDefaultDirectoryPicker, type DirectoryPickerContext } from './directory-picker.js'

/** main key 与 sidebar.panellist id 必须相同，侧栏点击才会选中这个原生主工作区。 */
export const WORKBENCH_PANEL_ID = 'ntfhjs.workbench' as const

/** 依赖 owner 包先加载；DSH client 加载器也会根据 package.json 的 dsh.client.inject 排依赖。 */
export const inject = ['slots', 'layout'] as const

interface WorkbenchSlotContext extends DirectoryPickerContext {
  slots: {
    inject(slot: string, register: () => () => void): () => void
    register(
      options: Record<string, unknown>,
      component: (props: any) => unknown,
    ): () => void
  }
}

export function apply(ctx: WorkbenchSlotContext): void {
  // 可选接入 DSH 的文件夹选择器：本机桌面/本机 Web 会显示“选择文件夹…”；
  // 没有该服务的宿主（远程浏览、旧版 DSH）继续使用手动输入，功能不缺失。
  installDefaultDirectoryPicker(ctx)
  ctx.effect(
    () =>
      ctx.slots.inject('main', () =>
        ctx.slots.register(
          {
            name: 'main',
            key: WORKBENCH_PANEL_ID,
          },
          WorkbenchPage as (props: any) => unknown,
        ),
      ),
    'dsh-ntfhjs: workbench main page',
  )
  ctx.effect(
    () =>
      ctx.slots.inject('sidebar.panellist', () =>
        ctx.slots.register(
          {
            name: 'sidebar.panellist',
            id: WORKBENCH_PANEL_ID,
            order: 30,
            label: () => '负荷计算工作台',
          },
          WorkbenchIcon as (props: any) => unknown,
        ),
      ),
    'dsh-ntfhjs: workbench sidebar entry',
  )
}

export { WorkbenchIcon, WorkbenchPage }
export { createWorkbenchClient } from './transport.js'
export type { WorkbenchPageProps }
export type { DirectoryPicker } from '../ui/directory-choice.js'
export default { apply, inject }
