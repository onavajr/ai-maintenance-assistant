import { inlineParts, replyBlocks } from './assistantFormatting'

function Inline({ value }) {
  return inlineParts(value).map((part, index) => part.kind === 'bold'
    ? <strong key={index}>{part.text}</strong>
    : part.kind === 'code'
      ? <code key={index}>{part.text}</code>
      : <span key={index}>{part.text}</span>)
}

export default function AssistantReply({ content }) {
  return <div className="assistant-reply">
    {replyBlocks(content).map((block, index) => {
      if (block.kind === 'heading') return <h4 key={index}><Inline value={block.text}/></h4>
      if (block.kind === 'ul' || block.kind === 'ol') {
        const Tag = block.kind
        return <Tag key={index} {...(block.kind === 'ol' ? { start: block.start } : {})}>
          {block.items.map((item, itemIndex) => <li key={itemIndex}><Inline value={item}/></li>)}
        </Tag>
      }
      return <p key={index}><Inline value={block.text}/></p>
    })}
  </div>
}
