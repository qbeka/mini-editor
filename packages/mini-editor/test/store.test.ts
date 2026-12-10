// A/B takes in the store: neither side may lose an edit, through flips, saves, undo and redo.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Store } from '../src/store'
import { plain } from '../src/kinds'
import { calmError, pairChars, stripLine } from '../src/overlay/diff'

/** A fake save server: records what was written, answers ping and save. */
function fakeServer() {
  const writes: { id: string; value: any }[] = []
  const fetchMock = vi.fn(async (url: any, init?: any) => {
    const u = String(url)
    const json = (body: any, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (!init || !init.method || init.method === 'GET') return json({ mini: true, ok: true, root: '/p' })
    const body = JSON.parse(init.body)
    if (u.endsWith('/save')) {
      writes.push({ id: body.id, value: body.value })
      return json({ ok: true, file: 'src/a.ts', diff: [{ line: 1, before: `tune('${body.id}', ${JSON.stringify(body.saved)})`, after: `tune('${body.id}', ${JSON.stringify(body.value)})` }] })
    }
    return json({ ok: false, error: 'not found' }, 404)
  })
  return { writes, fetchMock }
}

const v = (s: Store, id: string) => s.entries.get(id)!.value

describe('A/B takes', () => {
  let server: ReturnType<typeof fakeServer>
  beforeEach(() => {
    server = fakeServer()
    vi.stubGlobal('fetch', server.fetchMock)
  })
  afterEach(() => vi.unstubAllGlobals())

  it('each side keeps its own values (review steps)', () => {
    const s = new Store()
    s.read('carousel.count', 64)
    s.capture()
    expect(s.showing).toBe('B')
    s.set('carousel.count', 39)
    s.flip()
    expect(s.showing).toBe('A')
    expect(v(s, 'carousel.count')).toBe(64)
    s.flip()
    expect(s.showing).toBe('B')
    expect(v(s, 'carousel.count')).toBe(39)
    expect(s.take('A')).toEqual({ 'carousel.count': 64 })
    expect(s.take('B')).toEqual({ 'carousel.count': 39 })
  })

  it('save writes the side that is showing and keeps the other, marked unsaved', async () => {
    const s = new Store()
    s.read('carousel.path', [[0, 0], [1, 1]])
    s.read('carousel.count', 64)
    s.set('carousel.path', [[0, 0], [2, 2]]) // an edit both takes share
    s.capture()
    s.set('carousel.count', 39) // B only
    s.flip() // showing A
    expect(s.otherDirty()).toEqual(['carousel.path', 'carousel.count'])
    const res = await s.save()
    expect(res.every((r) => r.ok)).toBe(true)
    expect(server.writes).toEqual([{ id: 'carousel.path', value: [[0, 0], [2, 2]] }])
    // the path is in the file now, so only B's count is unsaved
    expect(s.otherDirty()).toEqual(['carousel.count'])
    expect(s.dirty()).toEqual([])
    // B is still recoverable and saves on its own
    s.flip()
    expect(v(s, 'carousel.count')).toBe(39)
    expect(s.dirty().map((e) => e.id)).toEqual(['carousel.count'])
    await s.save()
    expect(server.writes.at(-1)).toEqual({ id: 'carousel.count', value: 39 })
    // A's 64 is the literal the file held before, so A is not unsaved work
    expect(s.otherDirty()).toEqual([])
  })

  it('after a save the other side is unsaved only when it holds a value the file never had', async () => {
    const s = new Store()
    s.read('card.radius', 10)
    s.capture() // A = 10, the literal on disk
    s.set('card.radius', 16) // B
    expect(s.otherDirty()).toEqual([])
    await s.save()
    // A equals the previously saved literal: no dot
    expect(s.entries.get('card.radius')!.saved).toBe(16)
    expect(s.otherDirty()).toEqual([])
    // flip to A: it differs from disk, so the row is dirty, but B is what the file holds
    s.flip()
    expect(s.dirty().map((e) => e.id)).toEqual(['card.radius'])
    expect(s.otherDirty()).toEqual([])
    // a new value in A that was never on disk; B (16) is on disk
    s.set('card.radius', 12)
    s.flip()
    expect(s.otherDirty()).toEqual(['card.radius'])
    // B equal to what is now on disk never shows unsaved
    s.flip()
    await s.save()
    expect(s.otherDirty()).toEqual([])
  })

  it('undo and redo stay inside their own take', () => {
    const s = new Store()
    s.read('r', 4)
    s.set('r', 6) // before capture: shared history
    s.capture()
    s.set('r', 16) // B
    s.flip() // A shows 6
    expect(v(s, 'r')).toBe(6)
    s.undo() // A's own history: back to 4, B untouched
    expect(v(s, 'r')).toBe(4)
    s.redo()
    expect(v(s, 'r')).toBe(6)
    s.set('r', 8) // a new A edit
    s.flip()
    expect(v(s, 'r')).toBe(16)
    s.undo()
    expect(v(s, 'r')).toBe(6)
    s.redo()
    expect(v(s, 'r')).toBe(16)
    s.flip()
    expect(v(s, 'r')).toBe(8)
    s.undo()
    expect(v(s, 'r')).toBe(6)
  })

  it('a drag in progress lands in the take it started in', () => {
    const s = new Store()
    s.read('r', 1)
    s.capture()
    s.begin('r')
    s.set('r', 2)
    s.set('r', 3)
    s.flip() // closes the drag as one B step
    expect(v(s, 'r')).toBe(1)
    s.flip()
    expect(v(s, 'r')).toBe(3)
    s.undo()
    expect(v(s, 'r')).toBe(1)
  })

  it('capture while comparing never drops a take', () => {
    const s = new Store()
    s.read('r', 1)
    s.capture()
    s.set('r', 2)
    s.capture()
    s.flip()
    expect(v(s, 'r')).toBe(1)
    s.flip()
    expect(v(s, 'r')).toBe(2)
  })

  it('clear keeps the take that is showing', () => {
    const s = new Store()
    s.read('r', 1)
    s.capture()
    s.set('r', 2)
    s.flip()
    s.clearAB()
    expect(s.showing).toBe(null)
    expect(s.other).toBe(null)
    expect(v(s, 'r')).toBe(1)
    expect(s.otherDirty()).toEqual([])
  })

  it('values registered after capture follow into both takes', () => {
    const s = new Store()
    s.read('a', 1)
    s.capture()
    s.read('late', 5)
    s.set('late', 7)
    s.flip()
    expect(v(s, 'late')).toBe(7)
    s.set('late', 9)
    s.flip()
    expect(v(s, 'late')).toBe(7)
  })

  it('objects flip in place (React keeps the same value object)', () => {
    const s = new Store()
    const e = s.read('p', [[0, 0], [1, 1]])
    const obj = e.value
    s.capture()
    s.set('p', [[0, 0], [3, 3]])
    s.flip()
    expect(e.value).toBe(obj)
    expect(e.snapshot).toEqual([[0, 0], [1, 1]])
    s.flip()
    expect(e.snapshot).toEqual([[0, 0], [3, 3]])
  })
})

describe('save strip lines', () => {
  it('shows the changed token with a little context, cut at token boundaries', () => {
    const l = stripLine(`  const radius = tune('button.radius', 10, { min: 0, max: 20, step: 1 })`, `  const radius = tune('button.radius', 16, { min: 0, max: 20, step: 1 })`, 11)!
    expect(l.line).toBe(11)
    expect(l.pre).toBe(`tune('button.radius', `)
    expect(l.segs).toEqual([
      { t: 'chg', text: '16', old: '10' },
      { t: 'ctx', text: ', { min: 0,' },
      { t: 'gap', text: ' …' },
    ])
  })
  it('keeps several changes in one call on one line', () => {
    const l = stripLine(`spring({ stiffness: 300, damping: 30 }))`, `spring({ stiffness: 240, damping: 19.5 }))`, 9)!
    expect(l.segs.filter((s) => s.t === 'chg').map((s) => [s.old, s.text])).toEqual([['300', '240'], ['30', '19.5']])
  })
  it('folds a multi-line call and points at the first changed line', () => {
    const before = `  path: tune('p', path([\n    [-6, 0, 0],\n    [6, 0, 0],\n  ])),`
    const after = `  path: tune('p', path([\n    [-6, 0, 0],\n    [6, 2, 0],\n  ])),`
    const l = stripLine(before, after, 6)!
    expect(l.line).toBe(8)
    expect(l.pre).toBe(`'p', path([[-6, 0, 0], [6, `)
    expect(l.segs[0]).toEqual({ t: 'chg', text: '2', old: '0' })
    expect(l.segs.map((s) => s.text).join('')).not.toContain('\n')
  })
  it('skips long unchanged runs between changes', () => {
    const l = stripLine(`f(1, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 1)`, `f(2, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 2)`, 1)!
    expect(l.segs.some((s) => s.t === 'gap')).toBe(true)
  })
  it('underlines only values: separators stay plain, spaces kept (points of 3 and 6 numbers)', () => {
    const before = `tune('scene.path', path([\n  [7, 3.2, -16],\n  [-0.5, -0.6, 2.6],\n  [3.2, -0.8, 2.2],\n]))`
    const after = `tune('scene.path', path([\n  [6, 3.2, -15],\n  [-0.5, -0.6, 2.6, 1.343, -0.177, 0.289],\n  [3.2, -0.8, 2.2],\n]))`
    const l = stripLine(before, after, 7)!
    const chg = l.segs.filter((s) => s.t === 'chg')
    expect(chg.map((s) => s.text)).toEqual(['6', '-15', '1.343', '-0.177', '0.289'])
    expect(chg.map((s) => s.old)).toEqual(['7', '-16', '', '', ''])
    // no separator ever falls inside a changed span
    for (const s of chg) expect(s.text).toMatch(/^-?[\d.]+$/)
    const text = l.pre + l.segs.map((s) => s.text).join('')
    expect(text).toContain('[6, 3.2, -15], [-0.5, -0.6, 2.6, 1.343, -0.177, 0.289], [3.2')
    expect(text).not.toMatch(/,[^\s…]/)
  })
  it('keeps the space after a comma when a whole point changes', () => {
    const l = stripLine(`path([[7, 3.2, -16], [1, 1, 1]])`, `path([[8, 3.4, -15], [1, 1, 1]])`, 1)!
    expect(l.pre + l.segs.map((s) => s.text).join('')).toBe('path([[8, 3.4, -15], [1, 1, 1]])')
    expect(l.segs.filter((s) => s.t === 'chg').map((s) => s.text)).toEqual(['8', '3.4', '-15'])
  })
  it('returns null when nothing changed', () => {
    expect(stripLine('a(1)', 'a(1)', 1)).toBe(null)
  })
  it('pairs digits for the roll, numbers aligned on the point', () => {
    expect(pairChars('9', '10')).toEqual([['', '1'], ['9', '0']])
    expect(pairChars('0.5', '0.75')).toEqual([['0', '0'], ['.', '.'], ['5', '7'], ['', '5']])
    expect(pairChars('#e9e7e1', '#ffffff')[1]).toEqual(['e', 'f'])
    // the sign keeps its own column
    expect(pairChars('-16', '-8')).toEqual([['-', '-'], ['1', ''], ['6', '8']])
  })
  it('turns raw errors into one calm line', () => {
    expect(calmError(`Failed to execute 'json' on 'Response': Unexpected end of JSON input`)).toBe('The save server sent an unreadable reply')
    expect(calmError('{"error":"x"}')).toBe('The save server sent an unreadable reply')
    expect(calmError('TypeError: Failed to fetch')).toBe('The save server is not reachable')
    expect(calmError('Port 5199 belongs to another app\n    at x')).toBe('Port 5199 belongs to another app')
    expect(calmError(undefined)).toBe('Could not save')
  })
})

describe('adapter flags', () => {
  it('setCap re-renders the panel once, so a row opened before <TuneGizmos /> mounted switches to the scene', () => {
    const s = new Store()
    let renders = 0
    s.subscribe(() => renders++)
    s.setCap('r3f', true)
    s.setCap('r3f', true)
    expect(s.caps.r3f).toBe(true)
    expect(renders).toBe(1)
  })
})

describe('snapshots', () => {
  it('the first snapshot is a copy too, so a renderer that kept it sees the next one as new', async () => {
    const { transform } = await import('../src/values')
    const s = new Store()
    const e = s.read('mesh.t', transform({ position: [0, 0.5, 0] }))
    const first = e.snapshot
    expect(first).not.toBe(e.value)
    s.set('mesh.t', { ...plain(e.value), position: [0, 1.2, 0] })
    expect(first.position).toEqual([0, 0.5, 0])
    expect(e.snapshot.position).toEqual([0, 1.2, 0])
    expect(e.value.position).toEqual([0, 1.2, 0])
  })
})
