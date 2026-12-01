import { Button, Capsule, Circle, EditButton, ForEach, HStack, Image, List, Picker, RoundedRectangle, ScrollView, Section, Spacer, Text, TextField, VStack, Widget, ZStack, useMemo, useObservable, useState } from 'scripting'
import type { Observable, VirtualNode } from 'scripting'
import { Shift, ShiftRead, ShiftSettings, ShiftStyle, SHIFT_COLORS, LEGACY_SHIFT_COLORS, MAX_SHIFTS } from './shifts'
import { ShiftBadge } from './shift-badge'
import { ShiftEditor, allocateShiftId, commitShiftEditor, orderedShiftDraft } from './shift-editor'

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
    background="systemGroupedBackground"
    presentationDetents={[380, 'medium']}
    presentationDragIndicator="visible">
    <HStack spacing={10} frame={{ maxWidth: 'infinity' }}>
      <ShiftBadge shift={shift} width={68} height={26} font={13} insetText />
      <Text font={17} fontWeight="semibold" foregroundStyle="label">选择颜色</Text>
      <Spacer />
      <Button buttonStyle="plain" action={onClose}>
        <Text font={15} fontWeight="semibold" foregroundStyle="systemBlue"
          padding={{ top: 5, bottom: 5, leading: 12, trailing: 12 }}
          background={<Capsule fill="tertiarySystemFill" />}>完成</Text>
      </Button>
    </HStack>
    <ScrollView frame={{ maxWidth: 'infinity', maxHeight: 'infinity' }}>
      <VStack spacing={8} padding={12} frame={{ maxWidth: 'infinity' }}
        background={<RoundedRectangle cornerRadius={16} fill={{ light: '#ffffff', dark: '#1c1c1e' }} />}>
        {APPEARANCE_COLOR_ROWS.map(row => <HStack spacing={8} frame={{ maxWidth: 'infinity' }}>
          {row.map(c => c ? <ColorSwatch color={c.value} selected={shift.color === c.value}
            onSelect={() => onSelect(c.value)} />
            : <Spacer frame={{ minWidth: 0, maxWidth: 'infinity', minHeight: 36, maxHeight: 36 }} />)}
        </HStack>)}
      </VStack>
    </ScrollView>
  </VStack>
}
function ShiftAppearance({ shift, onChanged, onOpenPalette }: {
  shift: Shift
  onChanged: (update: Partial<Pick<Shift, 'name' | 'color' | 'style'>>) => void
  onOpenPalette: () => void
}) {
  return <HStack spacing={10} frame={{ maxWidth: 'infinity', height: 32 }}>
    {(['normal', 'transparent'] as ShiftStyle[]).map(style => {
      const selected = (shift.style ?? 'normal') === style
      return <Button buttonStyle="plain" action={() => onChanged({ style })}>
        <ZStack frame={{ width: 72, height: 32 }}>
          <ShiftBadge shift={{ ...shift, style }} text={style === 'normal' ? '普通' : '透明'} width={64} height={24} font={13} />
          <RoundedRectangle cornerRadius={7} fill="clear"
            stroke={{
              shapeStyle: selected ? 'systemGreen' : { light: 'rgba(60, 60, 67, 0.14)', dark: 'rgba(255, 255, 255, 0.14)' },
              strokeStyle: { lineWidth: selected ? 2 : 0.75 },
            }}
            frame={{ width: 72, height: 32 }} />
        </ZStack>
      </Button>
    })}
    <Spacer />
    <Button buttonStyle="plain" action={onOpenPalette}>
      <HStack spacing={6} padding={{ top: 6, bottom: 6, leading: 10, trailing: 10 }}
        background={<Capsule fill="tertiarySystemFill" />}>
        <Circle fill={shift.color}
          stroke={{ shapeStyle: { light: 'rgba(60, 60, 67, 0.2)', dark: 'rgba(255, 255, 255, 0.25)' }, strokeStyle: { lineWidth: 0.5 } }}
          frame={{ width: 12, height: 12 }} />
        <Image systemName="chevron.down" font={11} fontWeight="semibold" foregroundStyle="secondaryLabel" />
      </HStack>
    </Button>
  </HStack>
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

export function ShiftSettingsPage({ editor, onSaved }: { editor: ShiftEditor; onSaved: (value: ShiftRead) => void }) {
  const [draft, applyDraft] = useState<ShiftSettings>(editor.draft)
  const [notice, setNotice] = useState(editor.saved.error || '')
  const [deletion] = useState<{ current: DeleteRequest | null; presented: boolean }>({ current: null, presented: false })
  const [deleteRequest, setDeleteRequest] = useState<DeleteRequest | null>(null)
  const [deletePresented, setDeletePresented] = useState(false)
  const [palette] = useState<{ presented: boolean }>({ presented: false })
  const [paletteShiftId, setPaletteShiftId] = useState<string | null>(null)
  const [palettePresented, setPalettePresented] = useState(false)
  const [sorting] = useState<{ editing: boolean; exit: () => void }>({ editing: false, exit: () => {} })
  // 更新稳定会话后再重绘；旧onDisappear闭包也会读取最新输入，不用effect清理保存。
  const setDraft = (value: ShiftSettings) => { editor.draft = orderedShiftDraft(value); applyDraft(editor.draft) }
  const showPalette = (presented: boolean) => {
    palette.presented = presented
    setPalettePresented(presented)
    if (!presented) setPaletteShiftId(null)
  }
  const openPalette = (shiftId: string) => {
    if (!editor.visible || sorting.editing || deletion.presented || palette.presented) return
    setPaletteShiftId(shiftId)
    showPalette(true)
  }
  const moveShifts = (indices: number[], newOffset: number) => {
    if (!editor.visible || deletion.presented || palette.presented) return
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
    if (sorting.editing || deletion.presented || palette.presented || !editor.visible || !editor.draft.shifts.includes(shift)) return
    if (editor.draft.shifts.length <= 1) { setNotice('至少需保留一个班次。'); return }
    const request: DeleteRequest = { shift, handled: false }
    deletion.current = request
    setDeleteRequest(request)
    showDeleteConfirmation(true)
  }
  const finishDelete = (request: DeleteRequest, confirmed: boolean) => {
    // 动作保留请求快照，不依赖原生onChanged(false)与按钮动作的先后顺序。
    if (request.handled || deletion.current !== request) return
    request.handled = true
    showDeleteConfirmation(false)
    if (!confirmed || !editor.visible || !editor.draft.shifts.includes(request.shift)) return
    if (editor.draft.shifts.length <= 1) { setNotice('至少需保留一个班次。'); return }
    setDraft({ ...editor.draft, shifts: editor.draft.shifts.filter(s => s.id !== request.shift.id) })
  }
  const leave = () => {
    if (deletion.presented || palette.presented || !editor.visible) return
    sorting.exit()
    editor.visible = false
    const previous = editor.saved, result = commitShiftEditor(editor)
    if (result.state !== previous) onSaved(result.state)
    if (result.changed) Widget.reloadAll()
    if (result.error) void Dialog.alert({ title: '倒班设置未保存', message: result.error })
  }
  // 弹窗、半屏色板及排序开关均不重建ForEach，行由宿主按需构建，保留稳定拖动动画。
  const shiftRows = useMemo(() => {
    return <ForEach count={draft.shifts.length} onMove={moveShifts} itemBuilder={i => {
      const s = draft.shifts[i]
      return <VStack key={s.id} alignment="leading" spacing={8} padding={{ top: 4, bottom: 4 }} trailingSwipeActions={{
        allowsFullSwipe: false,
        actions: [<Button title="删除班次" tint="red" action={() => requestDelete(s)} />],
      }}>
        <HStack spacing={10}>
          <RoundedRectangle cornerRadius={2} fill={s.color} frame={{ width: 4, height: 20 }} />
          <TextField title={`班次${i + 1}`} value={s.name} prompt="请输入班次名称"
            onChanged={(name: string) => editShift(s.id, { name })} />
        </HStack>
        <ShiftAppearance shift={s} onChanged={update => editShift(s.id, update)} onOpenPalette={() => openPalette(s.id)} />
      </VStack>
    }} />
  }, [draft.shifts, editor])
  const paletteShift = paletteShiftId ? draft.shifts.find(s => s.id === paletteShiftId) ?? null : null
  const renderList: SortListProps['render'] = ({ mode, button = <EditButton />, editing, exitEditing }) => {
    sorting.editing = editing
    sorting.exit = exitEditing
    return <List
      environments={mode ? { editMode: mode } : undefined}
      navigationTitle="倒班设置" navigationBarTitleDisplayMode="inline" listStyle="insetGroup"
      scrollContentBackground="hidden" background="systemGroupedBackground"
      onAppear={() => { editor.visible = true; setDraft(editor.draft); setNotice(editor.saved.error || '') }}
      onDisappear={leave}
      // 色板半屏弹窗与删除确认框均绑定在稳定的页面List，行高恒定、不触发行重建或胶囊跳动。
      sheet={{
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
      <Section header={<Text>倒班显示</Text>}>
        <Picker title="倒班显示" pickerStyle="segmented" value={draft.enabled ? 1 : 0}
          onChanged={(value: number) => setDraft({ ...editor.draft, enabled: value === 1 })}>
          <Text tag={0}>关闭</Text><Text tag={1}>开启</Text>
        </Picker>
        {notice ? <Text font={13} foregroundStyle="systemOrange">{notice}</Text> : null}
      </Section>
      <Section header={<HStack frame={{ maxWidth: 'infinity' }}><Text>班次设置</Text><Spacer />{button}</HStack>}
        footer={<Text>班次循环按照以上排序从当日开始循环</Text>}>
        {shiftRows}
        <Button opacity={editing ? 0.4 : 1} action={() => {
          if (sorting.editing) return
          if (editor.draft.shifts.length >= MAX_SHIFTS) { void Dialog.alert({ message: '最多12种班次。' }); return }
          const id = allocateShiftId(editor)
          // 新班次使用会话递增ID追加到每日循环，避免同轮删除后再新建复用旧ID导致漏算结构变更。
          setDraft({ ...editor.draft, shifts: [...editor.draft.shifts, { id, name: '', color: SHIFT_COLORS[0].value, style: 'normal' }] })
        }}>
          <HStack spacing={8}>
            <Image systemName="plus.circle.fill" foregroundStyle="systemBlue" />
            <Text foregroundStyle="systemBlue" fontWeight="medium">新建班次</Text>
          </HStack>
        </Button>
      </Section>
    </List>
  }
  return <SortList render={renderList} />
}
