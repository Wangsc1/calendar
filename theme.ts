// App、组件原生文字与 SVG 共用一套不透明底色。班次仍使用用户配置的独立配色。
export const ink = { light: '#172e32', dark: '#f5f5f5' } as const
export const secondary = { light: '#5e7072', dark: '#c0c0c0' } as const
export const muted = { light: '#69797b', dark: '#ababab' } as const
export const faded = { light: '#89999a', dark: '#858585' } as const
export const paper = { light: '#f4f3ee', dark: '#000000' } as const
export const card = { light: '#fffefa', dark: '#151515' } as const
// 桌面组件没有外层页面，夜间整块铺纯黑；浅色继续与 App 卡片同色。
export const widgetPaper = { light: card.light, dark: paper.dark } as const
export const soft = { light: '#ecf0ed', dark: '#242424' } as const
export const rule = { light: '#e6e9e5', dark: '#353535' } as const
export const selection = { light: '#dce1de', dark: '#474747' } as const
export const cinnabar = { light: '#c83e2f', dark: '#ff8b79' } as const
export const redWash = { light: '#fbece7', dark: '#452f31' } as const
export const jade = { light: '#15766b', dark: '#84d9c4' } as const
export const greenWash = { light: '#def0e9', dark: '#204440' } as const
export const rest = { light: '#276db0', dark: '#81bfff' } as const
export const restWash = { light: '#e8f3ff', dark: '#213e59' } as const
export const work = { light: '#ae501a', dark: '#ffaf7c' } as const
export const workWash = { light: '#fff2e2', dark: '#463431' } as const
export const todayRed = '#dc4636'
export const song = (size: number) => ({ name: 'SongtiSC-Bold', size })
export const monthNames = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月']
