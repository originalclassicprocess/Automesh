import { expect, it } from 'vitest';
import { stickerView, installedStickerPack } from './sticker-view';
import { emptyMediaLibrary, type MediaLibrary } from './media-library';
const hash='a'.repeat(64), id='b'.repeat(64);
function library():MediaLibrary {
  return {...emptyMediaLibrary(), assets:[{id:crypto.randomUUID(),hash,name:'same.webp',mime:'image/webp',size:10,favorite:false,usedAt:0}], cached:[hash]};
}
it('distinguishes received byte cache from an explicitly saved sticker and matches content, not filename',()=>{
  const lib=library();
  expect(stickerView(lib,hash,{packId:id},true)).toMatchObject({owned:false,packAction:'request',requestDisabled:false});
  lib.packs.push({id:'c'.repeat(64),name:'My stickers',assets:[hash]});
  expect(stickerView(lib,hash,{packId:id},true)).toMatchObject({owned:true,packAction:'request'});
  expect(stickerView(lib,'d'.repeat(64),{},false).owned).toBe(false);
});
it('shows the installed pack including its previous ID after local editing, without inventing matches by name',()=>{
  const lib=library(); lib.packs.push({id:'c'.repeat(64),previousIds:[id],name:'Renamed',assets:[hash]});
  expect(installedStickerPack(lib,id)?.name).toBe('Renamed');
  expect(stickerView(lib,hash,{packId:id,packName:'Original'},false)).toMatchObject({owned:true,packName:'Renamed',packAction:'show'});
  expect(stickerView(lib,hash,{packId:'d'.repeat(64),packName:'Renamed'},true).packAction).toBe('request');
});
it('never offers a pack request for a standalone sticker and disables duplicate or unavailable requests',()=>{
  const lib=library();
  expect(stickerView(lib,hash,{},true)).toEqual({owned:false,packName:undefined});
  lib.assets[0].favorite=true;
  expect(stickerView(lib,hash,{},true)).toEqual({owned:true,packName:undefined});
  expect(stickerView(lib,hash,{packId:id},true,true)).toMatchObject({requestDisabled:true,requestPending:true});
  expect(stickerView(lib,hash,{packId:id},false)).toMatchObject({requestDisabled:true});
});
