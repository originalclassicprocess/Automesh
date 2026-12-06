import { normalizeLocalChatData, type LocalChatData } from '$lib/chat/local-store';
import type { GroupRoom } from '$lib/groups/storage';
import { isValidAccountId } from '$lib/addressing/bech32m.js';
import { libraryFileId } from '$lib/chat/media-library';

export const selectableSections=['contacts','chats','groups','ai','radio','library','files','settings'] as const;
export type BackupSection=typeof selectableSections[number];
export const fileKinds=['images','videos','audio','documents'] as const;
export type BackupFileKind=typeof fileKinds[number];
export type BackupScope={version:1;packs?:string[];gifs?:boolean;sections:BackupSection[];chats?:string[];groups?:string[];radio?:string[];fileKinds:BackupFileKind[]};
export type BackupPlan={scope:BackupScope;access:boolean;accounts?:string[]};
export const allBackupScope=():BackupScope=>({version:1,sections:[...selectableSections],fileKinds:[...fileKinds]});
export function normalizeBackupScope(value:unknown):BackupScope|undefined{
  if(!value||typeof value!=='object')return;
  const raw=value as BackupScope;
  if(raw.version!==1||!Array.isArray(raw.sections)||!Array.isArray(raw.fileKinds))return;
  const result:BackupScope={version:1,sections:selectableSections.filter(s=>raw.sections.includes(s)),fileKinds:fileKinds.filter(k=>raw.fileKinds.includes(k))};
  if(Array.isArray(raw.packs))result.packs=[...new Set(raw.packs.filter(id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id)))].slice(0,100);
  if(typeof raw.gifs==='boolean')result.gifs=raw.gifs;
  if(Array.isArray(raw.chats))result.chats=[...new Set(raw.chats.filter(isValidAccountId))].slice(0,10000);
  if(Array.isArray(raw.groups))result.groups=[...new Set(raw.groups.filter(id=>typeof id==='string'&&/^[a-f0-9-]{36}$/.test(id)))].slice(0,96);
  if(Array.isArray(raw.radio))result.radio=[...new Set(raw.radio.filter(id=>typeof id==='string'&&/^\d{1,10}:[a-f0-9]{64}$/.test(id)))].slice(0,32);
  return result;
}
export const fileKind=(mime:string):BackupFileKind=>mime.toLowerCase().startsWith('image/')?'images':mime.toLowerCase().startsWith('video/')?'videos':mime.toLowerCase().startsWith('audio/')?'audio':'documents';
export const scopeIncludesFile=(scope:BackupScope|undefined,mime:string)=>!scope||scope.sections.includes('files')&&scope.fileKinds.includes(fileKind(mime));

// An archive of group history conveys no private MLS state or ability to send.
export function groupHistory(room:GroupRoom):GroupRoom{
  const {id,title,owner,members,entries,actions,profiles,appearance,membershipEvents,settingsNotices,composerDraft,departed,epoch}=room;
  return {id,title,owner,members,keys:{},entries:entries.map(e=>{const {nodeFile:_key,nodeSeal:_seal,nodeStorage:_storage,nodeStatus:_status,nodeFileStatus:_files,fileNode:_node,route:_route,...history}=e;return {...history,transferStopped:true};}),
    actions,profiles,appearance,membershipEvents,settingsNotices,composerDraft,departed,epoch,historyOnly:true};
}

