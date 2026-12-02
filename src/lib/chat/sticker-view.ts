import type { MediaLibrary, StickerPack } from './media-library';

export type StickerView = {
  owned: boolean;
  packName?: string;
  packAction?: 'show' | 'request';
  requestDisabled?: boolean;
  requestPending?: boolean;
};
export function installedStickerPack(library: MediaLibrary, id?: string): StickerPack | undefined {
  return id ? library.packs.find(pack => pack.id === id || pack.previousIds?.includes(id)) : undefined;
}
// Receiving an attachment caches its bytes; only an explicit library reference
// makes it part of the user's collection. Names are not content identities.
export function stickerView(library: MediaLibrary, hash: string, media: { packId?: string; packName?: string }, canRequest: boolean, pending = false): StickerView {
  const pack = installedStickerPack(library, media.packId);
  const owned = library.assets.some(asset => asset.hash === hash && (asset.favorite ||
    library.gifs.includes(hash) || library.packs.some(value => value.assets.includes(hash))));
  return { owned, packName: pack?.name ?? media.packName,
    ...(pack ? { packAction: 'show' as const } : media.packId ? {
      packAction: 'request' as const, requestDisabled: !canRequest || pending, requestPending: pending,
    } : {}) };
}
