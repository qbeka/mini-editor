// The script tag and bookmarklet: the editor with Pick on any page, nothing to install. There is no save
// server behind it, so the panel copies a prompt for your agent instead of saving. On a page that already
// runs mini-editor it only turns Pick on.
import { getStore, setBoot } from './runtime'
import { mount } from './overlay/index'

const g = globalThis as any
const pick = () => dispatchEvent(new CustomEvent('mini-editor:pick'))
if (g.__MINI_EDITOR_MOUNTED__) pick()
else {
  g.__MINI_EDITOR_STANDALONE__ = true
  setBoot((store) => mount(store))
  getStore().wake()
}
