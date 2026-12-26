// Node 20+，依赖 esbuild；模拟 Scripting 调用边界，不模拟 iOS 排版。
const test = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const {
  buildSync
} = require('esbuild')
const path = require('node:path')
const tick = () => new Promise(resolve => setImmediate(resolve))
const key = y => `calendar.holiday.v1.${y}`
const data = (year, name) => ({
  year,
  papers: ['https://www.gov.cn/example'],
  days: [{
    name,
    date: `${year}-01-01`,
    isOffDay: true
  }]
})
const built = new Map()

function runtime() {
  let now = Date.parse('2026-12-14T10:36:29Z'),
    hooks, idx, nav, widget
  const listeners = new Set()
  const store = new Map(),
    pending = [],
    timers = new Map(),
    previews = []
  const Storage = {
    get: k => store.get(k) ?? null,
    set: (k, v) => {
      store.set(k, v);
      return true
    },
    keys: () => [...store.keys()],
    remove: k => store.delete(k),
    contains: k => store.has(k)
  }
  const Dialog = {
    confirm: async () => false,
    alert: async () => {}
  }
  const Widget = {
    family: 'systemSmall',
    displaySize: {
      width: 158,
      height: 158
    },
    preview: async p => previews.push(p.family),
    reloadAll() {},
    present: (v, o) => {
      widget = {
        v,
        o
      }
    }
  }
  const same = (a, b) => a && a.length === b.length && a.every((x, i) => Object.is(x, b[i]))
  const api = {
    Widget,
    Navigation: {
      present: ({
        element
      }) => {
        nav = element;
        return new Promise(() => {})
      },
      useDismiss: () => () => {}
    },
    useState(initial) {
      const i = idx++,
        h = hooks;
      if (!(i in h)) h[i] = initial;
      return [h[i], v => {
        h[i] = v
      }]
    },
    useMemo(f, deps) {
      const i = idx++;
      if (!same(hooks[i]?.deps, deps)) hooks[i] = {
        deps,
        value: f()
      };
      return hooks[i].value
    },
    useEffect(f, deps) {
      const i = idx++;
      if (!same(hooks[i]?.deps, deps)) {
        hooks[i]?.clean?.();
        hooks[i] = {
          deps,
          clean: f()
        }
      }
    },
    useObservable(f) {
      return api.useMemo(() => ({
        value: f(),
        setValue(v) {
          this.value = v
        }
      }), [])
    },
    EnvironmentValuesReader() {},
  }
  const scripting = new Proxy(api, {
    get: (t, k) => k === '__esModule' ? false : k in t ? t[k] : k
  })
  const env = vm.createContext({
    Storage,
    Dialog,
    EditMode: {
      active: () => ({
        isEditing: true
      }),
      inactive: () => ({
        isEditing: false
      })
    },
    AppEvents: {
      scenePhase: {
        addListener: cb => {
          listeners.add(cb)
        },
        removeListener: cb => {
          listeners.delete(cb)
        }
      }
    },
    Date: class extends Date {
      constructor(...a) {
        super(...(a.length ? a : [now]))
      }
      static now() {
        return now
      }
    },
    setTimeout(cb, ms) {
      timers.set(cb, ms);
      return cb
    },
    clearTimeout(cb) {
      timers.delete(cb)
    },
    fetch: url => new Promise(resolve => {
      const year = +url.match(/(\d{4})\.json/)[1];
      pending.push({
        year,
        finish: name => resolve({
          ok: !!name,
          status: 404,
          json: async () => year === 2026 ? structuredClone(baseline2026) : data(year, name)
        })
      })
    }),
    jsx: (type, props, ...children) => ({
      type,
      props: {
        ...props,
        ...(children.length ? {
          children: children.length === 1 ? children[0] : children
        } : {})
      }
    }),
    frag: 'fragment',
  })

  function load(file) {
    if (!built.has(file)) built.set(file, buildSync({
      absWorkingDir: path.join(__dirname, '..'),
      entryPoints: [file],
      write: false,
      bundle: true,
      platform: 'node',
      external: ['scripting'],
      jsxFactory: 'jsx',
      jsxFragment: 'frag'
    }).outputFiles[0].text)
    const m = {
      exports: {}
    }
    vm.runInContext(`(function(module,require){${built.get(file)}\n})`, env)(m, n => {
      assert.equal(n, 'scripting');
      return scripting
    })
    return m.exports
  }
  const render = (node, state = []) => {
    hooks = state;
    idx = 0;
    return node.type(node.props)
  }
  const state = []
  return {
    api,
    env,
    Storage,
    Dialog,
    Widget,
    previews,
    store,
    pending,
    timers,
    load,
    render,
    home: () => render(nav, state),
    widget: () => widget,
    wake: () => listeners.forEach(cb => cb('active')),
    pause: () => listeners.forEach(cb => cb('inactive')),
    setTime: t => {
      now = Date.parse(t)
    },
    finish: name => pending.splice(0).forEach(p => p.finish(name))
  }
}

// 2026 年成功响应使用完整的已核实基线。残缺快照在专项测试中单独构造。
const baseline2026=structuredClone(runtime().load('holiday-2026.ts').builtin2026)

function all(v, type) {
  return !v ? [] : Array.isArray(v) ? v.flatMap(c => all(c, type)) : v.props ? [...(v.type === type ? [v] : []),
    ...all(v.props.children, type)
  ] : []
}
const button = (v, text) => all(v, 'Button').find(b => JSON.stringify(b.props).includes(text)).props
const tools = v => all(v, 'ScrollView')[0].props.toolbar.topBarTrailing
const settings = v => all(tools(v), 'NavigationLink')[0].props.destination
const status = v => ({
  'checkmark.circle.fill': 'success',
  'xmark.octagon.fill': 'error',
  'exclamationmark.triangle.fill': 'warning',
  'info.circle.fill': 'info'
})[all(v.props.toast.content, 'Image')[0].props.systemName]
const month = v => {
  const texts = all(v, 'Text').map(t => t.props.children)
  const year = texts.find(t => typeof t === 'string' && /^\d{4}年$/.test(t))
  const names = ['一月','二月','三月','四月','五月','六月','七月','八月','九月','十月','十一月','十二月']
  const m = names.findIndex(t => texts.includes(t))
  assert(year && m >= 0, '顶部年份、中文月份均已显示')
  return `${year} ${m+1}月`
}

test('首页自动刷新晚于手动同步，旧结果不得覆盖存储或当前画面', async () => {
  const r = runtime();
  r.load('index.tsx');
  const page = settings(r.home()).props
  await tick();
  const old = r.pending.splice(0);
  assert.deepEqual(old.map(x => x.year), [2026, 2027])
  const manual = page.onRefreshHolidays();
  await tick();
  r.finish('新');
  assert.equal((await manual).type, 'success')
  old.forEach(x => x.finish('旧'));
  await tick()
  assert.equal(r.store.get(key(2027)).data.days[0].name, '新')
  assert.equal(settings(r.home()).props.holidays.find(x => x.data?.year === 2027).data.days[0].name, '新')
})
test('确认前不删除，确认后自动请求不能回填；保留非假日键及内置数据', async () => {
  const r = runtime();
  const keep = ['calendar.shifts.v1', 'calendar.appearance.v2', key('other')];
  keep.forEach(k => r.store.set(k, {}))
  r.store.set(key(2027), {
    data: data(2027, '缓存'),
    at: Date.now()
  });
  r.load('index.tsx')
  const node = settings(r.home()),
    h = [],
    open = () => r.render(node, h);
  const clear = button(open(), '清理假日缓存')
  await tick();
  clear.action();
  await tick();
  assert(r.store.has(key(2027)))
  r.Dialog.confirm = async () => true;
  clear.action();
  await tick();
  assert.equal(status(open()), 'success')
  r.finish('迟到');
  await tick();
  assert.deepEqual([...r.store.keys()], keep)
  const results = settings(r.home()).props.holidays
  assert.equal(results[0].data.days.length, 39);
  assert.equal(results[1].data, null)
})
test('部分删除失败和无法枚举不能显示清理成功，保留未删除的年份', async () => {
  const r = runtime();
  r.load('index.tsx');
  const p = settings(r.home()).props;
  await tick();
  r.finish('假日');
  await tick()
  r.Storage.remove = k => {
    if (k !== key(2027)) r.store.delete(k)
  }
  assert.equal(p.onClearHolidays().type, 'warning');
  assert(r.store.has(key(2027)))
  assert.equal(settings(r.home()).props.holidays[1].data.year, 2027)
  r.Storage.keys = () => {
    throw Error('offline')
  };
  assert.equal(p.onClearHolidays().type, 'error')
})
test('小组件与数据四项使用整行原生按钮，空白区域纳入标签，倒班导航与同步互斥不变',async()=>{
  const r=runtime();r.load('index.tsx')
  const page=settings(r.home()),state=[],draw=()=>r.render(page,state)
  draw().props.onAppear();const list=draw()
  const group=all(list,'Section').find(n=>n.props.header?.props.children==='小组件与数据')
  const actions=all(group,'Button')
  assert.deepEqual(actions.map(n=>n.props.children.props.title),['预览桌面小组件','立即刷新桌面小组件','立即同步假日数据','清理假日缓存'])
  for(const {props} of actions){
    assert.equal(props.buttonStyle,'automatic');assert.equal(typeof props.action,'function')
    const label=r.render(props.children)
    assert.equal(label.type,'HStack');assert.equal(label.props.frame.maxWidth,'infinity')
    assert.equal(label.props.contentShape,'rect');assert.equal(all(label,'Spacer').length,1)
    assert.equal(label.props.onTapGesture,undefined);assert.equal(all(label,'Button').length,0)
  }
  const nav=r.render(all(list,'NavigationLink')[0].props.children)
  assert.equal(nav.props.contentShape,undefined);assert.equal(nav.props.frame,undefined)
  await tick();r.finish(null);await tick();actions[2].props.action();await tick()
  assert(button(draw(),'正在同步假日数据').disabled);assert(button(draw(),'清理假日缓存').disabled)
  r.finish('已同步');await tick();assert.equal(button(draw(),'清理假日缓存').disabled,false)
})
test('部分联网、缓存写入失败、预览与刷新异常、同步时间变化', async () => {
  const r = runtime();
  r.load('index.tsx');
  const node = settings(r.home()),
    h = [],
    open = () => r.render(node, h)
  let scans = 0;
  const keys = r.Storage.keys;
  r.Storage.keys = () => {
    scans++;
    return keys()
  }
  open().props.onAppear();
  button(open(), '预览桌面小组件').action();
  assert.deepEqual(r.previews, ['systemMedium'])
  r.Widget.preview = async () => {
    throw Error('preview')
  };
  button(open(), '预览桌面小组件').action();
  await tick();
  assert.equal(status(open()), 'error')
  r.Widget.reloadAll = () => {
    throw Error('refresh')
  };
  button(open(), '立即刷新桌面小组件').action();
  assert.equal(status(open()), 'error')
  r.Widget.reloadAll = () => {};
  r.finish(null);
  await tick();
  const sync = button(open(), '立即同步假日数据')
  sync.action();
  sync.action();
  await tick();
  assert.equal(r.pending.length, 2)
  r.pending.splice(0).forEach(x => x.finish(x.year === 2026 ? '成功' : null));
  await tick();
  assert.equal(status(open()), 'warning')
  assert.match(JSON.stringify(open()), /最近同步：刚刚/);
  const count = scans
  r.setTime('2026-12-14T10:37:29Z');
  const timer = [...r.timers.entries()].find(([, delay]) => delay === 60000);
  assert(timer);
  timer[0]()
  assert.match(JSON.stringify(open()), /最近同步：1分钟前/);
  assert.equal(scans, count)
  r.Storage.set = () => false;
  sync.action();
  await tick();
  r.finish('无法写入');
  await tick();
  assert.notEqual(status(open()), 'success');
  assert.match(JSON.stringify(open().props.toast), /写入失败/)
})
test('跨午夜跟进今天，但不打断已经翻月的用户', () => {
  for (const browse of [true, false]) {
    const r = runtime();
    r.setTime('2026-12-31T15:59:59Z');
    r.load('index.tsx');
    let v = r.home()
    if (browse) {
      button(v, 'chevron.left').action();
      v = r.home();
      assert.equal(month(v), '2026年 11月')
    }
    r.setTime('2026-12-31T16:00:02Z');
    r.wake();
    v = r.home()
    assert.equal(month(v), browse ? '2026年 11月' : '2027年 1月');
    assert.match(JSON.stringify(v), /1\/1 周五/)
    const detail = r.render(all(v, vType(v, 'DateDetail'))[0]);
    assert.match(JSON.stringify(detail), browse ? /2026年12月31日/ : /2027年1月1日/)
  }
})

