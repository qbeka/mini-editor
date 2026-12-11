// The hand-off for a coding agent: every unsaved value with where it lives and its exact before and after,
// so a person tunes by feel and the agent commits it. Also the way out when Save can not reach a file.
import { plain } from '../kinds'
import { pickChanges, type Entry } from '../store'

const json = (v: any) => JSON.stringify(plain(v))
const where = (s?: string) => s?.replace(/:(\d+):\d+$/, ':$1')

/** Vite names stylesheets by absolute path: cut it to the project the way data-me-src paths read. */
function rel(file: string) {
  if (!file.startsWith('/')) return file
  const top = document.querySelector('[data-me-src]')?.getAttribute('data-me-src')?.split('/')[0]
  const i = top ? file.lastIndexOf(`/${top}/`) : -1
  return i >= 0 ? file.slice(i + 1) : file.startsWith(location.pathname) ? file : file.split('/').slice(-2).join('/')
}

export function promptFor(entries: Entry[]): string {
  if (!entries.length) return ''
  const out: string[] = ['Apply these values exactly as written, I tuned them by eye in the browser with mini-editor']
  const groups = new Map<string, Entry[]>()
  const tunes: Entry[] = []
  for (const e of entries) {
    if (!e.pick) tunes.push(e)
    else groups.set(e.pick.group, [...(groups.get(e.pick.group) ?? []), e])
  }
  for (const list of groups.values()) {
    const p = list[0].pick!
    const el = p.el as HTMLElement
    const text = el.innerText?.trim().split('\n')[0].slice(0, 40)
    const at = [p.src && where(p.src), p.target?.rule && `rule ${p.target.rule.selector} in ${rel(p.target.rule.file)}`].filter(Boolean).join(', ')
    out.push('', `<${el.tagName.toLowerCase()}> ${p.selector}${text ? ` "${text}"` : ''}${at ? ` (${at})` : ''}`)
    for (const e of list) for (const c of pickChanges(e)) out.push(c.name === 'text' ? `- text: "${c.before}" to "${c.value}"` : `- ${c.name}: ${c.before} to ${c.value}`)
  }
  if (tunes.length) {
    out.push('', 'These are tune() calls, write the new literal into each one')
    for (const e of tunes) out.push(`- tune('${e.id}', …)${e.loc ? ` in ${e.loc}` : ''}: ${json(e.saved)} to ${json(e.value)}`)
  }
  return out.join('\n') + '\n'
}

/** Put the prompt on the clipboard; done(t) fires with a stamp, then 0 once the confirmation has had its time. */
export function copyPrompt(text: string, done: (t: number) => void) {
  const t = Date.now()
  const ok = () => {
    done(t)
    setTimeout(() => done(0), 1600)
  }
  navigator.clipboard?.writeText(text).then(ok, () => {
    // http pages on another host have no clipboard API
    const a = document.createElement('textarea')
    a.value = text
    a.style.cssText = 'position:fixed;opacity:0'
    document.body.appendChild(a)
    a.select()
    document.execCommand('copy')
    a.remove()
    ok()
  })
}
