import {expect,it,vi} from 'vitest';
import {groupContextFingerprint,signMembership} from './mls';
import {GroupController} from './GroupController';
import {PostQuantumIdentity} from '$lib/identity/post-quantum';
import {accountIdFromPublicKey} from '$lib/addressing/account-id';
import {deriveChatStoreKey} from '$lib/chat/local-store';
import {openGroupArchive,type GroupArchive} from './recovery';
import {restoreGroups,type GroupRooms} from './storage';
import {parseGroupFrame} from './protocol';

async function fixture(count=3,late:number[]=[]){
  const accounts=await Promise.all(Array.from({length:count},(_,i)=>i+1).map(async n=>{const seed=new Uint8Array(32).fill(n),identity=new PostQuantumIdentity();
    await identity.fromSeed(seed);const address=await accountIdFromPublicKey(await identity.getPublicKeyBytes());
    return {identity,address,key:await deriveChatStoreKey(seed,address)};}));
  const rooms:GroupRooms[]=accounts.map(()=>[]),offline=new Set<number>(late),errors:unknown[]=[];
  const controllers=accounts.map((a,index)=>new GroupController({self:a.address,identity:a.identity,active:()=>true,
    contact:()=>true,allowed:()=>true,nodeEnabled:()=>true,recoveryKey:()=>a.key,rooms:()=>rooms[index],
    save:async value=>{rooms[index]=restoreGroups(structuredClone(value));},
    transport:{ready:peer=>!offline.has(index)&&!offline.has(accounts.findIndex(a=>a.address===peer)),send:async(peer,frame)=>{
      const target=accounts.findIndex(a=>a.address===peer);if(offline.has(index)||offline.has(target))throw Error('offline');
      const parsed=parseGroupFrame(frame);if(!parsed)errors.push(Error('invalid_frame:'+frame.type));expect(parsed).toBeTruthy();queueMicrotask(()=>void controllers[target].receive(a.address,parsed).catch(e=>errors.push(e)));}}}));
  const group=await controllers[0].create('Durable group',accounts.slice(1).map(a=>a.address));
  for(let index=1;index<count;index++){
    if(offline.delete(index)){controllers[0].peerOnline(accounts[index].address);controllers[index].peerOnline(accounts[0].address);}
    await vi.waitFor(()=>expect(!!rooms[index][0]).toBe(true));await controllers[index].accept(group);
  }
  await vi.waitFor(()=>expect(rooms.every(([room])=>!!room.mls)).toBe(true),{timeout:10000});
  await Promise.all(controllers.map(c=>c.settled()));
  return {accounts,rooms,controllers,group,offline,errors,close:()=>{controllers.forEach(c=>c.close());accounts.forEach(a=>a.identity.dispose());}};
}

it('answers a signed fresh-key request even when the member already has the same group context',async()=>{
  const f=await fixture(4);
  try{
    expect(await groupContextFingerprint(f.rooms[0][0])).toBe(await groupContextFingerprint(f.rooms[1][0]));
    await f.controllers[1].repairGroup(f.group);
    await vi.waitFor(()=>expect(!!f.rooms[1][0].repair,JSON.stringify({epochs:f.rooms.map(r=>r[0].epoch??1),departed:f.rooms.map(r=>!!r[0].departed),errors:f.errors.map(e=>e instanceof Error?e.message:'unknown')})).toBe(false),{timeout:25000});
    await Promise.all(f.controllers.map(c=>c.settled()));
    const id=await f.controllers[1].send(f.group,'Recovered sender');
    await vi.waitFor(()=>expect(f.rooms.every(([room])=>room.entries.some(e=>e.id===id))).toBe(true),{timeout:10000});
    expect(f.errors).toEqual([]);
  }finally{f.close();}
},60000);

it('lets all four initial V2 invitees send after two arrive late',async()=>{
  const f=await fixture(4,[2,3]);
  try{
    for(let i=0;i<4;i++){
      expect(!!f.rooms[i][0].repair||!!f.rooms[i][0].receiveOnly).toBe(false);
      const id=await f.controllers[i].send(f.group,'Initial member '+i);
      await vi.waitFor(()=>expect(f.rooms.every(([room])=>room.entries.some(e=>e.id===id))).toBe(true),{timeout:10000});
      await vi.waitFor(()=>expect(f.rooms[i][0].entries.find(e=>e.id===id)?.receivedBy?.length).toBe(3),{timeout:10000});
    }
    expect(f.errors).toEqual([]);
  }finally{f.close();}
},30000);

