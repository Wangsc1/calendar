import { Button, Capsule, Circle, GeometryReader, HStack, Image, List, Navigation, NavigationLink, NavigationStack, Picker, ProgressView, Rectangle, RoundedRectangle, Script, ScrollView, Section, Spacer, Text, VStack, Widget, ZStack, gradient, useEffect, useMemo, useState } from 'scripting'
import type { VirtualNode } from 'scripting'
import { Appearance, CivilDate, MAX_YEAR, MIN_YEAR, WEEKDAY_NAMES, addDays, chinaToday, clampCalendarDate, dateKey, dayDiff, dayInfo, inCalendarRange, isWeekend, layoutDates, monthGrid, readAppearance, saveAppearance, normalizeAppearance, weekOrder } from './calendar'
import { HolidayCacheSummary, HolidayResult, builtinHolidayFor, clearHolidayCaches, holidayOn, loadHoliday, readHolidayCacheSummary, scriptingHolidayIO } from './holidays'
import { VERSION } from './version'
import { ShiftRead, ShiftSettings, readShifts, shiftOn } from './shifts'
import { ShiftSettingsPage } from './shift-settings'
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
const TODAY_TILE_GRADIENT = gradient('linear', { colors: ['#f25c5d', '#d9383a'], startPoint: 'top', endPoint: 'bottom' })
const SOFT_BG = {
  blue: { light: 'rgba(0, 122, 255, 0.12)', dark: 'rgba(10, 132, 255, 0.22)' },
  green: { light: 'rgba(52, 199, 89, 0.13)', dark: 'rgba(48, 209, 88, 0.22)' },
  orange: { light: 'rgba(255, 149, 0, 0.13)', dark: 'rgba(255, 159, 10, 0.22)' },
  red: { light: 'rgba(231, 71, 72, 0.13)', dark: 'rgba(255, 69, 58, 0.22)' },
  teal: { light: 'rgba(48, 176, 199, 0.13)', dark: 'rgba(64, 200, 224, 0.22)' },
} as const

type ToastType = 'success' | 'error' | 'warning' | 'info'
type ToastState = { message: string; type: ToastType; duration: number } | null
type HolidaySyncReport = { ok: boolean; message: string }

const TOAST_STYLE: Record<ToastType, { icon: string; color: string }> = {
  success: { icon: 'checkmark.circle.fill', color: 'systemGreen' },
  error: { icon: 'xmark.octagon.fill', color: 'systemRed' },
  warning: { icon: 'exclamationmark.triangle.fill', color: 'systemOrange' },
  info: { icon: 'info.circle.fill', color: 'systemBlue' },
}

