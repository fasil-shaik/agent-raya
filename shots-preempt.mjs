// The two markers, on screen: the pending line while the early start is in flight, and the line under the answer.
import puppeteer from 'puppeteer-core';
import http from 'http';
import { readFileSync } from 'node:fs';
const KEY = process.env.KEY || readFileSync('/home/sandbox/.vault/gemini-api-key-raya-test-f29abc/password','utf8').trim();
const MODEL='gemini-3.5-flash-lite', UP='https://generativelanguage.googleapis.com';
const TEXT='What is the capital of France, and how many people live there?';
const proxy=http.createServer((q,r)=>{ let b=''; q.on('data',d=>b+=d); q.on('end',async()=>{
  const res=await fetch(UP+q.url,{method:'POST',headers:{'content-type':'application/json','x-goog-api-key':KEY},body:b});
  r.writeHead(res.status,{'content-type':res.headers.get('content-type')||'application/json'});
  const reader=res.body.getReader(); for(;;){ const {done,value}=await reader.read(); if(done) break; r.write(Buffer.from(value)); } r.end(); }); }).listen(8776);
const br=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,pipe:true,protocolTimeout:60000,
  enableExtensions:['/tmp/agent-raya/dist'],args:['--no-sandbox','--disable-gpu']});
const sw=await br.waitForTarget(t=>t.url().endsWith('/background.js'),{timeout:30000});
const w=await sw.worker(); const id=new URL(sw.url()).host;
await w.evaluate(async (m,k)=>{ await chrome.storage.local.set({
  'nb.providers':[{id:'p1',kind:'gemini',name:'T',baseUrl:'http://localhost:8776/v1beta',models:[{name:m}]}],
  'nb.keys':{p1:k},'nb.settings':{defaultModel:{providerId:'p1',model:m},reasoning:'medium',defaultMode:'ask'},'nb.preempt':true}); },MODEL,KEY);
const panel=await br.newPage(); await panel.setViewport({width:520,height:760});
await panel.goto(`chrome-extension://${id}/sidepanel.html`,{waitUntil:'domcontentloaded'});
await new Promise(r=>setTimeout(r,2500));
const setText = v => panel.evaluate(v => {
  const el=document.querySelector('textarea');
  const setter=Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype,'value').set;
  setter.call(el,v); el.dispatchEvent(new Event('input',{bubbles:true})); }, v);
for(let i=1;i<=TEXT.length;i++){ await setText(TEXT.slice(0,i)); await new Promise(r=>setTimeout(r,60)); }
await new Promise(r=>setTimeout(r,1200));
const pending = await panel.evaluate(()=>{ const el=document.querySelector('[data-role="early-pending"]');
  return el ? el.textContent.trim() : null; });
await panel.screenshot({path:'/downloads/preempt-pending.png'});
await panel.evaluate(()=>{ const el=document.querySelector('textarea');
  el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true})); });
for(let i=0;i<200;i++){ await new Promise(r=>setTimeout(r,150));
  const done = await panel.evaluate(()=>!!document.querySelector('[data-role="early-start"]'));
  if(done) break; }
await new Promise(r=>setTimeout(r,1500));
const marker = await panel.evaluate(()=>{ const el=document.querySelector('[data-role="early-start"]');
  return el ? el.textContent.trim() : null; });
await panel.screenshot({path:'/downloads/preempt-fired.png'});
console.log(JSON.stringify({pending, marker}));
await br.close(); proxy.close();
