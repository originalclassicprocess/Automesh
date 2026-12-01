import { expect, it } from 'vitest';
import { transferredPartBytes, transferPercent } from './transfer-progress';
import { messageStatus } from './message-presentation';
import { transferActivity } from './transfer-activity';
import type { ChatEntry } from './session-chats';

it('counts only acknowledged unique parts including a short non-contiguous final part', () => {
  expect(transferredPartBytes(35,16,[2])).toBe(3);
  expect(transferredPartBytes(35,16,[0,2,2,-1,3,NaN])).toBe(19);
  expect(transferredPartBytes(35,16,[0,1,2])).toBe(35);
  expect(transferPercent(19,35)).toBe(54);
  for (const [bytes,total] of [[NaN,100],[Infinity,100],[-1,100],[100,0]]) expect(transferPercent(bytes,total)).toBe(0);
  expect(transferPercent(200,100)).toBe(100);
});

it('waits through first disconnection and retry, keeps byte completion separate from durable storage, preserves actionable errors', () => {
  const file:ChatEntry={id:'a',from:'a',text:'',timestamp:1,direction:'outgoing',delivery:'queued',
    file:{id:'a',name:'file',size:100,mime:'application/octet-stream',sha256:'f'.repeat(64)},fileStatus:'failed',fileProgress:40};
  expect(messageStatus(file).tone).toBe('waiting');
  expect(transferActivity([file]).outgoing).toMatchObject({failed:0,waiting:1,percent:40});
  expect(messageStatus({...file,courierStage:'uploading',fileProgress:100}).tone).toBe('waiting');
  expect(messageStatus({...file,delivery:'stored'}).tone).toBe('success');
  const blocked={...file,deliveryIssue:'local_storage' as const};
  expect(messageStatus(blocked).tone).toBe('error');
  expect(transferActivity([blocked]).outgoing.failed).toBe(1);
});
