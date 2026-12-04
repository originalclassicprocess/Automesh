import {describe,it,expect} from 'vitest';
import {normalizeLocalChatData} from '$lib/chat/local-store';
import {encodeAccountId} from '$lib/addressing/bech32m.js';
import {allBackupScope,selectBackupData} from './selection';
import {referencedBackupFiles,restoredChatData} from './full-backup';
import {createDataBackup,openDataBackup} from './data-backup';
import {verifiedBackupReceipt} from './dashboard';
import {sha256Hex} from '$lib/chat/file-transfer';
import {libraryFileId} from '$lib/chat/media-library';
import {groupPeers, type GroupRoom} from '$lib/groups/storage';
const self=encodeAccountId(new Uint8Array(20).fill(1)),peer=encodeAccountId(new Uint8Array(20).fill(2)),other=encodeAccountId(new Uint8Array(20).fill(3));
const id=(n:number)=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const bytes=new Uint8Array([1,2,3,4]);
async function fixture(){
  const file={id:id(2),name:'photo.png',mime:'image/png',size:4,sha256:await sha256Hex(bytes)};
  const data=normalizeLocalChatData({selfNickname:'Private nickname',aliases:{[peer]:'Friend',[other]:'Other'},chats:{order:[peer,other],byPeer:{
    [peer]:{contact:'accepted',messages:[{id:id(1),from:peer,direction:'incoming',timestamp:1,text:'Private text'},{id:id(2),from:peer,direction:'incoming',timestamp:2,text:'Private caption',file:{...file,details:{reply:{id:id(1),from:peer,preview:'Excluded quoted text'}}}},{id:id(3),from:peer,direction:'incoming',timestamp:3,text:'Secret ephemeral',file:{...file,id:id(3)},details:{ephemeral:{seconds:60,allowDownload:false}}}]},
    [other]:{contact:'accepted',messages:[{id:id(4),from:other,direction:'incoming',timestamp:4,text:'Excluded video',file:{...file,id:id(4),mime:'video/mp4',name:'video.mp4'}}]}}}});
  data.experimentalGroups=[{id:id(10),title:'Group',owner:self,members:[self,peer],keys:{[peer]:'AAAA'},mls:'AAAA',epoch:1,entries:[{id:id(11),from:peer,text:'Group history',sentAt:5,hash:'a'.repeat(64),packet:'AAAA'}]} as GroupRoom];
  data.localAgentHistory=[{id:id(20),role:'assistant',content:'AI history',timestamp:6}];
  return data;
}
describe('selection drives actual archive contents',()=>{
  it('exports contacts alone with no history, files, group keys or AI',async()=>{
    const data=selectBackupData(await fixture(),{...allBackupScope(),sections:['contacts']});
    expect(data.chats.order).toHaveLength(2);expect(data.chats.order.flatMap(p=>data.chats.byPeer[p].messages)).toEqual([]);
    expect(data.experimentalGroups).toEqual([]);expect(data.localAgentHistory).toBeUndefined();expect(referencedBackupFiles(data).size).toBe(0);
  });
  it('excludes unchecked chats and video bytes, and never turns ephemeral files into permanent cards',async()=>{
    const data=selectBackupData(await fixture(),{...allBackupScope(),sections:['chats','files'],chats:[peer],fileKinds:['images']});
    expect(data.chats.order).toEqual([peer]);expect(data.chats.byPeer[peer].messages.map(m=>m.id)).toEqual([id(1),id(2)]);
    expect([...referencedBackupFiles(data).keys()]).toEqual([`${peer}:${id(2)}`]);
    expect(JSON.stringify(data)).not.toContain('Secret ephemeral');expect(JSON.stringify(data)).not.toContain('Excluded video');
  });
  it('keeps only original file cards when text is excluded',async()=>{
    const data=selectBackupData(await fixture(),{...allBackupScope(),sections:['files'],fileKinds:['images']});
    expect(data.chats.order).toEqual([peer]);expect(data.chats.byPeer[peer].messages).toHaveLength(1);
    expect(data.chats.byPeer[peer].messages[0].text).toBe('');expect(JSON.stringify(data)).not.toContain('Excluded quoted text');expect(data.aliases[peer]).toBe('Friend');
    expect(data.experimentalGroups).toEqual([]);
  });
  it('round trips a chosen group and AI without account or MLS credentials, and records only selected coverage',async()=>{
    const data=selectBackupData(await fixture(),{...allBackupScope(),sections:['groups','ai'],groups:[id(10)]});
    expect(data.experimentalGroups?.[0]).toMatchObject({historyOnly:true,keys:{}});
    expect(data.experimentalGroups?.[0].mls).toBeUndefined();expect(data.experimentalGroups?.[0].entries[0].nodeFile).toBeUndefined();
    expect(groupPeers(data.experimentalGroups![0],self)).toEqual([]);
    const created=await createDataBackup({accountId:self,password:'Public-selection-password',profile:{accountId:self,data,files:new Map()}});
    const opened=await openDataBackup(created.file,'Public-selection-password',self);
    expect(opened.profiles[0].data.localAgentHistory?.[0].content).toBe('AI history');
    const restored=restoredChatData(opened.profiles[0]);expect(restored.backupScope).toBeUndefined();expect(restored.experimentalGroups?.[0].historyOnly).toBe(true);
    const receipt=await verifiedBackupReceipt(opened.profiles[0],'data',opened.backupId,opened.createdAt,created.file.size);
    expect(receipt.coverage.map(c=>c.section)).toEqual(['groups','ai']);expect(receipt.coverage[0].partial).toBe(true);
  });
  it('filters unselected file kinds out of validation references while retaining visible cards',async()=>{
    const data=selectBackupData(await fixture(),{...allBackupScope(),sections:['chats'],chats:[peer]});
    expect(data.chats.byPeer[peer].messages.some(m=>m.file)).toBe(true);expect(referencedBackupFiles(data).size).toBe(0);
    const created=await createDataBackup({accountId:self,password:'Public-selection-password',profile:{accountId:self,data,files:new Map()}});
    expect(created.summary.missingFiles).toBe(0);
  });
});


