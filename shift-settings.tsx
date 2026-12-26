import { Button, Capsule, Circle, EditButton, EnvironmentValuesReader, ForEach, GeometryReader, HStack, Image, List, Rectangle, RoundedRectangle, Toggle, ScrollView, Section, Spacer, Text, TextField, VStack, ZStack, useMemo, useObservable, useState } from 'scripting'
import type { Observable, VirtualNode } from 'scripting'
import { Shift, ShiftRead, ShiftSettings, ShiftStyle, SHIFT_COLORS, LEGACY_SHIFT_COLORS, MAX_SHIFTS, readShifts, shiftsReady } from './shifts'
import { requestWidgetRefresh } from './widget-refresh'
import { Appearance, addDays, chinaToday, dateKey, weekday } from './calendar'
import { DayCell, weekdayRow } from './calendar-day'
import { HOME_CELL_HEIGHT, homeCellLayout } from './home-cell-layout'
import { HolidayResult, holidayYears, localHoliday, scriptingHolidayIO } from './holidays'
import { card, cinnabar, ink, paper, rule, secondary, soft } from './theme'
import { ShiftBadge } from './shift-badge'
import { ShiftEditor, createShiftEditor, refreshShiftEditor, allocateShiftId, commitShiftEditor, orderedShiftDraft, shiftPreview } from './shift-editor'

// 仅合并展示色板：保留新色顺序，再追加未重复的合法旧色；不迁移任何已存颜色。
const APPEARANCE_COLORS = [...SHIFT_COLORS, ...LEGACY_SHIFT_COLORS].filter((c, i, all) => all.findIndex(x => x.value === c.value) === i)
const APPEARANCE_COLOR_ROWS = Array.from({ length: Math.ceil(APPEARANCE_COLORS.length / 8) }, (_, row) =>
  Array.from({ length: 8 }, (_, col) => APPEARANCE_COLORS[row * 8 + col] ?? null),
)

function ColorSwatch({ color, selected, onSelect }: { color: string; selected: boolean; onSelect: () => void }) {
  return <Button buttonStyle="plain" action={onSelect} frame={{ minWidth: 0, maxWidth: 'infinity' }}>
    <ZStack frame={{ maxWidth: 'infinity', height: 36 }}>
      <RoundedRectangle cornerRadius={8} fill={color}
        stroke={{ shapeStyle: { light: 'rgba(60, 60, 67, 0.16)', dark: 'rgba(255, 255, 255, 0.16)' }, strokeStyle: { lineWidth: .5 } }} />
      {selected ? <ZStack frame={{ width: 20, height: 20 }}>
        <Circle fill="rgba(20, 20, 22, 0.72)" frame={{ width: 20, height: 20 }} />
        <Text font={12} fontWeight="bold" foregroundStyle="white">✓</Text>
      </ZStack> : null}
    </ZStack>
  </Button>
}
function ShiftColorSheet({ shift, onSelect, onClose }: {
  shift: Shift; onSelect: (color: string) => void; onClose: () => void
}) {
  return <VStack alignment="leading" spacing={14} padding={{ top: 18, bottom: 16, leading: 16, trailing: 16 }}
    frame={{ maxWidth: 'infinity', maxHeight: 'infinity', alignment: 'leading' }}
    presentationBackground={paper}
    background={<Rectangle fill={paper} ignoresSafeArea={{ regions: 'container', edges: 'vertical' }} />}
    presentationDetents={[380, 'medium']}
    presentationDragIndicator="visible">
    <HStack spacing={10} frame={{ maxWidth: 'infinity' }}>
      <ShiftBadge shift={shift} width={68} height={26} font={13} insetText />
      <Text font={17} fontWeight="semibold" foregroundStyle={ink}>选择颜色</Text>
      <Spacer />
      <Button buttonStyle="plain" action={onClose}>
        <Text font={15} fontWeight="semibold" foregroundStyle={cinnabar}
          padding={{ top: 5, bottom: 5, leading: 12, trailing: 12 }}
          background={<Capsule fill={soft} />}>完成</Text>
      </Button>
    </HStack>
    <ScrollView frame={{ maxWidth: 'infinity', maxHeight: 'infinity' }}>
      <VStack spacing={8} padding={12} frame={{ maxWidth: 'infinity' }}
        background={<RoundedRectangle cornerRadius={16} fill={card} />}>
        {APPEARANCE_COLOR_ROWS.map(row => <HStack spacing={8} frame={{ maxWidth: 'infinity' }}>
          {row.map(c => c ? <ColorSwatch color={c.value} selected={shift.color === c.value}
            onSelect={() => onSelect(c.value)} />
            : <Spacer frame={{ minWidth: 0, maxWidth: 'infinity', minHeight: 36, maxHeight: 36 }} />)}
        </HStack>)}
      </VStack>
    </ScrollView>
  </VStack>
}
function ShiftAppearance({ shift, onChanged, onOpenPalette, locked }: {
  locked: boolean; shift: Shift
  onChanged: (update: Partial<Pick<Shift, 'name' | 'color' | 'style'>>) => void
  onOpenPalette: () => void
}) {
  return <HStack disabled={locked} opacity={locked ? 0.4 : 1} spacing={8}>
    {!locked ? <HStack spacing={2} padding={3} background={<RoundedRectangle cornerRadius={10} fill={soft} />}>
      {(['normal', 'transparent'] as ShiftStyle[]).map(style => {
        const selected = (shift.style ?? 'normal') === style
        return <Button buttonStyle="plain" action={() => onChanged({ style })}>
          <Text font={12} fontWeight={selected ? 'semibold' : 'regular'} lineLimit={1}
            foregroundStyle={selected ? ink : secondary} frame={{ width: 38, height: 26 }}
            background={selected ? <RoundedRectangle cornerRadius={8} fill={card} /> : undefined}>
            {style === 'normal' ? '普通' : '透明'}
          </Text>
        </Button>
      })}
    </HStack> : null}
    <Button buttonStyle="plain" action={onOpenPalette}>
      <HStack spacing={5} frame={{ width: 48, height: 32 }} background={<Capsule fill={soft} />}>
        <Circle fill={shift.color} frame={{ width: 16, height: 16 }} />
        <Image systemName="chevron.down" font={10} fontWeight="semibold" foregroundStyle={secondary} />
      </HStack>
    </Button>
  </HStack>
}

