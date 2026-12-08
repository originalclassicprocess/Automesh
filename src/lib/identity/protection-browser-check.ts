// Development/browser acceptance only; not imported by the application.
import {mount,unmount,tick} from 'svelte';
import ProtectionProfile from './ProtectionProfile.svelte';
import {encodeAccountId} from '../addressing/bech32m.js';
import {setLanguage} from '../i18n/language';
export async function mountProtectionBrowserCheck(){
  setLanguage('ru');
  const root=document.createElement('section');root.id='automesh-protection-browser-check';
  root.style.cssText='position:fixed;inset:0;overflow:auto;z-index:99999;box-sizing:border-box;padding:12px;background:var(--bg,#fff);display:grid;align-content:start;gap:12px';
  document.body.append(root);
  const v1=encodeAccountId(new Uint8Array(20).fill(1),1),v2=encodeAccountId(new Uint8Array(32).fill(2),2);
  const configs=[{address:v2,session:{self:v2,connected:true}},{address:v1,kind:'node' as const,pending:true},{address:v2,kind:'group' as const}];
  const mounted=configs.map(props=>{const target=document.createElement('div');target.style.minWidth='0';root.append(target);return mount(ProtectionProfile,{target,props});});
  await tick();root.querySelectorAll('details').forEach(d=>d.open=true);
  return async()=>{await Promise.all(mounted.map(component=>unmount(component)));root.remove();};
}