function vType(v, name) {
  if (!v) return;
  if (Array.isArray(v)) return v.map(n => vType(n, name)).find(Boolean);
  return v.type?.name === name ? v.type : vType(v.props?.children, name)
}
test('桌面等待请求后读最新日期与设置，三种锁屏不依赖网络即可绘制', async () => {
  for (const family of ['systemSmall', 'systemMedium', 'systemLarge', 'accessoryInline',
      'accessoryRectangular', 'accessoryCircular'
    ]) {
    const r = runtime();
    const lock = family.startsWith('accessory')
    r.setTime(lock ? '2027-01-31T16:00:01Z' : '2027-01-31T15:59:59Z');
    r.Widget.family = family
    if (family.startsWith('system') && family !== 'systemSmall') r.Widget.displaySize = {
      width: 338,
      height: family === 'systemMedium' ? 158 : 354
    }
    r.store.set('calendar.shifts.v1', {
      ...r.load('shifts.ts').defaultShifts(),
      enabled: true,
      anchorDate: '2027-02-01',
      anchorIndex: 0,
      cycleRule: 'list-daily-v1'
    })
    r.load('widget.tsx');
    await tick();
    if (lock) {
      assert.equal(r.pending.length, 0)
      assert(r.widget())
    } else {
      assert(r.pending.length)
      const config = r.store.get('calendar.shifts.v1')
      r.store.set('calendar.shifts.v1', { ...config, shifts: config.shifts.map((s, i) => i ? s : { ...s, name: '外勤' }) })
      r.store.set('calendar.appearance.v2', { weekStart: 0, todayShape: 'square' })
    }
    r.setTime('2027-01-31T16:00:01Z');
    r.finish('测试');
    await tick()
    const {
      v,
      o
    } = r.widget();
    assert.equal(o.reloadPolicy.date.toISOString(), '2027-02-01T16:01:00.000Z')
    if (['systemMedium', 'systemLarge'].includes(family)) {
      assertWidgetPaper(v)
      const svg = all(v, 'SVG')[0].props.code;
      for (const code of [svg.light, svg.dark]) {
        assert.match(code, family === 'systemLarge' ? /2027年2月/ : /2月1日 周一/);
        assert.match(code, /data-date="2027-02-01"[^]*?外勤/)
        assert.match(code, /<rect data-role="today"/)
        assert.deepEqual([...code.matchAll(/>周([日一二三四五六])</g)].map(m=>m[1]), [...'日一二三四五六'])
        assert(!code.includes('stroke-width="0.6"'))
      }
      assert.equal(all(v, 'Text').find(x => x.props.foregroundStyle === '#ffffff').props.children, '1')
    } else {
      assert.match(JSON.stringify(v), /2027年2月|2月1日|2\/1/);
      assert.match(JSON.stringify(v), lock ? /白班/ : /外勤/)
    }
  }
})
test('s9999 回退分配不复用原班次；替换重置、仅查看零写入', () => {
  const r = runtime(),
    shifts = r.load('shifts.ts'),
    e = r.load('shift-editor.ts'),
    c = shifts.defaultShifts()
  c.shifts = [{
    ...c.shifts[1],
    id: 's9999'
  }, c.shifts[0]];
  Object.assign(c, {
    cycle: ['s9999', 's1'],
    cycleRule: 'list-daily-v1',
    enabled: true,
    anchorDate: '2026-01-01',
    anchorIndex: 0
  })
  const editor = e.createShiftEditor({
    config: shifts.validateShifts(c),
    error: null
  });
  assert.equal(e.commitShiftEditor(editor).changed, false);
  assert.equal(r.store.size, 0)
  // 模拟已有排班，保存前必须能从存储读到相同的基线。
  r.store.set(shifts.SHIFTS_KEY,c)
  editor.draft = {
    ...editor.draft,
    shifts: c.shifts.slice(0, 1)
  };
  const id = e.allocateShiftId(editor);
  assert.equal(id, 's2')
  editor.draft.shifts.push({
    ...c.shifts[1],
    id,
    name: '新班'
  });
  assert.equal(e.commitShiftEditor(editor).state.config.anchorDate, '2026-12-14')
})
test('原生与旧宿主排序：锁定编辑项、允许移动，退出后选色不提前保存', () => {
  for (const kind of ['custom', 'system', 'isolated']) {
    const r = runtime();
    if (kind !== 'custom') delete r.env.EditMode
    if (kind === 'isolated') r.api.EnvironmentValuesReader = undefined
    const editor = r.load('shift-editor.ts').createShiftEditor({
      config: r.load('shifts.ts').defaultShifts(),
      error: null
    })
    const page = {
      type: r.load('shift-settings.tsx').ShiftSettingsPage,
      props: {
        editor,
        onSaved() {}
      }
    }
    const hs = [],
      mode = []

    function draw() {
      const x = r.render(r.render(page, hs));
      return x.type === 'List' ? x : r.render(x, mode)
    }
    let list = draw();
    list.props.onAppear()
    const sort = () => all(list, 'Section')[1].props.header.props.children.at(-1)
    if (kind !== 'system') sort().props.action()
    list = draw()
    const unwrap = (node, editing) => kind === 'system' ? node.props.children({
      editMode: {
        isEditing: editing
      }
    }) : node
    const getRow = (editing) => unwrap(all(list, 'ForEach')[0].props.itemBuilder(0), editing)
    const row = getRow(true);
    assert.equal(row.props.trailingSwipeActions, undefined)
    const appearance = r.render(row.props.children.at(-1));
    assert(appearance.props.disabled);
    assert(appearance.props.opacity < 1)
    button(appearance, 'chevron.down').action()
    const add = unwrap(all(list, 'Section')[1].props.children.at(-1), true);
    assert(add.props.disabled);
    add.props.action();
    assert.equal(editor.draft.shifts.length, 4)
    const drag = kind === 'isolated' ? list.props.sheet.content : list
    if (kind !== 'isolated') assert(!list.props.sheet.isPresented)
    else assert.equal(all(all(drag, 'Section')[0].props.header, 'EditButton').length, 1)
    all(drag, 'ForEach')[0].props.onMove([0], 2);
    assert.equal(editor.draft.shifts[0].id, 's2')
    if (kind === 'custom') sort().props.action()
    if (kind === 'isolated') list.props.sheet.onChanged(false)
    list = draw();
    button(r.render(getRow(false).props.children.at(-1)), 'chevron.down').action();
    list = draw()
    assert(list.props.sheet.isPresented);
    const sheet = r.render(list.props.sheet.content)
    const swatches = all(sheet, vType(sheet, 'ColorSwatch'));
    assert.equal(swatches.length, 38)
    r.render(swatches[0]).props.action();
    list.props.onDisappear();
    assert.equal(r.store.size, 0)
    list.props.sheet.onChanged(false);
    list = draw();
    list.props.onDisappear()
    assert.equal(r.store.get('calendar.shifts.v1').shifts[0].color, swatches[0].props.color)
  }
})

// 只检查桥接给 Scripting 的动画参数和视图边界，不模拟 iOS 插值。
function monthPager(time, animated = true, setup = () => {}) {
  const r = runtime()
  setup(r)
  if (animated) {
    r.env.Animation = { easeOut: seconds => ({ seconds }) }
    r.animations = []
    r.env.withAnimation = (curve, criteria, fn) => {
      fn()
      return new Promise(finish => r.animations.push({ curve, criteria, finish }))
    }
    r.env.Transition = { pushFrom: () => assert.fail('日期轨道不能叠加推入过渡'), identity: () => ({ identity: true }), opacity: () => assert.fail('详情不应交叉淡化') }
  }
  r.setTime(time)
  r.load('index.tsx')
  const bodyState = [], railState = []
  function read(width = 350) {
    const v = r.home()
    const body = all(v, vType(v, 'MonthBody'))[0]
    const region = r.render(body, bodyState)
    assert(region, '星期栏和日期区应共同挂载在同一手势容器下')
    const drag = region.props.simultaneousGesture?.bound ?? region.props.onDragGesture
    assert(drag && typeof drag.onEnded === 'function')
    const weekdays = all(region, 'Text').map(n => n.props.children)
    assert.equal(new Set(weekdays).size, 7)
    assert.equal(all(region, 'GeometryReader').length, 1)
    assert.equal(all(region, 'VStack').filter(n => n.props.frame?.height === 356).length, 1)
    const readers = all(region, 'GeometryReader')
    assert.equal(readers.length, 1)
    const rail = readers[0].props.children({ size: { width, height: 356 } })
    const grid = (typeof rail.type === 'function' ? r.render(rail, railState) : rail).props
    assert.equal(grid.clipped, true)
    assert.equal(grid.frame.height, 356)
    assert.equal(all(grid.children, 'ScrollView').length, 0)
    const track = grid.children.props
    const pager = body.props.pager
    const delta = (pager.view.year - pager.origin.year) * 12 + pager.view.month - pager.origin.month
    const edge = animated ? (delta >= 0 ? 'trailing' : 'leading') : undefined
    let current, preview, slots = []
    if (track.offset) {
      slots = track.children.props.children.map(v => {
        const layers = v.props.children
        assert.equal(v.type, 'ZStack')
        assert(layers.length === 1 || layers.length === 2)
        if (layers.length === 2) {
          assert.notEqual(layers[0].props.key,layers[1].props.key)
          assert.equal(layers[1].props.background.light,'#fffefa')
          assert.equal(layers[1].props.background.dark,'#151515')
        }
        return { ...v.props, layers, children:layers.at(-1),
          offset: { x: v.props.offset.x + track.offset.x, y: 0 }, position: Math.round(v.props.offset.x / width) }
      })
      assert.equal(slots.length, 3)
      assert(slots.every(s => s.transition.identity))
      current = slots.find(s => s.position === pager.index)
      const direction = Math.sign(current.offset.x) || Math.sign(delta) || 1
      preview = slots.find(s => s.position === pager.index - direction) || {children:null}
    } else {
      current = {children:grid.children, offset:{x:0}}
      preview = {children:null}
    }
    const page = current.children.props
    const rows = all(current.children, 'HStack')
    assert.equal(rows.length, 6)
    for (const row of rows) assert.equal(row.props.children.length, 7)
    const cells = all(current.children, vType(current.children, 'DayCell'))
    const details = all(v, vType(v, 'DateDetail'))
    assert.equal(details.length, 1)
    assert.equal(all(v, 'ZStack').filter(n => all(n, vType(v, 'DateDetail')).length).length, 0)
    assert.equal(cells.length, 42)
    assert.equal(all(grid.children, 'Text').length, 0) // 星期标题不在动画层
    const { selected } = all(v, vType(v, 'DateDetail'))[0].props
    const { year, month: m } = cells[14].props.d
    assert.equal(month(v), `${year}年 ${m}月`)
    assert.equal(page.key, `${year}-${m}`)
    return { v, drag, cells, selected, weekdays, current, preview, track, region, slots, rail, grid, title: month(v), turn: grid.animation?.value,
      detail: details[0], pager, r,
      seconds: grid.animation?.animation.seconds, edge }
  }
  read.finishReturn = async () => {
    const stage = read()
    assert(stage.pager.preview, '跨月回今天应先准备好屏外目标')
    const incoming = stage.slots.find(s => s.position === stage.pager.preview.index)
    const start = stage.grid.overlay.props.onAppear
    start()
    start()
    const travel = read()
    assert.equal(r.animations.length, 0, '不等待额外 withAnimation 的完成回调')
    assert.equal(travel.turn, stage.turn + 1)
    assert.equal(travel.seconds, .2)
    assert.equal(travel.current.offset.x, 0)
    assert.equal(travel.current.children, incoming.children)
    assert.equal(travel.preview.children, stage.current.children)
    assert.equal(travel.pager.preview, null)
    assert(!r.timers.has(stage.pager.commitPreview))
    assert.deepEqual(travel.selected, stage.pager.preview.date)
    assert.equal(travel.title, `${travel.selected.year}年 ${travel.selected.month}月`)
    await tick()
    return stage
  }
  return read
}
const motion = (width, height = 0) => ({ translation: { width, height }, predictedEndTranslation: { width } })

test('首页滑动按方向推入整月，跨年、连续及反向手势不丢月，点选不翻页', async () => {
  const read = monthPager('2026-12-19T00:00:00Z')
  const start = read()
  assert.equal(start.turn, 0)
  assert.equal(start.seconds, 0.20)
  start.drag.onEnded(motion(-110))
  const next = read()
  assert.equal(next.title, '2027年 1月')
  assert.equal(next.edge, 'trailing')
  assert.equal(next.turn, 1)
  assert.deepEqual(next.selected, start.selected)
  assert.equal(next.drag.onChanged, undefined)
  const prepared = read()
  assert.equal(prepared.turn, 1)
  assert.equal(prepared.title, next.title)
  prepared.drag.onEnded(motion(120))
  const back = read()
  assert.equal(back.title, start.title)
  assert.equal(back.edge, 'leading')
  assert.equal(back.turn, 2)
  back.drag.onEnded(motion(-130))
  back.drag.onEnded(motion(-130))
  const feb = read()
  assert.equal(feb.title, '2027年 2月')
  assert.equal(feb.turn, 4)
  const cell = feb.cells[14].props
  cell.onSelect(cell.d)
  assert.deepEqual(read().selected, cell.d)
  button(read().v, 'chevron.left').action()
  assert.equal(read().title, '2027年 1月')
  assert.equal(read().turn, 5)
  assert.equal(read().edge, 'leading')
  button(read().v, '今天').action()
  await read.finishReturn()
  assert.equal(read().title, start.title)
  assert.equal(read().turn, 6)
  assert.equal(read().edge, 'leading')
  assert.deepEqual(read().selected, start.selected)
})

test('轻微移动、纵向滚动和年份边界不翻页；缺少动画接口时仍可滑动', () => {
  for (const [time, dx] of [['1901-01-15T00:00:00Z', 100], ['2099-12-15T00:00:00Z', -100]]) {
    const read = monthPager(time)
    const first = read()
    for (const d of [motion(-dx, 120), motion(-Math.sign(dx) * 11), motion(dx)]) {
      first.drag.onEnded(d)
      assert.equal(read().title, first.title)
      assert.equal(read().turn, 0)
    }
  }
  const read = monthPager('2026-12-19T00:00:00Z', false)
  read().drag.onEnded(motion(100))
  assert.equal(read().title, '2026年 11月')
  assert.equal(read().edge, undefined)
  assert.equal(read().turn, undefined)
})

test('箭头与滑动共用动画，跨月回今天只翻一次，同月回今天不叠加详情', async () => {
  const read = monthPager('2026-12-19T00:00:00Z')
  const first = read()
  const click = (v, name) => button(v, name).action()
  click(first.v, 'chevron.right')
  assert.equal(read().edge, 'trailing')
  assert.equal(read().turn, 1)
  assert.equal(read().title, '2027年 1月')
  click(first.v, 'chevron.left')
  click(first.v, 'chevron.left')
  click(first.v, 'chevron.left')
  const past = read()
  assert.equal(past.edge, 'leading')
  assert.equal(past.turn, 4)
  assert.equal(past.title, '2026年 10月')
  click(past.v, '今天')
  await read.finishReturn()
  const now = read()
  assert.equal(now.title, first.title)
  assert.equal(now.edge, 'trailing')
  assert.equal(now.turn, 5)
  assert.equal(now.pager.preview, null)
  const other = now.cells[10].props
  other.onSelect(other.d)
  assert.equal(read().turn, 5)
  assert.equal(read().pager.preview, null)
  click(read().v, '今天')
  const restored = read()
  assert.equal(restored.title, first.title)
  assert.deepEqual(restored.selected, first.selected)
  assert.equal(restored.detail.type, first.detail.type)
  assert.equal(restored.detail.props.transition, undefined)
  assert.equal(restored.detail.props.key, undefined)
  assert.equal(restored.turn, 6)
  click(restored.v, 'chevron.right')
  all(read().v, 'VStack').find(n => n.props.onTapGesture).props.onTapGesture()
  await read.finishReturn()
  assert.equal(read().edge, 'leading')
  assert.equal(read().title, first.title)
  assert.equal(read().turn, 8)
  assert.equal(read().pager.preview, null)
})

test('整页共享一次测宽，窄屏、普通屏和边界日期仍固定六行，点击与角标位置不变', () => {
  for (const time of ['1901-01-15', '2026-12-19', '2099-12-15']) {
    const read = monthPager(time + 'T00:00:00Z')
    for (const width of [277, 350, 387]) {
      const { r, cells } = read(width)
      for (const cell of cells) {
        assert.equal(cell.props.g, cells[0].props.g)
        const rendered = r.render(cell)
        assert.equal(all(rendered, 'GeometryReader').length, 0)
        assert.equal(rendered.props.frame.height, 56)
        assert.equal(rendered.props.frame.width, width / 7)
        const g = cell.props.g
        const diameter = Math.min(38, width / 7 - 2) // 窄格保留左右 1pt，净空略大于 4pt
        assert.equal(g.todayDiameter, diameter)
        assert.equal(g.shiftCenterY - g.shiftHeight / 2 - g.todayCenterY - g.todayDiameter / 2, 23 - diameter / 2)
        assert.equal(g.holidayX, Math.min(g.x + 21, g.width - 4.5))
        const year = cell.props.d.year
        assert.equal(!!rendered.props.onTapGesture, year >= 1901 && year <= 2099)
      }
      const cell = cells[11]
      r.render(cell).props.onTapGesture()
      assert.deepEqual(read(width).selected, cell.props.d)
    }
  }
})