type RosterCalendar = { settings: Appearance; holidays: HolidayResult[] }
function RosterWeek({ previous, draft, startOnSave, settings, holidays }: RosterCalendar & {
  previous: ShiftSettings; draft: ShiftSettings; startOnSave: boolean
}) {
  const today = chinaToday(), todayKey = dateKey(today)
  const preview = shiftPreview(previous, draft, today, startOnSave)
  const dates = useMemo(() => Array.from({ length: 7 }, (_, i) => addDays(today, i)), [todayKey])
  // 首页可能正在浏览其他年份。只补预览需要的本地记录，不为编辑和选色发请求。
  const marks = useMemo(() => holidayYears(dates).map(year =>
    holidays.find(item => item.data?.year === year) ?? localHoliday(year, scriptingHolidayIO)
  ), [dates, holidays])
  return <VStack spacing={6} padding={{ top: 4, bottom: 5 }}>
    {weekdayRow(dates.map(weekday))}
    <Rectangle fill={rule} frame={{ maxWidth: 'infinity', height: 0.5 }} />
    <VStack spacing={0} frame={{ maxWidth: 'infinity', height: HOME_CELL_HEIGHT }}>
      <GeometryReader>{proxy => {
        const g = homeCellLayout(proxy.size.width / 7)
        return <HStack spacing={0}>
          {dates.map(d => <DayCell g={g} d={d} month={today.month} today={todayKey}
            holidays={marks} settings={settings} shifts={preview} />)}
        </HStack>
      }}</GeometryReader>
    </VStack>
  </VStack>
}

// EditMode是宿主全局，不从scripting导入以免遮蔽它；旧宿主保留真正EditButton。
const CUSTOM_SHIFT_SORT = typeof useObservable === 'function' && typeof EditMode !== 'undefined' && EditMode != null
  && typeof EditMode.active === 'function' && typeof EditMode.inactive === 'function'
