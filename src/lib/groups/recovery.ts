import { isIdentityPublicKeyHex, isIdentitySignatureHex } from "../identity/profile";
import type {IdentityProvider} from '$lib/identity/identity';
import {signCourier,verifyCourier} from '$lib/node/courier-crypto';
import {base64,unbase64,type Signed} from '$lib/node/offline-crypto';
import {isValidAccountId} from '$lib/addressing/bech32m';
import {parseGroupFrame,uuid,encodedMls,type GroupFrame,type GroupPlan,type GroupCommit,type GroupLeave} from './protocol';
import {epochOf,type GroupRoom} from './storage';

export const GROUP_STATE_PROTOCOL='automesh-group-state-v1';
export const GROUP_STATE_PATHS=['/group-state/list','/group-state/put'];
export type RepairData={type:'request';to:string;id:string;epoch:number;context:string;packet:string}|
  {type:'welcome';to:string;request:string;since:number;changes:{plan:GroupPlan;commit:GroupCommit;previous:string[]}[]};
export type GroupArchive=Signed<{protocol:string;kind:'checkpoint'|'controls'|'changes'|'repair'|'leave'|'roster';group:string;from:string;epoch:number;
  members:string[];revision:number;stateEpoch?:number;iv?:string;cipher?:string;repair?:RepairData;intent?:GroupLeave}>;
