import { Button, Capsule, Circle, GeometryReader, HStack, Image, Navigation, NavigationLink, NavigationStack, Rectangle, RoundedRectangle, Script, ScrollView, Spacer, Text, VStack, ZStack, useEffect, useMemo, useState } from 'scripting'
import type { VirtualNode } from 'scripting'
import { Appearance, CivilDate, MAX_YEAR, MIN_YEAR, WEEKDAY_NAMES, addDays, chinaToday, clampCalendarDate, dateKey, dayInfo, inCalendarRange, isWeekend, monthGrid, readAppearance, weekOrder } from './calendar'
import { HolidayResult, holidayOn } from './holidays'
import { useHomeHolidays } from './home-holidays'
import { requestWidgetRefresh } from './widget-refresh'
import { DateDetail } from './date-detail'
import { SettingsPage } from './settings'
import { ShiftRead, ShiftSettings, readShifts, shiftOn } from './shifts'
import { ShiftBadge } from './shift-badge'
import { ShiftEditor, createShiftEditor } from './shift-editor'
import { CALENDAR_TODAY_CORNER } from './calendar-geometry'
import { HOME_CELL_HEIGHT, homeCellLayout } from './home-cell-layout'
import { shiftLabelFont, shiftPaint } from './shift-style'

declare const AppEvents: {
  scenePhase?: {
    addListener?: (listener: (phase: string) => void) => void
    removeListener?: (listener: (phase: string) => void) => void
  }
} | undefined

const CARD_BG = { light: '#ffffff', dark: '#1c1c1e' }
const CARD_BORDER = { light: 'rgba(60, 60, 67, 0.08)', dark: 'rgba(255, 255, 255, 0.08)' }
const CARD_SHADOW = { color: 'rgba(0, 0, 0, 0.045)', radius: 10, x: 0, y: 3 }
const SELECTED_BG = { light: '#e5e5ea', dark: '#3a3a3c' }

function Card({ padding = 16, children }: {
  padding?: number | { top?: number; bottom?: number; leading?: number; trailing?: number }
  children?: VirtualNode | VirtualNode[]
}) {
  return <VStack alignment="leading" spacing={0} padding={padding} frame={{ maxWidth: 'infinity', alignment: 'leading' }}
    background={<RoundedRectangle cornerRadius={18} fill={CARD_BG} stroke={{ shapeStyle: CARD_BORDER, strokeStyle: { lineWidth: 0.5 } }} />}
    shadow={CARD_SHADOW}>
    {children}
  </VStack>
}
function msUntilNextChinaDay(now = new Date()): number {
  const next = addDays(chinaToday(now), 1)
  const targetUtc = Date.UTC(next.year, next.month - 1, next.day) - 8 * 3600000 + 500
  return Math.max(1000, Math.min(86460000, targetUtc - now.getTime()))
}
const shiftMonth = (d: CivilDate, n: number): CivilDate => {
  const index = d.year * 12 + d.month - 1 + n
  return { year: Math.floor(index / 12), month: index % 12 + 1, day: 1 }
}
// 只在日期网格上监听翻页序号，普通重绘、点箭头和回到今天不启动滑动动画。
const canSlide = typeof Animation !== 'undefined' && typeof Animation.easeOut === 'function'
  && typeof Transition !== 'undefined' && typeof Transition.pushFrom === 'function'