type SortRenderContext = {
  mode?: Observable<EditMode>
  button?: VirtualNode
  editing: boolean
  exitEditing: () => void
}
type SortListProps = { render: (ctx: SortRenderContext) => VirtualNode }
function EditableSortList({ render }: SortListProps) {
  const [ui, setUI] = useState({ editing: false, failed: false })
  const fallback: SortRenderContext = { editing: false, exitEditing: () => {} }
  // 固定hook次序；失败分支也不跳过初始化hook，不在渲染期setState。
  // 只兜JS同步异常，不能兜稍后的原生渲染错误。
  try {
    const mode = useObservable(() => EditMode.inactive())
    if (ui.failed) return render(fallback)
    const exitEditing = () => {
      try {
        if (mode.value.isEditing) mode.setValue(EditMode.inactive())
      } catch { /* ignore */ }
      if (ui.editing) setUI({ editing: false, failed: false })
    }
    return render({
      mode,
      editing: ui.editing,
      exitEditing,
      button: <Button title={ui.editing ? '完成' : '编辑排序'} action={() => {
        try {
          const next = mode.value.isEditing ? EditMode.inactive() : EditMode.active()
          mode.setValue(next)
          // 标题通过普通state刷新，不依赖嵌套header的Observable依赖追踪。
          setUI({ editing: next.isEditing, failed: false })
        } catch {
          setUI({ editing: false, failed: true })
        }
      }} />,
    })
  } catch {
    return render(fallback)
  }
}
function SortList({ render }: SortListProps) {
  return CUSTOM_SHIFT_SORT ? <EditableSortList render={render} /> : render({ editing: false, exitEditing: () => {} })
}

type DeleteRequest = { shift: Shift; handled: boolean }

