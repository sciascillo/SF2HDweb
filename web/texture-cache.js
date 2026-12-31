// SF2HDweb Fase 3 — cache texture decodificate con budget in byte.
// LRU con pin: le texture del combattimento corrente (siempre + 2
// personaggi + stage) sono pinnate e non vengono sfrattate; il resto
// ruota. Pura e testabile in Node, usata dal worker pak e dal client.
export class TextureCache {
  constructor(budgetBytes = 256 * 1024 * 1024) {
    this.budget = budgetBytes;
    this.map = new Map(); // key -> {value, bytes, pinned} in ordine LRU
    this.bytes = 0;
    this.stats = { hits: 0, misses: 0, puts: 0, evictions: 0, rejected: 0 };
  }
  get(key) {
    const e = this.map.get(key);
    if (!e) { this.stats.misses++; return null; }
    this.map.delete(key); this.map.set(key, e); // tocca: diventa MRU
    this.stats.hits++;
    return e.value;
  }
  has(key) { return this.map.has(key); }
  // Ritorna true se inserita. Una texture piu' grande del budget, o che
  // non entra nemmeno sfrattando tutto il non pinnato, viene rifiutata
  // (il chiamante la usa e la butta: niente crescita senza limite).
  put(key, value, bytes, pinned = false) {
    const old = this.map.get(key);
    if (old) { this.bytes -= old.bytes; this.map.delete(key); }
    if (bytes > this.budget) { this.stats.rejected++; return false; }
    for (const [k, e] of this.map) {
      if (this.bytes + bytes <= this.budget) break;
      if (e.pinned) continue;
      this.map.delete(k); this.bytes -= e.bytes; this.stats.evictions++;
    }
    if (this.bytes + bytes > this.budget) { this.stats.rejected++; return false; }
    this.map.set(key, { value, bytes, pinned: pinned || (old?.pinned ?? false) });
    this.bytes += bytes; this.stats.puts++;
    return true;
  }
  pin(key, pinned = true) { const e = this.map.get(key); if (e) e.pinned = pinned; return !!e; }
  // Pinna tutte le chiavi con uno dei prefissi (es. "paks/ryu.sf2hdpak:")
  // e spina il resto: e' il cambio combattimento.
  pinPrefixes(prefixes) {
    let pinned = 0;
    for (const [k, e] of this.map) {
      e.pinned = prefixes.some(p => k.startsWith(p));
      if (e.pinned) pinned++;
    }
    return pinned;
  }
  delete(key) {
    const e = this.map.get(key);
    if (!e) return false;
    this.map.delete(key); this.bytes -= e.bytes; return true;
  }
  clear() { this.map.clear(); this.bytes = 0; }
  snapshot() {
    let pinnedBytes = 0, pinned = 0;
    for (const e of this.map.values()) if (e.pinned) { pinned++; pinnedBytes += e.bytes; }
    return { entries: this.map.size, bytes: this.bytes, budget: this.budget,
             pinned, pinnedBytes, ...this.stats };
  }
}
