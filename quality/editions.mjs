// Local-only design comparison. Uses the compiled, fully self-contained HTML.
import {chromium} from 'playwright-core';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import {mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import axe from 'axe-core';
import process from 'node:process';
const url=pathToFileURL(join(import.meta.dirname,'../frontend/editions/dist/index.html')).href;
const designs=['Summit','Edition','Relay','Forma','Sidekick'];
const scenarios=['jobs','detail','applications','recruiter','admin'];
const sizes=process.env.WIDTHS?.split(',').map(Number)||[1440,390,820,320];
const output=process.env.QA_SNAPSHOTS;
if(output)mkdirSync(output,{recursive:true});
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
const problems=[];
try{
  for(const width of sizes){
    const phone=width<=710;
    const page=await browser.newPage({viewport:{width,height:({320:740,390:844,820:1080,1440:960})[width]||915}, reducedMotion:'reduce'});
    page.setDefaultTimeout(14000);
    page.on('pageerror',error=>problems.push(['exception',error.message.slice(0,130)]));
    page.on('request',r=>{if(/^https?:/.test(r.url()))problems.push('Unexpected HTTP request')});
    const audit=process.env.CHECK_A11Y==='1';
    for(const scene of scenarios){
      await page.goto('about:blank');
      await page.goto(url+'#page='+scene);
      if(audit)await page.addScriptTag({content:axe.source});
      for(const [i,design] of designs.entries()){
        if(phone)await page.locator('.pick-mobile select').selectOption(String(i));
        else await page.locator('.pick nav button').nth(i).click();
        await page.locator('.edition-root[data-edition="'+design+'"]').waitFor();
        await page.evaluate(()=>document.fonts.ready);
        await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        const id=width+'-'+design+'-'+scene;
        const metrics=await page.evaluate(()=>({
          w:document.documentElement.scrollWidth,content:document.querySelector('.edition-root').innerText.length,
          clips:[...document.querySelectorAll('.edition-root button')].filter(n=>n.clientWidth&&n.scrollWidth>n.clientWidth+4&&getComputedStyle(n).overflowX!=='visible').map(n=>n.className).slice(0,4)
        }));
        if(metrics.w>width+1||metrics.content<68)problems.push([id,metrics]);
        if(metrics.clips.length)console.log('Review text fit',id,metrics.clips);
        if(output)await page.screenshot({path:join(output,id+'.png'),animations:'disabled'});
        if(audit){
          const errors=await page.evaluate(async()=>{const r=await window.axe.run(document,{runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa','wcag22aa']}});return r.violations.map(x=>[x.id,x.nodes.slice(0,4).map(t=>t.target.join(' '))])});
          if(errors.length)problems.push([id,errors]);
        }
        if(scene==='jobs'){
          const control=page.locator('.edition-root').getByRole('switch',{name:'Dark mode'}).or(page.locator('.fm-icon[aria-label*="mode"]')).first();
          const root=page.locator('.edition-root');
          const before=await root.getAttribute('data-tone');
          await control.click();
          assert.notEqual(await root.getAttribute('data-tone'),before);
          if(output)await page.screenshot({path:join(output,id+'-alternate.png'),animations:'disabled'});
          if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1))problems.push([id,'alternate overflow']);
          await control.click();
        }
      }
      console.log(width,scene,problems.length);
    }
    await page.close();
  }
}finally{await browser.close()}
console.log(JSON.stringify(problems));
assert.deepEqual(problems,[]);
