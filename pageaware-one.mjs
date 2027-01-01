import puppeteer from 'puppeteer-core';
import http from 'http';
import { readFileSync } from 'node:fs';
const KEY = process.env.KEY || readFileSync('/home/sandbox/.vault/gemini-api-key-raya-test-f29abc/password','utf8').trim();
const MODEL='gemini-3.5-flash-lite', UP='https://generativelanguage.googleapis.com';
const TEXT = process.argv[2] || 'Summarise this page in one sentence.';
const ON = process.argv[3] !== 'off';
const site = http.createServer((q,r)=>{ r.writeHead(200,{'content-type':'text/html'});
  r.end(`<!doctype html><title>Lisbon Cat Shelter</title><body style="font:24px sans-serif"><h1>Lisbon Cat Shelter</h1>
  <p>We have 14 cats available for adoption this month.</p><p>The adoption fee is 60 euros. Open Tuesday to Saturday, 10:00 to 18:00.</p>
  <p>Our address is Rua das Flores 22, Lisbon.</p></body>`); }).listen(8775);
const calls=[];
const proxy=http.createServer((q,r)=>{ let b=''; q.on('data',d=>b+=d); q.on('end',async()=>{
  const rec={start:Date.now(),firstByte:0}; calls.push(rec);
  const res=await fetch(UP+q.url,{method:'POST',headers:{'content-type':'application/json','x-goog-api-key':KEY},body:b});
  r.writeHead(res.status,{'content-type':res.headers.get('content-type')||'application/json'});
  const reader=res.body.getReader(); for(;;){ const {done,value}=await reader.read(); if(done) break;
    if(!rec.firstByte) rec.firstByte=Date.now(); r.write(Buffer.from(value)); } r.end(); }); }).listen(8771);
const br=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,pipe:true,protocolTimeout:60000,
  enableExtensions:['/tmp/agent-raya/dist'],args:['--no-sandbox','--disable-gpu']});
const sw=await br.waitForTarget(t=>t.url().endsWith('/background.js'),{timeout:30000});
const w=await sw.worker(); const id=new URL(sw.url()).host;
await w.evaluate(async (m,k,on)=>{ await chrome.storage.local.set({
  'nb.providers':[{id:'p1',kind:'gemini',name:'T',baseUrl:'http://localhost:8771/v1beta',models:[{name:m}]}],
  'nb.keys':{p1:k},'nb.settings':{defaultModel:{providerId:'p1',model:m},reasoning:'medium',defaultMode:'ask'},'nb.preempt':on}); },MODEL,KEY,ON);
const sess=await br.target().createCDPSession();
await sess.send('Target.createTarget',{url:'http://localhost:8775/',newWindow:true});
await new Promise(r=>setTimeout(r,1500));
const panelUrl=`chrome-extension://${id}/sidepanel.html`;
const panel=await br.newPage(); await panel.setViewport({width:1100,height:800});
await panel.goto(panelUrl,{waitUntil:'domcontentloaded'});
await new Promise(r=>setTimeout(r,1500));
// Make the fixture the active tab of the focused window, then load the panel fresh so it binds to it.
const fixtureTab = await w.evaluate(async ()=>{ const tabs=await chrome.tabs.query({}); const t=tabs.find(t=>t.url&&t.url.includes('8775'));
  await chrome.windows.update(t.windowId,{focused:true}); await chrome.tabs.update(t.id,{active:true}); return t.id; });
await panel.goto(panelUrl,{waitUntil:'domcontentloaded'});
await new Promise(r=>setTimeout(r,2500));
const bound = await panel.evaluate(()=>document.body.innerText.slice(0,80));
const ta=await panel.waitForSelector('textarea',{timeout:10000});
await panel.evaluate(()=>{ window.__t={enter:0,first:0};
  const mark=()=>{ const a=document.querySelectorAll('[data-role="assistant"]'); const last=a[a.length-1];
    if(window.__t.enter && !window.__t.first && last && last.textContent.trim().length>2) window.__t.first=performance.now(); };
  new MutationObserver(mark).observe(document.body,{subtree:true,childList:true,characterData:true}); });
const before=calls.length;
// The panel tab is in the background (the fixture is the active tab), so the box is driven with real input events
// rather than a click, which would wait for a visible page.
const setText = v => panel.evaluate(v => {
  const el = document.querySelector('textarea');
  const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
  setter.call(el, v);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, v);
for (let i = 1; i <= TEXT.length; i++) { await setText(TEXT.slice(0, i)); await new Promise(r => setTimeout(r, 70)); }
await new Promise(r=>setTimeout(r,400));
await panel.evaluate(()=>{ window.__t.enter=performance.now(); });
await panel.evaluate(() => {
  const el = document.querySelector('textarea');
  el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true }));
});
const t0=Date.now(); let res={first:0,enter:0};
for(let i=0;i<400;i++){ await new Promise(r=>setTimeout(r,100)); res=await panel.evaluate(()=>({first:window.__t.first,enter:window.__t.enter})); if(res.first) break; }
await new Promise(r=>setTimeout(r,5000));
const run=calls.slice(before);
const text=await panel.evaluate(()=>document.body.innerText.replace(/\s+/g,' '));
console.log(JSON.stringify({text:TEXT,on:ON,fixtureTab,bound,visible:res.first?Math.round(res.first-res.enter):null,
  requests:run.length, early:run.filter(c=>c.start<t0).length, firstAfterEnter: run.length?run[0].start-t0:null,
  answer:text.slice(-320)}));
await br.close(); site.close(); proxy.close();