function toastContent(message: string, type: ToastType = 'info'): VirtualNode {
  const cfg = TOAST_STYLE[type] ?? TOAST_STYLE.info
  return <HStack alignment="center" spacing={8}>
    <Image systemName={cfg.icon} font={16} foregroundStyle={cfg.color} />
    <Text font={14} foregroundStyle="label">{message}</Text>
  </HStack>
}
function reloadWidgetsSafely(): void {
  try {
    if (typeof Widget !== 'undefined' && typeof Widget.reloadAll === 'function') {
      Widget.reloadAll()
    }
  } catch { /* 忽略小组件刷新异常 */ }
}
function persist(next: Appearance, apply: (value: Appearance) => void, onError?: (msg: string) => void): boolean {
  const value = normalizeAppearance(next)
  if (!saveAppearance(value)) {
    if (onError) onError('设置未保存，请稍后重试')
    else void Dialog.alert({ title: '保存失败', message: '设置未保存，请稍后重试。' })
    return false
  }
  apply(value)
  reloadWidgetsSafely()
  return true
}
function formatSyncTime(ts: number, now = Date.now()): string {
  if (!ts || !Number.isFinite(ts)) return ''
  const diff = Math.max(0, now - ts)
  if (diff < 60000) return '刚刚'
  if (diff < 3600000) return `${Math.floor(diff / 60000)}分钟前`
  const d = new Date(ts + 8 * 3600000)
  const pad2 = (n: number) => String(n).padStart(2, '0')
  const today = chinaToday(new Date(now))
  const hm = `${pad2(d.getUTCHours())}:${pad2(d.getUTCMinutes())}`
  if (d.getUTCFullYear() === today.year && d.getUTCMonth() + 1 === today.month && d.getUTCDate() === today.day) {
    return `今天 ${hm}`
  }
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()} ${hm}`
}
function formatCacheSummary(summary: HolidayCacheSummary): string {
  if (!summary.years.length) return '暂无缓存'
  if (summary.years.length === 1) return `${summary.years[0]}年 · ${summary.totalDays}条`
  return `${summary.years.length} 年 · ${summary.totalDays}条`
}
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
function TagChip({ text, color, bg }: {
  text: string; color: string | { light: string; dark: string }; bg: { light: string; dark: string }
}) {
  return <Text font={11} fontWeight="semibold" foregroundStyle={color} lineLimit={1} minScaleFactor={0.8}
    padding={{ top: 3, bottom: 3, leading: 8, trailing: 8 }}
    background={<Capsule fill={bg} />}>{text}</Text>
}
function relativeDayLabel(from: CivilDate, to: CivilDate): string {
  const diff = dayDiff(from, to)
  if (diff === 0) return '今天'
  if (diff === 1) return '明天'
  if (diff === -1) return '昨天'
  if (diff === 2) return '后天'
  if (diff === -2) return '前天'
  return diff > 0 ? `${diff}天后` : `${Math.abs(diff)}天前`
}
function normalizeFestivalName(name: string): string {
  return name.replace(/\([^)]*\)/g, '').replace(/节$/, '').trim()
}
function sameFestival(holidayName: string, festivalName: string): boolean {
  if (holidayName.includes(festivalName) || festivalName.includes(holidayName)) return true
  const a = normalizeFestivalName(holidayName), b = normalizeFestivalName(festivalName)
  return Boolean(a && b && (a === b || a.includes(b) || b.includes(a)))
}
function msUntilNextChinaDay(now = new Date()): number {
  const next = addDays(chinaToday(now), 1)
  const targetUtc = Date.UTC(next.year, next.month - 1, next.day) - 8 * 3600000 + 500
  return Math.max(1000, Math.min(86460000, targetUtc - now.getTime()))
}
function SettingIconRow({
  icon, title, subtitle, trailing, trailingNode, fgColor, bgColor, showChevron = false,
}: {
  icon: string; title: string; subtitle?: string; trailing?: string
  trailingNode?: VirtualNode; fgColor: string
  bgColor: { light: string; dark: string }; showChevron?: boolean
}) {
  return <HStack alignment="center" spacing={12} padding={{ top: 3, bottom: 3 }}>
    <ZStack alignment="center" frame={{ width: 32, height: 32 }}
      background={<RoundedRectangle cornerRadius={8.5} fill={bgColor} />} fixedSize>
      <Image systemName={icon} font={14} fontWeight="semibold" foregroundStyle={fgColor} />
    </ZStack>
    <VStack alignment="leading" spacing={2}>
      <Text font={15} fontWeight="medium" foregroundStyle="label" lineLimit={1}>{title}</Text>
      {subtitle ? <Text font={12} foregroundStyle="secondaryLabel" lineLimit={1}>{subtitle}</Text> : null}
    </VStack>
    <Spacer />
    {trailingNode ?? (trailing ? <Text font={13} foregroundStyle="secondaryLabel" lineLimit={1}>{trailing}</Text> : null)}
    {showChevron ? <Image systemName="chevron.right" font={11} fontWeight="semibold" foregroundStyle="tertiaryLabel" /> : null}
  </HStack>
}
function CompactIconLabel({ title, symbol, fgColor, bgColor }: {
  title: string; symbol: string; fgColor: string; bgColor: { light: string; dark: string }
}) {
  return <HStack alignment="center" spacing={12}>
    <ZStack alignment="center" frame={{ width: 30, height: 30 }}
      background={<RoundedRectangle cornerRadius={8} fill={bgColor} />} fixedSize>
      <Image systemName={symbol} font={14} fontWeight="semibold" foregroundStyle={fgColor} />
    </ZStack>
    <Text font={15} fontWeight="medium" foregroundStyle="label">{title}</Text>
  </HStack>
}
function SettingsPage({
  settings, setSettings, shiftState, setShiftState, shiftEditor, onRefreshHolidays, onClearHolidays,
}: {
  settings: Appearance; setSettings: (value: Appearance) => void
  shiftState: ShiftRead; setShiftState: (value: ShiftRead) => void
  shiftEditor: ShiftEditor
  onRefreshHolidays: () => Promise<HolidaySyncReport>
  onClearHolidays: () => number
}) {
  const [toastState, setToastState] = useState<ToastState>(null)
  const [syncing, setSyncing] = useState(false)
  const [cacheSummary, setCacheSummary] = useState<HolidayCacheSummary>(readHolidayCacheSummary())
  const [lifecycle] = useState({ alive: true })
  useEffect(() => {
    lifecycle.alive = true
    return () => { lifecycle.alive = false }
  }, [])
  const showToast = (message: string, type: ToastType = 'info', duration = 2.5) => {
    setToastState({ message, type, duration })
  }
  const handlePreviewWidget = async () => {
    try {
      if (typeof Widget !== 'undefined' && typeof Widget.preview === 'function') {
        await Widget.preview({ family: 'systemMedium' })
        return
      }
      showToast('当前 Scripting 版本不支持小组件预览', 'warning')
    } catch (error) {
      if (lifecycle.alive) showToast(`预览小组件失败：${String(error).slice(0, 80)}`, 'error')
    }
  }
  const handleReloadWidgets = () => {
    reloadWidgetsSafely()
    showToast('已请求刷新桌面小组件', 'success')
  }
  const handleSyncHolidays = async () => {
    if (syncing) return
    setSyncing(true)
    try {
      const report = await onRefreshHolidays()
      if (!lifecycle.alive) return
      setCacheSummary(readHolidayCacheSummary())
      showToast(report.message, report.ok ? 'success' : 'warning', 3)
    } catch (error) {
      if (lifecycle.alive) showToast(`同步失败：${String(error).slice(0, 80)}`, 'error', 3)
    } finally {
      if (lifecycle.alive) setSyncing(false)
    }
  }
  const handleClearCaches = () => {
    const removed = onClearHolidays()
    setCacheSummary(readHolidayCacheSummary())
    showToast(removed > 0 ? '假日缓存已清理' : '暂无本地假日缓存', removed > 0 ? 'success' : 'info')
  }
  const shiftSummary = shiftState.error ? '待检查'
    : shiftState.config.enabled ? `已开启 · ${shiftState.config.shifts.length}班` : '已关闭'
  const syncTimeText = formatSyncTime(cacheSummary.latestAt)
  const syncSubtitle = syncTimeText
    ? `最近同步：${syncTimeText} · 2026年含内置兜底`
    : '拉取官方休班安排 · 2026年已核实内置'
  return <List navigationTitle="日历设置" navigationBarTitleDisplayMode="inline" listStyle="insetGroup"
      scrollContentBackground="hidden" background="systemGroupedBackground"
      onAppear={() => setCacheSummary(readHolidayCacheSummary())}
      toast={toastState ? {
        isPresented: true,
        onChanged: (presented: boolean) => { if (!presented) setToastState(null) },
        content: toastContent(toastState.message, toastState.type),
        duration: toastState.duration,
        position: 'top',
      } : undefined}>
      <Section header={<HStack>
        <Text>外观与排布</Text>
        <Spacer />
        <Text font={11} fontWeight="medium" foregroundStyle="secondaryLabel" monospacedDigit
          padding={{ top: 2, bottom: 2, leading: 7, trailing: 7 }}
          background={<Capsule fill="tertiarySystemFill" />}>{`v${VERSION}`}</Text>
      </HStack>}>
        <Picker label={<CompactIconLabel title="每周首日" symbol="calendar" fgColor="systemOrange" bgColor={SOFT_BG.orange} />}
          pickerStyle="menu" tint="systemGray"
          value={settings.weekStart} onChanged={(value: number) => {
            if (persist({ ...settings, weekStart: value }, setSettings, msg => showToast(msg, 'error'))) {
              showToast('每周首日已更新并请求刷新组件', 'success')
            }
          }}>
          {[1, 2, 3, 4, 5, 6, 0].map(day => <Text tag={day}>{`周${WEEKDAY_NAMES[day]}`}</Text>)}
        </Picker>
        <HStack>
          <CompactIconLabel title="休班显示" symbol="briefcase.fill" fgColor="systemBlue" bgColor={SOFT_BG.blue} /><Spacer />
          <Picker title="休班显示" pickerStyle="segmented" frame={{ width: 112 }} value={settings.holidayStyle}
            onChanged={(value: 'text' | 'dot') => { persist({ ...settings, holidayStyle: value }, setSettings, msg => showToast(msg, 'error')) }}>
            <Text tag="text">字</Text><Text tag="dot">点</Text>
          </Picker>
        </HStack>
        <HStack>
          <CompactIconLabel title="今日显示" symbol="circle.fill" fgColor="#e74748" bgColor={SOFT_BG.red} /><Spacer />
          <Picker title="今日显示" pickerStyle="segmented" frame={{ width: 112 }} value={settings.todayShape}
            onChanged={(value: 'circle' | 'square') => { persist({ ...settings, todayShape: value }, setSettings, msg => showToast(msg, 'error')) }}>
            <Text tag="circle">圆</Text><Text tag="square">方</Text>
          </Picker>
        </HStack>
      </Section>

      <Section header={<Text>倒班排班</Text>}>
        <NavigationLink destination={<ShiftSettingsPage editor={shiftEditor} onSaved={setShiftState} />}>
          <SettingIconRow
            icon="arrow.triangle.2.circlepath"
            title="倒班设置"
            subtitle="自定义班次顺序、配色与样式"
            trailingNode={<Text font={13} foregroundStyle={shiftState.error ? 'systemOrange' : 'secondaryLabel'}>{shiftSummary}</Text>}
            fgColor="systemGreen"
            bgColor={SOFT_BG.green}
          />
        </NavigationLink>
        {shiftState.error ? <Text font={13} foregroundStyle="systemOrange">{shiftState.error}</Text> : null}
      </Section>

      <Section header={<Text>桌面小组件</Text>}>
        <Button buttonStyle="plain" contentShape="rect" action={() => { void handlePreviewWidget() }}>
          <SettingIconRow
            icon="rectangle.on.rectangle.angled"
            title="预览桌面小组件"
            subtitle="实时查看小号、中号、大号与锁屏效果"
            fgColor="systemBlue"
            bgColor={SOFT_BG.blue}
            showChevron
          />
        </Button>
        <Button buttonStyle="plain" contentShape="rect" action={handleReloadWidgets}>
          <SettingIconRow
            icon="arrow.clockwise.circle.fill"
            title="立即刷新桌面小组件"
            subtitle="将当前外观、倒班与休班同步到桌面"
            fgColor="systemGreen"
            bgColor={SOFT_BG.green}
          />
        </Button>
      </Section>

      <Section header={<Text>假日数据</Text>}>
        <Button buttonStyle="plain" contentShape="rect" disabled={syncing} action={() => { void handleSyncHolidays() }}>
          <SettingIconRow
            icon="arrow.triangle.2.circlepath"
            title={syncing ? '正在同步假日数据…' : '立即同步假日数据'}
            subtitle={syncSubtitle}
            trailingNode={syncing ? <ProgressView /> : undefined}
            fgColor="systemTeal"
            bgColor={SOFT_BG.teal}
          />
        </Button>
        <Button buttonStyle="plain" contentShape="rect" disabled={syncing} action={handleClearCaches}>
          <SettingIconRow
            icon="trash.fill"
            title="清理假日缓存"
            subtitle="不影响外观设置、倒班配置与2026内置数据"
            trailing={formatCacheSummary(cacheSummary)}
            fgColor="systemOrange"
            bgColor={SOFT_BG.orange}
          />
        </Button>
      </Section>
    </List>
}
const shiftMonth = (d: CivilDate, n: number): CivilDate => {
  const index = d.year * 12 + d.month - 1 + n
  return { year: Math.floor(index / 12), month: index % 12 + 1, day: 1 }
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
  const [view, setView] = useState<CivilDate>({ year: safeToday.year, month: safeToday.month, day: 1 })
  const [selected, setSelected] = useState<CivilDate>(safeToday)
  const [holidays, setHolidays] = useState<HolidayResult[]>([])
  const [holidaySession] = useState({ firstLoad: true })
  const [shiftState, setShiftState] = useState(initialShifts)
  const [shiftEditor] = useState(initialEditor)
  const [clock] = useState({
    todayKey,
    safeTodayKey: dateKey(safeToday),
    selectedKey: dateKey(safeToday),
    viewYm: `${safeToday.year}-${safeToday.month}`,
  })
  clock.todayKey = todayKey
  clock.safeTodayKey = dateKey(safeToday)
  clock.selectedKey = dateKey(selected)
  clock.viewYm = `${view.year}-${view.month}`

  // 跨北京时间午夜或从后台唤醒跨日时自动更新“今天”；若此前正停留在旧今天则同步跟进选中与月份。
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const syncToday = () => {
      const next = chinaToday(), nextKey = dateKey(next)
      if (nextKey === clock.todayKey) return
      const prevSafeKey = clock.safeTodayKey
      const nextSafe = clampCalendarDate(next)
      const wasOnToday = clock.selectedKey === prevSafeKey
      setToday(next)
      if (wasOnToday) {
        setSelected(nextSafe)
        setView({ year: nextSafe.year, month: nextSafe.month, day: 1 })
      }
      reloadWidgetsSafely()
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
  const viewYearKey = viewYears.join(',')
  useEffect(() => {
    let cancelled = false
    const force = holidaySession.firstLoad
    holidaySession.firstLoad = false
    if (!viewYears.length) { setHolidays([]); return }
    // 每次运行首页首次加载都联网；浏览其他月份仍沿用原缓存策略，仅在数据有实际更新时请求刷新小组件。
    void Promise.all(viewYears.map(y => loadHoliday(y, scriptingHolidayIO, force))).then(data => {
      if (!cancelled) {
        setHolidays(data)
        if (force && data.some(r => r.changed)) reloadWidgetsSafely()
      }
    })
    return () => { cancelled = true }
  }, [viewYearKey])
  const refreshHolidays = async (): Promise<HolidaySyncReport> => {
    const nowToday = chinaToday()
    const baseDates = [...layoutDates(nowToday, 'month', settings.weekStart), ...layoutDates(nowToday, 'week', settings.weekStart)]
    const years = Array.from(new Set([...baseDates.filter(inCalendarRange).map(d => d.year), ...viewYears]))
    if (!years.length) return { ok: false, message: '当前日期超出假日支持范围' }
    const results = await Promise.all(years.map(y => loadHoliday(y, scriptingHolidayIO, true)))
    const byYear = new Map(years.map((y, idx) => [y, results[idx]]))
    setHolidays(viewYears.map(y => byYear.get(y)).filter((r): r is HolidayResult => Boolean(r)))
    reloadWidgetsSafely()
    const ok = results.some(r => r.source.includes('联网'))
    return { ok, message: results.map(r => r.source).join('；') }
  }
  const clearHolidays = (): number => {
    const removed = clearHolidayCaches()
    setHolidays(viewYears.map(builtinHolidayFor))
    reloadWidgetsSafely()
    return removed
  }
  const move = (n: number) => {
    const next = shiftMonth(view, n)
    if (next.year < MIN_YEAR || next.year > MAX_YEAR) return
    setView(next)
  }
  const jumpToday = () => {
    const now = chinaToday(), current = clampCalendarDate(now)
    if (dateKey(now) !== todayKey) setToday(now)
    setView({ year: current.year, month: current.month, day: 1 })
    setSelected(current)
  }
  const todayInfo = inCalendarRange(today) ? dayInfo(today) : null
  const todayShift = shiftOn(today, shiftState.config)
  const info = dayInfo(selected), selectedKey = dateKey(selected)
  const selectedIsToday = selectedKey === todayKey
  const selectedShift = shiftOn(selected, shiftState.config)
  const selectedHoliday = holidayOn(selected, holidays)
  const isViewingToday = view.year === safeToday.year && view.month === safeToday.month && selectedKey === dateKey(safeToday)
  const rows = useMemo(() => Array.from({ length: 6 }, (_, r) => days.slice(r * 7, r * 7 + 7)), [days])
  const detailBadges: { text: string; color: string | { light: string; dark: string }; bg: { light: string; dark: string } }[] = []
  if (selectedHoliday) {
    detailBadges.push({
      text: `${selectedHoliday.isOffDay ? '休' : '班'} · ${selectedHoliday.name}`,
      color: selectedHoliday.isOffDay ? { light: '#1d72d8', dark: '#6eb8ff' } : { light: '#c96a09', dark: '#ffb76b' },
      bg: selectedHoliday.isOffDay ? { light: '#e8f3ff', dark: 'rgba(85, 169, 255, 0.2)' } : { light: '#fff2e2', dark: 'rgba(255, 173, 82, 0.2)' },
    })
  }
  for (const fest of info.festivals) {
    if (selectedHoliday && sameFestival(selectedHoliday.name, fest)) continue
    detailBadges.push({
      text: fest,
      color: { light: '#cf383a', dark: '#ff7b7c' },
      bg: { light: '#fdecec', dark: 'rgba(231, 71, 72, 0.2)' },
    })
  }
  if (info.term) {
    detailBadges.push({
      text: info.term,
      color: { light: '#1a8754', dark: '#5ad197' },
      bg: { light: '#e8f7ef', dark: 'rgba(52, 199, 89, 0.2)' },
    })
  }
  const visibleBadges = detailBadges.slice(0, 3)
  return <NavigationStack>
    <ScrollView background="systemGroupedBackground"
      toolbar={{
        cancellationAction: <Button title="" systemImage="xmark" action={dismiss} />,
        topBarTrailing: <NavigationLink destination={<SettingsPage
          settings={settings} setSettings={setSettings}
          shiftState={shiftState} setShiftState={setShiftState}
          shiftEditor={shiftEditor}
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

            <VStack spacing={6} contentShape="rect" onDragGesture={{
              minDistance: 20,
              onEnded: details => {
                // 水平滑动明显大于竖直滑动才翻页，避免和页面上下滚动冲突。
                const dx = details.predictedEndTranslation.width, dy = details.translation.height
                if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return
                move(dx < 0 ? 1 : -1)
              }
            }}>
              <HStack spacing={0}>
                {weekOrder(settings.weekStart).map(day => <Text font={13} fontWeight="medium" frame={{ maxWidth: 'infinity' }}
                  foregroundStyle={isWeekend(day) ? 'tertiaryLabel' : 'secondaryLabel'}>{`周${WEEKDAY_NAMES[day]}`}</Text>)}
              </HStack>
              <Rectangle fill="separator" frame={{ maxWidth: 'infinity', height: 0.5 }} opacity={0.55} />
              <VStack spacing={4}>
                {rows.map(row => <HStack spacing={0} frame={{ maxWidth: 'infinity' }}>
                  {row.map(d => <DayCell d={d} month={view.month} today={todayKey} selected={selectedKey}
                    holidays={holidays} settings={settings} shifts={shiftState.config} onSelect={setSelected} />)}
                </HStack>)}
              </VStack>
            </VStack>
          </VStack>
        </Card>

        <Card padding={14}>
          <HStack spacing={12} frame={{ maxWidth: 'infinity' }}>
            <ZStack frame={{ width: 48, height: 48 }}>
              <RoundedRectangle cornerRadius={13}
                fill={selectedIsToday ? TODAY_TILE_GRADIENT : { light: '#f2f2f7', dark: '#2c2c2e' }}
                frame={{ width: 48, height: 48 }} />
              <VStack spacing={0}>
                <Text font={10} fontWeight="semibold"
                  foregroundStyle={selectedIsToday ? 'white' : '#e74748'} opacity={selectedIsToday ? 0.92 : 1}>{`${selected.month}月`}</Text>
                <Text font={21} fontWeight="bold" monospacedDigit
                  foregroundStyle={selectedIsToday ? 'white' : 'label'}>{String(selected.day)}</Text>
              </VStack>
            </ZStack>
            <VStack alignment="leading" spacing={4} frame={{ maxWidth: 'infinity', alignment: 'leading' }}>
              <Text font={15} fontWeight="semibold" foregroundStyle="label" lineLimit={1} minScaleFactor={0.75} monospacedDigit>
                {`${selected.year}年${selected.month}月${selected.day}日 周${WEEKDAY_NAMES[info.weekday]}`}
              </Text>
              <HStack spacing={6}>
                <Text font={13} foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.75}>{info.footer}</Text>
                <Text font={11} fontWeight="medium" lineLimit={1} fixedSize
                  foregroundStyle={selectedIsToday ? '#e74748' : 'secondaryLabel'}
                  padding={{ top: 2, bottom: 2, leading: 7, trailing: 7 }}
                  background={<Capsule fill={selectedIsToday ? { light: '#fdecec', dark: 'rgba(231, 71, 72, 0.22)' } : 'tertiarySystemFill'} />}>
                  {relativeDayLabel(today, selected)}
                </Text>
              </HStack>
              {visibleBadges.length ? <HStack spacing={6} padding={{ top: 2 }}>
                {visibleBadges.map(b => <TagChip text={b.text} color={b.color} bg={b.bg} />)}
              </HStack> : null}
            </VStack>
            {selectedShift ? <ShiftBadge shift={selectedShift} width={50} height={24} font={12} insetText /> : null}
          </HStack>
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
