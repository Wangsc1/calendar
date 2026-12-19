import { CivilDate, MIN_YEAR, MAX_YEAR } from './calendar'

export const SHIFTS_KEY = 'calendar.shifts.v1'
export const MAX_SHIFTS = 12
// 1.8.0六色仍接受；不修改已保存颜色。
export const LEGACY_SHIFT_COLORS = [
  { name: '蓝', value: '#287ab8' }, { name: '红', value: '#c54249' },
  { name: '橙', value: '#a95d13' }, { name: '绿', value: '#387d38' },
  { name: '紫', value: '#8650ad' }, { name: '青', value: '#167b83' },
]
// 参考色板：4行8列。色块展示原色，标签会按明暗模式作同色系对比度校正。
export const SHIFT_COLORS = [
  ['草绿', '#8cbf60'], ['灰绿', '#80a583'], ['青蓝', '#55aab1'], ['天蓝', '#70b8e0'],
  ['蓝紫', '#7a82d3'], ['卡其', '#c8a760'], ['棕橙', '#b98063'], ['浅靛', '#6d7bf6'],
  ['宝蓝', '#3e68d8'], ['紫罗兰', '#7d58e4'], ['杏橙', '#f09866'], ['玫粉', '#eb7a8e'],
  ['兰紫', '#d35ec7'], ['豆沙', '#d28084'], ['珊瑚', '#e16764'], ['银灰', '#bababa'],
  ['浅金', '#f0cb73'], ['金黄', '#f3b23e'], ['橘橙', '#e87235'], ['朱红', '#ec5938'],
  ['亮绿', '#74c43d'], ['藕紫', '#c16ab8'], ['浅灰', '#d0d0d0'], ['雾蓝', '#6994c9'],
  ['浅青', '#82dbe1'], ['深绿', '#498046'], ['墨青', '#2f605d'], ['海蓝', '#3b79c4'],
  ['亮紫', '#5819ee'], ['深蓝', '#1b43c6'], ['深红', '#5b0e08'], ['砖红', '#96504e'],
].map(([name, value]) => ({ name, value }))
const VALID_SHIFT_COLOR_SET = new Set([...SHIFT_COLORS, ...LEGACY_SHIFT_COLORS].map(c => c.value))
const SHIFT_LOOKUP_CACHE = new WeakMap<ShiftSettings, { anchorUtc: number; byId: Map<string, Shift> } | null>()
export type ShiftStyle = 'normal' | 'transparent'
export type Shift = { id: string; name: string; color: string; style?: ShiftStyle }
export type ShiftSettings = {
  schema: 1; enabled: boolean; shifts: Shift[]; cycle: string[]
  anchorDate: string | null; anchorIndex: number | null
  cycleRule?: 'list-daily-v1'
}
export type ShiftRead = {
  config: ShiftSettings; error: string | null
  failure?: 'unreadable' | 'invalid'; invalidSnapshot?: string
}
export function defaultShifts(): ShiftSettings {
  return { schema: 1, enabled: false, shifts: ['白班', '上夜', '下夜', '休息'].map((name, i) => ({
    id: `s${i + 1}`, name, color: LEGACY_SHIFT_COLORS[i].value, style: 'normal',
  })), cycle: ['s1', 's2', 's3', 's4'], anchorDate: null, anchorIndex: null }
}
export function parseShiftDate(value: string): CivilDate | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null
  const [year, month, day] = value.split('-').map(Number)
  const d = new Date(Date.UTC(year, month - 1, day))
  return year >= MIN_YEAR && year <= MAX_YEAR && d.getUTCFullYear() === year &&
    d.getUTCMonth() + 1 === month && d.getUTCDate() === day ? { year, month, day } : null
}
// 整体校验，不修补坏循环或猜测基准位置，以免静默改变真实排班。
export function validateShifts(raw: unknown): ShiftSettings {
  if (!raw || typeof raw !== 'object') throw new Error('倒班配置格式无效')
  const x = raw as Partial<ShiftSettings>
  if (x.schema !== 1 || typeof x.enabled !== 'boolean' || !Array.isArray(x.shifts) ||
    x.shifts.length < 1 || x.shifts.length > MAX_SHIFTS || !Array.isArray(x.cycle) ||
    x.cycle.length < 1) throw new Error('班次需1—12种，循环至少1天')
  const ids = new Set<string>(), names = new Set<string>()
  const shifts = x.shifts.map(s => {
    if (!s || typeof s.id !== 'string' || !/^s\d{1,4}$/.test(s.id) || ids.has(s.id) ||
      typeof s.name !== 'string' || !s.name.trim() || Array.from(s.name.trim()).length > 4 ||
      /[\u0000-\u001f\u007f]/.test(s.name) || names.has(s.name.trim()) ||
      !VALID_SHIFT_COLOR_SET.has(s.color) ||
      (s.style !== undefined && s.style !== 'normal' && s.style !== 'transparent')) throw new Error('班次名称须唯一、1—4字，颜色和样式须从列表选择')
    ids.add(s.id); names.add(s.name.trim())
    return { id: s.id, name: s.name.trim(), color: s.color, style: s.style ?? 'normal' }
  })
  if (!x.cycle.every(id => typeof id === 'string' && ids.has(id))) throw new Error('循环引用了不存在的班次')
  if (x.anchorDate !== null && (typeof x.anchorDate !== 'string' || !parseShiftDate(x.anchorDate))) throw new Error('基准日期须为1901—2099年的有效YYYY-MM-DD日期')
  if (x.anchorIndex !== null && (typeof x.anchorIndex !== 'number' || !Number.isInteger(x.anchorIndex) ||
    x.anchorIndex < 0 || x.anchorIndex >= x.cycle.length)) throw new Error('请选择基准日对应的循环位置')
  if (x.cycleRule !== undefined && (x.cycleRule !== 'list-daily-v1' || x.anchorDate === null || x.anchorIndex !== 0 ||
    x.cycle.length !== shifts.length || x.cycle.some((id, i) => id !== shifts[i].id))) throw new Error('班次顺序循环配置无效')
  return { schema: 1, enabled: x.enabled, shifts, cycle: [...x.cycle], anchorDate: x.anchorDate!, anchorIndex: x.anchorIndex!,
    ...(x.cycleRule === 'list-daily-v1' ? { cycleRule: x.cycleRule } : {}) }
}
export function readShifts(): ShiftRead {
  let raw: unknown
  try {
    raw = Storage.get<unknown>(SHIFTS_KEY)
    // 部分宿主损坏值会读成 null，不能将仍有内容的键当成首次安装。
    if (raw == null && typeof Storage.contains === 'function' && Storage.contains(SHIFTS_KEY)) throw new Error('排班不可读')
  } catch {
    return { config: defaultShifts(), failure: 'unreadable', error: '读取排班失败，已暂停编辑。请重试，原排班不会被覆盖。' }
  }
  if (raw == null) return { config: defaultShifts(), error: null }
  try { return { config: validateShifts(raw), error: null } } catch {
    return { config: defaultShifts(), failure: 'invalid', invalidSnapshot: JSON.stringify(raw),
      error: '原排班格式无效。请先重试读取；只有确认重建并修改后返回才会覆盖原配置。' }
  }
}
export function saveShifts(value: ShiftSettings): boolean {
  try { return Storage.set(SHIFTS_KEY, validateShifts(value)) } catch { return false }
}
export function shiftsReady(config: ShiftSettings): boolean {
  return config.enabled && config.anchorDate !== null && config.anchorIndex !== null && config.cycle.length > 0
}
export function shiftOn(d: CivilDate, config?: ShiftSettings): Shift | undefined {
  if (!config || !shiftsReady(config)) return undefined
  let lookup = SHIFT_LOOKUP_CACHE.get(config)
  if (lookup === undefined) {
    const anchor = parseShiftDate(config.anchorDate!)
    lookup = anchor ? {
      anchorUtc: Date.UTC(anchor.year, anchor.month - 1, anchor.day),
      byId: new Map(config.shifts.map(s => [s.id, s])),
    } : null
    SHIFT_LOOKUP_CACHE.set(config, lookup)
  }
  if (!lookup) return undefined
  const targetUtc = Date.UTC(d.year, d.month - 1, d.day)
  if (d.year < MIN_YEAR || d.year > MAX_YEAR) return undefined
  const check = new Date(targetUtc)
  if (check.getUTCFullYear() !== d.year || check.getUTCMonth() + 1 !== d.month || check.getUTCDate() !== d.day) return undefined
  const delta = (targetUtc - lookup.anchorUtc) / 86400000
  const length = config.cycle.length
  const index = ((delta + config.anchorIndex!) % length + length) % length
  return lookup.byId.get(config.cycle[index])
}
