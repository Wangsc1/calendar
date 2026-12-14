import { useEffect, useState } from 'scripting'
import { chinaToday, inCalendarRange, layoutDates } from './calendar'
import { clearHolidayCaches, HolidayResult, loadHoliday, localHoliday, scriptingHolidayIO } from './holidays'
import { requestWidgetRefresh } from './widget-refresh'

export type HolidayReport = { type: 'success' | 'warning' | 'error' | 'info'; message: string }

export function syncReport(results: HolidayResult[], refreshed: boolean): HolidayReport {
  const saved = results.filter(r => r.status === 'saved').length
  const complete = saved > 0 && saved === results.length
  const type = complete && refreshed ? 'success' : saved || results.some(r => r.data) ? 'warning' : 'error'
  const message = results.map(r => r.source).join('；') + (refreshed ? '' : '；未能请求刷新桌面小组件')
  return { type, message }
}

// 控制首页显示的年份与请求顺序。不同年份可以独立完成，翻月后旧月份不能替换当前视图。
export function useHomeHolidays(viewYears: number[], weekStart: number) {
  const [holidays, setHolidays] = useState<HolidayResult[]>([])
  const [session] = useState({
    first: true, alive: true, years: viewYears, weekStart,
    values: new Map<number, HolidayResult>(), latest: new Map<number, object>(),
  })
  session.years = viewYears
  session.weekStart = weekStart
  useEffect(() => {
    session.alive = true
    return () => { session.alive = false; session.latest.clear() }
  }, [])

  function publish() {
    if (!session.alive) return
    setHolidays(session.years.map(y => session.values.get(y) ?? localHoliday(y, scriptingHolidayIO)))
  }
  async function load(years: number[], force: boolean) {
    const token = {}
    const results = await Promise.all(years.map(async year => {
      session.latest.set(year, token)
      return loadHoliday(year, scriptingHolidayIO, force)
    }))
    let applied = false
    const accepted = results.map((r, i): HolidayResult => {
      const year = years[i]
      if (session.latest.get(year) !== token) {
        return { data: null, source: `${year}年请求已失效`, status: 'superseded', changed: false }
      }
      session.latest.delete(year)
      if (session.years.includes(year)) {
        session.values.set(year, r)
        applied = true
      }
      return r
    })
    if (applied) publish()
    return accepted
  }
  useEffect(() => {
    const force = session.first
    session.first = false
    for (const year of session.values.keys()) if (!viewYears.includes(year)) session.values.delete(year)
    publish()
    void load(viewYears, force).then(results => {
      if (session.alive && force && results.some(r => r.status === 'saved' && r.changed)) requestWidgetRefresh()
    })
  }, [viewYears.join(',')])

  async function refreshHolidays(): Promise<HolidayReport> {
    const today = chinaToday()
    const dates = [...layoutDates(today, 'month', session.weekStart), ...layoutDates(today, 'week', session.weekStart)]
    const years = [...new Set([...dates.filter(inCalendarRange).map(d => d.year), ...session.years])]
    if (!years.length) return { type: 'warning', message: '当前日期超出假日支持范围' }
    const results = await load(years, true)
    if (results.every(r => r.status === 'superseded')) return { type: 'info', message: '本次同步已失效' }
    return syncReport(results, requestWidgetRefresh())
  }
  function clearHolidays(): HolidayReport {
    session.latest.clear()
    const report = clearHolidayCaches()
    if (!report.readable) return { type: 'error', message: '无法读取假日缓存，清理未完成' }
    // 重新读取实际保留下来的年份。这里不触发小组件联网，避免刚清理便主动回填。
    session.values.clear()
    publish()
    if (report.failed) return {
      type: report.removed ? 'warning' : 'error',
      message: `已清理 ${report.removed} 项，${report.failed} 项未能清理`,
    }
    return report.removed ? { type: 'success', message: '假日缓存已清理' } : { type: 'info', message: '暂无本地假日缓存' }
  }
  return { holidays, refreshHolidays, clearHolidays }
}
