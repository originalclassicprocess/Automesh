import {it,expect,vi} from 'vitest';
import {GroupController} from './GroupController';
import {restoreGroups,groupFileOffer,type GroupRooms} from './storage';
import {WebCryptoIdentity} from '$lib/identity/webcrypto';
import {accountIdFromPublicKey} from '$lib/addressing/account-id';
it('delivers voice hints through MLS without changing the legacy file offer, and restores them locally',async()=>{
 const actors=await Promise.all([1,2].map(async n=>{const identity=new WebCryptoIdentity();await identity.fromSeed(new Uint8Array(32).fill(n));return{identity,id:await accountIdFromPublicKey(await identity.getPublicKeyBytes())};}));
 const enabled=[true,true],states:GroupRooms[]=[[],[]],controllers:GroupController[]=[];
 for(const [i,a]of actors.entries())controllers.push(new GroupController({self:a.id,identity:a.identity,active:()=>enabled[i],allowed:()=>true,contact:()=>true,rooms:()=>states[i],save:async r=>{states[i]=restoreGroups(structuredClone(r));},files:{read:async()=>null,write:async()=>{}},transport:{ready:()=>true,send:async(_peer,f)=>{queueMicrotask(()=>void controllers[1-i].receive(a.id,f));}}}));
 try{
 const group=await controllers[0].create('Voice',[actors[1].id]);await vi.waitFor(()=>expect(states[1][0]).toBeDefined());await controllers[1].accept(group);await vi.waitFor(()=>expect(states.every(([r])=>!!r.mls)).toBe(true));
 const voice={duration:2,waveform:[0,20,80,40]},id=await controllers[0].send(group,'',undefined,{name:'voice-2026-12-04T00-00.m4a',mime:'audio/mp4',bytes:new Uint8Array([1,2,3]),details:{voice}});
 await vi.waitFor(()=>expect(states[1][0].entries.find(e=>e.id===id)).toBeDefined());
 for(const rooms of states){const entry=rooms[0].entries.find(e=>e.id===id)!;expect(entry.voice).toEqual(voice);expect(entry.file!.details).toBeUndefined();expect(groupFileOffer(entry.file,id)).not.toBeNull();expect(restoreGroups(rooms)[0].entries.find(e=>e.id===id)?.voice).toEqual(voice);}
 await Promise.all(controllers.map(c=>c.settled()));const before=structuredClone(states[0]);controllers[0].peerOnline(actors[1].id);enabled[0]=false;await new Promise(r=>setTimeout(r,40));expect(states[0]).toEqual(before);
 }finally{controllers.forEach(c=>c.close());actors.forEach(a=>a.identity.dispose());}
});
