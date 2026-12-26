import { HStack, Image, Text } from 'scripting'
import type { VirtualNode } from 'scripting'
import { cinnabar } from './theme'

export type ToastType = 'success' | 'error' | 'warning' | 'info'
export type ToastState = { message: string; type: ToastType; duration: number } | null

const TOAST_STYLE: Record<ToastType, { icon: string; color: string | typeof cinnabar }> = {
  success: { icon: 'checkmark.circle.fill', color: cinnabar },
  error: { icon: 'xmark.octagon.fill', color: 'systemRed' },
  warning: { icon: 'exclamationmark.triangle.fill', color: 'systemOrange' },
  info: { icon: 'info.circle.fill', color: 'systemBlue' },
}

export function toastContent(message: string, type: ToastType = 'info'): VirtualNode {
  const cfg = TOAST_STYLE[type] ?? TOAST_STYLE.info
  return <HStack alignment="center" spacing={8}>
    <Image systemName={cfg.icon} font={16} foregroundStyle={cfg.color} />
    <Text font={14} foregroundStyle="label">{message}</Text>
  </HStack>
}