it('restores a missing local group from its own encrypted checkpoint and replays missed removal/settings without online peers',async()=>{
  const f=await fixture();
  try{
    await f.controllers[1].prepareRecovery();
    const checkpoint=[...f.controllers[1].recoveryRecords()].find(a=>a.body.kind==='checkpoint')!;
    await expect(openGroupArchive(checkpoint,f.accounts[2].key)).rejects.toThrow();
    f.offline.add(1);
    await f.controllers[0].exclude(f.group,f.accounts[2].address);
    await vi.waitFor(()=>expect(f.rooms[0][0].epoch).toBe(2));
    await f.controllers[0].updateSettings(f.group,'Renamed while absent','');
    const id=await f.controllers[0].send(f.group,'Waited on node');
    const entry=f.rooms[0][0].entries.find(e=>e.id===id)!;
    const archives=[...f.controllers[0].recoveryRecords()].filter(a=>(a.body.kind==='controls'||a.body.kind==='changes')&&a.body.members.includes(f.accounts[1].address));
    f.offline.add(0);f.offline.add(2);f.rooms[1]=[];
    await f.controllers[1].receiveRecovery(checkpoint);
    expect(f.rooms[1][0].mls).toBeTruthy();expect(f.rooms[1][0].epoch??1).toBe(1);
    // Deliberately return newer archives before the missing commit.
    for(const a of archives.sort((a,b)=>b.body.epoch-a.body.epoch))await f.controllers[1].receiveRecovery(a);
    await f.controllers[1].replayRecovery();
    expect(f.rooms[1][0].members).toEqual(f.rooms[0][0].members);
    expect(f.rooms[1][0].epoch).toBe(2);expect(f.rooms[1][0].title).toBe('Renamed while absent');
    expect(f.rooms[1][0].membershipEvents?.some(e=>e.kind==='removed'&&e.target===f.accounts[2].address)).toBe(true);
    await f.controllers[1].receive(f.accounts[0].address,{type:'message',group:f.group,packet:entry.packet,seal:entry.nodeSeal},'node');
    expect(f.rooms[1][0].entries.find(e=>e.id===id)?.text).toBe('Waited on node');
    expect(f.errors).toEqual([]);
  }finally{f.close();}
},30000);

it('delivers an offline deletion/leave intent through archived controls and never resurrects it from an older checkpoint',async()=>{
  const f=await fixture();
  try{
    await f.controllers[1].prepareRecovery();const old=[...f.controllers[1].recoveryRecords()].find(a=>a.body.kind==='checkpoint')!;
    f.offline.add(0);f.offline.add(2);f.offline.add(1);
    await f.controllers[1].leave(f.group,undefined,true);await f.controllers[1].prepareRecovery();
    await f.controllers[1].receiveRecovery(old);expect(f.rooms[1][0].leaving?.by).toBe(f.accounts[1].address);
    const controls=[...f.controllers[1].recoveryRecords()].filter(a=>a.body.kind==='controls'||a.body.kind==='changes');
    for(const value of controls)await f.controllers[0].receiveRecovery(value);
    await f.controllers[0].replayRecovery();
    expect(f.rooms[0][0].members).not.toContain(f.accounts[1].address);
    expect(f.rooms[0][0].membershipEvents?.some(e=>e.kind==='left'&&e.target===f.accounts[1].address)).toBe(true);
    const owner=[...f.controllers[0].recoveryRecords()].filter(a=>a.body.kind==='controls'||a.body.kind==='changes');
    for(const value of owner)await f.controllers[2].receiveRecovery(value);await f.controllers[2].replayRecovery();
    expect(f.rooms[2][0].members).not.toContain(f.accounts[1].address);
    expect(f.rooms[2][0].membershipEvents?.some(e=>e.kind==='left')).toBe(true);
  }finally{f.close();}
},30000);

