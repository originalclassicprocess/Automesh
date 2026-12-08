import {describe,it,expect} from 'vitest';
import {render} from 'svelte/server';
import ProtectionProfile from './ProtectionProfile.svelte';
import {encodeAccountId} from '../addressing/bech32m.js';
const v1=encodeAccountId(new Uint8Array(20).fill(1),1),v2=encodeAccountId(new Uint8Array(32).fill(2),2);
describe('honest protection profiles',()=>{
  it('distinguishes identity versions without inventing protection for an invalid address',()=>{
    expect(render(ProtectionProfile,{props:{address:v1}}).body).toContain('V1');
    expect(render(ProtectionProfile,{props:{address:v2}}).body).toContain('ML-DSA-65');
    expect(render(ProtectionProfile,{props:{address:'unknown'}}).body).not.toContain('ML-DSA');
  });
  it('reports an active direct PQ session only for two V2 identities with a connected session',()=>{
    for(const session of [{self:v2,connected:false},{self:v1,connected:true},undefined])
      expect(render(ProtectionProfile,{props:{address:v2,session}}).body).not.toContain('X-Wing');
    expect(render(ProtectionProfile,{props:{address:v2,session:{self:v2,connected:true}}}).body).toContain('X-Wing');
    expect(render(ProtectionProfile,{props:{address:v2,kind:'node'}}).body).not.toContain('X-Wing');
  });
});
