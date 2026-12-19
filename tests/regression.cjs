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
    hooks, idx, nav, widget, active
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
          active = cb
        },
        removeListener: () => {
          active = null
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
    wake: () => active('active'),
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
test('六种小组件等待假日请求跨月后使用新日期、班次和下一次刷新时间', async () => {
  for (const family of ['systemSmall', 'systemMedium', 'systemLarge', 'accessoryInline',
      'accessoryRectangular', 'accessoryCircular'
    ]) {
    const r = runtime();
    r.setTime('2027-01-31T15:59:59Z');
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
    assert(r.pending.length);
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
        assert.match(code, /data-date="2027-02-01"[^]*?白班/);
        assert(!code.includes('stroke-width="0.6"'))
      }
      assert.equal(all(v, 'Text').find(x => x.props.foregroundStyle === '#ffffff').props.children, '1')
    } else {
      assert.match(JSON.stringify(v), /2027年2月|2月1日|2\/1/);
      assert.match(JSON.stringify(v), /白班/)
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
function monthPager(time, animated = true, native = false) {
  const r = runtime()
  r.api.LazyHStack = native ? 'LazyHStack' : undefined
  if (animated) {
    r.env.Animation = { easeOut: seconds => ({ seconds }) }
    r.env.Transition = { pushFrom: edge => ({ edge }), opacity: () => ({ fade: true }) }
  }
  r.setTime(time)
  r.load('index.tsx')
  function read(width = 350) {
    const v = r.home()
    const drag = all(v, native ? 'HStack' : 'VStack').find(n => n.props.onDragGesture).props.onDragGesture
    const readers = all(v, 'GeometryReader')
    assert.equal(readers.length, 1)
    const grid = readers[0].props.children({ size: { width, height: 356 } }).props
    assert.equal(grid.clipped, true)
    assert.equal(grid.frame.height, 356)
    const scroll = native ? grid.children.props : null
    const pages = native ? scroll.children.props.children : [grid.children]
    const position = scroll?.scrollPosition
    const current = native ? pages.find(node => node.props.key === position.value) : grid.children
    const page = current.props
    const cells = all(current, vType(current, 'DayCell'))
    const detail = all(v, 'ZStack').find(n => all(n, vType(v, 'DateDetail')).length).props
    assert.equal(cells.length, 42)
    assert.equal(all(grid.children, 'Text').length, 0) // 星期标题不在动画层
    const { selected } = all(v, vType(v, 'DateDetail'))[0].props
    const { year, month: m } = cells[14].props.d
    assert.equal(month(v), `${year}年 ${m}月`)
    assert.equal(page.key, `${year}-${native ? String(m).padStart(2, '0') : m}`)
    return { v, drag, cells, selected, pages, scroll, position, title: month(v), turn: grid.animation?.value,
      fade: detail.animation?.value, detailTransition: detail.children.props.transition, r,
      seconds: grid.animation?.animation.seconds, edge: (scroll || page).transition?.edge }
  }
  return read
}
const motion = (width, height = 0) => ({ translation: { width, height }, predictedEndTranslation: { width } })

test('首页滑动按方向推入整月，跨年、连续及反向手势不丢月，点选不翻页', () => {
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
  button(read().v, 'arrow.uturn.backward').action()
  assert.equal(read().title, start.title)
  assert.equal(read().turn, 6)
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

test('箭头与滑动共用动画，跨月回今天只翻一次，同月回今天淡化详情', () => {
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
  const now = read()
  assert.equal(now.title, first.title)
  assert.equal(now.edge, 'trailing')
  assert.equal(now.turn, 5)
  assert.equal(now.fade, 0)
  const other = now.cells[10].props
  other.onSelect(other.d)
  assert.equal(read().turn, 5)
  assert.equal(read().fade, 0)
  click(read().v, 'arrow.uturn.backward')
  const restored = read()
  assert.equal(restored.title, first.title)
  assert.deepEqual(restored.selected, first.selected)
  assert.equal(restored.fade, 1)
  assert.equal(restored.detailTransition.fade, true)
  assert.equal(restored.turn, 6)
  click(restored.v, 'chevron.right')
  all(read().v, 'VStack').find(n => n.props.onTapGesture).props.onTapGesture()
  assert.equal(read().edge, 'leading')
  assert.equal(read().title, first.title)
  assert.equal(read().turn, 8)
  assert.equal(read().fade, 1)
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

function maintainPages(r) {
  const event = [...r.timers].find(([,delay]) => delay === 280)
  assert(event)
  r.timers.delete(event[0])
  event[0]()
}

test('原生横向分页：整页对齐、撤回与反向、连续跨年时标题同步，不触发二次推入', () => {
  const read = monthPager('2026-12-19T00:00:00Z', true, true)
  const first = read()
  assert.equal(first.scroll.axes, 'horizontal')
  assert.equal(first.scroll.scrollTargetBehavior, 'paging')
  assert.equal(first.scroll.scrollIndicator, 'hidden')
  assert.equal(first.position.anchor, 'center')
  assert.equal(first.scroll.children.type, 'LazyHStack')
  assert.equal(first.scroll.children.props.spacing, 0)
  assert.equal(first.scroll.children.props.scrollTargetLayout, true)
  assert.equal(all(first.v, 'VStack').filter(n => n.props.onDragGesture).length, 0)
  assert.deepEqual([...first.pages].map(n => n.props.key), ['2026-10','2026-11','2026-12','2027-01','2027-02'])
  for (const n of first.pages) {
    assert.equal(n.props.frame.width, first.scroll.frame.width)
    assert.equal(n.props.frame.height, 356)
    assert.equal(all(n, vType(n, 'DayCell')).length, 42)
  }
  for (const invalid of [null, 202701, '2026-12', '2027-07']) first.position.onChanged(invalid)
  assert.equal(read().title, first.title)
  first.position.onChanged('2027-01')
  const jan = read()
  assert.equal(jan.title, '2027年 1月')
  assert.equal(jan.scroll.key, first.scroll.key)
  assert.equal(jan.turn, 0)
  const timer = [...jan.r.timers].find(([,ms]) => ms === 280)[0]
  jan.position.onChanged('2026-12')
  const cancelled = read()
  assert(!jan.r.timers.has(timer))
  timer() // 已进入回调队列的旧任务也不能把窗口移走
  assert.equal(read().position.value, '2026-12')
  cancelled.position.onChanged('2027-01')
  cancelled.position.onChanged('2027-02')
  const feb = read()
  assert.equal(feb.title, '2027年 2月')
  assert.equal(feb.turn, 0)
  assert.equal(feb.scroll.key, first.scroll.key)
  maintainPages(feb.r)
  const kept = read()
  assert.equal(kept.position.value, '2027-02')
  assert.equal(kept.pages[2], feb.pages[4])
  first.position.onChanged('2026-12')
  assert.equal(read().position.value, '2027-02')
  kept.position.onChanged('2027-01')
  assert.equal(read().title, '2027年 1月')
  assert.deepEqual(read().selected, first.selected)
})

test('原生页复用、星期栏翻页、按钮中断、远距回今天和同月选中淡化', () => {
  const read = monthPager('2026-06-15T00:00:00Z', true, true)
  read() // 消化首次本地假日状态
  const first = read()
  first.drag.onEnded(motion(-110))
  const july = read()
  assert.equal(july.title, '2026年 7月')
  assert.equal(july.edge, 'trailing')
  assert.equal(july.turn, 1)
  assert.equal(first.pages[3], july.pages[3])
  button(july.v, 'chevron.right').action()
  july.position.onChanged('2026-06')
  assert.equal(read().position.value, '2026-08')
  button(read().v, 'chevron.left').action()
  const back = read()
  assert.equal(back.position.value, '2026-07')
  assert.equal(back.edge, 'leading')
  assert.equal(back.turn, 3)
  for (let i = 0; i < 10; i++) {
    const v = read()
    v.position.onChanged(v.pages.at(-1).props.key)
    const end = read()
    maintainPages(end.r)
    const centered = read()
    assert.equal(centered.pages.length, 5)
    assert.equal(centered.pages[2].props.key, end.position.value)
    assert.equal(centered.scroll.key, first.scroll.key)
  }
  const far = read()
  button(far.v, 'arrow.uturn.backward').action()
  far.position.onChanged(far.pages[0].props.key)
  const today = read()
  assert.equal(today.turn, far.turn + 1)
  assert.notEqual(today.scroll.key, far.scroll.key)
  assert.equal(today.title, first.title)
  assert.deepEqual(today.selected, first.selected)
  today.r.render(today.cells[13]).props.onTapGesture()
  const picked = read()
  assert.notEqual(picked.pages[2], today.pages[2])
  assert.equal(picked.cells[13].props.selected, '2026-06-14')
  button(picked.v, 'arrow.uturn.backward').action()
  assert.equal(read().fade, 1)
  assert.deepEqual(read().selected, first.selected)
  assert.equal(read(315).cells[7].props.g.width, 45)
})

test('原生分页的年份边界没有空白页，页外月份不会触发额外假日请求', async () => {
  for (const [time, outside, arrow] of [['1901-01-15', '1900-12', 'chevron.left'], ['2099-12-15', '2100-01', 'chevron.right']]) {
    const read = monthPager(time + 'T00:00:00Z', true, true)
    const first = read()
    assert.equal(first.pages.length, 3)
    first.position.onChanged(outside)
    button(first.v, arrow).action()
    assert.equal(read().title, first.title)
    assert.equal(read().turn, 0)
    for (const n of first.pages) for (const cell of all(n, vType(n, 'DayCell'))) first.r.render(cell)
    await tick()
    assert.deepEqual(first.r.pending.map(p => p.year), [Number(time.slice(0, 4))])
  }
})

test('原生页仅更新本页休班标记，跨年邻月格、今日选择和清理后仍同步', async () => {
  const read = monthPager('2026-12-19T00:00:00Z', true, true)
  const { r } = read()
  const before = read()
  const jan1 = n => all(n, vType(n, 'DayCell')).find(({props: {d}}) => d.year === 2027 && d.month === 1 && d.day === 1)
  const mark = n => all(r.render(jan1(n)), 'Text').some(t => t.props.children === '休')
  assert.equal(mark(before.pages[2]), false)
  await tick()
  r.finish('元旦')
  await tick()
  const after = read()
  assert(mark(after.pages[2]) && mark(after.pages[3]))
  assert.equal(before.pages[4], after.pages[4])
  after.cells[15].props.onSelect(after.cells[15].props.d)
  const selected = read()
  assert.notEqual(after.pages[2], selected.pages[2])
  assert.equal(after.pages[4], selected.pages[4])
  settings(selected.v).props.onClearHolidays()
  const cleared = read()
  assert.equal(mark(cleared.pages[2]), false)
  assert.equal(mark(cleared.pages[3]), false)
  assert.equal(cleared.pages[4], selected.pages[4])
})