it('repairs two valid divergent MLS branches with the owner and requester online at different times, preserving local history',async()=>{
  const f=await fixture(4);let otherOwner:GroupController|undefined;
  try{
    await f.controllers[1].send(f.group,'Keep my local history');
    await vi.waitFor(()=>expect(f.rooms[0][0].entries).toHaveLength(1));
    let clone=restoreGroups(structuredClone(f.rooms[0]));
    otherOwner=new GroupController({self:f.accounts[0].address,identity:f.accounts[0].identity,active:()=>true,
      contact:()=>true,allowed:()=>true,recoveryKey:()=>f.accounts[0].key,rooms:()=>clone,
      save:async value=>{clone=restoreGroups(structuredClone(value));},transport:{ready:()=>false,send:async()=>{}}});
    f.offline.add(1);f.offline.add(3);
    await f.controllers[0].exclude(f.group,f.accounts[2].address);
    await otherOwner.exclude(f.group,f.accounts[2].address);
    const alternate=clone[0].changes!.at(-1)!;
    await f.controllers[1].receive(f.accounts[0].address,alternate.plan);
    await f.controllers[1].receive(f.accounts[0].address,alternate.commit);
    expect(f.rooms[1][0].epoch).toBe(2);
    const canonical=await groupContextFingerprint(f.rooms[0][0]);
    expect(await groupContextFingerprint(f.rooms[1][0])).not.toBe(canonical);
    f.offline.add(0);f.offline.add(2);
    await f.controllers[1].receive(f.accounts[0].address,{type:'sync',group:f.group,known:[],seen:[],hasWelcome:true,epoch:2,context:canonical});
    const request=f.rooms[1][0].repair!.request;
    f.rooms[1]=restoreGroups(structuredClone(f.rooms[1]));
    expect(f.rooms[1][0].repair?.draft).toBeDefined();
    // The owner handles the durable public request while the requester is absent.
    await f.controllers[0].receiveRecovery(request);
    expect(f.rooms[0][0].epoch).toBe(4);
    const result=[...f.controllers[0].recoveryRecords()].find(a=>a.body.kind==='repair'&&a.body.repair?.type==='welcome')!;
    expect(result).toBeDefined();
    await f.controllers[1].receiveRecovery(result);
    expect(f.rooms[1][0].repair).toBeUndefined();expect(f.rooms[1][0].receiveOnly).toBeUndefined();
    expect(f.rooms[1][0].entries[0].text).toBe('Keep my local history');
    for(const n of [0,1])expect(f.rooms[n][0].membershipEvents?.filter(e=>e.target===f.accounts[1].address).map(e=>e.kind)).toEqual(['recovered']);
    expect(await groupContextFingerprint(f.rooms[1][0])).toBe(await groupContextFingerprint(f.rooms[0][0]));
    // The other absent participant replays ordinary compatible commits.
    const records=[...f.controllers[0].recoveryRecords()].filter(a=>a.body.kind==='controls'||a.body.kind==='changes'||a.body.kind==='repair'&&a.body.repair?.type==='welcome');
    for(const record of records.reverse())await f.controllers[3].receiveRecovery(record);
    await f.controllers[3].replayRecovery();
    expect(await groupContextFingerprint(f.rooms[3][0])).toBe(await groupContextFingerprint(f.rooms[0][0]));
    expect(f.rooms[3][0].membershipEvents?.filter(e=>e.target===f.accounts[1].address).map(e=>e.kind)).toEqual(['recovered']);
    const id=await f.controllers[0].send(f.group,'After repair'),entry=f.rooms[0][0].entries.find(e=>e.id===id)!;
    for(const index of [1,3]){
      await f.controllers[index].receive(f.accounts[0].address,{type:'message',group:f.group,packet:entry.packet,seal:entry.nodeSeal},'node');
      expect(f.rooms[index][0].entries.find(e=>e.id===id)?.text).toBe('After repair');
    }
  }finally{otherOwner?.close();f.close();}
},30000);

it('imports a missing checkpoint for receiving only until fresh sender keys are established',async()=>{
  const f=await fixture();
  try{
    f.offline.add(0);f.offline.add(1);f.offline.add(2);
    await f.controllers[1].prepareRecovery();const checkpoint=[...f.controllers[1].recoveryRecords()].find(a=>a.body.kind==='checkpoint')!;
    f.rooms[1]=[];await f.controllers[1].receiveRecovery(checkpoint);
    expect(f.rooms[1][0].receiveOnly).toBe(true);
    await expect(f.controllers[1].send(f.group,'must not reuse the copied sender ratchet')).rejects.toThrow('group_message_unavailable');
    await f.controllers[1].prepareRecovery();expect(f.rooms[1][0].repair).toBeDefined();
  }finally{f.close();}
},30000);

