// Render only a small, safe subset of Markdown as React text and elements.
// Never interpret model-provided HTML, URLs, scripts or event attributes.
export function inlineParts(text) {
  const pieces = []
  const pattern = /\*\*([^*\n]+)\*\*|`([^`\n]+)`/g
  let start = 0
  for (const match of text.matchAll(pattern)) {
    if (match.index > start) pieces.push({ kind: 'text', text: text.slice(start, match.index) })
    pieces.push({ kind: match[1] !== undefined ? 'bold' : 'code', text: match[1] ?? match[2] })
    start = match.index + match[0].length
  }
  if (start < text.length) pieces.push({ kind: 'text', text: text.slice(start) })
  return pieces
}

export function replyBlocks(value) {
  const blocks = []
  const lines = String(value ?? '').replace(/\r\n?/g, '\n').split('\n')
  for (const raw of lines) {
    const line = raw.replace(/\\([*\-#])/g, '$1')
    if (!line.trim()) { blocks.push({ kind: 'gap' }); continue }
    const heading = line.match(/^\s{0,3}#{1,6}\s+(.+)$/)
    const bullet = line.match(/^\s*[-*•]\s+(.+)$/)
    const numbered = line.match(/^\s*(\d{1,4})[.)]\s+(.+)$/)
    const last = blocks.at(-1)
    if (heading) blocks.push({ kind: 'heading', text: heading[1] })
    else if (bullet || numbered) {
      const kind = bullet ? 'ul' : 'ol'
      const text = bullet ? bullet[1] : numbered[2]
      const start = numbered ? Number(numbered[1]) : undefined
      if (last?.kind === kind) last.items.push(text)
      else blocks.push({ kind, start, items: [text] })
    } else if (last?.kind === 'paragraph') last.text += '\n' + line
    else blocks.push({ kind: 'paragraph', text: line })
  }
  return blocks.filter(block => block.kind !== 'gap')
}

export function spokenReply(value) {
  return replyBlocks(value).map(block => {
    const clean = text => inlineParts(text).map(part => part.text).join('')
    return block.items ? block.items.map(clean).join('. ') : clean(block.text)
  }).join('\n')
}
