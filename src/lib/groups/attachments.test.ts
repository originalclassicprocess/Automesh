import { expect, it } from 'vitest';
import { GroupAttachments } from './attachments';
import { FILE_CHUNK_BYTES, sha256Hex } from '$lib/chat/file-transfer';
import type { GroupRoom } from './storage';

it('reports every direct chunk in both directions and saves only after verification', async () => {
  const bytes=Uint8Array.from({length:FILE_CHUNK_BYTES*3+5},(_,i)=>i%251),hash='a'.repeat(64);
  const room:GroupRoom={id:'group',title:'Group',owner:'a',members:['a','b'],keys:{},mls:'state',entries:[{
    id:crypto.randomUUID(),from:'a',text:'',hash,packet:'encrypted',audience:['a','b'],
    file:{id:crypto.randomUUID(),name:'file',size:bytes.length,mime:'application/octet-stream',sha256:await sha256Hex(bytes)},
  }]};
  const updates:{a:number[];b:number[]}={a:[],b:[]};let saved:Uint8Array|undefined;
  const sender=new GroupAttachments({self:'a',active:()=>true,room:()=>room,allowed:()=>true,
    files:{read:async()=>bytes.slice(),write:async()=>{}},
    progress:(_g,_h,n,uploading)=>{expect(uploading).toBe(true);updates.a.push(n);},
    transport:{ready:()=>true,send:async(_peer,frame)=>{if(frame.type==='file-part'||frame.type==='file-unavailable'||frame.type==='file-request')receiver.receive('a',frame);}},
  });
  const receiver=new GroupAttachments({self:'b',active:()=>true,room:()=>room,allowed:()=>true,
    files:{read:async()=>null,write:async(_g,_h,value)=>{saved=value.slice();}},
    progress:(_g,_h,n,uploading)=>{expect(uploading).toBe(false);expect(saved).toBeUndefined();updates.b.push(n);},
    transport:{ready:()=>true,send:async(_peer,frame)=>{if(frame.type==='file-part'||frame.type==='file-unavailable'||frame.type==='file-request')sender.receive('b',frame);}},
  });
  try{
    await receiver.obtain(room.id,hash);
    const expected=[0,FILE_CHUNK_BYTES,2*FILE_CHUNK_BYTES,3*FILE_CHUNK_BYTES,bytes.length];
    expect(updates.a).toEqual(expected);expect(updates.b).toEqual(expected);expect(saved).toEqual(bytes);
  }finally{sender.close();receiver.close();}
});
