import { groupRecipients, type GroupDeliveryPhase } from './presentation';
import { epochOf, type GroupEntry, type GroupRoom } from './storage';
import { GROUP_KEY_HISTORY } from './protocol';
import { COURIER_TTL } from '$lib/node/courier-protocol';

export function groupMessageControls(room:GroupRoom,entry:GroupEntry,self:string,ready=false,phase?:GroupDeliveryPhase) {
  const peers=groupRecipients(room,entry),received=peers.filter(peer=>peer.received).length,stored=peers.filter(peer=>peer.stored).length;
  const own=entry.from===self,total=peers.length;
  const terminal=!!entry.nodeSeal&&entry.nodeSeal.body.expiresAt<=Date.now()||
    (entry.nodeSince??entry.sentAt??Date.now())+COURIER_TTL<=Date.now()||epochOf(room)-(entry.epoch??1)>=GROUP_KEY_HISTORY||
    peers.some(peer=>!peer.received&&['expired','canceled','finished'].includes((entry.file?peer.fileNode:peer.cardNode)??''));
  return {received,stored,total,terminal,
    stop:!entry.hidden&&!entry.transferStopped&&phase!=='canceling'&&(own&&total>0||!own&&!!entry.file&&!ready&&!entry.fileReady&&!entry.fileNode),
    retry:!entry.restoredFromBackup&&!entry.hidden&&phase!=='canceling'&&(own&&received<total&&(!!entry.transferStopped||terminal||received+stored<total)||!own&&!!entry.file&&!ready&&!entry.fileReady&&!entry.fileNode),
  };
}