test('邻月预热可取消且不额外发请求，跨年边界不计算越界农历', async () => {
  for (const time of ['1901-01-15', '2026-12-19', '2099-12-15']) {
    const read = monthPager(time + 'T00:00:00Z')
    const { r, v } = read()
    const warm = () => [...r.timers].find(([, ms]) => ms === 240 || ms === 16)?.[0]
    const previous = warm()
    assert(previous)
    button(v, time.startsWith('2099') ? 'chevron.left' : 'chevron.right').action()
    read()
    assert(!r.timers.has(previous))
    button(read().v, '今天').action()
    await read.finishReturn()
    read()
    await tick()
    const requests = r.pending.length, entries = r.store.size
    let count = 0
    while (warm()) {
      const run = warm()
      r.timers.delete(run)
      run()
      assert(++count <= 14)
    }
    assert.equal(count, time.startsWith('2026') ? 14 : 7)
    await tick()
    assert.equal(r.pending.length, requests)
    assert.equal(r.store.size, entries)
  }
})

test('截图回归：开启倒班，2026 年 12 月连续翻至 2027 年 4 月仍有星期、六行日期和班次', async () => {
  const read = monthPager('2026-12-19T00:43:00Z', true, r => {
    r.api.LazyHStack = 'LazyHStack'
    r.store.set('calendar.shifts.v1', {
      ...r.load('shifts.ts').defaultShifts(), enabled: true,
      anchorDate: '2026-12-19', anchorIndex: 0, cycleRule: 'list-daily-v1'
    })
  })
  const start = read()
  for (let i = 1; i <= 4; i++) {
    button(read().v, 'chevron.right').action()
    const page = read()
    assert.equal(page.title, `2027年 ${i}月`)
    assert.deepEqual(page.weekdays, ['周一','周二','周三','周四','周五','周六','周日'])
    assert.deepEqual(page.selected, start.selected)
    for (const cell of page.cells) {
      const texts = all(page.r.render(cell), 'Text').map(t => t.props.children)
      assert.equal(texts[0], String(cell.props.d.day))
      assert(texts[1].length > 0)
      assert(cell.props.shifts.shifts.some(s => s.name === texts.at(-1)))
    }
  }
  const apr = read()
  assert.equal(apr.cells.filter(cell => cell.props.d.month === 4).length, 30)
  assert.equal(apr.cells[3].props.d.day, 1)
  apr.r.render(apr.cells[3]).props.onTapGesture()
  assert.equal(read().selected.month, 4)
  button(read().v, '今天').action()
  await read.finishReturn()
  assert.equal(read().title, start.title)
  assert.deepEqual(read().selected, start.selected)
})

test('切月撤回、快速反向、远距回今天和同月消除选择不依赖横向滚动位置', async () => {
  const read = monthPager('2026-06-15T00:00:00Z')
  const first = read()
  first.drag.onEnded(motion(-10))
  assert.equal(read().turn, 0)
  first.drag.onEnded(motion(-130))
  first.drag.onEnded(motion(130))
  assert.equal(read().title, first.title)
  assert.equal(read().turn, 2)
  for (let i = 0; i < 20; i++) first.drag.onEnded(motion(-110))
  const far = read()
  assert.equal(far.title, '2028年 2月')
  button(far.v, '今天').action()
  await read.finishReturn()
  const now = read()
  assert.equal(now.turn, far.turn + 1) // 与箭头共用一次整页动画
  assert.equal(now.title, first.title)
  assert.deepEqual(now.selected, first.selected)
  now.r.render(now.cells[13]).props.onTapGesture()
  assert.equal(read().cells[13].props.selected, '2026-06-14')
  button(read().v, '今天').action()
  assert.equal(read().pager.preview, null)
  assert.equal(read(315).cells[7].props.g.width, 45)
})

test('上下界年份仍有完整月历，箭头不越界且不请求额外年份', async () => {
  for (const [time, arrow] of [['1901-01-15', 'chevron.left'], ['2099-12-15', 'chevron.right']]) {
    const read = monthPager(time + 'T00:00:00Z')
    const first = read()
    button(first.v, arrow).action()
    assert.equal(read().title, first.title)
    assert.equal(read().turn, 0)
    for (const cell of first.cells) first.r.render(cell)
    await tick()
    assert.deepEqual(first.r.pending.map(p => p.year), [Number(time.slice(0, 4))])
  }
})

test('跨年邻月格假日更新、切月、选择及清理后的休班标记同步', async () => {
  const read = monthPager('2026-12-19T00:00:00Z')
  const { r } = read()
  const mark = () => {
    const jan1 = read().cells.find(({props: {d}}) => d.year === 2027 && d.month === 1 && d.day === 1)
    return all(r.render(jan1), 'Text').some(t => t.props.children === '休')
  }
  assert.equal(mark(), false)
  await tick()
  r.finish('元旦')
  await tick()
  assert(mark())
  read().drag.onEnded(motion(-100))
  assert(mark())
  const jan = read()
  jan.cells[15].props.onSelect(jan.cells[15].props.d)
  assert(mark())
  settings(read().v).props.onClearHolidays()
  assert.equal(mark(), false)
  read().drag.onEnded(motion(100))
  assert.equal(mark(), false)
})

test('松手与点击箭头共用完整动画：方向、曲线、页宽、节点及选中日一致', () => {
  for (const width of [277, 350, 387]) {
    const swipe = monthPager('2026-12-19T00:00:00Z')
    const arrow = monthPager('2026-12-19T00:00:00Z')
    for (const dx of [-50, -220, -650, 54, 140, 400, 60, -55]) {
      const a = swipe(width), b = arrow(width)
      const direction = -Math.sign(dx)
      const prepared = a.slots.find(s => s.offset.x === direction * width)
      assert.equal(a.drag.onChanged, undefined)
      a.drag.onEnded(motion(dx))
      button(b.v, direction === 1 ? 'chevron.right' : 'chevron.left').action()
      const next = swipe(width), other = arrow(width)
      assert.equal(next.title, other.title)
      assert.equal(next.turn, a.turn + 1)
      assert.equal(next.turn, other.turn)
      assert.equal(next.seconds, .20)
      // 两个独立 VM 的对象原型不同；跨 VM 比较桥接值，同一 VM 验证复用曲线对象。
      assert.equal(JSON.stringify(next.grid.animation), JSON.stringify(other.grid.animation))
      assert.equal(next.grid.animation.animation, a.grid.animation.animation)
      assert.equal(next.track.offset.x, other.track.offset.x)
      assert.equal(next.track.offset.x - a.track.offset.x, -direction * width)
      assert.equal(next.current.children, prepared.children)
      assert.equal(next.current.offset.x, 0)
      assert.deepEqual(next.selected, a.selected)
      assert.equal(next.r.animations.length, 0)
    }
  }
})

test('轻微移动、回拉和斜向滚动不触发；明确的轻甩和长滑都只翻一个月', () => {
  const read = monthPager('2026-06-15T00:00:00Z'), first = read()
  const send = (x,y,dx,dy) => read().drag.onEnded({translation:{width:x,height:y},predictedEndTranslation:{width:dx,height:dy}})
  for (const event of [[11,0,180,0],[12,10,49,0],[-100,0,60,0],[110,105,250,10],[55,2,63,90],[0,30,0,70]]) {
    send(...event)
    const same = read()
    assert.equal(same.title,first.title)
    assert.equal(same.turn,0)
    assert.equal(same.current.offset.x,0)
    assert.equal(same.current.children,first.current.children)
  }
  send(30,1,140,2)
  assert.equal(read().title,'2026年 5月')
  send(-600,10,-950,30)
  assert.equal(read().title,first.title)
  assert.equal(read().turn,2)
})

test('首尾年份不越界，失活和隐藏页不响应；旧宿主保留直接翻月', () => {
  for (const [time,dx] of [['1901-01-15',120],['2099-12-15',-120]]) {
    const read = monthPager(time + 'T00:00:00Z'), first = read()
    assert.equal(first.slots.find(s => s.position === -Math.sign(dx)).children, null)
    first.drag.onEnded(motion(dx))
    first.r.pause()
    first.drag.onEnded(motion(-dx))
    first.r.wake()
    const awake = read()
    awake.region.props.onDisappear()
    awake.drag.onEnded(motion(-dx))
    assert.equal(read().title,first.title)
    assert.equal(read().turn,0)
    awake.region.props.onAppear()
    read().drag.onEnded(motion(-dx))
    assert.equal(read().turn,1)
  }
  const legacy = monthPager('2026-06-15T00:00:00Z',false)
  assert.equal(legacy().drag.onChanged,undefined)
  legacy().drag.onEnded(motion(-120))
  assert.equal(legacy().title,'2026年 7月')
})

test('月历只注册松手回调：无拖动订阅、位移计时器和额外请求', async () => {
  const read = monthPager('2026-12-19T00:43:00Z',true,r=>{
    r.api.useObservable = () => assert.fail('日期网格不再创建逐帧位移订阅')
  })
  const first = read()
  await tick()
  assert.deepEqual(Object.keys(first.drag).sort(), ['minDistance','onEnded'])
  const requests = first.r.pending.length, timers = first.r.timers.size
  for (let i=0;i<60;i++) first.drag.onEnded(motion(9))
  const stable = read()
  assert.equal(stable.current.offset.x,0)
  assert.equal(stable.turn,0)
  assert.equal(stable.current.children,first.current.children)
  assert.equal(stable.r.timers.size,timers)
  assert.equal(stable.r.pending.length,requests)
  assert(![...stable.r.timers.values()].some(delay=>delay<=8))
})

test('录屏操作顺序：连滑三月再反向点五次箭头和今天，整条轨道只变一个偏移，交接不重叠', async () => {
  const read = monthPager('2026-12-19T00:43:00Z')
  read()
  const frames = ['2027年 1月', '2027年 2月', '2027年 3月', '2027年 2月', '2027年 1月',
    '2026年 12月', '2026年 11月', '2026年 10月', '2026年 12月']
  for (const [i, title] of frames.entries()) {
    const start = read()
    const before = read()
    if (i < 3) start.drag.onEnded(motion(-95))
    else button(start.v, i === 8 ? '今天' : 'chevron.left').action()
    if (i === 8) await read.finishReturn()
    const end = read()
    assert.equal(end.title, title)
    assert.equal(end.turn, start.turn + 1)
    assert.equal(end.current.offset.x, 0)
    assert.equal(end.preview.key, before.current.key)
    assert.equal(end.preview.offset.x, i < 3 || i === 8 ? -350 : 350)
    assert.equal(end.track.transition, undefined)
    const from = before.slots.find(s => s.key === end.current.key)
    assert.equal(Math.abs(from.offset.x - before.current.offset.x), 350)
    assert.equal(from.offset.x - end.current.offset.x, before.current.offset.x - end.preview.offset.x)
    assert(![...end.r.timers.values()].includes(230))
    const rest = read()
    assert.equal(rest.current.key, end.current.key)
    assert.equal(rest.current.offset.x, 0)
    assert.equal(rest.turn, end.turn)
    assert.deepEqual([...rest.slots].map(s => s.offset.x).sort((a,b) => a-b), [-350,0,350])
    const other = rest.slots.find(s => s.offset.x === -350)
    rest.r.render(all(other.children, vType(other.children, 'DayCell'))[13]).props.onTapGesture()
    assert.deepEqual(read().selected, start.selected)
  }
})

test('从过去年份或未来月份返回，预备页与滑动帧使用同一份日期内容，离场页选中态不变', async () => {
  for (const step of [-15, -2, -1, 1, 4, 17]) {
    const read = monthPager('2026-12-19T00:00:00Z')
    const start = read()
    for (let i = 0; i < Math.abs(step); i++) button(start.v, step > 0 ? 'chevron.right' : 'chevron.left').action()
    const distant = read()
    distant.cells[14].props.onSelect(distant.cells[14].props.d)
    const before = read()
    button(before.v, '今天').action()
    const stage = await read.finishReturn()
    const incoming = stage.slots.find(s => s.position === stage.pager.preview.index)
    assert.equal(stage.turn, before.turn)
    assert.equal(stage.title, before.title)
    assert.deepEqual(stage.selected, before.selected)
    assert.equal(stage.current.offset.x, 0)
    assert.equal(incoming.offset.x, -Math.sign(step) * 350)
    assert.equal(incoming.children.props.key, '2026-12')
    assert.equal(incoming.children.props.background.light, '#fffefa')
    assert.equal(incoming.children.props.background.dark, '#151515')
    const end = read()
    assert.equal(end.current.children, incoming.children)
    assert.equal(stage.current.children, before.current.children)
    assert.equal(end.current.offset.x, 0)
    assert.equal(end.turn, before.turn + 1)
    assert.equal(end.title, start.title)
    assert.deepEqual(end.selected, start.selected)
    assert.equal(end.pager.preview, null)
  }
})

test('返回准备期间重复点击只移动一次，新的箭头、拖动、选日能取消旧回调', async () => {
  for (const action of ['repeat','arrow','drag','select']) {
    const read = monthPager('2026-12-19T00:00:00Z')
    const first = read()
    button(first.v, 'chevron.right').action()
    button(first.v, 'chevron.right').action()
    const far = read()
    button(far.v, '今天').action()
    const stage = read()
    const commit = stage.pager.commitPreview
    if (action === 'repeat') {
      button(far.v, '今天').action()
      assert.equal(read().pager.commitPreview, commit)
      await read.finishReturn()
    }
    if (action === 'arrow') button(stage.v, 'chevron.right').action()
    if (action === 'drag') stage.drag.onEnded(motion(-95))
    if (action === 'select') stage.cells[15].props.onSelect(stage.cells[15].props.d)
    const stable = read()
    assert(!stable.r.timers.has(commit))
    commit()
    assert.equal(read().turn, stable.turn)
    assert.equal(read().title, action === 'repeat' ? first.title : ['arrow','drag'].includes(action) ? '2027年 3月' : far.title)
  }
})

function shiftScreen(r) {
  r.load('index.tsx')
  const page = all(r.render(settings(r.home())), 'NavigationLink')[0].props.destination
  const hs = [], mode = []
  const draw = () => r.render(r.render(r.render(page, hs)), mode)
  draw().props.onAppear()
  return draw
}

