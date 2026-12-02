import { expect,it,vi } from 'vitest';
import { GroupController } from './GroupController';
import { restoreGroups, type GroupRooms } from './storage';
import { WebCryptoIdentity } from '$lib/identity/webcrypto';
import { accountIdFromPublicKey } from '$lib/addressing/account-id';
import { groupMessageControls } from './message-controls';

async function fixture(){
  const accounts=await Promise.all([0,1].map(async()=>{const identity=new WebCryptoIdentity();await identity.create();return{identity,address:await accountIdFromPublicKey(await identity.getPublicKeyBytes())};}));
  const rooms:GroupRooms[]=[[],[]],files=[new Map<string,Uint8Array>(),new Map<string,Uint8Array>()];let direct=true,contact=true;const routes:any[][]=[[],[]];
  const groups=accounts.map((a,index)=>new GroupController({self:a.address,identity:a.identity,active:()=>true,allowed:()=>true,contact:()=>contact,notificationRoute:async(peer,route)=>{routes[index].push({peer,route});},
    rooms:()=>rooms[index],nodeEnabled:()=>true,
    save:async(value,file,_forget,removed)=>{rooms[index]=restoreGroups(structuredClone(value));if(file)files[index].set(file.hash,file.bytes.slice());for(const hash of removed?.hashes??[])files[index].delete(hash);},
    files:{read:async(_group,hash)=>files[index].get(hash)?.slice()??null,write:async(_group,hash,bytes)=>{files[index].set(hash,bytes.slice());}},
    transport:{ready:()=>direct,send:async(_peer,frame)=>{if(direct)queueMicrotask(()=>void groups[1-index].receive(a.address,frame));}},
  }));
  const group=await groups[0].create('Controls',[accounts[1].address]);
  await vi.waitFor(()=>expect(rooms[1][0]).toBeDefined());await groups[1].accept(group);
  await vi.waitFor(()=>expect(rooms.every(([room])=>!!room.mls)).toBe(true));
  return{accounts,groups,rooms,files,group,routes,setContact:(value:boolean)=>{contact=value;},setDirect:(value:boolean)=>{direct=value;},close:()=>{groups.forEach(g=>g.close());accounts.forEach(a=>a.identity.dispose());}};
}

it('persists stop/resume and deletes only local file content while keeping duplicate ciphertext suppressed',async()=>{
  const f=await fixture();
  try{
    const bytes=new Uint8Array(35000).fill(17),id=await f.groups[0].send(f.group,'Private caption',undefined,{bytes,name:'private.bin',mime:'application/octet-stream'});
    await vi.waitFor(()=>expect(f.rooms[1][0].entries.some(e=>e.id===id)).toBe(true));
    const original=f.rooms[0][0].entries.find(e=>e.id===id)!;
    await f.groups[1].setTransfersStopped(f.group,[id],true);
    expect(restoreGroups(structuredClone(f.rooms[1]))[0].entries.find(e=>e.id===id)?.transferStopped).toBe(true);
    await expect(f.groups[1].obtainFile(f.group,original.hash)).rejects.toThrow();
    expect(f.files[0].get(original.hash)).toEqual(bytes);
    await f.groups[1].setTransfersStopped(f.group,[id],false);await f.groups[1].obtainFile(f.group,original.hash);
    expect(await f.groups[1].readFile(f.group,original.hash)).toEqual(bytes);
    await f.groups[1].hideMessages(f.group,[id]);
    const deleted=f.rooms[1][0].entries.find(e=>e.id===id)!;
    expect(deleted).toMatchObject({hidden:true,transferStopped:true,text:'Сообщение удалено'});
    expect(deleted.file).toBeUndefined();expect(deleted.nodeFile).toBeUndefined();expect(f.files[1].has(original.hash)).toBe(false);
    await f.groups[1].receive(f.accounts[0].address,{type:'message',group:f.group,packet:original.packet,...original.nodeSeal?{seal:original.nodeSeal}:{}});
    expect(f.rooms[1][0].entries.find(e=>e.id===id)).toEqual(deleted);
    expect(await f.groups[1].readFile(f.group,original.hash)).toBeNull();
    expect(f.rooms[0][0].entries.find(e=>e.id===id)?.text).toBe('Private caption');
    expect(await f.groups[0].readFile(f.group,original.hash)).toEqual(bytes);
    const status=groupMessageControls(f.rooms[0][0],original,f.accounts[0].address);
    expect(status.total).toBe(1);
  }finally{f.close();}
},15000);

