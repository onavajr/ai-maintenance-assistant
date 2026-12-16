const MAX_MESSAGE = 2000;
function validateChat(body) {
    if (!body || typeof body.message !== 'string' || !body.message.trim() || body.message.length > MAX_MESSAGE) return null;
    const history = body.history ?? [];
    if (!Array.isArray(history) || history.length > 8 || history.some(x => !x || !['user','assistant'].includes(x.role) || typeof x.content !== 'string' || x.content.length > MAX_MESSAGE)) return null;
    return { message: body.message.trim(), history: history.map(({role, content}) => ({role, content})) };
}
// Determine topic and search terms from the same bounded user conversation.
const FOLLOW_UP = /^(and|what about|how about|tell me more|more|why|how|what is|is there|do we)\b/i;
const INVENTORY = /\b(stock|inventory|parts?|reorder|spare)\b/i;
const HISTORY = /\b(history|work orders?|completed|open|status|downtime|maintenance records?)\b/i;
const STOP_WORDS = new Set('show find what the with for stock inventory part parts spare reorder have please number check and are you any how many much about its it is of in there left remaining tell me more why do we a an on to can i get s this that these those'.split(' '));
function explicitTopic(message) {
    if (INVENTORY.test(message)) return 'inventory';
    if (HISTORY.test(message)) return 'history';
    return null;
}
function chatTopic(message, history = []) {
    const direct = explicitTopic(message);
    if (direct || !FOLLOW_UP.test(message)) return direct;
    const preceding = history.filter(x => x.role === 'user').reverse();
    for (const item of preceding) {
        const topic = explicitTopic(item.content);
        if (topic) return topic;
        if (!FOLLOW_UP.test(item.content)) break;
    }
    return null;
}
function partTerms(text) {
    return text.toLowerCase().match(/[a-z0-9][a-z0-9._-]{0,58}[a-z0-9]/g)?.filter(word => !STOP_WORDS.has(word)).slice(0,5) || [];
}
function inventorySearchTerms(message, history = []) {
    if (chatTopic(message, history) !== 'inventory') return partTerms(message);
    const current = partTerms(message);
    if (current.length || !FOLLOW_UP.test(message)) return current;
    for (const item of history.filter(x => x.role === 'user').reverse()) {
        if (explicitTopic(item.content) === 'history') break;
        const terms = partTerms(item.content);
        if (terms.length) return terms;
        if (!FOLLOW_UP.test(item.content) && explicitTopic(item.content) !== 'inventory') break;
    }
    return [];
}
function localReply(message, context, history = []) {
    const topic = chatTopic(message, history);
    const selected = context.machine ? `Selected tool: ${context.machine.name}${context.machine.archivedAt ? ' (archived)' : ''}.` : 'No tool selected. Select a tool for its recorded history.';
    const orders = context.orders || [];
    const counts = context.counts || {};
    if (/\b(fire|smoke|shock|injur|electrocut|arc flash|explos|gas leak|burning|crushed)\w*/i.test(message)) return 'Potential immediate hazard. Stop work, move to a safe location, alert site emergency response and follow your facility emergency procedure. Do not approach energized or moving equipment. If anyone is injured, contact emergency services. Do not attempt a repair until qualified personnel clear the area.';
    if (/\b(bypass|override|defeat|jump out|jumper|disable guard|live voltage|energized|interlock)\b/i.test(message)) return 'Do not bypass safety devices or perform energized work based on chat guidance. Follow site procedures, isolate hazardous energy using approved lockout/tagout and have a qualified technician consult the manufacturer documentation. What alarm code or symptom is displayed from a safe location?';
    if (topic === 'inventory') {
        const parts = context.parts || [];
        return `Inventory records matching your request (up to 10):\n${parts.length ? parts.map(p => `${p.partNumber} — ${p.name}: ${p.quantityOnHand} ${p.unitOfMeasure || 'units'} recorded; reorder point ${p.reorderPoint ?? 0}`).join('\n') : 'No matching active part records found. Try entering a part number or name.'}\nThese are stored balances, not a physical count. Confirm compatibility and stock before issuing parts.`;
    }
    if (topic === 'history') return `${selected}\nRecorded work-order totals: ${Object.entries(counts).map(([k,v]) => `${k.replaceAll('_',' ')} ${v}`).join(', ') || 'none'}.\nRecent records (up to 5):\n${orders.length ? orders.map(o => `• ${o.title} — ${o.status.replaceAll('_',' ')}${o.equipmentPath?.length ? ` (${o.equipmentPath.join(' / ')})` : ''}`).join('\n') : 'No recent work orders found.'}\nOpen Work Orders to inspect the complete records. No live machine condition is inferred.`;
    return `${selected}\nI can help organize a safe troubleshooting investigation, but I cannot verify the cause or live machine state.\n1. Record the exact alarm, affected station, symptom and when it started.\n2. Follow site safety rules; do not access moving or energized equipment. Isolate energy through approved procedures before inspection.\n3. Compare with the manufacturer manual and recorded work orders.\n4. Escalate to qualified personnel if the cause is unclear.\n${orders.length ? `There are ${orders.length} recent work-order records available. Ask for maintenance history to see them.\n` : ''}What alarm code or symptom do you observe, and what changed before the fault?`;
}
module.exports = { validateChat, localReply, inventorySearchTerms };
