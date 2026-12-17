import { useEffect, useRef, useState } from 'react'
import { apiRequest } from './releaseHooks'
import './Platform.css'
import AssistantReply from './AssistantReply'
import { preparePhoto } from './assistantPhoto'
import { spokenReply } from './assistantFormatting'
export default function Assistant({ token, machines, onSessionExpired }) {
  const [messages,setMessages]=useState([])
  const [message,setMessage]=useState('')
  const [machineId,setMachineId]=useState('')
  const [mode,setMode]=useState('local')
  const [billing,setBilling]=useState(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [listening,setListening]=useState(false)
  const [photo,setPhoto]=useState(null)
  const [photoBusy,setPhotoBusy]=useState(false)
  const [webSearch,setWebSearch]=useState(false)
  const photoGeneration=useRef(0)
  const recognizer=useRef(null)
  const aborter=useRef(null)
  const cost=(billing?.requestCredits||0)+(photo?(billing?.visionCredits||0):0)+(webSearch?(billing?.webSearchCredits||0):0)
  const paidUnavailable=mode==='paid' && (!billing?.available ||
    (photo&&!billing?.visionEnabled) || (webSearch&&!billing?.webSearchEnabled) ||
    cost>billing?.balance || cost>billing?.maxRequestCredits || cost>billing?.monthlyLimit-billing?.periodUsed)
  function resetPhoto(){photoGeneration.current++;setPhoto(null);setPhotoBusy(false)}
  async function choosePhoto(event){
    const file=event.target.files?.[0];event.target.value=''
    if(!file)return
    resetPhoto()
    const generation=photoGeneration.current
    setPhotoBusy(true);setError('')
    try{const value=await preparePhoto(file);if(generation===photoGeneration.current){setPhoto(value);if(billing?.webSearchEnabled)setWebSearch(true)}}
    catch(err){if(generation===photoGeneration.current)setError(err.message||'Unable to read photo. Try a JPEG.')}
    finally{if(generation===photoGeneration.current)setPhotoBusy(false)}
  }
  useEffect(()=>{
    const controller=new AbortController()
    const sequence=photoGeneration
    apiRequest(token,'/api/billing/status',{signal:controller.signal,onSessionExpired}).then(data=>{if(!controller.signal.aborted)setBilling(data)}).catch(()=>{})
    return()=>{controller.abort();sequence.current++;aborter.current?.abort();recognizer.current?.abort();window.speechSynthesis?.cancel()}
  },[token,onSessionExpired])
  async function send(event){
    event.preventDefault()
    const content=message.trim();if(!content||busy||photoBusy||paidUnavailable)return
    const paid=mode==='paid'
    const external=Boolean(photo||webSearch)
    if(external&&!paid)return
    const disclosure=webSearch?'send the current question and any attached photo to the provider for public web research (company records and chat history are excluded)':'send this conversation, any attached photo, and selected company records to the AI provider'
    if(paid&&(!billing?.available||!window.confirm(`Use ${cost} prepaid credits and ${disclosure}? Do not send confidential images, serial numbers or personal information. Uncertain requests require reconciliation.`)))return
    const controller=new AbortController();aborter.current=controller
    const history=messages.slice(-8).map(({role,content})=>({role,content:content.slice(0,2000)}))
    setMessages(old=>[...old,{role:'user',content,photoAttached:Boolean(photo),webSearch}]);setMessage('');resetPhoto();setBusy(true);setError('')
    try{
      const result=await apiRequest(token,'/api/chat',{method:'POST',body:{message:content,history,machineId:machineId||null,mode,confirmPaid:paid,confirmExternal:external,confirmedCredits:paid?cost:undefined,image:photo||undefined,webSearch,requestId:paid?window.crypto.randomUUID():undefined},signal:controller.signal,onSessionExpired})
      if(!controller.signal.aborted)setMessages(old=>[...old,{role:'assistant',content:result.reply,mode:result.mode,credits:result.credits,sources:result.sources}])
    }catch(err){if(!controller.signal.aborted)setError(err.message)}finally{
      if(!controller.signal.aborted){try{const data=await apiRequest(token,'/api/billing/status',{signal:controller.signal,onSessionExpired});if(!controller.signal.aborted)setBilling(data)}catch{if(!controller.signal.aborted)setBilling(null)}finally{if(!controller.signal.aborted)setBusy(false)}}
    }
  }
  function startVoice(){
    const Recognition=window.SpeechRecognition||window.webkitSpeechRecognition
    if(!Recognition){setError('Speech recognition is not available in this browser. Type your message instead.');return}
    if(!window.confirm('Allow microphone dictation? Your browser or operating system may process audio using its speech service. Review the transcript before sending.'))return
    const instance=new Recognition();recognizer.current=instance;instance.lang='en-US';instance.continuous=false;instance.interimResults=false
    instance.onresult=e=>setMessage(old=>`${old} ${e.results[0][0].transcript}`.trim().slice(0,2000))
    instance.onerror=()=>{setError('Microphone unavailable or speech recognition failed.');setListening(false)};instance.onend=()=>setListening(false)
    try{instance.start();setListening(true)}catch{setError('Unable to start microphone.');setListening(false)}
  }
  function speak(text){if(!window.speechSynthesis){setError('Speech playback is unavailable in this browser.');return}window.speechSynthesis.cancel();window.speechSynthesis.speak(new SpeechSynthesisUtterance(text))}
  return <section className="platform-page"><div className="platform-row"><h3>Maintenance AI Assistant</h3><button disabled={busy} onClick={()=>{window.speechSynthesis?.cancel();setMessages([]);setError('');resetPhoto();setWebSearch(false)}}>New conversation</button></div>
    <p>Use approved site procedures and manufacturer documentation. The assistant cannot see live equipment, authorize unsafe work, or replace a qualified technician.</p>
    <div className="platform-card platform-form"><label>Equipment context<select disabled={busy} value={machineId} onChange={e=>{setMachineId(e.target.value);setMessages([]);setError('');resetPhoto()}}><option value="">Company-wide records</option>{machines.map(m=><option key={m._id} value={m._id}>{m.name}{m.archivedAt?' (archived)':''}</option>)}</select></label><label>Response mode<select disabled={busy} value={mode} onChange={e=>{setMode(e.target.value);setMessages([]);resetPhoto();setWebSearch(false)}}><option value="local">Local guidance — no AI provider cost</option><option value="paid" disabled={!billing?.available}>Metered AI — {billing?.requestCredits??'not configured'} credits/request</option></select></label><p>{mode==='local'?'Local guidance uses rules and recorded company data, not a language model.':'Provider mode sends bounded conversation and company records after confirmation.'} Conversation is held in this page and cleared when leaving or starting a new chat.</p><p aria-live="polite">AI credits available: <strong>{billing?.balance ?? 'Unavailable'}</strong></p>{paidUnavailable&&<p role="status">Insufficient credits or selected features are unavailable. Remove extras or choose Local guidance.</p>}</div>
    <div className="platform-card platform-chat" role="log" aria-live="polite">{!messages.length&&<p>Try “Show maintenance history”, “Check stock for a part”, or describe an alarm.</p>}{messages.map((row,index)=><article key={index} className={'platform-message '+row.role}><strong>{row.role==='user'?'You':row.mode==='paid'?'AI assistant':'Local assistant'}</strong>{row.role==='assistant'?<AssistantReply content={row.content}/>:<p>{row.content}</p>}{row.photoAttached&&<small>Photo attached (not saved in app)</small>}{row.webSearch&&<small>Public web research requested</small>}{row.sources?.length>0&&<div className="assistant-sources"><strong>Web sources</strong><ul>{row.sources.map(source=><li key={source.url}><a href={source.url} target="_blank" rel="noopener noreferrer">{source.title}</a></li>)}</ul></div>}{row.role==='assistant'&&<div className="platform-row"><small>{row.credits||0} credits</small><button type="button" onClick={()=>speak(spokenReply(row.content))}>Read aloud</button><button type="button" onClick={()=>window.speechSynthesis?.cancel()}>Stop audio</button></div>}</article>)}{busy&&<p>Preparing response…</p>}</div>
    {error&&<p className="platform-error" role="alert">{error}</p>}
    <form className="platform-card platform-form" onSubmit={send}>
      <div className="assistant-media">
        <div className="assistant-media-actions">
          <label className="assistant-file-button"><span>📷 Take photo</span><input aria-label="Take photo" type="file" accept="image/*" capture="environment" disabled={busy||photoBusy||mode!=='paid'||!billing?.visionEnabled} onChange={choosePhoto}/></label>
          <label className="assistant-file-button"><span>📎 Choose photo</span><input aria-label="Choose photo" type="file" accept="image/*" disabled={busy||photoBusy||mode!=='paid'||!billing?.visionEnabled} onChange={choosePhoto}/></label>
          <label className="assistant-web-toggle"><input type="checkbox" checked={webSearch} disabled={busy||mode!=='paid'||!billing?.webSearchEnabled} onChange={e=>setWebSearch(e.target.checked)}/> Search web</label>
        </div>
        {mode!=='paid'&&<small>Choose metered AI for photo analysis and public web research.</small>}
        {mode==='paid'&&<small>Photo: {billing?.visionEnabled?`+${billing.visionCredits} credits`:'not enabled'} · Web: {billing?.webSearchEnabled?`+${billing.webSearchCredits} credits`:'not enabled'} · Total: {cost} credits</small>}
        {webSearch&&<small>Public search uses your current question and attached photo only. Do not include private information.</small>}
        {photoBusy&&<p role="status">Preparing photo…</p>}
        {photo&&<div className="assistant-photo-preview"><img src={photo} alt="Selected equipment photo"/><a className="assistant-save-photo" href={photo} download="maintenance-equipment-photo.jpg">Save photo to device</a><button type="button" disabled={busy} onClick={resetPhoto}>Remove photo</button></div>}
      </div>
      <label>Message<textarea value={message} onChange={e=>setMessage(e.target.value)} maxLength={2000} rows={4} required disabled={busy}/></label><div className="platform-row"><button disabled={busy||photoBusy||!message.trim()||listening||paidUnavailable}>Send</button><button type="button" disabled={busy} onClick={()=>listening?recognizer.current?.stop():startVoice()}>{listening?'Stop microphone':'Dictate'}</button></div></form>
  </section>
}
