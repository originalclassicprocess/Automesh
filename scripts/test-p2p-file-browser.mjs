import { waitForBrowserTestServer } from './browser-test-server.mjs';
// Real WebRTC + V2, isolated browser profiles and synthetic bytes only.
import assert from 'node:assert/strict';import {existsSync} from 'node:fs';import{spawn}from'node:child_process';import{once}from'node:events';import{resolve}from'node:path';import{pathToFileURL}from'node:url';
const root=resolve(import.meta.dirname,'..'),origin='http://127.0.0.1:5261';
const{chromium,firefox}=await import(pathToFileURL(resolve(process.argv[2],'playwright-core/index.mjs')));
const vite=spawn(process.execPath,[resolve(root,'node_modules/vite/bin/vite.js'),'--host','127.0.0.1','--port','5261','--strictPort'],{cwd:root,windowsHide:true});vite.stderr.pipe(process.stderr);
let browser,peerBrowser;const result=[];
try{
 await waitForBrowserTestServer(vite, origin);
 const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe';
 browser=await chromium.launch({...(existsSync(chrome)?{executablePath:chrome}:{}),headless:true});
 // CI has no guaranteed multicast/mDNS route between isolated browser profiles.
 // Keep this a real native loopback transport test, not a NAT/privacy test.
 const ciLoopbackIce=process.env.CI==='true';
 if(process.argv.includes('--firefox'))peerBrowser=await firefox.launch({headless:true,...(ciLoopbackIce?{firefoxUserPrefs:{'media.peerconnection.ice.loopback':true,'media.peerconnection.ice.obfuscate_host_addresses':false}}:{})});
 const contexts=await Promise.all([browser.newContext(),(peerBrowser??browser).newContext()]);const pages=[];
 for(const c of contexts){await c.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());await c.routeWebSocket('**/*',s=>s.close());const p=await c.newPage();await p.goto(origin);pages.push(p);}
 for(const p of pages)await p.evaluate(async()=>{
  const{PostQuantumIdentity}=await import('/src/lib/identity/post-quantum.ts');const{getAccountId}=await import('/src/lib/addressing/address.ts');const{bytesToHex}=await import('/src/lib/message/encoding.ts');const{ChatService}=await import('/src/lib/chat/ChatService.ts');const{RoutedWebRTCTransport}=await import('/src/lib/transport/RoutedWebRTCTransport.ts');
  const provider=new PostQuantumIdentity(),seed=crypto.getRandomValues(new Uint8Array(32));const identity=await provider.fromSeed(seed);seed.fill(0);const address=await getAccountId(bytesToHex(identity.publicKey));
  const transport=new RoutedWebRTCTransport([]),chat=new ChatService(transport);await chat.init({provider,address});globalThis.testPeer={provider,address,transport,chat,rows:[],chunks:[],ready:false};chat.onPeerChange((_,event)=>{globalThis.testPeer.ready=event==='joined';});chat.onMessage(m=>globalThis.testPeer.rows.push(m.text));
  chat.onCourierBundle(async(from,bundle)=>{const{verifyCourier}=await import('/src/lib/node/courier-crypto.ts');await verifyCourier(bundle,'prekeys',from);globalThis.testPeer.keyBundles=(globalThis.testPeer.keyBundles??0)+1;});
  chat.onFileChunk(async(_,id,index,bytes)=>{await new Promise(r=>setTimeout(r,8));globalThis.testPeer.chunks[index]=bytes.slice();return true;});
 });
 const offer=await pages[0].evaluate(()=>globalThis.testPeer.transport.createDirectOffer());const answer=await pages[1].evaluate(o=>globalThis.testPeer.transport.acceptDirectOffer(o),offer);await pages[0].evaluate(a=>globalThis.testPeer.transport.acceptDirectAnswer(a),answer);
 try{for(const p of pages)await p.waitForFunction(()=>globalThis.testPeer.ready,null,{timeout:30000});}
 catch(error){for(const p of pages)console.error(JSON.stringify(await p.evaluate(()=>{const t=globalThis.testPeer;return{ready:t?.ready,pairs:[...(t?.transport?.direct?.pairs?.values()??[])].map(p=>({connection:p.pc.connectionState,ice:p.pc.iceConnectionState,gathering:p.pc.iceGatheringState,channel:p.channel?.readyState,localCandidates:(p.pc.localDescription?.sdp.match(/a=candidate:/g)??[]).length,remoteCandidates:(p.pc.remoteDescription?.sdp.match(/a=candidate:/g)??[]).length}))};})));throw error;}
 const addresses=await Promise.all(pages.map(p=>p.evaluate(()=>globalThis.testPeer.address)));
 await Promise.all(pages.map((p,i)=>p.evaluate(peer=>globalThis.testPeer.chat.sendMessageFeatures(peer),addresses[1-i])));
 for(let i=0;i<2;i++)await pages[i].waitForFunction(peer=>globalThis.testPeer.chat.supportsFileFlow(peer),addresses[1-i],{timeout:10000});
 await Promise.all(pages.map((p,i)=>p.evaluate(async peer=>{const{hybridKeyBundle}=await import('/src/lib/chat/key-bundle.fixture.ts');const t=globalThis.testPeer;const bundle=await hybridKeyBundle({provider:t.provider,address:t.address},peer);await t.chat.sendCourierBundle(bundle,peer);},addresses[1-i])));
 for(const p of pages)await p.waitForFunction(()=>globalThis.testPeer.keyBundles===1);
 const started=Date.now();
 await Promise.all(pages.map((p,i)=>p.evaluate(async({peer,label})=>{
  const t=globalThis.testPeer,id=crypto.randomUUID(),bytes=new Uint8Array(2*1024*1024);for(let n=0;n<bytes.length;n++)bytes[n]=n%251;
  for(let base=0;base<128;base+=4){await Promise.all(Array.from({length:4},(_,j)=>t.chat.sendFileChunk(id,base+j,bytes.subarray((base+j)*16384,(base+j+1)*16384),peer)));if(base===8)await t.chat.send(label,peer);}
 },{peer:addresses[1-i],label:'text during file '+i})));
 for(let i=0;i<2;i++){
  await pages[i].waitForFunction(()=>globalThis.testPeer.rows.length===1,{timeout:10000});
  const r=await pages[i].evaluate(async()=>{const t=globalThis.testPeer,b=new Uint8Array(t.chunks.length*16384);t.chunks.forEach((c,i)=>b.set(c,i*16384));const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),v=>v.toString(16).padStart(2,'0')).join('');return{rows:t.rows,chunks:t.chunks.length,bytes:b.length,hash};});assert.equal(r.chunks,128);assert.equal(r.bytes,2*1024*1024);assert.deepEqual(r.rows,['text during file '+(1-i)]);result.push(r);
 }
 assert.equal(result[0].hash,result[1].hash);console.log(JSON.stringify({passed:true,engine:peerBrowser?'Chromium–Firefox':'Chromium',isolatedContexts:2,ciLoopbackIce,identityVersion:2,nodes:0,realDataChannels:true,fullHybridKeyBundles:true,bidirectionalBytes:2*1024*1024,slowReceiver:true,textDuringFile:true,elapsedSeconds:(Date.now()-started)/1000,results:result}));
 for(const p of pages)await p.evaluate(()=>globalThis.testPeer.chat.disconnect());
}finally{await peerBrowser?.close();await browser?.close();vite.kill();}
