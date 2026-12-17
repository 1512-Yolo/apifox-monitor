import { existsSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { databasePath } from './storage.ts'

const clearDatabase = () => {
  if (!existsSync(databasePath)) {
    console.log('本地数据库不存在，无需清空。')
    return
  }

  const db = new DatabaseSync(databasePath)
  try {
    db.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON; BEGIN IMMEDIATE')
    const history = db.prepare('DELETE FROM change_history').run()
    const snapshots = db.prepare('DELETE FROM snapshots').run()
    db.exec('COMMIT')
    console.log(`已清空所有订阅的 ${snapshots.changes} 条快照和 ${history.changes} 条变更记录。下次检查将重建基线。`)
  } finally {
    // 如果任一删除失败，关闭连接会回滚尚未提交的事务。
    db.close()
  }
}

try {
  clearDatabase()
} catch (error) {
  console.error('清空数据库失败。', error instanceof Error ? error.message : error)
  process.exitCode = 1
}
