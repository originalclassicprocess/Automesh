import {describe,it,expect} from 'vitest';
import {FileReceiveSlots} from './file-receive-slots';

describe('receive ownership during route fallback',()=>{
  it('identifies only stalled direct writers and permits fallback after releasing their lease',()=>{
    const owner={},slots=new FileReceiveSlots<object>(1),lease=slots.reserve('peer:file',owner,0,100)!;
    lease.phase='receiving';
    expect(slots.stalled(owner,30100)).toEqual([lease]);
    expect(slots.reserve('peer:file',owner,0,30100)).toBeUndefined();
    slots.release(lease);
    const replacement=slots.reserve('peer:file',owner,0,30100)!;
    expect(slots.current(replacement)).toBe(true);expect(slots.current(lease)).toBe(false);
    // Completion on the former route cannot release the replacement writer.
    slots.release(lease);expect(slots.current(replacement)).toBe(true);
  });
  it('does not interrupt a progressing receive or a durable commit',()=>{
    const owner={},slots=new FileReceiveSlots<object>(),lease=slots.reserve('peer:file',owner,0,100)!;
    lease.phase='receiving';lease.touched=30000;
    expect(slots.stalled(owner,30100)).toEqual([]);
    lease.phase='committing';expect(slots.stalled(owner,100000)).toEqual([]);
    lease.phase='receiving';expect(slots.stalled({},100000)).toEqual([]);
  });
});
