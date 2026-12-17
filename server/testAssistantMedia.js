const assert = require('node:assert/strict');
const { validImage, parseMedia, providerOptions, sources } = require('./services/assistantMedia');
const { config, quote } = require('./services/creditPolicy');
const jpeg = 'data:image/jpeg;base64,' + Buffer.from('ffd8ffc0000b080001000101011100ffd9','hex').toString('base64');
assert.equal(validImage(jpeg),true);
assert.equal(validImage('https://example.invalid/photo.jpg'),false);
assert.equal(validImage(jpeg+'!'),false);
assert.equal(validImage('data:image/png;base64,'+jpeg.slice(23)),false);
const huge = 'data:image/jpeg;base64,' + Buffer.from('ffd8ffc0000b080641000101011100ffd9','hex').toString('base64');
assert.equal(validImage(huge),false);
assert.equal(validImage('data:image/jpeg;base64,'+'A'.repeat(800004)),false);
assert.equal(parseMedia({webSearch:'true'}),null);
assert.equal(parseMedia({image:null}),null);
assert.deepEqual(parseMedia({}),{image:null,webSearch:false});
console.log('PASS: Bounded image and strict feature options');
const env = {MA_ENABLE_PAID_AI:'true',MA_AI_PRICE_REVIEWED:'true',OPENAI_API_KEY:'fixture',MA_AI_REQUEST_CREDITS:'1',MA_AI_GLOBAL_DAILY_LIMIT:'9'};
assert.equal(quote(config(env),{image:jpeg}),null);
assert.equal(quote(config(env),{webSearch:true}),null);
const enabled = {...env,MA_ENABLE_AI_VISION:'true',MA_AI_VISION_EXTRA_CREDITS:'2',MA_ENABLE_AI_WEB_SEARCH:'true',MA_AI_WEB_SEARCH_EXTRA_CREDITS:'3'};
assert.equal(quote(config(enabled),{}),1);
assert.equal(quote(config(enabled),{image:jpeg}),3);
assert.equal(quote(config(enabled),{webSearch:true}),4);
assert.equal(quote(config(enabled),{image:jpeg,webSearch:true}),6);
assert.equal(quote(config({...enabled,MA_AI_GLOBAL_DAILY_LIMIT:'5'}),{image:jpeg,webSearch:true}),null);
console.log('PASS: Opt-in pricing and combined credit cap');
assert.deepEqual(providerOptions('text',{}),{input:'text'});
const payload = providerOptions('text',{image:jpeg,webSearch:true});
assert.equal(payload.input[0].content[1].image_url,jpeg);
assert.equal(payload.max_tool_calls,1);
assert.deepEqual(payload.tools,[{type:'web_search'}]);
assert.equal(providerOptions('text',{image:jpeg}).tools,undefined);
const result = sources({output:[{type:'message',content:[{annotations:[
    {type:'url_citation',url:'https://example.invalid/manual',title:'Manual'},
    {type:'url_citation',url:'javascript:alert(1)'},
    {type:'url_citation',url:'https://example.invalid/manual'},
    {type:'url_citation',url:'https://user:pass@example.invalid/'},
    {type:'other',url:'https://example.invalid/other'}
]}]}]});
assert.deepEqual(result,[{url:'https://example.invalid/manual',title:'Manual'}]);
console.log('PASS: Provider feature payload and safe source extraction');
console.log('PASS: All media tests (no provider calls)');
