import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { mkdirSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { compare, type IReport } from './diff.ts'
import type { TSnapshots } from './normalize.ts'

const dir = join(homedir(), 'Library', 'Application Support', 'apifox-monitor')
export const databasePath = join(dir, 'monitor.db')

// 密钥通过标准输入交给系统钥匙串，避免出现在命令行参数中。
const getKey = () => {
  const args = ['-s', 'apifox-monitor.local', '-a', 'snapshots-v1']
  const read = () => spawnSync('/usr/bin/security', ['find-generic-password', ...args, '-w'], { encoding: 'utf8' })
  let entry = read()
  if (entry.status === 44 && !existsSync(databasePath)) {
    const input = `add-generic-password ${args.join(' ')} -w ${randomBytes(32).toString('hex')}\n`
    spawnSync('/usr/bin/security', ['-i'], { input })
    entry = read()
  }
  if (entry.status !== 0 || !/^[0-9a-f]{64}$/.test(entry.stdout.trim())) {
    throw new Error('无法获取快照密钥，请检查 macOS 登录钥匙串中的 apifox-monitor.local。不会使用明文存储。')
  }
  return Buffer.from(entry.stdout.trim(), 'hex')
}

export const openStorage = (project: string, folderIds: string[], path = databasePath, key = getKey()) => {
  if (path === databasePath) mkdirSync(dir, { recursive: true, mode: 0o700 })
  const scope = createHash('sha256').update(JSON.stringify([project, 'main', folderIds])).digest('hex')
  const db = new DatabaseSync(path)
  db.exec(`
    PRAGMA busy_timeout = 5000;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS snapshots (
      scope TEXT PRIMARY KEY, checked_at TEXT NOT NULL, content BLOB NOT NULL
    );
    CREATE TABLE IF NOT EXISTS change_history (
      id INTEGER PRIMARY KEY, scope TEXT NOT NULL, detected_at TEXT NOT NULL, changes BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS history_scope ON change_history(scope, id);
    CREATE TABLE IF NOT EXISTS webhook_pending (
      history_id INTEGER NOT NULL REFERENCES change_history(id) ON DELETE CASCADE,
      target TEXT NOT NULL, next_part INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (target, history_id)
    );
  `)

  // 载荷依次包含随机 IV、验证标签和密文，绑定订阅与记录类型。
  const seal = (value: unknown, type: string) => {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(Buffer.from(scope + type))
    const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), body])
  }
  const unseal = <T>(bytes: Uint8Array, type: string): T => {
    const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
    decipher.setAAD(Buffer.from(scope + type))
    decipher.setAuthTag(bytes.subarray(12, 28))
    return JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString())
  }

  const save = (current: TSnapshots, targets: string[] = []) => {
    db.exec('BEGIN IMMEDIATE')
    try {
      const row = db.prepare('SELECT content FROM snapshots WHERE scope=?').get(scope)
      const reports = row ? compare(unseal<TSnapshots>(row.content as Uint8Array, 'snapshot'), current) : []
      const now = new Date().toISOString()
      if (!row || reports.length) {
        db.prepare('INSERT OR REPLACE INTO snapshots VALUES (?, ?, ?)').run(scope, now, seal(current, 'snapshot'))
      }
      if (reports.length) {
        const row = db.prepare('INSERT INTO change_history (scope, detected_at, changes) VALUES (?, ?, ?)').run(scope, now, seal(reports, 'history'))
        // 与快照一起提交。只记地址摘要，重试时复用已加密的历史记录。
        const enqueue = db.prepare('INSERT INTO webhook_pending (history_id, target) VALUES (?, ?)')
        for (const target of targets) enqueue.run(row.lastInsertRowid, target)
      }
      db.exec('COMMIT')
      return { initial: !row, reports }
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
  const history = () => db.prepare(
    'SELECT detected_at, changes FROM change_history WHERE scope=? ORDER BY id DESC LIMIT 20'
  ).all(scope).map(row => ({
    time: String(row.detected_at), reports: unseal<IReport[]>(row.changes as Uint8Array, 'history')
  }))

  const pending = (target: string) => {
    const row = db.prepare(`
      SELECT h.id, h.detected_at, h.changes, p.next_part FROM webhook_pending p
      JOIN change_history h ON h.id = p.history_id
      WHERE h.scope = ? AND p.target = ? ORDER BY h.id LIMIT 1
    `).get(scope, target)
    if (!row) return
    return {
      id: Number(row.id), time: String(row.detected_at), next: Number(row.next_part),
      reports: unseal<IReport[]>(row.changes as Uint8Array, 'history')
    }
  }

  const acknowledge = (target: string, id: number, next: number, done: boolean) => {
    if (done) db.prepare('DELETE FROM webhook_pending WHERE target=? AND history_id=?').run(target, id)
    else db.prepare('UPDATE webhook_pending SET next_part=? WHERE target=? AND history_id=?').run(next, target, id)
  }

  return { save, history, pending, acknowledge, close: () => db.close() }
}
