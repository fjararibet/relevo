import { mkdir, readFile, writeFile, copyFile } from 'node:fs/promises'
import MarkdownIt from 'markdown-it'

const docs = new URL('../docs/', import.meta.url)
const output = new URL('site/', docs)
const repo = 'https://github.com/fjararibet/redesigned-waffle'
const pages = [
  ['index', 'Primeros pasos'],
  ['api', 'Referencia HTTP'],
  ['scheduler', 'Integración y runtime'],
  ['politicas-de-scheduling', 'Políticas de scheduling'],
]
const md = new MarkdownIt()
const escape = md.utils.escapeHtml
const slug = title => title.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

await mkdir(output, { recursive: true })
await copyFile(new URL('docs.css', import.meta.url), new URL('docs.css', output))
for (const [index, [name, label]] of pages.entries()) {
  const tokens = md.parse(await readFile(new URL(name + '.md', docs), 'utf8'), {})
  const sections = []
  for (const [i, token] of tokens.entries()) {
    if (token.type === 'heading_open' && token.tag === 'h2') {
      const title = tokens[i + 1].content
      token.attrSet('id', slug(title))
      sections.push([slug(title), title])
    }
    for (const child of token.children ?? []) {
      if (child.type !== 'link_open') continue
      const href = child.attrGet('href')
      if (href.startsWith('../src/')) child.attrSet('href', repo + '/blob/main/' + href.slice(3))
      else if (pages.some(([id]) => href === id + '.md')) child.attrSet('href', href.slice(0, -3) + '.html')
    }
  }
  const nav = pages.map(([id, title]) =>
    `<a href="${id}.html"${id === name ? ' aria-current="page"' : ''}>${escape(title)}</a>`).join('')
  const toc = sections.map(([id, title]) => `<a href="#${id}">${escape(title)}</a>`).join('')
  const next = pages[index + 1]
  const body = md.renderer.render(tokens, md.options, {})
  await writeFile(new URL(name + '.html', output), `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#201d30"><title>${escape(label)} · Scheduler de agentes</title>
<link rel="stylesheet" href="docs.css"></head><body>
<a class="skip" href="#contenido">Saltar al contenido</a>
<header><div class="bar"><a class="brand" href="index.html"><span class="mark" aria-hidden="true"><i></i><i></i><i></i></span>Scheduler de agentes</a>
<a class="repo" href="${repo}">GitHub ↗</a></div></header>
<div class="layout"><aside class="sidebar"><nav aria-label="Documentación"><h2>Documentación</h2>${nav}</nav></aside>
<main id="contenido"><div class="crumb">Documentación <span>/</span> ${escape(label)}</div><article>${body}</article>
<footer><a href="${repo}/blob/main/docs/${name}.md">Ver Markdown ↗</a>${next ? `<a href="${next[0]}.html">${escape(next[1])} →</a>` : ''}</footer></main>
<aside class="outline"><nav aria-label="Secciones"><h2>En esta página</h2>${toc}</nav></aside></div></body></html>\n`)
}
console.log(`Generated ${pages.length} pages in docs/site/`)
