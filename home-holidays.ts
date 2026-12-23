import { useEffect, useMemo, useState } from 'scripting'
import { chinaToday, layoutDates } from './calendar'
import { clearHolidayCaches, HolidayResult, holidayYears, loadHoliday, localHoliday, recheckHoliday, scriptingHolidayIO } from './holidays'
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
export function useHomeHolidays(viewYears: number[], weekStart: number, displayYears = viewYears) {
  const [revision, setRevision] = useState(0)
  const [session] = useState({
    first: true, alive: true, years: viewYears, displayYears, weekStart,
    values: new Map<number, HolidayResult>(), revision: 0, generation: 0,
    latest: new Map<number, Promise<HolidayResult>>(),
  })
  session.years = viewYears
  session.displayYears = displayYears
  session.weekStart = weekStart
  // 选中日、离场页、邻月及返回目标只补本地数据，不扩展自动联网范围。
  const holidays = useMemo(() => displayYears.map(y => session.values.get(y) ?? localHoliday(y, scriptingHolidayIO)),
    [displayYears.join(','), revision])
  useEffect(() => {
    session.alive = true
    return () => { session.alive = false; session.latest.clear() }
  }, [])

  function publish() {
    if (session.alive) setRevision(++session.revision)
  }
  async function load(years: number[], force: boolean, notifyChanges = false) {
    const generation = session.generation
    const requests = years.map(year => {
      const task = loadHoliday(year, scriptingHolidayIO, force)
      session.latest.set(year, task)
      return task
    })
    const current = (i: number) => session.alive && generation === session.generation &&
      session.latest.get(years[i]) === requests[i]
    // 首页逐年发布；汇总提示和刷新请求仍按整批处理，不让慢年份挡住已到的数据。
    const results = await Promise.all(requests.map(async (task, i) => {
      const result = await task
      if (current(i) && session.values.get(years[i]) !== result) {
        session.values.set(years[i], result)
        publish()
      }
      return result
    }))
    if (notifyChanges && session.alive && generation === session.generation && results.some(r => r.status === 'saved' && r.changed)) {
      requestWidgetRefresh()
    }
    // 早到的年份之后也可能被清理、手动同步或其他请求替代。
    return results.map((r, i): HolidayResult => current(i) ? r : {
      data: null, source: `${years[i]}年请求已失效`, status: 'superseded', changed: false,
    })
  }
  useEffect(() => {
    const force = session.first
    session.first = false
    void load(viewYears, force, force)
  }, [viewYears.join(',')])

  // 同一组年份可跨月甚至跨年；唤醒/换日必须独立于年份依赖复核本地数据。
  function recheckHolidays() {
    if (!session.alive) return
    for (const [year, value] of session.values) {
      if (!session.displayYears.includes(year) && value.status !== 'unsaved') session.values.delete(year)
    }
    for (const year of session.displayYears) {
      session.values.set(year, recheckHoliday(year, session.values.get(year), scriptingHolidayIO))
    }
    publish()
  }
  async function refreshHolidays(): Promise<HolidayReport> {
    const today = chinaToday()
    const dates = [...layoutDates(today, 'month', session.weekStart), ...layoutDates(today, 'week', session.weekStart)]
    const years = [...new Set([...holidayYears(dates), ...session.years])]
    if (!years.length) return { type: 'warning', message: '当前日期超出假日支持范围' }
    const results = await load(years, true)
    if (results.every(r => r.status === 'superseded')) return { type: 'info', message: '本次同步已失效' }
    return syncReport(results, requestWidgetRefresh())
  }
  function clearHolidays(): HolidayReport {
    session.generation++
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
  return { holidays, refreshHolidays, clearHolidays, recheckHolidays }
}
