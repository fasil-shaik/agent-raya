// Page-aware early starts: a command about the page must never be answered by an early start, a plain question must
// still be faster. Real Chrome, real model, a real page open in the tab.
import puppeteer from 'puppeteer-core';
import http from 'http';
import { readFileSync } from 'node:fs';
const KEY = process.env.KEY || readFileSync('/home/sandbox/.vault/gemini-api-key-raya-test-f29abc/password','utf8').trim();
const MODEL = 'gemini-3.5-flash-lite', UP = 'https://generativelanguage.googleapis.com';
const PAUSE = 400;
const PLAIN = 'What is the capital of France, and how many people live there?';
const ABOUT_PAGE = 'Summarise this page in one sentence.';
const plan = [
  { text: ABOUT_PAGE, on: true }, { text: ABOUT_PAGE, on: true }, { text: ABOUT_PAGE, on: true },
  { text: ABOUT_PAGE, on: false },
  { text: PLAIN, on: true }, { text: PLAIN, on: true }, { text: PLAIN, on: true },
];

const site = http.createServer((q,r)=>{ r.writeHead(200,{'content-type':'text/html'});
  r.end(`<!doctype html><title>Lisbon Cat Shelter</title><body style="font:24px sans-serif">
  <h1>Lisbon Cat Shelter</h1><p>We have 14 cats available for adoption this month.</p>
  <p>The adoption fee is 60 euros. We are open Tuesday to Saturday, 10:00 to 18:00.</p>
  <p>Our address is Rua das Flores 22, Lisbon.</p></body>`);
}).listen(8774);

const calls = [];
const proxy = http.createServer((q,r)=>{ let b=''; q.on('data',d=>b+=d); q.on('end',async()=>{
  const rec = { start: Date.now(), firstByte: 0 };
  calls.push(rec);
  const res = await fetch(UP+q.url,{method:'POST',headers:{'content-type':'application/json','x-goog-api-key':KEY},body:b});
  r.writeHead(res.status,{'content-type':res.headers.get('content-type')||'application/json'});
  const reader = res.body.getReader();
  for(;;){ const {done,value}=await reader.read(); if(done) break;
    if(!rec.firstByte) rec.firstByte=Date.now();
    r.write(Buffer.from(value)); }
  r.end();
});}).listen(8770);

const out = [];
for (const step of plan) {
  const br = await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,pipe:true,
    enableExtensions:['/tmp/agent-raya/dist'],args:['--no-sandbox','--disable-gpu']});
  const sw = await br.waitForTarget(t=>t.url().endsWith('/background.js'),{timeout:30000});
  const w = await sw.worker(); const id = new URL(sw.url()).host;
  await w.evaluate(async (m,k,on)=>{ await chrome.storage.local.set({
    'nb.providers':[{id:'p1',kind:'gemini',name:'T',baseUrl:'http://localhost:8770/v1beta',models:[{name:m}]}],
    'nb.keys':{p1:k}, 'nb.settings':{defaultModel:{providerId:'p1',model:m},reasoning:'medium',defaultMode:'ask'},
    'nb.preempt': on }); }, MODEL, KEY, step.on);
  const sess = await br.target().createCDPSession();
  await sess.send('Target.createTarget',{url:'http://localhost:8774/', newWindow:true});
  await new Promise(r=>setTimeout(r,1500));
  const fixture = (await br.pages()).find(p=>p.url().includes('8774'));
  const panel = await br.newPage(); await panel.setViewport({width:1100,height:800});
  await panel.goto(`chrome-extension://${id}/sidepanel.html`,{waitUntil:'domcontentloaded'});
  await new Promise(r=>setTimeout(r,1500));
  // The panel binds to the tab that is active when it loads: the fixture has to be the active one.
  await fixture.bringToFront();
  await new Promise(r=>setTimeout(r,400));
  await panel.reload({waitUntil:'domcontentloaded'});
  await new Promise(r=>setTimeout(r,2500));
  const ta = await panel.waitForSelector('textarea',{timeout:10000});
  const before = calls.length;
  await panel.evaluate(()=>{ window.__t={enter:0,first:0};
    const mark = () => { const a=document.querySelectorAll('[data-role="assistant"]');
      const last=a[a.length-1]; if(window.__t.enter && !window.__t.first && last && last.textContent.trim().length>2) window.__t.first=performance.now(); };
    new MutationObserver(mark).observe(document.body,{subtree:true,childList:true,characterData:true}); });
  await ta.click();
  await ta.type(step.text,{delay:70});
  const typed = Date.now();
  await new Promise(r=>setTimeout(r,PAUSE));
  await panel.evaluate(()=>{ window.__t.enter=performance.now(); });
  await panel.keyboard.press('Enter');
  const t0 = Date.now();
  let res={first:0,enter:0};
  for(let i=0;i<400;i++){ await new Promise(r=>setTimeout(r,100));
    res = await panel.evaluate(()=>({first:window.__t.first, enter:window.__t.enter}));
    if(res.first) break; }
  await new Promise(r=>setTimeout(r,4000));
  const run = calls.slice(before);
  const early = run.filter(c => c.start < t0);
  const text = await panel.evaluate(()=>document.body.innerText.replace(/\s+/g,' '));
  out.push({ text: step.text, on: step.on, visible: res.first ? Math.round(res.first-res.enter) : null,
    requests: run.length, earlyRequests: early.length,
    firstRequestAfterEnter: run.length ? run[0].start - t0 : null,
    answer: text.slice(text.indexOf('Raya')>=0?0:0).slice(-260) });
  console.log(JSON.stringify({...out[out.length-1], answer: undefined}), out[out.length-1].answer.slice(-140));
  await br.close();
}
console.log('RESULT '+JSON.stringify(out));
site.close(); proxy.close();