// Keep minimal, original message/file references when files are selected without
// text history. User content outside the selection is not copied as a dependency.
export function selectBackupData(input:LocalChatData,raw:BackupScope,access=false):LocalChatData{
  const scope=normalizeBackupScope(raw);if(!scope)throw Error('backup_invalid_selection');
  const data=normalizeLocalChatData(input),selected=new Set(scope.sections),original=data.chats;
  const eligible=(m:{file?:{mime:string};fileDeleted?:boolean;details?:{ephemeral?:unknown;ephemeralOpened?:unknown}})=>!!m.file&&!m.fileDeleted&&!m.details?.ephemeral&&!m.details?.ephemeralOpened&&scopeIncludesFile(scope,m.file.mime);
  const safeFile=(file:NonNullable<typeof original.byPeer[string]['messages'][number]['file']>)=>({...file,details:{...(file.details?.voice?{voice:file.details.voice}:{}),...(file.details?.media?{media:file.details.media}:{}),...(file.details?.imagePreview?{imagePreview:file.details.imagePreview}:{})}});
  const minimal=(m:typeof original.byPeer[string]['messages'][number])=>({...m,text:'',file:safeFile(m.file!),details:safeFile(m.file!).details,restoredFromBackup:true});
  data.chats={order:[],byPeer:{}};
  const peers=new Set<string>();
  for(const peer of original.order){
    const source=original.byPeer[peer],history=selected.has('chats')&&(!scope.chats||scope.chats.includes(peer));
    const allowed=!selected.has('chats')||!scope.chats||scope.chats.includes(peer);
    const messages=history?source.messages.filter(m=>!m.details?.ephemeral&&!m.details?.ephemeralOpened):allowed?source.messages.filter(eligible).map(minimal):[];
    if(history||messages.length||selected.has('contacts')){data.chats.order.push(peer);data.chats.byPeer[peer]={...source,messages,...(!history?{deletedIds:undefined}:{})};peers.add(peer);}
  }
  for(const field of ['aliases','declaredNames','peerPublicKeys','peerReadPreferences','peerAvatars','peerLinks'] as const){
    const values=data[field];if(values)(data as unknown as Record<string,unknown>)[field]=Object.fromEntries(Object.entries(values).filter(([id])=>selected.has('contacts')||peers.has(id)));
  }
  data.experimentalGroups=(data.experimentalGroups??[]).flatMap(room=>{
    const history=selected.has('groups')&&(!scope.groups||scope.groups.includes(room.id));
    const allowed=!selected.has('groups')||!scope.groups||scope.groups.includes(room.id);
    const entries=history?room.entries:allowed?room.entries.filter(e=>!e.hidden&&eligible(e)).map(e=>({...e,text:'',packet:'AAAA',file:safeFile(e.file!),replyTo:undefined,mentions:undefined,packRequest:undefined})):[];
    if(!history&&!entries.length)return [];
    const copy={...room,entries,...(!history?{actions:undefined,composerDraft:undefined,membershipEvents:undefined,settingsNotices:undefined}:{})};
    return [history&&access?copy:groupHistory(copy)];
  });
  if(!selected.has('ai'))delete data.localAgentHistory;
  if(data.meshtastic){
    data.meshtastic={...data.meshtastic,channels:selected.has('radio')?data.meshtastic.channels.filter(c=>!scope.radio||scope.radio.includes(`${c.node}:${c.key}`)):[]};
  }
  if(data.mediaLibrary&&selected.has('library')&&(scope.packs||scope.gifs===false)){
    const library=data.mediaLibrary,packs=library.packs.filter(p=>!scope.packs||scope.packs.includes(p.id)),gifs=scope.gifs===false?[]:library.gifs;
    const linked=new Set(data.chats.order.flatMap(p=>data.chats.byPeer[p].messages.filter(eligible).flatMap(m=>m.mediaRef?[m.mediaRef]:[])));
    const keep=new Set([...gifs,...packs.flatMap(p=>p.assets),...linked]);
    data.mediaLibrary={...library,packs,gifs,assets:library.assets.filter(a=>keep.has(a.hash)||linked.has(a.id))};
  }
  if(!selected.has('library')){
    const linked=new Set(data.chats.order.flatMap(p=>data.chats.byPeer[p].messages.filter(eligible).flatMap(m=>m.mediaRef?[m.mediaRef]:[])));
    if(data.mediaLibrary)data.mediaLibrary={...data.mediaLibrary,assets:data.mediaLibrary.assets.filter(a=>linked.has(a.id)),packs:[],gifs:[]};
  }
  if(!selected.has('settings')){
    for(const field of ['selfNickname','selfAvatar','selfLinks','networkSettings','agentSettings','agentChatLimits','localAgentModelId','deviceSettings','chatList'] as const)delete (data as unknown as Record<string,unknown>)[field];
  }
  // This authenticated manifest is descriptive, never an authorization grant.
  data.backupScope=scope;
  return normalizeLocalChatData(data);
}

export function selectedLibraryIds(data:LocalChatData):Set<string>{return new Set(data.mediaLibrary?.assets.map(a=>libraryFileId(a.id)));}
