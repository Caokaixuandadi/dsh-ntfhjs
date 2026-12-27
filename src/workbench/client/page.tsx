import { useEffect, useState } from 'react'
import type { WorkbenchApi } from '../contracts/api.js'
import { isWorkbenchError } from '../contracts/errors.js'
import { createWorkbenchClient } from './transport.js'

const defaultApi = createWorkbenchClient()

type BridgeState =
  | { state: 'checking' }
  | { state: 'ready' }
  | { state: 'waiting'; message: string }
  | { state: 'error'; message: string }

const labelPrimary = 'var(--dsw-alias-label-primary, CanvasText)'
const labelSecondary = 'var(--dsw-alias-label-secondary, color-mix(in srgb, CanvasText 72%, transparent))'
const labelTertiary = 'var(--dsw-alias-label-tertiary, color-mix(in srgb, CanvasText 52%, transparent))'
const cardBackground = 'var(--dsw-alias-bg-layer-2, color-mix(in srgb, CanvasText 4%, transparent))'
const softBorder = 'var(--dsw-alias-border-tertiary, color-mix(in srgb, CanvasText 14%, transparent))'

/** 左侧栏图标也使用同一个线稿，保证深浅主题都随 currentColor 变化。 */
export function WorkbenchIcon({ size = 20 }: { size?: number; active?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="18" height="18" rx="4" />
      <path d="M7.5 8h5.5M7.5 12h3M7.5 16h3" />
      <path d="m14.4 12.3 1.6 1.6 3-3.2" />
    </svg>
  )
}

function BridgeBadge({ bridge }: { bridge: BridgeState }) {
  const tone =
    bridge.state === 'ready'
      ? { color: '#1c9a6b', label: '底座已连接' }
      : bridge.state === 'waiting'
        ? { color: '#d18a28', label: '界面已加载 · 业务后端待接入' }
        : bridge.state === 'error'
          ? { color: '#d25050', label: '底座响应异常' }
          : { color: '#7a8aa3', label: '正在检查工作台底座…' }
  return (
    <div role="status" aria-live="polite" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 9, color: labelPrimary, fontSize: 14, fontWeight: 600 }}>
        <span
          aria-hidden="true"
          style={{
            width: 8,
            height: 8,
            borderRadius: 99,
            background: tone.color,
            boxShadow: `0 0 0 4px color-mix(in srgb, ${tone.color} 16%, transparent)`,
            flex: '0 0 auto',
          }}
        />
        {tone.label}
      </div>
      {'message' in bridge && (
        <div style={{ color: labelTertiary, fontSize: 12.5, lineHeight: 1.65, paddingLeft: 17 }}>{bridge.message}</div>
      )}
    </div>
  )
}

export interface WorkbenchPageProps {
  /** 默认就是生产传输门面；只有测试/开发预览才会显式传入模拟适配器。 */
  api?: WorkbenchApi
}

/**
 * 原生主工作区占位页：只确认底座挂载与连接状态。
 * 工程列表、阶段、简略表和计算书界面由 06–08 通过 WorkbenchApi 接入。
 */
