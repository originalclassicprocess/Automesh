import { waitForBrowserTestServer } from './browser-test-server.mjs';
// Fresh isolated browser contexts and public synthetic seed bytes only.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
const moduleRoot = process.argv[2];
if (!moduleRoot) throw Error('Pass Playwright node_modules directory');
const { chromium, webkit } = await import(pathToFileURL(resolve(moduleRoot, 'playwright-core/index.mjs')).href);
const root = resolve(import.meta.dirname, '..'), origin = 'http://127.0.0.1:5259';
const vite = spawn(process.execPath, [resolve(root, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5259', '--strictPort'], { cwd: root, windowsHide: true });
vite.stderr.pipe(process.stderr);
const results = [];
try {
 await waitForBrowserTestServer(vite, origin);
  for (const engine of [chromium, webkit]) {
    if (engine === webkit && !existsSync(webkit.executablePath())) throw Error('WebKit is required for the post-quantum browser check');
    const executablePath = engine === chromium ? [chromium.executablePath(), 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync) : undefined;
    const browser = await engine.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    try {
      const context = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ru-RU' });
      await context.routeWebSocket('**/*', socket => socket.close());
      await context.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
      const page = await context.newPage();
      const pageErrors=[];page.on('pageerror',error=>pageErrors.push(error.message));
      await page.goto(origin);
      const measured = await page.evaluate(async () => {
        const start = performance.now();
        const { PostQuantumIdentity } = await import('/src/lib/identity/post-quantum.ts');
        const { accountIdFromPublicKey } = await import('/src/lib/addressing/account-id.js');
        const { SecureSessions } = await import('/src/lib/chat/secure-session.ts');
        const mls = await import('/src/lib/groups/mls.ts');
        const { RadioCrypto, encodeRadioContact, parseRadioContact } = await import('/src/lib/radio/crypto.ts');
        const { generateCourierKey, signCourier, createCourierJob, openCourier } = await import('/src/lib/node/courier-crypto.ts');
        const { cipherDigest } = await import('/src/lib/node/offline-crypto.ts');
        const { encodeChatContent } = await import('/src/lib/chat/message-details.ts');
        const a = new PostQuantumIdentity(), b = new PostQuantumIdentity();
        await a.fromSeed(new Uint8Array(32).fill(1)); await b.fromSeed(new Uint8Array(32).fill(2));
        const ids = await Promise.all([a, b].map(async id => accountIdFromPublicKey(await id.getPublicKeyBytes())));
        const check = (v, label) => { if (!v) throw Error(label); };
        const data = new TextEncoder().encode('Browser PQ check');
        const signature = await a.sign(data); check(await a.verify(data, signature), 'browser signature');
        signature[signature.length - 1] ^= 1; check(!await a.verify(data, signature), 'reject damaged signature');
        const generatedMs = performance.now() - start;
        const {WebCryptoIdentity}=await import('/src/lib/identity/webcrypto.ts');
        const {NODE_KEY_TRANSITION,nodeKeyTransitionBytes,verifyNodeKeyTransition}=await import('/nodes/packages/protocol/src/node-key-transition.js');
        const legacy=new WebCryptoIdentity();await legacy.create();
        try{
          const hex=bytes=>Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
          const proof={protocol:NODE_KEY_TRANSITION,nodeId:'a'.repeat(32),oldPublicKey:hex(await legacy.getPublicKeyBytes()),newPublicKey:hex(await a.getPublicKeyBytes()),createdAt:Date.now(),oldSignature:'',newSignature:''};
          const bytes=nodeKeyTransitionBytes(proof);proof.oldSignature=hex(await legacy.sign(bytes));proof.newSignature=hex(await a.sign(bytes));
          const oldAddress=await accountIdFromPublicKey(await legacy.getPublicKeyBytes());
          check((await verifyNodeKeyTransition(proof,{nodeId:proof.nodeId,oldAddress})).address===ids[0],'browser node key continuity');
          let rejected=false;try{await verifyNodeKeyTransition({...proof,nodeId:'b'.repeat(32)},{nodeId:proof.nodeId,oldAddress});}catch{rejected=true;}
          check(rejected,'browser rejects another installation');
        }finally{legacy.dispose();}
        const peers = new Map(), queue = [], ready = new Set();
        for (const [i, id] of ids.entries()) peers.set(id, new SecureSessions(id,
          async (to, frame) => { queue.push([id, to, frame]); }, () => ready.add(id), { version: 2 }));
        try {
          await peers.get(ids[0]).start(ids[1]); await peers.get(ids[1]).start(ids[0]);
          while (queue.length) { const [from, to, frame] = queue.shift(); await peers.get(to).receive(from, frame); }
          check(ready.size === 2, 'browser X-Wing handshake');
          const frame = await peers.get(ids[0]).encrypt(ids[1], data);
          check(new TextDecoder().decode(await peers.get(ids[1]).receive(ids[0], frame)) === 'Browser PQ check', 'browser AES');
          const key = await generateCourierKey(ids[0], Date.now() + 60000);
          const bundle = await signCourier('prekeys', { protocol: 'automesh-courier-v1', from: ids[1], to: ids[0],
            expiresAt: key.expiresAt, keys: [{ id: key.id, publicKey: key.publicKey }] }, b);
          const job = await createCourierJob(a, ids[0], ids[0], bundle, key, crypto.randomUUID(), Date.now(), encodeChatContent('Browser node mail'));
          const hop = await signCourier('hop', { protocol: 'automesh-courier-v1', courier: ids[0], id: job.body.id, digest: await cipherDigest(job.body.packet) }, a);
          check((await openCourier(job, hop, key, ids[1])).content === encodeChatContent('Browser node mail'), 'browser HPKE');
          const room = { id: crypto.randomUUID(), title: 'Browser group', owner: ids[0], members: ids, keys: {}, entries: [] };
          const draft = await mls.createGroupKey(room, ids[1], b); room.keys[ids[1]] = draft.packet;
          const established = await mls.establishGroup(room, a);
          const joined = await mls.acceptGroupWelcome({ ...room, draft }, established.welcome);
          const sent = await mls.encryptGroupPost({ ...room, mls: established.mls }, { id: crypto.randomUUID(), from: ids[0], text: 'Browser MLS' }, a);
          check((await mls.decryptGroupPost({ ...room, mls: joined }, sent.entry.packet, sent.entry.hash)).entry.text === 'Browser MLS', 'browser MLS');
          const radio = await RadioCrypto.create(a, 'a'.repeat(64), 100);
          try { check((await parseRadioContact(encodeRadioContact(radio.contact), 'a'.repeat(64))).body.account === ids[0], 'browser radio delegation'); }
          finally { radio.dispose(); }
          return { signatureBytes: signature.length, generatedMs: Math.round(generatedMs), totalMs: Math.round(performance.now() - start), welcomeCharacters: established.welcome.length };
        } finally { peers.forEach(peer => peer.close()); a.dispose(); b.dispose(); }
      });
      assert.equal(measured.signatureBytes, 3378);
      await page.evaluate(async()=>{const{mountProtectionBrowserCheck}=await import('/src/lib/identity/protection-browser-check.ts');globalThis.__closeProtectionCheck=await mountProtectionBrowserCheck();});
      for(const width of[320,390,1100]){
        await page.setViewportSize({width,height:844});
        const layout=await page.evaluate(()=>{const root=document.getElementById('automesh-protection-browser-check');return {count:root.querySelectorAll('details').length,overflow:root.scrollWidth>root.clientWidth||[...root.querySelectorAll('details')].some(d=>d.scrollWidth>d.clientWidth)};});
        assert.equal(layout.count,3);assert.equal(layout.overflow,false,`protection profile overflow at ${width}`);
      }
      await page.evaluate(()=>globalThis.__closeProtectionCheck());assert.deepEqual(pageErrors,[]);
      results.push({ engine: engine.name(), status: 'passed',nodeKeyContinuity:true,protectionWidths:[320,390,1100], ...measured });
    } finally { await browser.close(); }
  }
  console.log(JSON.stringify({ postQuantumBrowser: results }));
} finally { vite.kill(); }
