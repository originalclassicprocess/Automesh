// Only call accept after the outer message's signature and E2EE session have
// been verified. Reassembly never bypasses the normal group-frame parser.
export const GROUP_FRAGMENT_PREFIX = '\0automesh-group-fragment-v2:';
export const GROUP_FRAGMENT_BYTES = 16 * 1024;
export const GROUP_LOGICAL_BYTES = 1024 * 1024;
const MAX_RESERVED = 8 * GROUP_LOGICAL_BYTES, MAX_ASSEMBLIES = 32, TTL = 60_000;
const utf8 = new TextEncoder(), decoder = new TextDecoder('utf-8', { fatal: true });
const hex = (b: Uint8Array) => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
const digest = async (b: Uint8Array) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(b).buffer)));
const base64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
type Fragment = { id: string; part: number; parts: number; total: number; hash: string; data: string };
type Assembly = { peer: string; hash: string; total: number; parts: Array<Uint8Array | undefined>; timer: ReturnType<typeof setTimeout> };

export async function fragmentGroupContent(content: string): Promise<string[]> {
  const raw = utf8.encode(content);
  if (!raw.length || raw.length > GROUP_LOGICAL_BYTES) throw Error('group_frame_too_large');
  const id = crypto.randomUUID(), hash = await digest(raw), parts = Math.ceil(raw.length / GROUP_FRAGMENT_BYTES);
  return Array.from({ length: parts }, (_, part) => GROUP_FRAGMENT_PREFIX + JSON.stringify({
    id, part, parts, total: raw.length, hash, data: base64(raw.subarray(part * GROUP_FRAGMENT_BYTES, (part + 1) * GROUP_FRAGMENT_BYTES)),
  }));
}

export class GroupFragmentReceiver {
  private assemblies = new Map<string, Assembly>();
  private reserved = 0;
  private generation = 0;
  private peerGenerations = new Map<string, number>();
  clear(peer?: string) {
    if (peer) this.peerGenerations.set(peer, (this.peerGenerations.get(peer) ?? 0) + 1);
    else { this.generation++; this.peerGenerations.clear(); }
    for (const [id, a] of this.assemblies) if (!peer || a.peer === peer) this.drop(id);
  }
  private drop(id: string) {
    const a = this.assemblies.get(id);
    if (!a) return;
    clearTimeout(a.timer); this.reserved -= a.total;
    a.parts.forEach(p => p?.fill(0)); this.assemblies.delete(id);
  }
  async accept(peer: string, content: string): Promise<string | undefined> {
    if (!content.startsWith(GROUP_FRAGMENT_PREFIX) || content.length > 23000) throw Error('group_invalid_fragment');
    const f = JSON.parse(content.slice(GROUP_FRAGMENT_PREFIX.length)) as Fragment;
    if (!f || Object.keys(f).sort().join(',') !== 'data,hash,id,part,parts,total' ||
      !/^[a-f0-9-]{36}$/.test(f.id) || !/^[a-f0-9]{64}$/.test(f.hash) ||
      !Number.isInteger(f.total) || f.total < 1 || f.total > GROUP_LOGICAL_BYTES ||
      f.parts !== Math.ceil(f.total / GROUP_FRAGMENT_BYTES) || !Number.isInteger(f.part) || f.part < 0 || f.part >= f.parts ||
      typeof f.data !== 'string' || f.data.length > 21848 || !/^[A-Za-z0-9+/]+={0,2}$/.test(f.data)) throw Error('group_invalid_fragment');
    const data = Uint8Array.from(atob(f.data), c => c.charCodeAt(0));
    if (base64(data) !== f.data || data.length !== Math.min(GROUP_FRAGMENT_BYTES, f.total - f.part * GROUP_FRAGMENT_BYTES)) throw Error('group_invalid_fragment');
    const id = peer + ':' + f.id;
    let a = this.assemblies.get(id);
    if (!a) {
      if (this.assemblies.size >= MAX_ASSEMBLIES || this.reserved + f.total > MAX_RESERVED ||
        [...this.assemblies.values()].filter(x => x.peer === peer).length >= 2) throw Error('group_fragment_limit');
      a = { peer, hash: f.hash, total: f.total, parts: new Array(f.parts), timer: setTimeout(() => this.drop(id), TTL) };
      this.assemblies.set(id, a); this.reserved += f.total;
    }
    if (a.hash !== f.hash || a.total !== f.total || a.parts.length !== f.parts) { this.drop(id); throw Error('group_invalid_fragment'); }
    const prior = a.parts[f.part];
    if (prior) {
      if (base64(prior) !== f.data) { this.drop(id); throw Error('group_invalid_fragment'); }
      return;
    }
    a.parts[f.part] = data;
    // Sparse arrays skip empty slots in every(), so count present fragments.
    if (a.parts.filter(Boolean).length !== f.parts) return;
    const raw = new Uint8Array(a.total), generation = this.generation, peerGeneration = this.peerGenerations.get(peer) ?? 0;
    a.parts.forEach((p, index) => raw.set(p!, index * GROUP_FRAGMENT_BYTES)); this.drop(id);
    try {
      if (await digest(raw) !== f.hash) throw Error('group_invalid_fragment');
      if (generation !== this.generation || peerGeneration !== (this.peerGenerations.get(peer) ?? 0)) return;
      return decoder.decode(raw);
    } finally { raw.fill(0); }
  }
}
