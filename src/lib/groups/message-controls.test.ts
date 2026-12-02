import {expect,it} from 'vitest';
import {groupMessageControls} from './message-controls';
import type {GroupEntry,GroupRoom} from './storage';
const room:GroupRoom={id:'group',title:'G',owner:'a',members:['a','b','c'],keys:{},entries:[]};
const entry:GroupEntry={id:'post',from:'a',text:'Hi',hash:'h',packet:'p',sentAt:Date.now(),
  file:{id:'post',name:'f',size:10,mime:'application/octet-stream',sha256:'f'.repeat(64)}};
it('uses full-file receipts in cancellation warnings and counts only applicable bulk actions',()=>{
  const cardOnly={...entry,receivedBy:['b','c']};
  expect(groupMessageControls(room,cardOnly,'a')).toMatchObject({received:0,total:2,stop:true,retry:true});
  expect(groupMessageControls(room,{...cardOnly,fileReceivedBy:['b'],nodeFileStatus:{c:'stored'}},'a')).toMatchObject({received:1,stored:1,total:2,retry:false,stop:true});
  expect(groupMessageControls(room,{...entry,transferStopped:true},'a')).toMatchObject({stop:false,retry:true});
  expect(groupMessageControls(room,entry,'a',false,'canceling')).toMatchObject({stop:false,retry:false});
  expect(groupMessageControls(room,{...entry,hidden:true},'a')).toMatchObject({stop:false,retry:false});
  expect(groupMessageControls(room,{...entry,fileReceivedBy:['b','c']},'a')).toMatchObject({received:2,total:2,stop:true,retry:false});
  expect(groupMessageControls(room,{...entry,fileReady:true},'b')).toMatchObject({stop:false,retry:false});
  expect(groupMessageControls(room,entry,'b')).toMatchObject({stop:true,retry:true});
});
it('requires a new signed object after node cancellation/expiry or loss of the old key epoch',()=>{
  expect(groupMessageControls(room,{...entry,nodeFileStatus:{b:'canceled'}},'a').terminal).toBe(true);
  expect(groupMessageControls({...room,epoch:10},entry,'a').terminal).toBe(true);
});
