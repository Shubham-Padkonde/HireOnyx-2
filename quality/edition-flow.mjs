// Offline tests. No provider calls, real accounts, emails or files.
import {chromium} from 'playwright-core';
import {pathToFileURL} from 'node:url';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import process from 'node:process';
const standalone=process.env.SUMMIT_ONLY==='1';
const url=pathToFileURL(join(import.meta.dirname,'../frontend/editions/dist',standalone?'summit':'','index.html')).href;
const designs=standalone?['Summit']:['Summit','Edition','Relay','Forma','Sidekick'];
const errors=[];
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH});
try{
 for(const name of designs){
  const page=await browser.newPage({viewport:{width:1280,height:920},reducedMotion:'reduce'});
  page.setDefaultTimeout(11000);
  page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(name+' unexpected network request')});
  page.on('pageerror',err=>errors.push(name+' '+err.message.slice(0,95)));
  const button=(label)=>page.getByRole('button',{name:label}).first();
  try{
    await page.goto(url+'#design='+name);
    const root=page.locator('.edition-root');
    if(standalone){
      await root.getByText('Sample data',{exact:true}).waitFor();
      assert.equal(await page.locator('.pick').count(),0);
    }
    if(name==='Summit'){
      const open=button(/^Open roles/);
      const openLabel=await open.innerText();
      await button(/^Saved 2$/).click();
      assert.equal(await root.locator('.sm-card').count(),2);
      assert.equal(await open.innerText(),openLabel);
      await open.click();
    }
    await root.locator('input').filter({visible:true}).first().fill('Figma');
    await root.getByText('Senior Product Designer',{exact:true}).first().waitFor();
    await button(/^Filters/).click();
    await page.getByLabel('Monthly target').selectOption('200000');
    await button('Show 0 jobs').click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    assert.equal(await root.getByText('Senior Product Designer',{exact:true}).count(),0);
    await button(/^Filters/).click();
    await page.getByRole('dialog').getByText('Clear all',{exact:true}).click();
    await page.getByRole('dialog').waitFor({state:'hidden'});
    if(name==='Relay')await button('Open job details').click();
    else await root.getByText('Senior Product Designer',{exact:true}).first().click();
    await button(/^Apply/).click();
    await button('Submit sample application').click();
    await page.waitForURL(/page=applications/);
    await root.getByText('Senior Product Designer',{exact:true}).first().waitFor();
    await button(name==='Relay'?/^Hiring$/:/^Recruiter$/).click();
    if(name==='Summit'){
      const pending=page.getByRole('region',{name:'Awaiting review listings'});
      await pending.getByText('Product Manager, Payments',{exact:true}).waitFor();
      await page.getByLabel('Filter job listings').selectOption('Paused');
      assert.equal(await page.locator('.hr-board-lane').count(),1);
      await button(/Manage Data Analyst/).click();
      await button('Reopen listing').click();
      await button('Clear filters').click();
      await button(/Show [0-9]+ more/).click();
      const open=page.getByRole('region',{name:'Open listings'});
      await open.getByRole('button',{name:/Manage Data Analyst/}).click();
      await button('Pause listing').click();
      await page.getByRole('region',{name:'Paused listings'}).getByText('Data Analyst').waitFor();
    }
    await button(/Post a job|New listing/i).click();
    const dialog=page.getByRole('dialog');
    await dialog.getByLabel('Role title').fill('Experience Engineer');
    await dialog.getByLabel(/Monthly salary/).fill('93000');
    await button('Submit for review').click();
    await dialog.waitFor({state:'hidden'});
    await root.getByText('Experience Engineer',{exact:true}).first().waitFor();
    await button(name==='Relay'?/^Review$/:/^Admin$/).click();
    await button(/Experience Engineer/i).click();
    await dialog.getByRole('button',{name:'Approve',exact:true}).click();
    await dialog.waitFor({state:'hidden'});
    await button(name==='Relay'?/^Explore$/:/^Find jobs$/).click();
    await root.getByText('Experience Engineer',{exact:true}).first().waitFor();
    console.log(name,'passed search, monthly target, application, posting, approval and publication');
  }catch(err){errors.push(name+' '+String(err).slice(0,300));console.log(name,String(err).slice(0,250))}
  finally{await page.close()}
 }
}finally{await browser.close()}
assert.deepEqual(errors,[]);
