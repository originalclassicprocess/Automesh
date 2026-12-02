import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir} from 'node:fs/promises';
const {chromium}=await import(process.env.AUTOMESH_PLAYWRIGHT_MODULE||'playwright');
const origin='http://127.0.0.1:5240';await mkdir('.release',{recursive:true});
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5240','--strictPort'],{windowsHide:true});
vite.stderr.pipe(process.stderr);let browser;
try{
  await Promise.race([once(vite.stdout,'data'),once(vite,'exit').then(()=>{throw Error('Vite exited');})]);
  browser=await chromium.launch(process.env.AUTOMESH_CHROMIUM_EXECUTABLE?{executablePath:process.env.AUTOMESH_CHROMIUM_EXECUTABLE}:{});
  for(const width of [320,390]){
    const context=await browser.newContext({locale:'ru-RU',viewport:{width,height:900},isMobile:true,hasTouch:true});
    await context.routeWebSocket('**/*',socket=>socket.close());
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto(origin);await page.getByRole('button',{name:'Русский',exact:true}).click();
    const password='Synthetic-group-controls-browser-fixture';
    const expected=await page.evaluate(async password=>{
      const {accountFromMnemonic}=await import('/src/lib/application/account.ts');
      const {saveVault}=await import('/src/lib/vault/vault.ts');
      const {createIdentityMetadata}=await import('/src/lib/identity/metadata.ts');
      const {deriveChatStoreKey,saveLocalSessionData}=await import('/src/lib/chat/local-store.ts');
      const {GroupController}=await import('/src/lib/groups/GroupController.ts');
      const {restoreGroups}=await import('/src/lib/groups/storage.ts');
      const {groupFileStorageId}=await import('/src/lib/groups/attachments.ts');
      const phrases=['abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
        'legal winner thank year wave sausage worth useful legal winner thank yellow',
        'letter advice cage absurd amount doctor acoustic avoid letter advice cage above'];
      const accounts=await Promise.all(phrases.map(accountFromMnemonic)),states=[[],[],[]],files=[new Map(),new Map(),new Map()],controllers=[];
      let direct=true;
      for(const [index,account]of accounts.entries())controllers.push(new GroupController({self:account.accountId,identity:account.provider,
        active:()=>true,contact:()=>true,allowed:()=>true,nodeEnabled:()=>true,rooms:()=>states[index],
        save:async(rooms,file)=>{states[index]=restoreGroups(structuredClone(rooms));if(file)files[index].set(groupFileStorageId(file.group,file.hash),file.bytes.slice());},
        files:{read:async(group,hash)=>files[index].get(groupFileStorageId(group,hash))?.slice()??null,write:async()=>{}},
        transport:{ready:()=>direct,send:async(peer,frame)=>{if(direct){const other=accounts.findIndex(a=>a.accountId===peer);queueMicrotask(()=>void controllers[other].receive(account.accountId,frame));}}},
      }));
      const wait=async predicate=>{const end=performance.now()+15000;while(!predicate()){if(performance.now()>end)throw Error('MLS fixture timeout');await new Promise(r=>setTimeout(r,20));}};
      const group=await controllers[0].create('Пакет действий',accounts.slice(1).map(a=>a.accountId));
      await wait(()=>states.slice(1).every(([room])=>!!room));await controllers[1].accept(group);await controllers[2].accept(group);
      await wait(()=>states.every(([room])=>!!room.mls));
      const text=await controllers[0].send(group,'Отмена после одного получателя');
      const canvas=document.createElement('canvas');canvas.width=80;canvas.height=400;
      const paint=canvas.getContext('2d');paint.fillStyle='#187e78';paint.fillRect(0,0,80,400);
      const bytes=new Uint8Array(await(await new Promise(resolve=>canvas.toBlob(resolve))).arrayBuffer());
      const file=await controllers[0].send(group,'Архив-для-удаления.png',undefined,{bytes,name:'Архив-для-удаления.png',mime:'image/png'});
      await wait(()=>states.every(([room])=>room.entries.length>=2));direct=false;await Promise.all(controllers.map(c=>c.settled()));
      const room=states[0][0];room.entries=room.entries.map(entry=>entry.id===text?{...entry,receivedBy:[accounts[1].accountId],receipts:entry.receipts?.filter(r=>r.by===accounts[1].accountId)}:
        {...entry,fileReceivedBy:[],nodeFileStatus:Object.fromEntries(accounts.slice(1).map(a=>[a.accountId,'canceled']))});
      const account=accounts[0];await saveVault(new TextEncoder().encode(phrases[0]),password,createIdentityMetadata(),true);
      await saveLocalSessionData(await deriveChatStoreKey(account.identitySeed,account.accountId),account.accountId,{
        selfNickname:'Контроль',autoLockMinutes:0,autoReceiveFilesEnabled:false,readReceiptsEnabled:false,peerReadPreferences:{},declaredNames:{},peerPublicKeys:{},
        aliases:Object.fromEntries(accounts.slice(1).map((a,i)=>[a.accountId,'Участник '+(i+1)])),
        chats:{order:accounts.slice(1).map(a=>a.accountId),byPeer:Object.fromEntries(accounts.slice(1).map(a=>[a.accountId,{messages:[],contact:'accepted'}]))},experimentalGroups:states[0],
      },files[0]);
      controllers.forEach(c=>c.close());accounts.forEach(a=>{a.identitySeed.fill(0);a.provider.dispose();});
      return {text,file,hash:room.entries.find(e=>e.id===file).hash,group};
    },password);
    async function login(){await page.reload();await page.getByLabel('Пароль',{exact:true}).fill(password);await page.getByRole('button',{name:'Войти',exact:true}).click();}
    async function open(){await page.getByRole('navigation',{name:'Все чаты'}).getByRole('button',{name:/^Пакет действий/}).click();}
    async function stored(){return page.evaluate(async fileKey=>{
      const {accountFromMnemonic}=await import('/src/lib/application/account.ts');
      const {deriveChatStoreKey,loadLocalChatData,loadLocalFileData}=await import('/src/lib/chat/local-store.ts');
      const a=await accountFromMnemonic('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about');
      const key=await deriveChatStoreKey(a.identitySeed,a.accountId),data=await loadLocalChatData(key,a.accountId);
      const room=data.experimentalGroups[0];const bytes=await loadLocalFileData(key,a.accountId,fileKey);
      a.identitySeed.fill(0);a.provider.dispose();return {room,hasFile:!!bytes};
    },`group-file:${expected.group}:${expected.hash}`);}
    await login();await open();
    const log=page.getByRole('log',{name:'Переписка группы'}),row=id=>log.locator(`[data-chat-message-id="${id}"]`);
    async function menu(id){await row(id).getByRole('button',{name:'Действия с сообщением',exact:true}).click();return page.getByRole('dialog',{name:'Действия с сообщением',exact:true});}
    const textMenu=await menu(expected.text);
    await textMenu.getByRole('button',{name:'Подробнее о статусе',exact:true}).waitFor();
    await textMenu.getByRole('button',{name:'Остановить передачу',exact:true}).click();
    const cancel=page.getByRole('dialog',{name:'Остановить передачу',exact:true});
    await cancel.getByText(/Уже получили 1\/2/).waitFor();
    assert.match(await cancel.innerText(),/не удалит их копии/);
    assert.ok(await cancel.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
    await page.screenshot({path:`.release/0540-cancel-${width}.png`});
    await cancel.getByRole('button',{name:'Остановить передачу',exact:true}).click();await cancel.waitFor({state:'detached'});
    assert.equal((await stored()).room.entries.find(e=>e.id===expected.text).transferStopped,true);
    await (await menu(expected.text)).getByRole('button',{name:'Отправить снова',exact:true}).click();
    await page.waitForTimeout(300);assert.equal((await stored()).room.entries.find(e=>e.id===expected.text).transferStopped,undefined);
    assert.equal(await row(expected.text).count(),1);
    await (await menu(expected.file)).getByRole('button',{name:'Отправить снова',exact:true}).click();
    await page.waitForTimeout(500);const repeated=await stored();
    assert.equal(repeated.room.entries.length,3);assert.equal(repeated.room.entries.find(e=>e.id===expected.file).transferStopped,true);
    const newId=repeated.room.entries.find(e=>e.id!==expected.text&&e.id!==expected.file).id;
    await (await menu(expected.file)).getByRole('button',{name:'Удалить у меня',exact:true}).click();
    const remove=page.getByRole('dialog',{name:'Удалить у меня',exact:true});
    await remove.getByRole('button',{name:'Удалить у меня',exact:true}).click();await row(expected.file).waitFor({state:'detached'});
    const deleted=await stored();assert.equal(deleted.hasFile,false);assert.equal(deleted.room.entries.find(e=>e.id===expected.file).hidden,true);
    assert.equal(deleted.room.entries.find(e=>e.id===expected.file).file,undefined);
    await page.getByRole('button',{name:'Выбрать сообщения',exact:true}).click();
    await row(expected.text).locator('.message-select').click();await row(newId).locator('.message-select').click();
    const toolbar=page.getByRole('region',{name:'Действия с выбранными сообщениями'});
    await toolbar.getByLabel('Другие действия с выбранными сообщениями').click();
    await toolbar.getByRole('button',{name:'Остановить передачу · 2',exact:true}).click();
    const bulk=page.getByRole('dialog',{name:'Остановить передачу',exact:true});
    assert.equal(await bulk.locator('.cancel-summary').count(),2);
    await bulk.getByRole('button',{name:'Остановить передачу',exact:true}).click();await bulk.waitFor({state:'detached'});
    await login();await open();assert.equal(await row(expected.file).count(),0);
    const resumed=await stored();assert.equal(resumed.room.entries.filter(e=>!e.hidden&&e.transferStopped).length,2);
    // Presentation fixture for the race in which the last recipient has already
    // saved the message before the user opens cancellation.
    await page.reload();
    await page.evaluate(async id=>{
      const {accountFromMnemonic}=await import('/src/lib/application/account.ts');
      const {deriveChatStoreKey,loadLocalChatData,saveLocalChatData}=await import('/src/lib/chat/local-store.ts');
      const a=await accountFromMnemonic('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about');
      const key=await deriveChatStoreKey(a.identitySeed,a.accountId),data=await loadLocalChatData(key,a.accountId),room=data.experimentalGroups[0];
      room.entries=room.entries.map(e=>e.id===id?{...e,transferStopped:undefined,receivedBy:room.members.filter(peer=>peer!==e.from)}:e);
      await saveLocalChatData(key,a.accountId,data);a.identitySeed.fill(0);a.provider.dispose();
    },expected.text);
    await login();await open();await (await menu(expected.text)).getByRole('button',{name:'Остановить передачу',exact:true}).click();
    const already=page.getByRole('dialog',{name:'Остановить передачу',exact:true});
    await already.getByText(/Уже получили 2\/2/).waitFor();assert.match(await already.innerText(),/Все получатели уже сохранили/);
    await already.getByRole('button',{name:'Остановить передачу',exact:true}).click();await already.waitFor({state:'detached'});
    await row(expected.text).locator('.delivery-status').filter({hasText:'Получено всеми'}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));assert.deepEqual(errors,[]);
    await page.screenshot({path:`.release/0540-controls-${width}.png`});await context.close();
    console.log(`Chromium ${width}: actual group menu, received-copy warning, stop/retry, new terminal object, local file deletion, bulk stop, reload persistence, no overflow/errors.`);
  }
}finally{await browser?.close();vite.kill();}
