import {freshGroupAlerts} from '../src/lib/notifications/groups';
import {emptyNotifications} from '../src/lib/notifications/state';
import {expect,it,vi} from 'vitest';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import {groupFileStorageId} from '../src/lib/groups/attachments';
import {pruneGroupDeliveries} from '../src/lib/groups/local-delivery-cleanup';

// Execute the actual host's anonymous storage ports. Storage primitives have
// their own atomicity tests; these cases verify the wiring and competing calls.
const source=readFileSync(new URL('../src/routes/+page.svelte',import.meta.url),'utf8').split('</script>')[0].replace(/^<script[^>]*>/,'');
const tree=ts.createSourceFile('host.ts',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS);
let options;
function walk(node){if(ts.isNewExpression(node)&&node.expression.getText(tree)==='GroupController')options=node.arguments[0];ts.forEachChild(node,walk);}
walk(tree);
const property=(object,name)=>object.properties.find(p=>p.name?.getText(tree)===name).initializer;
const host=ts.transpileModule(`var saveGroup=${property(options,'save').getText(tree)};var writeGroupFile=${property(property(options,'files'),'write').getText(tree)};`,
  {compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.None}}).outputText;
const incoming=(group,hash,id)=>({group:{group,hash},job:{body:{from:'peer',id}},manifest:{attachment:{chunks:3}}});
function fixture(){
  const first=incoming('g','h1','f1'),second=incoming('g','h2','f2'),other=incoming('other','h1','f3');
  const ids=['group-file:g:h1','group-file:g:h2','group-file:other:h1','peer:f1:courier:0','peer:f1:courier:1','peer:f2:courier:0','peer:f3:courier:0'];
  const disk=new Map(ids.map(id=>[id,new Uint8Array([7])])),memory=new Map(ids.map(id=>[id,new Uint8Array([8])]));let tail=Promise.resolve();
  const c={sessionChats:{byPeer:{}},freshGroupAlerts,notificationState:emptyNotifications(),viewedNotificationChat:()=>'',browser:false,notificationController:null,chatStoreKey:new Uint8Array(32),storageEpoch:()=>1,requireStorageEpoch:()=>{},groupActive:()=>true,groupAccount:'self',address:'self',generation:1,authGeneration:1,
    groupRooms:[{id:'g',entries:[{id:'one',hash:'h1',file:{}},{id:'two',hash:'h2',file:{}}]}],groupFileStorageId,pruneGroupDeliveries,fileTransferKey:(peer,id)=>`${peer}:${id}`,
    courierState:{incomingFiles:[first,second,other]},sessionFiles:memory,groupFileProgress:new Map([['group-file:g:h1',{bytes:1}],['group-file:g:h2',{bytes:2}]]),
    selectedGroupId:'g',groupVisible:()=>true,showChatList:vi.fn(),
    historyWrites:{enqueue(work){const run=tail.then(work);tail=run.catch(()=>{});return run;}},
    saveLocalFileData:vi.fn(async(_key,_account,id,bytes)=>{disk.set(id,bytes.slice());}),
    saveChatDataWithFileDeletion:vi.fn(async(_key,_account,snapshot,removed)=>{c.saved=snapshot;for(const id of removed)disk.delete(id);}),
    chatSnapshot:()=>({courierState:structuredClone(c.courierState)}),
  };
  vm.createContext(c);vm.runInContext(host,c);
  return{c,disk,memory,removed:[{id:'g',entries:[{id:'one',hash:'h1',hidden:true},{id:'two',hash:'h2',file:{}}]}]};
}
it('commits deletion with the matching full/partial files and rejects a late queued download write',async()=>{
  const {c,disk,memory,removed}=fixture(),scratch=memory.get('peer:f1:courier:0');
  const deletion=c.saveGroup(removed,undefined,undefined,{group:'g',hashes:['h1']});
  const late=c.writeGroupFile('g','h1',new Uint8Array([9]));
  await deletion;await expect(late).rejects.toThrow('group_file_unavailable');
  expect(c.saveLocalFileData).not.toHaveBeenCalled();expect(c.groupRooms).toEqual(removed);
  expect(c.saved.courierState.incomingFiles.map(f=>f.job.body.id)).toEqual(['f2','f3']);
  expect(c.courierState.incomingFiles.map(f=>f.job.body.id)).toEqual(['f2','f3']);
  for(const id of ['group-file:g:h1','peer:f1:courier:0','peer:f1:courier:1']){expect(disk.has(id)).toBe(false);expect(memory.has(id)).toBe(false);}
  expect(scratch).toEqual(new Uint8Array([0]));expect(c.groupFileProgress.has('group-file:g:h1')).toBe(false);
  for(const id of ['group-file:g:h2','group-file:other:h1','peer:f2:courier:0','peer:f3:courier:0'])expect(disk.has(id)).toBe(true);
});
it('deletes a download that committed just before the deletion and leaves UI state intact if deletion storage fails',async()=>{
  const {c,disk,removed}=fixture();
  await c.writeGroupFile('g','h1',new Uint8Array([9]));
  c.saveChatDataWithFileDeletion.mockRejectedValueOnce(Error('storage_failed'));
  await expect(c.saveGroup(removed,undefined,undefined,{group:'g',hashes:['h1']})).rejects.toThrow('storage_failed');
  expect(c.groupRooms[0].entries[0].hidden).toBeUndefined();expect(disk.has('group-file:g:h1')).toBe(true);
  await c.saveGroup(removed,undefined,undefined,{group:'g',hashes:['h1']});expect(disk.has('group-file:g:h1')).toBe(false);
});
