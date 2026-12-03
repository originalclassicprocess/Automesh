import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir} from 'node:fs/promises';
const {chromium}=await import(process.env.AUTOMESH_PLAYWRIGHT_MODULE||'playwright');
const origin='http://127.0.0.1:5238';
await mkdir('.release',{recursive:true});
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5238','--strictPort'],{windowsHide:true});
vite.stderr.pipe(process.stderr);
let browser;
try{
 await Promise.race([once(vite.stdout,'data'),once(vite,'exit').then(()=>{throw Error('Vite exited');})]);
 browser=await chromium.launch(process.env.AUTOMESH_CHROMIUM_EXECUTABLE?{executablePath:process.env.AUTOMESH_CHROMIUM_EXECUTABLE}:{});
 for(const width of [320,390]){
  const context=await browser.newContext({locale:'ru-RU',viewport:{width,height:800},isMobile:true,hasTouch:true});
  await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
  await context.routeWebSocket('**/*',socket=>socket.close());
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(origin);try{await page.getByRole('button',{name:'Русский',exact:true}).click();}catch(e){console.log('Browser errors:',errors);console.log((await page.locator('body').innerText()).slice(0,1200));await page.screenshot({path:'.release/0544-quota-start-failure.png'});throw e;}
  for(const kind of ['messages','files']){
   await page.evaluate(async kind=>{
    const [{default:Quota},{mount,unmount}]=await Promise.all([import('/src/lib/node/NodeQuotaDetails.svelte'),import('/node_modules/.vite/deps/svelte.js')]);
    if(window.quota){await unmount(window.quota);window.quotaDialog.remove();}
    const dialog=document.createElement('dialog');dialog.style.cssText='box-sizing:border-box;width:calc(100vw - 24px);max-width:380px;padding:12px';document.body.append(dialog);dialog.showModal();
    const quota={protocol:'automesh-queue-quota-v1',profileMessages:3,profileMessageLimit:100,profileMessageBytes:3000,profileMessageByteLimit:4194304,nodeMessages:3,nodeMessageLimit:1000,nodeRecords:3,nodeRecordLimit:2000,
     profileFiles:2,profileFileLimit:16,profileFileBytes:100000,nodeFiles:2,nodeFileLimit:128,reservedBytes:110000,maxBytes:67108864,
     groupObjects:3,groupOwn:2,groupRelayed:1,groupFileOwn:1,groupFileRelayed:1};
    window.quotaDialog=dialog;window.quota=mount(Quota,{target:dialog,props:{kind,snapshot:{checkedAt:Date.now(),messages:3,quota,groupState:{protocol:'automesh-group-state-v1',objects:17,bytes:2048,maxBytes:8388608,profileMaxBytes:4194304,objectLimit:2048}}}});
   },kind);
   const dialog=page.getByRole('dialog');await dialog.getByText('Сохранено за участников',{exact:true}).waitFor();
   await dialog.getByText('Состав и состояние групп',{exact:true}).waitFor();
   assert.match(await dialog.innerText(),/один слот для всех получателей/);
   assert.match(await dialog.innerText(),/первого загрузившего/);
   assert.match(await dialog.innerText(),kind==='messages'?/Конверты профиля\s+3 \/ 100/:/Файлы профиля\s+2 \/ 16/);
   assert.match(await dialog.innerText(),kind==='messages'?/Своих сообщений из групп\s+2/:/Свои файлы в группах\s+1/);
   assert.match(await dialog.innerText(),/Сохранено за участников\s+1/);
   assert.ok(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   await page.screenshot({path:`.release/0538-quota-${kind}-${width}.png`});
  }
  assert.deepEqual(errors,[]);await context.close();console.log(`Chromium ${width}: own/relayed message and file quotas, explanation, no overflow or runtime errors.`);
 }
}finally{await browser?.close();vite.kill();}
