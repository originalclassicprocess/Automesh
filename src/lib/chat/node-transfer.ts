import type {ChatEntry} from './session-chats';
import {deliveryNeedsAction,isDeliveryIssue} from '$lib/application/delivery-issues';
export type CourierStage=NonNullable<ChatEntry['courierStage']>;
const directInFlight=(m:ChatEntry)=>m.fileRoute==='direct'&&['sending','receiving','offered'].includes(m.fileStatus??'');
export function activeNodeTransfer(m:ChatEntry):boolean{
  const complete=m.delivery==='stored'||['delivered','read'].includes(m.delivery??'')&&(!m.file||m.fileStatus==='ready');
  return m.direction==='outgoing'&&!m.nodeQueue&&!m.fileDeleted&&!complete&&
    !['ready','rejected','canceled'].includes(m.fileStatus??'')&&(m.courierStage==='preparing'||m.courierStage==='uploading');
}
export const routeIssue=(issue:unknown)=>typeof issue==='string'&&/^(node_|keys_|direct_|contact_connecting$|network_forbidden$)/.test(issue);
export function effectiveDeliveryIssue(m:ChatEntry){
  const issue=isDeliveryIssue(m.deliveryIssue)?m.deliveryIssue:undefined;
  if(m.fileStatus==='ready'||!m.file&&['stored','delivered','read'].includes(m.delivery??''))return undefined;
  const direct=m.fileRoute!=='node'&&(m.fileStatus==='sending'||m.fileStatus==='receiving'||
    m.fileStatus==='offered'&&!!m.file&&m.file.size>0&&(m.fileProgress??0)>=m.file.size);
  const activeRoute=(direct&&!m.courierStage||m.courierStage==='uploading')&&routeIssue(issue);
  return issue&&(activeRoute||activeNodeTransfer(m)&&!deliveryNeedsAction(issue,m.deliveryError))?undefined:issue;
}
export function nodeTransferUpdate(m:ChatEntry,stage:CourierStage|undefined):ChatEntry{
  if(directInFlight(m))return m;
  const blocked=!!m.deliveryIssue&&deliveryNeedsAction(m.deliveryIssue,m.deliveryError);
  const clear=stage==='uploading'&&routeIssue(m.deliveryIssue)||(stage==='uploading'||stage==='preparing')&&!blocked;
  return {...m,courierStage:stage,...clear?{deliveryIssue:undefined,deliveryError:undefined}:{}};
}

// A signaling disconnect cannot reset a separate HTTPS worker's progress.
export function peerDisconnectedMessage(m:ChatEntry):ChatEntry{
  if(m.courierStage==='uploading'||m.fileRoute==='node')return m;
  return {...m,fileRoute:undefined,delivery:m.delivery==='sending'?'queued':m.delivery,
    fileStatus:m.fileStatus==='sending'?'queued':m.fileStatus==='receiving'?'offered':m.fileStatus,
    fileProgress:m.fileStatus==='sending'||m.fileStatus==='receiving'?0:m.fileProgress};
}

// Route-specific progress never replaces an active direct transfer. A verified
// receipt is terminal regardless of route; old failures cannot undo it.
export function fileEntryUpdate(m:ChatEntry,patch:Partial<ChatEntry>,route:'direct'|'node'='direct'):ChatEntry{
  if(route==='node'&&directInFlight(m)&&patch.fileStatus!=='ready')return m;
  if(m.fileStatus==='ready'&&patch.fileStatus!=='ready'){
    const {fileStatus:_,fileProgress:__,fileAccepted:___,...rest}=patch;
    return {...m,...rest,deliveryIssue:undefined,deliveryError:undefined,directFallback:undefined,courierStage:undefined,fileRoute:undefined};
  }
  const next={...m,...patch};
  if(next.fileStatus==='ready'||patch.fileStatus==='sending'||patch.fileStatus==='receiving'){
    if(next.fileStatus==='ready'||routeIssue(next.deliveryIssue)){next.deliveryIssue=undefined;next.deliveryError=undefined;next.directFallback=undefined;}
    if(next.fileStatus==='ready'){next.courierStage=undefined;next.fileRoute=undefined;}
    else{next.fileRoute=route;if(route==='direct')next.courierStage=undefined;}
  }else if(['failed','queued','canceled','rejected'].includes(patch.fileStatus??''))next.fileRoute=undefined;
  return next;
}