type MonthEdge = 'leading' | 'trailing'
function useMonthPage(initial: CivilDate) {
  // 同一轮渲染前可能连续收到手势；始终以上一次已接受的目标月为准。
  const [cursor] = useState({ current: { view: { ...initial, day: 1 }, edge: 'trailing' as MonthEdge, turn: 0 } })
  const [page, setPage] = useState(cursor.current)
  const update = (patch: Partial<typeof page>) => {
    cursor.current = { ...cursor.current, ...patch }
    setPage(cursor.current)
  }
  const move = (step: 1 | -1, swipe = false) => {
    const next = shiftMonth(cursor.current.view, step)
    if (next.year < MIN_YEAR || next.year > MAX_YEAR) return
    if (!swipe || !canSlide) return update({ view: next })
    update({ view: next, edge: step > 0 ? 'trailing' : 'leading', turn: cursor.current.turn + 1 })
  }
  const drag = {
    minDistance: 20,
    // 反向滑动时让旧页提前采用同一推出方向；不随每帧位移重绘日期格。
    onChanged: canSlide ? ({ translation: { width, height } }: { translation: { width: number; height: number } }) => {
      if (Math.abs(width) < 20 || Math.abs(width) < Math.abs(height) * 1.5) return
      const edge = width < 0 ? 'trailing' : 'leading'
      if (cursor.current.edge !== edge) update({ edge })
    } : undefined,
    onEnded: (details: { predictedEndTranslation: { width: number }; translation: { height: number } }) => {
      const dx = details.predictedEndTranslation.width, dy = details.translation.height
      if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return
      move(dx < 0 ? 1 : -1, true)
    },
  }
  const animation = useMemo(() => canSlide ? Animation.easeOut(0.24) : undefined, [])
  const transition = useMemo(() => canSlide ? Transition.pushFrom(page.edge) : undefined, [page.edge])
  return {
    view: page.view, setView: (view: CivilDate) => update({ view }), move, drag, transition,
    slide: animation ? { animation, value: page.turn } : undefined,
  }
}
function DayCell({ d, month, today, selected, holidays, settings, shifts, onSelect }: {
  d: CivilDate; month: number; today: string; selected: string; holidays: HolidayResult[]; settings: Appearance; shifts: ShiftSettings; onSelect: (d: CivilDate) => void
}) {
  if (!inCalendarRange(d)) {
    return <VStack spacing={1} frame={{ minWidth: 0, maxWidth: 'infinity', minHeight: HOME_CELL_HEIGHT, maxHeight: HOME_CELL_HEIGHT }} opacity={0.35}>
      <GeometryReader>{proxy => {
        const g = homeCellLayout(proxy.size.width)
        return <ZStack frame={{ width: g.width, height: g.height }}>
          <Text font={18} fontWeight="semibold" foregroundStyle="label" lineLimit={1}
            frame={{ width: g.width, height: 22 }} position={{ x: g.x, y: g.dateCenterY }}>{String(d.day)}</Text>
        </ZStack>
      }}</GeometryReader>
    </VStack>
  }
  const info = dayInfo(d), isToday = info.key === today, isSelected = info.key === selected && !isToday
  const outside = d.month !== month, mark = holidayOn(d, holidays), shift = shiftOn(d, shifts)
  const dim = outside ? 0.35 : isWeekend(info.weekday) ? 0.55 : 1
  const color = isToday ? 'white' : 'label'
  const label = isToday || info.lunarDay === 1 ? info.lunarLabel : info.label
  const markColor = mark?.isOffDay ? '#55a9ff' : '#ffad52'
  const calendarOpacity = shift ? { opacity: isToday ? 1 : dim } : {}
  return <VStack spacing={1} frame={{ minWidth: 0, maxWidth: 'infinity', minHeight: HOME_CELL_HEIGHT, maxHeight: HOME_CELL_HEIGHT }} opacity={shift ? 1 : isToday ? 1 : dim}
    contentShape="rect" onTapGesture={() => onSelect(d)}>
    <GeometryReader>{proxy => {
      // GeometryReader在已固定56点的整格中只读宽度，不再测Text/VStack背景的未知高度。
      const g = homeCellLayout(proxy.size.width)
      const todayFrame = { width: g.todayDiameter, height: g.todayDiameter }
      const todayPosition = { x: g.x, y: g.todayCenterY }
      const light = shift ? shiftPaint(shift, 'light') : null, dark = shift ? shiftPaint(shift, 'dark') : null
      return <ZStack frame={{ width: g.width, height: g.height }}>
        {/* 今日与非今日选择共用同一几何底形，避免整格background把灰圈中心移向班次。 */}
        {isToday || isSelected ? settings.todayShape === 'circle'
          ? <Circle {...(isToday ? {} : calendarOpacity)} fill={isToday ? '#e74748' : SELECTED_BG} frame={todayFrame} position={todayPosition} />
          : <RoundedRectangle {...(isToday ? {} : calendarOpacity)} cornerRadius={CALENDAR_TODAY_CORNER}
              fill={isToday ? '#e74748' : SELECTED_BG} frame={todayFrame} position={todayPosition} /> : null}
        <Text {...calendarOpacity} font={18} fontWeight="semibold" foregroundStyle={color} lineLimit={1}
          frame={{ width: g.width, height: 22 }} position={{ x: g.x, y: g.dateCenterY }}>{String(d.day)}</Text>
        <Text {...calendarOpacity} font={10} fontWeight="medium" foregroundStyle={color} lineLimit={1} minScaleFactor={0.6}
          frame={{ width: Math.max(0, g.width - 6), height: 12 }} position={{ x: g.x, y: g.lunarCenterY }}>{label}</Text>
        {info.lunarDay === 1 ? <Rectangle {...calendarOpacity} fill={isToday ? 'white' : '#e74748'}
          frame={{ width: 12, height: 2 }} position={{ x: g.x, y: g.lunarLineY }} /> : null}
        {/* 休/班保持在公历数字右上角相对位置，并在窄屏格宽下自动钳制防止越出格右缘。 */}
        {mark ? <Text {...calendarOpacity} font={9} fontWeight="heavy" foregroundStyle={markColor} lineLimit={1} fixedSize
          position={{ x: g.holidayX, y: g.holidayY }}>{settings.holidayStyle === 'dot' ? '●' : mark.isOffDay ? '休' : '班'}</Text> : null}
        {/* 背景本身明确col−10，不依赖Text intrinsic宽或frame/background修饰器执行顺序。 */}
        {shift && light && dark ? <RoundedRectangle cornerRadius={3} fill={{ light: light.background, dark: dark.background }}
            frame={{ width: g.shiftWidth, height: g.shiftHeight }} position={{ x: g.x, y: g.shiftCenterY }} /> : null}
        {shift && light && dark ? <Text font={shiftLabelFont(shift.name, 9, g.shiftWidth, g.shiftHeight)} fontWeight="medium" lineLimit={1} minScaleFactor={0.6}
            foregroundStyle={{ light: light.foreground, dark: dark.foreground }}
            frame={{ width: Math.max(0, g.shiftWidth - 6), height: g.shiftHeight - 2 }} position={{ x: g.x, y: g.shiftCenterY }}>{shift.name}</Text>
        : null}
      </ZStack>
    }}</GeometryReader>
  </VStack>
}
function HomePage({ initialSettings, initialShifts, initialEditor }: {
  initialSettings: Appearance; initialShifts: ShiftRead; initialEditor: ShiftEditor
}) {
  const dismiss = Navigation.useDismiss()
  const [today, setToday] = useState(chinaToday())
  const todayKey = dateKey(today), safeToday = clampCalendarDate(today)
  const [settings, setSettings] = useState(initialSettings)
  const { view, setView, move, drag, slide, transition } = useMonthPage(safeToday)
  const [selected, setSelected] = useState<CivilDate>(safeToday)
  const [shiftState, setShiftState] = useState(initialShifts)
  const [shiftEditor] = useState(initialEditor)
  const [clock] = useState({
    todayKey,
    safeTodayKey: dateKey(safeToday),
    selectedKey: dateKey(safeToday),
    viewYm: dateKey(safeToday).slice(0, 7),
  })
  clock.todayKey = todayKey
  clock.safeTodayKey = dateKey(safeToday)
  clock.selectedKey = dateKey(selected)
  clock.viewYm = dateKey(view).slice(0, 7)

  // 跨北京时间午夜或从后台唤醒跨日时自动更新“今天”；若此前正停留在旧今天则同步跟进选中与月份。
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const syncToday = () => {
      const next = chinaToday(), nextKey = dateKey(next)
      if (nextKey === clock.todayKey) return
      const prevSafeKey = clock.safeTodayKey
      const nextSafe = clampCalendarDate(next)
      const wasOnToday = clock.selectedKey === prevSafeKey && clock.viewYm === prevSafeKey.slice(0, 7)
      setToday(next)
      if (wasOnToday) {
        setSelected(nextSafe)
        setView({ year: nextSafe.year, month: nextSafe.month, day: 1 })
      }
      requestWidgetRefresh()
    }
    const schedule = () => {
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(() => {
        syncToday()
        schedule()
      }, msUntilNextChinaDay())
    }
    schedule()
    const onPhase = (phase: string) => {
      if (phase === 'active') {
        syncToday()
        schedule()
      }
    }
    const phaseEvents = typeof AppEvents !== 'undefined' ? AppEvents?.scenePhase : undefined
    phaseEvents?.addListener?.(onPhase)
    return () => {
      if (timer !== null) clearTimeout(timer)
      phaseEvents?.removeListener?.(onPhase)
    }
  }, [])

  const days = useMemo(() => monthGrid(view, settings.weekStart), [view.year, view.month, settings.weekStart])
  const viewYears = useMemo(() => Array.from(new Set(days.filter(inCalendarRange).map(d => d.year))), [days])
  const { holidays, refreshHolidays, clearHolidays } = useHomeHolidays(viewYears, settings.weekStart)
  const jumpToday = () => {
    const now = chinaToday(), current = clampCalendarDate(now)
    if (dateKey(now) !== todayKey) setToday(now)
    setView({ year: current.year, month: current.month, day: 1 })
    setSelected(current)
  }
  const todayInfo = inCalendarRange(today) ? dayInfo(today) : null
  const todayShift = shiftOn(today, shiftState.config)
  const selectedKey = dateKey(selected)
  const isViewingToday = view.year === safeToday.year && view.month === safeToday.month && selectedKey === dateKey(safeToday)
  const rows = useMemo(() => Array.from({ length: 6 }, (_, r) => days.slice(r * 7, r * 7 + 7)), [days])
  return <NavigationStack>
    <ScrollView background="systemGroupedBackground"
      toolbar={{
        cancellationAction: <Button title="" systemImage="xmark" action={dismiss} />,
        topBarTrailing: <NavigationLink destination={<SettingsPage
          settings={settings} setSettings={setSettings}
          shiftState={shiftState} setShiftState={setShiftState}
          shiftEditor={shiftEditor} holidays={holidays}
          onRefreshHolidays={refreshHolidays}
          onClearHolidays={clearHolidays} />}>
          <Image systemName="ellipsis.circle" />
        </NavigationLink>,
      }}>
      <VStack alignment="leading" spacing={14} padding={{ leading: 14, trailing: 14, top: 6, bottom: 24 }}>
        <HStack spacing={12} padding={{ leading: 4, trailing: 4 }}>
          <VStack alignment="leading" spacing={3} contentShape="rect" onTapGesture={jumpToday}>
            <Text font={28} fontWeight="bold" foregroundStyle="label" monospacedDigit>{`${today.year}年${today.month}月${today.day}日`}</Text>
            {todayInfo ? <Text font={13} foregroundStyle="secondaryLabel">{`周${WEEKDAY_NAMES[todayInfo.weekday]} · ${todayInfo.footer}`}</Text> : null}
          </VStack>
          <Spacer />
          {!isViewingToday ? <Button buttonStyle="plain" action={jumpToday}>
            <HStack spacing={4} padding={{ top: 6, bottom: 6, leading: 11, trailing: 11 }}
              background={<Capsule fill={{ light: '#fdecec', dark: 'rgba(231, 71, 72, 0.22)' }} />}>
              <Image systemName="arrow.uturn.backward" font={11} fontWeight="semibold" foregroundStyle="#e74748" />
              <Text font={13} fontWeight="semibold" foregroundStyle="#e74748">今天</Text>
            </HStack>
          </Button> : todayShift ? <ShiftBadge shift={todayShift} width={48} height={22} font={11} insetText /> : null}
        </HStack>

        <Card padding={{ top: 14, bottom: 12, leading: 8, trailing: 8 }}>
          <VStack spacing={10} frame={{ maxWidth: 'infinity' }}>
            <HStack spacing={16} padding={{ leading: 8, trailing: 8 }} frame={{ maxWidth: 'infinity' }}>
              <Button buttonStyle="plain" action={() => move(-1)}>
                <ZStack frame={{ width: 32, height: 32 }}>
                  <Circle fill="tertiarySystemFill" frame={{ width: 32, height: 32 }} />
                  <Image systemName="chevron.left" font={13} fontWeight="semibold" foregroundStyle="#e74748" />
                </ZStack>
              </Button>
              <Spacer />
              <Text font={19} fontWeight="semibold" foregroundStyle="label" monospacedDigit>{`${view.year}年 ${view.month}月`}</Text>
              <Spacer />
              <Button buttonStyle="plain" action={() => move(1)}>
                <ZStack frame={{ width: 32, height: 32 }}>
                  <Circle fill="tertiarySystemFill" frame={{ width: 32, height: 32 }} />
                  <Image systemName="chevron.right" font={13} fontWeight="semibold" foregroundStyle="#e74748" />
                </ZStack>
              </Button>
            </HStack>

            <VStack spacing={6} contentShape="rect" onDragGesture={drag}>
              <HStack spacing={0}>
                {weekOrder(settings.weekStart).map(day => <Text font={13} fontWeight="medium" frame={{ maxWidth: 'infinity' }}
                  foregroundStyle={isWeekend(day) ? 'tertiaryLabel' : 'secondaryLabel'}>{`周${WEEKDAY_NAMES[day]}`}</Text>)}
              </HStack>
              <Rectangle fill="separator" frame={{ maxWidth: 'infinity', height: 0.5 }} opacity={0.55} />
              <ZStack clipped animation={slide}>
                <VStack key={`${view.year}-${view.month}`} spacing={4} transition={transition}>
                  {rows.map(row => <HStack spacing={0} frame={{ maxWidth: 'infinity' }}>
                    {row.map(d => <DayCell d={d} month={view.month} today={todayKey} selected={selectedKey}
                      holidays={holidays} settings={settings} shifts={shiftState.config} onSelect={setSelected} />)}
                  </HStack>)}
                </VStack>
              </ZStack>
            </VStack>
          </VStack>
        </Card>

        <Card padding={14}>
          <DateDetail today={today} selected={selected} holidays={holidays} shifts={shiftState.config} />
        </Card>
      </VStack>
    </ScrollView>
  </NavigationStack>
}
async function run() {
  const initialSettings = readAppearance()
  const initialShifts = readShifts()
  const initialEditor = createShiftEditor(initialShifts)
  await Navigation.present({
    element: <HomePage initialSettings={initialSettings} initialShifts={initialShifts} initialEditor={initialEditor} />,
    modalPresentationStyle: 'fullScreen',
  })
  Script.exit()
}
run()
