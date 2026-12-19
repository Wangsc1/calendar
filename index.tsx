import { Button, Capsule, Circle, GeometryReader, HStack, Image, Navigation, NavigationLink, NavigationStack, Rectangle, RoundedRectangle, Script, ScrollView, Spacer, Text, VStack, ZStack, useEffect, useMemo, useState } from 'scripting'
import type { VirtualNode } from 'scripting'
import { Appearance, CivilDate, WEEKDAY_NAMES, addDays, chinaToday, clampCalendarDate, dateKey, dayInfo, inCalendarRange, isWeekend, monthGrid, readAppearance, weekOrder } from './calendar'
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
const canSlide = typeof Animation !== 'undefined' && typeof Animation.easeOut === 'function'
  && typeof Transition !== 'undefined' && typeof Transition.pushFrom === 'function'
const ROW_GAP = 4
const GRID_HEIGHT = 6 * HOME_CELL_HEIGHT + 5 * ROW_GAP

type MonthEdge = 'leading' | 'trailing'
function useMonthPage(initial: CivilDate) {
  // 连续手势和按钮都从最近一次目标月起算；回到今天只提交一次选中日与月份。
  const [cursor] = useState({ current: {
    view: { ...initial, day: 1 }, selected: initial, edge: 'trailing' as MonthEdge, turn: 0, fade: 0,
    track: 0, previous: null as CivilDate | null, duration: 0.20,
  } })
  const [page, setPage] = useState(cursor.current)
  const update = (patch: Partial<typeof page>) => {
    cursor.current = { ...cursor.current, ...patch }
    setPage(cursor.current)
  }
  const showMonth = (target: CivilDate, select = false, animate = true, progress = 0) => {
    if (!inCalendarRange(target)) return
    const { view, selected, turn, fade, track } = cursor.current
    const delta = (target.year - view.year) * 12 + target.month - view.month
    if (!delta) {
      if (select && dateKey(selected) !== dateKey(target)) {
        // 同月不空滑：选中底形消退，详情卡原位交叉淡化。
        update({ selected: target, fade: animate ? fade + 1 : fade, duration: 0.20 })
      }
      return
    }
    update({
      view: { ...target, day: 1 }, selected: select ? target : selected,
      edge: delta > 0 ? 'trailing' : 'leading', turn: animate ? turn + 1 : turn,
      // 手势松开时复用当前两页，只补完剩余位移。按钮切月仍由外层执行一次推入。
      previous: progress > 0 ? view : null, track: progress > 0 ? track : track + 1,
      duration: 0.20 - 0.10 * Math.min(1, progress),
    })
  }
  const move = (step: 1 | -1, progress = 0) => showMonth(shiftMonth(cursor.current.view, step), false, true, progress)
  const animation = useMemo(() => canSlide ? Animation.easeOut(page.duration) : undefined, [page.duration])
  const transition = useMemo(() => canSlide ? Transition.pushFrom(page.edge) : undefined, [page.edge])
  const opacity = useMemo(() => canSlide && typeof Transition.opacity === 'function' ? Transition.opacity() : undefined, [])
  return {
    view: page.view, selected: page.selected, setSelected: (selected: CivilDate) => update({ selected }),
    returnToday: (today: CivilDate, animate = true) => showMonth(today, true, animate), move, transition,
    track: page.track, previous: page.previous,
    slide: animation ? { animation, value: page.turn + page.fade } : undefined,
    detailFade: animation && opacity ? { animation, value: page.fade } : undefined, opacity,
  }
}

