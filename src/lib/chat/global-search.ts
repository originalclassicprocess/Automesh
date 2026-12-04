import type { LocalChatData } from './local-store';
import { presentMessages } from './message-updates';
import { searchMessages, type SearchKind } from './chat-search';
import { groupChronology } from '$lib/groups/storage';
import { applyGroupEdit, groupEdits } from '$lib/groups/actions';
import { groupChatEntry } from '$lib/groups/presentation';
import { nativeMessageKey } from '$lib/radio/native-channels';

export type GlobalSearchHit = { kind:'chat'|'group'|'agent'|'radio'; chat:string; id:string; title:string; text:string; timestamp:number; file?:string };
export type GlobalSearchOptions = { query:string; date?:string; kind?:SearchKind; offset?:number; limit?:number };
// Operates only on the unlocked profile. No remote search, content index on
// disk, credential fields, hidden messages or ephemeral contents are exposed.
export function globalSearch(data:LocalChatData,self:string,o:GlobalSearchOptions):{hits:GlobalSearchHit[];total:number} {
  if(!o.query.trim()&&!o.date&&(!o.kind||o.kind==='all'))return {hits:[],total:0};
  const found:GlobalSearchHit[]=[],kind=o.kind??'all';
  for(const peer of data.chats.order){
    const conversation=data.chats.byPeer[peer];if(conversation.contact==='blocked')continue;
    const title=peer===self?'Сохранённые':data.aliases[peer]||data.declaredNames[peer]||peer;
    for(const m of searchMessages(presentMessages(conversation.messages,self,peer),o.query,o.date,kind))
      found.push({kind:'chat',chat:peer,id:m.id,title,text:m.text,timestamp:m.timestamp,...m.file?{file:m.file.name}:{}});
  }
  for(const room of data.experimentalGroups??[]){
    if(room.departed||room.leaving||!room.members.includes(self)||data.chatList?.hidden.includes(`group:${room.id}`))continue;
    const edits=groupEdits(room);
    for(const entry of groupChronology(room.entries)){
      if(entry.hidden||entry.action||data.chats.byPeer[entry.from]?.contact==='blocked')continue;
      const m=groupChatEntry(applyGroupEdit(entry,edits),self);
      if(searchMessages([m],o.query,o.date,kind).length)found.push({kind:'group',chat:room.id,id:entry.id,title:room.title,text:m.text,timestamp:m.timestamp,...m.file?{file:m.file.name}:{}});
    }
  }
  for(const m of data.localAgentHistory??[]){
    if(searchMessages([{id:m.id,from:self,direction:'outgoing',text:m.content,timestamp:m.timestamp}],o.query,o.date,kind).length)
      found.push({kind:'agent',chat:'local',id:m.id,title:'ИИ-чат',text:m.content,timestamp:m.timestamp});
  }
  for(const channel of data.meshtastic?.channels??[])for(const m of channel.messages){
    if(channel.deleted?.includes(nativeMessageKey(m)))continue;
    if(searchMessages([{id:String(m.id),from:String(m.from),direction:m.outgoing?'outgoing':'incoming',text:m.text,timestamp:m.timestamp}],o.query,o.date,kind).length)
      found.push({kind:'radio',chat:`${channel.node}:${channel.key}`,id:nativeMessageKey(m),title:channel.name||'Meshtastic',text:m.text,timestamp:m.timestamp});
  }
  found.sort((a,b)=>b.timestamp-a.timestamp||a.kind.localeCompare(b.kind)||a.chat.localeCompare(b.chat)||a.id.localeCompare(b.id));
  const offset=Math.max(0,o.offset??0),limit=Math.max(1,Math.min(100,o.limit??30));
  return {hits:found.slice(offset,offset+limit),total:found.length};
}
