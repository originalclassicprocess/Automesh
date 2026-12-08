import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdir} from 'node:fs/promises';
const {chromium}=await import(process.env.AUTOMESH_PLAYWRIGHT_MODULE||'playwright');
const origin='http://127.0.0.1:5241';await mkdir('.release',{recursive:true});
const vite=spawn(process.execPath,['node_modules/vite/bin/vite.js','--host','127.0.0.1','--port','5241','--strictPort'],{windowsHide:true});
vite.stderr.pipe(process.stderr);let browser;
try{
  await Promise.race([once(vite.stdout,'data'),once(vite,'exit').then(()=>{throw Error('Vite exited');})]);
  browser=await chromium.launch({...(process.env.AUTOMESH_CHROMIUM_EXECUTABLE?{executablePath:process.env.AUTOMESH_CHROMIUM_EXECUTABLE}:{}),args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
  for(const width of process.env.AUTOMESH_UI_WIDTH ? [Number(process.env.AUTOMESH_UI_WIDTH)] : [320,390]){
    const context=await browser.newContext({locale:'ru-RU',viewport:{width,height:900},isMobile:true,hasTouch:true});
    await context.routeWebSocket('**/*',socket=>socket.close());
    await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    const page=await context.newPage(),errors=[];page.on('pageerror',e=>{errors.push(e.stack||e.message);console.error('PAGE ERROR',e.stack||e.message);});
    await page.goto(origin); try { await page.getByRole('button',{name:'Русский',exact:true}).click({timeout:10000}); } catch(e) { console.error('INITIAL UI',await page.locator('body').innerText(),errors); throw e; }
    const password='Synthetic-sticker-events-browser-fixture';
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
      const accounts=await Promise.all(phrases.map(phrase=>accountFromMnemonic(phrase,1))),states=[[],[],[]],files=[new Map(),new Map(),new Map()],controllers=[];
      let direct=true;
      for(const [index,account]of accounts.entries())controllers.push(new GroupController({self:account.accountId,identity:account.provider,
        active:()=>true,contact:()=>true,allowed:()=>true,nodeEnabled:()=>true,rooms:()=>states[index],
        save:async(rooms,file)=>{states[index]=restoreGroups(structuredClone(rooms));if(file)files[index].set(groupFileStorageId(file.group,file.hash),file.bytes.slice());},
        files:{read:async(group,hash)=>files[index].get(groupFileStorageId(group,hash))?.slice()??null,write:async(group,hash,bytes)=>{files[index].set(groupFileStorageId(group,hash),bytes.slice());}},
        transport:{ready:()=>direct,send:async(peer,frame)=>{if(direct){const other=accounts.findIndex(a=>a.accountId===peer);queueMicrotask(()=>void controllers[other].receive(account.accountId,frame));}}},
      }));
      const wait=async predicate=>{const end=performance.now()+15000;while(!predicate()){if(performance.now()>end)throw Error('MLS fixture timeout');await new Promise(r=>setTimeout(r,20));}};
      const group=await controllers[0].create('Стикеры и события',accounts.slice(1).map(a=>a.accountId));
      await wait(()=>states.slice(1).every(([room])=>!!room));await controllers[1].accept(group);await controllers[2].accept(group);
      await wait(()=>states.every(([room])=>!!room.mls));

      const {prepareMedia,makePack,libraryFileId}=await import('/src/lib/chat/media-library.ts');
      const prepared=[];
      for(const [index,color]of ['#b52e48','#2d845a','#3266aa','#bb9f33'].entries()){
        const canvas=document.createElement('canvas');canvas.width=80;canvas.height=80;const paint=canvas.getContext('2d');paint.fillStyle=color;paint.fillRect(0,0,80,80);
        const bytes=new Uint8Array(await(await new Promise(resolve=>canvas.toBlob(resolve))).arrayBuffer());
        prepared.push(await prepareMedia(bytes,['installed.png','second.png','unknown.png','standalone.png'][index]));
      }
      const pack=await makePack('Установленный набор',prepared.slice(0,2));
      const media=[{kind:'sticker',packId:pack.id,packName:pack.name},{kind:'sticker',packId:'d'.repeat(64),packName:'Другой набор'},{kind:'sticker'}];
      const samples=[prepared[0],prepared[2],prepared[3]],groupIds=[],personal=[];
      for(const [index,file]of samples.entries()){
        const id=await controllers[1].send(group,file.asset.name,undefined,{bytes:file.bytes,name:file.asset.name,mime:file.asset.mime,details:{media:media[index]}});groupIds.push(id);
        await wait(()=>states[0][0].entries.some(e=>e.id===id));const entry=states[0][0].entries.find(e=>e.id===id);
        await controllers[0].obtainFile(group,entry.hash);
        const personalId=crypto.randomUUID();personal.push({id:personalId,text:file.asset.name,from:accounts[1].accountId,timestamp:Date.now()+index,direction:'incoming',file:{id:personalId,name:file.asset.name,mime:file.asset.mime,size:file.bytes.length,sha256:file.asset.hash},fileStatus:'ready',fileAccepted:true,mediaRef:file.asset.id,details:{media:media[index]}});
      }
      const incomingRequest=await controllers[1].send(group,'Можно прислать установленный набор?',undefined,undefined,undefined,false,{id:pack.id,name:pack.name});
      await wait(()=>states[0][0].entries.some(e=>e.id===incomingRequest));
      await controllers[0].exclude(group,accounts[2].accountId);await wait(()=>states[0][0].epoch===2);
      await controllers[0].invite(group,accounts[2].accountId);await wait(()=>!!states[2][0].offer&&!states[2][0].departed);await controllers[2].accept(group);await wait(()=>states[0][0].epoch===3);
      await controllers[2].leave(group);await wait(()=>states[0][0].epoch===4);
      direct=false;await Promise.all(controllers.map(c=>c.settled()));
      for(const file of prepared)files[0].set(libraryFileId(file.asset.id),file.bytes.slice());
      const account=accounts[0];await saveVault(new TextEncoder().encode(phrases[0]),password,createIdentityMetadata(1),true);
      await saveLocalSessionData(await deriveChatStoreKey(account.identitySeed,account.accountId),account.accountId,{
        selfNickname:'Контроль',autoLockMinutes:0,autoReceiveFilesEnabled:false,readReceiptsEnabled:false,peerReadPreferences:{},declaredNames:{},peerPublicKeys:{},
        aliases:Object.fromEntries(accounts.slice(1).map((a,i)=>[a.accountId,'Участник '+(i+1)])),
        chats:{order:[accounts[1].accountId],byPeer:{[accounts[1].accountId]:{messages:personal,contact:'accepted'}}},experimentalGroups:states[0],
        mediaLibrary:{assets:prepared.map(f=>f.asset),packs:[pack],gifs:[],cached:prepared.map(f=>f.asset.hash)},
      },files[0]);
      controllers.forEach(c=>c.close());accounts.forEach(a=>{a.identitySeed.fill(0);a.provider.dispose();});
      return {avatarBytes:Array.from(prepared[0].bytes),incomingRequest,groupIds,personalIds:personal.map(m=>m.id),group,peer:accounts[1].accountId,packId:pack.id};
    },password);
    async function login(){await page.reload();await page.getByLabel('Пароль',{exact:true}).fill(password);await page.getByRole('button',{name:'Войти',exact:true}).click();}
    async function back(){await page.locator('.chat-back').click();}
    await login();
    for(const mode of ['group','personal']){console.log('Checking',width,mode);
      const list=page.getByRole('navigation',{name:'Все чаты'});if(mode==='group')await list.getByRole('button',{name:/^Стикеры и события/}).click();else await list.getByTitle(expected.peer,{exact:true}).click();
      if(mode==='group'){
        const bell=page.locator('.chat-notifications summary');await bell.click();
        await page.getByRole('button',{name:'Только упоминания',exact:true}).click();await bell.click();
        assert.equal(await page.getByRole('button',{name:'Только упоминания',exact:true}).getAttribute('aria-pressed'),'true');
        await page.getByRole('button',{name:'На 1 час',exact:true}).click();await bell.click();
        await page.getByRole('button',{name:'Включить уведомления чата',exact:true}).click();await bell.click();
        await page.getByRole('button',{name:'Все сообщения',exact:true}).click();
        const events=page.locator('[data-membership-event]');await events.first().waitFor();assert.equal(await events.count(),3);
        assert.match(await events.allTextContents().then(x=>x.join(' ')),/добавил.*удалил|удалил.*добавил/s);
        await events.first().getByRole('button').last().click();await page.getByRole('button',{name:'← Назад',exact:true}).click();
      }
      if(mode==='group'){
        const request=page.locator(`[data-chat-message-id="${expected.incomingRequest}"]`);
        await request.getByRole('button',{name:'Отправить набор',exact:true}).click();
        await request.getByRole('button',{name:'Набор уже отправлен',exact:true}).waitFor();
        await page.getByRole('button',{name:'Посмотреть набор Установленный набор',exact:true}).waitFor();
      }
      const ids=mode==='group'?expected.groupIds:expected.personalIds;
      const row=id=>page.locator(`[data-chat-message-id="${id}"]`);
      async function view(index){await row(ids[index]).scrollIntoViewIfNeeded();const button=row(ids[index]).locator('button').filter({has:page.locator(`img[alt="${['installed.png','unknown.png','standalone.png'][index]}"]`)});try{await button.click({timeout:10000});}catch(e){console.error('VIEW DEBUG',mode,await page.locator('body').innerText(),await row(ids[index]).innerHTML(),errors);throw e;}return page.getByRole('dialog',{name:'Просмотр стикера',exact:true});}
      let viewer=await view(0);assert.equal(await viewer.getByRole('button',{name:'Добавить',exact:true}).count(),0);await viewer.getByRole('button',{name:'Действия с медиа',exact:true}).click();assert.equal(await viewer.getByRole('button',{name:'Добавить',exact:true}).count(),0);await viewer.getByRole('button',{name:'Закрыть действия',exact:true}).click();
      await viewer.getByRole('button',{name:'Показать стикерпак',exact:true}).click();
      const pack=page.getByRole('dialog',{name:'Установленный набор',exact:true});await pack.waitFor();assert.equal(await pack.getByRole('button',{name:/^Отправить /}).count(),2);
      await pack.getByRole('button',{name:'Отправить second.png',exact:true}).click();await pack.waitFor({state:'detached'});
      const sent=page.getByRole('button',{name:/^Открыть.*second\.png$/});await sent.waitFor();await sent.scrollIntoViewIfNeeded();await page.locator('img[alt="second.png"]').first().waitFor();
      viewer=await view(1);if(mode==='group')await viewer.getByRole('button',{name:'Добавить',exact:true}).waitFor();else assert.equal(await viewer.getByRole('button',{name:'Добавить',exact:true}).count(),0);
      await viewer.getByRole('button',{name:'Запросить стикерпак',exact:true}).click();
      await viewer.getByRole('button',{name:'Стикерпак запрошен',exact:true}).waitFor();
      if(mode==='group'){await viewer.getByRole('button',{name:'Добавить',exact:true}).click();await viewer.getByRole('button',{name:'Добавить',exact:true}).waitFor({state:'detached'});}
      assert.equal(await viewer.getByRole('button',{name:'Добавить',exact:true}).count(),0);
      await viewer.getByRole('button',{name:'Закрыть просмотр',exact:true}).click();
      viewer=await view(2);await viewer.getByRole('button',{name:'Добавить',exact:true}).waitFor();
      assert.equal(await viewer.getByRole('button',{name:/стикерпак/}).count(),0);
      await page.screenshot({path:`.release/sticker-${mode}-${width}.png`});
      await viewer.getByRole('button',{name:'Закрыть просмотр',exact:true}).click();
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
      if(mode==='group'){
        assert.equal(await page.getByRole('button',{name:'Догрузить сообщения',exact:true}).count(),0);
        await page.getByRole('button',{name:'Участники группы',exact:true}).click();
        let members=page.getByRole('dialog',{name:'Участники группы',exact:true});
        await members.getByRole('button',{name:'Изменить имя',exact:true}).click();
        await members.getByLabel('Название группы',{exact:true}).fill('Группа после изменения');
        await members.getByRole('button',{name:'Сохранить',exact:true}).click();
        await page.locator('.chat-heading .peer-heading strong').filter({hasText:'Группа после изменения'}).waitFor();
        await members.getByRole('button',{name:'Изменить имя',exact:true}).click();
        await members.locator('.avatar-editor input[type=file]').setInputFiles({name:'group.png',mimeType:'image/png',buffer:Buffer.from(expected.avatarBytes)});
        const crop=page.getByRole('dialog',{name:'Фото профиля',exact:true});await crop.getByRole('button',{name:'Сохранить',exact:true}).click();
        await crop.waitFor({state:'detached'});await page.locator('.chat-heading img.photo').waitFor();
        // The current group and list both read the same persisted settings.
        await members.getByRole('button',{name:'Закрыть',exact:true}).click();
        await page.getByRole('button',{name:'Записать голосовое сообщение',exact:true}).click();
        await page.getByRole('button',{name:'Остановить запись и прослушать',exact:true}).waitFor();
        await page.waitForTimeout(1000);await page.getByRole('button',{name:'Остановить запись и прослушать',exact:true}).click();
        await page.getByRole('button',{name:'Удалить запись',exact:true}).click();
        await page.getByRole('button',{name:'Записать голосовое сообщение',exact:true}).click();
        await page.getByRole('button',{name:'Остановить запись и прослушать',exact:true}).waitFor();await page.waitForTimeout(1000);
        await page.getByRole('button',{name:'Остановить запись и прослушать',exact:true}).click();
        await page.getByRole('button',{name:'Отправить голосовое сообщение',exact:true}).click();
        await page.getByRole('button',{name:'Записать голосовое сообщение',exact:true}).waitFor();
        await page.getByRole('button',{name:'Участники группы',exact:true}).click();
        members=page.getByRole('dialog',{name:'Участники группы',exact:true});await members.getByRole('button',{name:'Вложения',exact:true}).click();
        const library=page.getByRole('dialog',{name:'Вложения',exact:true});await library.getByRole('button',{name:'Аудио',exact:true}).click();
        await library.locator('.file-name').filter({hasText:'voice-'}).waitFor();
        await library.getByRole('button',{name:'Ссылки',exact:true}).click();await library.getByText('В этой категории пока нет вложений.',{exact:true}).waitFor();
        assert.ok(await library.evaluate(node=>node.scrollWidth<=node.clientWidth+1));
        await page.screenshot({path:`.release/group-package-library-${width}.png`});
        await library.getByRole('button',{name:'Закрыть',exact:true}).click();
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
        await page.screenshot({path:`.release/group-package-chat-${width}.png`});
      }
      if(mode==='personal'){
        await page.locator('.chat-heading .peer-heading').click();
        await page.locator('.contact-card .links').getByRole('button',{name:/^Вложения/}).click();
        await page.locator('.contact-card').getByRole('button',{name:'Стикеры',exact:true}).click();
        assert.ok(await page.locator('.contact-card .media-item').count()>0);
        assert.ok(await page.locator('.contact-card').evaluate(node=>node.scrollWidth<=node.clientWidth+1));
        await page.getByRole('button',{name:'← Назад',exact:true}).click();
      }
      await back();
    }
    assert.deepEqual(errors,[]);await context.close();console.log(`Chromium ${width}: group/personal ownership, cached-only addition, pack preview/send, request, standalone, membership links, group settings/photo, real fake-device voice record/cancel/send, shared attachment categories and no overflow/errors.`);
  }
}finally{await browser?.close();vite.kill();}
