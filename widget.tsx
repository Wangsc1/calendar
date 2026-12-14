import { Capsule, HStack, Spacer, SVG, Text, VStack, ZStack, Widget, gradient } from 'scripting'
import { chinaToday, layoutDates, nextChinaMidnight, dayInfo, MIN_YEAR, MAX_YEAR, readAppearance, widgetLayout, WEEKDAY_NAMES } from './calendar'
import { holidayOn, loadHoliday, localHoliday, scriptingHolidayIO } from './holidays'
import { DateLabel, lightSVG, renderCalendarSVG } from './render'
import { readShifts, shiftOn } from './shifts'
import { ShiftBadge } from './shift-badge'

async function run() {
  const settings = readAppearance(), mode = widgetLayout(Widget.family)
  const shifts = readShifts().config
  const start = chinaToday()
  const years = [...new Set(layoutDates(start, mode, settings.weekStart).map(d => d.year))]
  const results = await Promise.all(years.filter(y => y >= MIN_YEAR && y <= MAX_YEAR).map(async y =>
    [y, await loadHoliday(y, scriptingHolidayIO)] as const))
  // 联网可能跨午夜；绘制和下次刷新必须使用同一次读钟。新跨入的年份只读本地，避免再等待网络。
  const now = new Date(), today = chinaToday(now), shift = shiftOn(today, shifts)
  const range = layoutDates(today, mode, settings.weekStart)
  const reload = { reloadPolicy: { policy: 'after' as const, date: nextChinaMidnight(now) } }
  if (range.some(d => d.year < MIN_YEAR || d.year > MAX_YEAR)) {
    Widget.present(<Text widgetBackground={{ light: '#ffffff', dark: '#28282a' }}>农历支持1901—2099年；当前范围超出边界</Text>, reload)
    return
  }
  const byYear = new Map(results)
  const holidays = [...new Set(range.map(d => d.year))].map(y => byYear.get(y) ?? localHoliday(y, scriptingHolidayIO))
  if (Widget.family.startsWith('accessory')) {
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
  const size = Widget.displaySize
  if (mode === 'day') {
    // 小号使用原生文字和系统小组件边距，避免SVG在内容区内被二次缩放。
    const i = dayInfo(today), mark = holidayOn(today, holidays)
    const [yearInfo, lunarInfo] = i.footer.split(' ')
    const markColor = mark?.isOffDay
      ? { light: '#1d72d8', dark: '#6eb8ff' }
      : { light: '#c96a09', dark: '#ffb76b' }
    const markBg = mark?.isOffDay
      ? { light: '#e8f3ff', dark: 'rgba(85, 169, 255, 0.22)' }
      : { light: '#fff2e2', dark: 'rgba(255, 173, 82, 0.22)' }
    // 预览实测内容贴边，按右侧参考卡约10.2%内边距显式留白。
    const inset = Math.round(Math.min(size.width, size.height) * 0.102)
    const dateText = <Text font={76} fontWeight="regular" foregroundStyle={{ light: '#1c1c1e', dark: '#ffffff' }} lineLimit={1} minScaleFactor={0.7}
      frame={{ height: 55 }} padding={{ top: 4, bottom: 4 }}>{String(today.day)}</Text>
    Widget.present(<VStack alignment="leading" spacing={0}
      padding={{ top: Math.round(inset * 0.8), bottom: Math.round(inset * 0.8), leading: inset, trailing: inset }}
      frame={{ maxWidth: 'infinity', maxHeight: 'infinity', alignment: 'leading' }}
      widgetBackground={{ light: gradient('linear', { colors: ['#ffffff', '#f2f2f4'], startPoint: 'top', endPoint: 'bottom' }), dark: gradient('linear', { colors: ['#242424', '#121212'], startPoint: 'top', endPoint: 'bottom' }) }}>
      <Spacer />
      <HStack spacing={0}>
        <Text font={20} fontWeight="semibold" foregroundStyle="#e74748" lineLimit={1}>{`周${WEEKDAY_NAMES[i.weekday]}`}</Text>
        <Spacer />
        {mark ? (settings.holidayStyle === 'dot'
          ? <Text font={10} fontWeight="bold" foregroundStyle={mark.isOffDay ? '#55a9ff' : '#ffad52'}>●</Text>
          : <Text font={11} fontWeight="bold" foregroundStyle={markColor}
              padding={{ top: 2, bottom: 2, leading: 6, trailing: 6 }}
              background={<Capsule fill={markBg} />}>{mark.isOffDay ? '休' : '班'}</Text>) : null}
      </HStack>
      {shift ? <HStack spacing={4}>
        {dateText}<Spacer />
        <ShiftBadge shift={shift} font={12} width={40} height={19} insetText />
      </HStack> : dateText}
      <VStack alignment="leading" spacing={0}>
        <Text font={19} fontWeight="medium" foregroundStyle={{ light: '#1c1c1e', dark: '#ffffff' }} lineLimit={1} minScaleFactor={0.75}>{`${today.year}年${today.month}月`}</Text>
        <Text font={19} foregroundStyle={{ light: '#3a3a3c', dark: '#d1d1d6' }} lineLimit={1} minScaleFactor={0.75}>{yearInfo}</Text>
        <Text font={19} foregroundStyle={{ light: '#3a3a3c', dark: '#d1d1d6' }} lineLimit={1} minScaleFactor={0.75}>{lunarInfo}</Text>
      </VStack>
      <Spacer />
    </VStack>, reload)
    return
  }
  // 中号上下外边距由各16点缩为各12点，多出的高度分给日期行距。
  const width = Math.max(110, size.width - 32), height = Math.max(110, size.height - (mode === 'week' ? 24 : 32))
  const labels: DateLabel[] = []
  const code = renderCalendarSVG(today, holidays, mode, settings, width, height, labels, shifts)
  // SVG坐标与ZStack同尺寸；文字基线换算为中心点（系统数字字形约0.35倍字号）。
  const dayColor = (c: string) => c === '#ffffff' ? '#ffffff'
    : c === '#626269' ? { light: '#c7c7cc', dark: '#626269' }
    : c === '#94949a' ? { light: '#8e8e93', dark: '#94949a' }
    : { light: '#1c1c1e', dark: '#f7f7f8' }
  Widget.present(<VStack frame={{ maxWidth: 'infinity', maxHeight: 'infinity' }} widgetBackground={{ light: '#ffffff', dark: '#141416' }}>
    <ZStack frame={{ width, height }}>
      <SVG code={{ light: lightSVG(code), dark: code }} resizable scaleToFit renderingMode="original" antialiased frame={{ width, height }} />
      {labels.map(l => <Text font={l.size} fontWeight="semibold" foregroundStyle={dayColor(l.color)} lineLimit={1}
        fixedSize position={{ x: l.x, y: l.y - l.size * .35 }}>{l.text}</Text>)}
    </ZStack>
  </VStack>, reload)
}
run()
