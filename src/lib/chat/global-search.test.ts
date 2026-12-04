import {describe,it,expect} from 'vitest';
import {globalSearch} from './global-search';
import {normalizeLocalChatData} from './local-store';
import type {GroupRoom} from '$lib/groups/storage';
import {encodeAccountId} from '$lib/addressing/bech32m.js';
const self=encodeAccountId(new Uint8Array(20).fill(1)),peer=encodeAccountId(new Uint8Array(20).fill(2));
const id=(n:number)=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
function fixture(){
  const data=normalizeLocalChatData({selfNickname:'Me',aliases:{[peer]:'Friend'},chats:{order:[peer],byPeer:{[peer]:{contact:'accepted',messages:[
    {id:id(1),from:peer,direction:'incoming',timestamp:100,text:'Needle old'},
    {id:id(2),from:peer,direction:'incoming',timestamp:101,text:'Needle newest',details:{edit:{targetId:id(1),revision:1}}},
    {id:id(3),from:peer,direction:'incoming',timestamp:200,text:'Secret needle',details:{ephemeral:{seconds:60,allowDownload:false}}},
  ]}}}});
  data.experimentalGroups=[{id:id(10),title:'Group',owner:self,members:[self,peer],keys:{},entries:[{id:id(11),from:peer,text:'File caption',sentAt:300,hash:'a'.repeat(64),packet:'YQ==',file:{id:id(11),name:'needle.png',mime:'image/png',size:4,sha256:'b'.repeat(64)}},{id:id(12),from:peer,text:'needle hidden',sentAt:400,hash:'c'.repeat(64),packet:'YQ==',hidden:true}]} as GroupRoom];
  data.localAgentHistory=[{id:id(20),role:'assistant',content:'Needle answer',timestamp:500}];
  data.meshtastic={enabled:false,channels:[{key:'a'.repeat(64),node:23,index:0,name:'Radio',public:true,signature:false,unread:0,messages:[{id:7,from:23,name:'Board',text:'needle radio',timestamp:600,outgoing:false,status:'accepted'}]}]};
  return data;
}
describe('global local-profile search',()=>{
  it('searches four chat kinds, current edits and filenames without exposing controls, ephemeral or hidden content',()=>{
    const result=globalSearch(fixture(),self,{query:'NEEDLE'});
    expect(result.total).toBe(4);expect(result.hits.map(h=>h.kind)).toEqual(['radio','agent','group','chat']);
    expect(result.hits.at(-1)).toMatchObject({id:id(1),text:'Needle newest',title:'Friend'});
    expect(globalSearch(fixture(),self,{query:'old'}).total).toBe(0);
    expect(globalSearch(fixture(),self,{query:'Secret'}).total).toBe(0);
  });
  it('keeps stable pages, local-day filters and file-type filters',()=>{
    const data=fixture();
    expect(globalSearch(data,self,{query:'needle',kind:'images'}).hits.map(h=>h.id)).toEqual([id(11)]);
    expect(globalSearch(data,self,{query:'needle',offset:1,limit:2}).hits.map(h=>h.kind)).toEqual(['agent','group']);
    expect(globalSearch(data,self,{query:'needle',date:'2100-01-01'}).total).toBe(0);
    expect(globalSearch(data,self,{query:''})).toEqual({hits:[],total:0});
    expect(globalSearch(data,self,{query:'',kind:'files'}).total).toBe(1);
  });
  it('excludes blocked authors, departed groups and deleted radio packets',()=>{
    const data=fixture();data.chats.byPeer[peer].contact='blocked';data.experimentalGroups![0].departed=self;
    data.meshtastic!.channels[0].deleted=['23:7'];
    expect(globalSearch(data,self,{query:'needle'}).hits.map(h=>h.kind)).toEqual(['agent']);
  });
});