export function parseRepairData(raw:unknown,group:string):RepairData|undefined{
  const r=raw as RepairData;if(!r||!isValidAccountId(r.to))return;
  if(r.type==='request'&&uuid(r.id)&&Number.isSafeInteger(r.epoch)&&r.epoch>0&&/^[a-f0-9]{64}$/.test(r.context)&&encodedMls(r.packet))return {...r};
  if(r.type==='welcome'&&uuid(r.request)&&Number.isSafeInteger(r.since)&&r.since>0&&Array.isArray(r.changes)&&r.changes.length===2){
    const changes=r.changes.flatMap(c=>{const plan=parseGroupFrame(c?.plan),commit=parseGroupFrame(c?.commit);
      return plan?.type==='group-plan'&&commit?.type==='group-commit'&&plan.group===group&&commit.group===group&&
        plan.change===commit.change&&plan.epoch===commit.epoch&&Array.isArray(c.previous)&&c.previous.length>=1&&c.previous.length<=10&&
        new Set(c.previous).size===c.previous.length&&c.previous.every(isValidAccountId)?[{plan,commit,previous:c.previous}]:[];});
    if(changes.length===2)return {type:r.type,to:r.to,request:r.request,since:r.since,changes};
  }
}
export function signRepairRecord(group:string,from:string,repair:RepairData,revision:number,identity:IdentityProvider):Promise<GroupArchive>{
  // Repair metadata consists of public KeyPackages and signed MLS Commits /
  // encrypted Welcome packets. It contains no title, messages or private keys.
  return signCourier('group-state',{protocol:GROUP_STATE_PROTOCOL,kind:'repair' as const,group,from,epoch:1,members:[from,repair.to],revision,repair},identity);
}
const text=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true});
export function parseGroupArchive(value:unknown):GroupArchive|undefined {
  const a=value as GroupArchive,b=a?.body;
  if(!b||b.protocol!==GROUP_STATE_PROTOCOL||!['checkpoint','controls','changes','repair','leave','roster'].includes(b.kind)||!uuid(b.group)||!isValidAccountId(b.from)||
    !Number.isSafeInteger(b.epoch)||b.epoch<1||!Number.isSafeInteger(b.revision)||b.revision<1||
    !Array.isArray(b.members)||b.members.length<1||b.members.length>10||new Set(b.members).size!==b.members.length||
    !b.members.every(isValidAccountId)||!b.members.includes(b.from)||
    !isIdentityPublicKeyHex(a.publicKey)||!isIdentitySignatureHex(a.signature))return;
  if(b.kind==='roster'){
    if(b.members.length<2||b.iv!==undefined||b.cipher!==undefined||b.repair!==undefined||b.intent!==undefined)return;
  }else if(b.kind==='repair'){
    const repair=parseRepairData(b.repair,b.group);
    if(!repair||b.epoch!==1||(repair.type==='request'&&(b.members.length!==2||b.members[0]!==b.from||b.members[1]!==repair.to))||!b.members.includes(repair.to)||b.iv!==undefined||b.cipher!==undefined)return;
  }else if(b.kind==='leave'){
    const intent=parseGroupFrame(b.intent);if(intent?.type!=='group-leave'||intent.group!==b.group||!b.members.includes(intent.by)||b.epoch!==1||b.iv!==undefined||b.cipher!==undefined)return;
  }else{
    if(b.kind==='checkpoint'&&(b.epoch!==1||b.members.length!==1||!Number.isSafeInteger(b.stateEpoch)||b.stateEpoch!<1)||
      typeof b.iv!=='string'||!/^[A-Za-z0-9_-]{16}$/.test(b.iv)||typeof b.cipher!=='string'||b.cipher.length<22||b.cipher.length>3*1024*1024||b.repair!==undefined)return;
    try{unbase64(b.iv);unbase64(b.cipher);}catch{return;}
  }
  return structuredClone(a);
}
async function transform(input:Uint8Array,compress:boolean){
  const stream=new Blob([input.slice() as BlobPart]).stream().pipeThrough(compress?new CompressionStream('gzip'):new DecompressionStream('gzip'));
  const reader=stream.getReader(),chunks:Uint8Array[]=[];let total=0;
  try{while(true){const next=await reader.read();if(next.done)break;total+=next.value.length;
    if(total>4*1024*1024){await reader.cancel();throw Error('group_state_too_large');}chunks.push(next.value);}
    const result=new Uint8Array(total);let at=0;for(const chunk of chunks){result.set(chunk,at);at+=chunk.length;}return result;
  }finally{reader.releaseLock();for(const chunk of chunks)chunk.fill(0);}
}
const aad=(body:GroupArchive['body'])=>text.encode(JSON.stringify([GROUP_STATE_PROTOCOL,body.kind,body.group,body.from,body.epoch,body.members,body.revision,body.stateEpoch??null]));
export async function sealGroupArchive(body:Omit<GroupArchive['body'],'iv'|'cipher'>,value:unknown,key:CryptoKey,identity:IdentityProvider):Promise<GroupArchive>{
  if(body.kind==='repair'||body.kind==='leave'||body.kind==='roster')throw Error('invalid_group_state');
  const json=text.encode(JSON.stringify(value));
  if(json.length>4*1024*1024){json.fill(0);throw Error('group_state_too_large');}
  let packed:Uint8Array;
  try{packed=typeof CompressionStream!=='undefined'?await transform(json,true):json.slice();}finally{json.fill(0);}
  const plain=new Uint8Array(packed.length+1);plain[0]=typeof CompressionStream!=='undefined'?1:0;plain.set(packed,1);packed.fill(0);
  if(plain.length>2*1024*1024){plain.fill(0);throw Error('group_state_too_large');}
  const iv=crypto.getRandomValues(new Uint8Array(12));
  try{
    const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad({...body,iv:'',cipher:''})},key,plain);
    const archive=await signCourier('group-state',{...body,iv:base64(iv),cipher:base64(cipher)},identity);
    if(!parseGroupArchive(archive))throw Error('invalid_group_state');return archive;
  }finally{plain.fill(0);}
}
export async function openGroupArchive(value:GroupArchive,key:CryptoKey):Promise<unknown>{
  if(!parseGroupArchive(value)||(value.body.kind==='repair'||value.body.kind==='leave'||value.body.kind==='roster'))throw Error('invalid_group_state');
  await verifyCourier(value,'group-state',value.body.from);
  const raw=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:unbase64(value.body.iv!),additionalData:aad(value.body)},key,unbase64(value.body.cipher!)));
  let plain:Uint8Array|undefined;
  try{if(raw[0]!==0&&raw[0]!==1)throw Error('invalid_group_state');plain=raw[0]===1?await transform(raw.subarray(1),false):raw.slice(1);return JSON.parse(decoder.decode(plain));}finally{raw.fill(0);plain?.fill(0);}
}
export const archiveSlot=(a:GroupArchive)=>[a.body.kind,a.body.from,(a.body.kind==='controls'||a.body.kind==='roster')?0:a.body.epoch,a.body.repair?.to??a.body.intent?.by??''].join(':');
export function retainArchives(archives:GroupArchive[]){
  const result=new Map<string,GroupArchive>();
  for(const a of archives){const slot=archiveSlot(a),prior=result.get(slot);
    if(!prior||a.body.kind==='checkpoint'&&(a.body.stateEpoch??0)>(prior.body.stateEpoch??0)||(a.body.kind==='controls'||a.body.kind==='roster')&&a.body.epoch>prior.body.epoch||a.body.epoch===prior.body.epoch&&(a.body.kind!=='checkpoint'||a.body.stateEpoch===prior.body.stateEpoch)&&prior.body.revision<a.body.revision||prior.body.epoch===a.body.epoch&&(a.body.kind!=='checkpoint'||a.body.stateEpoch===prior.body.stateEpoch)&&prior.body.revision===a.body.revision&&JSON.stringify(a.body)>JSON.stringify(prior.body))result.set(slot,a);}
  // 24 pending epochs, up to 10 publishers, plus one own checkpoint. Do not
  // silently evict pending membership changes: existing replay-window guards
  // prevent advancing past an absent member's recoverable history.
  return [...result.values()].sort((a,b)=>a.body.epoch-b.body.epoch||a.body.from.localeCompare(b.body.from)).slice(-321);
}
export function controlFrames(room:GroupRoom,self:string):GroupFrame[]{
  const frames:GroupFrame[]=[];
  for(const value of room.settingsNotices??[])frames.push({type:'settings-notice',group:room.id,value});
  for(const leave of room.leaves??[])frames.push(leave);
  if(room.leaving)frames.push(room.leaving);
  if(room.plan)frames.push(room.plan);
  for(const value of room.appearance??[])if(value.by===self)frames.push({type:'appearance',group:room.id,value});
  const profiles=Object.values(room.profiles??{}).filter(profile=>profile.by===self);
  if(profiles.length)frames.push({type:'sync',group:room.id,epoch:epochOf(room),known:[],seen:[],hasWelcome:!!room.welcomeProof,profiles});
  return frames;
}
export const controlToken=(room:GroupRoom,self:string)=>JSON.stringify([room.owner,room.members,controlFrames(room,self)]);
export function recoveryRoom(room:GroupRoom){
  if(room.departed)return {id:room.id,title:room.title,owner:room.owner,members:room.members,epoch:epochOf(room),departed:room.departed,keys:{},entries:[]};
  const {entries:_entries,actions:_actions,appearance:_appearance,pastStates:_pastStates,recovery:_recovery,...metadata}=room;
  // This is a key/state recovery checkpoint, not a cloud archive of already
  // delivered chat history. Local history is never replaced by a checkpoint.
  return {...metadata,entries:[]};
}

export function signLeaveRecord(group:string,from:string,members:string[],intent:GroupLeave,revision:number,identity:IdentityProvider):Promise<GroupArchive>{
  return signCourier('group-state',{protocol:GROUP_STATE_PROTOCOL,kind:'leave' as const,group,from,epoch:1,members,revision,intent},identity);
}
