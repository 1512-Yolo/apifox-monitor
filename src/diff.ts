import { isDeepStrictEqual } from 'node:util'
import type { TSnapshots } from './normalize.ts'

interface IChange {
  path: string
  before?: unknown
  after?: unknown
}
export interface IReport {
  id: string
  name: string
  directory: string
  action: '进入目录' | '离开目录' | '定义变化'
  changes: IChange[]
}

const keys = (a: object, b: object) => [...new Set([...Object.keys(a), ...Object.keys(b)])].sort()

// 以接口 ID 区分相同方法和路径的接口。字段新增、移除按整项展示，修改精确到属性。
export const compare = (old: TSnapshots, current: TSnapshots) => {
  const reports: IReport[] = []
  for (const id of keys(old, current)) {
    const prev = old[id]
    const next = current[id]
    const { name, directory } = next ?? prev
    const changes: IChange[] = []
    if (prev && next) {
      for (const path of keys(prev.fields, next.fields)) {
        const a = prev.fields[path]
        const b = next.fields[path]
        if (!a || !b) {
          changes.push({ path, before: a, after: b })
          continue
        }
        for (const attr of keys(a, b)) {
          if (!isDeepStrictEqual(a[attr], b[attr])) {
            changes.push({ path: path + ' · ' + attr, before: a[attr], after: b[attr] })
          }
        }
      }
      if (!changes.length) continue
    }
    const action = !prev ? '进入目录' : !next ? '离开目录' : '定义变化'
    reports.push({ id, name, directory, action, changes })
  }
  return reports
}

const clean = (value: string) => value.replace(/[\x00-\x1f\x7f]/g, ' ')
const format = (value: unknown) => value === undefined ? '（无）' : JSON.stringify(value)

export const formatReport = (report: IReport) => {
  const lines = [clean(`[${report.action}] ${report.directory} / ${report.name} (#${report.id})`)]
  for (const { path, before, after } of report.changes) {
    const action = before === undefined ? '新增' : after === undefined ? '移除' : '修改'
    lines.push(`  ${action}  ${clean(path)}\n    修改前  ${format(before)}\n    修改后  ${format(after)}`)
  }
  return lines.join('\n')
}

export const printReports = (reports: IReport[]) => {
  for (const report of reports) console.log('\n' + formatReport(report))
}
