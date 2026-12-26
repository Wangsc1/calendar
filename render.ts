import { cinnabar, faded, ink, muted, rest, secondary, todayRed, weekendTitle, widgetBadgePaper, work } from './theme'
import { CivilDate, dayInfo, dateKey, layoutDates, weekOrder, WEEKDAY_NAMES, isWeekend, Appearance, MIN_YEAR, MAX_YEAR } from './calendar'
import { HolidayResult, holidayOn } from './holidays'
import { ShiftSettings, shiftOn } from './shifts'
import { shiftLabelFont, shiftPaint } from './shift-style'
import { CALENDAR_SHIFT_INSET, CALENDAR_TODAY_CORNER } from './calendar-geometry'
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
function text(x: number, y: number, s: string, size: number, color: string = ink.dark, weight = 400, anchor: 'middle' | 'start' | 'end' = 'middle'): string {
  return `<text x="${x}" y="${y}" text-anchor="${anchor}" font-size="${size}" font-weight="${weight}" fill="${color}">${esc(s)}</text>`
}
function fit(size: number, s: string, width: number): number {
  // 以中文全宽估计上限，避免长月份/节日/底部信息挤出真实小组件容器。
  const units = Array.from(s).reduce((n, c) => n + (c.charCodeAt(0) > 255 ? 1 : .6), 0)
  return Math.min(size, width / Math.max(1, units))
}
function todayShape(x: number, y: number, radius: number, settings: Appearance): string {
  return settings.todayShape === 'circle'
    ? `<circle data-role="today" cx="${x}" cy="${y}" r="${radius}" fill="${todayRed}"/>`
    : `<rect data-role="today" x="${x - radius}" y="${y - radius}" width="${radius * 2}" height="${radius * 2}" rx="${CALENDAR_TODAY_CORNER}" fill="${todayRed}"/>`
}
function badge(d: CivilDate, holidays: HolidayResult[], x: number, y: number, settings: Appearance, current: boolean): string {
  const day = holidayOn(d, holidays)
  if (!day) return ''
  const color = day.isOffDay ? rest.dark : work.dark
  // 今日底形的右上角可能在角标下方，留一圈不透明的净空，避免蓝橙字直接叠在红底上。
  const dot = settings.holidayStyle === 'dot'
  const backing = current ? `<circle cx="${x}" cy="${y - 3}" r="${dot ? 3.6 : 5.2}" fill="${widgetBadgePaper.dark}"/>` : ''
  return backing + (dot
    ? `<circle data-role="holiday" cx="${x}" cy="${y - 3}" r="2.5" fill="${color}"/>`
    : text(x, y, day.isOffDay ? '休' : '班', 7.5, color, 700))
}
export type DateLabel = { x: number; y: number; size: number; text: string; color: string }
export function renderCalendarSVG(today: CivilDate, holidays: HolidayResult[], mode: 'week' | 'month', settings: Appearance, width: number, height: number, dateLabels: DateLabel[], shifts?: ShiftSettings): string {
  const w = Math.max(110, width), h = Math.max(110, height), f = settings.fonts[mode]
  const days = layoutDates(today, mode, settings.weekStart)
  // 只画前景，避免不透明矩形遮住组件边缘到中心的连续渐变。
  const out = [`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><g font-family="-apple-system, PingFang SC, Helvetica, sans-serif">`]
  if (days.some(d => d.year < MIN_YEAR || d.year > MAX_YEAR)) {
    out.push(text(w / 2, h / 2, '农历支持1901—2099年', fit(12, '农历支持1901—2099年', w - 12)))
  } else {
    const month = mode === 'month', col = w / 7
    const headerY = month ? 39 : 15, rows = month ? 6 : 2
    const gridTop = headerY + (month ? 6 : 7)
    const gridBot = month ? h - 2 : h - 3 - f.today * .92 - 4
    const rowH = (gridBot - gridTop) / rows
    const dayShifts = days.map(d => shiftOn(d, shifts))
    const hasGridShift = dayShifts.some(Boolean)
    // 统一按行高计算红底与倒班条：红底严格居中包住公历+农历视觉合块，并在倒班开启时与下方班次条保持净空。
    const tagHeight = hasGridShift ? Math.min(11, Math.max(7.5, rowH * .215)) : 0
    const circleToTagGap = hasGridShift ? Math.min(3.2, Math.max(2, rowH * .062)) : 0
    const interRowGap = hasGridShift ? Math.min(3.5, Math.max(1.8, rowH * .055)) : Math.min(6, Math.max(2.5, rowH * .1))
    const diameter = hasGridShift
      ? Math.min(34.5, rowH - tagHeight - circleToTagGap - interRowGap, col - 4)
      : Math.min(38, rowH - interRowGap, col - 4)
    const radius = Math.max(4, diameter / 2)
    const size = Math.max(1, hasGridShift ? Math.min(17, diameter * .49) : Math.min(17, diameter * .47))
    const displayLunarSize = hasGridShift ? Math.min(f.lunar, 8, diameter * .24) : Math.min(f.lunar, diameter * .25)
    const inkGap = hasGridShift ? Math.max(1.4, size * .135) : Math.max(2, size * .2)
    // 日期采用原生Text（中心在 y - 0.35*size，iOS字形顶/底相对基线 y 为 -0.722*size 至 -0.018*size），
    // 农历采用SVG text（中文墨迹相对基线约 -0.86*fs 至 +0.10*fs），令合块视觉中心严格等于红底中心。
    const dateInkH = size * .704, lunarInkH = displayLunarSize * .96
    const totalInkH = dateInkH + inkGap + lunarInkH
    const contentH = hasGridShift ? diameter + circleToTagGap + tagHeight : diameter
    const contentTop = (rowH - contentH) / 2
    const centerYOffset = contentTop + radius
    const inkTopOffset = centerYOffset - totalInkH / 2
    const dateYOffset = inkTopOffset + size * .722
    const lunarYOffset = inkTopOffset + dateInkH + inkGap + displayLunarSize * .86
    const tagTopOffset = contentTop + diameter + circleToTagGap
    // 组件标题两侧分别对齐；各自限制宽度，长闰月或窄屏不挤占另一侧。
    const infoToday = dayInfo(today)
    const heading = month ? `${today.year}年${today.month}月` : `${today.month}月${today.day}日 周${WEEKDAY_NAMES[infoToday.weekday]}`
    const baseline = month ? 16 : h - 3
    const room = (w - 12) / 2
    out.push(text(2, baseline, heading, fit(month ? 18 : f.today, heading, room), ink.dark, 600, 'start'))
    out.push(text(w - 2, baseline, infoToday.footer, fit(month ? 13 : Math.min(f.today, 12), infoToday.footer, room), secondary.dark, 500, 'end'))
    weekOrder(settings.weekStart).forEach((day, index) => {
      out.push(text(col * (index + .5), headerY, `周${WEEKDAY_NAMES[day]}`, Math.min(f.weekday, 12, (col - 4) / 2), isWeekend(day) ? weekendTitle.dark : secondary.dark, 500))
    })
    const todayKey = dateKey(today)
    days.forEach((d, index) => {
      const info = dayInfo(d), x = col * ((index % 7) + .5)
      const rowTop = gridTop + Math.floor(index / 7) * rowH
      const y = rowTop + dateYOffset, centerY = rowTop + centerYOffset
      const current = todayKey === info.key, outside = month && d.month !== today.month
      const color = current ? '#ffffff' : outside ? faded.dark : isWeekend(info.weekday) ? secondary.dark : ink.dark
      const label = current ? info.lunarLabel : info.label
      // 今日农历在两种外观都用白字，不参与周末标题的十六进制颜色映射。
      const labelColor = current ? 'white' : info.festivals.length ? cinnabar.dark : outside ? faded.dark : info.term ? cinnabar.dark : muted.dark
      if (current) out.push(todayShape(x, centerY, radius, settings))
      // 由原生Text绘制日期数字，与App首页同字体同字重。
      dateLabels.push({ x, y, size, text: String(d.day), color })
      const displayLabelY = rowTop + lunarYOffset
      out.push(text(x, displayLabelY, label, fit(displayLunarSize, label, current ? Math.min(col - 6, radius * 1.6) : col - 6), labelColor))
      const shift = dayShifts[index]
      if (shift) {
        const tagWidth = col - CALENDAR_SHIFT_INSET * 2, tagTop = rowTop + tagTopOffset
        const tagFont = shiftLabelFont(shift.name, 8, tagWidth, tagHeight)
        const dark = shiftPaint(shift, 'dark'), light = shiftPaint(shift, 'light')
        out.push(`<g data-role="shift" data-date="${info.key}" data-light-background="${light.background}" data-light-foreground="${light.foreground}"><rect x="${x - tagWidth / 2}" y="${tagTop}" width="${tagWidth}" height="${tagHeight}" rx="3" fill="${dark.background}"/>`)
        out.push(text(x, tagTop + tagHeight / 2 + tagFont * .38, shift.name, tagFont, dark.foreground, 600), '</g>')
      }
      // 休/班保持在日期右上角；所有日期统一使用今日红底外缘作为休/班定位基准，非今天不绘制红底。
      const half = 7.5 / 2, gap = 1, corner = (radius + gap) * Math.SQRT1_2
      const badgeX = Math.min(x + corner + half, x + col / 2 - half)
      // 休班角标的文字基线至少在本行内 7.5pt，避免上一行班次条碰到下一行的字顶。
      const badgeY = Math.max(rowTop + 7.5, centerY - corner - 1)
      out.push(badge(d, holidays, badgeX, badgeY, settings, current))
    })
  }
  out.push('</g></svg>')
  return out.join('')
}
const LIGHT_COLORS: Record<string, string> = Object.fromEntries(
  [widgetBadgePaper, ink, weekendTitle, secondary, faded, muted, cinnabar, rest, work].map(c => [c.dark, c.light]),
)
export function nativeDayColor(dark: string) {
  return dark === '#ffffff' ? dark : { light: LIGHT_COLORS[dark] ?? dark, dark }
}
export function lightSVG(code: string): string {
  // 班次有自己的明暗色，必须隔离于日历全局颜色替换，防止浅色标签被误映射。
  return code.split(/(<g data-role="shift"[^>]*>[\s\S]*?<\/g>)/g).map(part => {
    if (!part.startsWith('<g data-role="shift"')) return part.replace(/#[0-9a-f]{6}/g, c => LIGHT_COLORS[c] ?? c)
    const background = /data-light-background="(#[0-9a-f]{6})"/.exec(part)?.[1]
    const foreground = /data-light-foreground="(#[0-9a-f]{6})"/.exec(part)?.[1]
    if (!background || !foreground) return part
    return part.replace(/(<rect[^>]* fill=")[^"]+/, (_, prefix: string) => prefix + background)
      .replace(/(<text[^>]* fill=")[^"]+/g, (_, prefix: string) => prefix + foreground)
  }).join('')
}