export function WorkbenchPage({ api = defaultApi }: WorkbenchPageProps = {}) {
  const [bridge, setBridge] = useState<BridgeState>({ state: 'checking' })

  useEffect(() => {
    let alive = true
    api
      .listProjects()
      .then(() => {
        if (alive) setBridge({ state: 'ready' })
      })
      .catch((error: unknown) => {
        if (!alive) return
        const message = isWorkbenchError(error) ? error.message : '工作台后端暂时不可用。'
        if (isWorkbenchError(error) && error.code === 'BACKEND_UNAVAILABLE') {
          setBridge({ state: 'waiting', message })
        } else {
          setBridge({ state: 'error', message })
        }
      })
    return () => {
      alive = false
    }
  }, [api])

  return (
    <div
      data-workbench-shell="ntfhjs.workbench"
      style={{
        boxSizing: 'border-box',
        height: '100%',
        minHeight: 0,
        overflow: 'auto',
        padding: 'clamp(22px, 4.5vw, 56px)',
        color: labelPrimary,
        background:
          'radial-gradient(1100px 440px at 12% -12%, color-mix(in srgb, #3579f6 13%, transparent), transparent 62%), var(--dsw-alias-bg-base, transparent)',
      }}
    >
      <main style={{ maxWidth: 920, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 26 }}>
        <section
          style={{
            border: `1px solid ${softBorder}`,
            borderRadius: 22,
            padding: 'clamp(22px, 4vw, 40px)',
            background: 'var(--dsw-alias-bg-layer-1, color-mix(in srgb, CanvasText 2%, transparent))',
            boxShadow: '0 18px 48px color-mix(in srgb, #172554 7%, transparent)',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 18, flexWrap: 'wrap' }}>
            <div
              aria-hidden="true"
              style={{
                width: 62,
                height: 62,
                borderRadius: 18,
                display: 'grid',
                placeItems: 'center',
                color: '#ffffff',
                background: 'linear-gradient(135deg, #3279f0 0%, #1a9a9d 100%)',
                boxShadow: '0 10px 26px rgba(43, 120, 220, .28)',
                flex: '0 0 auto',
              }}
            >
              <WorkbenchIcon size={32} />
            </div>
            <div style={{ minWidth: 220, flex: '1 1 280px' }}>
              <div
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  padding: '4px 10px',
                  borderRadius: 99,
                  fontSize: 12,
                  letterSpacing: '.08em',
                  fontWeight: 600,
                  color: 'var(--dsw-alias-brand-primary, #2f76e8)',
                  background: 'color-mix(in srgb, #3279f0 10%, transparent)',
                  marginBottom: 13,
                }}
              >
                基础底座 · 占位页
              </div>
              <h1 style={{ margin: 0, fontSize: 'clamp(25px, 4vw, 36px)', fontWeight: 700, letterSpacing: '-.02em', lineHeight: 1.22 }}>
                负荷计算工作台
              </h1>
              <p style={{ margin: '12px 0 0', color: labelSecondary, fontSize: 15, lineHeight: 1.75, maxWidth: 610 }}>
                从图纸准备到工程计算书的八步工作流，将在这里逐步展开。当前页面只负责确认工作台底座已经加载，并连接到宿主服务。
              </p>
            </div>
          </div>

          <div
            style={{
              marginTop: 28,
              padding: '16px 18px',
              borderRadius: 14,
              background: cardBackground,
              border: `1px solid ${softBorder}`,
            }}
          >
            <BridgeBadge bridge={bridge} />
          </div>
        </section>

        <section
          aria-label="后续接入的模块"
          style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}
        >
          {[
            { index: '01', title: '工程库', detail: '新建与绑定工程' },
            { index: '02', title: '八步流程', detail: '阶段指引与人工确认' },
            { index: '03', title: '简略表与计算书', detail: '逐间计算、导出与打开' },
          ].map((item) => (
            <div
              key={item.index}
              style={{
                border: `1px solid ${softBorder}`,
                borderRadius: 15,
                padding: '16px 16px 15px',
                background: 'color-mix(in srgb, CanvasText 1.5%, transparent)',
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12 }}>
                <span style={{ fontSize: 11.5, fontWeight: 700, letterSpacing: '.08em', color: labelTertiary }}>{item.index}</span>
                <span
                  style={{
                    fontSize: 11,
                    padding: '2px 7px',
                    borderRadius: 99,
                    border: `1px solid ${softBorder}`,
                    color: labelTertiary,
                  }}
                >
                  后续接入
                </span>
              </div>
              <div style={{ fontSize: 15, fontWeight: 650, color: labelPrimary }}>{item.title}</div>
              <div style={{ marginTop: 4, fontSize: 12.5, color: labelTertiary, lineHeight: 1.6 }}>{item.detail}</div>
            </div>
          ))}
        </section>

        <footer style={{ color: labelTertiary, fontSize: 12, lineHeight: 1.7, padding: '0 2px' }}>
          此页是任务 01 的底座占位页，不包含真实业务界面。后续模块接入后，这里会显示工程与负荷计算工作流。
        </footer>
      </main>
    </div>
  )
}

export default WorkbenchPage
