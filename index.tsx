import { Button, Capsule, Circle, GeometryReader, HStack, Image, Navigation, NavigationLink, NavigationStack, Rectangle, RoundedRectangle, Script, ScrollView, Spacer, Text, VStack, ZStack, useEffect, useMemo, useObservable, useState } from 'scripting'
import type { Observable, VirtualNode } from 'scripting'
import { Appearance, CivilDate, WEEKDAY_NAMES, addDays, chinaToday, clampCalendarDate, dateKey, dayInfo, inCalendarRange, isWeekend, monthGrid, readAppearance, weekOrder } from './calendar'
import { HolidayResult, holidayOn, holidayYears } from './holidays'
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
  && typeof Transition !== 'undefined'
const ROW_GAP = 4
const GRID_HEIGHT = 6 * HOME_CELL_HEIGHT + 5 * ROW_GAP

type TodayPreview = { date: CivilDate; index: number }
function useMonthPage(initial: CivilDate) {
  // 预备帧不改变当前标题、选中日期和动画序号。
  const [cursor] = useState({ current: {
    view: { ...initial, day: 1 }, selected: initial, turn: 0,
    index: 0, origin: initial, duration: 0.20,
    preview: null as TodayPreview | null,
  } })
  const [page, setPage] = useState(cursor.current)
  const update = (patch: Partial<typeof page>) => {
    cursor.current = { ...cursor.current, preview: null, ...patch }
    setPage(cursor.current)
  }
  const showMonth = (target: CivilDate, select = false, animate = true, progress = 0) => {
    if (!inCalendarRange(target)) return
    const { view, selected, turn, index } = cursor.current
    const delta = (target.year - view.year) * 12 + target.month - view.month
    if (!delta) {
      if (select && dateKey(selected) !== dateKey(target)) {
        // 同月只让日期区的选中标记消退，详情文字不创建第二个副本。
        update({ selected: target, turn: animate ? turn + 1 : turn, duration: 0.20 })
      }
      return
    }
    update({
      view: { ...target, day: 1 }, selected: select ? target : selected,
      // 只修改同一条轨道的目标位置。即使远距回今天，也只跨一格。
      index: index + Math.sign(delta), origin: view, turn: animate ? turn + 1 : turn,
      duration: 0.20 - 0.10 * Math.min(1, progress),
    })
  }
  const move = (step: 1 | -1, progress = 0) => showMonth(shiftMonth(cursor.current.view, step), false, true, progress)
  const animation = useMemo(() => canSlide ? Animation.easeOut(page.duration) : undefined, [page.duration])
  const returnToday = (date: CivilDate, animate = true) => {
    const { view, index, preview } = cursor.current
    const direction = Math.sign((date.year - view.year) * 12 + date.month - view.month)
    if (!direction || !animate || !canSlide || typeof useObservable !== 'function') {
      showMonth(date, true, animate)
    } else if (!preview || dateKey(preview.date) !== dateKey(date)) {
      // 远距返回时，先把目标位置的邻月替换为今天所在月，再单独移动轨道。
      update({ preview: { date, index: index + direction } })
    }
  }
  const commitPreview = useMemo(() => {
    const request = page.preview
    return () => {
      if (request && cursor.current.preview === request) showMonth(request.date, true, false)
    }
  }, [page.preview])
  return {
    view: page.view, selected: page.selected,
    select: (month: CivilDate, selected: CivilDate) => {
      const current = cursor.current.view
      if (current.year === month.year && current.month === month.month) update({ selected })
    },
    returnToday, move, preview: page.preview, commitPreview,
    cancelPreview: () => { if (cursor.current.preview) update({}) },
    index: page.index, origin: page.origin,
    slide: animation ? { animation, value: page.turn } : undefined,
  }
}

