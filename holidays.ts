import { builtin2026 } from './holiday-2026'
import { dateKey, CivilDate, inCalendarRange, MAX_YEAR } from './calendar'

declare const UUID: { string(): string } | undefined

export type HolidayDay = { name: string; date: string; isOffDay: boolean }
export type HolidayData = { year: number; papers: string[]; days: HolidayDay[] }
export type HolidayResult = {
  data: HolidayData | null; source: string; changed: boolean; at?: number; readFailed?: boolean; attemptId?: string
  status: 'saved' | 'unsaved' | 'local' | 'offline' | 'unavailable' | 'superseded'
}
export interface HolidayIO {
  get(key: string): unknown
  contains?(key: string): boolean
  set(key: string, value: unknown): boolean
  fetchYear(year: number): Promise<unknown>
}
// 有可靠基线时，不允许结构合法但缺失整段日期的数据悄悄取代原安排。
// 同一日期的名称、休班属性仍可修订；2026 年以已核实的内置日期为下限。
class IncompleteHoliday extends Error {}
export function validateHoliday(raw: unknown, year: number, previous?: HolidayData | null): HolidayData {
  if (!raw || typeof raw !== 'object') throw new Error('假日数据不是对象')
  const x = raw as Partial<HolidayData>
  if (x.year !== year || !Array.isArray(x.papers) || !x.papers.length ||
      !x.papers.every(p => typeof p === 'string' && /^https?:\/\/www\.gov\.cn\/[^\s\\]+$/.test(p)) ||
      !Array.isArray(x.days) || !x.days.length || x.days.length > 100) throw new Error('假日年份/官方通知来源无效')
  // 通知年度与公历年不同：元旦安排可能包含上一年十二月底的调休。
  const seen = new Set<string>()
  const datePattern = new RegExp(`^(?:${year}-[0-9]{2}-[0-9]{2}|${year - 1}-12-(?:29|30|31))$`)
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
  if (!days.some(d => d.date.startsWith(`${year}-`))) throw new Error('缺少当年假日')
  const required = year === 2026 ? builtin2026 : previous
  if (required?.year === year && required.days.some(d => !seen.has(d.date))) {
    throw new IncompleteHoliday('年度安排缺少原有日期')
  }
  // 这里只规范化政府通知元数据；获取年度 JSON 始终使用 HTTPS。
  return { year, papers: x.papers.map(p => p.replace(/^http:/, 'https:')), days }
}
// 只在确实涉及年末时多看下一份通知（含单日小组件）。
export function holidayYears(dates: CivilDate[]): number[] {
  const years = new Set<number>()
  for (const d of dates) {
    if (!inCalendarRange(d)) continue
    years.add(d.year)
    if (d.month === 12 && d.day >= 29 && d.year < MAX_YEAR) years.add(d.year + 1)
  }
  return [...years]
}
const PREFIX = 'calendar.holiday.v1.'
export function localHoliday(year: number, io: HolidayIO): HolidayResult {
  let data: HolidayData | null = year === 2026 ? validateHoliday(builtin2026, year) : null
  let source = data ? '2026年已核实内置' : `${year}年休班未取得`
  let at = 0
  try {
    const entry = io.get(PREFIX + year) as { data?: unknown; at?: number } | null
    if (entry == null && io.contains?.(PREFIX + year)) throw new Error('缓存暂时不可读')
    if (entry != null) {
      data = validateHoliday(entry.data, year)
      at = typeof entry.at === 'number' && Number.isFinite(entry.at) ? entry.at : 0
      source = `${year}年缓存`
    }
  } catch {
    return { data, source, at, changed: false, status: data ? 'local' : 'unavailable', readFailed: true }
  }
  return { data, source, at, changed: false, status: data ? 'local' : 'unavailable' }
}

