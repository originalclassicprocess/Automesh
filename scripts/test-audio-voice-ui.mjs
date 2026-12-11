import { waitForBrowserTestServer } from './browser-test-server.mjs';
// Synthetic accounts and generated tones only; no real user profile/microphone/network.
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdirSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
const moduleRoot=process.argv[2];if(!moduleRoot)throw Error('Pass Playwright node_modules directory');
const {chromium,webkit}=await import(pathToFileURL(resolve(moduleRoot,'playwright-core/index.mjs')).href);
const root=resolve(import.meta.dirname,'..'),origin='http://127.0.0.1:5247',output=resolve(root,'.release/audio-voice-check');mkdirSync(output,{recursive:true});
const vite=spawn(process.execPath,[resolve(root,'node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','5247','--strictPort'],{cwd:root,windowsHide:true});vite.stderr.pipe(process.stderr);
try{
 await waitForBrowserTestServer(vite, origin);
 for(const [engine,width] of [[chromium,320],[webkit,390]].filter(([e])=>!process.env.AUDIO_ENGINE||e.name()===process.env.AUDIO_ENGINE)){
  const browser=await engine.launch(engine===chromium?{...(process.platform==='win32'?{executablePath:process.env.AUTOMESH_CHROMIUM_EXECUTABLE||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'}:{}),args:['--autoplay-policy=no-user-gesture-required']}:{});
  try{
   const context=await browser.newContext({locale:'ru-RU',viewport:{width,height:950},isMobile:width<500,hasTouch:true});
   await context.routeWebSocket('**/*',socket=>socket.close());await context.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
   const page=await context.newPage(),errors=[];page.setDefaultTimeout(15000);page.on('pageerror',e=>{errors.push(e.message);console.error('Browser error: '+e.message);});
   const pending=new Set(),failedRequests=[];page.on('request',r=>pending.add(r.url()));page.on('requestfinished',r=>pending.delete(r.url()));page.on('requestfailed',r=>{pending.delete(r.url());failedRequests.push({url:r.url(),error:r.failure()?.errorText});});
   const boot=Date.now(),response=await page.goto(origin);try{
    // Vite transforms the complete client module graph on a cold CI checkout.
    // Keep this separate from the 15-second interaction assertions below.
    await page.getByRole('button',{name:'Русский',exact:true}).waitFor({timeout:60000});
    console.log(engine.name()+' cold development boot: '+(Date.now()-boot)+'ms');
    await page.getByRole('button',{name:'Русский',exact:true}).click();
   }catch(error){await page.screenshot({path:resolve(output,engine.name()+'-startup.png')});console.error(JSON.stringify({status:response?.status(),url:page.url(),ready:await page.evaluate(()=>document.readyState),htmlBytes:(await page.content()).length,startup:await page.locator('body').innerText(),pending:[...pending],failedRequests,errors}));throw error;}
   const password='Synthetic-audio-voice-fixture';
   const expected=await page.evaluate(async password=>{
    const {accountFromMnemonic}=await import('/src/lib/application/account.ts');const {saveVault}=await import('/src/lib/vault/vault.ts');const {createIdentityMetadata}=await import('/src/lib/identity/metadata.ts');
    const {deriveChatStoreKey,saveLocalSessionData,normalizeLocalChatData}=await import('/src/lib/chat/local-store.ts');const {sha256Hex}=await import('/src/lib/chat/file-transfer.ts');
    const {GroupController}=await import('/src/lib/groups/GroupController.ts');const {restoreGroups}=await import('/src/lib/groups/storage.ts');const {groupFileStorageId}=await import('/src/lib/groups/attachments.ts');
    const phrases=[Array(23).fill('abandon').join(' ')+' art','legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth title'];
    const accounts=await Promise.all(phrases.map(phrase=>accountFromMnemonic(phrase,2))),states=[[],[]],files=[new Map(),new Map()],controllers=[];let direct=true;
    for(const [index,a] of accounts.entries())controllers.push(new GroupController({self:a.accountId,identity:a.provider,active:()=>true,contact:()=>true,allowed:()=>true,rooms:()=>states[index],
      save:async(r,file)=>{states[index]=restoreGroups(structuredClone(r));if(file)files[index].set(groupFileStorageId(file.group,file.hash),file.bytes.slice());},files:{read:async(g,h)=>files[index].get(groupFileStorageId(g,h))?.slice()??null,write:async()=>{}},
      transport:{ready:()=>direct,send:async(_peer,f)=>{if(direct)queueMicrotask(()=>void controllers[1-index].receive(a.accountId,f));}}}));
    const wait=async pred=>{const end=performance.now()+15000;while(!pred()){if(performance.now()>end)throw Error('MLS timeout');await new Promise(r=>setTimeout(r,20));}};
    const group=await controllers[0].create('Audio group',[accounts[1].accountId]);await wait(()=>states[1][0]);await controllers[1].accept(group);await wait(()=>states.every(([r])=>r.mls));
    const rate=8000,seconds=12,wav=new Uint8Array(44+rate*seconds*2),view=new DataView(wav.buffer);const ascii=(p,s)=>[...s].forEach((c,i)=>wav[p+i]=c.charCodeAt(0));
    ascii(0,'RIFF');view.setUint32(4,wav.length-8,true);ascii(8,'WAVE');ascii(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,rate,true);view.setUint32(28,rate*2,true);view.setUint16(32,2,true);view.setUint16(34,16,true);ascii(36,'data');view.setUint32(40,wav.length-44,true);for(let i=0;i<rate*seconds;i++)view.setInt16(44+i*2,Math.sin(i*2*Math.PI*220/rate)*3000,true);
    const voice={duration:12,waveform:Array.from({length:48},(_,i)=>10+i%6*15)};
    const groupMusic=await controllers[0].send(group,'',undefined,{bytes:wav.slice(),name:'Group-track.wav',mime:'audio/wav'});
    const groupVoice=await controllers[0].send(group,'',undefined,{bytes:wav.slice(),name:'voice-2026-12-04T00-00.wav',mime:'audio/wav',details:{voice}});
    await wait(()=>states[1][0].entries.length===2);direct=false;await Promise.all(controllers.map(c=>c.settled()));
    const owner=accounts[0],peer=accounts[1].accountId,music=crypto.randomUUID(),voiceId=crypto.randomUUID(),hash=await sha256Hex(wav);
    const messages=[{id:music,from:peer,direction:'incoming',timestamp:Date.now()-2000,text:'',fileStatus:'ready',file:{id:music,name:'Personal-track.wav',mime:'audio/wav',size:wav.length,sha256:hash}},
      {id:voiceId,from:peer,direction:'incoming',timestamp:Date.now()-1000,text:'',fileStatus:'ready',details:{voice},file:{id:voiceId,name:'voice-2026-12-04T00-01.wav',mime:'audio/wav',size:wav.length,sha256:hash,details:{voice}}}];
    const data=normalizeLocalChatData({selfNickname:'Fixture sender',autoLockMinutes:0,seedBackupVerified:true,autoReceiveFilesEnabled:true,aliases:{[peer]:'Fixture friend'},experimentalGroups:states[0],chats:{order:[peer],byPeer:{[peer]:{contact:'accepted',messages}}}});
    const stored=new Map([...files[0],[peer+':'+music,wav.slice()],[peer+':'+voiceId,wav.slice()]]);
    await saveVault(new TextEncoder().encode(phrases[0]),password,createIdentityMetadata(2),true);await saveLocalSessionData(await deriveChatStoreKey(owner.identitySeed,owner.accountId),owner.accountId,data,stored);
    controllers.forEach(c=>c.close());accounts.forEach(a=>{a.identitySeed.fill(0);a.provider.dispose();});return {peer,group,groupMusic,groupVoice,voiceId};
   },password);
   await page.reload();await page.getByLabel('Пароль',{exact:true}).fill(password);await page.getByRole('button',{name:'Войти',exact:true}).click();
   const nav=page.getByRole('navigation',{name:'Все чаты'});await nav.waitFor();await nav.getByTitle(expected.peer,{exact:true}).click();
   const overflow=async()=>assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'horizontal overflow');
   const baseline=await page.evaluate(async()=>{const a=document.createElement('audio'),wav=new Uint8Array(16044),v=new DataView(wav.buffer);const s=(i,t)=>[...t].forEach((c,n)=>wav[i+n]=c.charCodeAt(0));s(0,'RIFF');v.setUint32(4,wav.length-8,true);s(8,'WAVE');s(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,8000,true);v.setUint32(28,16000,true);v.setUint16(32,2,true);v.setUint16(34,16,true);s(36,'data');v.setUint32(40,16000,true);const url=URL.createObjectURL(new Blob([wav],{type:'audio/wav'}));a.src=url;a.load();await Promise.race([new Promise(r=>{a.onloadedmetadata=r;a.onerror=r;}),new Promise(r=>setTimeout(r,3000))]);const result={canPlay:a.canPlayType('audio/wav'),ready:a.readyState,error:a.error?.code,duration:a.duration};URL.revokeObjectURL(url);return result;});const mediaSupported=baseline.ready>0;if(!mediaSupported)console.log(engine.name()+' baseline WAV decode: '+JSON.stringify(baseline));
   if(!mediaSupported&&process.env.AUDIO_REQUIRE_MEDIA==='1')throw Error('Required baseline audio decoder unavailable');
   if(!mediaSupported){
    const voice=page.locator('[data-chat-message-id="'+expected.voiceId+'"] .voice-audio');await voice.waitFor();assert.equal(await voice.locator('.waveform rect').count(),48);await overflow();
    await page.locator('.audio-track-button').filter({hasText:'Personal-track.wav'}).click();await page.locator('.audio-bar .track strong').click({force:true});await page.getByRole('dialog',{name:'Очередь воспроизведения'}).waitFor();await page.getByRole('dialog').getByRole('button',{name:'Закрыть',exact:true}).click();
    await page.locator('.chat-back:visible, .heading>button:first-child:visible').first().click();await nav.getByRole('button').filter({hasText:'Audio group'}).click();await page.locator('.audio-track-button').filter({hasText:'Group-track.wav'}).waitFor();await page.locator('.voice-audio').first().waitFor();
    for(const w of [320,390,1100]){await page.setViewportSize({width:w,height:950});await overflow();}await page.screenshot({path:resolve(output,engine.name()+'-layout.png')});
    await page.evaluate(async()=>{const {setLanguage}=await import('/src/lib/i18n/language.ts');setLanguage('en');});assert(await page.locator('.voice-audio').getAttribute('aria-label').then(v=>v.startsWith('Voice message from ')));
    assert.deepEqual(errors,[]);await context.close();console.log(engine.name()+' LAYOUT ONLY PASS; audio/wav decoding unavailable in this browser build, playback/recording NOT VERIFIED here');continue;
   }
   const music=page.locator('.audio-track-button').filter({hasText:'Personal-track.wav'});await music.click();
   const bar=page.getByRole('region',{name:'Аудиоплеер'});await bar.waitFor();await page.waitForTimeout(600);if(await bar.getByRole('status').filter({hasText:'Нажмите ▶'}).count()){console.log(engine.name()+' requires explicit playback gesture after asynchronous file loading');await music.click();}try{await page.waitForFunction(()=>{const a=document.querySelector('.audio-bar audio');return a&&!a.paused&&a.currentTime>0;});}catch(error){console.log(await page.evaluate(()=>{const a=document.querySelector('.audio-bar audio');return {paused:a?.paused,ready:a?.readyState,error:a?.error?.message,bar:document.querySelector('.audio-bar')?.textContent};}));throw error;}
   await music.click();assert(await bar.locator('audio').evaluate(a=>a.paused));await music.click();await page.waitForFunction(()=>!document.querySelector('.audio-bar audio').paused);
   await page.locator('.chat-back:visible, .heading>button:first-child:visible').first().click();await nav.waitFor();
   await bar.getByRole('button',{name:'Громкость',exact:true}).click();const volumePopup=page.locator('.volume-popover:popover-open');await volumePopup.waitFor();
   assert((await volumePopup.boundingBox()).y>=(await bar.boundingBox()).y+(await bar.boundingBox()).height);
   await volumePopup.getByRole('slider',{name:'Громкость',exact:true}).fill('0.35');assert(Math.abs(await bar.locator('audio').evaluate(a=>a.volume)-.35)<.02);
   await volumePopup.getByRole('button',{name:'Выключить звук',exact:true}).click();assert(await bar.locator('audio').evaluate(a=>a.muted));await volumePopup.getByRole('button',{name:'Включить звук',exact:true}).click();
   await page.screenshot({path:resolve(output,engine.name()+'-volume-'+width+'.png')});
   await page.keyboard.press('Escape');await volumePopup.waitFor({state:'hidden'});await nav.getByTitle(expected.peer,{exact:true}).click();
   await page.screenshot({path:resolve(output,engine.name()+'-volume-'+width+'.png')});
   await bar.locator('.track strong').click({force:true});await page.getByRole('dialog',{name:'Очередь воспроизведения'}).waitFor();await page.getByRole('dialog',{name:'Очередь воспроизведения'}).getByRole('slider',{name:'Громкость',exact:true}).fill('0.4');assert(Math.abs(await bar.locator('audio').evaluate(a=>a.volume)-.4)<.02);
   await page.getByRole('dialog').getByRole('button',{name:'Закрыть',exact:true}).click();await bar.locator('.timeline small').click({force:true});await page.getByRole('dialog',{name:'Очередь воспроизведения'}).waitFor();await page.getByRole('dialog').getByRole('button',{name:'Закрыть',exact:true}).click();
   const voice=page.locator('[data-chat-message-id="'+expected.voiceId+'"] .voice-audio');await voice.getByRole('button').click();await page.waitForFunction(()=>document.querySelector('.audio-bar audio').paused);assert.equal(await voice.locator('.waveform rect').count(),48);await voice.getByRole('button').click();
   await overflow();await page.screenshot({path:resolve(output,engine.name()+'-personal-'+width+'.png')});
   await page.locator('.chat-back:visible, .heading>button:first-child:visible').first().click();await nav.getByRole('button').filter({hasText:'Audio group'}).click();
   const groupMusic=page.locator('.audio-track-button').filter({hasText:'Group-track.wav'});await groupMusic.click();await page.waitForFunction(()=>{const a=document.querySelector('.audio-bar audio');return a&&!a.paused;});await groupMusic.click();assert(await bar.locator('audio').evaluate(a=>a.paused));
   await bar.locator('.track strong').click({force:true});await page.getByRole('dialog',{name:'Очередь воспроизведения'}).waitFor();assert.equal(await page.locator('.queue li').count(),1,'voice leaked into music queue');await page.getByRole('dialog').getByRole('button',{name:'Закрыть',exact:true}).click();
   await page.locator('.voice-audio').first().waitFor();assert((await page.locator('.voice-audio').first().getAttribute('aria-label')).includes('Fixture sender'));await overflow();await page.screenshot({path:resolve(output,engine.name()+'-group-'+width+'.png')});
   // The microphone is a synthetic oscillator in this isolated browser context.
   await page.evaluate(()=>{navigator.mediaDevices.getUserMedia=async()=>{const ctx=new AudioContext(),osc=ctx.createOscillator(),gain=ctx.createGain(),out=ctx.createMediaStreamDestination();osc.connect(gain);gain.connect(out);gain.gain.value=.1;osc.start();await ctx.resume();const interval=setInterval(()=>gain.gain.value=.02+Math.random()*.15,100);for(const t of out.stream.getTracks()){const stop=t.stop.bind(t);t.stop=()=>{clearInterval(interval);osc.stop();void ctx.close();stop();};}return out.stream;};});
   await page.getByRole('button',{name:'Записать голосовое сообщение',exact:true}).click();await page.getByRole('button',{name:'Остановить запись и прослушать',exact:true}).waitFor();await page.waitForTimeout(1400);await page.getByRole('button',{name:'Остановить запись и прослушать',exact:true}).click();
   const review=page.getByLabel('Прослушивание голосового сообщения',{exact:true});await review.waitFor();await review.locator('.voice-audio').waitFor();assert(await review.locator('.waveform rect').count()>0);await review.getByRole('button',{name:'Прослушать запись',exact:true}).click();await page.waitForTimeout(150);await overflow();await page.screenshot({path:resolve(output,engine.name()+'-review-'+width+'.png')});
   await page.getByRole('button',{name:'Отправить голосовое сообщение',exact:true}).click();await review.waitFor({state:'hidden'});
   // Committing the message closes review before its bytes finish loading from local storage.
   // Wait for the second playable message in the transcript, excluding the preview.
   const sentVoice=page.locator('[data-chat-message-id] .voice-audio').nth(1);await sentVoice.waitFor();assert.equal(await sentVoice.locator('.waveform rect').count(),48,'sent group voice waveform missing');
   for(const w of [320,390,1100]){await page.setViewportSize({width:w,height:950});await overflow();}
   // Model the iOS read-only volume API while retaining real mute behavior.
   await bar.getByRole('button',{name:'Остановить и закрыть аудиоплеер',exact:true}).click();
   await page.evaluate(()=>Object.defineProperty(HTMLMediaElement.prototype,'volume',{configurable:true,get(){return 1;},set(){}}));
   await groupMusic.click();await bar.waitFor();await bar.getByRole('button',{name:'Громкость',exact:true}).click();
   const restricted=page.locator('.volume-popover:popover-open');assert(await restricted.getByRole('slider',{name:'Громкость',exact:true}).isDisabled());await restricted.getByText('Громкость регулируется кнопками устройства.',{exact:true}).waitFor();
   await restricted.getByRole('button',{name:'Выключить звук',exact:true}).click();assert(await bar.locator('audio').evaluate(a=>a.muted));await restricted.getByRole('button',{name:'Включить звук',exact:true}).click();assert.equal(await bar.locator('audio').evaluate(a=>a.muted),false);
   await page.keyboard.press('Escape');
   assert.deepEqual(errors,[]);await context.close();console.log(engine.name()+' PASS: actual personal/group music pause/resume, queue by title/time, mute+volume, voice focus+waveform, real MediaRecorder synthetic microphone preview/send, 320/390/1100 no overflow/errors');
  }finally{await browser.close();}
 }
}finally{vite.kill();}