export function ShiftSettingsPage({ editor, onSaved, settings, holidays, displayIcon }: RosterCalendar & {
  displayIcon: VirtualNode
  editor: ShiftEditor; onSaved: (value: ShiftRead) => void
}) {
  // 每个页面有独立身份，退出、载入新基线或重建后旧输入不再能改动同一个编辑器。
  const [owner] = useState({})
  const token = editor.token
  const live = () => editor.visible && editor.owner === owner && editor.token === token
  const [draft, applyDraft] = useState<ShiftSettings>(editor.draft)
  const [notice, setNotice] = useState(editor.saved.error || '')
  const [deletion] = useState<{ current: DeleteRequest | null; presented: boolean }>({ current: null, presented: false })
  const [deleteRequest, setDeleteRequest] = useState<DeleteRequest | null>(null)
  const [deletePresented, setDeletePresented] = useState(false)
  const [palette] = useState<{ presented: boolean }>({ presented: false })
  const [paletteShiftId, setPaletteShiftId] = useState<string | null>(null)
  const [palettePresented, setPalettePresented] = useState(false)
  const [legacySort, setLegacySort] = useState(false)
  const [sorting] = useState<{ editing: boolean; isolated?: boolean; exit: () => void }>({ editing: false, exit: () => {} })
  // 更新稳定会话后再重绘；旧onDisappear闭包也会读取最新输入，不用effect清理保存。
  const setDraft = (value: ShiftSettings) => {
    if (!live() || editor.storageBroken) return
    editor.draft = orderedShiftDraft(value)
    applyDraft(editor.draft)
  }
  const [recovery] = useState({ confirming: false })
  const adopt = (state: ShiftRead, approved = false) => {
    Object.assign(editor, createShiftEditor(state), { visible: true, rebuildSnapshot: approved ? state.invalidSnapshot : undefined })
    if (approved) editor.storageBroken = false
    applyDraft(editor.draft)
    setNotice(approved ? '已允许重建。修改后返回将覆盖原配置。' : state.error || '')
  }
  const recover = async (rebuild: boolean) => {
    if (!live() || !editor.storageBroken || recovery.confirming) return
    const original = editor.saved
    if (rebuild) {
      if (original.failure !== 'invalid' || !original.invalidSnapshot) return
      recovery.confirming = true
      try {
        const confirmed = await Dialog.confirm({ title: '使用默认班次重建？',
          message: '修改后返回将替换无法解析的原排班，无法撤销。只查看不会写入。', cancelLabel: '取消', confirmLabel: '重建' })
        if (!confirmed || !live() || editor.saved !== original) return
      } catch {
        setNotice('无法确认重建，原排班未改动。请重试读取。')
        return
      } finally { recovery.confirming = false }
    }
    const state = readShifts()
    if (editor.conflict && state.failure === 'unreadable') {
      setNotice('暂时无法载入最新排班，草稿仍保留，请稍后重试。')
      return
    }
    const approved = rebuild && state.failure === 'invalid' && state.invalidSnapshot === original.invalidSnapshot
    adopt(state, approved)
    onSaved(state)
  }
  const showPalette = (presented: boolean) => {
    palette.presented = presented
    setPalettePresented(presented)
    if (!presented) setPaletteShiftId(null)
  }
  const openPalette = (shiftId: string) => {
    if (!live() || sorting.editing || deletion.presented || palette.presented) return
    setPaletteShiftId(shiftId)
    showPalette(true)
  }
  const moveShifts = (indices: number[], newOffset: number) => {
    if (!live() || deletion.presented || palette.presented) return
    const current = editor.draft.shifts
    if (!indices.length || new Set(indices).size !== indices.length || indices.some(i => !Number.isInteger(i) || i < 0 || i >= current.length) ||
      !Number.isInteger(newOffset) || newOffset < 0 || newOffset > current.length) return
    const sorted = [...indices].sort((a, b) => a - b), moving = sorted.map(i => current[i])
    const next = current.filter((_, i) => !sorted.includes(i))
    // 与AI账号排序相同：原生目标偏移指向原列表，先扣除目标之前已移出的项。
    next.splice(newOffset - sorted.filter(i => i < newOffset).length, 0, ...moving)
    if (next.every((s, i) => s === current[i])) return
    setDraft({ ...editor.draft, shifts: next })
  }
  const editShift = (id: string, update: Partial<Pick<Shift, 'name' | 'color' | 'style'>>) => {
    if (sorting.editing && update.name === undefined) return
    setDraft({ ...editor.draft, shifts: editor.draft.shifts.map(s => s.id === id ? { ...s, ...update } : s) })
  }
  const showDeleteConfirmation = (presented: boolean) => {
    deletion.presented = presented
    setDeletePresented(presented)
  }
  const requestDelete = (shift: Shift) => {
    if (sorting.editing || deletion.presented || palette.presented || !live() || !editor.draft.shifts.includes(shift)) return
    if (editor.draft.shifts.length <= 1) { setNotice('至少需保留一个班次。'); return }
    const request: DeleteRequest = { shift, handled: false }
    deletion.current = request
    setDeleteRequest(request)
    showDeleteConfirmation(true)
  }
  const finishDelete = (request: DeleteRequest, confirmed: boolean) => {
    // 动作保留请求快照，不依赖原生onChanged(false)与按钮动作的先后顺序。
    if (!live() || request.handled || deletion.current !== request) return
    request.handled = true
    showDeleteConfirmation(false)
    if (!confirmed || !editor.draft.shifts.includes(request.shift)) return
    if (editor.draft.shifts.length <= 1) { setNotice('至少需保留一个班次。'); return }
    setDraft({ ...editor.draft, shifts: editor.draft.shifts.filter(s => s.id !== request.shift.id) })
  }
  const leave = () => {
    if (recovery.confirming || deletion.presented || palette.presented || editor.owner !== owner || !editor.visible) return
    sorting.exit()
    editor.visible = false
    editor.owner = undefined
    editor.adopt = undefined
    editor.token = {}
    const previous = editor.saved, result = commitShiftEditor(editor)
    if (result.state !== previous) onSaved(result.state)
    if (result.changed && !requestWidgetRefresh()) void Dialog.alert({ title: '倒班设置已保存', message: '未能请求刷新桌面小组件。' })
    if (result.error) void Dialog.alert({ title: '倒班设置未保存', message: result.error })
  }
  const paletteShift = paletteShiftId ? draft.shifts.find(s => s.id === paletteShiftId) ?? null : null
  // 旧宿主既不能绑定也不能读取 EditMode 时，把系统编辑按钮和可移动行隔离在独立面板。
  const showLegacySort = (open: boolean) => {
    sorting.isolated = open
    sorting.editing = open
    setLegacySort(open)
  }
  // 同一班次列表仅为普通、锁定和系统编辑态各准备一个惰性行构建器。
  // 弹窗开关等无关状态更新复用既有 ForEach，拖动仍直接由 List 接管。
  const rows = useMemo(() => {
    const row = (s: Shift, i: number, locked: boolean) => <HStack key={s.id} spacing={6}
      listRowBackground={<Rectangle fill={card} />} padding={{ top: 6, bottom: 6 }} trailingSwipeActions={locked ? undefined : {
        allowsFullSwipe: false,
        actions: [<Button title="删除班次" tint="red" action={() => requestDelete(s)} />],
      }}>
      <Text font={13} foregroundStyle={secondary} monospacedDigit frame={{ width: 20 }}>{String(i + 1).padStart(2, '0')}</Text>
      <TextField title={`班次${i + 1}`} font={15} value={s.name} prompt={`班次${i + 1}`}
        onChanged={(name: string) => editShift(s.id, { name })} />
      <ShiftAppearance shift={s} locked={locked} onChanged={update => { if (!locked) editShift(s.id, update) }}
        onOpenPalette={() => { if (!locked) openPalette(s.id) }} />
    </HStack>
    const build = (state: 'normal' | 'locked' | 'system') => <ForEach count={draft.shifts.length}
      onMove={moveShifts} itemBuilder={i => {
        const s = draft.shifts[i]
        if (state !== 'system') return row(s, i, state === 'locked')
        return <EnvironmentValuesReader keys={['editMode']}>{env => row(s, i, Boolean(env.editMode?.isEditing))}</EnvironmentValuesReader>
      }} />
    return { normal: build('normal'), locked: build('locked'), system: build('system') }
  }, [draft.shifts, editor, token])
  const renderList: SortListProps['render'] = ({ mode, button, editing, exitEditing }) => {
    const readSystemMode = !mode && typeof EnvironmentValuesReader === 'function'
    const isolated = !mode && !readSystemMode
    sorting.editing = editing || legacySort
    sorting.exit = exitEditing
    const sortButton = button ?? (isolated
      ? <Button title="编辑排序" action={() => { if (!palette.presented && !deletion.presented) showLegacySort(true) }} />
      : <EditButton />)
    const withLock = (build: (locked: boolean) => VirtualNode) => readSystemMode
      ? <EnvironmentValuesReader keys={['editMode']}>{env => build(Boolean(env.editMode?.isEditing))}</EnvironmentValuesReader>
      : build(sorting.editing)
    const addButton = (locked: boolean) => <Button listRowBackground={<Rectangle fill={card} />} disabled={locked} opacity={locked ? 0.4 : 1} action={() => {
      if (locked || sorting.editing || !live() || palette.presented || deletion.presented) return
      if (editor.draft.shifts.length >= MAX_SHIFTS) { void Dialog.alert({ message: '最多12种班次。' }); return }
      const id = allocateShiftId(editor)
      // 新班次使用会话递增ID追加到每日循环，避免同轮删除后再新建复用旧ID导致漏算结构变更。
      setDraft({ ...editor.draft, shifts: [...editor.draft.shifts, { id, name: '', color: SHIFT_COLORS[0].value, style: 'normal' }] })
    }}>
      <HStack spacing={6} frame={{ maxWidth: 'infinity' }}>
        <Image systemName="plus" foregroundStyle={cinnabar} />
        <Text foregroundStyle={cinnabar} fontWeight="medium">新建班次</Text>
      </HStack>
    </Button>
    return <List
      environments={mode ? { editMode: mode } : undefined}
      navigationTitle="倒班设置" navigationBarTitleDisplayMode="inline" listStyle="insetGroup"
      scrollContentBackground="hidden"
      ignoresSafeArea={{ regions: 'container', edges: 'bottom' }}
      background={<Rectangle fill={paper} ignoresSafeArea={{ regions: 'container', edges: 'vertical' }} />}
      toolbarBackground={{ style: paper, bars: ['navigationBar'] }}
      toolbarBackgroundVisibility={{ visibility: 'visible', bars: ['navigationBar'] }}
      onAppear={() => {
        if (editor.token !== token || editor.visible) return
        const fresh = refreshShiftEditor(editor)
        editor.owner = owner
        editor.visible = true
        editor.adopt = state => {
          if (editor.owner !== owner || recovery.confirming || deletion.presented || palette.presented || sorting.editing) return
          adopt(state)
        }
        applyDraft(editor.draft)
        setNotice(editor.saved.error || '')
        if (fresh) onSaved(fresh)
      }}
      onDisappear={() => { if (!sorting.isolated) leave() }}
      // 弹窗绑定在页面 List 上，班次行不再插入内联色板。
      sheet={legacySort ? {
        isPresented: true,
        onChanged: showLegacySort,
        content: <List>
          <Section header={<HStack><Text>班次排序</Text><Spacer /><EditButton /></HStack>}>
            <ForEach count={draft.shifts.length} onMove={moveShifts} itemBuilder={i =>
              <Text key={draft.shifts[i].id}>{draft.shifts[i].name || `班次${i + 1}`}</Text>} />
          </Section>
          <Button title="返回倒班设置" action={() => showLegacySort(false)} />
        </List>,
      } : {
        isPresented: palettePresented && paletteShift !== null,
        onChanged: showPalette,
        content: paletteShift
          ? <ShiftColorSheet shift={paletteShift} onSelect={color => editShift(paletteShift.id, { color })} onClose={() => showPalette(false)} />
          : <VStack />,
      }}
      alert={{
        title: deleteRequest ? `删除“${deleteRequest.shift.name}”？` : '删除班次？',
        isPresented: deletePresented, onChanged: showDeleteConfirmation,
        message: <Text>会删除该班次；其余班次按列表顺序每天一班循环，返回保存后从当天第一班重新起算。</Text>,
        actions: <>
          <Button title="删除" role="destructive" action={() => { if (deleteRequest) finishDelete(deleteRequest, true) }} />
          <Button title="取消" role="cancel" action={() => { if (deleteRequest) finishDelete(deleteRequest, false) }} />
        </>,
      }}>
      {editor.storageBroken ? <Section header={<Text>排班保护</Text>}>
        <Text font={13} foregroundStyle="systemOrange">{notice || editor.saved.error}</Text>
        <Button title={editor.conflict ? '放弃草稿并载入最新排班' : '重试读取'} action={() => { void recover(false) }} />
        {!editor.conflict && editor.saved.failure === 'invalid' ? <Button title="重建排班…" role="destructive" action={() => { void recover(true) }} /> : null}
      </Section> : <Section>
        <Toggle tint={cinnabar} value={draft.enabled}
          listRowBackground={<Rectangle fill={card} />}
          onChanged={(enabled: boolean) => setDraft({ ...editor.draft, enabled })}>
          <HStack alignment="center" spacing={12}>
            {displayIcon}
            <Text font={15} fontWeight="medium" foregroundStyle={ink}>倒班显示</Text>
          </HStack>
        </Toggle>
        {draft.enabled ? <VStack listRowBackground={<Rectangle fill={card} />}>
          <RosterWeek previous={editor.saved.config} draft={draft} startOnSave={editor.startOnSave}
            settings={settings} holidays={holidays} />
        </VStack> : null}
        {draft.enabled && !shiftsReady(shiftPreview(editor.saved.config, draft, chinaToday(), editor.startOnSave)) ? <VStack alignment="leading" spacing={6}>
          <Text font={13} foregroundStyle={secondary}>旧排班缺少起算信息。确认后，返回保存时从当天第一班开始循环。</Text>
          <Button title="从今天开始循环" disabled={sorting.editing} action={() => {
            if (!live() || sorting.editing || editor.storageBroken || !editor.draft.enabled) return
            editor.startOnSave = true
            setDraft(editor.draft)
          }} />
        </VStack> : null}
        {notice ? <Text font={13} foregroundStyle="systemOrange">{notice}</Text> : null}
      </Section>}
      {editor.storageBroken ? null : <Section header={<HStack frame={{ maxWidth: 'infinity' }}><Text>班次设置</Text><Spacer />{sortButton}</HStack>}
        footer={<Text>班次循环按照以上排序从当日开始循环</Text>}>
        {readSystemMode ? rows.system : sorting.editing ? rows.locked : rows.normal}
        {withLock(addButton)}
      </Section>}
    </List>
  }
  return <SortList render={renderList} />
}
