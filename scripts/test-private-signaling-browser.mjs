// Real local signaling + native DataChannels; disposable V2 identities only.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Courier } from '../nodes/packages/runtime/src/courier.js';
import { protector } from '../nodes/test/fixtures.mjs';
import { createSignalingServer } from '../nodes/packages/runtime/src/signaling.js';
import { waitForBrowserTestServer } from './browser-test-server.mjs';

if (!process.argv[2]) throw Error('Pass the isolated playwright-core node_modules directory');
const { chromium } = await import(pathToFileURL(resolve(process.argv[2], 'playwright-core/index.mjs')));
const root = resolve(import.meta.dirname, '..'), origin = 'http://127.0.0.1:5263';
let signaling = createSignalingServer({ port: 0, allowedOrigins: [origin], iceMode: 'lan' });
await once(signaling, 'listening'); const port = signaling.address().port;
const endpoint = `ws://127.0.0.1:${port}`;
const vite = spawn(process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5263', '--strictPort'], { cwd: root, windowsHide: true });
vite.stderr.pipe(process.stderr); let browser, courier, courierDirectory;
const stopSignaling = async () => {
  for (const ws of signaling.clients) ws.terminate();
  await new Promise(resolve => signaling.close(resolve));
};
try {
  await waitForBrowserTestServer(vite, origin);
  const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
  browser = await chromium.launch({ headless: true, args:['--disable-features=WebRtcHideLocalIpsWithMdns'], ...(existsSync(chrome) ? { executablePath: chrome } : {}) });
  const pages = [], pageErrors = [];
  for (let n = 0; n < 3; n++) {
    const context = await browser.newContext();
    await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
    const page = await context.newPage(); page.on('pageerror',error=>pageErrors.push(error.message)); await page.goto(origin);
    const initialize = () => page.evaluate(async endpoint => {
      const { PostQuantumIdentity } = await import('/src/lib/identity/post-quantum.ts');
      const { accountIdFromPublicKey } = await import('/src/lib/addressing/account-id.js');
      const { RoutedWebRTCTransport } = await import('/src/lib/transport/RoutedWebRTCTransport.ts');
      const { ChatService } = await import('/src/lib/chat/ChatService.ts');
      const provider = new PostQuantumIdentity(), seed = crypto.getRandomValues(new Uint8Array(32));
      const { publicKey } = await provider.fromSeed(seed); seed.fill(0);
      const address = await accountIdFromPublicKey(publicKey), allowed = new Set();
      const transport = new RoutedWebRTCTransport([{ kind: 'lan', url: endpoint }], false, undefined, undefined, [], peer => allowed.has(peer));
      const chat = new ChatService(transport), state = { provider, address, allowed, transport, chat, rows: [], chunks: [], frames: [], errors: [], trace: [] };
      transport.onMessage(message => state.frames.push({from:message.from,length:message.payload.length}));
      chat.onMessage(message => state.rows.push(message.text));
      chat.onFileChunk(async (_from, _id, index, bytes) => { state.chunks[index] = Array.from(bytes); return true; });
      globalThis.securityPeer = state; await chat.init({ provider, address });
    }, endpoint);
    // Vite can reload once while first-use dependencies are optimized. Retry
    // only a destroyed context, before any scenario or assertions have run.
    for (let attempt=0;;attempt++) {
      try { await initialize(); break; }
      catch(error) {
        if(attempt>=2 || !String(error).includes('Execution context was destroyed')) throw error;
        await page.waitForLoadState('networkidle');
      }
    }
    pages.push(page);
  }
  const ids = await Promise.all(pages.map(page => page.evaluate(() => securityPeer.address)));
  // An unrelated account selects a target; the target has never approved it.
  await pages[2].evaluate(peer => securityPeer.chat.connect(peer), ids[0]);
  await pages[0].waitForTimeout(500);
  assert.deepEqual(await pages[0].evaluate(() => securityPeer.transport.getPeerRoutes()), {});
  for (let n = 0; n < 2; n++) await pages[n].evaluate(peer => securityPeer.allowed.add(peer), ids[1-n]);
  await Promise.all(pages.slice(0,2).map((page,n) => page.evaluate(peer => securityPeer.chat.connect(peer), ids[1-n])));
  for (let n = 0; n < 2; n++) await pages[n].waitForFunction(peer => securityPeer.chat.isDirectReady(peer), ids[1-n], { timeout: 30000 });
  await pages[0].evaluate(peer => securityPeer.chat.send('approved V2 message', peer), ids[1]);
  await pages[1].waitForFunction(() => securityPeer.rows.includes('approved V2 message'));
  await Promise.all(pages.slice(0,2).map((page,n) => page.evaluate(peer => securityPeer.chat.sendMessageFeatures(peer), ids[1-n])));
  for (let n = 0; n < 2; n++) await pages[n].waitForFunction(peer => securityPeer.chat.supportsFileFlow(peer), ids[1-n]);
  await pages[0].evaluate(async peer => {
    const id = crypto.randomUUID();
    for (let n=0;n<4;n++) await securityPeer.chat.sendFileChunk(id,n,new Uint8Array(16384).fill(n+1),peer);
  }, ids[1]);
  await pages[1].waitForFunction(() => securityPeer.chunks.filter(Boolean).length === 4);
  assert.equal(await pages[1].evaluate(() => securityPeer.chunks.every((bytes,n) => bytes.length===16384 && bytes.every(b => b===n+1))), true);
  // Restart the actual signaling listener. Surviving direct channels keep
  // working and registrations reissue presence permissions on reconnect.
  await stopSignaling();
  signaling = createSignalingServer({ port, allowedOrigins: [origin], iceMode: 'lan' }); await once(signaling,'listening');
  for (const page of pages.slice(0,2)) await page.waitForFunction(() => securityPeer.transport.getNodeStates().some(n => n.status === 'connected'), null, {timeout:30000});
  await pages[1].evaluate(peer => securityPeer.chat.send('after signaling restart',peer),ids[0]);
  await pages[0].waitForFunction(() => securityPeer.rows.includes('after signaling restart'));
  await pages[0].evaluate(peer => {securityPeer.allowed.delete(peer);securityPeer.transport.revokePeer(peer);},ids[1]);
  await pages[1].evaluate(peer => securityPeer.chat.connect(peer),ids[0]);
  await pages[0].waitForTimeout(500);
  assert.deepEqual(await pages[0].evaluate(() => securityPeer.transport.getPeerRoutes()),{});
  // An offline recipient has not granted the sending courier presence access.
  // Its first opaque delivery must still decrypt and produce a valid receipt.
  await pages[1].evaluate(()=>securityPeer.chat.disconnect());
  const bundle = await pages[1].evaluate(async sender=>{
    const {generateCourierKey,signCourier}=await import('/src/lib/node/courier-crypto.ts');
    const expiresAt=Date.now()+60000,key=await generateCourierKey(sender,expiresAt);
    securityPeer.blindKey=key;
    return signCourier('prekeys',{protocol:'automesh-courier-v1',from:securityPeer.address,to:sender,expiresAt,keys:[{id:key.id,publicKey:key.publicKey}]},securityPeer.provider);
  },ids[0]);
  courierDirectory=await mkdtemp(join(tmpdir(),'automesh-private-relay-'));
  courier=await new Courier(courierDirectory,{nodeId:'a'.repeat(32),maxBytes:64*1024*1024,relay:endpoint+'/signal',testRelay:true,secretProtector:protector()}).initialize();
  courier.start();
  const job=await pages[0].evaluate(async ({bundle,courier})=>{
    const {createCourierJob}=await import('/src/lib/node/courier-crypto.ts');
    return createCourierJob(securityPeer.provider,securityPeer.address,courier,bundle,bundle.body.keys[0],crypto.randomUUID(),Date.now(),'blind private delivery');
  },{bundle,courier:courier.address});
  await courier.put(ids[0],job); await courier.flush();
  await pages[1].evaluate(async endpoint=>{
    const{WebRTCTransport}=await import('/src/lib/transport/WebRTCTransport.ts');
    const{openCourier,signCourier}=await import('/src/lib/node/courier-crypto.ts');
    const{cipherDigest}=await import('/src/lib/node/offline-crypto.ts');
    const transport=securityPeer.blindTransport=new WebRTCTransport([{kind:'lan',url:endpoint}]);
    transport.onCourier((data,reply)=>{void(async()=>{
      const packet=await openCourier(data.job,data.hop,securityPeer.blindKey,securityPeer.address);
      const receipt=await signCourier('receipt',{protocol:'automesh-courier-v1',from:securityPeer.address,to:data.job.body.from,id:data.job.body.id,digest:await cipherDigest(data.job.body.packet)},securityPeer.provider);
      await reply(data.job.body.id.replaceAll('-',''),JSON.stringify(receipt)); securityPeer.blindText=packet.content;
    })().catch(error=>{securityPeer.blindError=String(error);});});
    await transport.init(securityPeer.address,{publicKey:await securityPeer.provider.getPublicKeyBytes(),sign:bytes=>securityPeer.provider.sign(bytes)});
  },endpoint);
  await pages[1].waitForFunction(()=>securityPeer.blindText==='blind private delivery',null,{timeout:30000});
  assert.equal(await pages[1].evaluate(()=>securityPeer.blindError),undefined);
  const receiptDeadline=Date.now()+5000;
  while(courier.stats().messages && Date.now()<receiptDeadline)await new Promise(resolve=>setTimeout(resolve,50));
  assert.equal(courier.stats().messages,0);
  await pages[1].evaluate(()=>securityPeer.blindTransport.disconnect());
  assert.deepEqual(pageErrors,[]);
  console.log(JSON.stringify({passed:true,engine:'Chromium',isolatedContexts:3,V2:true,unapprovedPeerRejected:true,nativeDataChannels:true,encryptedMessage:true,fileBytes:65536,signalingRestart:true,blockedPeerRejected:true,offlinePrivateCourier:true,signedReceipt:true,productionNetwork:false}));
  for (const page of pages) await page.evaluate(async()=>{await securityPeer.chat.disconnect();securityPeer.provider.dispose();});
} catch(error) {
  for (const context of browser?.contexts() ?? []) for (const page of context.pages()) {
    console.error(JSON.stringify(await page.evaluate(()=>{const s=globalThis.securityPeer;return s?{address:s.address,routes:s.transport.getPeerRoutes(),securePeers:[...s.chat.securePeers],sessions:[...(s.chat.secureSessions?.sessions??[])].map(([peer,v])=>({peer,phase:v.phase})),connections:s.transport.nodes.flatMap(node=>[...node.transport.connections.values()].map(pc=>({state:pc.connectionState,ice:pc.iceConnectionState,localCandidates:pc.localDescription?.sdp.match(/a=candidate:/g)?.length,remoteCandidates:pc.remoteDescription?.sdp.match(/a=candidate:/g)?.length}))),frames:s.frames,errors:s.errors,trace:s.trace}:{};}).catch(()=>({contextClosed:true}))));
  }
  throw error;
} finally {
  await browser?.close(); vite.kill(); await courier?.close(); await stopSignaling();
  if(courierDirectory)await rm(courierDirectory,{recursive:true,force:true});
}
