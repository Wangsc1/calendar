import { Widget } from 'scripting'

// 返回值只表示调用是否成功，实际重绘由 iOS 调度。
export function requestWidgetRefresh(): boolean {
  try {
    if (typeof Widget === 'undefined' || typeof Widget.reloadAll !== 'function') return false
    Widget.reloadAll()
    return true
  } catch { return false }
}
