import { HStack, Image, Rectangle, RoundedRectangle, SVG, Text, VStack, useMemo } from 'scripting'
import { CivilDate, WEEKDAY_NAMES, dateKey, dayDiff, dayInfo, inCalendarRange, weekday } from './calendar'
import { Solar } from './vendor/lunar'
import { HolidayResult, holidayOn } from './holidays'
import { ShiftSettings, shiftOn } from './shifts'
import { ShiftBadge } from './shift-badge'
import { card, cinnabar, greenWash, ink, jade, redWash, rest, restWash, rule, secondary, soft, song, work, workWash } from './theme'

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
// 只为选中日取一次节气表，不在翻月或绘制每个日期格时逐日搜索。
export function seasonFor(selected: CivilDate) {
  const info = dayInfo(selected)
  if (info.term) return { name: info.term, date: selected, gap: 0 }
  const next = Solar.fromYmd(selected.year, selected.month, selected.day).getLunar().getNextJieQi(true)
  if (!next) return null
  const solar = next.getSolar()
  const date = { year: solar.getYear(), month: solar.getMonth(), day: solar.getDay() }
  return inCalendarRange(date) ? { name: next.getName(), date, gap: dayDiff(selected, date) } : null
}

// 同一枝条，冬春开花、夏秋换叶。原生 SVG 在小卡内单独渲染，不铺设背景图。
function sprig(month: number, dark: boolean) {
  const season = Math.floor((month % 12) / 3)
  const branch = dark ? '#898989' : '#65483d'
  const buds = [[86,39,6],[57,33,5],[42,18,4.5],[21,44,4],[73,58,4.9],[95,17,3.8],[36,54,3.3],[54,41,2.4],[67,25,2.5],[77,35,3.2],[15,33,2.3]]
  const petals = ['#df604d','#fa9386','#cca071','#ed7864','#ee9482']
  const leaves = buds.map(([x, y, r]) => {
    if (season >= 2) return `<path d="M${x} ${y}q-18-14-18-4t18 4" fill="${season === 3 ? '#d29649' : '#388a75'}"/>`
    return petals.map((color, i) => {
      const a = i * Math.PI * .4
      return `<circle cx="${x + Math.sin(a)*r*.6}" cy="${y - Math.cos(a)*r*.6}" r="${r*.55}" fill="${color}"/>`
    }).join('') + `<circle cx="${x}" cy="${y}" r="1.2" fill="#ffda99"/>`
  }).join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="78" viewBox="0 0 120 78"><circle cx="61" cy="42" r="34" fill="${dark ? card.dark : card.light}" opacity=".55"/><g fill="none" stroke="${branch}" stroke-linecap="round"><path d="M129 75L102 61 74 53 60 43 40 44 14 36" stroke-width="2.7"/><path d="M88 57L84 40 76 33 73 18M84 40L93 30 95 17M77 54L62 31 39 15M62 31l4-7M59 44L43 50 34 56M36 42L19 45M105 63L108 35M84 57L72 58" stroke-width="1.45"/></g>${leaves}</svg>`
}

export function DateDetail({ today, selected, holidays, shifts }: {
  today: CivilDate; selected: CivilDate; holidays: HolidayResult[]; shifts: ShiftSettings
}) {
  const info = dayInfo(selected), selectedIsToday = info.key === dateKey(today)
  const selectedShift = shiftOn(selected, shifts), selectedHoliday = holidayOn(selected, holidays)
  const term = useMemo(() => seasonFor(selected), [info.key])
  const art = useMemo(() => term ? { light: sprig(term.date.month, false), dark: sprig(term.date.month, true) } : null, [term?.date.month])
  const tags: { text: string; color: { light: string; dark: string }; bg: { light: string; dark: string } }[] = info.festivals.filter(f => !selectedHoliday || !sameFestival(selectedHoliday.name, f))
    .map(text => ({ text, color: cinnabar, bg: redWash }))
  if (selectedHoliday) {
    const off = selectedHoliday.isOffDay
    tags.unshift({ text: `${off ? '休' : '班'} · ${selectedHoliday.name}`, color: off ? rest : work, bg: off ? restWash : workWash })
  }
  return <VStack spacing={14} frame={{ maxWidth: 'infinity' }}>
    <HStack spacing={10} frame={{ maxWidth: 'infinity' }}>
      <Text font={43} fontWeight="semibold" foregroundStyle={selectedIsToday ? cinnabar : ink}
        monospacedDigit lineLimit={1} minScaleFactor={0.76} frame={{ width: 54 }}>{String(selected.day).padStart(2, '0')}</Text>
      <Rectangle fill={rule} frame={{ width: 1, height: 34 }} />
      <VStack alignment="leading" spacing={5} frame={{ maxWidth: 'infinity', alignment: 'leading' }}>
        <HStack spacing={5}>
          <Text font={15} fontWeight="semibold" lineLimit={1} minScaleFactor={0.8} foregroundStyle={ink}>{`星期${WEEKDAY_NAMES[info.weekday]}`}</Text>
          <Text font={12} foregroundStyle={secondary} lineLimit={1} minScaleFactor={0.65} monospacedDigit>{`${selected.year}年${selected.month}月${selected.day}日`}</Text>
        </HStack>
        <Text font={13} foregroundStyle={secondary} lineLimit={1} minScaleFactor={0.72}>{info.footer}</Text>
        {tags.length ? <HStack spacing={4}>{tags.slice(0, 3).map(t =>
          <Text font={11} foregroundStyle={t.color} lineLimit={1} minScaleFactor={0.7}
            padding={{ top: 2, bottom: 2, leading: 5, trailing: 5 }}
            background={<RoundedRectangle cornerRadius={6} fill={t.bg} />}>{t.text}</Text>)}</HStack> : null}
      </VStack>
      <VStack alignment="trailing" spacing={5} frame={{ width: 54, alignment: 'trailing' }}>
        <Text font={13} fontWeight="semibold" foregroundStyle={selectedIsToday ? cinnabar : jade}
          lineLimit={1} minScaleFactor={0.65}>{relativeDayLabel(today, selected)}</Text>
        {selectedShift ? <ShiftBadge shift={selectedShift} width={selectedShift.name.length > 2 ? 52 : 42} height={22} font={12} insetText /> : null}
      </VStack>
    </HStack>
    {term && art ? <HStack spacing={4} frame={{ maxWidth: 'infinity' }} padding={{ leading: 13, trailing: 4 }}
      background={<RoundedRectangle cornerRadius={16} fill={soft} />}>
      <VStack alignment="leading" spacing={4} frame={{ maxWidth: 'infinity', alignment: 'leading' }}>
        <HStack spacing={6}>
          <Image systemName="leaf" font={14} foregroundStyle={jade} />
          <Text font={song(17)} foregroundStyle={ink} lineLimit={1}>{term.name}</Text>
          <Text font={11} foregroundStyle={jade} lineLimit={1} minScaleFactor={0.75}
            padding={{ top: 2, bottom: 2, leading: 6, trailing: 6 }}
            background={<RoundedRectangle cornerRadius={6} fill={greenWash} />}>{term.gap ? `还有 ${term.gap} 天` : '当日节气'}</Text>
        </HStack>
        <Text font={12} foregroundStyle={secondary}>{`${term.date.month}月${term.date.day}日 · 星期${WEEKDAY_NAMES[weekday(term.date)]}`}</Text>
      </VStack>
      <SVG code={art} resizable scaleToFit renderingMode="original" antialiased frame={{ width: 99, height: 70 }} />
    </HStack> : null}
  </VStack>
}
