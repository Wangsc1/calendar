import { builtin2026 } from './holiday-2026'
import { dateKey, CivilDate } from './calendar'

export type HolidayDay = { name: string; date: string; isOffDay: boolean }
export type HolidayData = { year: number; papers: string[]; days: HolidayDay[] }
export type HolidayResult = {
  data: HolidayData | null; source: string; changed: boolean; at?: number
  status: 'saved' | 'unsaved' | 'local' | 'offline' | 'unavailable' | 'superseded'
}
export interface HolidayIO {
  get(key: string): unknown
  set(key: string, value: unknown): boolean
  fetchYear(year: number): Promise<unknown>
}
export function validateHoliday(raw: unknown, year: number): HolidayData {
  if (!raw || typeof raw !== 'object') throw new Error('假日数据不是对象')
  const x = raw as Partial<HolidayData>
  if (x.year !== year || !Array.isArray(x.papers) || !x.papers.length ||
      !x.papers.every(p => typeof p === 'string' && /^https:\/\/www\.gov\.cn\//.test(p)) ||
      !Array.isArray(x.days) || !x.days.length || x.days.length > 100) throw new Error('假日年份/官方通知来源无效')
  const seen = new Set<string>(), datePattern = new RegExp(`^${year}-\\d{2}-\\d{2}$`)
  const days: HolidayDay[] = []
  for (const day of x.days) {
    if (!day || typeof day.name !== 'string' || !day.name || day.name.length > 32 ||
        typeof day.date !== 'string' || !datePattern.test(day.date) ||
        typeof day.isOffDay !== 'boolean' || seen.has(day.date)) throw new Error('假日日期/休班格式无效')
    const [y, m, d] = day.date.split('-').map(Number)
    const t = new Date(Date.UTC(y, m - 1, d))
    if (t.getUTCFullYear() !== y || t.getUTCMonth() + 1 !== m || t.getUTCDate() !== d) throw new Error('假日日期不存在')
    seen.add(day.date)
    days.push({ name: day.name, date: day.date, isOffDay: day.isOffDay })
  }
  return { year, papers: [...x.papers], days }
}
const PREFIX = 'calendar.holiday.v1.'
export function localHoliday(year: number, io: HolidayIO): HolidayResult {
  let data: HolidayData | null = year === 2026 ? validateHoliday(builtin2026, year) : null
  let source = data ? '2026年已核实内置' : `${year}年休班未取得`
  let at = 0
  try {
    const entry = io.get(PREFIX + year) as { data?: unknown; at?: number } | null
    if (entry) {
      data = validateHoliday(entry.data, year)
      at = typeof entry.at === 'number' && Number.isFinite(entry.at) ? entry.at : 0
      source = `${year}年缓存`
    }
  } catch { /* 损坏缓存不影响内置数据 */ }
  return { data, source, at, changed: false, status: data ? 'local' : 'unavailable' }
}

// 普通加载复用同年请求；主动刷新替换旧请求。清理先作废全部在途请求。
const pending = new Map<number, Promise<HolidayResult>>()
export function loadHoliday(year: number, io: HolidayIO, force = false, now = Date.now()): Promise<HolidayResult> {
  const current = pending.get(year)
  if (!force && current) return current
  const key = PREFIX + year, attemptKey = `${key}.attempt`
  const local = localHoliday(year, io)
  if (!force && local.data && (year === 2026 || now - (local.at ?? 0) < 7 * 86400000)) return Promise.resolve(local)
  let attempt: unknown
  try { attempt = io.get(attemptKey) } catch { /* 存储不可读仍可联网 */ }
  if (!force && !local.data && typeof attempt === 'number' && now - attempt < 86400000) return Promise.resolve(local)
  let marked = false
  try { marked = io.set(attemptKey, now) } catch { /* 缓存不可写仍可取数 */ }
  const superseded = (): HolidayResult => ({ ...localHoliday(year, io), source: `${year}年请求已失效`, status: 'superseded' })
  // 先登记 Promise，再发起异步操作；兼容 fetchYear 同步抛错。
  const request: Promise<HolidayResult> = Promise.resolve().then(async (): Promise<HolidayResult> => {
    if (pending.get(year) !== request) return superseded()
    let data: HolidayData | null = null
    try { data = validateHoliday(await io.fetchYear(year), year) } catch { /* 下方使用最近可用数据 */ }
    if (pending.get(year) !== request) return superseded()
    // App 与小组件可能处于不同运行时；已有更新的请求标记或标记被清理时不再回写。
    if (marked) {
      try { if (io.get(attemptKey) !== now) return superseded() } catch { /* 同运行时仍有 Promise 身份保护 */ }
    }
    if (!data) {
      const fallback = localHoliday(year, io)
      return fallback.data ? { ...fallback, status: 'offline', source: `${year}年离线${fallback.at ? '缓存' : '内置'}` } : fallback
    }
    const changed = !local.data || JSON.stringify(local.data.days) !== JSON.stringify(data.days)
    let saved = false
    try { saved = io.set(key, { data, at: now }) } catch { /* 本次仍显示已验证数据 */ }
    return { data, changed, status: saved ? 'saved' : 'unsaved', source: `${year}年联网${saved ? '已缓存' : '（缓存写入失败）'}` }
  }).finally(() => { if (pending.get(year) === request) pending.delete(year) })
  pending.set(year, request)
  return request
}
const holidayIndexCache = new WeakMap<HolidayData, Map<string, HolidayDay>>()
function holidayMap(data: HolidayData): Map<string, HolidayDay> {
  let map = holidayIndexCache.get(data)
  if (!map) {
    map = new Map(data.days.map(x => [x.date, x]))
    holidayIndexCache.set(data, map)
  }
  return map
}
export function holidayOn(d: CivilDate, results: HolidayResult[]): HolidayDay | undefined {
  const data = results.find(r => r.data?.year === d.year)?.data
  return data ? holidayMap(data).get(dateKey(d)) : undefined
}
export type HolidayCacheSummary = { years: number[]; totalDays: number; latestAt: number; readable: boolean }

export function readHolidayCacheSummary(): HolidayCacheSummary {
  const years: number[] = []
  let totalDays = 0
  let latestAt = 0
  try {
    const keys = Storage.keys()
    for (const key of keys) {
      const m = /^calendar\.holiday\.v1\.(\d{4})$/.exec(key)
      if (!m) continue
      const year = Number(m[1])
      try {
        const entry = Storage.get<{ data?: unknown; at?: number }>(key)
        if (!entry) continue
        const valid = validateHoliday(entry.data, year)
        years.push(year)
        totalDays += valid.days.length
        if (typeof entry.at === 'number' && Number.isFinite(entry.at) && entry.at > latestAt) {
          latestAt = entry.at
        }
      } catch { /* 跳过损坏的缓存条目 */ }
    }
  } catch { return { years: [], totalDays: 0, latestAt: 0, readable: false } }
  years.sort((a, b) => a - b)
  return { years, totalDays, latestAt, readable: true }
}

export type ClearReport = { removed: number; failed: number; readable: boolean }
export function clearHolidayCaches(): ClearReport {
  pending.clear()
  let removed = 0, failed = 0
  try {
    const keys = Storage.keys().filter(key => /^calendar\.holiday\.v1\.\d{4}(?:\.attempt)?$/.test(key))
    for (const key of keys) {
      try {
        Storage.remove(key)
        if (Storage.contains(key)) failed++
        else removed++
      } catch { failed++ }
    }
    return { removed, failed, readable: true }
  } catch { return { removed, failed, readable: false } }
}

export const scriptingHolidayIO: HolidayIO = {
  get: key => Storage.get<unknown>(key),
  set: (key, value) => Storage.set(key, value),
  fetchYear: async year => {
    const response = await fetch(`https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/${year}.json`, { timeout: 5 })
    if (!response.ok) throw new Error(`假日HTTP ${response.status}`)
    return await response.json()
  },
}
