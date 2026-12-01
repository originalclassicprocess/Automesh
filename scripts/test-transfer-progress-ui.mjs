import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir} from 'node:fs/promises';
const {chromium}=await import(process.env.AUTOMESH_PLAYWRIGHT_MODULE||'playwright');
const origin='http://127.0.0.1:5239';
await mkdir('.release',{recursive:true});
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5239','--strictPort'],{windowsHide:true});
vite.stderr.pipe(process.stderr);
let browser;
try{
  await Promise.race([once(vite.stdout,'data'),once(vite,'exit').then(()=>{throw Error('Vite exited');})]);
  browser=await chromium.launch(process.env.AUTOMESH_CHROMIUM_EXECUTABLE?{executablePath:process.env.AUTOMESH_CHROMIUM_EXECUTABLE}:{});
  for(const width of [320,390]){
    const context=await browser.newContext({locale:'ru-RU',viewport:{width,height:900},isMobile:true,hasTouch:true});
    await context.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
    await context.routeWebSocket('**/*',socket=>socket.close());
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin);await page.getByRole('button',{name:'Русский',exact:true}).click();
    for(const stage of ['search','progress','confirm','retry','stored']){
      await page.evaluate(async stage=>{
        const [{default:Delivery},{default:Attachment},{default:Badges},{mount,unmount}, {messageStatus}, {groupDelivery}]=await Promise.all([
          import('/src/lib/chat/MessageDelivery.svelte'),import('/src/lib/groups/GroupAttachmentCard.svelte'),
          import('/src/lib/chat/TransferBadges.svelte'),import('/node_modules/.vite/deps/svelte.js'),
          import('/src/lib/chat/message-presentation.ts'),import('/src/lib/groups/presentation.ts')]);
        for(const view of window.transferViews??[])await unmount(view);
        window.transferDialog?.remove();window.transferViews=[];
        const dialog=document.createElement('dialog');dialog.setAttribute('aria-label','Проверка передач');
        dialog.style.cssText='box-sizing:border-box;width:calc(100vw - 24px);max-width:380px;padding:12px;max-height:90vh;overflow:auto';
        document.body.append(dialog);dialog.showModal();window.transferDialog=dialog;
        const bytes=stage==='progress'||stage==='retry'?50:stage==='confirm'||stage==='stored'?100:0;
        const offer={id:'file',name:'Очень-длинное-имя-фотографии-для-проверки-границ.png',size:100,mime:'image/png',sha256:'f'.repeat(64)};
        const message={id:'file',from:'a',text:'',timestamp:1,direction:'outgoing',file:offer,fileStatus:stage==='retry'?'failed':'sending',
          fileProgress:bytes,delivery:stage==='stored'?'stored':'queued'};
        const entry={id:'file',from:'a',text:'',hash:'hash',packet:'',sentAt:1,file:offer,...stage==='stored'?{nodeFileStatus:{b:'stored'}}:{}};
        const progress={bytes,total:100,uploading:true};
        const status=groupDelivery({id:'group',title:'Group',owner:'a',members:['a','b'],keys:{},entries:[entry]},entry,'a',false,
          stage==='search'?'searching':stage==='retry'?undefined:'sending',undefined,Date.now(),progress).status;
        for(const [label,value]of [['Личный чат',messageStatus(message)],['Группа',status]]){
          const row=document.createElement('section');row.style.cssText='min-width:0;margin-bottom:12px';row.dataset.chat=label;
          const title=document.createElement('strong');title.textContent=label;row.append(title);dialog.append(row);
          window.transferViews.push(mount(Delivery,{target:row,props:{status:value,transfer:progress,onDetails:()=>{}}}));
        }
        const summary=document.createElement('div');dialog.append(summary);
        window.transferViews.push(mount(Badges,{target:summary,props:{messages:[message],onJump:()=>{}}}));
        // Three tall previews use the actual group attachment component.
        const canvas=document.createElement('canvas');canvas.width=80;canvas.height=400;
        const ctx=canvas.getContext('2d');ctx.fillStyle='#187e78';ctx.fillRect(0,0,80,400);
        const image=new Uint8Array(await(await new Promise(resolve=>canvas.toBlob(resolve))).arrayBuffer());
        for(let i=0;i<3;i++){
          const row=document.createElement('section');row.style.cssText='box-sizing:border-box;min-width:0;max-width:100%;margin-top:8px';dialog.append(row);
          window.transferViews.push(mount(Attachment,{target:row,props:{file:offer,fileReady:true,load:async()=>image.slice(),obtain:async()=>null,
            download:async()=>{},onReady:()=>{},openMedia:()=>{},loadPack:async()=>null,openPack:()=>{},saveGif:()=>{}}}));
        }
      },stage);
      const dialog=page.getByRole('dialog',{name:'Проверка передач'});
      await dialog.locator('img').first().waitFor();
      const rows=dialog.locator('section[data-chat]');
      assert.equal(await rows.locator('.transfer-ring').count(),2);
      assert.equal(await rows.locator('.delivery-status.failed').count(),0);
      const success=stage==='stored';
      assert.equal(await rows.locator('.transfer-ring.pending').count(),success?0:2);
      assert.equal(await rows.locator('.delivery-status.confirmed').count(),success?2:0);
      assert.equal(await rows.locator('.delivery-status.warning').count(),success?0:2);
      const arc=await rows.first().locator('.arc').getAttribute('stroke-dasharray');
      assert.equal(arc,(stage==='progress'||stage==='retry'?'50':stage==='search'?'12':'100')+' 100');
      if(stage==='progress'){
        assert.match(await rows.nth(1).innerText(),/50%/);
        const svg=rows.first().locator('svg'),before=await svg.evaluate(n=>getComputedStyle(n).transform);
        await page.waitForTimeout(100);assert.notEqual(await svg.evaluate(n=>getComputedStyle(n).transform),before);
        await page.emulateMedia({reducedMotion:'reduce'});
        assert.equal(await svg.evaluate(n=>getComputedStyle(n).animationName),'none');
        await page.emulateMedia({reducedMotion:'no-preference'});
      }
      assert.ok(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
      for(let index=0;index<3;index++){
        const preview=dialog.locator('.message-image').nth(index);
        await preview.scrollIntoViewIfNeeded();await preview.locator('img').waitFor();
        assert.ok(await preview.locator('img').evaluate(n=>n.getBoundingClientRect().right<=innerWidth));
      }
      await dialog.evaluate(n=>n.scrollTop=0);await dialog.locator('img').first().waitFor();
      await page.screenshot({path:`.release/transfer-${width}-${stage}.png`});
    }
    assert.deepEqual(errors,[]);await context.close();
    console.log(`Chromium ${width}: shared rings, search/retry/upload/confirmation/storage, reduced motion, three tall previews, no overflow or runtime errors.`);
  }
}finally{await browser?.close();vite.kill();}
