import { readFileSync } from 'node:fs'
import { readWebhooks, type IWebhook } from './webhook.ts'

export interface IConfig {
  projectId: string
  accessToken: string
  folderIds: string[]
  intervalMinutes: number
  webhooks: IWebhook[]
}

const isId = (value: unknown) => (typeof value === 'string' || Number.isSafeInteger(value)) && /^[1-9]\d*$/.test(String(value))

export const readConfig = (file: URL, mode: string): IConfig => {
  let input
  try {
    input = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    throw new Error('请根据 README.md 检查本地 config.json 文件和 JSON 格式。')
  }
  if (!isId(input?.projectId)) throw new Error('请填写 config.json 中的 projectId。')
  const token = typeof input.accessToken === 'string' ? input.accessToken.trim() : ''
  if (mode !== '--history' && (!token || /[\s"'“”‘’…\u200b\0]|\*{3}|^APIFOX_(CLI_)?ACCESS_TOKEN=/i.test(token))) {
    throw new Error('请在 accessToken 中填写完整的原始令牌，去掉 Bearer 和变量名。')
  }
  const ids = input.folderIds
  if (!Array.isArray(ids) || !ids.every(isId) || (!ids.length && mode !== '--folders')) {
    throw new Error('请在 folderIds 数组中填写订阅目录 ID，可执行 ./start.command --folders 查看。')
  }
  const minutes = input.intervalMinutes
  if (!Number.isInteger(minutes) || minutes < 1 || minutes * 60000 > 2147483647) {
    throw new Error('intervalMinutes 需要填写 1 到 35791 之间的整数，单位为分钟。')
  }
  return {
    projectId: String(input.projectId), accessToken: token,
    folderIds: [...new Set<string>(ids.map(String))].sort(),
    intervalMinutes: minutes,
    webhooks: mode === '--history' || mode === '--folders' ? [] : readWebhooks(input)
  }
}
