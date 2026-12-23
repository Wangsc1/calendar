import { chinaToday, dateKey } from './calendar'
import { ShiftRead, ShiftSettings, readShifts, saveShifts, shiftsReady, validateShifts } from './shifts'

function maxShiftSeq(config: ShiftSettings): number {
  return config.shifts.reduce((max, s) => {
    const m = /^s(\d{1,4})$/.exec(s.id)
    return m ? Math.max(max, Number(m[1])) : max
  }, 0)
}
function editableSnapshot(config: ShiftSettings): string {
  return JSON.stringify({
    enabled: config.enabled,
    shifts: config.shifts.map(s => ({
      id: s.id,
      name: s.name.trim(),
      color: s.color,
      style: s.style ?? 'normal',
    })),
  })
}

// Home持有整个编辑会话，返回失败时草稿仍在；生命周期回调只读该稳定对象的最新值。
export type ShiftEditor = {
  draft: ShiftSettings; saved: ShiftRead; visible: boolean; editError: boolean
  token: object; owner?: object; startOnSave: boolean
  adopt?: (fresh: ShiftRead) => void
  storageBroken: boolean; conflict: boolean; rebuildSnapshot?: string; nextShiftSeq: number
}
export function createShiftEditor(state: ShiftRead): ShiftEditor {
  return {
    draft: state.config, saved: state, visible: false, editError: false, token: {}, startOnSave: false,
    storageBroken: Boolean(state.failure || state.error), conflict: false, nextShiftSeq: maxShiftSeq(state.config) + 1,
  }
}
// 只在没有未提交修改时换基线。打开着的页面由它自己同步 draft 和绑定的回调。
export function refreshShiftEditor(editor: ShiftEditor): ShiftRead | undefined {
  if (editor.conflict || editor.editError || editor.startOnSave || editor.rebuildSnapshot !== undefined ||
      editableSnapshot(editor.draft) !== editableSnapshot(editor.saved.config)) return
  const fresh = readShifts()
  if (fresh.failure || (!editor.saved.failure && JSON.stringify(fresh.config) === JSON.stringify(editor.saved.config))) return
  if (editor.visible) {
    editor.adopt?.(fresh)
    if (editor.saved !== fresh) return
  } else Object.assign(editor, createShiftEditor(fresh))
  return fresh
}

export function allocateShiftId(editor: ShiftEditor): string {
  const n = Math.max(1, editor.nextShiftSeq, maxShiftSeq(editor.saved.config) + 1, maxShiftSeq(editor.draft) + 1)
  if (n <= 9999) {
    editor.nextShiftSeq = n + 1
    return `s${n}`
  }
  // 编号到顶后仍要保留本次已删除的原班次 ID，以免替换被误判为改名。
  const reserved = new Set([...editor.saved.config.shifts, ...editor.draft.shifts].map(s => s.id))
  let fallback = 1
  while (reserved.has(`s${fallback}`)) fallback++
  return `s${fallback}`
}
// 只改变设置草稿的每日循环；读取历史存储不会转换或写入。
export function orderedShiftDraft(config: ShiftSettings): ShiftSettings {
  return { ...config, cycle: config.shifts.map(s => s.id) }
}
// 七天预览与实际保存使用同一套起算规则。仅构造内存快照，未保存时不改写原始配置。
export function shiftPreview(previous: ShiftSettings, draft: ShiftSettings, today = chinaToday(), startOnSave = false): ShiftSettings {
  const initialize = startOnSave && draft.enabled && !shiftsReady(previous)
  if (!initialize && editableSnapshot(draft) === editableSnapshot(previous)) return previous
  const structureChanged = JSON.stringify(draft.shifts.map(s => s.id)) !== JSON.stringify(previous.shifts.map(s => s.id))
  // 标记区分旧手选基准（即使旧cycle碰巧已等于列表）与已接受新规则的存储。
  const reset = previous.cycleRule !== 'list-daily-v1' || !previous.anchorDate || previous.anchorIndex === null || structureChanged
  return { ...orderedShiftDraft(draft), cycleRule: 'list-daily-v1',
    anchorDate: reset ? dateKey(today) : previous.anchorDate, anchorIndex: 0 }
}
export type ShiftCommit = { changed: boolean; state: ShiftRead; error: string | null }
export function commitShiftEditor(editor: ShiftEditor): ShiftCommit {
  const failed = (message: string): ShiftCommit => {
    const error = `${message}。未应用修改，原排班保留；草稿在本次打开期间保留，请重新进入倒班设置修正或重试。`
    editor.saved = { ...editor.saved, error }; editor.editError = true
    return { changed: false, state: editor.saved, error }
  }
  // 即使旧的界面回调仍能修改模板，也不能从读取失败状态自动写回。
  if (editor.storageBroken) return { changed: false, state: editor.saved, error: null }
  const previous = editor.saved.config, draft = orderedShiftDraft(editor.draft)
  // 仅打开查看或改动后还原（含首次安装、旧版配置及坏存储回退模板），均不写入存储、不提前锁定或重置起算日。
  if (!editor.startOnSave && editableSnapshot(draft) === editableSnapshot(previous)) {
    editor.draft = orderedShiftDraft(previous)
    if (editor.editError) { editor.saved = { ...editor.saved, error: null }; editor.editError = false }
    if (editor.rebuildSnapshot !== undefined) {
      // 确认后没有真正修改，离开即撤销重建许可。
      Object.assign(editor, createShiftEditor(readShifts()), { rebuildSnapshot: undefined })
    }
    return { changed: false, state: editor.saved, error: null }
  }
  let value: ShiftSettings
  try {
    value = validateShifts(shiftPreview(previous, draft, chinaToday(), editor.startOnSave))
  } catch (error) { return failed(String(error).replace(/^Error: /, '')) }
  if (editor.rebuildSnapshot === undefined && JSON.stringify(value) === JSON.stringify(validateShifts(previous))) {
    editor.draft = value
    if (editor.editError) { editor.saved = { config: previous, error: null }; editor.editError = false }
    return { changed: false, state: editor.saved, error: null }
  }
  // 普通保存也检查打开时的基线。Storage 不支持原子比较写入，复核与写入之间不等待异步操作。
  const latest = readShifts()
  if (latest.failure === 'unreadable') return failed('保存前无法读取原排班，请稍后重试')
  const unchanged = editor.rebuildSnapshot !== undefined
    ? latest.failure === 'invalid' && latest.invalidSnapshot === editor.rebuildSnapshot
    : !latest.failure && JSON.stringify(latest.config) === JSON.stringify(validateShifts(previous))
  if (!unchanged) {
    editor.storageBroken = true
    editor.conflict = true
    editor.rebuildSnapshot = undefined
    const error = '原排班已在其他地方更改，本次未覆盖。草稿已保留；请重新进入倒班设置，载入最新排班后再修改。'
    editor.saved = { ...latest, error }
    return { changed: false, state: editor.saved, error }
  }
  if (!saveShifts(value)) return failed('保存失败，请稍后重试')
  editor.draft = value
  editor.saved = { config: value, error: null }
  editor.editError = false
  editor.startOnSave = false
  editor.storageBroken = false
  editor.rebuildSnapshot = undefined
  editor.nextShiftSeq = Math.max(editor.nextShiftSeq, maxShiftSeq(value) + 1)
  return { changed: true, state: editor.saved, error: null }
}
