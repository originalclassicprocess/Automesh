import { expect, it, vi } from 'vitest';
import { WebCryptoIdentity } from '$lib/identity/webcrypto';
import { accountIdFromPublicKey } from '$lib/addressing/account-id';
import { sha256Hex } from '$lib/chat/file-transfer';
import { GroupController } from './GroupController';
import { parseGroupFrame } from './protocol';
import type { GroupEntry, GroupRooms } from './storage';

it('repairs and synchronizes a durable file proof outside the latest 128 posts without inferring it from reads', async () => {
  const identities = [new WebCryptoIdentity(), new WebCryptoIdentity()];
  const ids = await Promise.all(identities.map(async identity => {
    await identity.create(); return accountIdFromPublicKey(await identity.getPublicKeyBytes());
  }));
  const group=crypto.randomUUID(),id=crypto.randomUUID(),bytes=new Uint8Array([5,4,3]);
  const file:GroupEntry={id,from:ids[0],text:'',hash:'a'.repeat(64),packet:'AAAA',epoch:1,audience:ids,
    file:{id,name:'pack.zip',mime:'application/zip',size:3,sha256:await sha256Hex(bytes)}};
  const entries=[file,...Array.from({length:140},(_,i):GroupEntry=>({id:crypto.randomUUID(),from:ids[0],text:String(i),
    hash:i.toString(16).padStart(64,'0'),packet:'AAAA',epoch:1,audience:ids}))];
  const rooms:GroupRooms[]=ids.map((owner,index)=>[{id:group,title:'Recovery',owner:ids[0],members:ids,keys:{},mls:'state',entries:
    entries.map(e=>e===file&&index===1?{...e,fileReady:true}:structuredClone(e))}]);
  const controllers=ids.map((self,index)=>new GroupController({self,identity:identities[index],active:()=>true,
    allowed:()=>true,contact:()=>true,nodeEnabled:()=>true,rooms:()=>rooms[index],save:async value=>{rooms[index]=structuredClone(value);},
    files:{read:async(_group,hash)=>index===1&&hash===file.hash?bytes.slice():null,write:async()=>{}},
    transport:{ready:()=>true,send:async(peer,frame)=>{expect(parseGroupFrame(frame)).toBeTruthy();
      queueMicrotask(()=>void controllers[ids.indexOf(peer)].receive(self,frame));}}}));
  try {
    controllers.forEach((controller,index)=>controller.peerOnline(ids[1-index]));
    await vi.waitFor(()=>expect(rooms[0][0].entries[0].savedReceipts?.map(proof=>proof.by)).toContain(ids[1]),{timeout:8000});
    expect(controllers[0].canStoreShared({group,hash:file.hash,shared:true,file:true})).toBe(false);
    expect(rooms[1][0].entries[0].savedReceipts?.[0].state).toBe('saved');
  } finally {controllers.forEach(c=>c.close());identities.forEach(i=>i.dispose());}
},15000);
