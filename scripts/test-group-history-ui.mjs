import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir } from 'node:fs/promises';
const {chromium,webkit}=await import(process.env.AUTOMESH_PLAYWRIGHT_MODULE || 'playwright');
await mkdir('.release',{recursive:true});
const origin='http://127.0.0.1:5237';
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5237','--strictPort'],{windowsHide:true});
vite.stderr.pipe(process.stderr);
try {
  await Promise.race([once(vite.stdout,'data'),once(vite,'exit').then(()=>{throw Error('Vite exited');})]);
  for(const [engine,width] of [[chromium,320],[webkit,390]]) {
    const browser=await engine.launch(engine===chromium && process.env.AUTOMESH_CHROMIUM_EXECUTABLE ? {executablePath:process.env.AUTOMESH_CHROMIUM_EXECUTABLE}:{});
    try {
      const context=await browser.newContext({locale:'ru-RU',viewport:{width,height:900},isMobile:true,hasTouch:true});
      await context.routeWebSocket('**/*',socket=>socket.close());
      await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
      const page=await context.newPage(), errors=[];
      page.on('pageerror',error=>errors.push(error.message));
      await page.goto(origin); await page.getByRole('button',{name:'Русский',exact:true}).click();
      const password='Synthetic-history-browser-fixture';
      const expected=await page.evaluate(async password=>{
        const {accountFromMnemonic}=await import('/src/lib/application/account.ts');
        const {saveVault}=await import('/src/lib/vault/vault.ts');
        const {createIdentityMetadata}=await import('/src/lib/identity/metadata.ts');
        const {deriveChatStoreKey,saveLocalSessionData}=await import('/src/lib/chat/local-store.ts');
        const {GroupController}=await import('/src/lib/groups/GroupController.ts');
        const {restoreGroups}=await import('/src/lib/groups/storage.ts');
        const phrases=['abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
          'legal winner thank year wave sausage worth useful legal winner thank yellow'];
        const accounts=await Promise.all(phrases.map(phrase=>accountFromMnemonic(phrase,1)));
        const states=[[],[]], controllers=[];let direct=true;
        for(const [index,account] of accounts.entries()) controllers.push(new GroupController({self:account.accountId,identity:account.provider,
          active:()=>true,contact:()=>true,allowed:()=>true,rooms:()=>states[index],
          save:async rooms=>{states[index]=restoreGroups(structuredClone(rooms));},
          transport:{ready:()=>direct,send:async(_peer,frame)=>{if(direct)queueMicrotask(()=>void controllers[1-index].receive(account.accountId,frame));}}}));
        const wait=async predicate=>{const end=performance.now()+15000;while(!predicate()){if(performance.now()>end)throw Error('MLS init timeout');await new Promise(r=>setTimeout(r,20));}};
        const id=await controllers[0].create('История 400',[accounts[1].accountId]);
        await wait(()=>states[1][0]);await controllers[1].accept(id);await wait(()=>states.every(([room])=>room.mls));
        await controllers[0].send(id,'seed');await wait(()=>states[1][0].entries.length===1);
        direct=false;await Promise.all(controllers.map(c=>c.settled()));
        const seed=states[0][0].entries[0];
        // Presentation fixture. Real long-history MLS transport is covered by history.test.ts.
        const entries=Array.from({length:400},(_,i)=>({...seed,id:crypto.randomUUID(),text:'История '+String(i+1).padStart(3,'0'),
          hash:(i+1).toString(16).padStart(64,'0'),sentAt:Date.now()-400000+i*1000,unread:undefined,receivedBy:[accounts[1].accountId]}));
        states[0][0].entries=entries;
        await controllers[0].actOnMessage(id,{kind:'pin',targetId:entries[0].id});
        const account=accounts[0];
        await saveVault(new TextEncoder().encode(phrases[0]),password,createIdentityMetadata(1),true);
        await saveLocalSessionData(await deriveChatStoreKey(account.identitySeed,account.accountId),account.accountId,{
          selfNickname:'История',autoLockMinutes:0,readReceiptsEnabled:false,peerReadPreferences:{},declaredNames:{},peerPublicKeys:{},
          aliases:{[accounts[1].accountId]:'Участник'},chats:{order:[accounts[1].accountId],byPeer:{[accounts[1].accountId]:{messages:[],contact:'accepted'}}},
          experimentalGroups:states[0],
        },new Map());
        controllers.forEach(c=>c.close());accounts.forEach(a=>{a.identitySeed.fill(0);a.provider.dispose();});
        return {first:entries[0].id,last:entries.at(-1).id};
      },password);
      async function login(){await page.reload();await page.getByLabel('Пароль',{exact:true}).fill(password);await page.getByRole('button',{name:'Войти',exact:true}).click();}
      async function open(){await page.getByRole('navigation',{name:'Все чаты'}).getByRole('button',{name:/^История 400/}).click();}
      await login();await open();
      const log=page.getByRole('log',{name:'Переписка группы'}),composer=page.getByRole('textbox',{name:'Сообщение группе'});
      await log.getByText('История 400',{exact:true}).waitFor();
      assert.equal(await log.locator('[data-chat-message-id]').count(),64);
      const earlier=log.getByRole('button',{name:'Загрузить предыдущие сообщения'});
      await earlier.click();assert.equal(await log.locator('[data-chat-message-id]').count(),128);
      await log.evaluate(node=>node.scrollTop=0);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const anchor=await log.locator('[data-chat-message-id]').first().evaluate(node=>({id:node.dataset.chatMessageId,top:node.getBoundingClientRect().top}));
      await earlier.click();assert.equal(await log.locator('[data-chat-message-id]').count(),192);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const after=await log.locator('[data-chat-message-id="'+anchor.id+'"]').boundingBox();
      assert.ok(Math.abs(after.y-anchor.top)<2,'prepend moved the existing viewport '+JSON.stringify({anchor,after}));
      await page.getByRole('button',{name:/Закреплённые сообщения\s+1$/}).click();
      await page.getByRole('dialog',{name:'Закреплённые сообщения'}).getByRole('button',{name:/История 001/}).click();
      await log.locator('[data-chat-message-id="'+expected.first+'"] .highlighted').waitFor();
      const first=log.locator('[data-chat-message-id="'+expected.first+'"]');
      await first.getByRole('button',{name:'Ответить на сообщение',exact:true}).click();
      await composer.fill('Сохранённый черновик @Уча');
      await page.getByRole('option',{name:'Участник',exact:true}).click();
      await page.waitForTimeout(600);
      await page.getByRole('button',{name:'Все чаты',exact:true}).click();await open();
      assert.equal((await composer.inputValue()).trim(),'Сохранённый черновик @Участник');
      await login();await open();
      assert.equal((await composer.inputValue()).trim(),'Сохранённый черновик @Участник');
      await page.locator('.composer-reply').filter({hasText:'История 001'}).waitFor();
      const restoredDraft=await page.evaluate(async()=>{
        const {accountFromMnemonic}=await import('/src/lib/application/account.ts');
        const {deriveChatStoreKey,loadLocalChatData}=await import('/src/lib/chat/local-store.ts');
        const a=await accountFromMnemonic('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about');
        const data=await loadLocalChatData(await deriveChatStoreKey(a.identitySeed,a.accountId),a.accountId);
        a.identitySeed.fill(0);a.provider.dispose();return data.experimentalGroups[0].composerDraft;
      });
      assert.equal(restoredDraft.mentions.length,1);assert.equal(restoredDraft.replyTo,expected.first);
      await page.getByRole('button',{name:'Отправить сообщение',exact:true}).click();
      await log.locator('[data-chat-message-id]').filter({hasText:'Сохранённый черновик'}).waitFor();
      assert.equal(await composer.inputValue(),'');
      await page.waitForTimeout(500);await login();await open();
      assert.equal(await composer.inputValue(),'');
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      assert.equal(errors.length,0,errors.join('\n'));
      await page.screenshot({path:'.release/0537-history-'+width+'.png'});
      console.log(engine.name(),width,'PASS: 400 retained, 64/128/192 pages, anchor, old pin/reply, navigation + reload draft, send clearing, no overflow/errors');
    } finally {await browser.close();}
  }
} finally {vite.kill();}
