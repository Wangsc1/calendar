import { Button, Capsule, Circle, DragGesture, GeometryReader, HStack, Image, Navigation, NavigationLink, NavigationStack, Rectangle, RoundedRectangle, Script, ScrollView, Spacer, Text, VStack, ZStack, useEffect, useMemo, useState } from 'scripting'
import type { VirtualNode } from 'scripting'
import { Appearance, CivilDate, WEEKDAY_NAMES, addDays, appearanceForEdit, chinaToday, clampCalendarDate, dateKey, dayInfo, inCalendarRange, isWeekend, monthGrid, readAppearance, weekOrder } from './calendar'
import { HolidayResult, holidayOn, holidayYears } from './holidays'
import { useHomeHolidays } from './home-holidays'
import { requestWidgetRefresh } from './widget-refresh'
import { DateDetail } from './date-detail'
import { SettingsPage } from './settings'
import { ShiftRead, ShiftSettings, readShifts, shiftOn } from './shifts'
import { card, cinnabar, faded, ink, jade, monthNames, muted, paper, rest, rule, secondary, selection, song, todayRed, work } from './theme'
import { ShiftEditor, createShiftEditor, refreshShiftEditor } from './shift-editor'
import { CALENDAR_TODAY_CORNER } from './calendar-geometry'
import { HOME_CELL_HEIGHT, homeCellLayout } from './home-cell-layout'
import { shiftLabelFont, shiftPaint } from './shift-style'

declare const AppEvents: {
  scenePhase?: {
    addListener?: (listener: (phase: string) => void) => void
    removeListener?: (listener: (phase: string) => void) => void
  }
} | undefined

const CARD_SHADOW = { color: 'rgba(25, 45, 50, 0.045)', radius: 9, x: 0, y: 3 }

const HOME_SECTION_GAP = 18
const HOME_CARD_MARGIN = 9

