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
    // 默认验证兼容轨道；原生分页用例显式注入 TabView。
    TabView: undefined,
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
    gradient: () => ({}),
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
          json: async () => data(year, name)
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

function all(v, type) {
  return !v ? [] : Array.isArray(v) ? v.flatMap(c => all(c, type)) : v.props ? [...(v.type === type ? [v] : []),
    ...all(v.props.children, type)
  ] : []
}
const button = (v, text) => all(v, 'Button').find(b => JSON.stringify(b.props).includes(text)).props
const settings = v => all(v, 'ScrollView')[0].props.toolbar.topBarTrailing.props.destination
const status = v => ({
  systemGreen: 'success',
  systemRed: 'error',
  systemOrange: 'warning',
  systemBlue: 'info'
})[all(v.props.toast.content, 'Image')[0].props.foregroundStyle]
const month = v => all(v, 'Text').map(t => t.props.children).find(t => typeof t === 'string' && /^\d{4}年 \d+月$/
  .test(t))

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
    assert.match(JSON.stringify(v), /2027年1月1日/)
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
      const svg = all(v, 'SVG')[0].props.code;
      for (const code of [svg.light, svg.dark]) {
        assert.match(code, /2027年2月/);
        assert.match(code, /data-date="2027-02-01"[^]*?外勤/)
        assert.match(code, /<rect data-role="today"/)
        assert(code.indexOf('周日') < code.indexOf('周一'))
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
    const drag = region.props.onDragGesture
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
    if (grid.children.type === 'TabView') {
      assert.equal(drag, undefined)
      assert.equal(track.tabViewStyle, 'page')
      assert.equal(track.frame.width, width)
      assert.equal(grid.frame.alignment, 'top')
      assert(track.frame.height > grid.frame.height)
      const header = all(region, 'HStack')[0].props
      assert.equal(header.onDragGesture.onChanged, undefined)
      const tabs = track.children.map(tab => tab.props)
      assert.equal(new Set(tabs.map(tab => tab.tag)).size, tabs.length)
      for (const tab of tabs) {
        assert.equal(tab.key, tab.tag)
        assert.equal(tab.frame.alignment, 'top')
        assert.equal(tab.children.props.frame.height, 356)
        const rows = all(tab.children, 'HStack')
        assert.equal(rows.length, 6)
        for (const row of rows) assert.equal(row.props.children.length, 7)
        assert.equal(tab.children.props.key, `${Math.floor(tab.tag/12)}-${tab.tag%12+1}`)
      }
      const visible = tabs.find(tab => tab.tag === track.tabIndex)
      assert(visible)
      const cells = all(visible.children, vType(visible.children, 'DayCell'))
      assert.equal(cells.length,42)
      return { v, r, pager, region, header, grid, track, tabs, visible, cells, title: month(v),
        selected: all(v, vType(v, 'DateDetail'))[0].props.selected }
    }
    let current, preview, slots = []
    if (track.offset) {
      slots = track.children.props.children.map(v => ({ ...v.props,
        offset: { x: v.props.offset.x + track.offset.x, y: 0 }, position: Math.round(v.props.offset.x / width) }))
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
    assert.equal(r.animations.length, 0)
    stage.grid.overlay.props.onAppear()
    stage.grid.overlay.props.onAppear()
    assert.equal(r.animations.length, 1)
    const travel = read()
    const incoming = travel.slots.find(s => s.position === stage.pager.preview.index)
    assert.equal(incoming.offset.x, 0)
    assert.equal(travel.title, stage.title)
    const action = r.animations.shift()
    assert.equal(action.criteria, 'logicallyComplete')
    assert.equal(action.curve.seconds, .2)
    action.finish()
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
  assert.equal(typeof next.drag.onChanged, 'function')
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
  button(read().v, 'arrow.uturn.backward').action()
  await read.finishReturn()
  assert.equal(read().title, start.title)
  assert.equal(read().turn, 5)
  assert.equal(read().edge, 'leading')
  assert.deepEqual(read().selected, start.selected)
})

