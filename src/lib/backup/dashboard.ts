import { isValidAccountId } from '$lib/addressing/bech32m.js';
import type { LocalChatData } from '$lib/chat/local-store';
import type { BackupProfile } from './full-backup';
import { referencedBackupFiles } from './full-backup';
import { libraryFileId } from '$lib/chat/media-library';

export const backupSections=['contacts','chats','groups','ai','radio','library','files','settings'] as const;
export type BackupSection=typeof backupSections[number];
export const backupLabels:Record<BackupSection,string>={contacts:'Контакты',chats:'Личная переписка',groups:'Группы',ai:'История ИИ',radio:'История LoRa',library:'GIF и стикеры',files:'Вложения',settings:'Настройки'};
export type Coverage={section:BackupSection;count:number;bytes:number;digest:string;missing?:number;partial?:true};
export type BackupReceipt={complete?:boolean;accountId:string;id:string;mode:'full'|'data';createdAt:number;verifiedAt:number;archiveBytes:number;coverage:Coverage[]};
export type BackupDashboardState={accessVerifiedAt?:number;receipts:BackupReceipt[];reminder:{days:number;startedAt:number;snoozedUntil:number;notifiedAt:number}};
const validTime=(v:unknown):v is number=>Number.isSafeInteger(v)&&(v as number)>0&&(v as number)<=Date.now()+300000;
export const emptyBackupDashboard=():BackupDashboardState=>({receipts:[],reminder:{days:0,startedAt:0,snoozedUntil:0,notifiedAt:0}});
export function normalizeBackupDashboard(value:unknown):BackupDashboardState{
  const result=emptyBackupDashboard();if(!value||typeof value!=='object')return result;
  const raw=value as BackupDashboardState;
  if(validTime(raw.accessVerifiedAt))result.accessVerifiedAt=raw.accessVerifiedAt;
  for(const record of Array.isArray(raw.receipts)?raw.receipts.slice(-12):[]){
    if(!record||!isValidAccountId(record.accountId)||typeof record.id!=='string'||!/^[a-f0-9-]{36}$/.test(record.id)||!['full','data'].includes(record.mode)||!validTime(record.createdAt)||!validTime(record.verifiedAt)||!Number.isSafeInteger(record.archiveBytes)||record.archiveBytes<0)continue;
    const coverage:Coverage[]=[];
    for(const c of Array.isArray(record.coverage)?record.coverage:[])if(c&&backupSections.includes(c.section)&&!coverage.some(s=>s.section===c.section)&&Number.isSafeInteger(c.count)&&c.count>=0&&Number.isSafeInteger(c.bytes)&&c.bytes>=0&&typeof c.digest==='string'&&/^[a-f0-9]{64}$/.test(c.digest))coverage.push({section:c.section,count:c.count,bytes:c.bytes,digest:c.digest,...(c.partial===true?{partial:true as const}:{}),...(Number.isSafeInteger(c.missing)&&(c.missing??0)>0?{missing:c.missing}:{})});
    result.receipts.push({...(typeof record.complete==='boolean'?{complete:record.complete}:{}),accountId:record.accountId,id:record.id,mode:record.mode,createdAt:record.createdAt,verifiedAt:record.verifiedAt,archiveBytes:record.archiveBytes,coverage});
  }
  const r=raw.reminder;
  if(r&&[0,1,7,14,30].includes(r.days))result.reminder={days:r.days,startedAt:validTime(r.startedAt)?r.startedAt:0,snoozedUntil:validTime(r.snoozedUntil)||Number.isSafeInteger(r.snoozedUntil)&&r.snoozedUntil>Date.now()&&r.snoozedUntil<Date.now()+31*86400000?r.snoozedUntil:0,notifiedAt:validTime(r.notifiedAt)?r.notifiedAt:0};
  return result;
}
const bytes=(v:unknown)=>new TextEncoder().encode(JSON.stringify(v)??'').length;
async function digest(v:unknown){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(v)))),b=>b.toString(16).padStart(2,'0')).join('');}
// Metadata only: the caller supplies the unlocked profile and local file sizes;
// no passwords, seeds, file bytes or MLS state are written to the journal.
export async function backupCoverage(data:LocalChatData,files:ReadonlyMap<string,number>):Promise<Coverage[]>{
  const messages=data.chats.order.flatMap(peer=>data.chats.byPeer[peer].messages.filter(m=>!m.details?.ephemeral&&!m.details?.ephemeralOpened).map(m=>({peer,id:m.id,from:m.from,text:m.text,timestamp:m.timestamp,file:m.file,details:m.details})));
  const groups=(data.experimentalGroups??[]).map(r=>({id:r.id,title:r.title,members:r.members,entries:r.entries.filter(e=>!e.hidden).map(e=>({id:e.id,from:e.from,text:e.text,sentAt:e.sentAt,hash:e.hash,file:e.file,replyTo:e.replyTo,mentions:e.mentions})),actions:r.actions,composerDraft:r.composerDraft,epoch:r.epoch,departed:r.departed}));
  const refs=referencedBackupFiles(data),library=new Set(data.mediaLibrary?.assets.map(a=>libraryFileId(a.id)));
  const fileRows=[...refs].filter(([id])=>!library.has(id)).map(([id,f])=>({id,hash:f.hash,size:f.size,available:files.has(id)}));
  const values:Record<BackupSection,{count:number;data:unknown;size?:number}>={
    contacts:{count:data.chats.order.length,data:[data.chats.order,data.aliases,data.declaredNames,data.peerLinks]},
    chats:{count:messages.length,data:[messages,data.chats.order.map(peer=>[peer,data.chats.byPeer[peer].deletedIds])]},groups:{count:groups.reduce((n,r)=>n+r.entries.length,0),data:groups},
    ai:{count:data.localAgentHistory?.length??0,data:data.localAgentHistory??[]},
    radio:{count:data.meshtastic?.channels.reduce((n,c)=>n+c.messages.length,0)??0,data:data.meshtastic??{}},
    library:{count:data.mediaLibrary?.assets.length??0,data:[data.mediaLibrary??{},[...library].sort().map(id=>[id,files.has(id)])],size:[...library].reduce((n,id)=>n+(files.get(id)??0),0)+bytes(data.mediaLibrary??{})},
    files:{count:fileRows.filter(f=>f.available).length,data:fileRows,size:fileRows.filter(f=>f.available).reduce((n,f)=>n+f.size,0)},
    settings:{count:1,data:[data.selfNickname,data.selfAvatar,data.peerAvatars,data.selfLinks,data.readReceiptsEnabled,data.autoLockMinutes,data.autoReceiveFilesEnabled,data.autoPlayVideoEnabled,data.cleanImageMetadataEnabled,data.allowForwardAttribution,data.chatList]},
  };
  return Promise.all(backupSections.map(async section=>({section,count:values[section].count,bytes:values[section].size??bytes(values[section].data),digest:await digest(values[section].data),...(section==='files'&&fileRows.some(f=>!f.available)?{missing:fileRows.filter(f=>!f.available).length}:section==='library'&&[...library].some(id=>!files.has(id))?{missing:[...library].filter(id=>!files.has(id)).length}:{})})));
}
export async function verifiedBackupReceipt(profile:BackupProfile,mode:'full'|'data',id:string,createdAt:string,archiveBytes:number):Promise<BackupReceipt>{
  const coverage=await backupCoverage(profile.data,new Map([...profile.files].map(([id,b])=>[id,b.length])));
  // The data-only format deliberately excludes private group state and AI.
  return {complete:mode==='full'&&!profile.data.backupScope&&coverage.every(c=>!c.missing),accountId:profile.accountId,id,mode,createdAt:Date.parse(createdAt),verifiedAt:Date.now(),archiveBytes,coverage:coverage.filter(c=>profile.data.backupScope?profile.data.backupScope.sections.includes(c.section):mode==='full'||!['groups','ai','settings'].includes(c.section)).map(c=>({...c,...(profile.data.backupScope&&(c.section==='chats'&&profile.data.backupScope.chats||c.section==='groups'&&profile.data.backupScope.groups||c.section==='radio'&&profile.data.backupScope.radio||c.section==='files'&&profile.data.backupScope.fileKinds.length<4||c.section==='library'&&(profile.data.backupScope.packs||profile.data.backupScope.gifs===false))?{partial:true as const}:{})}))};
}
export function latestCoverage(state:BackupDashboardState,section:BackupSection){
  return [...state.receipts].sort((a,b)=>b.createdAt-a.createdAt||b.verifiedAt-a.verifiedAt).find(r=>r.coverage.some(c=>c.section===section));
}
export function backupDueAt(state:BackupDashboardState):number{
  const r=state.reminder;if(!r.days)return 0;
  // A data-only copy does not reset a full-account reminder.
  const full=state.receipts.filter(r=>r.mode==='full'&&r.complete!==false).map(r=>r.createdAt);
  const latest=full.length?Math.max(...full):r.startedAt;
  return Math.max(latest+r.days*86400000,r.snoozedUntil);
}
export function backupCalendar(days:number,now=Date.now()):string{
  if(![1,7,14,30].includes(days))throw Error('backup_reminder_interval');
  const stamp=(n:number)=>new Date(n).toISOString().replace(/[-:]|\.\d{3}/g,'');
  return ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//Automesh//Backup reminder//EN','BEGIN:VEVENT',`UID:${crypto.randomUUID()}@automesh`,
    `DTSTAMP:${stamp(now)}`,`DTSTART:${stamp(now+days*86400000)}`,`RRULE:FREQ=DAILY;INTERVAL=${days}`,'SUMMARY:Automesh backup',
    'DESCRIPTION:Open Automesh and create and verify an encrypted backup.','BEGIN:VALARM','TRIGGER:PT0M','ACTION:DISPLAY','DESCRIPTION:Automesh backup','END:VALARM','END:VEVENT','END:VCALENDAR',''].join('\r\n');
}
