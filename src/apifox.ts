import { spawnSync } from 'node:child_process'
import type { IConfig } from './config.ts'

interface IResult<T> {
  success: boolean
  data: T
  meta?: { page: number, total: number, nextPage?: number }
  error?: { code?: string, message?: string } | string
}

const parse = <T>(text: string): IResult<T> | undefined => {
  try { return JSON.parse(text) } catch { return undefined }
}

export const createQuery = ({ projectId, accessToken }: IConfig) => {
  // 仅为 CLI 子进程开启同步输出，避免 2.2.12 打印大段 JSON 后提前退出。
  const run = (...args: string[]) => spawnSync('apifox', args, {
    env: {
      PATH: process.env.PATH, HOME: process.env.HOME,
      NODE_OPTIONS: '--import=data:text/javascript,process.stdout._handle.setBlocking(true)',
      APIFOX_CLI_ACCESS_TOKEN: accessToken,
      APIFOX_CLI_TELEMETRY: '0', APIFOX_CLI_DISABLE_UPDATE_CHECK: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 60000, maxBuffer: 32 * 1024 ** 2
  })

  const diagnoseAuth = () => {
    const { status, stdout, stderr } = run('auth', 'whoami')
    const result = parse(stdout)
    if (status === 0 && result?.success) return '账号认证通过，请核对项目 ID、所属团队和项目权限。'
    const detail = result?.error ?? parse(stderr)?.error
    if (typeof detail === 'object' && (detail.code === 'AUTHENTICATION_FAILED' || /无效的访问令牌|invalid (access )?token/i.test(detail.message ?? ''))) {
      return '账号认证也失败，请检查 API 访问令牌和有效期。'
    }
    return '无法确认账号认证结果，请检查服务地址和网络。'
  }

  return <T>(...args: string[]): IResult<T> => {
    const step = args.slice(0, 2).join(' ')
    const { stdout, stderr, status, error, signal } = run(...args, '--project', projectId)
    if (error || signal) {
      const reasons: Record<string, string> = { ETIMEDOUT: '等待超过 60 秒', ENOBUFS: '输出超过 32 MB', ENOENT: '找不到 apifox 命令' }
      const code = (error as NodeJS.ErrnoException | undefined)?.code ?? signal ?? ''
      throw new Error(`${step} 执行失败（${code}）${reasons[code] ?? 'CLI 进程异常终止'}`)
    }

    const result = parse<T>(stdout)
    if (status !== 0 || !result?.success) {
      const detail = result?.error ?? parse(stderr)?.error
      const code = typeof detail === 'object' ? detail.code : ''
      const line = stderr.split('\n').find(s => !/[{}]/.test(s) && /error|failed|denied|forbidden|unauthorized|invalid|timeout|失败|错误|无权|拒绝|无效|超时|E[A-Z_]{4,}/i.test(s))
      const message = typeof detail === 'string' ? detail : detail?.message
      const summary = [code, message || line].filter(Boolean).join(' · ')
        .replaceAll(accessToken, '[令牌]')
        .replace(new RegExp(`\\b${projectId}\\b`, 'g'), '[项目 ID]')
        .replace(/https?:\/\/\S+/gi, '[地址]')
        .replace(/(?:authorization|cookie|bearer|access[_-]?token|api[_-]?key|password)\b\s*[:= ]\s*.*/gi, '[已隐藏]')
        .replace(/[\x00-\x1f\x7f]/g, ' ').slice(0, 300)
      const fallback = status ? 'CLI 未提供具体错误信息' : `CLI 未返回预期的 JSON 结果（${Buffer.byteLength(stdout)} 字节）`
      const hint = step === 'folder list' && code === 'AUTHENTICATION_FAILED' ? '\n' + diagnoseAuth() : ''
      throw new Error(`${step} 读取失败（退出码 ${status}）\n${summary || fallback}${hint}`)
    }
    if (!result.data) throw new Error(`${step} 未返回可用数据。`)
    return result
  }
}

export type TQuery = ReturnType<typeof createQuery>
