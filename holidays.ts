import { builtin2026 } from './holiday-2026'
import { dateKey, CivilDate } from './calendar'

export type HolidayDay = { name: string; date: string; isOffDay: boolean }
export type HolidayData = { year: number; papers: string[]; days: HolidayDay[] }
export type HolidayResult = { data: HolidayData | null; source: string; changed?: boolean }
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
export async function loadHoliday(year: number, io: HolidayIO, force = false, now = Date.now()): Promise<HolidayResult> {
  const key = `calendar.holiday.v1.${year}`
  let fallback: HolidayData | null = year === 2026 ? validateHoliday(builtin2026, year) : null
  let cachedAt = 0
  try {
    const c = io.get(key) as { data?: unknown; at?: number } | null
    if (c) { fallback = validateHoliday(c.data, year); cachedAt = typeof c.at === 'number' ? c.at : 0 }
  } catch { /* 损坏缓存不影响内置数据和农历 */ }
  if (!force && fallback && (year === 2026 || now - cachedAt < 7 * 86400000)) {
    return { data: fallback, source: cachedAt ? `${year}年缓存` : '2026年已核实内置', changed: false }
  }
  // 无数据年份每天最多一次失败重试；不把周末或传统节日当成法定休假。
  let attempt: unknown
  try { attempt = io.get(`${key}.attempt`) } catch { /* 存储不可读仍可联网 */ }
  if (!force && !fallback && typeof attempt === 'number' && now - attempt < 86400000) return { data: null, source: `${year}年休班未取得`, changed: false }
  try {
    try { io.set(`${key}.attempt`, now) } catch { /* 缓存不可写仍可取数 */ }
    const data = validateHoliday(await io.fetchYear(year), year)
    const changed = !fallback || JSON.stringify(fallback.days) !== JSON.stringify(data.days)
    let saved = false
    try { saved = io.set(key, { data, at: now }) } catch { /* 本次仍显示已验证数据 */ }
    return { data, source: `${year}年联网${saved ? '已缓存' : '（缓存写入失败）'}`, changed }
  } catch {
    return { data: fallback, source: fallback ? `${year}年离线${cachedAt ? '缓存' : '内置'}` : `${year}年休班未取得`, changed: false }
  }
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
export const HOLIDAY_KEY_PREFIX = 'calendar.holiday.v1.'
export type HolidayCacheSummary = { years: number[]; totalDays: number; latestAt: number }

export function readHolidayCacheSummary(): HolidayCacheSummary {
  const years: number[] = []
  let totalDays = 0
  let latestAt = 0
  try {
    const keys = typeof Storage !== 'undefined' && typeof Storage.keys === 'function' ? Storage.keys() : []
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
  } catch { /* 存储不可枚举时返回空统计 */ }
  years.sort((a, b) => a - b)
  return { years, totalDays, latestAt }
}

export function builtinHolidayFor(year: number): HolidayResult {
  return year === 2026
    ? { data: validateHoliday(builtin2026, 2026), source: '2026年已核实内置', changed: false }
    : { data: null, source: `${year}年休班未取得`, changed: false }
}

export function clearHolidayCaches(): number {
  let removed = 0
  try {
    const keys = typeof Storage !== 'undefined' && typeof Storage.keys === 'function' ? Storage.keys() : []
    for (const key of keys) {
      if (!key.startsWith(HOLIDAY_KEY_PREFIX)) continue
      try {
        if (typeof Storage.remove === 'function') {
          Storage.remove(key)
          removed++
        }
      } catch { /* 忽略单键移除失败 */ }
    }
  } catch { /* 存储不可访问 */ }
  return removed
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
