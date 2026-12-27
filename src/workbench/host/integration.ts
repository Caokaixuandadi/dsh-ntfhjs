import type { WorkbenchDataBackend } from '../contracts/api.js'
import type { HostContextLike } from './index.js'

/**
 * 09 的唯一后端装配点。
 *
 * 01 底座故意返回 null：未装配时界面得到 BACKEND_UNAVAILABLE，而不是伪造数据。
 * 09 在这里把 02–05 的宿主服务组合成一个 WorkbenchDataBackend（或返回 null 并稍后
 * 通过 getInstalledWorkbenchHost(ctx)?.setBackend(...) 注入）。不要把模拟适配器接到这里。
 */
export function integrateWorkbenchBackend(_ctx: HostContextLike): WorkbenchDataBackend | null {
  return null
}