it('fences a restored owner with a fresh epoch and keeps the previous account copy receive-only',async()=>{
  const f=await fixture();let older:GroupController|undefined;
  try{
    await vi.waitFor(()=>expect(f.accounts.every(a=>f.rooms[0][0].stateCapable?.[a.address])).toBe(true),{timeout:10000});
    f.offline.add(0);f.offline.add(1);f.offline.add(2);
    await f.controllers[0].prepareRecovery();
    const oldCheckpoint=[...f.controllers[0].recoveryRecords()].find(a=>a.body.kind==='checkpoint')!;
    let olderRooms=restoreGroups(structuredClone(f.rooms[0]));
    older=new GroupController({self:f.accounts[0].address,identity:f.accounts[0].identity,active:()=>true,
      contact:()=>true,allowed:()=>true,recoveryKey:()=>f.accounts[0].key,rooms:()=>olderRooms,
      save:async value=>{olderRooms=restoreGroups(structuredClone(value));},transport:{ready:()=>false,send:async()=>{}}});
    f.rooms[0]=[];await f.controllers[0].receiveRecovery(oldCheckpoint);
    await expect(f.controllers[0].send(f.group,'copied ratchet must stay blocked')).rejects.toThrow();
    await f.controllers[0].prepareRecovery();expect(f.rooms[0][0].epoch).toBe(2);expect(f.rooms[0][0].receiveOnly).toBeUndefined();
    const record=[...f.controllers[0].recoveryRecords()].find(a=>a.body.kind==='changes'&&a.body.epoch===1)!;
    expect(record).toBeDefined();
    for(const index of [1,2])await f.controllers[index].receiveRecovery(record);
    expect(f.rooms[1][0].epoch).toBe(2);expect(f.rooms[2][0].epoch).toBe(2);
    await older.receiveRecovery(record);
    expect(olderRooms[0].receiveOnly).toBe(true);expect(olderRooms[0].plan?.rotate).toBe(true);
    const checkpoint=[...f.controllers[0].recoveryRecords()].find(a=>a.body.kind==='checkpoint')!;
    await older.receiveRecovery(checkpoint);expect(olderRooms[0].epoch).toBe(2);expect(olderRooms[0].receiveOnly).toBe(true);
    await older.prepareRecovery();expect(olderRooms[0].epoch).toBe(2); // no automatic writer ping-pong
    await expect(older.send(f.group,'previous writer must not reuse fresh sender keys')).rejects.toThrow();
    const id=await f.controllers[0].send(f.group,'Fresh sender'),entry=f.rooms[0][0].entries.find(e=>e.id===id)!;
    await f.controllers[1].receive(f.accounts[0].address,{type:'message',group:f.group,packet:entry.packet,seal:entry.nodeSeal},'node');
    expect(f.rooms[1][0].entries.at(-1)?.text).toBe('Fresh sender');
  }finally{older?.close();f.close();}
},30000);

it('recovers a legacy missing group through an owner roster and an offline fresh-key request without re-adding the account',async()=>{
  const f=await fixture();
  try{
    f.offline.add(0);f.offline.add(1);f.offline.add(2);
    await f.controllers[0].prepareRecovery();
    const roster=[...f.controllers[0].recoveryRecords()].find(a=>a.body.kind==='roster')!;
    f.rooms[1]=[];await f.controllers[1].receiveRecovery(roster);
    expect(f.rooms[1][0].owner).toBe(f.accounts[0].address);
    await expect(f.controllers[1].send(f.group,'not before acceptance')).rejects.toThrow();
    await f.controllers[1].accept(f.group);
    const request=f.rooms[1][0].repair!.request;
    await f.controllers[0].receiveRecovery(request);
    const response=[...f.controllers[0].recoveryRecords()].find(a=>a.body.kind==='repair'&&a.body.repair?.type==='welcome')!;
    await f.controllers[1].receiveRecovery(response);
    expect(f.rooms[1][0].mls).toBeDefined();expect(f.rooms[1][0].repair).toBeUndefined();
    for(const a of f.controllers[0].recoveryRecords())if(a.body.kind!=='checkpoint')await f.controllers[1].receiveRecovery(a);
    await f.controllers[1].replayRecovery();
    expect(f.rooms[1][0].title).toBe('Durable group');
    expect(await groupContextFingerprint(f.rooms[1][0])).toBe(await groupContextFingerprint(f.rooms[0][0]));
  }finally{f.close();}
},30000);

