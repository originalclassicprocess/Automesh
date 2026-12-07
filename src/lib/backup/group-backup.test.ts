import {allBackupScope,selectBackupData} from './selection';
import {it,expect,vi} from 'vitest';
import {IDBFactory,IDBKeyRange} from 'fake-indexeddb';
import {accountFromMnemonic} from '$lib/application/account';
import {GroupController} from '$lib/groups/GroupController';
import {restoreGroups,type GroupRooms} from '$lib/groups/storage';
import {groupFileStorageId} from '$lib/groups/attachments';
import {groupContextFingerprint} from '$lib/groups/mls';
import {createFullBackup,openFullBackup,restoredChatData,disposeFullBackup,referencedBackupFiles} from './full-backup';
import {createDataBackup,openDataBackup} from './data-backup';
import {captureFullBackup,restoreFullBackup} from './full-backup-browser';
import {deriveChatStoreKey,saveLocalSessionData,loadLocalChatData,loadLocalFileData,clearAllChatStorage,normalizeLocalChatData} from '$lib/chat/local-store';

it('round trips a real MLS group and exact files through disk + encrypted archive; restores receive-only with no previous sends or node credentials',async()=>{
  vi.stubGlobal('indexedDB',new IDBFactory());vi.stubGlobal('IDBKeyRange',IDBKeyRange);
  vi.stubGlobal('localStorage',{getItem:()=>null,setItem:()=>{}});
  const phrases=[Array(23).fill('abandon').join(' ')+' art','legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth useful legal winner thank year wave sausage worth title'];
  const storedFiles=new Map<string,Uint8Array>();
  const accounts=await Promise.all(phrases.map(phrase => accountFromMnemonic(phrase,2))),rooms:GroupRooms[]=[[],[]],controllers:GroupController[]=[],errors:unknown[]=[];
  let online=true;
  try{
    for(const [index,a] of accounts.entries())controllers.push(new GroupController({self:a.accountId,identity:a.provider,active:()=>true,allowed:()=>true,contact:()=>true,rooms:()=>rooms[index],
      files:{read:async(g,h)=>storedFiles.get(groupFileStorageId(g,h))?.slice()??null,write:async(g,h,b)=>{storedFiles.set(groupFileStorageId(g,h),b.slice());}},
      save:async value=>{rooms[index]=restoreGroups(structuredClone(value));},transport:{ready:()=>online,send:async(_peer,frame)=>{if(online)queueMicrotask(()=>void controllers[1-index].receive(a.accountId,frame).catch(e=>errors.push(e)));}}}));
    const group=await controllers[0].create('Backup group',[accounts[1].accountId]);
    await vi.waitFor(()=>expect(rooms[1][0]).toBeDefined());await controllers[1].accept(group);
    await vi.waitFor(()=>expect(rooms.every(([r])=>!!r.mls)).toBe(true));
    const text=await controllers[0].send(group,'Historical group text');
    await vi.waitFor(()=>expect(rooms[1][0].entries.some(e=>e.id===text)).toBe(true));
    online=false;
    const content=new Uint8Array([5,4,3,2,1]);
    const file=await controllers[0].send(group,'File caption',undefined,{name:'group.bin',mime:'application/octet-stream',bytes:content});
    await controllers[0].settled();const entry=rooms[0][0].entries.find(e=>e.id===file)!;
    const fileId=groupFileStorageId(group,entry.hash),owner=accounts[0],key=await deriveChatStoreKey(owner.identitySeed,owner.accountId);
    const data=normalizeLocalChatData({selfNickname:'Fixture',experimentalGroups:rooms[0],chats:{order:[],byPeer:{}}});
    await saveLocalSessionData(key,owner.accountId,data,new Map([[fileId,content]]));
    const captured=await captureFullBackup(new TextEncoder().encode(phrases[0]),owner.accountId,()=>{});
    expect(captured.profiles[0].files.get(fileId)).toEqual(content);
    const password='Public-backup-fixture-password';
    const created=await createFullBackup({seed:new TextEncoder().encode(phrases[0]),password,accountId:owner.accountId,nickname:'Fixture',...captured});
    const opened=await openFullBackup(created.file,password,owner.accountId);
    try{
      const restored=restoredChatData(opened.full.profiles[0]),room=restored.experimentalGroups![0];
      expect(room.entries.map(e=>e.text)).toContain('Historical group text');expect(room.receiveOnly).toBe(true);expect(room.restorePending).toBe(true);
      expect(await groupContextFingerprint(room)).toBe(await groupContextFingerprint(rooms[0][0]));
      expect(room.keys).toEqual({});expect(room.recovery).toBeUndefined();expect(room.plan).toBeUndefined();
      expect(room.entries.every(e=>e.transferStopped&&e.restoredFromBackup)).toBe(true);
      expect(room.entries.find(e=>e.id===file)).toMatchObject({fileReady:true,transferStopped:true});
      expect(room.entries.find(e=>e.id===file)?.nodeFile).toBeUndefined();
      const restoredRooms:GroupRooms=[room];
      const probe=new GroupController({self:owner.accountId,identity:owner.provider,active:()=>true,allowed:()=>true,contact:()=>true,rooms:()=>restoredRooms,save:async()=>{},transport:{ready:()=>false,send:async()=>{throw Error('no automatic delivery');}}});
      try{await expect(probe.send(group,'unsafe cloned sender')).rejects.toThrow('group_message_unavailable');}finally{probe.close();}
      await clearAllChatStorage();
      await restoreFullBackup(opened.full,owner.identitySeed,owner.accountId,undefined,()=>{});
      const saved=await loadLocalChatData(key,owner.accountId);
      expect(saved?.experimentalGroups?.[0].entries.every(e=>e.restoredFromBackup)).toBe(true);
      expect(await loadLocalFileData(key,owner.accountId,fileId)).toEqual(content);
      const selected=selectBackupData(data,{...allBackupScope(),sections:['groups','files']},false);
      const historyFile=await createDataBackup({accountId:owner.accountId,password,profile:{accountId:owner.accountId,data:selected,files:captured.profiles[0].files}});
      const historical=await openDataBackup(historyFile.file,password,owner.accountId);
      try{
        const history=restoredChatData(historical.profiles[0]).experimentalGroups![0];
        expect(history.historyOnly).toBe(true);expect(history.mls).toBeUndefined();expect(history.keys).toEqual({});
        const viewer=new GroupController({self:owner.accountId,identity:owner.provider,active:()=>true,allowed:()=>true,contact:()=>true,rooms:()=>[history],save:async()=>{throw Error('history must not mutate on network receive');},files:{read:async()=>content.slice(),write:async()=>{throw Error('no downloads');}},transport:{ready:()=>true,send:async()=>{throw Error('history must not send');}}});
        try{
          expect(await viewer.readFile(group,entry.hash)).toEqual(content);
          await expect(viewer.send(group,'no sender keys')).rejects.toThrow();
          await viewer.receive(accounts[1].accountId,{type:'message',group,packet:entry.packet});
          viewer.peerOnline(accounts[1].accountId);await viewer.settled();
        }finally{viewer.close();}
      }finally{disposeFullBackup(historical);}
      const partial=await createDataBackup({accountId:owner.accountId,password,profile:captured.profiles[0]});
      const dataOnly=await openDataBackup(partial.file,password,owner.accountId);
      try{expect(dataOnly.profiles[0].data.experimentalGroups).toBeUndefined();expect(dataOnly.profiles[0].files.size).toBe(0);}finally{disposeFullBackup(dataOnly);}
      expect(errors).toEqual([]);
      const missing=structuredClone(data);missing.experimentalGroups![0].entries.find(e=>e.id===file)!.hidden=true;
      expect(referencedBackupFiles(missing).has(fileId)).toBe(false);
    }finally{opened.seed.fill(0);disposeFullBackup(opened.full);disposeFullBackup({profiles:captured.profiles} as never);}
  }finally{controllers.forEach(c=>c.close());accounts.forEach(a=>{a.identitySeed.fill(0);a.provider.dispose();});vi.unstubAllGlobals();}
},30000);