// 将横向外留白和卡片内边距分开。避免把 padding 作为自定义组件参数，
// 由宿主再次作用于卡片外层；纵向间距只由首页 VStack 负责。
function Card({ contentInsets, children }: {
  contentInsets: { horizontal: number; top: number; bottom: number }
  children?: VirtualNode | VirtualNode[]
}) {
  return <VStack alignment="leading" spacing={0} padding={{ horizontal: HOME_CARD_MARGIN }}>
    <VStack alignment="leading" spacing={0} frame={{ maxWidth: 'infinity', alignment: 'leading' }}
      background={<RoundedRectangle cornerRadius={23} fill={card} />} shadow={CARD_SHADOW}>
      <VStack alignment="leading" spacing={0} padding={contentInsets}>{children}</VStack>
    </VStack>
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
const TURN_SECONDS = 0.20
const ROW_GAP = 4
const GRID_HEIGHT = 6 * HOME_CELL_HEIGHT + 5 * ROW_GAP

type PagePreview = { date: CivilDate; index: number }
type Departure = { date: CivilDate; index: number; selected: CivilDate }
function useMonthPage(initial: CivilDate, updateToday: (date: CivilDate) => void) {
  // 预备帧不改变当前标题、选中日期和动画序号。
  const [cursor] = useState({ current: {
    view: { ...initial, day: 1 }, selected: initial, turn: 0,
    index: 0, origin: initial,
    preview: null as PagePreview | null, departure: null as Departure | null,
  } })
  const [page, setPage] = useState(cursor.current)
  const update = (patch: Partial<typeof page>) => {
    cursor.current = { ...cursor.current, preview: null, ...patch }
    setPage(cursor.current)
  }
  const showMonth = (target: CivilDate, select = false, animate = true) => {
    if (!inCalendarRange(target)) return
    const { view, selected, turn, index } = cursor.current
    const delta = (target.year - view.year) * 12 + target.month - view.month
    if (!delta) {
      if (select && dateKey(selected) !== dateKey(target)) {
        // 同月只让日期区的选中标记消退，详情文字不创建第二个副本。
        update({ selected: target, turn: animate ? turn + 1 : turn })
      } else if (cursor.current.preview) update({})
      return
    }
    update({
      view: { ...target, day: 1 }, selected: select ? target : selected,
      // 只修改同一条轨道的目标位置。即使远距回今天，也只跨一格。
      index: index + Math.sign(delta), origin: view, turn: animate ? turn + 1 : turn,
      // 远距返回时，出发月不一定是本月的相邻月。保留移出页原有内容，
      // 不在动画过程中把它换成另一个月，也不在动画结束时再回写坐标。
      departure: select && animate && canSlide ? { date: view, index, selected } : null,
    })
  }
  // 手势松手和箭头走同一条路径：一次只提交一页，始终播放完整的减速动画。
  const move = (step: 1 | -1) => showMonth(shiftMonth(cursor.current.view, step))
  const animation = useMemo(() => canSlide ? Animation.easeOut(TURN_SECONDS) : undefined, [])
  const returnToday = (date: CivilDate, animate = true) => {
    const { view, index, preview } = cursor.current
    const direction = Math.sign((date.year - view.year) * 12 + date.month - view.month)
    if (!direction || !animate || !canSlide) {
      showMonth(date, true, animate)
    } else if (!preview || dateKey(preview.date) !== dateKey(date)) {
      // 远距返回时，先把目标位置的邻月替换为今天所在月，再单独移动轨道。
      update({ preview: { date, index: index + direction } })
    }
  }
  const commitPreview = useMemo(() => {
    const request = page.preview
    return () => {
      if (!request || cursor.current.preview !== request) return
      // 挂载或兜底回调可能跨过北京时间零点。不要让昨晚的目标覆盖今天，
      // 也不把未预备的新月份当成已挂载页面滑入。
      const now = chinaToday(), target = clampCalendarDate(now)
      if (dateKey(target) !== dateKey(request.date)) {
        updateToday(now)
        showMonth(target, true, false)
        return
      }
      showMonth(request.date, true)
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
    followingToday: (previous: CivilDate) => {
      const current = cursor.current
      return current.preview !== null || (dateKey(current.selected) === dateKey(previous) &&
        current.view.year === previous.year && current.view.month === previous.month)
    },
    index: page.index, origin: page.origin, departure: page.departure,
    slide: animation ? { animation, value: page.turn } : undefined,
  }
}

// 翻页结束后分小批填充已有农历缓存；不预取假日、不写入存储、不触发页面刷新。
function useNearbyDays(view: CivilDate, weekStart: number) {
  useEffect(() => {
    // 轨道已有相邻两页，预热真正需要补入的下一对月份。
    const radius = canSlide ? 2 : 1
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
  const color = isToday ? 'white' : isSelected ? ink : outside ? faded : isWeekend(info.weekday) ? secondary : ink
  const lunarColor = isToday || isSelected ? color : info.festivals.length ? cinnabar : outside ? faded : info.term ? jade : muted
  const label = isToday ? info.lunarLabel : info.label
  const markColor = mark?.isOffDay ? rest : work
  const todayFrame = { width: g.todayDiameter, height: g.todayDiameter }
  const todayPosition = { x: g.x, y: g.todayCenterY }
  const light = shift ? shiftPaint(shift, 'light') : null, dark = shift ? shiftPaint(shift, 'dark') : null
  return <ZStack frame={{ width: g.width, height: g.height }}
    contentShape="rect" onTapGesture={() => onSelect(d)}>
    {/* 今日与非今日选择共用同一几何底形，避免整格background把灰圈中心移向班次。 */}
    {isToday || isSelected ? settings.todayShape === 'circle'
      ? <Circle fill={isToday ? todayRed : selection} frame={todayFrame} position={todayPosition} />
      : <RoundedRectangle cornerRadius={CALENDAR_TODAY_CORNER}
          fill={isToday ? todayRed : selection} frame={todayFrame} position={todayPosition} /> : null}
    <Text font={18} fontWeight={isToday || isSelected ? 'semibold' : 'medium'} foregroundStyle={color} lineLimit={1}
      frame={{ width: g.width, height: 22 }} position={{ x: g.x, y: g.dateCenterY }}>{String(d.day)}</Text>
    <Text font={10} fontWeight="medium" foregroundStyle={lunarColor} lineLimit={1} minScaleFactor={0.6}
      frame={{ width: Math.max(0, g.width - 6), height: 12 }} position={{ x: g.x, y: g.lunarCenterY }}>{label}</Text>
    {/* 休/班保持在公历数字右上角相对位置，并在窄屏格宽下自动钳制防止越出格右缘。 */}
    {mark && (isToday || isSelected) ? <Circle fill={card}
      frame={settings.holidayStyle === 'dot' ? { width: 9, height: 9 } : { width: 12, height: 12 }}
      position={{ x: g.holidayX, y: g.holidayY }} /> : null}
    {mark ? <Text font={9} fontWeight="bold" foregroundStyle={markColor} lineLimit={1} fixedSize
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
type SwipeEnd = {
  time?: number
  startLocation?: { x: number; y: number }
  translation: { width: number; height: number }
  predictedEndTranslation?: { width: number; height?: number }
}
const MIN_SWIPE = 12
const REPLAY_WINDOW_MS = 32
function swipeDirection({ translation, predictedEndTranslation }: SwipeEnd): -1 | 0 | 1 {
  const x = translation.width, distance = Math.abs(x), vertical = Math.abs(translation.height)
  if (!Number.isFinite(distance) || !Number.isFinite(vertical) ||
      distance < MIN_SWIPE || distance < vertical * 1.5) return 0
  const dx = predictedEndTranslation?.width ?? x
  const dy = Math.abs(predictedEndTranslation?.height ?? translation.height)
  // 短滑和长滑都按实际横移翻页，不要求额外惯性。预测值只排除明显回拉和转向纵滚。
  const verticalBias = distance < 50 ? 1.5 : 1
  if (x * dx < 0 || (dy > distance && dy * verticalBias > Math.abs(dx))) return 0
  return x < 0 ? 1 : -1
}
type Pager = ReturnType<typeof useMonthPage>

// 轨道的目标位置只取整页，拖动中不向 JS 发送位置，也不更新日期格。
function MonthRail({ pager, width, children }: {
  pager: Pager; width: number; children: VirtualNode
}) {
  const { slide, index, preview, commitPreview } = pager
  const frame = { width, height: GRID_HEIGHT }
  // 屏外内容挂载后，像点击箭头一样一次性提交标题、选中日和整页目标。
  // 不再另起 withAnimation，也不等待完成回调来补最后一段位移。
  useEffect(() => {
    if (!preview) return
    const guard = setTimeout(commitPreview, 900) // 仅兜底宿主未报告挂载
    return () => clearTimeout(guard)
  }, [preview, commitPreview])
  return <ZStack clipped frame={frame} animation={slide}
    overlay={preview ? <Rectangle key={`${preview.index}-${dateKey(preview.date)}`} fill="clear"
      frame={{ width: 1, height: 1 }} onAppear={commitPreview} /> : undefined}>
    <VStack frame={frame} spacing={0} offset={{ x: 0 - index * width, y: 0 }}>{children}</VStack>
  </ZStack>
}

function MonthBody({ pager, days, today, selected, holidays, settings, shifts }: {
  pager: Pager; days: CivilDate[]; today: string; selected: string
  holidays: HolidayResult[]; settings: Appearance; shifts: ShiftSettings
}) {
  const { view, move, slide, index, select } = pager
  // 隐藏/后台时作废已绑定的松手回调，回来再绑定新一代，不需要跟踪手指位置。
  const [gate] = useState({ active: true, visible: true, generation: 0 })
  const [generation, rebind] = useState(0)
  const interrupt = () => {
    gate.generation++
    pager.cancelPreview()
  }
  useEffect(() => {
    const events = typeof AppEvents !== 'undefined' ? AppEvents?.scenePhase : undefined
    const onPhase = (phase: string) => {
      const active = phase === 'active'
      if (gate.active === active) return
      gate.active = active
      if (!active) interrupt()
      else if (gate.visible) rebind(gate.generation)
    }
    events?.addListener?.(onPhase)
    return () => { gate.visible = false; events?.removeListener?.(onPhase) }
  }, [])
  const instant = useMemo(() => canSlide && typeof Transition.identity === 'function' ? Transition.identity() : undefined, [])
  // 同一可见周期保持同一个识别器，翻月/假日回填不重绑。move 通过稳定 cursor 读取最新月份。
  const swipe = useMemo(() => {
    let last: SwipeEnd | undefined
    let receivedAt = 0
    const onEnded = (event: SwipeEnd) => {
      if (!gate.active || !gate.visible || generation !== gate.generation) return
      const step = swipeDirection(event)
      if (!step) return
      // 时间戳不是手势序号。只在短暂的回调重投窗口内查重，不用全局递增时间拦截后续操作。
      const now = Date.now()
      if (last && now >= receivedAt && now - receivedAt < REPLAY_WINDOW_MS) {
        const sameStart = event.startLocation?.x === last.startLocation?.x && event.startLocation?.y === last.startLocation?.y
        const sameMove = event.translation.width === last.translation.width && event.translation.height === last.translation.height
        if (event === last) return
        if (event.time != null && event.time > 0 && last.time != null && sameStart) {
          const delay = last.time - event.time
          if ((delay === 0 && sameMove) || (delay > 0 && delay < REPLAY_WINDOW_MS)) return
        }
      }
      last = event
      receivedAt = now
      move(step)
    }
    // 与外层纵向 ScrollView 并行识别，只提交松手事件；旧宿主保留直接手势。
    if (typeof DragGesture === 'function') {
      return { simultaneousGesture: DragGesture({ minDistance: MIN_SWIPE }).onEnded(onEnded) }
    }
    return { onDragGesture: { minDistance: MIN_SWIPE, onEnded } }
  }, [generation])
  type Page = { node: VirtualNode; dates: CivilDate[]; signature: string }
  const cache = useMemo(() => new Map<string, Page>(), [today, settings, shifts])
  const grid = (width: number) => {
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
      const node = <VStack key={id} spacing={ROW_GAP} frame={frame} transition={instant} background={card}>
        {Array.from({ length: 6 }, (_, i) => <HStack spacing={0}>
          {dates.slice(i * 7, i * 7 + 7).map(d => <DayCell g={g} d={d} month={month.month} today={today} selected={selection}
            holidays={holidays} settings={settings} shifts={shifts} onSelect={date => select(month, date)} />)}
        </HStack>)}
      </VStack>
      if (slide) cache.set(key, { dates, node, signature })
      return node
    }
    if (!slide) return <ZStack clipped frame={frame}>{sheet(view, selected)}</ZStack>
    const keep = new Set<string>()
    function layer(month: CivilDate, selection: string) {
      keep.add(`${month.year}-${month.month}/${width}`)
      return sheet(month, selection)
    }
    const slots = [0, 1, 2].map(slot => {
      const step = ((slot - index + 1) % 3 + 3) % 3 - 1
      const position = index + step
      const prepared = pager.preview?.index === position ? pager.preview.date : null
      const outgoing = pager.departure?.index === position ? pager.departure : null
      const month = prepared ?? (step === 0 ? view : shiftMonth(view, step))
      // 远距返回时，真实邻月先在出发页的实色背景下挂载。移出页原样保留，
      // 反向翻月只撤去屏外的旧页，直接使用已存在的邻月，不再二次等待 onAppear。
      const layers = []
      if (step === 0 && pager.preview) {
        const neighbor = shiftMonth(pager.preview.date, index - pager.preview.index)
        if (neighbor.year !== view.year || neighbor.month !== view.month) {
          layers.push(layer(neighbor, dateKey(pager.preview.date)))
        }
      }
      if (outgoing && !prepared) {
        if (month.year !== outgoing.date.year || month.month !== outgoing.date.month) {
          layers.push(layer(month, selected))
        }
        layers.push(layer(outgoing.date, dateKey(outgoing.selected)))
      } else {
        layers.push(layer(month, prepared ? dateKey(prepared) : selected))
      }
      return <ZStack key={`rail-${position}`} frame={frame} transition={instant}
        offset={{ x: position * width, y: 0 }}>{layers}</ZStack>
    })
    for (const key of cache.keys()) if (!keep.has(key)) cache.delete(key)
    return <MonthRail pager={pager} width={width}>
      <ZStack frame={frame}>{slots}</ZStack>
    </MonthRail>
  }
  return <VStack spacing={6} contentShape="rect" {...swipe}
    onAppear={() => {
      gate.visible = true
      if (gate.active && generation !== gate.generation) rebind(gate.generation)
    }} onDisappear={() => { gate.visible = false; interrupt() }}>
    <HStack spacing={0}>
      {weekOrder(settings.weekStart).map(day => <Text font={13} fontWeight="medium" frame={{ maxWidth: 'infinity' }}
        foregroundStyle={isWeekend(day) ? jade : secondary}>{`周${WEEKDAY_NAMES[day]}`}</Text>)}
    </HStack>
    <Rectangle fill={rule} frame={{ maxWidth: 'infinity', height: 0.5 }} />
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
  const [settings, applySettings] = useState(initialSettings)
  const [clock] = useState({ today, settings, recheck: (): void => {} })
  const setSettings = (value: Appearance) => {
    if (JSON.stringify(value) === JSON.stringify(clock.settings)) return
    clock.settings = value
    applySettings(value)
  }
  // 时钟、唤醒、点击今天与预备页完成共用同一日期闸门，不等待下一次渲染。
  const updateToday = (next: CivilDate) => {
    if (dateKey(next) === dateKey(clock.today)) return false
    clock.today = next
    setToday(next)
    clock.recheck()
    requestWidgetRefresh()
    return true
  }
  const pager = useMonthPage(safeToday, updateToday)
  const { view, selected, returnToday, move } = pager
  useNearbyDays(view, settings.weekStart)
  const [shiftState, setShiftState] = useState(initialShifts)
  const [shiftEditor] = useState(initialEditor)
  // 跨北京时间午夜或从后台唤醒跨日时自动更新“今天”；若此前正停留在旧今天则同步跟进选中与月份。
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const syncToday = () => {
      const next = chinaToday(), previous = clampCalendarDate(clock.today)
      const follow = pager.followingToday(previous)
      if (!updateToday(next)) return false
      if (follow) returnToday(clampCalendarDate(next), false)
      return true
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
        const prefs = appearanceForEdit()
        if (prefs) setSettings(prefs)
        const fresh = refreshShiftEditor(shiftEditor)
        if (fresh) setShiftState(fresh)
        if (!syncToday()) clock.recheck()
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
    if (pager.departure) local.push(...monthGrid(pager.departure.date, settings.weekStart))
    return [...new Set([...viewYears, ...holidayYears([selected, ...local])])]
  }, [viewYears, view, pager.preview, pager.departure, selected, settings.weekStart])
  const { holidays, refreshHolidays, clearHolidays, recheckHolidays } = useHomeHolidays(viewYears, settings.weekStart, displayYears)
  clock.recheck = recheckHolidays
  const jumpToday = () => {
    const now = chinaToday(), current = clampCalendarDate(now)
    updateToday(now)
    returnToday(current)
  }
  const todayInfo = inCalendarRange(today) ? dayInfo(today) : null
  const selectedKey = dateKey(selected)
  const thisMonth = todayInfo && view.year === today.year && view.month === today.month
  const stamp = (thisMonth ? todayInfo : dayInfo(view)).footer.slice(0, 2)
  return <NavigationStack>
    {/* 背景覆盖上下安全区；滚动区域只延伸到底边，保留顶部和键盘避让。 */}
    <ScrollView navigationTitle="日历" navigationBarTitleDisplayMode="inline"
      ignoresSafeArea={{ regions: 'container', edges: 'bottom' }}
      background={<Rectangle fill={paper} ignoresSafeArea={{ regions: 'container', edges: 'vertical' }} />}
      toolbarBackground={{ style: paper, bars: ['navigationBar'] }}
      toolbarBackgroundVisibility={{ visibility: 'visible', bars: ['navigationBar'] }}
      toolbar={{
        cancellationAction: <Button title="" systemImage="xmark" action={dismiss} />,
        topBarTrailing: <NavigationLink destination={<SettingsPage
          settings={settings} setSettings={setSettings}
          shiftState={shiftState} setShiftState={setShiftState}
          shiftEditor={shiftEditor} holidays={holidays}
          onRefreshHolidays={refreshHolidays}
          onClearHolidays={clearHolidays} />}>
          <Image systemName="ellipsis" />
        </NavigationLink>,
      }}>
      <VStack alignment="leading" spacing={HOME_SECTION_GAP} padding={{ leading: 13, trailing: 13, top: 4 }}>
        <HStack alignment="bottom" spacing={6} padding={{ leading: 7, trailing: 6 }}>
          <VStack alignment="leading" spacing={4} contentShape="rect" onTapGesture={jumpToday}>
            <HStack spacing={7}>
              <Text font={15} fontWeight="semibold" foregroundStyle={ink} monospacedDigit>{`${view.year}年`}</Text>
              {todayInfo ? <Rectangle fill={selection} frame={{ width: 1, height: 13 }} /> : null}
              {todayInfo ? <Text font={12} foregroundStyle={secondary} lineLimit={1} minScaleFactor={0.7}>
                {`${thisMonth ? '' : '今 '}${today.month}/${today.day} 周${WEEKDAY_NAMES[todayInfo.weekday]}`}
              </Text> : null}
            </HStack>
            <HStack spacing={7}>
              <Text font={song(36)} foregroundStyle={ink} lineLimit={1} minScaleFactor={0.72}>{monthNames[view.month - 1]}</Text>
              <VStack spacing={0} frame={{ width: 17, height: 31 }}
                background={<RoundedRectangle cornerRadius={4} fill="#c14e39" />}>
                {stamp.split('').map(c => <Text font={song(11)} foregroundStyle="#fff4db">{c}</Text>)}
              </VStack>
            </HStack>
          </VStack>
          <Spacer minLength={0} />
          <HStack spacing={0} background={<Capsule fill={card} />} shadow={CARD_SHADOW}>
            <Button buttonStyle="plain" action={() => move(-1)}>
              <Image systemName="chevron.left" font={14} fontWeight="semibold" foregroundStyle={ink}
                frame={{ width: 39, height: 40 }} contentShape="rect" />
            </Button>
            <Rectangle fill={rule} frame={{ width: 1, height: 16 }} />
            <Button buttonStyle="plain" action={jumpToday}>
              <Text font={14} fontWeight="semibold" foregroundStyle={cinnabar}
                frame={{ width: 46, height: 40 }} contentShape="rect">今天</Text>
            </Button>
            <Rectangle fill={rule} frame={{ width: 1, height: 16 }} />
            <Button buttonStyle="plain" action={() => move(1)}>
              <Image systemName="chevron.right" font={14} fontWeight="semibold" foregroundStyle={ink}
                frame={{ width: 39, height: 40 }} contentShape="rect" />
            </Button>
          </HStack>
        </HStack>
        <Card contentInsets={{ horizontal: 9, top: 15, bottom: 13 }}>
          <MonthBody pager={pager} days={days} today={todayKey} selected={selectedKey}
            holidays={holidays} settings={settings} shifts={shiftState.config} />
        </Card>
        <Card contentInsets={{ horizontal: 16, top: 16, bottom: 16 }}>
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
