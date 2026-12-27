import http from 'node:http'
import { once } from 'node:events'

/** 启动只监听 127.0.0.1 随机端口的真实 HTTP 服务，用真实 fetch 走完整 JSON 传输。 */
export async function startRpcServer(handler) {
  const server = http.createServer((req, res) => {
    Promise.resolve(handler(req, res)).catch((error) => {
      if (!res.headersSent) res.statusCode = 500
      res.end(JSON.stringify({ crash: String(error) }))
    })
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('测试服务未取得端口')
  const base = `http://127.0.0.1:${address.port}`
  return {
    base,
    rpc(payload) {
      return fetch(`${base}/__ntfhjs/workbench/rpc`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
    },
    async close() {
      server.closeAllConnections?.()
      server.close()
      await once(server, 'close')
    },
  }
}
