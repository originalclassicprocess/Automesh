import type { IdentityProvider } from '$lib/identity/identity';
import { accountIdFromPublicKey } from '$lib/addressing/account-id.js';
import { isValidAccountId } from '$lib/addressing/bech32m.js';
import { normalizeAvatar } from '$lib/chat/avatar';
import type { GroupRoom } from './storage';

type Proof = {publicKey:string;signature:string};
export type GroupAppearance = {by:string;revision:number;photo:string;proof:Proof} &
  ({kind:'settings';epoch:number;title:string}|{kind:'avatar'});
const positive=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>0;
const encoded=(v:unknown):v is string=>typeof v==='string'&&v.length===88&&/^[A-Za-z0-9+/]+={0,2}$/.test(v);
const base64=(b:Uint8Array)=>btoa(String.fromCharCode(...b));
const bytes=(s:string)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
export const appearanceKey=(a:GroupAppearance)=>a.kind==='settings'?'settings':a.by;
export function parseGroupAppearance(value:unknown):GroupAppearance|undefined {
  if(!value||typeof value!=='object')return;
  const a=value as GroupAppearance;
  if(!isValidAccountId(a.by)||!positive(a.revision)||!encoded(a.proof?.publicKey)||!encoded(a.proof?.signature)||
    (a.photo!==''&&!normalizeAvatar(a.photo)))return;
  const common={by:a.by,revision:a.revision,photo:a.photo,proof:{publicKey:a.proof.publicKey,signature:a.proof.signature}};
  if(a.kind==='avatar')return {...common,kind:a.kind};
  if(a.kind==='settings'&&positive(a.epoch)&&typeof a.title==='string'&&a.title.length>0&&a.title.length<=60&&
    a.title===a.title.trim()&&!/[\u0000-\u001f\u007f]/.test(a.title))return {...common,kind:a.kind,epoch:a.epoch,title:a.title};
}
const claim=(group:string,a:Omit<GroupAppearance,'proof'>|GroupAppearance)=>new TextEncoder().encode(JSON.stringify([
  'Automesh group appearance v1',group,a.kind,a.by,a.revision,a.photo,
  a.kind==='settings'?(a as Extract<GroupAppearance,{kind:'settings'}>).epoch:null,
  a.kind==='settings'?(a as Extract<GroupAppearance,{kind:'settings'}>).title:null]));
export async function signGroupAppearance(group:string,a:Omit<Extract<GroupAppearance,{kind:'settings'}>,'proof'>|Omit<Extract<GroupAppearance,{kind:'avatar'}>,'proof'>,identity:IdentityProvider):Promise<GroupAppearance>{
  return {...a,proof:{publicKey:base64(await identity.getPublicKeyBytes()),signature:base64(await identity.sign(claim(group,a)))}};
}
export async function verifyGroupAppearance(group:string,a:GroupAppearance){
  try {
    const raw=bytes(a.proof.publicKey);
    if(await accountIdFromPublicKey(raw)!==a.by)return false;
    const key=await crypto.subtle.importKey('raw',raw,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
    return await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,bytes(a.proof.signature),claim(group,a));
  } catch{return false;}
}
export function appearanceAllowed(room:GroupRoom,a:GroupAppearance){
  if(!room.mls||room.departed||room.leaving||!room.members.includes(a.by))return false;
  if(a.kind==='avatar')return true;
  return a.epoch===(room.epoch??1)&&a.by===room.owner;
}
export function newerAppearance(a:GroupAppearance,previous?:GroupAppearance){
  if(!previous)return true;
  if(a.kind==='settings'&&previous.kind==='settings'&&a.epoch!==previous.epoch)return a.epoch>previous.epoch;
  if(a.revision!==previous.revision)return a.revision>previous.revision;
  // Concurrent changes from two devices of the same owner converge without
  // depending on arrival order or randomized ECDSA signatures.
  const content=(value:GroupAppearance)=>JSON.stringify([value.kind,value.by,value.kind==='settings'?value.title:'',value.photo]);
  return content(a)>content(previous);
}
export function restoreAppearance(value:unknown,members:string[]){
  if(!Array.isArray(value))return [];
  const result=new Map<string,GroupAppearance>();
  for(const raw of value.slice(0,11)){const a=parseGroupAppearance(raw);if(a&&(a.kind==='settings'||members.includes(a.by))&&newerAppearance(a,result.get(appearanceKey(a))))result.set(appearanceKey(a),a);}
  return [...result.values()];
}
export const groupPhoto=(room:GroupRoom)=>room.appearance?.find(a=>a.kind==='settings')?.photo??'';
export const memberPhoto=(room:GroupRoom,peer:string)=>room.appearance?.find(a=>a.kind==='avatar'&&a.by===peer)?.photo;