// 唤醒和组件出图前采用相同的读回规则。确实删除时退回内置/空值，
// 读取异常或磁盘仍旧时不丢失本次联网取得的有效数据。
export function recheckHoliday(year: number, previous: HolidayResult | undefined, io: HolidayIO): HolidayResult {
  const latest = localHoliday(year, io)
  if (latest.readFailed && previous?.data) return previous
  if (previous?.status === 'unsaved' && (latest.at ?? 0) <= (previous.at ?? 0)) {
    // 另一窗口清理时会同时删除年度数据和请求标记，不能重新带回已清掉的内存结果。
    if (previous.attemptId && io.contains) {
      try {
        const key = `${PREFIX}${year}.attempt`
        if (!io.contains(key)) return latest
        const marker = io.get(key) as { id?: string } | null
        if (marker?.id && marker.id !== previous.attemptId && latest.at === previous.at) return latest
      } catch { /* 读回失败时保留本次已核验结果 */ }
    }
    return previous
  }
  return latest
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
  // 兼容旧版数值时间戳；重试时间不再充当请求身份。
  const marker = attempt as { at?: number; state?: string } | null
  const last = typeof attempt === 'number' ? attempt : marker?.at
  // 只有失败的下载（含旧版失败记录）才退避一天。请求中断或年度数据写入失败，
  // 一分钟后允许下一次普通加载重试，不需要再写一次存储才能解除长退避。
  const cooldown = marker?.state === 'pending' ? 60000 : 86400000
  if (!force && !local.data && typeof last === 'number' && now >= last && now - last < cooldown) return Promise.resolve(local)
  const id = typeof UUID !== 'undefined' && typeof UUID.string === 'function'
    ? UUID.string() : `${now}-${Math.random()}-${Math.random()}`
  let marked = false
  try { marked = io.set(attemptKey, { at: now, id, state: 'pending' }) } catch { /* 标记不可写则只展示，不落盘 */ }
  const superseded = (): HolidayResult => ({ ...localHoliday(year, io), source: `${year}年请求已失效`, status: 'superseded' })
  // 先登记 Promise，再发起异步操作；兼容 fetchYear 同步抛错。
  const request: Promise<HolidayResult> = Promise.resolve().then(async (): Promise<HolidayResult> => {
    if (pending.get(year) !== request) return superseded()
    let data: HolidayData | null = null
    let incomplete = false
    try { data = validateHoliday(await io.fetchYear(year), year, local.data) }
    catch (error) { incomplete = error instanceof IncompleteHoliday }
    if (pending.get(year) !== request) return superseded()
    // App 与小组件可能处于不同运行时；已有更新的请求标记或标记被清理时不再回写。
    if (marked) {
      try {
        if ((io.get(attemptKey) as { id?: string } | null)?.id !== id) return superseded()
      } catch { marked = false }
    }
    if (!data) {
      if (marked) {
        try { io.set(attemptKey, { at: now, id, state: 'failed' }) } catch { /* 保留短退避 */ }
      }
      const fallback = recheckHoliday(year, local, io)
      if (incomplete) return { ...fallback, status: 'offline', source: `${year}年数据缺少已有日期，已保留原安排` }
      return fallback.data ? { ...fallback, status: 'offline', source: `${year}年离线${fallback.at ? '缓存' : '内置'}` } : fallback
    }
    const changed = !local.data || JSON.stringify(local.data.days) !== JSON.stringify(data.days)
    let saved = false
    try { if (marked) saved = io.set(key, { data, at: now }) } catch { /* 本次仍显示已验证数据 */ }
    return { data, changed, at: now, attemptId: !saved && marked ? id : undefined,
      status: saved ? 'saved' : 'unsaved', source: `${year}年联网${saved ? '已缓存' : '（缓存写入失败）'}` }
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
  const key = dateKey(d)
  // 同一日只显示一个标记。跨通知重复或修订，以后发布的年度安排优先。
  if (d.month === 12 && d.day >= 29) {
    const next = results.find(r => r.data?.year === d.year + 1)?.data
    const extra = next && holidayMap(next).get(key)
    if (extra) return extra
  }
  const data = results.find(r => r.data?.year === d.year)?.data
  return data ? holidayMap(data).get(key) : undefined
}
export type HolidayCacheSummary = { years: number[]; totalDays: number; latestAt: number; readable: boolean; skipped: number }

export function readHolidayCacheSummary(): HolidayCacheSummary {
  const years: number[] = []
  const uniqueDates = new Set<string>()
  let latestAt = 0, skipped = 0
  try {
    const keys = Storage.keys()
    for (const key of keys) {
      const m = /^calendar\.holiday\.v1\.(\d{4})$/.exec(key)
      if (!m) continue
      const year = Number(m[1])
      try {
        const entry = Storage.get<{ data?: unknown; at?: number }>(key)
        if (entry == null) {
          if (Storage.contains(key)) skipped++
          continue
        }
        const valid = validateHoliday(entry.data, year)
        years.push(year)
        for (const day of valid.days) uniqueDates.add(day.date)
        if (typeof entry.at === 'number' && Number.isFinite(entry.at) && entry.at > latestAt) {
          latestAt = entry.at
        }
      } catch { skipped++ }
    }
  } catch { return { years: [], totalDays: 0, latestAt: 0, readable: false, skipped } }
  years.sort((a, b) => a - b)
  return { years, totalDays: uniqueDates.size, latestAt, readable: true, skipped }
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
  contains: key => Storage.contains(key),
  set: (key, value) => Storage.set(key, value),
  fetchYear: async year => {
    const response = await fetch(`https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/${year}.json`, { timeout: 5 })
    if (!response.ok) throw new Error(`假日HTTP ${response.status}`)
    return await response.json()
  },
}
