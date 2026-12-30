// Enter to first visible answer, with the preemptive start off and on. Real Chrome, real model, same question.
import puppeteer from 'puppeteer-core';
import http from 'http';
import { readFileSync } from 'node:fs';
const KEY = process.env.KEY || readFileSync('/home/sandbox/.vault/gemini-api-key-raya-test-f29abc/password','utf8').trim();
const MODEL = 'gemini-3.5-flash-lite', UP = 'https://generativelanguage.googleapis.com';
const QUESTION = 'What is the capital of France, and how many people live there?';
const PAUSE = 400;   // the pause between the last character and Enter
const runs = process.argv[2] === 'on' ? [true,true,true] : process.argv[2] === 'off' ? [false,false,false] : [false,false,false,true,true,true];

const site = http.createServer((q,r)=>{ r.writeHead(200,{'content-type':'text/html'});
  r.end(`<!doctype html><title>Raya Preempt Fixture</title><body style="font:28px sans-serif"><h1>Notes</h1><p>Nothing to do here.</p></body>`);
}).listen(8773);

const calls = [];
const proxy = http.createServer((q,r)=>{ let b=''; q.on('data',d=>b+=d); q.on('end',async()=>{
  const rec = { start: Date.now(), firstByte: 0, end: 0 };
  calls.push(rec);
  const res = await fetch(UP+q.url,{method:'POST',headers:{'content-type':'application/json','x-goog-api-key':KEY},body:b});
  r.writeHead(res.status,{'content-type':res.headers.get('content-type')||'application/json'});
  const reader = res.body.getReader();
  for(;;){ const {done,value}=await reader.read(); if(done) break;
    if(!rec.firstByte) rec.firstByte=Date.now();
    r.write(Buffer.from(value)); }
  rec.end=Date.now(); r.end();
});}).listen(8769);

const out = [];
for (const on of runs) {
  const br = await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,pipe:true,
    enableExtensions:['/tmp/agent-raya/dist'],args:['--no-sandbox','--disable-gpu']});
  const sw = await br.waitForTarget(t=>t.url().endsWith('/background.js'), {timeout:30000});
  const w = await sw.worker(); const id = new URL(sw.url()).host;
  await w.evaluate(async (m,k,on)=>{ await chrome.storage.local.set({
    'nb.providers':[{id:'p1',kind:'gemini',name:'T',baseUrl:'http://localhost:8769/v1beta',models:[{name:m}]}],
    'nb.keys':{p1:k}, 'nb.settings':{defaultModel:{providerId:'p1',model:m},reasoning:'medium',defaultMode:'ask'},
    'nb.preempt': on }); }, MODEL, KEY, on);
  const sess = await br.target().createCDPSession();
  await sess.send('Target.createTarget',{url:'http://localhost:8773/', newWindow:true});
  await new Promise(r=>setTimeout(r,1200));
  const panel = await br.newPage(); await panel.setViewport({width:1100,height:800});
  await panel.goto(`chrome-extension://${id}/sidepanel.html`,{waitUntil:'domcontentloaded'});
  await new Promise(r=>setTimeout(r,2500));
  const ta = await panel.waitForSelector('textarea',{timeout:10000});
  // Warm the weights and the connection before the measured run, so run one is not paying for the download.
  const before = calls.length;
  await panel.evaluate(()=>{ window.__t={enter:0,first:0};
    const mark = () => { const a=document.querySelectorAll('[data-role="assistant"]');
      const last=a[a.length-1]; if(window.__t.enter && !window.__t.first && last && last.textContent.trim().length>2) window.__t.first=performance.now(); };
    new MutationObserver(mark).observe(document.body,{subtree:true,childList:true,characterData:true}); });
  await ta.click();
  await ta.type(QUESTION,{delay:70});
  await new Promise(r=>setTimeout(r,PAUSE));
  await panel.evaluate(()=>{ window.__t.enter=performance.now(); });
  await panel.keyboard.press('Enter');
  const t0=Date.now();
  let res=null;
  for(let i=0;i<300;i++){ await new Promise(r=>setTimeout(r,100));
    res = await panel.evaluate(()=>({first:window.__t.first, enter:window.__t.enter}));
    if(res.first) break; }
  await new Promise(r=>setTimeout(r,4000));
  const run = calls.slice(before);
  out.push({ on, visible: res.first ? Math.round(res.first-res.enter) : null,
    requests: run.length, earlyStart: run.length ? run[0].start - t0 : null,
    firstByte: run.length ? run[0].firstByte - t0 : null,
    panel: (await panel.evaluate(()=>document.body.innerText.replace(/\s+/g,' '))).slice(-180) });
  console.log(JSON.stringify(out[out.length-1]));
  await br.close();
}
console.log('RESULT '+JSON.stringify(out));
site.close(); proxy.close();
