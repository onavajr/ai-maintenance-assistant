import assert from 'node:assert/strict'
import { inlineParts, replyBlocks, spokenReply } from './src/assistantFormatting.js'
assert.deepEqual(inlineParts('Check **Motor** and `E12`').map(p=>p.kind),['text','bold','text','code'])
assert.deepEqual(replyBlocks('**Facts**\n\n- One\n- Two\n\n2. Next').map(b=>b.kind),['paragraph','ul','ol'])
assert.equal(replyBlocks('\\- \\*\\*Motor\\*\\*')[0].items[0],'**Motor**')
assert.equal(replyBlocks('2. Second')[0].start,2)
assert.equal(replyBlocks('<img src=x onerror=alert(1)>')[0].text,'<img src=x onerror=alert(1)>')
assert.equal(spokenReply('**Facts**\n- Check `E12`'),'Facts\nCheck E12')
console.log('PASS: Assistant reply parser, escaped formatting, lists, literal HTML and speech text')
