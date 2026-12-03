import {expect,it,onTestFinished} from 'vitest';
import {WebCryptoIdentity} from '$lib/identity/webcrypto';
import {accountIdFromPublicKey} from '$lib/addressing/account-id.js';
import {avatarFixture} from '$lib/chat/avatar.fixture';
import {GroupController} from './GroupController';
import {restoreGroups,type GroupRooms} from './storage';
import {appearanceAllowed,groupPhoto,memberPhoto,newerAppearance,parseGroupAppearance,signGroupAppearance,verifyGroupAppearance} from './appearance';
async function person(n:number){const identity=new WebCryptoIdentity();const {publicKey}=await identity.fromSeed(new Uint8Array(32).fill(n));return{identity,id:await accountIdFromPublicKey(publicKey)};}
const wait=async(test:()=>boolean)=>{const end=Date.now()+15000;while(!test()){if(Date.now()>end)throw Error('group timeout');await new Promise(r=>setTimeout(r,10));}};
it('authenticates bounded avatars and owner settings, rejects tampering and cross-group replay',async()=>{
  const [a,b]=await Promise.all([person(1),person(2)]),group=crypto.randomUUID();
  const claim=await signGroupAppearance(group,{kind:'settings',by:a.id,revision:1,epoch:1,title:'New',photo:avatarFixture()},a.identity);
  expect(parseGroupAppearance(claim)).toEqual(claim);expect(await verifyGroupAppearance(group,claim)).toBe(true);
  expect(await verifyGroupAppearance(crypto.randomUUID(),claim)).toBe(false);expect(await verifyGroupAppearance(group,{...claim,photo:''})).toBe(false);
  expect(parseGroupAppearance({...claim,photo:'https://remote/image.jpg'})).toBeUndefined();
  const room:any={mls:'ready',members:[a.id,b.id],owner:a.id,epoch:1};
  expect(appearanceAllowed(room,claim)).toBe(true);expect(appearanceAllowed({...room,owner:b.id},claim)).toBe(false);
  expect(appearanceAllowed({...room,members:[b.id]},claim)).toBe(false);
  expect(appearanceAllowed({...room,epoch:2,owner:b.id,changes:[{plan:{epoch:1,owner:a.id}}]},claim)).toBe(false);
  const concurrent=await signGroupAppearance(group,{kind:'settings',by:a.id,revision:1,epoch:1,title:'Z',photo:avatarFixture()},a.identity);
  expect(newerAppearance(concurrent,claim)).toBe(true);expect(newerAppearance(claim,concurrent)).toBe(false);
});
it('syncs settings and member photos without personal contact grants, replays via a member and restores after restart',async()=>{
  const users=await Promise.all([person(3),person(4),person(5)]),states:GroupRooms[]=[[],[],[]],controllers:GroupController[]=[],offline=new Set<number>();
  const photos=[avatarFixture(),'',avatarFixture(64)];
  for(const [index,u]of users.entries())controllers.push(new GroupController({self:u.id,identity:u.identity,active:()=>!offline.has(index),
    contact:peer=>index===0||peer===users[0].id,allowed:()=>true,avatar:()=>photos[index],nickname:()=>`Member ${index}`,
    rooms:()=>states[index],save:async rooms=>{states[index]=restoreGroups(structuredClone(rooms));},
    transport:{ready:peer=>!offline.has(index)&&!offline.has(users.findIndex(u=>u.id===peer)),send:async(peer,frame)=>{
      const target=users.findIndex(u=>u.id===peer);if(!offline.has(target))queueMicrotask(()=>void controllers[target].receive(u.id,frame));}}}));
  onTestFinished(()=>controllers.forEach(c=>c.close()));
  const group=await controllers[0].create('Initial',users.slice(1).map(u=>u.id));await wait(()=>states.slice(1).every(r=>!!r[0]));
  await Promise.all(controllers.slice(1).map(c=>c.accept(group)));await wait(()=>states.every(r=>!!r[0].mls));
  await controllers[0].updateSettings(group,'Renamed',avatarFixture(80));await controllers[2].refreshAppearance();
  await wait(()=>states.every(r=>r[0].title==='Renamed'&&memberPhoto(r[0],users[2].id)===photos[2]));
  expect(groupPhoto(states[1][0])).toBe(avatarFixture(80));expect(groupPhoto(restoreGroups(structuredClone(states[1]))[0])).toBe(avatarFixture(80));
  await expect(controllers[1].updateSettings(group,'Forged','')).rejects.toThrow();
  offline.add(2);await controllers[0].updateSettings(group,'While offline','');
  await wait(()=>states[1][0].title==='While offline');offline.add(0);offline.delete(2);
  controllers[2].peerOnline(users[1].id);controllers[1].peerOnline(users[2].id);
  await wait(()=>states[2][0].title==='While offline');expect(groupPhoto(states[2][0])).toBe('');
  photos[2]='';await controllers[2].refreshAppearance();await wait(()=>memberPhoto(states[1][0],users[2].id)==='');
  offline.delete(0);await controllers[0].updateSettings(group,'Before succession',avatarFixture(120));
  await wait(()=>states[1][0].title==='Before succession');await controllers[0].leave(group,users[1].id);
  await wait(()=>states[1][0].owner===users[1].id&&states[2][0].owner===users[1].id);
  await wait(()=>states.slice(1).every(([room])=>groupPhoto(room)===avatarFixture(120)));
});

it('binds settings notices and their timeline anchors into the owner signature',async()=>{
  const a=await person(1),group=crypto.randomUUID(),id=crypto.randomUUID(),anchor=crypto.randomUUID();
  const claim=await signGroupAppearance(group,{kind:'settings',by:a.id,revision:2,epoch:1,title:'Renamed',photo:'',
    event:{photo:true,title:true,after:[anchor],at:12345,id}},a.identity);
  expect(await verifyGroupAppearance(group,parseGroupAppearance(claim)!)).toBe(true);
  if(claim.kind!=='settings')throw Error('fixture');
  expect(await verifyGroupAppearance(group,{...claim,event:{...claim.event!,after:[]}})).toBe(false);
  expect(await verifyGroupAppearance(group,{...claim,event:{...claim.event!,title:undefined}})).toBe(false);
  expect(parseGroupAppearance({...claim,event:{...claim.event!,after:['bad']}})).toBeUndefined();
});