test('短滑、纵向滚动和年份边界不翻页；缺少动画接口时仍可滑动', () => {
  for (const [time, dx] of [['1901-01-15T00:00:00Z', 100], ['2099-12-15T00:00:00Z', -100]]) {
    const read = monthPager(time)
    const first = read()
    for (const d of [motion(-dx, 120), motion(-Math.sign(dx) * 49), motion(dx)]) {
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
  click(past.v, 'arrow.uturn.backward')
  await read.finishReturn()
  const now = read()
  assert.equal(now.title, first.title)
  assert.equal(now.edge, 'trailing')
  assert.equal(now.turn, 4)
  assert.equal(now.pager.preview, null)
  const other = now.cells[10].props
  other.onSelect(other.d)
  assert.equal(read().turn, 4)
  assert.equal(read().pager.preview, null)
  click(read().v, 'arrow.uturn.backward')
  const restored = read()
  assert.equal(restored.title, first.title)
  assert.deepEqual(restored.selected, first.selected)
  assert.equal(restored.detail.type, first.detail.type)
  assert.equal(restored.detail.props.transition, undefined)
  assert.equal(restored.detail.props.key, undefined)
  assert.equal(restored.turn, 5)
  click(restored.v, 'chevron.right')
  all(read().v, 'VStack').find(n => n.props.onTapGesture).props.onTapGesture()
  await read.finishReturn()
  assert.equal(read().edge, 'leading')
  assert.equal(read().title, first.title)
  assert.equal(read().turn, 6)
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
    button(read().v, 'arrow.uturn.backward').action()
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
  button(read().v, 'arrow.uturn.backward').action()
  await read.finishReturn()
  assert.equal(read().title, start.title)
  assert.deepEqual(read().selected, start.selected)
})

test('切月撤回、快速反向、远距回今天和同月消除选择不依赖横向滚动位置', async () => {
  const read = monthPager('2026-06-15T00:00:00Z')
  const first = read()
  first.drag.onEnded(motion(-20))
  assert.equal(read().turn, 0)
  first.drag.onEnded(motion(-130))
  first.drag.onEnded(motion(130))
  assert.equal(read().title, first.title)
  assert.equal(read().turn, 2)
  for (let i = 0; i < 20; i++) first.drag.onEnded(motion(-110))
  const far = read()
  assert.equal(far.title, '2028年 2月')
  button(far.v, 'arrow.uturn.backward').action()
  await read.finishReturn()
  const now = read()
  assert.equal(now.turn, far.turn) // 原生动画已完成，提交不再触发第二段
  assert.equal(now.title, first.title)
  assert.deepEqual(now.selected, first.selected)
  now.r.render(now.cells[13]).props.onTapGesture()
  assert.equal(read().cells[13].props.selected, '2026-06-14')
  button(read().v, 'arrow.uturn.backward').action()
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

test('跟手位移等于拖动距离，跨年交接只移动剩余距离，真实月份和选中日不提前改变', () => {
  const read = monthPager('2026-12-19T00:43:00Z')
  read() // 首次读取本地休班
  const first = read()
  const drag = first.drag
  assert.equal(first.current.offset.x, 0)
  for (const x of [-14, -38, -90, -165, -220]) {
    drag.onChanged(motion(x))
    const hit = read()
    assert.equal(hit.title, first.title)
    assert.equal(hit.turn, 0)
    assert.equal(hit.current.children, first.current.children)
    assert.equal(hit.current.offset.x, x)
    assert.equal(hit.preview.offset.x, x + 350)
    assert.equal(hit.preview.children.props.key, '2027-1')
    assert.equal(all(hit.preview.children, vType(hit.preview.children, 'DayCell')).length, 42)
    assert.deepEqual(hit.selected, first.selected)
  }
  const before = read()
  drag.onEnded(motion(-220))
  const after = read()
  assert.equal(after.turn, 1)
  assert.equal(after.track.transition, undefined)
  assert.equal(after.current.key, before.preview.key)
  assert.equal(after.preview.key, before.current.key)
  assert.equal(after.current.children, before.preview.children)
  assert.equal(after.current.offset.x, 0)
  assert.equal(after.preview.offset.x, -350)
  assert.equal(before.current.offset.x - after.preview.offset.x, 130)
  assert.equal(after.title, '2027年 1月')
  assert(after.seconds < first.seconds && after.seconds >= 0.10)
  after.drag.onChanged(motion(40))
  assert.equal(read().preview.offset.x, -310)
  after.drag.onEnded(motion(40))
  assert.equal(read().current.offset.x, 0)
  assert.equal(read().seconds, 0.15)
  assert.equal(read().title, after.title)
})

test('拖动中途反向和回拉都不留空隙，来回拖动复用日期格，甩动仅提交一个月', () => {
  const read = monthPager('2026-06-15T00:00:00Z')
  read()
  const { drag } = read()
  drag.onChanged(motion(-75))
  const next = read().preview.children
  drag.onChanged(motion(80))
  assert.equal(read().preview.children.props.key, '2026-5')
  assert.equal(read().preview.offset.x, -270)
  drag.onChanged(motion(-80))
  assert.equal(read().preview.children, next)
  drag.onEnded({ translation: {width: -80, height: 1}, predictedEndTranslation: {width: 85} })
  assert.equal(read().title, '2026年 6月')
  assert.equal(read().current.offset.x, 0)
  drag.onChanged(motion(600))
  assert.equal(read().current.offset.x, 350)
  assert.equal(read().preview.offset.x, 0)
  drag.onChanged(motion(30))
  drag.onEnded({ translation: {width: 30, height: 1}, predictedEndTranslation: {width: 140} })
  assert.equal(read().title, '2026年 5月')
  assert.equal(read().current.offset.x, 0)
  button(read().v, 'chevron.right').action()
  assert.equal(read().title, '2026年 6月')
  assert.equal(read().seconds, 0.2)
})

test('纵向滑动、年份边界、离开、后台与旧宿主均不留下半页', () => {
  for (const [time, dx] of [['1901-01-15', 120], ['2099-12-15', -120]]) {
    const read = monthPager(time + 'T00:00:00Z')
    const first = read()
    first.drag.onChanged(motion(dx))
    assert.equal(read().current.offset.x, 0)
    assert.equal(read().slots.find(s => s.position === -Math.sign(dx)).children, null)
    first.drag.onChanged(motion(-dx, 160))
    assert.equal(read().current.offset.x, 0)
    first.drag.onChanged(motion(-dx))
    assert.equal(read().current.offset.x, -dx)
    first.r.pause()
    assert.equal(read().current.offset.x, 0)
    first.r.wake()
    first.drag.onChanged(motion(-dx))
    first.region.props.onDisappear()
    assert.equal(read().current.offset.x, 0)
    assert.equal(read().title, first.title)
  }
  const legacy = monthPager('2026-06-15T00:00:00Z', false)
  legacy().drag.onChanged(motion(-120))
  assert.equal(legacy().current.offset.x, 0)
  legacy().drag.onEnded(motion(-120))
  assert.equal(legacy().title, '2026年 7月')
})

test('只重绘位移组件即可连续拖动：不重测宽、不创建新月份、不改变日期或假日状态', async () => {
  const read = monthPager('2026-12-19T00:43:00Z', true, r => {
    r.store.set('calendar.shifts.v1', { ...r.load('shifts.ts').defaultShifts(), enabled: true,
      anchorDate: '2026-12-19', anchorIndex: 0, cycleRule: 'list-daily-v1' })
  })
  read()
  const { r, rail, drag, slots, selected } = read()
  await tick()
  const n = r.pending.length, timers = r.timers.size, state = []
  assert.equal(slots.filter(s => s.children).length, 3)
  assert.equal(all(rail.props.children, vType(rail.props.children, 'DayCell')).length, 126)
  const children = rail.props.children
  for (const x of [-14, -31, -53, -78, -99, -117, -133, -153, -109, -50, 15, 23, 38]) {
    drag.onChanged(motion(x))
    const grid = r.render(rail, state)
    assert.equal(grid.props.children.props.children, children)
    assert.equal(grid.props.children.props.offset.x, x)
    assert.equal(grid.props.animation.value, 0)
    assert.equal(all(grid, 'GeometryReader').length, 0)
  }
  assert.equal(r.pending.length, n)
  assert.equal(r.timers.size, timers)
  drag.onEnded(motion(38))
  assert.deepEqual(read().selected, selected)
  assert.equal(read().current.offset.x, 0)
})

test('录屏操作顺序：连滑三月再反向点五次箭头和今天，整条轨道只变一个偏移，交接不重叠', async () => {
  const read = monthPager('2026-12-19T00:43:00Z')
  read()
  const frames = ['2027年 1月', '2027年 2月', '2027年 3月', '2027年 2月', '2027年 1月',
    '2026年 12月', '2026年 11月', '2026年 10月', '2026年 12月']
  for (const [i, title] of frames.entries()) {
    const start = read()
    if (i < 3) start.drag.onChanged(motion(-40))
    const before = read()
    if (i < 3) start.drag.onEnded(motion(-95))
    else button(start.v, i === 8 ? 'arrow.uturn.backward' : 'chevron.left').action()
    if (i === 8) await read.finishReturn()
    const end = read()
    assert.equal(end.title, title)
    assert.equal(end.turn, start.turn + (i === 8 ? 0 : 1))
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
    button(before.v, 'arrow.uturn.backward').action()
    const stage = await read.finishReturn()
    const incoming = stage.slots.find(s => s.position === stage.pager.preview.index)
    assert.equal(stage.turn, before.turn)
    assert.equal(stage.title, before.title)
    assert.deepEqual(stage.selected, before.selected)
    assert.equal(stage.current.offset.x, 0)
    assert.equal(incoming.offset.x, -Math.sign(step) * 350)
    assert.equal(incoming.children.props.key, '2026-12')
    assert.equal(incoming.children.props.background.light, '#ffffff')
    assert.equal(incoming.children.props.background.dark, '#1c1c1e')
    const end = read()
    assert.equal(end.current.children, incoming.children)
    assert.equal(stage.current.children, before.current.children)
    assert.equal(end.current.offset.x, 0)
    assert.equal(end.turn, before.turn)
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
    button(far.v, 'arrow.uturn.backward').action()
    const stage = read()
    const commit = stage.pager.commitPreview
    if (action === 'repeat') {
      button(far.v, 'arrow.uturn.backward').action()
      assert.equal(read().pager.commitPreview, commit)
      await read.finishReturn()
    }
    if (action === 'arrow') button(stage.v, 'chevron.right').action()
    if (action === 'drag') stage.drag.onChanged(motion(37))
    if (action === 'select') stage.cells[15].props.onSelect(stage.cells[15].props.d)
    const stable = read()
    assert(!stable.r.timers.has(commit))
    commit()
    assert.equal(read().turn, stable.turn)
    assert.equal(read().title, action === 'repeat' ? first.title : action === 'arrow' ? '2027年 3月' : far.title)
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
  assert.equal(all(draw(), 'Picker').length, 0)
  assert.equal(all(draw(), 'Button').length, 1)
  draw().props.onDisappear()
  assert.equal(r.store.get(s.SHIFTS_KEY), saved)
  draw().props.onAppear()
  r.Storage.get = get
  button(draw(), '重试读取').action()
  const list = draw()
  all(list, 'Picker')[0].props.onChanged(0)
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
    assert.equal(all(list, 'Picker').length, ['cancel', 'dialog-error'].includes(action) ? 0 : 1)
    if (action === 'replace' || action === 'changed') all(list, 'Picker')[0].props.onChanged(1)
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
  pick[2].props.onChanged('square')
  r.Storage.set = save
  pick[1].props.onChanged('dot')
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
    button(far.v,'arrow.uturn.backward').action()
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
    r.animations.shift().finish(); await tick()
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
    before.drag.onChanged(motion(dx*40))
    const moving = read()
    for (const old of before.slots) assert.equal(moving.slots.find(s=>s.key===old.key).children,old.children)
    before.drag.onEnded(motion(dx*120))
    const end = read()
    assert.equal(end.current.children,expected.children)
    assert.equal(end.current.offset.x,0)
  }
  for (const hide of ['background','disappear']) {
    const start=read()
    start.drag.onChanged(motion(-110))
    if (hide==='background') {start.r.pause();start.r.wake()}
    else { start.region.props.onDisappear(); start.region.props.onAppear() }
    start.drag.onEnded(motion(-110))
    assert.equal(read().title,start.title)
    assert.equal(read().current.offset.x,0)
    read().drag.onEnded(motion(-110))
    assert.equal(read().turn,start.turn+2) // 一次回正、一次翻月
  }
})

test('返回途中新的导航不会被旧动画完成回调抢走，缺失挂载通知时仍可返回', async () => {
  for (const action of ['arrow','guard','legacy']) {
    const read = monthPager('2026-12-19T04:00:00Z')
    const start=read()
    button(start.v,'chevron.left').action()
    button(read().v,'arrow.uturn.backward').action()
    const stage=read(),r=stage.r
    if(action==='arrow') {
      stage.grid.overlay.props.onAppear()
      button(stage.v,'chevron.left').action();read()
      r.animations.shift().finish();await tick()
      assert.equal(read().title,'2026年 10月')
    } else {
      if(action==='legacy') {delete r.env.withAnimation;stage.grid.overlay.props.onAppear();read()}
      assert.equal(r.timers.get(stage.pager.commitPreview),action==='legacy'?210:900)
      stage.pager.commitPreview()
      assert.equal(read().title,start.title)
    }
  }
})

test('新的拖动开始后，旧起点迟到的结束事件既不翻页也不打断当前位移', () => {
  const read = monthPager('2026-12-19T04:00:00Z')
  const a = read(), old = { ...motion(-90), startLocation: {x: 288, y: 120} }
  a.drag.onChanged(old)
  a.r.pause(); a.r.wake()
  const b = read(), next = { ...motion(80), startLocation: {x: 50, y: 96} }
  b.drag.onChanged(next)
  a.drag.onEnded(old)
  assert.equal(read().title, a.title)
  assert.equal(read().current.offset.x, 80)
  b.drag.onEnded(next)
  assert.equal(read().title, '2026年 11月')
})

function nativePager(time = '2026-12-19T00:00:00Z') {
  return monthPager(time, true, r => {
    r.api.TabView = 'TabView'
    r.api.useObservable = () => ({
      get value() { assert.fail('原生日期区不订阅逐帧位移') },
      setValue() { assert.fail('原生日期区不应写入手指位置') }
    })
    r.store.set('calendar.shifts.v1', { ...r.load('shifts.ts').defaultShifts(), enabled:true,
      anchorDate:'2026-12-19', anchorIndex:0, cycleRule:'list-daily-v1' })
  })
}

test('原生日期区只接收分页结果，连续跨年与反向复用已准备的整页，不重复播放动画', () => {
  const read=nativePager(), first=read()
  first.visible.onAppear()
  for(const [step,title] of [[1,'2027年 1月'],[1,'2027年 2月'],[1,'2027年 3月'],[1,'2027年 4月'],[-1,'2027年 3月'],[-1,'2027年 2月'],[-1,'2027年 1月'],[-1,'2026年 12月']]) {
    const before=read(), tag=before.track.tabIndex+step
    const prepared=before.tabs.find(tab=>tab.tag===tag)
    assert(prepared)
    before.track.onTabIndexChanged(tag)
    const after=read()
    assert.equal(after.title,title)
    assert.equal(after.track.tabIndex,tag)
    assert.equal(after.track.animation.value,first.track.animation.value)
    assert.equal(after.visible.children,prepared.children)
    assert.deepEqual(after.selected,first.selected)
    assert.equal(after.r.animations.length,0)
    for (const cell of after.cells) assert.equal(all(after.r.render(cell),'Text').length>=3,true)
    before.track.onTabIndexChanged(tag-step)
    assert.equal(read().title,title)
  }
  const active = read()
  active.r.render(active.cells[10]).props.onTapGesture()
  assert.deepEqual(read().selected,active.cells[10].props.d)
  const offscreen = active.tabs[0].children
  active.r.render(all(offscreen,vType(offscreen,'DayCell'))[15]).props.onTapGesture()
  assert.deepEqual(read().selected,active.cells[10].props.d)
})

test('原生分页的星期栏、箭头、回今天的单次动画及日期标记不干扰分页', async () => {
  const read=nativePager('2026-10-10T02:00:00Z'), first=read()
  first.visible.onAppear()
  first.header.onDragGesture.onEnded(motion(-110))
  assert.equal(read().title,'2026年 11月')
  button(read().v,'chevron.right').action()
  assert.equal(read().title,'2026年 12月')
  assert.equal(read().track.animation.value,2)
  for (let i=0;i<2;i++) {const p=read();p.track.onTabIndexChanged(p.track.tabIndex+1)}
  const far=read()
  assert.equal(far.title,'2027年 2月')
  far.r.render(far.cells[10]).props.onTapGesture()
  button(read().v,'arrow.uturn.backward').action()
  const stage=read()
  assert.equal(stage.track.tabIndex,far.track.tabIndex)
  stage.grid.overlay.props.onAppear()
  const trip=read()
  assert.equal(trip.track.tabIndex,first.track.tabIndex)
  assert.equal(trip.title,far.title)
  assert(all(trip.r.render(trip.cells.find(c=>c.props.d.month===10&&c.props.d.day===10)),'Text').some(t=>t.props.children==='班'))
  trip.track.onTabIndexChanged(first.track.tabIndex)
  assert.equal(read().title,far.title)
  trip.r.animations.shift().finish(); await tick()
  const end=read()
  assert.equal(end.title,first.title)
  assert.equal(end.track.tabIndex,first.track.tabIndex)
  assert.equal(end.visible.children,trip.visible.children)
  assert.deepEqual(end.selected,first.selected)
  assert.equal(end.track.animation.value,2)
})

test('原生页不接受越界、重复、后台和页面消失后的事件，首尾月各两页', () => {
  for(const [date,side] of [['1901-01-15',-1],['2099-12-15',1]]) {
    const read=nativePager(`${date}T00:00:00Z`), a=read(277)
    assert.equal(a.tabs.length,2)
    a.visible.onAppear()
    const t=a.track.tabIndex
    for (const id of [t,t+side,t+side*2,t-side*2,null,NaN]) a.track.onTabIndexChanged(id)
    assert.equal(read().title,a.title)
    a.r.pause();a.track.onTabIndexChanged(t-side);a.r.wake()
    a.region.props.onDisappear();a.track.onTabIndexChanged(t-side);a.region.props.onAppear()
    assert.equal(read().title,a.title)
    a.track.onTabIndexChanged(t-side)
    assert.equal(read(387).track.tabIndex,t-side)
  }
})

test('原生首屏未挂载回到原轨道，保留月份、选中日、星期栏和六行网格；正常首屏不误降级', () => {
  for (const scenario of ['normal', 'missing', 'untagged']) {
    const read=monthPager('2026-12-19T00:00:00Z',true,r=>{r.api.TabView='TabView'})
    const a=read()
    if (scenario !== 'missing') a.visible.onAppear()
    if (scenario === 'untagged') a.track.onTabIndexChanged(1)
    a.r.render(a.cells[15]).props.onTapGesture()
    const guard=[...a.r.timers].find(([,delay])=>delay===1500)[0]
    guard()
    const b=read()
    assert.equal(b.title,a.title)
    assert.deepEqual(b.selected,a.cells[15].props.d)
    assert.equal(b.cells.length,42)
    if (scenario === 'normal') assert.equal(b.track.tabViewStyle,'page')
    else {
      assert.equal(b.track.tabViewStyle,undefined)
      a.track.onTabIndexChanged(a.track.tabIndex+1)
      assert.equal(read().title,b.title)
      b.drag.onChanged(motion(-80)); b.drag.onEnded(motion(-110))
      assert.equal(read().title,'2027年 1月')
    }
  }
})
