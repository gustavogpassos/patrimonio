import { SQL } from 'bun'
import { applySchema } from './schema'

export async function openDatabase(databaseUrl: string): Promise<SQL> {
  const sql = new SQL(databaseUrl)
  await applySchema(sql)
  return sql
}