it('does not advertise a paused outgoing message, resumes the same message and respects local deletion on later sync',async()=>{
  const f=await fixture();
  try{
    f.setDirect(false);const id=await f.groups[0].send(f.group,'Paused before connection');
    await f.groups[0].setTransfersStopped(f.group,[id],true);f.setDirect(true);
    for(let i=0;i<2;i++){f.groups[0].peerOnline(f.accounts[1].address);f.groups[1].peerOnline(f.accounts[0].address);}
    await new Promise(resolve=>setTimeout(resolve,100));
    expect(f.rooms[1][0].entries.some(e=>e.id===id)).toBe(false);
    await f.groups[0].setTransfersStopped(f.group,[id],false);
    await vi.waitFor(()=>expect(f.rooms[1][0].entries.filter(e=>e.id===id)).toHaveLength(1));
  }finally{f.close();}
},15000);

it('delivers an author-signed pack request inside the group, preserves it on reload and refuses a forged request proof',async()=>{
  const f=await fixture();
  try{
    const request={id:'a'.repeat(64),name:'Requested pack'};
    const id=await f.groups[0].send(f.group,'Please share the pack',undefined,undefined,undefined,false,request);
    await vi.waitFor(()=>expect(f.rooms[1][0].entries.find(entry=>entry.id===id)?.packRequest).toEqual(request));
    expect(restoreGroups(structuredClone(f.rooms[1]))[0].entries.find(entry=>entry.id===id)?.packRequest).toEqual(request);
    await expect(f.groups[0].send(f.group,'Invalid request',undefined,undefined,undefined,false,{...request,id:'invalid'})).rejects.toThrow();
    const sign=f.accounts[0].identity.sign.bind(f.accounts[0].identity);
    const forged=vi.spyOn(f.accounts[0].identity,'sign').mockImplementation(bytes=>new TextDecoder().decode(bytes).includes('Automesh group pack request v1')?Promise.resolve(new Uint8Array(64)):sign(bytes));
    const invalid=await f.groups[0].send(f.group,'Tampered request',undefined,undefined,undefined,false,request);
    await f.groups[1].settled(); await new Promise(resolve=>setTimeout(resolve,30));
    expect(f.rooms[1][0].entries.some(entry=>entry.id===invalid)).toBe(false); forged.mockRestore();
    await f.groups[1].hideMessages(f.group,[id]);
    expect(f.rooms[1][0].entries.find(entry=>entry.id===id)?.packRequest).toBeUndefined();
  }finally{f.close();}
},15000);

it('exchanges signed group notification routes without personal-contact grants and rejects forged or stale routes',async()=>{
  const f=await fixture();
  try{
    f.setContact(false);
    const route={provider:'https://automesh.online/api/notifications',device:'a'.repeat(43),updatedAt:Date.now(),enabled:true,hasNode:true};
    await f.groups[0].sendNotificationRoute(f.group,f.accounts[1].address,route);
    await vi.waitFor(()=>expect(f.routes[1]).toHaveLength(1));expect(f.routes[1][0].route).toEqual(route);
    const {signGroupNotification}=await import('./mls');
    const frame=await signGroupNotification(f.group,2,f.accounts[0].address,route,f.accounts[0].identity);
    await f.groups[1].receive(f.accounts[0].address,frame);expect(f.routes[1]).toHaveLength(1);
    const signed=await signGroupNotification(f.group,1,f.accounts[0].address,route,f.accounts[0].identity);
    await f.groups[1].receive(f.accounts[0].address,{...signed,route:{...route,provider:'https://other.example.org/api/notifications'}});expect(f.routes[1]).toHaveLength(1);
  }finally{f.close();}
},15000);
