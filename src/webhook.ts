import { createHash, createHmac } from 'node:crypto'
import { formatReport, type IReport } from './diff.ts'
import type { openStorage } from './storage.ts'

const platforms = {
  wecom: { name: '企微', host: 'qyapi.weixin.qq.com', path: /^\/cgi-bin\/webhook\/send$/, key: 'key' },
  feishu: { name: '飞书', host: 'open.feishu.cn', path: /^\/open-apis\/bot\/v2\/hook\/[\w-]+$/, key: '' },
  dingtalk: { name: '钉钉', host: 'oapi.dingtalk.com', path: /^\/robot\/send$/, key: 'access_token' }
}

export interface IWebhook {
  platform: keyof typeof platforms
  id: string
  url: string
  secret: string
}

export const readWebhooks = (input: Record<string, unknown>) => {
  const hooks: IWebhook[] = []
  for (const platform of Object.keys(platforms) as IWebhook['platform'][]) {
    const { host, path, key, name } = platforms[platform]
    const value = input[platform + 'WebhookUrl']
    if (value == null || value === '') continue
    const url = typeof value === 'string' && URL.parse(value.trim())
    if (!url || url.origin !== 'https://' + host || url.username || url.password || url.hash ||
        !path.test(url.pathname) || (key && !url.searchParams.get(key)?.trim())) {
      throw new Error(`请检查${name}的 ${platform}WebhookUrl，需填写官方机器人 HTTPS 地址。`)
    }
    const secret = platform === 'wecom' ? '' : input[platform + 'Secret'] ?? ''
    if (typeof secret !== 'string') throw new Error(`请检查${name}的加签密钥。`)
    const id = createHash('sha256').update(url.href).digest('hex')
    hooks.push({ platform, id, url: url.href, secret: secret.trim() })
  }
  return hooks
}

// 文本按 UTF-8 字节数拆分，优先保留整条接口报告。每段均带 Apifox 关键词。
export const messages = (reports: IReport[], time: string, credentials: string[]) => {
  const parts: string[] = []
  let part = ''
  const limit = 1900
  for (const report of reports) {
    let text = formatReport(report)
    for (const value of credentials) if (value) text = text.replaceAll(value, '[已隐藏]')
    text = text.replace(/Bearer\s+[\w.+/=-]+/gi, 'Bearer [已隐藏]')
      .replace(/<at\b/gi, '＜at').replace(/@all\b/gi, '＠all')
    if (part && Buffer.byteLength(part + '\n\n' + text) > limit) {
      parts.push(part)
      part = ''
    }
    if (part) part += '\n\n'
    let size = Buffer.byteLength(part)
    for (const char of text) {
      const bytes = Buffer.byteLength(char)
      if (size + bytes > limit) {
        parts.push(part)
        part = ''
        size = 0
      }
      part += char
      size += bytes
    }
  }
  if (part) parts.push(part)
  const title = `Apifox 接口变更 · ${reports.length} 个接口 · ${new Date(time).toLocaleString('zh-CN')}`
  return parts.map((body, i) => `${title}${parts.length > 1 ? ` (${i + 1}/${parts.length})` : ''}\n${body}`)
}

const send = async (hook: IWebhook, content: string) => {
  const url = new URL(hook.url)
  const { platform, secret } = hook
  const now = Date.now()
  const text = { msgtype: 'text', text: { content } }
  const feishu = { msg_type: 'text', content: { text: content } }
  let body: object = platform === 'feishu' ? feishu : text

  // 飞书用秒级时间戳参与密钥构造，钉钉用毫秒级时间戳并将签名放在 URL 上。
  if (secret && platform === 'feishu') {
    const timestamp = String(Math.floor(now / 1000))
    const sign = createHmac('sha256', timestamp + '\n' + secret).digest('base64')
    body = { ...feishu, timestamp, sign }
  }
  if (secret && platform === 'dingtalk') {
    const sign = createHmac('sha256', secret).update(now + '\n' + secret).digest('base64')
    url.searchParams.set('timestamp', String(now))
    url.searchParams.set('sign', sign)
  }
  const response = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    signal: AbortSignal.timeout(10000), redirect: 'error'
  })
  if (!response.ok) return `HTTP ${response.status}`
  const result = await response.json()
  const code = platform === 'feishu' ? result.code ?? result.StatusCode : result.errcode
  if (code !== 0 && code !== '0') return Number.isInteger(code) ? `平台错误码 ${code}` : '响应格式异常'
}

type TQueue = Pick<ReturnType<typeof openStorage>, 'pending' | 'acknowledge'>

export const deliver = async (store: TQueue, hooks: IWebhook[], accessToken: string) => {
  const credentials = [accessToken, ...hooks.flatMap(hook => [hook.url, hook.secret])]
  // 各平台独立推进，超时或失败后只重试该目标尚未确认的分段。
  const results = await Promise.all(hooks.map(async hook => {
    const name = platforms[hook.platform].name
    let sent = 0
    try {
      while (sent < 10) {
        const item = store.pending(hook.id)
        if (!item) break
        const parts = messages(item.reports, item.time, credentials)
        if (item.next >= parts.length) {
          store.acknowledge(hook.id, item.id, item.next, true)
          continue
        }
        for (let i = item.next; i < parts.length && sent < 10; i++) {
          const failure = await send(hook, parts[i])
          if (failure) {
            console.error(`${name}推送失败（${failure}），下次检查重试。`)
            return false
          }
          store.acknowledge(hook.id, item.id, i + 1, i + 1 === parts.length)
          sent++
        }
      }
      if (sent) console.log(`${name}已推送 ${sent} 条消息。`)
      if (sent === 10 && store.pending(hook.id)) console.log(`${name}仍有待发消息，下次检查继续。`)
      return true
    } catch {
      // 网络异常可能携带完整 Webhook 地址，不能直接输出。
      console.error(`${name}推送未确认，请检查网络、机器人配置及本地存储。下次检查重试。`)
      return false
    }
  }))
  return results.every(Boolean)
}
