import { Capsule, HStack, Spacer, SVG, Text, VStack, ZStack, Widget } from 'scripting'
import { chinaToday, layoutDates, nextChinaMidnight, dayInfo, MIN_YEAR, MAX_YEAR, readAppearance, widgetLayout, WEEKDAY_NAMES } from './calendar'
import { holidayOn, holidayYears, loadHoliday, localHoliday, scriptingHolidayIO } from './holidays'
import { DateLabel, lightSVG, nativeDayColor, renderCalendarSVG } from './render'
import { readShifts, shiftOn } from './shifts'
import { cinnabar, ink, rest, restWash, secondary, widgetPaper, work, workWash } from './theme'
import { ShiftBadge } from './shift-badge'

async function run() {
  const mode = widgetLayout(Widget.family)
  const accessory = Widget.family.startsWith('accessory')
  // 锁屏只用日期、节气和班次，不查假日缓存、不发网络请求。
  const results = accessory ? [] : await Promise.all(
    holidayYears(layoutDates(chinaToday(), mode, readAppearance().weekStart)).map(async y =>
      [y, await loadHoliday(y, scriptingHolidayIO)] as const))
  // 请求期间可能跨日或修改首日、班次。按最终配置重算范围，新增年度只读本地。
  const settings = readAppearance(), shifts = readShifts().config
  const now = new Date(), today = chinaToday(now), shift = shiftOn(today, shifts)
  const range = layoutDates(today, mode, settings.weekStart)
  const reload = { reloadPolicy: { policy: 'after' as const, date: nextChinaMidnight(now) } }
  if (range.some(d => d.year < MIN_YEAR || d.year > MAX_YEAR)) {
    Widget.present(<Text widgetBackground={widgetPaper}>农历支持1901—2099年；当前范围超出边界</Text>, reload)
    return
  }
  if (accessory) {
    const i = dayInfo(today)
    const view = Widget.family === 'accessoryInline'
      ? <Text lineLimit={1}>{`${today.month}月${today.day}日 ${i.label}${shift ? ' · ' + shift.name : ''}`}</Text>
      : Widget.family === 'accessoryCircular'
      ? <VStack spacing={1}>
          <Text font={12} fontWeight="semibold" lineLimit={1} minScaleFactor={0.7}>{`${today.month}/${today.day}`}</Text>
          <Text font={10} lineLimit={1} minScaleFactor={0.7}>{shift ? shift.name : i.label}</Text>
        </VStack>
      : (() => {
          const summary = <Text font={11} lineLimit={2} minScaleFactor={0.8}>{`${today.month}月${today.day}日 ${i.label} ${i.footer}`}</Text>
          return shift ? <HStack spacing={3}>{summary}<ShiftBadge shift={shift} width={34} height={14} font={9} /></HStack> : summary
        })()
    Widget.present(view, reload)
    return
  }
  const byYear = new Map(results)
  // 等待另一年时，App 可能已同步或清理了先返回的年份。以出图前的实际缓存为准，
  // 但不要用一次读取失败或旧缓存覆盖本次联网成功却未能落盘的有效结果。
  const holidays = holidayYears(range).map(year => {
    const result = byYear.get(year)
    const latest = localHoliday(year, scriptingHolidayIO)
    if (!result) return latest
    if (latest.readFailed && result.data) return result
    if (result.status === 'unsaved' && (latest.at ?? 0) <= (result.at ?? 0)) return result
    return latest
  })
  const size = Widget.displaySize
  if (mode === 'day') {
    // 小号使用原生文字和系统小组件边距，避免SVG在内容区内被二次缩放。
    const i = dayInfo(today), mark = holidayOn(today, holidays)
    const side = Math.min(size.width, size.height)
    const inset = Math.round(side * .095)
    const markColor = mark?.isOffDay ? rest : work
    // 班次在星期右侧，法定休班在大日期旁，不与班次共用一个位置。
    Widget.present(<VStack alignment="leading" spacing={0}
      padding={{ top: inset, bottom: inset, leading: inset, trailing: inset }}
      frame={{ maxWidth: 'infinity', maxHeight: 'infinity', alignment: 'leading' }} widgetBackground={widgetPaper}>
      <HStack spacing={4}>
        <Text font={side * .10} fontWeight="semibold" foregroundStyle={cinnabar} lineLimit={1} minScaleFactor={0.75}>
          {`星期${WEEKDAY_NAMES[i.weekday]}`}
        </Text>
        <Spacer minLength={0} />
        {shift ? <ShiftBadge shift={shift} font={11} width={shift.name.length > 2 ? 49 : 38} height={19} insetText /> : null}
      </HStack>
      <Spacer minLength={0} />
      <HStack alignment="top" spacing={4}>
        <Text font={side * .36} fontWeight="semibold" foregroundStyle={ink} lineLimit={1} minScaleFactor={0.72}
          frame={{ height: side * .385 }}>{String(today.day)}</Text>
        {mark ? (settings.holidayStyle === 'dot'
          ? <Text font={10} fontWeight="bold" foregroundStyle={markColor}>●</Text>
          : <Text font={11} fontWeight="bold" foregroundStyle={markColor}
              padding={{ top: 2, bottom: 2, leading: 6, trailing: 6 }}
              background={<Capsule fill={mark.isOffDay ? restWash : workWash} />}>{mark.isOffDay ? '休' : '班'}</Text>) : null}
      </HStack>
      <Spacer minLength={0} />
      <VStack alignment="leading" spacing={2}>
        <Text font={side * .081} fontWeight="semibold" foregroundStyle={ink} lineLimit={1} minScaleFactor={0.68}>{i.footer}</Text>
        <Text font={side * .077} foregroundStyle={secondary} lineLimit={1} minScaleFactor={0.75}>{`${today.year}年${today.month}月`}</Text>
      </VStack>
    </VStack>, reload)
    return
  }
  // 中号上下外边距由各16点缩为各12点，多出的高度分给日期行距。
  const width = Math.max(110, size.width - 32), height = Math.max(110, size.height - (mode === 'week' ? 24 : 32))
  const labels: DateLabel[] = []
  const code = renderCalendarSVG(today, holidays, mode, settings, width, height, labels, shifts)
  // SVG坐标与ZStack同尺寸；文字基线换算为中心点（系统数字字形约0.35倍字号）。
  Widget.present(<VStack frame={{ maxWidth: 'infinity', maxHeight: 'infinity' }} widgetBackground={widgetPaper}>
    <ZStack frame={{ width, height }}>
      <SVG code={{ light: lightSVG(code), dark: code }} resizable scaleToFit renderingMode="original" antialiased frame={{ width, height }} />
      {labels.map(l => <Text font={l.size} fontWeight={l.color === '#ffffff' ? 'semibold' : 'medium'} foregroundStyle={nativeDayColor(l.color)} lineLimit={1}
        fixedSize position={{ x: l.x, y: l.y - l.size * .35 }}>{l.text}</Text>)}
    </ZStack>
  </VStack>, reload)
}
run()
