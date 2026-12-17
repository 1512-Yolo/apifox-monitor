import { createQuery } from './apifox.ts'
import { readConfig } from './config.ts'
import { printReports } from './diff.ts'
import { folders, monitor, scan } from './monitor.ts'
import { openStorage } from './storage.ts'
import { deliver } from './webhook.ts'

const main = async () => {
  process.umask(0o077)
  const mode = process.argv[2] ?? ''
  if (!['', '--once', '--folders', '--history'].includes(mode)) throw new Error('可用参数 --once、--folders、--history。')
  const config = readConfig(new URL('../config.json', import.meta.url), mode)
  const query = createQuery(config)
  if (mode === '--folders') {
    for (const f of folders(query)) console.log(f.id, f.path || f.name)
    return
  }

  const { projectId, folderIds, intervalMinutes } = config
  const store = openStorage(projectId, folderIds)
  try {
    if (mode === '--history') {
      const entries = store.history()
      if (!entries.length) console.log('当前订阅暂无变更记录。')
      for (const entry of entries) {
        console.log(`\n检测时间 ${new Date(entry.time).toLocaleString('zh-CN')}`)
        printReports(entry.reports)
      }
      return
    }

    const { webhooks } = config
    const targets = webhooks.map(hook => hook.id)
    const channels = webhooks.map(hook => hook.platform).join('、') || '未启用'
    console.log(`Apifox 主分支 · 包含子目录 · Webhook ${channels}`)
    if (!mode) console.log(`每 ${intervalMinutes} 分钟检查一次。`)
    await monitor(async () => {
      const current = scan(query, folderIds)
      const { initial, reports } = store.save(current, targets)
      if (initial) console.log('已建立本地基线。')
      else if (!reports.length) console.log('未发现变化。')
      else printReports(reports)
      const delivered = await deliver(store, webhooks, config.accessToken)
      if (!delivered && mode === '--once') process.exitCode = 1
    }, intervalMinutes, mode === '--once')
  } finally {
    store.close()
  }
}

main().catch(error => {
  console.error(error instanceof Error ? error.message : '运行失败')
  process.exitCode = 1
})