test('排班读失败不允许编辑或回写模板，恢复读取后仅改开关保留原班次和起算日', () => {
  const r = runtime(), s = r.load('shifts.ts')
  const saved = { ...s.defaultShifts(), enabled: true, cycleRule: 'list-daily-v1', anchorIndex: 0, anchorDate: '2026-10-01' }
  saved.shifts[0].name = '外勤'
  r.store.set(s.SHIFTS_KEY, saved)
  const get = r.Storage.get
  r.Storage.get = k => { if (k === s.SHIFTS_KEY) throw Error('暂不可读'); return get(k) }
  const draw = shiftScreen(r)
  assert.equal(all(draw(), 'Toggle').length, 0)
  assert.equal(all(draw(), 'Button').length, 1)
  draw().props.onDisappear()
  assert.equal(r.store.get(s.SHIFTS_KEY), saved)
  draw().props.onAppear()
  r.Storage.get = get
  button(draw(), '重试读取').action()
  const list = draw()
  all(list, 'Toggle')[0].props.onChanged(false)
  list.props.onDisappear()
  assert.equal(s.readShifts().config.enabled, false)
  assert.equal(s.readShifts().config.shifts[0].name, '外勤')
  assert.equal(s.readShifts().config.anchorDate, '2026-10-01')
})

test('无效排班需确认重建；取消、未修改、保存前原数据变化均不覆盖', async () => {
  for (const action of ['cancel', 'inspect', 'replace', 'changed', 'dialog-error']) {
    const r = runtime(), s = r.load('shifts.ts'), broken = { schema: 99 }
    r.store.set(s.SHIFTS_KEY, broken)
    const draw = shiftScreen(r)
    r.Dialog.confirm = async () => { if (action === 'dialog-error') throw Error('failed'); return action !== 'cancel' }
    button(draw(), '重建排班').action()
    await tick()
    const list = draw()
    assert.equal(all(list, 'Toggle').length, ['cancel', 'dialog-error'].includes(action) ? 0 : 1)
    if (action === 'replace' || action === 'changed') all(list, 'Toggle')[0].props.onChanged(true)
    if (action === 'changed') r.store.set(s.SHIFTS_KEY, { schema: 98 })
    list.props.onDisappear()
    if (action === 'replace') assert.equal(s.readShifts().config.enabled, true)
    else assert.equal(r.store.get(s.SHIFTS_KEY).schema, action === 'changed' ? 98 : 99)
  }
})

test('同一帧连续修改外观，成功项保留，写入失败的选项不带入下一次保存', () => {
  const r = runtime(); r.load('index.tsx')
  const pick = all(r.render(settings(r.home())), 'Picker')
  const save = r.Storage.set
  pick[0].props.onChanged(0)
  r.Storage.set = () => false
  pick.find(n=>n.props.title==='今日显示').props.onChanged('square')
  r.Storage.set = save
  pick.find(n=>n.props.title==='休班显示').props.onChanged('dot')
  const value = r.store.get('calendar.appearance.v2')
  assert.equal(value.weekStart, 0)
  assert.equal(value.holidayStyle, 'dot')
  assert.equal(value.todayShape, 'circle')
})

