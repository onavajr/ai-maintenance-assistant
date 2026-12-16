import { useEffect, useRef, useState } from 'react'
import { apiRequest } from './releaseHooks'
import './Platform.css'
export default function Assistant({ token, machines, onSessionExpired }) {
  const [messages,setMessages]=useState([])
  const [message,setMessage]=useState('')
  const [machineId,setMachineId]=useState('')
  const [mode,setMode]=useState('local')
  const [billing,setBilling]=useState(null)
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const [listening,setListening]=useState(false)
  const recognizer=useRef(null)
  const aborter=useRef(null)
  useEffect(()=>{
    const controller=new AbortController()
    apiRequest(token,'/api/billing/status',{signal:controller.signal,onSessionExpired}).then(data=>{if(!controller.signal.aborted)setBilling(data)}).catch(()=>{})
    return()=>{controller.abort();aborter.current?.abort();recognizer.current?.abort();window.speechSynthesis?.cancel()}
  },[token,onSessionExpired])
  async function send(event){
    event.preventDefault()
    const content=message.trim();if(!content||busy)return
    const paid=mode==='paid'
    if(paid&&(!billing?.available||!window.confirm(`Use ${billing.requestCredits} prepaid credits and send this conversation plus selected company records to the AI provider? Uncertain requests require reconciliation.`)))return
    const controller=new AbortController();aborter.current=controller
    const history=messages.slice(-8).map(({role,content})=>({role,content:content.slice(0,2000)}))
    setMessages(old=>[...old,{role:'user',content}]);setMessage('');setBusy(true);setError('')
    try{
      const result=await apiRequest(token,'/api/chat',{method:'POST',body:{message:content,history,machineId:machineId||null,mode,confirmPaid:paid,requestId:paid?window.crypto.randomUUID():undefined},signal:controller.signal,onSessionExpired})
      if(!controller.signal.aborted)setMessages(old=>[...old,{role:'assistant',content:result.reply,mode:result.mode,credits:result.credits}])
    }catch(err){if(!controller.signal.aborted)setError(err.message)}finally{
      if(!controller.signal.aborted){setBusy(false);try{const data=await apiRequest(token,'/api/billing/status',{signal:controller.signal,onSessionExpired});if(!controller.signal.aborted)setBilling(data)}catch{ /* balance may be refreshed later */ }}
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
  return <section className="platform-page"><div className="platform-row"><h3>Maintenance AI Assistant</h3><button disabled={busy} onClick={()=>{window.speechSynthesis?.cancel();setMessages([]);setError('')}}>New conversation</button></div>
    <p>Use approved site procedures and manufacturer documentation. The assistant cannot see live equipment, authorize unsafe work, or replace a qualified technician.</p>
    <div className="platform-card platform-form"><label>Equipment context<select disabled={busy} value={machineId} onChange={e=>{setMachineId(e.target.value);setMessages([]);setError('')}}><option value="">Company-wide records</option>{machines.map(m=><option key={m._id} value={m._id}>{m.name}{m.archivedAt?' (archived)':''}</option>)}</select></label><label>Response mode<select disabled={busy} value={mode} onChange={e=>{setMode(e.target.value);setMessages([])}}><option value="local">Local guidance — no AI provider cost</option><option value="paid" disabled={!billing?.available}>Metered AI — {billing?.requestCredits??'not configured'} credits/request</option></select></label><p>{mode==='local'?'Local guidance uses rules and recorded company data, not a language model.':'Provider mode sends bounded conversation and company records after confirmation.'} Conversation is held in this page and cleared when leaving or starting a new chat.</p></div>
    <div className="platform-card platform-chat" role="log" aria-live="polite">{!messages.length&&<p>Try “Show maintenance history”, “Check stock for a part”, or describe an alarm.</p>}{messages.map((row,index)=><article key={index} className={'platform-message '+row.role}><strong>{row.role==='user'?'You':row.mode==='paid'?'AI assistant':'Local assistant'}</strong><p>{row.content}</p>{row.role==='assistant'&&<div className="platform-row"><small>{row.credits||0} credits</small><button type="button" onClick={()=>speak(row.content)}>Read aloud</button><button type="button" onClick={()=>window.speechSynthesis?.cancel()}>Stop audio</button></div>}</article>)}{busy&&<p>Preparing response…</p>}</div>
    {error&&<p className="platform-error" role="alert">{error}</p>}
    <form className="platform-card platform-form" onSubmit={send}><label>Message<textarea value={message} onChange={e=>setMessage(e.target.value)} maxLength={2000} rows={4} required disabled={busy}/></label><div className="platform-row"><button disabled={busy||!message.trim()||listening}>Send</button><button type="button" disabled={busy} onClick={()=>listening?recognizer.current?.stop():startVoice()}>{listening?'Stop microphone':'Dictate'}</button></div></form>
  </section>
}