// 翻页结束后分小批填充已有农历缓存；不预取假日、不写入存储、不触发页面刷新。
function useNearbyDays(view: CivilDate, weekStart: number) {
  useEffect(() => {
    // 轨道已有相邻两页，预热真正需要补入的下一对月份。
    const radius = canSlide && typeof useObservable === 'function' ? 2 : 1
    const queue = [-radius, radius].map(n => shiftMonth(view, n)).filter(inCalendarRange)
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
type Pan = { time?: number; translation: { width: number; height: number }; startLocation?: { x: number; y: number } }
const gestureOrigin = (p: Pan['startLocation']) => p ? `${p.x},${p.y}` : ''
type Motion = { view: CivilDate; x: number; reset: number }
type Pager = ReturnType<typeof useMonthPage>

// 只有这一层订阅手指位置，GeometryReader、星期栏和日期行不订阅。
// 三页共用一个 offset，原生插值期间相邻页始终相距整整一页，不叠加 pushFrom 过渡。
function MonthRail({ pager, motion, width, children }: {
  pager: Pager; motion: Observable<Motion>; width: number; children: VirtualNode
}) {
  const { view, slide, index, preview, commitPreview } = pager
  const pan = motion.value
  const x = pan.view === view ? Math.max(-width, Math.min(width, pan.x)) : 0
  const springBack = useMemo(() => canSlide ? Animation.easeOut(0.15) : undefined, [])
  const returning = pan.view === view && pan.reset > 0 && pan.x === 0
  const frame = { width, height: GRID_HEIGHT }
  const [travel, setTravel] = useState<TodayPreview | null>(null)
  const trip = useMemo(() => ({ started: false, disposed: false }), [preview])
  const moving = preview !== null && travel === preview
  // 预备帧挂载后才移动轨道；动画只作用于此层，标题和详情不参与插值。
  // 结束时提交新月份，轨道的实际坐标不变。旧回调无法提交已被取消的请求。
  const start = () => {
    if (!preview || trip.started || trip.disposed) return
    trip.started = true
    if (typeof withAnimation !== 'function') { setTravel(preview); return }
    const finish = () => { if (!trip.disposed) commitPreview() }
    try {
      void withAnimation(Animation.easeOut(0.20), 'logicallyComplete', () => {
        if (!trip.disposed) setTravel(preview)
      }).then(finish, finish)
    } catch { finish() }
  }
  useEffect(() => {
    if (!preview) return
    trip.disposed = false
    // 仅防原生挂载／完成事件丢失；不靠定时器推算何时绘制完第一帧。
    const guard = setTimeout(commitPreview, 900)
    return () => { trip.disposed = true; clearTimeout(guard) }
  }, [trip])
  const legacyTravel = moving && typeof withAnimation !== 'function'
  useEffect(() => {
    if (!legacyTravel) return
    const timer = setTimeout(commitPreview, 210)
    return () => clearTimeout(timer)
  }, [legacyTravel, commitPreview])
  const settle = slide ? {
    animation: returning && springBack ? springBack : slide.animation, value: slide.value + pan.reset + (legacyTravel ? 1 : 0),
  } : undefined
  const position = moving ? preview.index : index
  return <ZStack clipped frame={frame} animation={settle}
    overlay={preview ? <Rectangle fill="clear" frame={{ width: 1, height: 1 }} onAppear={start} /> : undefined}>
    <VStack frame={frame} spacing={0} offset={{ x: x - position * width, y: 0 }}>{children}</VStack>
  </ZStack>
}

// 旧宿主保留直接翻月，避免在没有 useObservable 时整页无法挂载。
const usePan = typeof useObservable === 'function'
  ? (view: CivilDate) => useObservable<Motion>(() => ({ view, x: 0, reset: 0 }))
  : (_view: CivilDate) => null

function MonthBody({ pager, days, today, selected, holidays, settings, shifts }: {
  pager: Pager; days: CivilDate[]; today: string; selected: string
  holidays: HolidayResult[]; settings: Appearance; shifts: ShiftSettings
}) {
  const { view, move, slide, index, select } = pager
  const [finger] = useState({ view, x: 0, width: 0, reset: 0, active: true, visible: true, tracking: false, start: '', cancelled: false })
  const motion = usePan(view)
  // 第一笔位移立即显示。密集事件只保留最新值，避免 JS 桥依次重绘已过时的位置。
  // 旧宿主未带 time 时保留直接更新；结算仅使用已经显示的位移。
  const [updates] = useState({ timer: null as ReturnType<typeof setTimeout> | null,
    last: -Infinity, pendingX: 0, pendingTime: 0, generation: 0 })
  const discard = () => {
    if (updates.timer !== null) clearTimeout(updates.timer)
    updates.timer = null
    updates.last = -Infinity
    updates.generation++
  }
  useEffect(() => discard, [view])
  const paint = (x: number, time?: number) => {
    if (finger.view === view && finger.x === x) return
    finger.view = view
    finger.x = x
    updates.last = time ?? -Infinity
    motion?.setValue({ view, x, reset: finger.reset })
  }
  const follow = (x: number, time?: number) => {
    const elapsed = time === undefined ? Infinity : time - updates.last
    if (elapsed < 0 || elapsed >= 8 || finger.view !== view || x * finger.x <= 0) {
      discard()
      paint(x, time)
      return
    }
    updates.pendingX = x
    updates.pendingTime = time ?? 0
    if (updates.timer !== null) return
    const generation = updates.generation
    updates.timer = setTimeout(() => {
      if (updates.generation !== generation) return
      updates.timer = null
      paint(updates.pendingX, updates.pendingTime)
    }, Math.ceil(8 - elapsed))
  }
  const snapBack = () => {
    discard()
    if (!finger.x) return
    finger.x = 0
    motion?.setValue({ view: finger.view, x: 0, reset: ++finger.reset })
  }
  const interrupt = () => {
    if (finger.tracking) finger.cancelled = true
    finger.tracking = false
    snapBack()
    pager.cancelPreview()
  }
  useEffect(() => {
    const events = typeof AppEvents !== 'undefined' ? AppEvents?.scenePhase : undefined
    const cancel = (phase: string) => {
      finger.active = phase === 'active'
      if (!finger.active) interrupt()
    }
    events?.addListener?.(cancel)
    return () => events?.removeListener?.(cancel)
  }, [])
  const instant = useMemo(() => canSlide && typeof Transition.identity === 'function' ? Transition.identity() : undefined, [])
  const drag = {
    minDistance: 12,
    onChanged: ({ translation: { width: dx, height: dy }, startLocation, time }: Pan) => {
      if (!finger.active || !finger.visible) return
      finger.cancelled = false
      finger.tracking = true
      finger.start = gestureOrigin(startLocation)
      if (!slide || !motion || finger.width <= 0) return
      if (!dx || Math.abs(dx) < Math.abs(dy) * 1.5) return snapBack()
      if (!inCalendarRange(shiftMonth(view, dx < 0 ? 1 : -1))) return snapBack()
      const x = Math.round(Math.max(-finger.width, Math.min(finger.width, dx)))
      pager.cancelPreview()
      follow(x, time)
    },
    onEnded: ({ predictedEndTranslation, translation, startLocation }: Pan & { predictedEndTranslation: { width: number } }) => {
      // 新手势已开始时，旧手势迟到的结束不能提交也不能回正新手势。
      const start = gestureOrigin(startLocation)
      const different = Boolean(finger.start && start && start !== finger.start)
      if (finger.tracking && different) return
      discard()
      finger.tracking = false
      if ((finger.cancelled && !different) || !finger.active || !finger.visible) {
        finger.cancelled = false
        return snapBack()
      }
      finger.cancelled = false
      const dx = predictedEndTranslation.width, x = translation.width, y = Math.abs(translation.height)
      if (Math.abs(dx) < 50 || Math.abs(dx) < y * 1.5 || Math.abs(x) < y * 1.5 || x * dx <= 0) return snapBack()
      const step = dx < 0 ? 1 : -1
      if (!inCalendarRange(shiftMonth(view, step))) return snapBack()
      const progress = finger.view === view && finger.x * dx > 0 && finger.width > 0
        ? Math.abs(finger.x) / finger.width : 0
      finger.x = 0
      move(step, progress)
    },
  }
  type Page = { node: VirtualNode; dates: CivilDate[]; signature: string }
  const cache = useMemo(() => new Map<string, Page>(), [today, settings, shifts])
  const grid = (width: number) => {
    finger.width = width
    const frame = { width, height: GRID_HEIGHT }
    const g = homeCellLayout(width / 7)
    function sheet(month: CivilDate, selection: string) {
      if (!inCalendarRange(month)) return null
      const id = `${month.year}-${month.month}`
      const key = `${id}/${width}`
      const cached = cache.get(key)
      const dates = cached?.dates ?? (month === view ? days : monthGrid(month, settings.weekStart))
      // 切换年份时，只更新本页 42 格真正显示的选中标记及休班数据。
      const first = dateKey(dates[0]), last = dateKey(dates[41])
      const visible = (date: string) => date >= first && date <= last
      const signature = (visible(selection) ? selection : '') + '|' + dates.map(d => {
        const mark = holidayOn(d, holidays)
        return mark ? (mark.isOffDay ? '休' : '班') : '-'
      }).join('')
      if (cached?.signature === signature) return cached.node
      const node = <VStack key={id} spacing={ROW_GAP} frame={frame} transition={instant} background={CARD_BG}>
        {Array.from({ length: 6 }, (_, i) => <HStack spacing={0}>
          {dates.slice(i * 7, i * 7 + 7).map(d => <DayCell g={g} d={d} month={month.month} today={today} selected={selection}
            holidays={holidays} settings={settings} shifts={shifts} onSelect={date => select(month, date)} />)}
        </HStack>)}
      </VStack>
      if (motion && slide) cache.set(key, { dates, node, signature })
      return node
    }
    if (!motion || !slide) return <ZStack clipped frame={frame}>{sheet(view, selected)}</ZStack>
    const keep = new Set<string>()
    const slots = [0, 1, 2].map(slot => {
      // 每次提交后立即备齐目标月的左右页。保留共用位置的 key 和坐标，
      // 只在远端换掉已移出视口的一格；下一次起滑无需等待回收或临时换页。
      const step = ((slot - index + 1) % 3 + 3) % 3 - 1
      const position = index + step
      const prepared = pager.preview?.index === position ? pager.preview.date : null
      const month = prepared ?? (step === 0 ? view : shiftMonth(view, step))
      const selection = prepared ? dateKey(prepared) : selected
      keep.add(`${month.year}-${month.month}/${width}`)
      return <VStack key={`rail-${position}`} spacing={0} frame={frame} transition={instant}
        offset={{ x: position * width, y: 0 }}>
        {sheet(month, selection)}
      </VStack>
    })
    for (const key of cache.keys()) if (!keep.has(key)) cache.delete(key)
    return <MonthRail pager={pager} motion={motion} width={width}>
      <ZStack frame={frame}>{slots}</ZStack>
    </MonthRail>
  }
  return <VStack spacing={6} contentShape="rect" onDragGesture={drag}
    onAppear={() => { finger.visible = true }} onDisappear={() => { finger.visible = false; interrupt() }}>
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
  const { view, selected, returnToday, move } = pager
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
  const viewYears = useMemo(() => holidayYears(days), [days])
  const displayYears = useMemo(() => {
    const visible = pager.preview ? [view, pager.preview.date] : [view]
    const local = visible.flatMap(m => [-1, 0, 1].flatMap(n => monthGrid(shiftMonth(m, n), settings.weekStart)))
    return [...new Set([...viewYears, ...holidayYears([selected, ...local])])]
  }, [viewYears, view, pager.preview, selected, settings.weekStart])
  const { holidays, refreshHolidays, clearHolidays } = useHomeHolidays(viewYears, settings.weekStart, displayYears)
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
