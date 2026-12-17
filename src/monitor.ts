import type { TQuery } from './apifox.ts'
import { createNormalizer, type IEndpoint, type TSnapshots } from './normalize.ts'

interface IFolder { id: number, name: string, parentId: number, path?: string }

export const folders = (query: TQuery) => {
  const { data, meta } = query<IFolder[]>('folder', 'list', '--type', 'endpoint')
  if (!Array.isArray(data) || (meta?.total != null && Number(meta.total) !== data.length)) {
    throw new Error('目录列表不完整。')
  }
  return data
}

const selectFolders = (query: TQuery, folderIds: string[]) => {
  const all = folders(query)
  const ids = new Set(folderIds)
  if (folderIds.some(id => !all.some(f => String(f.id) === id))) {
    throw new Error('订阅目录未找到，请用 --folders 核对目录 ID 和访问权限。')
  }
  // Set 迭代会访问新加入的子目录，也会自动去除父子订阅重叠。
  for (const id of ids) {
    for (const f of all) if (String(f.parentId) === id) ids.add(String(f.id))
  }
  return new Map(all.filter(f => ids.has(String(f.id))).map(f => [String(f.id), f.path || f.name]))
}

const listEndpoints = (query: TQuery, selected: Map<string, string>) => {
  const seen = new Set<string>()
  const endpoints = new Map<string, string>()
  let total: number | undefined
  for (let page = 1; ; page++) {
    const { data, meta } = query<IEndpoint[]>('endpoint', 'list', '--page', String(page), '--page-size', '500')
    if (!Array.isArray(data) || !meta || Number(meta.page) !== page) throw new Error('接口分页格式异常。')
    total ??= Number(meta.total)
    if (Number(meta.total) !== total) throw new Error('分页期间接口总数发生变化。')
    for (const item of data) {
      const id = String(item.id)
      const folderId = String(item.folderId)
      if (!/^\d+$/.test(folderId) || !/^\d+$/.test(id) || seen.has(id)) throw new Error('目录或接口 ID 缺失、重复。')
      seen.add(id)
      if (selected.has(folderId)) endpoints.set(id, folderId)
    }
    if (!meta.nextPage) {
      if (seen.size !== total) throw new Error('接口列表不完整。')
      return endpoints
    }
    if (!data.length || Number(meta.nextPage) !== page + 1) throw new Error('接口分页异常。')
  }
}

export const scan = (query: TQuery, folderIds: string[]) => {
  const selected = selectFolders(query, folderIds)
  const endpoints = listEndpoints(query, selected)
  const current: TSnapshots = {}
  const normalize = createNormalizer(query)
  const routes = new Set<string>()
  let described = 0
  console.log(`匹配目录 ${selected.size} 个，HTTP 接口 ${endpoints.size} 个。正在逐项核对…`)
  for (const [id, folderId] of endpoints) {
    const { data } = query<IEndpoint>('endpoint', 'get', id)
    if (String(data.id) !== id || String(data.folderId) !== folderId) throw new Error('接口与目录不匹配，可能发生了移动。')
    routes.add(data.method + ' ' + data.path)
    const snapshot = normalize(data, selected.get(folderId)!)
    current[id] = snapshot
    if (Object.entries(snapshot.fields).some(([path, attrs]) => path.startsWith('响应 ') && path.includes('.') && attrs.说明)) described++
  }
  console.log(`独立 ID ${endpoints.size} 个，同方法同路径的额外接口 ${endpoints.size - routes.size} 个，响应中含字段说明的接口 ${described} 个。`)
  return current
}

// 每轮串行执行，按本轮开始时间计算等待时间。超出周期时跳过已经错过的轮次。
export const monitor = async (check: () => void | Promise<void>, minutes: number, once: boolean) => {
  const interval = minutes * 60000
  do {
    const start = Date.now()
    console.log(`\n[${new Date(start).toLocaleString('zh-CN')}] 开始检查`)
    try {
      await check()
    } catch (error) {
      if (once) throw error
      console.error(error instanceof Error ? error.message : '检查失败', '将在下个周期重试。')
    }
    if (once) return
    const delay = interval - (Date.now() - start) % interval
    console.log(`下次检查 ${new Date(Date.now() + delay).toLocaleTimeString('zh-CN')}，按 Ctrl+C 退出。`)
    await new Promise<void>(resolve => setTimeout(resolve, delay))
  } while (true)
}