// 取自 holiday-cn 2023.json 的跨年元旦样例，保留历史通知字段原貌。
const historical = {
  year: 2023, papers: ['http://www.gov.cn/zhengce/zhengceku/2022-12/08/content_5730844.htm'],
  days: ['2022-12-31','2023-01-01','2023-01-02'].map(date => ({ date, name: '元旦', isOffDay: true }))
}
test('历史政府来源、跨通知元旦按公历日查找，重复日期只统计一次，非法来源与错误日期拒收', () => {
  const r = runtime(), h = r.load('holidays.ts')
  const after = h.validateHoliday(historical, 2023), before = data(2022, '元旦')
  before.days.push({ date: '2022-12-31', name: '原安排', isOffDay: false })
  assert.match(after.papers[0], /^https:\/\/www\.gov\.cn\//)
  const results = [{ data: before }, { data: after }]
  for (const days of [results, [...results].reverse()]) {
    assert(h.holidayOn({year:2022,month:12,day:31},days).isOffDay)
    assert(h.holidayOn({year:2023,month:1,day:1},days).isOffDay)
  }
  for (const item of results) r.store.set(key(item.data.year), item)
  assert.equal(h.readHolidayCacheSummary().totalDays, 4)
  for (const url of ['https://www.gov.cn.example/path','http://example.org','ftp://www.gov.cn/path']) {
    assert.throws(() => h.validateHoliday({...historical, papers:[url]},2023))
  }
  for (const date of ['2022-01-01','2023-01-01','2023-02-29','2024-01-01']) {
    assert.throws(() => h.validateHoliday({...historical,days:[...after.days,{...after.days[0],date}]},2023))
  }
})

test('单日小组件在12月底也会合并下一份元旦安排', async () => {
  const r = runtime(), requests = []
  r.setTime('2022-12-31T02:00:00Z')
  r.env.fetch = async url => {
    requests.push(url)
    return {ok:true,json:async()=>url.endsWith('2023.json') ? historical : data(2022,'元旦')}
  }
  r.load('widget.tsx'); await tick()
  assert.equal(requests.length, 2)
  assert(requests.every(url => url.startsWith('https://raw.githubusercontent.com/')))
  assert(all(r.widget().v,'Text').some(t=>t.props.children==='休'))
})

test('跨年浏览保留选中日详情，回今天的预备、滑动、落定及后续渲染均保留休班', async () => {
  for (const [day,mark] of [['01','休'],['10','班']]) {
    const read = monthPager(`2026-10-${day}T04:00:00Z`)
    const { r } = read(); await tick(); r.finish(null); await tick()
    for (let i=0;i<4;i++) {
      button(read().v,'chevron.right').action()
      read(); await tick(); r.finish(null); await tick()
    }
    const far = read()
    assert.equal(far.title,'2027年 2月')
    assert(JSON.stringify(r.render(far.detail)).includes(`${mark} · 国庆节`))
    button(far.v,'今天').action()
    const stage = read(), target = stage.slots.find(s => s.position === stage.pager.preview.index)
    const check = slot => {
      const cell = all(slot.children,vType(slot.children,'DayCell')).find(c=>c.props.d.month===10 && c.props.d.day===Number(day))
      assert(all(r.render(cell),'Text').some(t=>t.props.children===mark))
      assert.equal(slot.children,target.children)
    }
    check(target)
    stage.grid.overlay.props.onAppear()
    check(read().slots.find(s=>s.offset.x===0))
    assert.equal(r.pending.length,0)
    assert.equal(r.animations.length,0); await tick()
    check(read().current); await tick(); check(read().current)
  }
})

test('启动同步期间快速翻年复用请求，数据变化只刷新一次；清理使旧通知失效', async () => {
  for (const clear of [false,true]) {
    let reloads = 0
    const read = monthPager('2026-12-19T04:00:00Z',true,r=>{r.Widget.reloadAll=()=>reloads++})
    const first = read(); await tick()
    button(first.v,'chevron.right').action(); read()
    button(first.v,'chevron.right').action(); read(); await tick()
    assert.equal(first.r.pending.length,2)
    first.r.pending.find(q=>q.year===2027).finish('元旦'); await tick()
    if (clear) settings(read().v).props.onClearHolidays()
    first.r.finish(null); await tick()
    assert.equal(reloads, clear ? 0 : 1)
    assert.equal(first.r.store.has(key(2027)),!clear)
  }
})

test('两个独立运行时同毫秒启动，旧请求不得覆盖新结果；兼容旧版重试时间戳', async () => {
  const a=runtime().load('holidays.ts'), b=runtime().load('holidays.ts'), store=new Map()
  let finish
  const shared={get:k=>store.get(k),set:(k,v)=>{store.set(k,JSON.parse(JSON.stringify(v)));return true}}
  const before=a.loadHoliday(2027,{...shared,fetchYear:()=>new Promise(done=>{finish=done})},true,1234)
  await tick()
  const after=await b.loadHoliday(2027,{...shared,fetchYear:async()=>data(2027,'新')},true,1234)
  finish(data(2027,'旧'))
  assert.equal(after.status,'saved')
  assert.equal((await before).status,'superseded')
  assert.equal(store.get(key(2027)).data.days[0].name,'新')
  store.set(key(2028)+'.attempt',1234)
  let retries=0
  await b.loadHoliday(2028,{...shared,fetchYear:async()=>{retries++;return null}},false,2345)
  assert.equal(retries,0)
})

test('连续同向和反向不等计时器，起滑前已挂载下一页；后台或离开后的迟到结束事件无效', () => {
  const read = monthPager('2026-12-19T04:00:00Z')
  for(const dx of [-1,-1,-1,1,1,-1,1,1]) {
    const before = read()
    const expected = before.slots.find(s=>s.offset.x===-dx*350)
    assert.equal(before.drag.onChanged,undefined)
    const moving = read()
    for (const old of before.slots) assert.equal(moving.slots.find(s=>s.key===old.key).children,old.children)
    before.drag.onEnded(motion(dx*120))
    const end = read()
    assert.equal(end.current.children,expected.children)
    assert.equal(end.current.offset.x,0)
  }
  for (const hide of ['background','disappear']) {
    const start=read()
    if (hide==='background') {start.r.pause();start.r.wake()}
    else { start.region.props.onDisappear(); start.region.props.onAppear() }
    start.drag.onEnded(motion(-110))
    assert.equal(read().title,start.title)
    assert.equal(read().current.offset.x,0)
    read().drag.onEnded(motion(-110))
    assert.equal(read().turn,start.turn+1) // 切换前后台不触发动画
  }
})

test('返回后新导航不被迟到的挂载回调抢走，缺失挂载通知时仍可返回', () => {
  for (const action of ['arrow','guard','legacy']) {
    const read = monthPager('2026-12-19T04:00:00Z')
    const start=read()
    button(start.v,'chevron.left').action()
    button(read().v,'今天').action()
    const stage=read(),r=stage.r
    if(action==='legacy') delete r.env.withAnimation
    assert.equal(r.timers.get(stage.pager.commitPreview),900)
    if(action==='guard') stage.pager.commitPreview()
    else stage.grid.overlay.props.onAppear()
    const now=read()
    assert.equal(now.title,start.title)
    assert.equal(now.turn,stage.turn+1)
    assert.equal(r.animations.length,0)
    assert(!r.timers.has(stage.pager.commitPreview))
    if(action==='arrow') {
      button(now.v,'chevron.left').action()
      stage.pager.commitPreview()
      assert.equal(read().title,'2026年 11月')
    }
  }
})

test('相同或迟到的结束事件不重复提交，后续反向手势仍然有效', () => {
  const read = monthPager('2026-12-19T04:00:00Z')
  const first = read()
  first.drag.onEnded({ ...motion(-90),time:1000 })
  read().drag.onEnded({ ...motion(-90),time:1000 })
  read().drag.onEnded({ ...motion(120),time:990 })
  assert.equal(read().title,'2027年 1月')
  assert.equal(read().turn,1)
  read().drag.onEnded({ ...motion(100),time:1200 })
  assert.equal(read().title,first.title)
  assert.equal(read().turn,2)
})

// 1.8.45 真机曾在标题已更新后停在两个月中间；验收日期而不只检查标题。
test('录屏回归：从2026年12月翻到2027年9月再返回，每次落定只有完整的当月七列', async () => {
  const read = monthPager('2026-12-19T00:00:00Z', true, r => {
    r.api.TabView = 'TabView'
    r.store.set('calendar.shifts.v1', { ...r.load('shifts.ts').defaultShifts(), enabled: true,
      anchorDate:'2026-12-19', anchorIndex:0, cycleRule:'list-daily-v1' })
  })
  const start = read()
  const check = (v, monthIndex) => {
    const first = new Date(Date.UTC(2026, 11 + monthIndex, 1))
    assert.equal(v.title, `${first.getUTCFullYear()}年 ${first.getUTCMonth()+1}月`)
    assert.equal(all(v.grid.children, 'TabView').length, 0)
    assert.equal(v.current.offset.x, 0)
    assert.equal(v.slots.filter(s => Math.abs(s.offset.x) < 358).length, 1)
    assert.deepEqual(v.weekdays, ['周一','周二','周三','周四','周五','周六','周日'])
    const monday = first.getTime() - (first.getUTCDay()+6)%7 * 86400000
    for (const [i, cell] of v.cells.entries()) {
      const d = cell.props.d, expected = new Date(monday + i*86400000)
      assert.equal(Date.UTC(d.year,d.month-1,d.day),expected.getTime())
      assert.equal((expected.getUTCDay()+6)%7, i%7)
      const texts = all(v.r.render(cell),'Text').map(t=>t.props.children)
      assert.equal(texts[0],String(expected.getUTCDate()))
      assert(['白班','上夜','下夜','休息'].includes(texts.at(-1)))
    }
    assert.deepEqual(v.selected,start.selected)
  }
  check(read(358),0)
  for(let i=1;i<=9;i++) {
    const before=read(358)
    if ([1,4,8].includes(i)) {
      before.drag.onEnded(motion(-182))
    } else button(before.v,'chevron.right').action()
    check(read(358),i)
  }
  const firstRow=()=>read(358).cells.slice(0,7).map(c=>c.props.d.day).join(',')
  assert.equal(firstRow(),'30,31,1,2,3,4,5')
  for(let i=8;i>=1;i--) {
    const drag=read(358).drag
    drag.onEnded(motion(211)); check(read(358),i)
  }
  assert.equal(firstRow(),'28,29,30,31,1,2,3')
  button(read(358).v,'今天').action()
  await read.finishReturn()
  check(read(358),0)
})

test('快速交替滑动和点击箭头，始终整页停稳，回今天的预备页不被轻微移动打断', async () => {
  const read = monthPager('2026-12-19T00:00:00Z')
  const first=read()
  for(let i=0;i<8;i++) {
    const v=read()
    if(i%2===0) v.drag.onEnded(motion(-250))
    else button(v.v,'chevron.right').action()
    assert.equal(read().current.offset.x,0)
    assert.equal(read().turn,i+1)
    assert.equal(read().seconds,0.2)
  }
  button(read().v,'今天').action()
  const stage=read()
  stage.drag.onEnded(motion(10))
  assert.equal(read().pager.preview,stage.pager.preview)
  await read.finishReturn()
  assert.equal(read().title,first.title)
  assert.equal(read().current.offset.x,0)
})

test('录屏回归：从2026年10月和2027年3月回到12月，标题、按钮和轨道同次更新，尾帧无二次修正', async () => {
  for(const distance of [-2,3]) {
    const read=monthPager('2026-12-19T06:53:00Z',true,r=>{
      r.store.set('calendar.shifts.v1',{...r.load('shifts.ts').defaultShifts(),enabled:true,
        anchorDate:'2026-12-19',anchorIndex:0,cycleRule:'list-daily-v1'})
    })
    const first=read(358)
    for(let i=0;i<Math.abs(distance);i++) button(read(358).v,distance<0?'chevron.left':'chevron.right').action()
    const far=read(358)
    assert.equal(far.title,distance<0?'2026年 10月':'2027年 3月')
    button(far.v,'今天').action()
    const stage=read(358)
    const target=stage.slots.find(s=>s.position===stage.pager.preview.index)
    assert.equal(stage.track.offset.x,far.track.offset.x)
    assert.equal(stage.turn,far.turn)
    stage.grid.overlay.props.onAppear()
    const start=read(358)
    assert.equal(start.title,first.title)
    assert.equal(all(start.v,'Button').filter(n=>all(n,'Text').some(t=>t.props.children==='今天')).length,1)
    assert.equal(start.track.offset.x-stage.track.offset.x,Math.sign(distance)*358)
    assert.equal(start.current.children,target.children)
    assert.equal(start.preview.children,far.current.children)
    assert.equal(start.current.offset.x,0)
    assert.equal(start.turn,far.turn+1)
    assert.equal(start.grid.animation.animation,far.grid.animation.animation)
    assert.equal(start.r.animations.length,0)
    assert(![...start.r.timers.values()].some(t=>t===210||t===900))
    stage.pager.commitPreview();await tick()
    const rest=read(358)
    assert.equal(rest.turn,start.turn)
    assert.equal(rest.track.offset.x,start.track.offset.x)
    assert.equal(rest.title,start.title)
    assert.equal(rest.current.children,target.children)
    // 同一邻月从预备帧到反向滑入一直存在，无第二次挂载等待。
    const neighbor=stage.current.layers[0]
    assert.equal(rest.preview.layers[0],neighbor)
    rest.drag.onEnded(motion(distance<0?100:-100))
    const adjacent=read(358)
    assert.equal(adjacent.pager.preview,null)
    assert.equal(adjacent.grid.overlay,undefined)
    assert.equal(adjacent.current.children,neighbor)
    assert.equal(adjacent.turn,rest.turn+1)
    assert.equal(read(358).title,distance<0?'2026年 11月':'2027年 1月')
    assert.deepEqual(read(358).selected,first.selected)
  }
})

test('普通倒班保存前检查基线：其他窗口改名、改起算日、删除或写入坏数据时拒绝覆盖', () => {
  for (const change of ['name','anchor','delete','invalid']) {
    const r=runtime(), s=r.load('shifts.ts'), k=s.SHIFTS_KEY
    const old={...s.defaultShifts(),enabled:true,cycleRule:'list-daily-v1',anchorDate:'2026-11-30',anchorIndex:0}
    r.store.set(k,old)
    const draw=shiftScreen(r), list=draw()
    all(list,'Toggle')[0].props.onChanged(false)
    const latest=JSON.parse(JSON.stringify(old))
    if(change==='name') latest.shifts[0].name='外勤'
    if(change==='anchor') latest.anchorDate='2026-12-14'
    if(change==='invalid') latest.schema=77
    if(change==='delete') r.store.delete(k); else r.store.set(k,latest)
    list.props.onDisappear()
    assert.equal(r.store.get(k),change==='delete'?undefined:latest)
    draw().props.onAppear()
    assert.equal(all(draw(),'Toggle').length,0)
    assert.match(JSON.stringify(draw()),/本次未覆盖/)
    const get=r.Storage.get
    r.Storage.get=x=>{if(x===k) throw Error('unreadable');return get(x)}
    button(draw(),'放弃草稿并载入最新排班').action()
    assert.match(JSON.stringify(draw()),/草稿仍保留/)
    r.Storage.get=get
    button(draw(),'放弃草稿并载入最新排班').action()
    if(change==='invalid') assert.equal(all(draw(),'Toggle').length,0)
    else {
      const picker=all(draw(),'Toggle')[0]
      assert.equal(picker.props.value,change!=='delete')
      picker.props.onChanged(change==='delete')
      draw().props.onDisappear()
      const saved=s.readShifts().config
      assert.equal(saved.enabled,change==='delete')
      if(change!=='delete') {
        assert.equal(saved.shifts[0].name,latest.shifts[0].name)
        assert.equal(saved.anchorDate,latest.anchorDate)
      }
    }
  }
})

test('保存前临时不可读时原倒班不变，恢复后可沿用草稿重试', () => {
  const r=runtime(),s=r.load('shifts.ts'), k=s.SHIFTS_KEY
  const old={...s.defaultShifts(),enabled:true,cycleRule:'list-daily-v1',anchorDate:'2026-11-30',anchorIndex:0}
  r.store.set(k,old)
  const draw=shiftScreen(r), get=r.Storage.get
  all(draw(),'Toggle')[0].props.onChanged(false)
  r.Storage.get=x=>x===k?null:get(x)
  draw().props.onDisappear()
  assert.equal(r.store.get(k),old)
  r.Storage.get=get
  draw().props.onAppear()
  assert.equal(all(draw(),'Toggle')[0].props.value,false)
  draw().props.onDisappear()
  assert.equal(s.readShifts().config.enabled,false)
  assert.equal(s.readShifts().config.anchorDate,old.anchorDate)
})

test('外观初读失败只回退显示；改动前复读，失败拒写，恢复后保留其他字段', () => {
  for(const failure of ['throw','null','legacy']) {
    const r=runtime(),c=r.load('calendar.ts'), k=c.APPEARANCE_KEY, get=r.Storage.get
    const value={...c.defaultAppearance(),weekStart:0,todayShape:'square'}
    value.fonts.month.lunar=11
    const legacy=failure==='legacy'
    if(legacy) r.store.set(c.WEEK_START_KEY,0);else r.store.set(k,value)
    r.Storage.get=x=>{
      if(x!==(legacy?c.WEEK_START_KEY:k)) return get(x)
      if(failure==='throw') throw Error('unreadable')
      return null
    }
    r.load('index.tsx')
    const node=settings(r.home()),state=[], draw=()=>r.render(node,state)
    const pick=all(draw(),'Picker').find(n=>n.props.title==='休班显示')
    pick.props.onChanged('dot')
    assert.equal(status(draw()),'error')
    assert.equal(r.store.get(k),legacy?undefined:value)
    r.Storage.get=get
    pick.props.onChanged('dot')
    const saved=r.store.get(k)
    assert.equal(saved.weekStart,0)
    assert.equal(saved.holidayStyle,'dot')
    if(!legacy) {
      assert.equal(saved.todayShape,'square')
      assert.equal(saved.fonts.month.lunar,11)
    }
  }
})

test('首页跨年逐年显示：本年先到不等上年；清理后迟到的结果不能恢复任一年', async () => {
  for(const clear of [false,true]) {
    const read=monthPager('2027-01-01T04:00:00Z'), {r}=read()
    const visible=()=>settings(read().v).props.holidays.find(x=>x.data?.year===2027)?.data.days[0].name
    const marked=()=>all(r.render(read().cells.find(c=>c.props.d.month===1&&c.props.d.day===1)),'Text').some(t=>t.props.children==='休')
    await tick()
    assert.equal(r.pending.length,2)
    assert.equal(marked(),false)
    r.pending.find(p=>p.year===2027).finish('元旦');await tick()
    assert.equal(visible(),'元旦')
    assert.equal(marked(),true)
    if(clear) settings(read().v).props.onClearHolidays()
    r.pending.find(p=>p.year===2026).finish('另一个年份');await tick()
    assert.equal(visible(),clear?undefined:'元旦')
    assert.equal(marked(),!clear)
    assert.equal(r.store.has(key(2026)),!clear)
  }
})

test('跨年手动同步被清理打断，早到的年份不会误报成功', async () => {
  const r=runtime();r.load('index.tsx')
  const page=settings(r.home()).props
  await tick();r.finish(null);await tick()
  const sync=page.onRefreshHolidays();await tick()
  r.pending.find(p=>p.year===2027).finish('元旦');await tick()
  assert(settings(r.home()).props.holidays.some(x=>x.data?.year===2027))
  page.onClearHolidays()
  r.pending.find(p=>p.year===2026).finish('旧');await tick()
  assert.equal((await sync).type,'info')
  assert.equal(r.store.has(key(2027)),false)
})

test('小组件等待跨年数据期间发生同步、清理或读取失败，首轮出图即核对各年状态',async()=>{
  for(const change of ['update','clear','unreadable']) {
    const r=runtime();r.setTime('2026-12-30T06:00:00Z')
    const record=off=>({...baseline2026,days:[...baseline2026.days,{name:'测试',date:'2026-12-30',isOffDay:off}]})
    r.store.set(key(2026),{at:Date.parse('2026-12-29'),data:record(true)})
    r.load('widget.tsx');await tick()
    assert.deepEqual(r.pending.map(p=>p.year),[2027])
    if(change==='update') r.store.set(key(2026),{at:Date.parse('2026-12-30'),data:record(false)})
    if(change==='clear') r.store.delete(key(2026))
    if(change==='unreadable') {
      const get=r.Storage.get
      r.Storage.get=k=>{if(k===key(2026)) throw Error('read failed');return get(k)}
    }
    r.finish(null);await tick()
    const marks=all(r.widget().v,'Text').map(t=>t.props.children).filter(x=>x==='休'||x==='班')
    assert.deepEqual(marks,change==='update'?['班']:change==='clear'?[]:['休'])
    assert.equal(r.pending.length,0)
  }
})

test('小组件联网成功但数据未能落盘，出图前复读不会丢掉新结果',async()=>{
  const r=runtime();r.setTime('2027-01-01T04:00:00Z')
  const set=r.Storage.set
  r.Storage.set=(k,v)=>k===key(2027)?false:set(k,v)
  r.load('widget.tsx');await tick();r.finish('元旦');await tick()
  assert.equal(r.store.has(key(2027)),false)
  assert(all(r.widget().v,'Text').some(t=>t.props.children==='休'))
})

test('北京时间跨日回今天：时钟先到、挂载先到或仅兜底到达，均不得提交昨天', () => {
  for(const [from,to,label] of [
    ['2026-12-19','2026-12-20','2026年 12月'],
    ['2026-12-31','2027-01-01','2027年 1月'],
    ['2028-02-29','2028-03-01','2028年 3月'],
  ]) for(const order of ['clock','appear','guard']) for(const direction of [-1,1]) {
    const read=monthPager(from+'T15:59:55.000Z'),first=read(),r=first.r
    button(first.v,direction===1?'chevron.right':'chevron.left').action()
    r.setTime(from+'T15:59:59.950Z')
    button(read().v,'今天').action()
    const stage=read(),clock=[...r.timers].find(([,delay])=>delay===5500)[0]
    const appear=stage.grid.overlay.props.onAppear
    let reloads=0
    r.Widget.reloadAll=()=>reloads++
    assert.equal(r.timers.get(stage.pager.commitPreview),900)
    r.setTime(from+'T16:00:00.100Z')
    if(order==='appear') {appear();read()}
    r.setTime(from+'T16:00:00.500Z')
    if(order!=='guard') clock()
    else stage.pager.commitPreview()
    const now=read()
    assert.equal(now.title,label)
    assert.equal(reloads,1)
    assert.equal(now.pager.preview,null)
    assert.equal(now.cells[14].props.today,to)
    assert.equal(now.cells[14].props.selected,to)
    assert.equal(now.current.offset.x,0)
    assert.equal(all(now.v,'Button').filter(n=>all(n,'Text').some(t=>t.props.children==='今天')).length,1)
    appear();stage.pager.commitPreview()
    assert.equal(read().title,label)
    assert.equal(read().cells[14].props.selected,to)
    assert.equal(read().turn,now.turn)
  }
})

test('从远月返回再反向：预装邻月节点复用，连续点击与滑动不排队，过期回调不抢页', () => {
  for(const distance of [-24,-3,-2,-1,1,2,3,24]) for(const dir of [-1,1]) {
    const read=monthPager('2026-12-19T06:53:00Z'), first=read()
    const arrow=(v,d)=>button(v,d===1?'chevron.right':'chevron.left').action()
    for(let i=0;i<Math.abs(distance);++i) arrow(first.v,Math.sign(distance))
    const far=read()
    button(far.v,'今天').action()
    const stage=read()
    assert.equal(stage.current.children,far.current.children)
    stage.grid.overlay.props.onAppear()
    const back=read(),slot=back.slots.find(s=>s.offset.x===dir*350)
    assert.equal(back.title,first.title)
    assert.equal(back.preview.children,far.current.children)
    assert.equal(back.current.layers.length,1)
    assert.equal(back.slots.reduce((n,s)=>n+s.layers.length,0),Math.abs(distance)>1?4:3)
    if(Math.abs(distance)>1 && dir===Math.sign(distance)) assert.equal(slot.layers[0],stage.current.layers[0])
    arrow(back.v,dir)
    const adjacent=read()
    assert.equal(adjacent.title,dir===1?'2027年 1月':'2026年 11月')
    assert.equal(adjacent.current.children,slot.layers[0])
    assert.equal(adjacent.pager.preview,null)
    assert.equal(adjacent.pager.departure,null)
    assert.equal(adjacent.turn,back.turn+1)
    assert(![...adjacent.r.timers.values()].includes(900))
    assert(adjacent.slots.every(s=>s.layers.length===1))
    stage.grid.overlay.props.onAppear()
    assert.equal(read().title,adjacent.title)
    adjacent.drag.onEnded(motion(-dir*100));arrow(adjacent.v,-dir);arrow(adjacent.v,-dir)
    assert.equal(read().turn,adjacent.turn+3)
    assert.equal(read().title,first.title)
  }
})

// 模拟官方 DragGesture(...).onEnded() 的注册接口；只验证回调，不模拟 iOS 手势竞争。
function swipeHost(simultaneous) {
  const read=monthPager('2026-12-19T10:00:00Z',true,r=>{
    if(simultaneous) r.api.DragGesture=options=>({
      bound:{...options},
      onChanged(){assert.fail('不能恢复逐帧手势回调')},
      onEnded(cb){assert.equal(this.bound.onEnded,undefined);this.bound.onEnded=cb;return this},
    })
  })
  const region=read().region.props
  assert.equal(!!region.simultaneousGesture,simultaneous)
  assert.equal(!!region.onDragGesture,!simultaneous)
  return read
}
const swipeSample=(x,y,px,py,time,start=230)=>({
  time,startLocation:{x:start,y:125},location:{x:start+x,y:125+y},
  translation:{width:x,height:y},predictedEndTranslation:{width:px,height:py},
})

test('120ms 连续横滑：长滑末端减速、轻微偏斜、短甩、反向和假日回填均不丢页',async()=>{
  for(const parallel of [true,false]) {
    const read=swipeHost(parallel), first=read(), {r}=first
    await tick()
    const samples=[[-108,10,-42,6],[-108,6,-114,90],[-22,4,-140,23],[-53,8,-53,8],[-95,6,-123,15],[-115,7,-115,6]]
    const steps=[1,1,1,1,1,1,-1,1,-1,-1,-1,-1,-1,-1]
    let delta=0
    for(const [i,step] of steps.entries()) {
      r.setTime(new Date(Date.parse('2026-12-19T10:00:00Z')+i*120).toISOString())
      const [x,y,px,py]=samples[i%samples.length]
      first.drag.onEnded(swipeSample(x*step,y,px*step,py,1000+i*120))
      if(i===2) {r.finish('元旦');await tick()}
      delta+=step
      const expected=new Date(Date.UTC(2026,11+delta,1)),v=read()
      assert.equal(v.drag,first.drag)
      assert.equal(v.title,`${expected.getUTCFullYear()}年 ${expected.getUTCMonth()+1}月`)
      assert.equal(v.turn,i+1)
      assert.equal(v.seconds,.2)
      assert.equal(v.current.offset.x,0)
      assert.equal(v.pager.preview,null)
      assert.deepEqual(v.selected,first.selected)
    }
    assert.equal(read().title,first.title)
  }
})

test('连续松手的时间戳重复、回退或被异常值污染后仍能响应，同一回调重投只算一次',()=>{
  for(const parallel of [true,false]) {
    const read=swipeHost(parallel),first=read(),{r}=first
    const times=[1000,1000,1000,999999999,100,100,99,0,0]
    for(const [i,t] of times.entries()) {
      r.setTime(new Date(Date.parse('2026-12-19T10:00:00Z')+i*90).toISOString())
      const event=swipeSample(-110,5,-170,10,t)
      first.drag.onEnded(event);first.drag.onEnded(event)
      if(t>0) first.drag.onEnded({...event})
      assert.equal(read().turn,i+1)
    }
    first.drag.onEnded(swipeSample(120,4,125,6,1111,40))
    first.drag.onEnded(swipeSample(120,4,125,6,1111,44))
    assert.equal(read().turn,times.length+2)
    r.pause();r.wake()
    first.drag.onEnded(swipeSample(120,4,125,6,1210))
    const resumed=read()
    assert.equal(resumed.turn,times.length+2)
    assert.notEqual(resumed.drag,first.drag)
    resumed.drag.onEnded(swipeSample(-108,4,-148,6,1))
    assert.equal(read().turn,times.length+3)
  }
})

test('纵滚、反向回拉和短距离误触不翻页，也不能阻塞下一次有效滑动',()=>{
  for(const parallel of [true,false]) {
    const read=swipeHost(parallel), first=read()
    for(const [x,y,px,py] of [[-56,100,-152,163],[11,0,240,2],[38,34,44,2],[10,1,60,1],[110,7,-90,3],[-32,3,-250,220]]) {
      first.drag.onEnded(swipeSample(x,y,px,py,999999))
    }
    assert.equal(read().turn,0)
    first.drag.onEnded(swipeSample(-91,10,-15,2,100))
    assert.equal(read().turn,1)
    const grid=read(),cell=grid.cells[15]
    grid.r.render(cell).props.onTapGesture()
    assert.deepEqual(read().selected,cell.props.d)
  }
})

test('短滑无需甩动：两条手势路径实际横移达到12pt即可翻月，双向只走一页',()=>{
  for(const parallel of [true,false]) {
    const read=swipeHost(parallel), first=read()
    assert.equal(first.drag.minDistance,12)
    let turns=0
    for(const distance of [12,13,15,18,20,23,24,30,37,40,49,50]) {
      for(const sign of [-1,1]) {
        const x=sign*distance
        first.drag.onEnded(swipeSample(x,2,x,2,1000+120*turns))
        const after=read()
        assert.equal(after.turn,++turns)
        assert.equal(after.title,sign===-1?'2027年 1月':first.title)
        assert.equal(after.current.offset.x,0)
        assert.deepEqual(after.selected,first.selected)
        assert.equal(after.seconds,.20)
      }
    }
  }
})

test('连续短滑支持慢停、无预测和轻甩；不足12pt、纵滑、回拉仍不翻页',()=>{
  for(const parallel of [true,false]) {
    const read=swipeHost(parallel), first=read()
    for(const [x,y,px,py] of [[11.9,0,220,0],[-8,1,-200,0],[12,9,180,2],[15,1,-40,1],[19,4,36,82]]) {
      first.drag.onEnded(swipeSample(x,y,px,py,900))
    }
    assert.equal(read().turn,0)
    const samples=[swipeSample(-12,0,-12,0,1000),swipeSample(-18,3,-2,2,1120),
      {translation:{width:-15,height:1},time:1240},swipeSample(-21,1,-60,1,1360),
      swipeSample(38,3,44,2,1480),swipeSample(40,0,49,0,1600)]
    for(const [i,sample] of samples.entries()) {
      first.drag.onEnded(sample)
      assert.equal(read().turn,i+1)
    }
    assert.equal(read().title,'2027年 2月')
    // 既有长滑的纵向容差不因短滑放宽而收紧。
    first.drag.onEnded(swipeSample(70,5,115,90,1720))
    assert.equal(read().title,'2027年 1月')
  }
})

test('首页继承系统外观，右上角仅保留横向三点设置入口；标题、印章和常驻今天均可用', () => {
  const read=monthPager('2026-12-23T01:00:00Z')
  const first=read(), {r}=first
  const heading=all(first.v,'Text').filter(n=>n.props.font?.name==='SongtiSC-Bold')
  assert.deepEqual(heading.map(n=>n.props.children),['十二月','丙','午'])
  assert(!('preferredColorScheme' in first.v.props))
  assert.equal(tools(first.v).type,'NavigationLink')
  assert.equal(all(tools(first.v),'Button').length,0)
  assert.deepEqual(all(tools(first.v),'Image').map(n=>n.props.systemName),['ellipsis'])
  assert.equal(r.render(settings(first.v)).props.navigationTitle,'日历设置')
  assert.equal(all(first.v,'ScrollView')[0].props.background.props.fill.light,'#f4f3ee')
  assert.equal(all(first.v,'ScrollView')[0].props.background.props.fill.dark,'#000000')
  button(first.v,'今天').action()
  const after=read()
  assert.equal(after.turn,0)
  assert.equal(after.current.children,first.current.children)
  assert.equal(after.drag,first.drag)
  assert(!r.store.has('calendar.appearance.v2'));assert(!r.store.has('calendar.shifts.v1'))
})

test('选日节气卡按北京时间计算：冬至、跨年小寒、闰年和支持范围末端',()=>{
  const read=monthPager('2026-12-23T01:00:00Z'),v=read(),{r}=v
  const text=()=>all(r.render(read().detail),'Text').map(n=>n.props.children)
  assert(text().includes('还有 13 天'));assert(text().includes('小寒'));assert(text().includes('1月5日 · 星期二'))
  const winter=v.cells.find(n=>n.props.d.day===22)
  r.render(winter).props.onTapGesture();assert(text().includes('冬至'));assert(text().includes('当日节气'))
  assert.equal(all(r.render(read().detail),'SVG').length,1)
  const c=r.load('calendar.ts'),{seasonFor}=r.load('date-detail.tsx')
  for(const d of [{year:1901,month:1,day:1},{year:2028,month:2,day:29},{year:2026,month:12,day:31}]){
    const term=seasonFor(d);assert(term.gap>=0&&term.gap<18)
    assert.equal(c.dayDiff(d,term.date),term.gap);assert.equal(c.dayInfo(term.date).term,term.name)
  }
  assert.equal(seasonFor({year:2099,month:12,day:31}),null)
})

function rosterPreview(r,list,width=330){
  const week=r.render(all(list,vType(list,'RosterWeek'))[0])
  const readers=all(week,'GeometryReader')
  assert.equal(readers.length,1)
  const row=readers[0].props.children({size:{width,height:56}})
  const cells=all(row,vType(row,'DayCell'))
  assert.equal(cells.length,7)
  const rendered=cells.map(cell=>r.render(cell))
  const names=rendered.map(v=>all(v,'Text').find(t=>t.props.position?.y===48.5)?.props.children)
  return {week,cells,rendered,names}
}

test('七天预览按已保存起算日显示；仅改名不重排，调整顺序立即预览，返回才写入',()=>{
  const r=runtime(),s=r.load('shifts.ts')
  r.setTime('2026-12-23T01:00:00Z')
  const saved={...s.defaultShifts(),enabled:true,anchorDate:'2026-12-21',anchorIndex:0,cycleRule:'list-daily-v1'}
  r.store.set(s.SHIFTS_KEY,saved)
  const draw=shiftScreen(r)
  function names(){
    return rosterPreview(r,draw()).names
  }
  assert.deepEqual(names(),['下夜','休息','白班','上夜','下夜','休息','白班'])
  const row=all(draw(),'ForEach')[0].props.itemBuilder(2)
  all(row,'TextField')[0].props.onChanged('调度夜班')
  assert.equal(names()[0],'调度夜班')
  all(draw(),'ForEach')[0].props.onMove([0],2)
  assert.deepEqual(names(),['上夜','白班','调度夜班','休息','上夜','白班','调度夜班'])
  assert.equal(r.store.get(s.SHIFTS_KEY),saved)
  draw().props.onDisappear()
  const actual=s.readShifts().config
  assert.equal(actual.anchorDate,'2026-12-23');assert.equal(s.shiftOn({year:2026,month:12,day:23},actual).name,'上夜')
})

function assertWidgetPaper(v){
  assert.deepEqual(JSON.parse(JSON.stringify(v.props.widgetBackground)),{
    light:'#fffefa',
    dark:{gradient:[{color:'#363636',location:0},{color:'#000000',location:1}],
      startPoint:{x:0,y:0},endPoint:{x:1,y:1}}
  })
}

test('小号今日日卡使用浅色米白和深色 G51，星期与班次同行，大日期旁保留法定休班',async()=>{
  const r=runtime(),s=r.load('shifts.ts')
  r.setTime('2026-10-01T04:00:00Z')
  const cfg={...s.defaultShifts(),enabled:true,anchorDate:'2026-10-01',anchorIndex:0}
  cfg.shifts[0].name='调度白班';r.store.set(s.SHIFTS_KEY,cfg)
  r.load('widget.tsx');await tick();const v=r.widget().v
  assertWidgetPaper(v)
  const rows=all(v,'HStack')
  assert.equal(all(rows[0],'Text')[0].props.children,'星期四')
  const badge=all(rows[0],vType(rows[0],'ShiftBadge'))[0]
  assert.equal(badge.props.shift.name,'调度白班');assert.equal(badge.props.width,49)
  assert.deepEqual(all(rows[1],'Text').map(t=>t.props.children),['1','休'])
  assert.equal(all(v,'Text').at(-1).props.children,'2026年10月')
})

test('中大号组件双栏标题与班次净空：三档屏宽、七种周首、日夜配色、两种今日底形与角标',()=>{
  const r=runtime(),cal=r.load('calendar.ts'),s=r.load('shifts.ts'),w=r.load('render.ts')
  const cfg={...s.defaultShifts(),enabled:true,anchorDate:'2026-10-01',anchorIndex:0}
  cfg.shifts[0]={...cfg.shifts[0],name:'调度白班',style:'transparent'}
  const date={year:2026,month:10,day:1}
  const holidays=[r.load('holidays.ts').localHoliday(2026,{get:()=>null})]
  for(const mode of ['month','week']) for(const [width,height] of (mode==='month'?[[260,260],[306,322],[332,326]]:[[260,117],[306,134],[332,146]])){
    for(let start=0;start<7;start++) for(const todayShape of ['circle','square']) for(const holidayStyle of ['text','dot']){
      const opts={...cal.defaultAppearance(),weekStart:start,todayShape,holidayStyle},labels=[]
      const code=w.renderCalendarSVG(date,holidays,mode,opts,width,height,labels,cfg),day=w.lightSVG(code)
      assert.equal(labels.length,mode==='month'?42:14)
      for(const [xml,backing] of [[code,'#000000'],[day,'#fffefa']]){
        assert.match(xml,/^<svg [^>]+><g font-family=/)
        assert(!xml.includes(`[object Object]`));assert(!xml.includes(`<rect width="${width}" height="${height}"`))
        assert(xml.includes(`r="${holidayStyle==='dot'?3.6:5.2}" fill="${backing}"`))
        assert.match(xml,/text-anchor="start"[^>]+>2026年10月|text-anchor="start"[^>]+>10月1日 周四/)
        assert(xml.includes('text-anchor="end"'));assert(xml.includes(cal.dayInfo(date).footer))
        assert(!/NaN|undefined|<image\b/.test(xml))
        const mark=xml.match(/<(circle|rect) data-role="today"[^>]+>/)[0]
        const n=(el,name)=>+el.match(new RegExp(' '+name+'="([0-9.]+)"'))[1]
        const bottom=todayShape==='circle'?n(mark,'cy')+n(mark,'r'):n(mark,'y')+n(mark,'height')
        const tag=xml.match(/<g data-role="shift" data-date="2026-10-01"[^>]*><rect[^>]*>/)[0]
        assert(n(tag,'y')-bottom>=1.99);assert(xml.includes('调度白班'))
        const tags=[...xml.matchAll(/<g data-role="shift"[^>]*><rect[^>]*>/g)].map(m=>m[0])
        const marks=[...xml.matchAll(holidayStyle==='text'?/<text [^>]+>休<\/text>/g:/<circle data-role="holiday"[^>]+>/g)].map(m=>m[0]);assert(marks.length)
        for(const m of marks){
          const baseline=holidayStyle==='text'?n(m,'y'):n(m,'cy')+3
          const last=tags.filter(t=>n(t,'y')<baseline).at(-1)
          if(last)assert(baseline-7>n(last,'y')+n(last,'height'))
        }
      }
    }
  }
})

test('夜间设置、倒班和首页均为纯黑底，月历使用中性灰卡片，节气花枝无圆形底纹',()=>{
  const read=monthPager('2026-12-23T01:00:00Z'), first=read(), {r}=first
  const theme=r.load('theme.ts')
  assert.equal(r.render(settings(first.v)).props.background.props.fill.dark,'#000000')
  assert.equal(shiftScreen(r)().props.background.props.fill.dark,'#000000')
  assert.equal(first.current.children.props.background.dark,'#151515')
  const svg=all(r.render(first.detail),'SVG')[0].props.code
  for(const code of [svg.light,svg.dark]){
    assert.match(code, /<svg [^>]+><g fill="none" stroke=/)
    assert.match(code, /<circle [^>]*fill="#ffda99"/)
    assert([...code.matchAll(/<circle [^>]* r="([^"]+)"/g)].every(m=>Number(m[1])<4))
  }
  for(const key of ['ink','secondary','muted','faded','paper','card','soft','rule','selection','widgetBadgePaper']){
    const hex=theme[key].dark
    assert.equal(hex.slice(1,3),hex.slice(3,5));assert.equal(hex.slice(3,5),hex.slice(5,7))
  }
})

test('首页两张卡片左右对齐，标题至月历、月历至详情均留 18pt，各自内边距不变',()=>{
  const read=monthPager('2026-12-23T01:00:00Z')
  const {v,r}=read()
  const body=all(v,'ScrollView')[0].props.children
  const [header,calendar,details]=body.props.children
  assert.equal(body.props.spacing,18)
  assert.equal(header.props.padding.bottom??0,0)
  assert.equal(body.props.padding.leading,13)
  assert.equal(body.props.padding.trailing,13)
  for(const [node,side,top,bottom] of [[calendar,9,15,13],[details,16,16,16]]){
    assert(!('padding' in node.props))
    const outer=r.render(node), surface=outer.props.children, inner=surface.props.children
    assert.deepEqual({...outer.props.padding},{horizontal:9})
    assert.equal(surface.props.frame.maxWidth,'infinity')
    assert.equal(surface.props.background.type,'RoundedRectangle')
    assert.equal(surface.props.padding,undefined)
    assert.deepEqual({...inner.props.padding},{horizontal:side,top,bottom})
    assert.equal(inner.props.children,node.props.children)
  }
})


test('首页导航栏与背景共用动态底色，滚动区域延伸到底边，保留顶部和键盘避让',()=>{
  const read=monthPager('2026-12-23T01:00:00Z')
  const check=({v})=>{
    const scroll=all(v,'ScrollView')[0].props, bg=scroll.background
    assert.equal(bg.type,'Rectangle')
    assert.deepEqual({...bg.props.fill},{light:'#f4f3ee',dark:'#000000'})
    assert.deepEqual({...bg.props.ignoresSafeArea},{regions:'container',edges:'vertical'})
    assert.equal(scroll.toolbarBackground.style,bg.props.fill)
    assert.deepEqual([...scroll.toolbarBackground.bars],['navigationBar'])
    assert.deepEqual([...scroll.toolbarBackgroundVisibility.bars],['navigationBar'])
    assert.equal(scroll.toolbarBackgroundVisibility.visibility,'visible')
    assert.equal(scroll.navigationTitle,'日历')
    assert.equal(scroll.navigationBarTitleDisplayMode,'inline')
    assert.equal(scroll.toolbar.cancellationAction.props.systemImage,'xmark')
    assert.equal(tools(v).props.children.props.systemName,'ellipsis')
    for(const node of [v.props,scroll.children.props]) assert.equal(node.ignoresSafeArea,undefined)
    assert.deepEqual({...scroll.ignoresSafeArea},{regions:'container',edges:'bottom'})
    assert.equal(scroll.children.props.padding.bottom??0,0)
    assert.equal(scroll.safeAreaInset?.bottom,undefined)
    assert.equal(scroll.children.props.spacing,18)
  }
  const first=read();check(first)
  first.drag.onEnded(motion(-36));check(read())
})


test('日历设置和倒班设置跟随首页主题，列表延伸到底边，顶部和键盘避让不变',()=>{
  const {v,r}=monthPager('2026-12-23T01:00:00Z')()
  const home=all(v,'ScrollView')[0].props
  const options=r.render(settings(v)), shifts=shiftScreen(r)()
  for(const [page,title] of [[options,'日历设置'],[shifts,'倒班设置']]){
    const props=page.props, bg=props.background
    assert.equal(page.type,'List')
    assert.equal(props.navigationTitle,title)
    assert.equal(props.navigationBarTitleDisplayMode,'inline')
    assert.equal(props.scrollContentBackground,'hidden')
    assert.deepEqual({...props.ignoresSafeArea},{regions:'container',edges:'bottom'})
    assert.equal(props.safeAreaInset?.bottom,undefined)
    assert.equal(bg.type,'Rectangle')
    assert.deepEqual(bg.props.fill,home.background.props.fill)
    assert.deepEqual(bg.props.ignoresSafeArea,home.background.props.ignoresSafeArea)
    assert.deepEqual(props.toolbarBackground,home.toolbarBackground)
    assert.deepEqual(props.toolbarBackgroundVisibility,home.toolbarBackgroundVisibility)
  }
})

// 1.9.9：用各自独立的 Hook 状态模拟同一编辑器被多次打开。
function openRoster(r){
  const page=all(r.render(settings(r.home())), 'NavigationLink')[0].props.destination
  const hooks=[],mode=[]
  const draw=()=>r.render(r.render(r.render(page,hooks)),mode)
  draw().props.onAppear()
  return draw
}
const shiftField=(list,i=0)=>all(all(list,'ForEach')[0].props.itemBuilder(i),'TextField')[0].props
const enabledRoster=r=>({...r.load('shifts.ts').defaultShifts(),enabled:true,cycleRule:'list-daily-v1',anchorDate:'2026-12-01',anchorIndex:0})

test('前台复读同步另一窗口的外观、排班和打开的干净表单；无变化或读取失败保留原页面',()=>{
  const r=runtime(),k='calendar.shifts.v1',prefs='calendar.appearance.v2'
  r.store.set(k,enabledRoster(r));r.load('index.tsx')
  const draw=openRoster(r),old=shiftField(draw()).onChanged
  r.pause()
  const b=runtime();Object.assign(b.Storage,r.Storage);b.load('index.tsx')
  const form=openRoster(b);shiftField(form()).onChanged('调班');form().props.onDisappear()
  all(b.render(settings(b.home())),'Picker')[0].props.onChanged(0)
  r.wake();const current=settings(r.home()).props
  assert.equal(current.settings.weekStart,0)
  assert.equal(current.shiftState.config.shifts[0].name,'调班')
  assert.equal(shiftField(draw()).value,'调班')
  old('过期');assert.equal(shiftField(draw()).value,'调班')
  const get=r.Storage.get
  for(const failure of [false,true]){
    r.Storage.get=x=>failure&&(x===k||x===prefs)?null:get(x)
    r.wake();const after=settings(r.home()).props
    assert.equal(after.shiftState,current.shiftState);assert.equal(after.settings,current.settings)
  }
  r.Storage.get=get;draw().props.onDisappear()
  assert.equal(r.store.get(k).shifts[0].name,'调班')
})

test('已有草稿不被唤醒覆盖，冲突恢复后旧输入、排序、开关和旧页面退出全部失效',()=>{
  const r=runtime(),k='calendar.shifts.v1';r.store.set(k,enabledRoster(r));r.load('index.tsx')
  const a=openRoster(r),list=a(),edit=shiftField(list).onChanged
  edit('草稿');r.pause();const newer=enabledRoster(r);newer.shifts[0].name='新名';r.store.set(k,newer);r.wake()
  assert.equal(shiftField(a()).value,'草稿');a().props.onDisappear();r.wake()
  const b=openRoster(r);button(b(),'放弃草稿并载入最新排班').action()
  edit('迟到');all(list,'Toggle')[0].props.onChanged(false);all(list,'ForEach')[0].props.onMove([0],3)
  assert.equal(shiftField(b()).value,'新名');assert(all(b(),'Toggle')[0].props.value)
  shiftField(b(),1).onChanged('晚班');list.props.onDisappear();assert.equal(r.store.get(k),newer)
  b().props.onDisappear();assert.equal(r.store.get(k).shifts[1].name,'晚班')
  assert.equal(r.store.get(k).shifts[0].name,'新名');assert.equal(r.store.get(k).anchorDate,'2026-12-01')
})

test('返回前最后一次输入保存；离开后的回调不能通过再次查看写回',()=>{
  const r=runtime(),k='calendar.shifts.v1';r.store.set(k,enabledRoster(r));r.load('index.tsx')
  const a=openRoster(r),last=shiftField(a()).onChanged
  last('合法');a().props.onDisappear();const saved=r.store.get(k);assert.equal(saved.shifts[0].name,'合法')
  last('旧输入');const b=openRoster(r);assert.equal(shiftField(b()).value,'合法')
  b().props.onDisappear();assert.equal(r.store.get(k),saved)
})

test('旧排班缺起算日、位置或两者均缺时提示待设置；明确选择后预览，返回才保存',()=>{
  for(const [anchorDate,anchorIndex] of [[null,null],[null,1],['2026-11-18',null],['2026-11-18',1]]){
    const r=runtime(),s=r.load('shifts.ts'),k=s.SHIFTS_KEY
    const old={...s.defaultShifts(),enabled:true,anchorDate,anchorIndex};r.store.set(k,old);r.load('index.tsx')
    const text=all(r.render(settings(r.home())),'NavigationLink')[0].props.children.props.trailingNode.props.children
    const ready=anchorDate!==null&&anchorIndex!==null
    assert.equal(text,ready?'已开启 · 4班':'待设置起算日')
    const a=openRoster(r);a().props.onDisappear();assert.equal(r.store.get(k),old)
    const b=openRoster(r),start=all(b(),'Button').find(x=>x.props.title==='从今天开始循环')
    if(ready){assert(!start);continue}
    start.props.action();const list=b()
    assert.equal(rosterPreview(r,list).names[0],'白班')
    assert.equal(r.store.get(k),old);r.wake();b().props.onDisappear()
    const cfg=s.readShifts().config;assert(s.shiftsReady(cfg));assert.equal(cfg.anchorDate,'2026-12-14');assert.equal(cfg.anchorIndex,0)
  }
})

test('跨年和同日唤醒复核相同年份集合里的休班，另一个窗口更新和清理都生效，不额外联网',async()=>{
  const read=monthPager('2026-12-31T14:00:00Z'),{r}=read()
  await tick();r.finish(null);await tick()
  const marks=()=>all(r.render(read().cells.find(x=>x.props.d.year===2027&&x.props.d.month===1&&x.props.d.day===1)),'Text')
    .map(t=>t.props.children).filter(s=>s==='休'||s==='班')
  assert.deepEqual(marks(),[])
  r.pause();const record=data(2027,'元旦');r.store.set(key(2027),{data:record,at:Date.parse('2026-12-31T15:00:00Z')})
  r.setTime('2026-12-31T16:30:00Z');r.wake();assert.equal(read().title,'2027年 1月');assert.deepEqual(marks(),['休'])
  const changed=structuredClone(record);changed.days[0].isOffDay=false
  r.store.set(key(2027),{data:changed,at:Date.parse('2026-12-31T16:20:00Z')});r.wake();assert.deepEqual(marks(),['班'])
  r.store.delete(key(2027));r.wake();assert.deepEqual(marks(),[]);await tick();assert.equal(r.pending.length,0)
})

test('午夜同帧操作按最新游标决定是否跟进，点击今天早于时钟也只请求一次刷新',()=>{
  for(const action of ['select','move','swipe','today','wake']){
    const read=monthPager('2026-12-31T15:59:55Z'),first=read(),r=first.r
    let reloads=0;r.Widget.reloadAll=()=>reloads++
    const clock=[...r.timers].find(([,delay])=>delay===5500)[0]
    r.setTime('2026-12-31T16:00:00.100Z')
    if(action==='select') r.render(first.cells.find(n=>n.props.d.day===24)).props.onTapGesture()
    if(action==='move') button(first.v,'chevron.left').action()
    if(action==='swipe') first.drag.onEnded(motion(30))
    if(action==='wake') r.wake()
    if(action==='today'){button(first.v,'今天').action();read().grid.overlay.props.onAppear();read()}
    r.setTime('2026-12-31T16:00:00.500Z');clock();r.wake();const now=read()
    assert.equal(reloads,1);assert.equal(now.cells[14].props.today,'2027-01-01')
    if(action==='select'){assert.equal(now.selected.day,24);assert.equal(now.title,'2026年 12月')}
    else if(action==='move'||action==='swipe') assert.equal(now.title,'2026年 11月')
    else {assert.equal(now.title,'2027年 1月');assert.equal(now.selected.day,1)}
  }
})

test('不完整的 2026 年缓存或联网响应不能覆盖基线；其他年份不丢已知日期，允许修订休班属性',async()=>{
  const r=runtime(),h=r.load('holidays.ts'),io=h.scriptingHolidayIO
  const partial={...baseline2026,days:baseline2026.days.slice(0,1)}
  r.store.set(key(2026),{data:partial,at:10});assert.equal(h.localHoliday(2026,io).data.days.length,39)
  assert.equal(h.readHolidayCacheSummary().skipped,1)
  const complete={data:baseline2026,at:20};r.store.set(key(2026),complete)
  const result=await h.loadHoliday(2026,{...io,fetchYear:async()=>partial},true)
  assert.equal(result.status,'offline');assert.match(result.source,/缺少/);assert.equal(r.store.get(key(2026)),complete)
  assert.equal(h.holidayOn({year:2026,month:10,day:1},[result]).isOffDay,true)
  const two=data(2027,'元旦');two.days.push({...two.days[0],date:'2027-01-02'})
  r.store.set(key(2027),{at:12,data:two});const single=data(2027,'元旦')
  assert.equal((await h.loadHoliday(2027,{...io,fetchYear:async()=>single},true)).status,'offline')
  const revised=structuredClone(two);revised.days[1].isOffDay=false
  assert.equal((await h.loadHoliday(2027,{...io,fetchYear:async()=>revised},true)).status,'saved')
  assert.equal(r.store.get(key(2027)).data.days[1].isOffDay,false)
})

test('组件已联网但年度缓存写失败：提前申请刷新，存储恢复后无需等一天；下载失败仍退避',async()=>{
  const r=runtime(),set=r.Storage.set,k=key(2027),start=Date.parse('2027-01-01T04:00:00Z')
  r.setTime(new Date(start).toISOString());r.Storage.set=(name,value)=>name===k?false:set(name,value)
  r.load('widget.tsx');await tick();r.finish('元旦');await tick()
  assert.equal(r.widget().o.reloadPolicy.date.getTime(),start+15*60000);assert(!r.store.has(k))
  r.Storage.set=set;r.setTime(new Date(start+15*60000).toISOString());r.load('widget.tsx');await tick()
  assert.equal(r.pending.length,1);r.finish('元旦');await tick()
  assert(r.store.has(k));assert(all(r.widget().v,'Text').some(t=>t.props.children==='休'))
  const h=r.load('holidays.ts');let calls=0
  const io={...h.scriptingHolidayIO,fetchYear:async()=>{calls++;throw Error('offline')}}
  for(const n of [0,1,23]) await h.loadHoliday(2028,io,false,start+n*3600000)
  assert.equal(calls,1);await h.loadHoliday(2028,io,false,start+86400000);assert.equal(calls,2)
})

test('清理假日缓存显示实际年份：合并连续年份、保留断档，忽略重试键并按日期去重',()=>{
  const r=runtime()
  r.store.set(key(2027)+'.attempt',{at:20})
  r.load('index.tsx');const page=settings(r.home()),state=[],draw=()=>r.render(page,state)
  function check(expected){
    draw().props.onAppear()
    const row=button(draw(),'清理假日缓存').children
    assert.equal(row.props.trailing,expected)
    const text=all(r.render(row),'Text').find(n=>n.props.children===expected)
    assert(text);assert.equal(text.props.lineLimit,undefined);assert.equal(text.props.fixedSize.vertical,true)
    draw().props.onDisappear();draw()
  }
  function add(year,count){
    const record=data(year,'测试')
    record.days=Array.from({length:count},(_,i)=>({...record.days[0],date:new Date(Date.UTC(year,0,1+i)).toISOString().slice(0,10)}))
    r.store.set(key(year),{data:record,at:1})
    return record
  }
  check('暂无缓存')
  add(2027,34);add(2025,33);check('2025、2027 年 · 67 条')
  r.store.set(key(2026),{data:baseline2026,at:1});check('2025–2027 年 · 106 条')
  add(2021,1);add(2020,1);add(2029,1);check('2020–2021、2025–2027、2029 年 · 109 条')
  const a=add(2022,1),b=add(2023,1)
  for(const record of [a,b])record.days.push({...record.days[0],date:'2022-12-31'})
  check('2020–2023、2025–2027、2029 年 · 112 条')
})

test('年度单项读取异常与部分统计不能显示暂无缓存；真实空库仍正常',()=>{
  for(const failure of ['throw','null','invalid','empty']){
    const r=runtime(),k=key(2027),get=r.Storage.get
    if(failure!=='empty')r.store.set(k,{data:failure==='invalid'?{}:data(2027,'元旦'),at:20})
    r.Storage.get=x=>{if(x===k&&failure==='throw')throw Error('read');return x===k&&failure==='null'?null:get(x)}
    r.load('index.tsx');const page=settings(r.home()),state=[],draw=()=>r.render(page,state)
    const summary=()=>button(draw(),'清理假日缓存').children.props.trailing
    draw().props.onAppear();assert.equal(summary(),failure==='empty'?'暂无缓存':'读取失败')
    r.store.set(key(2026),{data:baseline2026,at:1});draw().props.onDisappear();draw();draw().props.onAppear()
    assert.equal(summary(),failure==='empty'?'2026 年 · 39 条':'2026 年 · 39 条 · 1项未读')
  }
})

test('组件复读空值区分暂时不可读和真实清理，前者保留已有结果、后者不回填',async()=>{
  for(const deleted of [true,false]){
    const r=runtime(),k=key(2027),get=r.Storage.get;let reads=0
    r.setTime('2027-01-01T04:00:00Z');r.store.set(k,{data:data(2027,'元旦'),at:Date.parse('2027-01-01T01:00:00Z')})
    r.Storage.get=x=>{if(x===k&&++reads===2){if(deleted)r.store.delete(k);return null}return get(x)}
    r.load('widget.tsx');await tick();assert.equal(reads,2)
    assert.equal(all(r.widget().v,'Text').some(t=>t.props.children==='休'),!deleted)
  }
})

test('首页唤醒不以旧缓存覆盖未落盘的结果；跨窗口明确清理后不再带回内存结果',async()=>{
  const r=runtime(),k=key(2027),set=r.Storage.set
  r.setTime('2027-01-01T04:00:00Z');r.store.set(k,{data:data(2027,'旧安排'),at:Date.parse('2026-12-30')})
  r.Storage.set=(name,value)=>name===k?false:set(name,value)
  r.load('index.tsx');const current=()=>settings(r.home()).props.holidays.find(x=>x.data?.year===2027)
  assert.equal(current().data.days[0].name,'旧安排');await tick();r.finish('新安排');await tick()
  r.wake();assert.equal(current().data.days[0].name,'新安排');assert.equal(current().status,'unsaved')
  r.store.delete(k);r.store.delete(k+'.attempt');r.wake();assert.equal(current(),undefined)
})

test('倒班七天预览与主页共用星期和日期格：不同宽度、四字班名、圆方底形、休班文字与圆点',()=>{
  for(const todayShape of ['circle','square'])for(const holidayStyle of ['text','dot']){
    const read=monthPager('2026-10-04T03:00:00Z',true,r=>{
      const cfg=enabledRoster(r);cfg.shifts[0].name='调度白班';cfg.shifts[1].style='transparent'
      r.store.set('calendar.shifts.v1',cfg)
      r.store.set('calendar.appearance.v2',{weekStart:2,todayShape,holidayStyle})
    })
    const {r}=read(),draw=openRoster(r)
    for(const width of [250,330,358]){
      const home=read(width),preview=rosterPreview(r,draw(),width)
      const headers=all(preview.week,'Text')
      assert.deepEqual(headers.map(n=>n.props.children),['周日','周一','周二','周三','周四','周五','周六'])
      for(const h of headers)assert.deepEqual(h.props,all(home.region,'Text').find(n=>n.props.children===h.props.children).props)
      assert(preview.names.includes('调度白班'))
      for(const [i,cell] of preview.cells.entries()){
        const original=home.cells.find(n=>n.props.d.month===10&&n.props.d.day===4+i)
        assert.equal(cell.type,original.type)
        const sample=preview.rendered[i],actual=r.render(original)
        assert(!sample.props.onTapGesture);assert(actual.props.onTapGesture)
        assert.deepEqual(sample.props.frame,actual.props.frame)
        assert.deepEqual(sample.props.children,actual.props.children)
        const g=cell.props.g
        assert.equal(g.width,width/7);assert(g.shiftCenterY-g.shiftHeight/2-g.todayCenterY-g.todayDiameter/2>=4)
      }
      assert(all(preview.rendered[0],'Text').some(t=>t.props.children===(holidayStyle==='text'?'休':'●')))
      assert(all(preview.rendered[6],'Text').some(t=>t.props.children===(holidayStyle==='text'?'班':'●')))
    }
  }
})

test('七天预览跨年使用本地假日，切换色板立即改草稿；弹窗底边随主题，关闭前后不提前保存',async()=>{
  const r=runtime(),k='calendar.shifts.v1',cfg=enabledRoster(r)
  cfg.anchorDate='2026-12-29';r.store.set(k,cfg);r.setTime('2026-12-29T04:00:00Z')
  r.load('index.tsx');const v=r.home();await tick();const count=r.pending.length
  // 首页正在浏览其他年份时，预览要能读取本地新增的年份，不能主动触发联网。
  r.store.set(key(2027),{at:Date.parse('2026-12-29T04:00:00Z'),data:data(2027,'元旦')})
  const draw=openRoster(r),first=rosterPreview(r,draw())
  assert.deepEqual(first.cells.map(n=>n.props.d.day),[29,30,31,1,2,3,4])
  assert(all(first.rendered[3],'Text').some(t=>t.props.children==='元旦'))
  assert(all(first.rendered[3],'Text').some(t=>t.props.children==='休'))
  const fill=sample=>all(sample.rendered[0],'RoundedRectangle').find(n=>n.props.position.y===48.5).props.fill
  const row=all(draw(),'ForEach')[0].props.itemBuilder(0)
  button(r.render(row.props.children.at(-1)),'chevron.down').action()
  const panel=draw().props.sheet,sheet=r.render(panel.content)
  assert.deepEqual({...sheet.props.presentationBackground},{light:'#f4f3ee',dark:'#000000'})
  assert.equal(sheet.props.background.props.fill,sheet.props.presentationBackground)
  assert.deepEqual({...sheet.props.background.props.ignoresSafeArea},{regions:'container',edges:'vertical'})
  assert.equal(sheet.props.ignoresSafeArea,undefined)
  const paints=all(sheet,vType(sheet,'ColorSwatch'));assert.equal(paints.length,38)
  r.render(paints[0]).props.action();assert.notDeepEqual(fill(rosterPreview(r,draw())),fill(first))
  panel.onChanged(false);await tick();assert.equal(r.pending.length,count);assert.equal(r.store.get(k),cfg)
  assert.equal(settings(v).props.shiftState.config.shifts[0].color,cfg.shifts[0].color)
  draw().props.onDisappear();assert.equal(r.store.get(k).shifts[0].color,paints[0].props.color)
  assert.equal(r.store.get(k).anchorDate,cfg.anchorDate)
})

test('周末标题深色纯白、浅色正文；节气、版本标记、倒班和成功提示保留主题红',()=>{
  const read=monthPager('2026-12-27T00:07:00Z'),{r,region,cells,detail,v}=read()
  const label=(node,text)=>all(node,'Text').find(n=>n.props.children===text).props
  const info=r.render(detail),accent=label(info,'27').foregroundStyle
  assert.deepEqual({...accent},{light:'#c83e2f',dark:'#ff8b79'})
  for(const name of ['周六','周日'])assert.deepEqual({...label(region,name).foregroundStyle},{light:'#172e32',dark:'#ffffff'})
  assert.notDeepEqual(label(region,'周一').foregroundStyle,accent)
  const winter=cells.find(c=>c.props.d.month===12&&c.props.d.day===22)
  assert.deepEqual(label(r.render(winter),'冬至').foregroundStyle,accent)
  assert.deepEqual(label(info,'还有 9 天').foregroundStyle,accent)
  assert.deepEqual(all(info,'Image').find(n=>n.props.systemName==='leaf').props.foregroundStyle,accent)
  const page=r.render(settings(v))
  const version=all(page,'Section').map(n=>n.props.header).flatMap(h=>all(h,'Text')).find(n=>n.props.monospacedDigit)
  assert.deepEqual(version.props.foregroundStyle,accent)
  const roster=shiftScreen(r)()
  assert.deepEqual(all(roster,'Toggle')[0].props.tint,accent)
  const toast=r.load('toast.tsx').toastContent('已同步','success')
  assert.deepEqual(all(toast,'Image')[0].props.foregroundStyle,accent)
  const w=r.load('render.ts'),cal=r.load('calendar.ts')
  for(const mode of ['week','month'])for(let weekStart=0;weekStart<7;weekStart++){
    const opts={...cal.defaultAppearance(),weekStart}
    const svg=w.renderCalendarSVG({year:2026,month:12,day:27},[],mode,opts,330,mode==='week'?140:320,[])
    for(const [scheme,xml] of [['light',w.lightSVG(svg)],['dark',svg]]){
      const headers=[...xml.matchAll(/fill="(#[0-9a-f]{6})">(周[一二三四五六日])<\/text>/g)]
      assert.equal(headers.length,7)
      for(const [,color,name] of headers)assert.equal(color,label(region,name).foregroundStyle[scheme])
      const lunar=cal.dayInfo({year:2026,month:12,day:27}).lunarLabel
      assert(xml.includes(`fill="white">${lunar}</text>`),'今日农历不跟随周末标题变成深色')
    }
  }
})

test('设置页八个图标明暗均不重色，重新创建时随机分配，刷新和同步时稳定',async()=>{
  const r=runtime();r.load('index.tsx');const page=settings(r.home()),state=[],draw=()=>r.render(page,state)
  function colors(list){
    const labels=[all(list,'Picker')[0].props.label,...all(list,vType(list,'CompactIconLabel')),...all(list,vType(list,'SettingIconRow'))]
    assert.equal(labels.length,8)
    return labels.map(n=>{
      const icon=r.render(n),box=all(icon,'ZStack')[0]
      return {fg:all(icon,'Image')[0].props.foregroundStyle,bg:box.props.background.props.fill}
    })
  }
  function luminance(hex){
    const rgb=hex.slice(1).match(/../g).map(s=>parseInt(s,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4)
    return rgb[0]*.2126+rgb[1]*.7152+rgb[2]*.0722+.05
  }
  vm.runInContext('Math.random=()=>0',r.env)
  const first=colors(draw())
  for(const scheme of ['light','dark']){
    for(const key of ['fg','bg'])assert.equal(new Set(first.map(c=>c[key][scheme])).size,8)
    for(const {fg,bg} of first){
      const ratio=luminance(fg[scheme])/luminance(bg[scheme]);assert(Math.max(ratio,1/ratio)>=4.5,fg[scheme])
    }
  }
  vm.runInContext('Math.random=()=>0.999',r.env)
  draw().props.onAppear();assert.deepEqual(colors(draw()),first)
  button(draw(),'立即刷新桌面小组件').action();assert.deepEqual(colors(draw()),first)
  await tick();r.finish(null);await tick();button(draw(),'立即同步假日数据').action();await tick()
  assert.deepEqual(colors(draw()),first);r.finish('已同步');await tick();assert.deepEqual(colors(draw()),first)
  const next=colors(r.render(page,[]));assert.notDeepEqual(next,first)
  assert.deepEqual(next.map(c=>JSON.stringify(c)).sort(),first.map(c=>JSON.stringify(c)).sort())
})

test('小号大日期和星期逐项对照 App 今日详情；中大号节气明暗色与首页一致',async()=>{
  const time='2026-12-20T04:00:00Z'
  const {r,cells,detail}=monthPager(time)(),info=r.render(detail)
  const color=(node,text)=>all(node,'Text').find(n=>n.props.children===text).props.foregroundStyle
  const small=runtime();small.setTime(time);small.load('widget.tsx');await tick()
  const card=small.widget().v
  assertWidgetPaper(card)
  for(const text of ['20','星期日'])assert.deepEqual({...color(card,text)},{...color(info,text)})
  const term=cells.find(c=>c.props.d.month===12&&c.props.d.day===22)
  const expected=color(r.render(term),'冬至')
  const w=r.load('render.ts'),cal=r.load('calendar.ts')
  for(const mode of ['week','month'])for(let weekStart=0;weekStart<7;weekStart++){
    const opts={...cal.defaultAppearance(),weekStart}
    const svg=w.renderCalendarSVG({year:2026,month:12,day:20},[],mode,opts,330,mode==='week'?140:320,[])
    for(const [scheme,xml] of [['light',w.lightSVG(svg)],['dark',svg]]){
      assert.equal(xml.match(/fill="(#[0-9a-f]{6})">冬至<\/text>/)?.[1],expected[scheme])
    }
  }
})

test('倒班显示沿用外层随机时钟方块，切换开关不换色，七天预览周末深色纯白',()=>{
  const r=runtime();r.setTime('2026-12-27T04:00:00Z');r.load('index.tsx')
  const page=settings(r.home()),link=all(r.render(page),'NavigationLink')[0]
  const outer=all(r.render(link.props.children),'ZStack')[0]
  const hooks=[],mode=[],draw=()=>r.render(r.render(r.render(link.props.destination,hooks)),mode)
  draw().props.onAppear()
  for(const enabled of [false,true,false]){
    const list=draw(),toggle=all(list,'Toggle')[0]
    assert.equal(toggle.props.value,enabled);assert.equal(toggle.props.systemImage,undefined)
    assert.equal(all(toggle,'Text')[0].props.children,'倒班显示')
    const icon=all(toggle,'ZStack')[0]
    assert.deepEqual(icon,outer);assert.deepEqual({...icon.props.frame},{width:32,height:32})
    assert.equal(icon.props.background.props.cornerRadius,10)
    assert.equal(all(icon,'Image')[0].props.systemName,'clock.arrow.circlepath')
    if(enabled){
      const {week}=rosterPreview(r,list)
      for(const name of ['周六','周日']){
        const style=all(week,'Text').find(n=>n.props.children===name).props.foregroundStyle
        assert.deepEqual({...style},{light:'#172e32',dark:'#ffffff'})
      }
    }
    toggle.props.onChanged(!enabled)
  }
})

test('小号组件周末星期在深色下纯白，工作日和大日期不改色',async()=>{
  for(const [date,day] of [[25,'五'],[26,'六'],[27,'日']]){
    const r=runtime();r.setTime(`2026-12-${date}T04:00:00Z`);r.load('widget.tsx');await tick()
    const text=all(r.widget().v,'Text'),color=t=>text.find(n=>n.props.children===t).props.foregroundStyle
    assert.deepEqual({...color(`星期${day}`)},{light:'#172e32',dark:date===25?'#f5f5f5':'#ffffff'})
    assert.deepEqual({...color(String(date))},{light:'#c83e2f',dark:'#ff8b79'})
  }
})