// 翻页结束后分小批填充已有农历缓存；不预取假日、不写入存储、不触发页面刷新。
function useNearbyDays(view: CivilDate, weekStart: number) {
  useEffect(() => {
    const queue = [-1, 1].map(n => shiftMonth(view, n)).filter(inCalendarRange)
      .flatMap(month => monthGrid(month, weekStart)).filter(inCalendarRange)
    let index = 0
    const warm = () => {
      const end = Math.min(index + 6, queue.length)
      while (index < end) dayInfo(queue[index++])
      if (index < queue.length) timer = setTimeout(warm, 16)
    }
    let timer = setTimeout(warm, 240)
    return () => clearTimeout(timer)
  }, [view.year, view.month, weekStart])
}
function DayCell({ g, d, month, today, selected, holidays, settings, shifts, onSelect }: {
  g: ReturnType<typeof homeCellLayout>; d: CivilDate; month: number; today: string; selected: string; holidays: HolidayResult[]; settings: Appearance; shifts: ShiftSettings; onSelect: (d: CivilDate) => void
}) {
  if (!inCalendarRange(d)) {
    return <ZStack frame={{ width: g.width, height: g.height }} opacity={0.35}>
      <Text font={18} fontWeight="semibold" foregroundStyle="label" lineLimit={1}
        frame={{ width: g.width, height: 22 }} position={{ x: g.x, y: g.dateCenterY }}>{String(d.day)}</Text>
    </ZStack>
  }
  const info = dayInfo(d), isToday = info.key === today, isSelected = info.key === selected && !isToday
  const outside = d.month !== month, mark = holidayOn(d, holidays), shift = shiftOn(d, shifts)
  const dim = outside ? 0.35 : isWeekend(info.weekday) ? 0.55 : 1
  const color = isToday ? 'white' : 'label'
  const label = isToday || info.lunarDay === 1 ? info.lunarLabel : info.label
  const markColor = mark?.isOffDay ? '#55a9ff' : '#ffad52'
  const calendarOpacity = shift ? { opacity: isToday ? 1 : dim } : {}
  const todayFrame = { width: g.todayDiameter, height: g.todayDiameter }
  const todayPosition = { x: g.x, y: g.todayCenterY }
  const light = shift ? shiftPaint(shift, 'light') : null, dark = shift ? shiftPaint(shift, 'dark') : null
  return <ZStack frame={{ width: g.width, height: g.height }} opacity={shift ? 1 : isToday ? 1 : dim}
    contentShape="rect" onTapGesture={() => onSelect(d)}>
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
}
type Pan = { translation: { width: number; height: number } }
// 将拖动状态隔离在月历区域。拖动期间不改首页月份、选中日期、假日请求或详情卡。
function MonthBody({ pager, days, today, selected, holidays, settings, shifts }: {
  pager: ReturnType<typeof useMonthPage>; days: CivilDate[]; today: string; selected: string
  holidays: HolidayResult[]; settings: Appearance; shifts: ShiftSettings
}) {
  const { view, move, slide, transition, track, previous, setSelected } = pager
  const [finger] = useState({ view, x: 0, width: 0, reset: 0 })
  const [motion, paint] = useState({ view, x: 0, side: 0, reset: 0 })
  const springBack = useMemo(() => canSlide ? Animation.easeOut(0.15) : undefined, [])
  const snapBack = () => {
    if (!finger.x) return
    const side = finger.x < 0 ? 1 : -1
    finger.x = 0
    paint({ view: finger.view, x: 0, side, reset: ++finger.reset })
  }
  useEffect(() => {
    const events = typeof AppEvents !== 'undefined' ? AppEvents?.scenePhase : undefined
    const cancel = (phase: string) => { if (phase !== 'active') snapBack() }
    events?.addListener?.(cancel)
    return () => events?.removeListener?.(cancel)
  }, [])
  const drag = {
    minDistance: 12,
    onChanged: ({ translation: { width: dx, height: dy } }: Pan) => {
      if (!slide || finger.width <= 0) return
      if (Math.abs(dx) < Math.abs(dy) * 1.5 || !dx) return snapBack()
      const side = dx < 0 ? 1 : -1
      if (!inCalendarRange(shiftMonth(view, side))) return snapBack()
      const x = Math.round(Math.max(-finger.width, Math.min(finger.width, dx)))
      if (finger.view === view && finger.x === x) return
      finger.view = view
      finger.x = x
      paint({ view, x, side, reset: finger.reset })
    },
    onEnded: ({ predictedEndTranslation, translation }: Pan & { predictedEndTranslation: { width: number } }) => {
      const dx = predictedEndTranslation.width, x = translation.width, y = Math.abs(translation.height)
      // 沿原方向快速甩动可翻月，回拉、纵向拖动、短拖和越界都回原位。
      if (Math.abs(dx) < 50 || Math.abs(dx) < y * 1.5 || Math.abs(x) < y * 1.5 || x * dx <= 0) return snapBack()
      const step = dx < 0 ? 1 : -1
      if (!inCalendarRange(shiftMonth(view, step))) return snapBack()
      const progress = finger.view === view && finger.x * dx > 0 && finger.width > 0
        ? Math.abs(finger.x) / finger.width : 0
      finger.x = 0
      move(step, progress)
    },
  }
  // 复用本月与邻月行节点，偏移单独放在外层。
  const cache = useMemo(() => new Map<string, VirtualNode>(), [today, selected, holidays, settings, shifts])
  const grid = (width: number) => {
    finger.width = width
    const frame = { width, height: GRID_HEIGHT }
    const x = motion.view === view ? Math.max(-width, Math.min(width, motion.x)) : 0
    const other = motion.view === view && motion.side ? shiftMonth(view, motion.side) : previous
    function sheet(month: CivilDate) {
      const id = `${month.year}-${month.month}`
      const key = `${id}/${width}`
      const cached = cache.get(key)
      if (cached) {
        cache.delete(key)
        cache.set(key, cached)
        return cached
      }
      const g = homeCellLayout(width / 7)
      const dates = month === view ? days : monthGrid(month, settings.weekStart)
      const node = <VStack key={id} spacing={ROW_GAP} frame={frame}>
        {Array.from({ length: 6 }, (_, i) => <HStack spacing={0}>
          {dates.slice(i * 7, i * 7 + 7).map(d => <DayCell g={g} d={d} month={month.month} today={today} selected={selected}
            holidays={holidays} settings={settings} shifts={shifts} onSelect={setSelected} />)}
        </HStack>)}
      </VStack>
      if (cache.size >= 3) {
        const oldest = cache.keys().next()
        if (!oldest.done) cache.delete(oldest.value)
      }
      cache.set(key, node)
      return node
    }
    // 相邻月奇偶性不同（包括 12 月/1 月）。交接时保持两层的顺序和标识不变。
    const slot = (parity: number) => {
      const month = view.month % 2 === parity ? view : other
      const step = month ? (month.year - view.year) * 12 + month.month - view.month : 1
      return <VStack key={parity} spacing={0} frame={frame} offset={{ x: x + step * width, y: 0 }} disabled={step !== 0}>
        {month ? sheet(month) : null}
      </VStack>
    }
    const returning = motion.view === view && motion.side !== 0 && motion.x === 0
    const settle = slide ? {
      animation: returning && springBack ? springBack : slide.animation, value: slide.value + motion.reset,
    } : undefined
    return <ZStack clipped frame={frame} animation={settle}>
      <ZStack key={`track-${track}`} frame={frame} clipped transition={transition}>
        {slot(0)}{slot(1)}
      </ZStack>
    </ZStack>
  }
  return <VStack spacing={6} contentShape="rect" onDragGesture={drag} onDisappear={snapBack}>
    <HStack spacing={0}>
      {weekOrder(settings.weekStart).map(day => <Text font={13} fontWeight="medium" frame={{ maxWidth: 'infinity' }}
        foregroundStyle={isWeekend(day) ? 'tertiaryLabel' : 'secondaryLabel'}>{`周${WEEKDAY_NAMES[day]}`}</Text>)}
    </HStack>
    <Rectangle fill="separator" frame={{ maxWidth: 'infinity', height: 0.5 }} opacity={0.55} />
    <VStack spacing={0} frame={{ maxWidth: 'infinity', height: GRID_HEIGHT }}>
      <GeometryReader>{proxy => grid(proxy.size.width)}</GeometryReader>
    </VStack>
  </VStack>
}
function HomePage({ initialSettings, initialShifts, initialEditor }: {
  initialSettings: Appearance; initialShifts: ShiftRead; initialEditor: ShiftEditor
}) {
  const dismiss = Navigation.useDismiss()
  const [today, setToday] = useState(chinaToday())
  const todayKey = dateKey(today), safeToday = clampCalendarDate(today)
  const [settings, setSettings] = useState(initialSettings)
  const pager = useMonthPage(safeToday)
  const { view, selected, returnToday, move, detailFade, opacity } = pager
  useNearbyDays(view, settings.weekStart)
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
      if (wasOnToday) returnToday(nextSafe, false)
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
    returnToday(current)
  }
  const todayInfo = inCalendarRange(today) ? dayInfo(today) : null
  const todayShift = shiftOn(today, shiftState.config)
  const selectedKey = dateKey(selected)
  const isViewingToday = view.year === safeToday.year && view.month === safeToday.month && selectedKey === dateKey(safeToday)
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

            <MonthBody pager={pager} days={days} today={todayKey} selected={selectedKey}
              holidays={holidays} settings={settings} shifts={shiftState.config} />
          </VStack>
        </Card>

        <Card padding={14}>
          <ZStack animation={detailFade}>
            <VStack key={`detail-${detailFade?.value ?? 0}`} spacing={0} transition={opacity}>
              <DateDetail today={today} selected={selected} holidays={holidays} shifts={shiftState.config} />
            </VStack>
          </ZStack>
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
