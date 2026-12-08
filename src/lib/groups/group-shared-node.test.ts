import { expect, it, vi } from 'vitest';
import { mkdtemp, rm, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { accountIdFromPublicKey } from '$lib/addressing/account-id';
import { PostQuantumIdentity } from '$lib/identity/post-quantum';
import { GroupController } from './GroupController';
import { restoreGroups, type GroupRooms } from './storage';
import { groupDelivery } from './presentation';
import { pruneGroupDeliveries } from './local-delivery-cleanup';
import { CourierController } from '$lib/node/courier-controller';
import { emptyCourierState, restoreCourierState, type CourierState } from '$lib/node/courier-state';
import { emptySessionChats } from '$lib/chat/session-chats';
import { signCourier } from '$lib/node/courier-crypto';
import { nodeProofBytes } from '$lib/node/protocol';
import { sha256Hex } from '$lib/chat/file-transfer';

// Native import: execute the exact canonical runtime snapshot, with a real
// loopback HTTP listener and real request signatures. No production accounts.
async function runtime() {
  const url=new URL('../../../nodes/packages/runtime/src/index.js',import.meta.url).href;
  const fixtures=new URL('../../../nodes/test/fixtures.mjs',import.meta.url).href;
  return { ...(await import(/* @vite-ignore */ url)), ...(await import(/* @vite-ignore */ fixtures)) };
}
async function fixture(recovery=false) {
  const {createNodeService,protector}=await runtime();
  const root=await mkdtemp(join(tmpdir(),'automesh-shared-e2e-')),hosts=['127.0.0.1:0'];
  const secretProtector=protector();
  let service=await createNodeService({directory:root,hosts,origins:['http://localhost:5173'],adminToken:'a'.repeat(64),
    secretProtector,testHttp:true,localRouteScope:'internet'});
  const server=service.createPublicServer();server.listen(0,'127.0.0.1');await once(server,'listening');
  hosts.push('127.0.0.1:'+server.address().port);let url='http://'+hosts[1];
  const accounts=await Promise.all([1,2,3].map(async()=>{const identity=new PostQuantumIdentity();await identity.create();return {
    identity,address:await accountIdFromPublicKey(await identity.getPublicKeyBytes()),
    key:await crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']),publicKey:Buffer.from(await identity.getPublicKeyBytes()).toString('hex') };}));
  await service.state.change((s:any)=>{s.owner={address:accounts[0].address,publicKey:accounts[0].publicKey};
    s.primaryAddress=accounts[0].address;
    s.members=accounts.slice(0,2).map(a=>({address:a.address,publicKey:a.publicKey,senders:[]}));});
  const source={url:'https://node.example',nodeId:service.state.value.nodeId,address:service.courier.address};
  const rooms:GroupRooms[]=[[],[],[]], files=accounts.map(()=>new Map<string,Uint8Array>()),parts=accounts.map(()=>new Map<string,Uint8Array>());
  const progress:{actor:number;hash:string;bytes:number;uploading:boolean}[]=[];
  let direct=true,authorOnline=true,corruptParts=false,interruptSelfAck=false,interruptCancel=false;
  const states:CourierState[]=accounts.map(()=>emptyCourierState()),workers:CourierController[]=[],calls:{actor:number;path:string}[]=[];
  const groups=accounts.map((account,index)=>new GroupController({self:account.address,identity:account.identity,
    recoveryKey:()=>recovery?account.key:null,active:()=>index!==0||authorOnline,contact:()=>true,allowed:()=>true,rooms:()=>rooms[index],nodeEnabled:()=>true,
    save:async(value,file)=>{rooms[index]=restoreGroups(structuredClone(value));if(file)files[index].set(file.hash,file.bytes.slice());},
    files:{read:async(_group,hash)=>files[index].get(hash)?.slice()??null,write:async(_group,hash,bytes)=>{files[index].set(hash,bytes.slice());}},
    transport:{ready:()=>direct,send:async(peer,frame)=>{if(!direct)throw Error('direct offline');
      const target=accounts.findIndex(a=>a.address===peer);queueMicrotask(()=>void groups[target].receive(account.address,frame));}},
  }));
  let nextApiAt=0;
  async function api(index:number,path:string,body:unknown) {
    calls.push({actor:index,path});
    const interrupt=interruptSelfAck&&index===1&&path==='/outbox/group/put';
    if(interrupt){interruptSelfAck=false;const copy={...body as Record<string,unknown>};delete copy.selfReceipt;body=copy;}
    // Respect the production proof/request rate budget even on fast loopback.
    const delay=recovery?Math.max(0,nextApiAt-Date.now()):20;nextApiAt=Math.max(Date.now(),nextApiAt)+80;
    await new Promise(resolve=>setTimeout(resolve,delay));
    const a=accounts[index],raw=JSON.stringify(body),digest=await sha256Hex(new TextEncoder().encode(raw));
    const challenge=await(await fetch(url+'/node/challenge',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({address:a.address,method:'POST',path,digest})})).json();
    const proof={address:a.address,publicKey:a.publicKey,challenge:challenge.challenge,
      signature:Buffer.from(await a.identity.sign(nodeProofBytes(challenge.nodeId,a.address,challenge.challenge,'POST',path,digest))).toString('hex')};
    const response=await fetch(url+path,{method:'POST',headers:{'Content-Type':'application/json','X-Automesh-Proof':Buffer.from(JSON.stringify(proof)).toString('base64url')},body:raw});
    const result=await response.json();if(!response.ok)throw Object.assign(Error(result.error),{limit:result.limit});
    if(interruptCancel&&index===0&&path==='/outbox/group/cancel'){interruptCancel=false;throw Error('simulated_disconnect_after_cancel');}
    if(interrupt)throw Error('simulated_disconnect_after_node_commit');
    if(corruptParts&&index===1&&path==='/group-inbox/parts'&&result.parts?.length){
      const bytes=Buffer.from(result.parts[0].cipher,'base64url');bytes[0]^=1;result.parts[0].cipher=bytes.toString('base64url');
    }
    return result;
  }
  function worker(index:number) {
    const account=accounts[index],g=groups[index];
    const c=new CourierController({...account,state:()=>states[index],update:value=>{states[index]=value;},chats:emptySessionChats,
      persist:async()=>true,receive:()=>{throw Error('private traffic not expected');},delivery:()=>{},publish:async()=>{},error:()=>{},
      groups:{...(recovery?{recovery:{prepare:()=>g.prepareRecovery(),records:()=>g.recoveryRecords(),receive:(value:unknown)=>g.receiveRecovery(value),replay:()=>g.replayRecovery()}}:{}),posts:file=>g.nodePosts(file),eligible:(ref,peer)=>g.canStoreOnNode(ref,peer),status:(ref,peer,value)=>g.recordNodeStatus(ref,peer,value),
        receive:(peer,frame,node)=>g.receiveNodePost(peer,frame,node),
        shared:{posts:includeStopped=>g.sharedNodePosts(includeStopped),eligible:ref=>g.canStoreShared(ref),receive:(peer,job,node)=>g.receiveSharedNode(peer,job,node),
          record:(ref,statuses,storage,proofs)=>g.recordSharedNodeState(ref,statuses,storage,proofs),
          progress:(ref,bytes)=>progress.push({actor:index,hash:ref.hash,bytes,uploading:true})},
        files:{claim:ref=>g.claimFileDownload(ref),progress:(ref,bytes,uploading)=>progress.push({actor:index,hash:ref.hash,bytes,uploading}),load:ref=>g.readFile(ref.group,ref.hash),receive:(peer,frame,node,offer)=>g.receiveNodeFile(peer,frame,node,offer),
          allowed:(ref,peer,offer)=>!!g.nodeFileOffer(ref,peer,offer),accepted:()=>true,
          complete:(ref,peer,node,offer,bytes)=>g.completeNodeFile(ref,peer,node,offer,bytes)}},
      files:{load:async()=>null,offer:()=>{throw Error('private file not expected');},accepted:()=>false,complete:async()=>{throw Error('private file not expected');},progress:()=>{},
        savePart:async(_peer,id,part,bytes)=>{parts[index].set(id+':'+part,bytes.slice());},
        loadPart:async(_peer,id,part)=>parts[index].get(id+':'+part)?.slice()??null,
        cleanup:async(_peer,id,count)=>{for(let part=0;part<count;part++)parts[index].delete(id+':'+part);}},
      request:async(nodeUrl,_nodeId,_identity,_address,path,body)=>{expect(nodeUrl).toBe(source.url);return api(index,path,body);},
    });workers.push(c);return c;
  }
  const group=await groups[0].create('Shared real node',[accounts[1].address,accounts[2].address]);
  await vi.waitFor(()=>expect(rooms.slice(1).every(([r])=>!!r)).toBe(true));
  await groups[1].accept(group);await groups[2].accept(group);
  await vi.waitFor(()=>expect(rooms.every(([r])=>!!r.mls)).toBe(true));
  async function sourceFor(index:number,from=0){
    const now=Date.now(),grant=await signCourier('recipient-inbox',{protocol:'automesh-recipient-inbox-v1',from:accounts[from].address,to:accounts[index].address,
      courier:source.address,nodeId:source.nodeId,issuedAt:now,expiresAt:now+86400000},accounts[from].identity);
    states[index].bundles[accounts[from].address]=await signCourier('prekeys',{protocol:'automesh-courier-v1',from:accounts[from].address,to:accounts[index].address,
      expiresAt:now+86400000,keys:[],senderQueue:{...source,grant}},accounts[from].identity);
  }
  async function poll(c:CourierController){await c.poll();await c.settled();}
  return {get service(){return service;},root,source,accounts,rooms,files,parts,states,groups,group,worker,api,calls,progress,sourceFor,poll,
    restartNode:async()=>{
      await service.close();
      service=await createNodeService({directory:root,hosts,origins:['http://localhost:5173'],adminToken:'a'.repeat(64),secretProtector,testHttp:true,localRouteScope:'internet'});
      const next=service.createPublicServer();next.listen(0,'127.0.0.1');await once(next,'listening');
      const host='127.0.0.1:'+next.address().port;hosts.push(host);url='http://'+host;
      expect(service.state.value.nodeId).toBe(source.nodeId);expect(service.courier.address).toBe(source.address);
    },
    corrupt:(enabled:boolean)=>{corruptParts=enabled;},interruptSelfReceipt:()=>{interruptSelfAck=true;},
    interruptCancellation:()=>{interruptCancel=true;},
    connect:()=>{direct=true;},disconnect:()=>{direct=false;},offline:()=>{direct=false;authorOnline=false;},online:()=>{authorOnline=true;},
    close:async()=>{workers.forEach(c=>c.stop());await Promise.all(workers.map(c=>c.settled()));groups.forEach(g=>g.close());
      await service.close();accounts.forEach(a=>a.identity.dispose());await rm(root,{recursive:true,force:true});},
  };
}

it('uploads text and two group files once to a real node, delivers to guests while author offline, restores queues, then removes every payload on final ACK',async()=>{
  const f=await fixture();
  try{
    f.disconnect();
    const textId=await f.groups[0].send(f.group,'One shared text');
    const payloads=new Map<string,Uint8Array>();
    for(const size of [36135,65001]){
      const bytes=Uint8Array.from({length:size},(_,i)=>i%251);
      const id=await f.groups[0].send(f.group,'One shared file',undefined,{name:`file-${size}.bin`,mime:'application/octet-stream',bytes});
      payloads.set(f.rooms[0][0].entries.find(e=>e.id===id)!.hash,bytes);
    }
    await new Promise(resolve=>setTimeout(resolve,2100));
    f.states[0]={...f.states[0],enabled:true,node:f.source};
    const sender=f.worker(0),[firstHash,firstBytes]=[...payloads][0];
    f.files[0].set(firstHash,new Uint8Array(firstBytes.length).fill(127));
    await f.poll(sender);
    expect(f.calls.filter(c=>c.actor===0&&c.path==='/outbox/file/part')).toHaveLength(0);
    await f.poll(sender); // a bad first source must not block the next file
    expect(f.calls.filter(c=>c.actor===0&&c.path==='/outbox/file/part').length).toBeGreaterThan(0);
    expect([...f.service.courier.groups.records.values()].find((r:any)=>r.seal.body.hash===firstHash)?.status).toBe('uploading');
    f.files[0].set(firstHash,firstBytes.slice());await f.poll(sender);
    for(const [hash,bytes] of payloads){
      const updates=f.progress.filter(p=>p.actor===0&&p.hash===hash&&p.uploading).map(p=>p.bytes);
      expect(updates.some(n=>n>0&&n<bytes.length)).toBe(true);
      expect(updates.at(-1)).toBe(bytes.length);
    }
    const before=await f.api(0,'/outbox/status',{});
    expect(before.quota).toMatchObject({profileMessages:3,profileFiles:2,groupObjects:3,groupOwn:3,groupRelayed:0});
    await expect(sender.configure({...f.source,address:f.accounts[2].address},true)).rejects.toThrow('courier_change_pending');
    expect(f.states[0].node).toEqual(f.source);
    expect(f.calls.filter(c=>c.actor===0&&c.path==='/outbox/group/start')).toHaveLength(3);
    expect(f.service.courier.box.records.size).toBe(0);
    const records=[...f.service.courier.groups.records.values()] as any[];
    expect(records).toHaveLength(3);
    for(const r of records){const filename=r.id.replaceAll('-','')+'.json',raw=await readFile(join(f.service.courier.groups.directory,filename),'utf8');
      expect(raw.split(r.batch.packet)).toHaveLength(2);}
    sender.stop();f.offline();
    await f.sourceFor(1);await f.sourceFor(2);
    for(const index of [1,2]){
      f.states[index]=restoreCourierState(JSON.parse(JSON.stringify(f.states[index])));
      const receiver=f.worker(index);await f.poll(receiver);receiver.stop();
      f.states[index]=restoreCourierState(JSON.parse(JSON.stringify(f.states[index])));
      f.rooms[index]=restoreGroups(JSON.parse(JSON.stringify(f.rooms[index])));
      const resumed=f.worker(index);await f.poll(resumed);await f.poll(resumed);
      for(const [hash,bytes]of payloads){
        expect(await f.groups[index].readFile(f.group,hash)).toEqual(bytes);
        const updates=f.progress.filter(p=>p.actor===index&&p.hash===hash&&!p.uploading).map(p=>p.bytes);
        expect(updates.some(n=>n>0&&n<bytes.length)).toBe(true);
        expect(updates.at(-1)).toBe(bytes.length);
      }
      expect(f.rooms[index][0].entries.some(e=>e.id===textId)).toBe(true);
      if(index===1)expect(f.service.courier.attachments.stats().files).toBe(2);
    }
    expect(f.service.courier.groups.stats().reservedMessages).toBe(0);expect(f.service.courier.attachments.stats().files).toBe(0);
    for(const file of await readdir(f.service.courier.groups.directory))expect(JSON.parse(await readFile(join(f.service.courier.groups.directory,file),'utf8')).batch).toBeUndefined();
    expect(f.calls.some(c=>c.actor!==0&&c.path==='/receive/list')).toBe(false);
    f.online();f.states[0]=restoreCourierState(JSON.parse(JSON.stringify(f.states[0])));
    await f.poll(f.worker(0));
    expect(f.states[0].sharedQueue?.pending).toHaveLength(0);
    for(const entry of f.rooms[0][0].entries)expect(groupDelivery(f.rooms[0][0],entry,f.accounts[0].address).status.label).toBe('Получено всеми');
  }finally{await f.close();}
},60000);

it('reconciles an interrupted cancellation after restart without uploading the remaining file parts',async()=>{
  const f=await fixture();
  try{
    f.disconnect();const bytes=new Uint8Array(32768*10+42).fill(17);
    const id=await f.groups[0].send(f.group,'Cancel partial',undefined,{bytes,name:'partial.bin',mime:'application/octet-stream'});
    const hash=f.rooms[0][0].entries.find(e=>e.id===id)!.hash;
    await new Promise(resolve=>setTimeout(resolve,2100));f.states[0]={...f.states[0],node:f.source,enabled:true};
    const sender=f.worker(0);await f.poll(sender);
    expect(f.service.courier.groups.records.values().next().value.status).toBe('uploading');
    await f.groups[0].setTransfersStopped(f.group,[id],true);f.interruptCancellation();
    await expect(sender.cancelGroup({group:f.group,hash,shared:true,file:true})).rejects.toThrow('simulated_disconnect_after_cancel');
    expect(f.states[0].sharedQueue?.pending[0].canceling).toBe(true);
    await f.groups[0].hideMessages(f.group,[id]);
    f.states[0]=pruneGroupDeliveries(f.states[0],{group:f.group,hashes:[hash]});
    expect(f.states[0].sharedQueue?.pending[0].manifest).toBeUndefined();sender.stop();
    const count=f.calls.filter(c=>c.path==='/outbox/file/part').length;
    f.states[0]=restoreCourierState(JSON.parse(JSON.stringify(f.states[0])));f.rooms[0]=restoreGroups(JSON.parse(JSON.stringify(f.rooms[0])));
    await f.poll(f.worker(0));
    expect(f.states[0].sharedQueue?.pending).toHaveLength(0);
    expect(f.calls.filter(c=>c.path==='/outbox/file/part')).toHaveLength(count);
    expect(f.service.courier.attachments.stats().files).toBe(0);
    expect(f.service.courier.groups.stats().reservedMessages).toBe(0);
    expect(groupDelivery(f.rooms[0][0],f.rooms[0][0].entries.find(e=>e.id===id)!,f.accounts[0].address).status.tone).toBe('neutral');
  }finally{await f.close();}
},60000);

it('cancels a node copy recovered from group history, preserves an earlier recipient ACK and denies cancellation by another member',async()=>{
  const f=await fixture();
  try{
    f.disconnect();const id=await f.groups[0].send(f.group,'One recipient already received');
    const hash=f.rooms[0][0].entries.find(e=>e.id===id)!.hash;
    await new Promise(resolve=>setTimeout(resolve,2100));f.states[0]={...f.states[0],node:f.source,enabled:true};
    const sender=f.worker(0);await f.poll(sender);await f.sourceFor(1);await f.poll(f.worker(1));await f.poll(sender);
    const record=f.service.courier.groups.records.values().next().value;
    expect(Object.keys({...record.receipts,...record.directReceipts})).toContain(f.accounts[1].address);
    await expect(f.api(2,'/outbox/group/cancel',{id:record.id})).rejects.toThrow();
    expect(record.status).toBe('stored');
    // A restored history may have custody metadata but no client outbox index.
    f.states[0].sharedQueue={pending:[],known:{}};
    await f.groups[0].setTransfersStopped(f.group,[id],true);await sender.cancelGroup({group:f.group,hash,shared:true});
    const entry=f.rooms[0][0].entries.find(e=>e.id===id)!;
    expect(entry.nodeStatus?.[f.accounts[1].address]).toBe('delivered');
    expect(entry.nodeStatus?.[f.accounts[2].address]).toBe('canceled');
    expect(f.rooms[1][0].entries.find(e=>e.id===id)?.text).toBe('One recipient already received');
    expect(groupDelivery(f.rooms[0][0],entry,f.accounts[0].address)).toMatchObject({status:{tone:'success',label:'Получено'},count:'1/2'});
    expect(f.service.courier.groups.stats().reservedMessages).toBe(0);
  }finally{await f.close();}
},60000);

it('resumes the same file after client and node restart during both upload and download without repeating saved chunks or acknowledging a partial file',async()=>{
  const f=await fixture();
  try{
    f.disconnect();
    const bytes=Uint8Array.from({length:32768*10+42},(_,i)=>i%251);
    const id=await f.groups[0].send(f.group,'Restart file',undefined,{name:'restart-node.bin',mime:'application/octet-stream',bytes});
    const hash=f.rooms[0][0].entries.find(e=>e.id===id)!.hash;
    await f.sourceFor(1);await f.sourceFor(2);
    await new Promise(resolve=>setTimeout(resolve,2100));f.states[0]={...f.states[0],node:f.source,enabled:true};
    const initial=f.worker(0);await f.poll(initial);initial.stop();
    let record=f.service.courier.groups.records.values().next().value;
    expect(record.status).toBe('uploading');expect(f.service.courier.attachments.records.values().next().value.parts.size).toBe(8);
    expect((await f.service.courier.inbox(f.accounts[1].address,{},'internet')).deliveries).toHaveLength(0);
    f.states[0]=restoreCourierState(JSON.parse(JSON.stringify(f.states[0])));await f.restartNode();
    const sender=f.worker(0);await f.poll(sender);sender.stop();
    expect(f.calls.filter(c=>c.actor===0&&c.path==='/outbox/group/start')).toHaveLength(1);
    expect(f.calls.filter(c=>c.actor===0&&c.path==='/outbox/file/part')).toHaveLength(11);
    record=f.service.courier.groups.records.values().next().value;expect(record.status).toBe('stored');
    f.offline();
    let receiver=f.worker(1);await f.poll(receiver);await f.poll(receiver);receiver.stop();
    expect(f.states[1].incomingFiles[0].nextIndex).toBe(8);expect(f.files[1].size).toBe(0);expect(Object.keys(record.receipts)).toHaveLength(0);
    f.states[1]=restoreCourierState(JSON.parse(JSON.stringify(f.states[1])));f.rooms[1]=restoreGroups(JSON.parse(JSON.stringify(f.rooms[1])));
    await f.restartNode();receiver=f.worker(1);await f.poll(receiver);
    expect(await f.groups[1].readFile(f.group,hash)).toEqual(bytes);expect(f.service.courier.attachments.stats().files).toBe(1);
    const last=f.worker(2);await f.poll(last);await f.poll(last);await f.poll(last);
    expect(await f.groups[2].readFile(f.group,hash)).toEqual(bytes);expect(f.service.courier.attachments.stats().files).toBe(0);
  }finally{await f.close();}
},60000);

it('a different group member backs up the author’s verified P2P file once, pays one relay slot and self-ACKs only after commit',async()=>{
  const f=await fixture();
  try{
    const bytes=Uint8Array.from({length:2048},(_,i)=>i%239),id=await f.groups[0].send(f.group,'Relay file',undefined,{name:'relay.bin',mime:'application/octet-stream',bytes});
    await vi.waitFor(()=>expect(f.rooms[1][0].entries.some(e=>e.id===id)).toBe(true));
    const hash=f.rooms[0][0].entries.find(e=>e.id===id)!.hash;
    await f.groups[1].obtainFile(f.group,hash);expect(await f.groups[1].readFile(f.group,hash)).toEqual(bytes);
    f.offline();await new Promise(resolve=>setTimeout(resolve,2100));
    f.states[1]={...f.states[1],node:f.source,enabled:true};await f.poll(f.worker(1));
    const status=await f.api(1,'/outbox/status',{});
    expect(status.quota).toMatchObject({profileMessages:1,profileFiles:1,groupOwn:0,groupRelayed:1});
    const record=f.service.courier.groups.records.values().next().value;
    expect([...new Set([...Object.keys(record.receipts),...Object.keys(record.directReceipts??{})])]).toEqual([f.accounts[1].address]);
    expect(record.directReceipts[f.accounts[1].address].state).toBe('saved');
    await f.sourceFor(2,1);const receiver=f.worker(2);await f.poll(receiver);await f.poll(receiver);
    expect(await f.groups[2].readFile(f.group,hash)).toEqual(bytes);
    expect(f.service.courier.attachments.stats().files).toBe(0);expect(f.service.courier.groups.stats().reservedMessages).toBe(0);
  }finally{await f.close();}
},60000);

it('does not save or ACK a corrupted node chunk, then automatically retries the original encrypted copy',async()=>{
  const f=await fixture();
  try{
    f.disconnect();const bytes=new Uint8Array(2048).fill(17);
    const id=await f.groups[0].send(f.group,'Integrity',undefined,{name:'integrity.bin',mime:'application/octet-stream',bytes});
    const hash=f.rooms[0][0].entries.find(e=>e.id===id)!.hash;
    await f.sourceFor(1);await new Promise(resolve=>setTimeout(resolve,2100));
    f.states[0]={...f.states[0],node:f.source,enabled:true};const sender=f.worker(0);await f.poll(sender);sender.stop();f.offline();
    f.corrupt(true);const receiver=f.worker(1);await f.poll(receiver);await f.poll(receiver);
    expect(f.files[1].size).toBe(0);expect(f.states[1].acks).toHaveLength(0);
    expect(f.states[1].incomingFiles[0].nextIndex).toBe(0);
    expect(Object.keys(f.service.courier.groups.records.values().next().value.receipts)).toHaveLength(0);
    f.corrupt(false);await f.poll(receiver);
    expect(await f.groups[1].readFile(f.group,hash)).toEqual(bytes);
    expect(f.states[1].incomingFiles).toHaveLength(0);expect(f.states[1].acks).toHaveLength(1);
    expect(f.service.courier.attachments.stats().files).toBe(1); // last recipient still offline
  }finally{await f.close();}
},60000);

it('recovers a relay self-receipt after disconnect between node file commit and ACK without reuploading the object',async()=>{
  const f=await fixture();
  try{
    const bytes=new Uint8Array(2048).fill(19),id=await f.groups[0].send(f.group,'Relay interrupted',undefined,{name:'relay-interrupted.bin',mime:'application/octet-stream',bytes});
    await vi.waitFor(()=>expect(f.rooms[1][0].entries.some(e=>e.id===id)).toBe(true));
    const hash=f.rooms[0][0].entries.find(e=>e.id===id)!.hash;await f.groups[1].obtainFile(f.group,hash);
    // Retain coverage for a file saved by an older client without a portable
    // P2P proof: it must still reconcile the custodian-bound node self-receipt.
    f.rooms[1]=restoreGroups(f.rooms[1].map(room=>({...room,entries:room.entries.map(entry=>({...entry,savedReceipts:undefined}))})));
    f.offline();await new Promise(resolve=>setTimeout(resolve,2100));
    f.states[1]={...f.states[1],node:f.source,enabled:true};f.interruptSelfReceipt();const initial=f.worker(1);await f.poll(initial);initial.stop();
    let record=f.service.courier.groups.records.values().next().value;
    expect(record.status).toBe('stored');expect(Object.keys(record.receipts)).toHaveLength(0);
    f.states[1]=restoreCourierState(JSON.parse(JSON.stringify(f.states[1])));await f.restartNode();
    await f.poll(f.worker(1));record=f.service.courier.groups.records.values().next().value;
    expect(Object.keys(record.receipts)).toEqual([f.accounts[1].address]);
    expect(f.calls.filter(c=>c.actor===1&&c.path==='/outbox/group/start')).toHaveLength(1);
    expect(f.calls.filter(c=>c.actor===1&&c.path==='/outbox/file/part')).toHaveLength(1);
    await f.sourceFor(2,1);const receiver=f.worker(2);await f.poll(receiver);await f.poll(receiver);
    expect(await f.groups[2].readFile(f.group,hash)).toEqual(bytes);expect(f.service.courier.attachments.stats().files).toBe(0);
  }finally{await f.close();}
},60000);

it('acknowledges a replacement custodian from the original durable copy without downloading it twice',async()=>{
  const f=await fixture();
  try{
    const bytes=new Uint8Array(2048).fill(23),id=await f.groups[0].send(f.group,'New custodian',undefined,{name:'custody.bin',mime:'application/octet-stream',bytes});
    await vi.waitFor(()=>expect(f.rooms[1][0].entries.some(e=>e.id===id)).toBe(true));
    const hash=f.rooms[0][0].entries.find(e=>e.id===id)!.hash;await f.groups[1].obtainFile(f.group,hash);
    f.disconnect();await new Promise(resolve=>setTimeout(resolve,2100));
    f.states[0]={...f.states[0],node:f.source,enabled:true};const author=f.worker(0);await f.poll(author);author.stop();f.offline();
    await f.sourceFor(2);const first=f.worker(2);await f.poll(first);await f.poll(first);first.stop();
    expect(await f.groups[2].readFile(f.group,hash)).toEqual(bytes);expect(f.states[2].acks[0].sender).toBe(f.accounts[0].address);
    const downloads=f.calls.filter(c=>c.actor===2&&c.path==='/group-inbox/parts').length;
    await f.service.courier.groups.removeMember(f.accounts[0].address);
    f.states[1]={...f.states[1],node:f.source,enabled:true};await f.poll(f.worker(1));
    expect(f.service.courier.groups.records.values().next().value.owner).toBe(f.accounts[1].address);
    await f.sourceFor(2,1);const replacement=f.worker(2);await f.poll(replacement);
    expect(f.calls.filter(c=>c.actor===2&&c.path==='/group-inbox/parts')).toHaveLength(downloads);
    expect(f.service.courier.attachments.stats().files).toBe(0);
    expect(f.service.courier.groups.records.values().next().value.status).toBe('acknowledged');
  }finally{await f.close();}
},60000);

it('restores a missing group and its node backlog through signed HTTP without any other participant online',async()=>{
  const f=await fixture(true);
  try{
    f.disconnect();f.states[0]={...f.states[0],node:f.source,enabled:true};f.states[1]={...f.states[1],node:f.source,enabled:true};
    const author=f.worker(0),absent=f.worker(1);
    for(let i=0;i<4;i++){await f.poll(author);await f.poll(absent);}
    // The node returns bounded pages ordered by random record IDs. A checkpoint
    // is not guaranteed to be on the first page; inspect the complete inbox.
    const before:{records:any[]}={records:[]};let cursor='';
    for(let page=0;page<16;page++){
      const batch=await f.api(1,'/group-state/list',{cursor});before.records.push(...batch.records);cursor=batch.cursor;
      if(!cursor)break;
    }
    expect(cursor).toBe('');
    expect(before.records.some((r:any)=>r.body.kind==='checkpoint'&&r.body.from===f.accounts[1].address)).toBe(true);
    expect(before.records.some((r:any)=>r.body.kind==='checkpoint'&&r.body.from===f.accounts[0].address)).toBe(false);
    const privateCopy=[...f.groups[0].recoveryRecords()].find(a=>a.body.kind==='checkpoint')!;
    await expect(f.api(2,'/group-state/put',{value:privateCopy})).rejects.toThrow('group_state_denied');
    await f.groups[0].exclude(f.group,f.accounts[2].address);
    await f.groups[0].updateSettings(f.group,'Changed during absence','');
    const id=await f.groups[0].send(f.group,'Durable offline backlog');
    for(let i=0;i<6;i++)await f.poll(author);
    author.stop();absent.stop();f.offline();f.rooms[1]=[];
    const returning=f.worker(1);
    for(let i=0;i<8;i++)await f.poll(returning);
    expect(f.rooms[1][0].title).toBe('Changed during absence');
    expect(f.rooms[1][0].members).not.toContain(f.accounts[2].address);
    expect(f.rooms[1][0].entries.find(e=>e.id===id)?.text).toBe('Durable offline backlog');
    expect(f.rooms[1][0].receiveOnly).toBe(true);
    expect(f.rooms[1][0].repair).toBeDefined();
  }finally{await f.close();}
},60000);

it('stops a partial node upload after all original recipients save over P2P and stays stopped after restart',async()=>{
  const f=await fixture();
  try{
    f.disconnect();const bytes=new Uint8Array(32768*10+12).fill(37);
    const id=await f.groups[0].send(f.group,'P2P wins remaining upload',undefined,{name:'stop-after-everyone.bin',mime:'application/octet-stream',bytes});
    const hash=f.rooms[0][0].entries.find(e=>e.id===id)!.hash;
    await new Promise(resolve=>setTimeout(resolve,2100));f.states[0]={...f.states[0],node:f.source,enabled:true};
    let sender=f.worker(0);await f.poll(sender);
    expect(f.service.courier.groups.records.values().next().value.status).toBe('uploading');
    const chunks=f.calls.filter(c=>c.actor===0&&c.path==='/outbox/file/part').length;
    expect(chunks).toBe(8);const oldQueue=structuredClone(f.states[0].sharedQueue);
    f.connect();
    for(const n of [1,2]){
      const entry=f.rooms[0][0].entries.find(e=>e.id===id)!;
      await f.groups[n].receive(f.accounts[0].address,{type:'message',group:f.group,packet:entry.packet,seal:entry.nodeSeal});
      await f.groups[n].obtainFile(f.group,hash);
    }
    await vi.waitFor(()=>expect(f.rooms[0][0].entries.find(e=>e.id===id)?.savedReceipts).toHaveLength(2));
    f.disconnect();await f.poll(sender);
    expect(f.service.courier.attachments.stats().files).toBe(0);
    expect(f.service.courier.groups.records.values().next().value.status).toBe('acknowledged');
    expect(f.calls.filter(c=>c.actor===0&&c.path==='/outbox/file/part')).toHaveLength(chunks);
    sender.stop();f.states[0]={...restoreCourierState(structuredClone(f.states[0])),sharedQueue:oldQueue};await f.restartNode();
    sender=f.worker(0);for(let n=0;n<3;n++)await f.poll(sender);
    expect(f.states[0].sharedQueue!.pending).toHaveLength(0);
    expect(f.calls.filter(c=>c.actor===0&&c.path==='/outbox/file/part')).toHaveLength(chunks);
    expect(f.service.courier.attachments.stats().files).toBe(0);
  }finally{await f.close();}
},60000);
