// Isolated public fixture accounts only. No user browser profile or external network.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {waitForBrowserTestServer} from './browser-test-server.mjs';
import {mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const moduleRoot=process.argv[2];if(!moduleRoot)throw Error('Pass Playwright node_modules directory');
const {chromium,webkit}=await import(pathToFileURL(resolve(moduleRoot,'playwright-core/index.mjs')).href);
const root=resolve(import.meta.dirname,'..');
const output=resolve(root,'.release/search-backups-check');mkdirSync(output,{recursive:true});
const origin='http://127.0.0.1:5246';
const vite=spawn(process.execPath,[resolve(root,'node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','5246','--strictPort'],{windowsHide:true,cwd:root});
vite.stderr.pipe(process.stderr);
try{
 await waitForBrowserTestServer(vite,origin);
 for(const [engine,width] of [[chromium,320],[chromium,390],[chromium,1280],[webkit,390]].filter(([engine])=>!process.env.SEARCH_ENGINE||engine.name()===process.env.SEARCH_ENGINE)){
  const browser=await engine.launch(engine===chromium?{...(process.env.AUTOMESH_CHROMIUM_EXECUTABLE?{executablePath:process.env.AUTOMESH_CHROMIUM_EXECUTABLE}:{})}:{});
  try{
   const context=await browser.newContext({locale:'ru-RU',viewport:{width,height:950},isMobile:true,hasTouch:true,acceptDownloads:true});
   await context.routeWebSocket('**/*',socket=>socket.close());
   await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
   const page=await context.newPage(),errors=[];page.setDefaultTimeout(15000);page.on('pageerror',e=>errors.push(e.message));
   await page.goto(origin);await page.getByRole('button',{name:'Русский',exact:true}).click();
   const password='Synthetic-dashboard-browser-fixture';
   const expected=await page.evaluate(async password=>{
    const {accountFromMnemonic}=await import('/src/lib/application/account.ts');
    const {saveVault}=await import('/src/lib/vault/vault.ts');
    const {createIdentityMetadata}=await import('/src/lib/identity/metadata.ts');
    const {deriveChatStoreKey,saveLocalSessionData,normalizeLocalChatData}=await import('/src/lib/chat/local-store.ts');
    const {GroupController}=await import('/src/lib/groups/GroupController.ts');
    const {restoreGroups}=await import('/src/lib/groups/storage.ts');
    const {createFullBackup}=await import('/src/lib/backup/full-backup.ts');
    const phrases=['abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about','legal winner thank year wave sausage worth useful legal winner thank yellow'];
    const accounts=await Promise.all(phrases.map(phrase=>accountFromMnemonic(phrase,1))),states=[[],[]],controllers=[];let direct=true;
    for(const [index,a] of accounts.entries())controllers.push(new GroupController({self:a.accountId,identity:a.provider,active:()=>true,contact:()=>true,allowed:()=>true,rooms:()=>states[index],save:async r=>{states[index]=restoreGroups(structuredClone(r));},transport:{ready:()=>direct,send:async(_peer,f)=>{if(direct)queueMicrotask(()=>void controllers[1-index].receive(a.accountId,f));}}}));
    const wait=async pred=>{const end=performance.now()+15000;while(!pred()){if(performance.now()>end)throw Error('MLS timeout');await new Promise(r=>setTimeout(r,20));}};
    const group=await controllers[0].create('Search group',[accounts[1].accountId]);await wait(()=>states[1][0]);await controllers[1].accept(group);await wait(()=>states.every(([r])=>r.mls));
    await controllers[0].send(group,'seed');await wait(()=>states[1][0].entries.length);direct=false;await Promise.all(controllers.map(c=>c.settled()));
    const first=crypto.randomUUID(),last=states[0][0].entries[0];
    states[0][0].entries=Array.from({length:400},(_,i)=>({...last,id:i===0?first:crypto.randomUUID(),hash:(i+1).toString(16).padStart(64,'0'),text:i===0?'needle group old':'Group history '+i,sentAt:Date.now()-400000+i*1000,receivedBy:[accounts[1].accountId]}));
    const owner=accounts[0],peer=accounts[1].accountId,personal=crypto.randomUUID(),agent=crypto.randomUUID(),fileId=crypto.randomUUID();
    const activeUpload=crypto.randomUUID(),activeDownload=crypto.randomUUID();
    const data=normalizeLocalChatData({selfNickname:'Fixture',autoLockMinutes:0,seedBackupVerified:true,readReceiptsEnabled:false,aliases:{[peer]:'Fixture friend'},experimentalGroups:states[0],
      chats:{order:[peer],byPeer:{[peer]:{contact:'accepted',messages:[{id:personal,from:peer,direction:'incoming',timestamp:Date.now()-800000,text:'needle personal'},
        {id:activeUpload,from:owner.accountId,direction:'outgoing',timestamp:Date.now(),text:'upload',fileStatus:'sending',fileProgress:46,courierStage:'uploading',file:{id:activeUpload,name:'sending.bin',mime:'application/octet-stream',size:100,sha256:'c'.repeat(64)}},
        {id:activeDownload,from:peer,direction:'incoming',timestamp:Date.now(),text:'download',fileStatus:'receiving',fileAccepted:true,fileProgress:65,file:{id:activeDownload,name:'receiving.bin',mime:'application/octet-stream',size:100,sha256:'d'.repeat(64)}},
        {id:'stored-message',from:owner.accountId,direction:'outgoing',timestamp:Date.now(),text:'Stored',delivery:'stored'},
        {id:fileId,from:peer,direction:'incoming',timestamp:Date.now(),text:'Photo',file:{id:fileId,name:'needle.png',mime:'image/png',size:4,sha256:'b'.repeat(64)}}]}}},
      localAgentHistory:[{id:agent,role:'assistant',content:'needle AI',timestamp:Date.now()-700000}],
      meshtastic:{enabled:false,configured:true,showAll:true,channels:[{key:'a'.repeat(64),node:23,index:0,name:'Saved radio',public:true,signature:false,unread:0,messages:[{id:7,from:23,name:'Board',text:'needle radio',timestamp:Date.now()-600000,outgoing:false,status:'accepted'}]}]}});
    await saveVault(new TextEncoder().encode(phrases[0]),password,createIdentityMetadata(1),true);
    await saveLocalSessionData(await deriveChatStoreKey(owner.identitySeed,owner.accountId),owner.accountId,data,new Map());
    const backup=await createFullBackup({seed:new TextEncoder().encode(phrases[0]),password,accountId:owner.accountId,nickname:'Fixture',profiles:[{accountId:owner.accountId,data,files:new Map()}]});
    const archive=Array.from(new Uint8Array(await backup.file.arrayBuffer()));
    controllers.forEach(c=>c.close());accounts.forEach(a=>{a.identitySeed.fill(0);a.provider.dispose();});
    return {group,first,personal,agent,archive,owner:owner.accountId};
   },password);
   const login=async()=>{await page.reload();await page.getByLabel('Пароль',{exact:true}).fill(password);await page.getByRole('button',{name:'Войти',exact:true}).click();await page.getByRole('navigation',{name:'Все чаты'}).waitFor();};
   const search=async()=>{const input=page.getByRole('searchbox',{name:'Поиск чатов, сообщений и файлов или добавление по Mesh ID'});await input.fill('needle');await page.locator('.global-search .result').first().waitFor();};
   const back=async()=>{await page.locator('.chat-back:visible, .heading>button:first-child:visible').first().click();await search();};
   await login();
   const searchbox=page.getByRole('searchbox',{name:'Поиск чатов, сообщений и файлов или добавление по Mesh ID'});
   await searchbox.focus();assert.equal(await page.locator('.global-search h4').count(),0);assert.equal(await page.locator('.filters').count(),0);
   await searchbox.fill('Fixture');assert.equal(await page.getByRole('heading',{name:'Сообщения и файлы',exact:true}).count(),0);
   await searchbox.fill('');assert.equal(await page.getByRole('button',{name:'Закрыть поиск',exact:true}).count(),0);
   await search();
   assert.equal(await page.locator('.global-search .result').count(),5);
   const bounds=async()=>{await page.waitForTimeout(100);if(!await page.locator('.chat-heading:visible').count()){await page.screenshot({path:resolve(output,'header-failure.png'),fullPage:true});console.log('header failure',await page.locator('body').innerText(),errors);}const r=await page.locator('.chat-heading:visible').evaluate(el=>{const box=el.getBoundingClientRect(),body=el.querySelector('.chat-heading-body')?.getBoundingClientRect(),actions=el.querySelector('.chat-heading-actions')?.getBoundingClientRect();return {height:box.height,width:box.width,bodyBottom:body?.bottom,bottom:box.bottom,actionsHeight:actions?.height,overflow:document.documentElement.scrollWidth>innerWidth+1};});assert.ok(r.height<=96,JSON.stringify(r));assert.ok(r.bodyBottom<=r.bottom+1,JSON.stringify(r));assert.equal(r.overflow,false);};
   await page.locator('.global-search .result').filter({hasText:'needle group old'}).click();await bounds();
   const group=page.getByRole('log',{name:'Переписка группы'});await group.locator('[data-chat-message-id="'+expected.first+'"] .highlighted').waitFor();
   await back();await page.locator('.global-search .result').filter({hasText:'needle personal'}).click();await page.locator('[data-chat-message-id="'+expected.personal+'"] .highlighted').waitFor();await bounds();assert.ok(await page.locator('.chat-heading .transfer-badge').count()>0,'active transfer fixture must survive normalization');await page.screenshot({path:resolve(output,engine.name()+'-'+width+'-header.png'),fullPage:true});
   await page.getByRole('button',{name:'Поиск в чате',exact:true}).click();await page.getByRole('searchbox',{name:'Текст сообщения',exact:true}).fill('needle');
   assert.equal(await page.getByLabel('Дата сообщения',{exact:true}).count(),0);
   await page.locator('.chat-search').getByRole('button',{name:'Фильтры поиска',exact:true}).click();await page.getByLabel('Дата сообщения',{exact:true}).waitFor();
   await page.locator('.message-scroll:visible').click({position:{x:6,y:6}});await page.getByRole('searchbox',{name:'Текст сообщения',exact:true}).waitFor({state:'detached'});
   await back();await page.locator('.global-search .result').filter({hasText:'needle AI'}).click();await page.locator('[data-agent-id="'+expected.agent+'"].search-highlight').waitFor();
   await back();await page.locator('.global-search .result').filter({hasText:'needle radio'}).click();await page.locator('[data-native-id="23:7"]').filter({has:page.locator('.highlighted')}).waitFor();
   await back();await page.locator('.conversation-list').getByRole('button',{name:'Фильтры поиска',exact:true}).click();await page.locator('.filters .choice-trigger').click();await page.getByRole('option',{name:'\u0424\u043e\u0442\u043e',exact:true}).click();assert.equal(await page.locator('.global-search .result').count(),1);
   if(process.argv.includes('--search-only')){
     await searchbox.fill('');assert.equal(await page.locator('.filters').count(),1);
     await page.getByRole('button',{name:'Настройки',exact:true}).click();await page.getByRole('button',{name:'Назад',exact:true}).click();
     assert.equal(await searchbox.inputValue(),'');assert.equal(await page.locator('.filters').count(),0);
     assert.equal(errors.length,0,errors.join('\n'));await page.screenshot({path:resolve(output,engine.name()+'-'+width+'-compact.png'),fullPage:true});
     console.log(engine.name(),width,'PASS compact header, all chat kinds, no empty categories/default filters, explicit filters, automatic dismissal and search result jumps');await context.close();continue;
   }
   await page.getByRole('button',{name:'Настройки',exact:true}).click();
   await page.getByRole('navigation',{name:'Меню настроек'}).getByRole('button',{name:/^Резервные копии/}).click();
   const dashboard=page.getByRole('region',{name:'Контроль резервных копий'});await dashboard.locator('.coverage article').nth(7).waitFor();
   assert.equal(await dashboard.locator('.coverage article.ok').count(),0);
   await page.getByText('Проверить существующую копию',{exact:true}).click();
   const check=page.locator('details').filter({has:page.getByText('Проверить существующую копию',{exact:true})});
   await check.locator('input[type=file]').setInputFiles({name:'fixture.automesh-backup',mimeType:'application/octet-stream',buffer:Buffer.from(expected.archive)});
   await check.getByLabel('Пароль копии',{exact:true}).fill(password);await check.getByRole('button',{name:'Проверить файл',exact:true}).click();
   await check.getByText('Копия расшифрована и проверена, включая содержимое файлов.',{exact:true}).waitFor();
   assert.ok(await dashboard.locator('.coverage article.ok').count()>0);
   await page.getByRole('button',{name:'Сохранить всё',exact:true}).click();
   const exporter=page.getByRole('region',{name:'Резервные копии',exact:true});
   await exporter.locator('input[type=password]').first().fill(password);
   await exporter.locator('button[type=submit]').click();
   const [createdDownload]=await Promise.all([page.waitForEvent('download'),exporter.locator('a[download]').click()]);
   await check.locator('input[type=file]').setInputFiles(await createdDownload.path());
   await check.locator('input[type=password]').fill(password);await check.locator('button[type=submit]').click();
   await check.locator('[role=status]').waitFor();
   assert.equal(await dashboard.locator('.coverage article.ok').count(),7);
   await exporter.locator('button').last().click();
   await page.getByRole('button',{name:'Выбрать, что сохранить',exact:true}).click();
   const selection=page.getByRole('region',{name:'Выбрать, что сохранить',exact:true});
   await selection.getByRole('button',{name:'Снять выбор',exact:true}).click();
   await selection.getByRole('checkbox',{name:'Контакты',exact:true}).check();
   await selection.getByRole('button',{name:'Продолжить сохранение',exact:true}).click();
   await exporter.getByLabel('Текущий пароль',{exact:true}).fill(password);
   await exporter.getByRole('button',{name:'Создать копию данных без сида',exact:true}).click();
   const [selectedDownload]=await Promise.all([page.waitForEvent('download'),exporter.locator('a[download]').click()]);
   const selectedPath=await selectedDownload.path();
   const parsed=await page.evaluate(async({bytes,password,owner})=>{const {openDataBackup}=await import('/src/lib/backup/data-backup.ts');const {disposeFullBackup}=await import('/src/lib/backup/full-backup.ts');const opened=await openDataBackup(new Blob([new Uint8Array(bytes)]),password,owner);try{return {sections:opened.profiles[0].data.backupScope.sections,messages:opened.summary.messages,files:opened.summary.files,groups:opened.profiles[0].data.experimentalGroups?.length??0,ai:opened.profiles[0].data.localAgentHistory?.length??0};}finally{disposeFullBackup(opened);}}, {bytes:[...await (await import('node:fs/promises')).readFile(selectedPath)],password,owner:expected.owner});
   assert.deepEqual(parsed,{sections:['contacts'],messages:0,files:0,groups:0,ai:0});
   await page.getByRole('button',{name:'Восстановить из копии',exact:true}).click();
   const restorePanel=page.getByRole('region',{name:'Восстановить из копии',exact:true});
   await restorePanel.locator('input[type=file]').setInputFiles(selectedPath);await restorePanel.getByLabel('Пароль копии',{exact:true}).fill(password);
   await restorePanel.getByRole('button',{name:'Проверить и показать состав',exact:true}).click();
   await restorePanel.getByRole('button',{name:'Подтвердить восстановление данных',exact:true}).click();
   await restorePanel.getByRole('alert').filter({hasText:'не перезаписывает'}).waitFor();
   await restorePanel.getByRole('button',{name:'Закрыть',exact:true}).click();
   const destination=await browser.newContext({locale:'ru-RU',viewport:{width,height:950},isMobile:true,hasTouch:true});
   await destination.routeWebSocket('**/*',socket=>socket.close());await destination.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
   const restored=await destination.newPage();restored.on('pageerror',e=>errors.push(e.message));
   await restored.goto(origin);await restored.getByRole('button',{name:'Русский',exact:true}).click();
   await restored.evaluate(async password=>{const {accountFromMnemonic}=await import('/src/lib/application/account.ts');const {saveVault}=await import('/src/lib/vault/vault.ts');const {createIdentityMetadata}=await import('/src/lib/identity/metadata.ts');const {deriveChatStoreKey,saveLocalSessionData,normalizeLocalChatData}=await import('/src/lib/chat/local-store.ts');const a=await accountFromMnemonic('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about');try{await saveVault(new TextEncoder().encode('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'),password,createIdentityMetadata(1),true);await saveLocalSessionData(await deriveChatStoreKey(a.identitySeed,a.accountId),a.accountId,normalizeLocalChatData({selfNickname:'Empty restore',networkSettings:{signalingEnabled:false,nodes:[]},chats:{order:[],byPeer:{}}}),new Map());}finally{a.identitySeed.fill(0);a.provider.dispose();}},password);
   await restored.reload();await restored.getByLabel('Пароль',{exact:true}).fill(password);await restored.getByRole('button',{name:'Войти',exact:true}).click();
   await restored.getByRole('button',{name:'Настройки',exact:true}).click();await restored.getByRole('navigation',{name:'Меню настроек'}).getByRole('button',{name:/^Резервные копии/}).click();
   await restored.getByRole('button',{name:'Восстановить из копии',exact:true}).click();
   const importing=restored.getByRole('region',{name:'Восстановить из копии',exact:true});
   await importing.locator('input[type=file]').setInputFiles(selectedPath);await importing.getByLabel('Пароль копии',{exact:true}).fill(password);await importing.getByRole('button',{name:'Проверить и показать состав',exact:true}).click();
   await importing.getByRole('button',{name:'Подтвердить восстановление данных',exact:true}).click();await importing.getByRole('status').filter({hasText:'Данные восстановлены'}).waitFor();
   const restoredData=await restored.evaluate(async()=>{const {accountFromMnemonic}=await import('/src/lib/application/account.ts');const {deriveChatStoreKey,loadLocalChatData}=await import('/src/lib/chat/local-store.ts');const a=await accountFromMnemonic('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about');try{const d=await loadLocalChatData(await deriveChatStoreKey(a.identitySeed,a.accountId),a.accountId);return {name:d.selfNickname,aliases:Object.values(d.aliases),messages:d.chats.order.reduce((n,p)=>n+d.chats.byPeer[p].messages.length,0)};}finally{a.identitySeed.fill(0);a.provider.dispose();}});
   assert.equal(restoredData.name,'Empty restore');assert.ok(restoredData.aliases.includes('Fixture friend'));assert.equal(restoredData.messages,0);await destination.close();


   await dashboard.locator('.reminder-choice .choice-trigger').click();await page.getByRole('option',{name:'Каждую неделю',exact:true}).click();
   await dashboard.getByRole('button',{name:'Добавить в календарь'}).waitFor();
   const [download]=await Promise.all([page.waitForEvent('download'),dashboard.getByRole('button',{name:'Добавить в календарь'}).click()]);assert.match(download.suggestedFilename(),/\.ics$/);
   await dashboard.locator('.overview').scrollIntoViewIfNeeded();await page.screenshot({path:resolve(output,engine.name()+'-'+width+'.png'),fullPage:true});
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'page horizontal overflow');
   const saved=await page.evaluate(async()=>{const {accountFromMnemonic}=await import('/src/lib/application/account.ts');const {deriveChatStoreKey,loadLocalChatData}=await import('/src/lib/chat/local-store.ts');const a=await accountFromMnemonic('abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about');try{return (await loadLocalChatData(await deriveChatStoreKey(a.identitySeed,a.accountId),a.accountId)).backupDashboard;}finally{a.identitySeed.fill(0);a.provider.dispose();}});
   assert.equal(saved.reminder.days,7);assert.equal(saved.receipts.length,2);
   await login();await page.getByRole('button',{name:'Настройки',exact:true}).click();
   await page.getByRole('navigation',{name:'Меню настроек'}).getByRole('button',{name:/^Резервные копии/}).click();
   await page.getByRole('region',{name:'Контроль резервных копий'}).getByRole('button',{name:'Добавить в календарь'}).waitFor();
   assert.equal(errors.length,0,errors.join('\n'));
   console.log(engine.name(),width,'PASS actual app: 4 chat kinds + filename, old group jump, disabled radio history, file filter, dashboard verified archive, 7 protected categories + 1 incomplete attachment category, selected contacts archive contains no chats/files/group keys, restore refuses overwrite and restores selected data into a fresh matching profile, calendar export, encrypted journal survives reload, no page overflow/errors');
   await context.close();
  }finally{await browser.close();}
 }
}finally{vite.kill();}