it('honours an offline leave after unrelated membership changes but rejects that old leave after explicit re-admission',async()=>{
  const f=await fixture(4);
  try{
    f.offline.add(0);f.offline.add(1);f.offline.add(2);f.offline.add(3);
    const leave=await signMembership({type:'group-leave',group:f.group,epoch:1,by:f.accounts[1].address},f.accounts[1].identity);
    await f.controllers[0].exclude(f.group,f.accounts[3].address);expect(f.rooms[0][0].epoch).toBe(2);
    await f.controllers[0].receive(f.accounts[2].address,leave);
    expect(f.rooms[0][0].members).not.toContain(f.accounts[1].address);
    expect(f.rooms[0][0].membershipEvents?.at(-1)?.kind).toBe('left');
    // Deliver removal, then explicitly invite the same account again.
    for(const a of f.controllers[0].recoveryRecords())if(a.body.kind==='changes')await f.controllers[1].receiveRecovery(a);
    expect(f.rooms[1][0].departed).toBe(f.accounts[1].address);
    await f.controllers[0].invite(f.group,f.accounts[1].address);
    const offer=f.rooms[0][0].offer!;
    await f.controllers[1].receive(f.accounts[0].address,offer);await f.controllers[1].accept(f.group);
    await f.controllers[0].receive(f.accounts[1].address,{type:'group-join',group:f.group,epoch:offer.epoch,change:offer.change,packet:f.rooms[1][0].draft!.packet});
    expect(f.rooms[0][0].members).toContain(f.accounts[1].address);const epoch=f.rooms[0][0].epoch;
    await f.controllers[0].receive(f.accounts[2].address,leave);
    expect(f.rooms[0][0].epoch).toBe(epoch);expect(f.rooms[0][0].members).toContain(f.accounts[1].address);
  }finally{f.close();}
},30000);

it('keeps every signed rename notice when an absent member receives only the latest settings snapshot',async()=>{
  const f=await fixture();
  try{
    f.offline.add(0);f.offline.add(1);f.offline.add(2);
    for(const title of ['First name','Second name','Final name'])await f.controllers[0].updateSettings(f.group,title,'');
    const records=[...f.controllers[0].recoveryRecords()].filter(a=>a.body.kind==='controls');
    for(const a of records)await f.controllers[1].receiveRecovery(a);
    expect(f.rooms[1][0].title).toBe('Final name');
    expect(f.rooms[1][0].membershipEvents?.filter(e=>e.kind==='settings').map(e=>e.title)).toEqual(['First name','Second name','Final name']);
    for(const a of records)await f.controllers[1].receiveRecovery(a);
    expect(f.rooms[1][0].membershipEvents?.filter(e=>e.kind==='settings')).toHaveLength(3);
  }finally{f.close();}
},30000);

it('decrypts the node backlog after more than four missed key epochs while keeping restored sender keys blocked',async()=>{
  const f=await fixture();
  try{
    await f.controllers[1].prepareRecovery();const checkpoint=[...f.controllers[1].recoveryRecords()].find(a=>a.body.kind==='checkpoint')!;
    f.offline.add(0);f.offline.add(1);f.offline.add(2);
    const id=await f.controllers[0].send(f.group,'Old backlog before several changes');
    const entry=f.rooms[0][0].entries.find(e=>e.id===id)!;
    // Owner restoration is an authenticated rotation; repeat on independent
    // receive-only restored sessions to create real missed Commit boundaries.
    for(let i=0;i<5;i++){
      await f.controllers[0].prepareRecovery();const own=[...f.controllers[0].recoveryRecords()].find(a=>a.body.kind==='checkpoint')!;
      const history=[...f.controllers[0].recoveryRecords()];f.rooms[0]=[];await f.controllers[0].receiveRecovery(own);
      f.rooms[0][0].recovery!.archives=history;await f.controllers[0].prepareRecovery();
    }
    expect(f.rooms[0][0].epoch).toBe(6);
    f.rooms[1]=[];await f.controllers[1].receiveRecovery(checkpoint);
    for(const a of [...f.controllers[0].recoveryRecords()].filter(a=>a.body.kind==='changes').reverse())await f.controllers[1].receiveRecovery(a);
    await f.controllers[1].replayRecovery();expect(f.rooms[1][0].epoch).toBe(6);
    expect(f.rooms[1][0].receiveOnly).toBe(true);
    await f.controllers[1].receive(f.accounts[0].address,{type:'message',group:f.group,packet:entry.packet,seal:entry.nodeSeal},'node');
    expect(f.rooms[1][0].entries.find(e=>e.id===id)?.text).toBe('Old backlog before several changes');
  }finally{f.close();}
},30000);
