import puppeteer from 'puppeteer-core';
const br = await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:true,pipe:true,
  enableExtensions:['/tmp/agent-raya/dist'],args:['--no-sandbox','--disable-gpu']});
const sw = await br.waitForTarget(t=>t.url().endsWith('/background.js'),{timeout:30000});
const id = new URL(sw.url()).host;
const pg = await br.newPage(); await pg.setViewport({width:900,height:1400});
await pg.goto(`chrome-extension://${id}/options.html`,{waitUntil:'domcontentloaded'});
await new Promise(r=>setTimeout(r,2500));
const found = await pg.evaluate(()=>{
  const sw = [...document.querySelectorAll('button[role="switch"],input[type=checkbox],button[aria-label]')]
    .filter(el => (el.getAttribute('aria-label')||'').toLowerCase().includes('score the draft'));
  const card = sw[0]?.closest('div')?.parentElement;
  return { switches: sw.length, checked: sw[0]?.getAttribute('aria-checked') ?? sw[0]?.checked ?? null,
    cardText: card ? card.innerText.replace(/\s+/g,' ').slice(0,220) : null,
    before: sw[0] ? (sw[0].closest('section,div[class*="rounded"]')?.previousElementSibling?.innerText||'').slice(0,80) : null };
});
const order = await pg.evaluate(()=>[...document.querySelectorAll('h2,h3')].map(h=>h.innerText).slice(0,12));
console.log('SWITCH', JSON.stringify({found, order}));
const before = await pg.evaluate(async()=> (await chrome.storage.local.get('nb.preempt'))['nb.preempt'] ?? null);
await pg.evaluate(()=>{ const b=[...document.querySelectorAll('button[aria-label]')].find(el=>(el.getAttribute('aria-label')||'').toLowerCase().includes('score the draft')); b.click(); });
await new Promise(r=>setTimeout(r,600));
const after = await pg.evaluate(async()=> (await chrome.storage.local.get('nb.preempt'))['nb.preempt'] ?? null);
console.log('STORAGE', JSON.stringify({before, after}));
await pg.screenshot({path:'/downloads/preempt-switch.png'});
await br.close();