describe('selected media library contents',()=>{
  it('round trips the chosen pack bytes, excludes the other pack and GIF collection, and keeps only linked dependencies when library is off',async()=>{
    const data=await fixture();
    const first=new Uint8Array([71,73,70,56,57,97,1,0,1,0,0,0,0,1]),second=new Uint8Array([...first.slice(0,13),2]);
    const h1=await sha256Hex(first),h2=await sha256Hex(second);
    const a1={id:id(70),hash:h1,name:'First.gif',mime:'image/gif',size:first.length,favorite:false,usedAt:0};
    const a2={...a1,id:id(71),hash:h2,name:'Second.gif'};
    data.mediaLibrary={assets:[a1,a2],gifs:[h1,h2],packs:[{id:'a'.repeat(64),name:'Chosen',assets:[h1]},{id:'b'.repeat(64),name:'Excluded',assets:[h2]}]};
    const selected=selectBackupData(data,{...allBackupScope(),sections:['library'],packs:['a'.repeat(64)],gifs:false});
    expect(selected.mediaLibrary?.assets.map(a=>a.id)).toEqual([a1.id]);
    expect(selected.mediaLibrary?.packs.map(p=>p.name)).toEqual(['Chosen']);expect(selected.mediaLibrary?.gifs).toEqual([]);
    expect([...referencedBackupFiles(selected).keys()]).toEqual([libraryFileId(a1.id)]);
    const file=await createDataBackup({accountId:self,password:'Public-library-password',profile:{accountId:self,data:selected,files:new Map([[libraryFileId(a1.id),first],[libraryFileId(a2.id),second]])}});
    const opened=await openDataBackup(file.file,'Public-library-password',self);
    expect(opened.summary.files).toBe(1);expect(opened.summary.missingFiles).toBe(0);
    expect(opened.profiles[0].files.get(libraryFileId(a1.id))).toEqual(first);
    expect(opened.profiles[0].files.has(libraryFileId(a2.id))).toBe(false);
    data.chats.byPeer[peer].messages=[{id:id(72),from:peer,direction:'incoming',timestamp:7,text:'',details:{media:{kind:'gif'}},file:{id:id(72),name:a1.name,mime:a1.mime,size:a1.size,sha256:h1},mediaRef:a1.id}];
    const dependency=selectBackupData(data,{...allBackupScope(),sections:['chats','files'],chats:[peer]});
    expect(dependency.mediaLibrary?.assets.map(a=>a.id)).toEqual([a1.id]);expect(dependency.mediaLibrary?.gifs).toEqual([]);expect(dependency.mediaLibrary?.packs).toEqual([]);
  });
});
