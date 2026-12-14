import { Capsule, HStack, RoundedRectangle, Text, VStack, ZStack, gradient } from 'scripting'
import { CivilDate, WEEKDAY_NAMES, dateKey, dayDiff, dayInfo } from './calendar'
import { HolidayResult, holidayOn } from './holidays'
import { ShiftSettings, shiftOn } from './shifts'
import { ShiftBadge } from './shift-badge'

const TODAY_TILE_GRADIENT = gradient('linear', { colors: ['#f25c5d', '#d9383a'], startPoint: 'top', endPoint: 'bottom' })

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
export function DateDetail({ today, selected, holidays, shifts }: {
  today: CivilDate; selected: CivilDate; holidays: HolidayResult[]; shifts: ShiftSettings
}) {
  const info = dayInfo(selected), selectedIsToday = info.key === dateKey(today)
  const selectedShift = shiftOn(selected, shifts), selectedHoliday = holidayOn(selected, holidays)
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
  return <HStack spacing={12} frame={{ maxWidth: 'infinity' }}>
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
}
