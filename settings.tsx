import { Button, Capsule, HStack, Image, List, NavigationLink, Picker, ProgressView, Rectangle, RoundedRectangle, Section, Spacer, Text, VStack, Widget, ZStack, useEffect, useMemo, useState } from 'scripting'
import type { VirtualNode } from 'scripting'
import { Appearance, WEEKDAY_NAMES, chinaToday, appearanceForEdit, saveAppearance, normalizeAppearance } from './calendar'
import { HolidayCacheSummary, HolidayResult, readHolidayCacheSummary } from './holidays'
import type { HolidayReport } from './home-holidays'
import { ShiftSettingsPage } from './shift-settings'
import { ShiftRead, shiftsReady } from './shifts'
import type { ShiftEditor } from './shift-editor'
import { VERSION } from './version'
import { toastContent, ToastState, ToastType } from './toast'
import { requestWidgetRefresh } from './widget-refresh'
import { card, cinnabar, ink, paper, redWash, rest, restWash, secondary, song, work, workWash } from './theme'

// 随机分配整组前景与底色，浅深模式切换时保持同一色系。
function shuffledIconColors() {
  const colors = [
    { fgColor: cinnabar, bgColor: redWash },
    { fgColor: work, bgColor: workWash },
    { fgColor: rest, bgColor: restWash },
    { fgColor: { light: '#876007', dark: '#f5cb65' }, bgColor: { light: '#fff5d5', dark: '#443819' } },
    { fgColor: { light: '#00678d', dark: '#71d5fa' }, bgColor: { light: '#e0f6ff', dark: '#173c4c' } },
    { fgColor: { light: '#4849bf', dark: '#aaaaff' }, bgColor: { light: '#ededff', dark: '#303059' } },
    { fgColor: { light: '#8437b1', dark: '#d59bff' }, bgColor: { light: '#f7ecff', dark: '#452855' } },
    { fgColor: { light: '#ae2863', dark: '#ff92c1' }, bgColor: { light: '#ffeaf3', dark: '#50263b' } },
  ]
  for (let i = colors.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    const swap = colors[i]
    colors[i] = colors[j]
    colors[j] = swap
  }
  return colors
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
  const { years, totalDays, skipped } = summary
  if (!summary.readable || (!years.length && skipped)) return '读取失败'
  if (!years.length) return '暂无缓存'
  // 本地有效年度已升序排列，只合并连续区间，不把缺失年份计入显示范围。
  const ranges: string[] = []
  for (let i = 0; i < years.length; i++) {
    const start = years[i]
    while (years[i + 1] === years[i] + 1) i++
    ranges.push(start === years[i] ? String(start) : `${start}–${years[i]}`)
  }
  const label = `${ranges.join('、')} 年 · ${totalDays} 条`
  return skipped ? `${label} · ${skipped}项未读` : label
}
function settingIcon(icon: string, { fgColor, bgColor }: { fgColor: { light: string; dark: string }; bgColor: { light: string; dark: string } }) {
  return <ZStack alignment="center" frame={{ width: 32, height: 32 }}
    background={<RoundedRectangle cornerRadius={10} fill={bgColor} />} fixedSize>
    <Image systemName={icon} font={14} fontWeight="semibold" foregroundStyle={fgColor} />
  </ZStack>
}
function SettingIconRow({
  icon, title, subtitle, trailing, trailingNode, fgColor, bgColor, showChevron = false, fullRow = false,
}: {
  icon: string; title: string; subtitle?: string; trailing?: string
  trailingNode?: VirtualNode; fgColor: { light: string; dark: string }
  bgColor: { light: string; dark: string }; showChevron?: boolean; fullRow?: boolean
}) {
  // 列表按钮由系统接管整行，标签的矩形命中区同时覆盖 Spacer 和上下内边距。
  return <HStack alignment="center" spacing={12} padding={{ top: 5, bottom: 5 }}
    {...(fullRow ? { frame: { maxWidth: 'infinity' as const }, contentShape: 'rect' as const } : {})}>
    {settingIcon(icon, { fgColor, bgColor })}
    <VStack alignment="leading" spacing={2}>
      <Text font={15} fontWeight="medium" foregroundStyle={ink} lineLimit={1} minScaleFactor={0.75}>{title}</Text>
      {subtitle ? <Text font={12} foregroundStyle={secondary} lineLimit={1}>{subtitle}</Text> : null}
    </VStack>
    <Spacer />
    {trailingNode ?? (trailing ? <Text font={13} foregroundStyle={secondary} multilineTextAlignment="trailing"
      fixedSize={{ horizontal: false, vertical: true }}>{trailing}</Text> : null)}
    {showChevron ? <Image systemName="chevron.right" font={11} fontWeight="semibold" foregroundStyle="tertiaryLabel" /> : null}
  </HStack>
}
function CompactIconLabel({ title, symbol, fgColor, bgColor }: {
  title: string; symbol: string; fgColor: { light: string; dark: string }; bgColor: { light: string; dark: string }
}) {
  return <HStack alignment="center" spacing={12}>
    <ZStack alignment="center" frame={{ width: 30, height: 30 }}
      background={<RoundedRectangle cornerRadius={10} fill={bgColor} />} fixedSize>
      <Image systemName={symbol} font={14} fontWeight="semibold" foregroundStyle={fgColor} />
    </ZStack>
    <Text font={15} fontWeight="medium" foregroundStyle={ink}>{title}</Text>
  </HStack>
}
export function SettingsPage({
  settings, setSettings, shiftState, setShiftState, shiftEditor, holidays, onRefreshHolidays, onClearHolidays,
}: {
  settings: Appearance; setSettings: (value: Appearance) => void
  shiftState: ShiftRead; setShiftState: (value: ShiftRead) => void
  shiftEditor: ShiftEditor
  holidays: HolidayResult[]
  onRefreshHolidays: () => Promise<HolidayReport>
  onClearHolidays: () => HolidayReport
}) {
  // 同一页面内不因同步、提示或设置变化而重新洗牌。
  const icons = useMemo(shuffledIconColors, [])
  const shiftSymbol = 'clock.arrow.circlepath'
  const [toastState, setToastState] = useState<ToastState>(null)
  const [syncing, setSyncing] = useState(false)
  const [revision, rescan] = useState(0)
  const [now, setNow] = useState(Date.now())
  const [visible, setVisible] = useState(false)
  const [lifecycle] = useState({ alive: true, busy: false, revision: 0 })
  // 仅进页或数据变更时扫描。提示、开关和时间刷新复用统计值。
  const cacheSummary = useMemo(() => visible ? readHolidayCacheSummary() : null, [visible, holidays, revision])
  useEffect(() => {
    lifecycle.alive = true
    return () => { lifecycle.alive = false }
  }, [])
  useEffect(() => {
    if (!visible || !cacheSummary?.latestAt) return
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      const time = Date.now()
      setNow(time)
      timer = setTimeout(tick, 60000 - Math.max(0, time - cacheSummary.latestAt) % 60000)
    }
    tick()
    return () => clearTimeout(timer)
  }, [visible, cacheSummary?.latestAt])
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
    if (requestWidgetRefresh()) showToast('已请求刷新桌面小组件', 'success')
    else showToast('未能请求刷新桌面小组件', 'error')
  }
  // 每次只在最新可读偏好上合并一个字段，不依赖连续回调共用的旧 props。
  const persist = (change: Partial<Appearance>, notify = false) => {
    const base = appearanceForEdit()
    if (!base) { showToast('无法读取原外观设置，未保存，请稍后重试', 'error'); return }
    const value = normalizeAppearance({ ...base, ...change })
    if (!saveAppearance(value)) { showToast('设置未保存，请稍后重试', 'error'); return }
    setSettings(value)
    if (!requestWidgetRefresh()) showToast('设置已保存，未能请求刷新小组件', 'warning')
    else if (notify) showToast('每周首日已更新并请求刷新组件', 'success')
  }
  const handleHolidayAction = async (clear: boolean) => {
    if (lifecycle.busy) return
    lifecycle.busy = true
    try {
      if (clear) {
        const confirmed = await Dialog.confirm({ title: '清理假日缓存？',
          message: '仅清理本地假日数据及重试记录。外观、倒班和 2026 年内置数据将保留。',
          cancelLabel: '取消', confirmLabel: '清理' })
        if (!confirmed || !lifecycle.alive) return
      } else setSyncing(true)
      const report = clear ? onClearHolidays() : await onRefreshHolidays()
      if (!lifecycle.alive) return
      rescan(++lifecycle.revision)
      showToast(report.message, report.type, 3)
    } catch (error) {
      if (lifecycle.alive) showToast(`${clear ? '清理' : '同步'}失败：${String(error).slice(0, 80)}`, 'error', 3)
    } finally {
      lifecycle.busy = false
      if (!clear && lifecycle.alive) setSyncing(false)
    }
  }
  const shiftSummary = shiftState.error ? '待检查'
    : !shiftState.config.enabled ? '已关闭'
    : shiftsReady(shiftState.config) ? `已开启 · ${shiftState.config.shifts.length}班` : '待设置起算日'
  const syncTimeText = formatSyncTime(cacheSummary?.latestAt ?? 0, now)
  const syncSubtitle = syncTimeText
    ? `最近同步：${syncTimeText} · 2026年含内置兜底`
    : '拉取官方休班安排 · 2026年已核实内置'
  return <List navigationTitle="日历设置" navigationBarTitleDisplayMode="inline" listStyle="insetGroup"
      scrollContentBackground="hidden"
      ignoresSafeArea={{ regions: 'container', edges: 'bottom' }}
      background={<Rectangle fill={paper} ignoresSafeArea={{ regions: 'container', edges: 'vertical' }} />}
      toolbarBackground={{ style: paper, bars: ['navigationBar'] }}
      toolbarBackgroundVisibility={{ visibility: 'visible', bars: ['navigationBar'] }}
      onAppear={() => setVisible(true)} onDisappear={() => setVisible(false)}
      toast={toastState ? {
        isPresented: true,
        onChanged: (presented: boolean) => { if (!presented) setToastState(null) },
        content: toastContent(toastState.message, toastState.type),
        duration: toastState.duration,
        position: 'top',
      } : undefined}>
      <Section>
        <VStack alignment="leading" spacing={4} padding={{ top: 5, bottom: 5 }}
          listRowBackground={<Rectangle fill={card} />}>
          <Text font={song(25)} foregroundStyle={ink}>山月</Text>
          <Text font={12} foregroundStyle={secondary}>农历与倒班日历</Text>
        </VStack>
      </Section>
      <Section header={<HStack>
        <Text>外观与排布</Text>
        <Spacer />
        <Text font={11} fontWeight="medium" foregroundStyle={cinnabar} monospacedDigit
          padding={{ top: 2, bottom: 2, leading: 7, trailing: 7 }}
          background={<Capsule fill={redWash} />}>{`v${VERSION}`}</Text>
      </HStack>}>
        <Picker listRowBackground={<Rectangle fill={card} />} label={<CompactIconLabel title="每周首日" symbol="calendar" {...icons[0]} />}
          pickerStyle="menu" tint={secondary}
          value={settings.weekStart} onChanged={(value: number) => {
            persist({ weekStart: value }, true)
          }}>
          {[1, 2, 3, 4, 5, 6, 0].map(day => <Text tag={day}>{`星期${WEEKDAY_NAMES[day]}`}</Text>)}
        </Picker>
        <HStack listRowBackground={<Rectangle fill={card} />}>
          <CompactIconLabel title="今日显示" symbol="circle.square" {...icons[1]} /><Spacer />
          <Picker title="今日显示" pickerStyle="segmented" frame={{ width: 134 }} value={settings.todayShape}
            onChanged={(value: 'circle' | 'square') => { persist({ todayShape: value }) }}>
            <Text tag="circle">圆形</Text><Text tag="square">圆角方形</Text>
          </Picker>
        </HStack>

        <HStack listRowBackground={<Rectangle fill={card} />}>
          <CompactIconLabel title="休班显示" symbol="briefcase.fill" {...icons[2]} /><Spacer />
          <Picker title="休班显示" pickerStyle="segmented" frame={{ width: 112 }} value={settings.holidayStyle}
            onChanged={(value: 'text' | 'dot') => { persist({ holidayStyle: value }) }}>
            <Text tag="text">文字</Text><Text tag="dot">圆点</Text>
          </Picker>
        </HStack>
        <NavigationLink listRowBackground={<Rectangle fill={card} />} destination={<ShiftSettingsPage
          editor={shiftEditor} onSaved={setShiftState} settings={settings} holidays={holidays}
          displayIcon={settingIcon(shiftSymbol, icons[3])} />}>
          <SettingIconRow
            icon={shiftSymbol}
            title="倒班设置"
            trailingNode={<Text font={13} foregroundStyle={shiftState.error ? 'systemOrange' : secondary}>{shiftSummary}</Text>}
            {...icons[3]}
          />
        </NavigationLink>
        {shiftState.error ? <Text font={13} foregroundStyle="systemOrange">{shiftState.error}</Text> : null}
      </Section>

      <Section header={<Text>小组件与数据</Text>}>
        <Button listRowBackground={<Rectangle fill={card} />} buttonStyle="automatic" contentShape="rect" action={() => { void handlePreviewWidget() }}>
          <SettingIconRow fullRow
            icon="square.grid.2x2"
            title="预览桌面小组件"
            {...icons[4]}
            showChevron
          />
        </Button>
        <Button listRowBackground={<Rectangle fill={card} />} buttonStyle="automatic" contentShape="rect" action={handleReloadWidgets}>
          <SettingIconRow fullRow
            icon="arrow.clockwise"
            title="立即刷新桌面小组件"
            {...icons[5]}
          />
        </Button>

        <Button listRowBackground={<Rectangle fill={card} />} buttonStyle="automatic" contentShape="rect" disabled={syncing} action={() => { void handleHolidayAction(false) }}>
          <SettingIconRow fullRow
            icon="icloud.and.arrow.down"
            title={syncing ? '正在同步假日数据…' : '立即同步假日数据'}
            subtitle={syncSubtitle}
            trailingNode={syncing ? <ProgressView /> : undefined}
            {...icons[6]}
          />
        </Button>
        <Button listRowBackground={<Rectangle fill={card} />} buttonStyle="automatic" contentShape="rect" disabled={syncing} action={() => { void handleHolidayAction(true) }}>
          <SettingIconRow fullRow
            icon="trash"
            title="清理假日缓存"
            trailing={cacheSummary ? formatCacheSummary(cacheSummary) : undefined}
            {...icons[7]}
          />
        </Button>
      </Section>
    </List>
}
