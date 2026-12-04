// "Similar to Silica Gel": a radio of artists like the one you name, not
// that artist's own songs. Finds the artist on YouTube Music, takes its
// "Fans might also like" artists, and plays their top songs (with one or two
// of the named artist's early on). As you listen it moves outwards to the
// artists similar to those. Your taste lifts artists you love or that fit
// your genres; extra words ("…but shoegaze") favour artists tagged with them.
import { browseArtist, browseTopSongs, searchArtists, type WebArtist, type WebSong } from './ytBrowse';
import { affinity, artistKey, loadProfiles, loadTaste, queueArtists, tagFit, type Taste, skipPenalty } from './taste';
import { isRealSong } from './promptRadio';

const ASK = /^(?:.*?\b)?(?:similar to|sounds? like|artists? like|bands? like|songs? like|music like|more like|fans of|in the style of|style of|vibes? like|like)\s+(.+?)(?:\s+(?:but|with|and)\s+(.+))?$/i;

export type SimilarState = { q: string; used: string[]; todo?: string[]; seed?: string; seeds?: string[]; heard?: string[] };

const simple = (s: string) => s.toLowerCase().normalize('NFKC').replace(/[\s\p{P}\p{S}]+/gu, '');

// Is this a "similar to <artist>" request? Returns the artist found on YouTube Music.
export async function findSimilarSeed(q: string): Promise<{ id: string; name: string; extra: string } | null> {
  const m = q.trim().match(ASK);
  if (!m) return null;
  const name = m[1].trim();
  const extra = (m[2] ?? '').trim();
  if (!name) return null;
  const found = await searchArtists(name).catch(() => []);
  const want = simple(name);
  const hit = found.find((a) => simple(a.title) === want) ?? found.find((a) => simple(a.title).includes(want) || want.includes(simple(a.title)));
  return hit ? { id: hit.id, name: hit.title, extra } : null;
}

export async function similarRadio(q: string, state: SimilarState | null, seed?: { id: string; name: string; extra: string }) {
  const empty: Taste = { own: new Map(), similar: new Map(), tags: new Map(), voice: {}, skips: new Map(), languages: { main: ['english'], branch: [] } };
  const taste = await loadTaste().catch(() => empty);
  const used = new Set(state?.used ?? []);
  let todo = state?.todo ?? [];
  const seedId = seed?.id ?? state?.seed ?? '';
  const extraWords = (seed?.extra ?? (q.match(ASK)?.[2] ?? '')).toLowerCase().split(/[^\p{L}\p{N}-]+/u).filter((w) => w.length > 2);
  const songs: { s: WebSong; rank: number; artistId: string }[] = [];

  // First batch: the named artist's page gives its similar artists.
  if (!state && seedId) {
    const a = await browseArtist(seedId).catch(() => null);
    if (!a) return { songs: [], state: null, picked: [], liked: [] };
    const fans = a.shelves.find((sh) => /fans|similar|also like/i.test(sh.title))?.items.filter((x) => x.kind === 'artist') ?? [];
    todo = fans.map((f) => f.id);
    used.add(seedId);
    // One or two of the named artist's own songs, early on.
    a.songs.filter(isRealSong).slice(0, 2).forEach((s, i) => songs.push({ s, rank: 50 - i * 30, artistId: seedId }));
  }

  // Next ~10 artists from the queue: their top songs, and their own similar artists for later.
  const batch = todo.filter((id) => !used.has(id)).slice(0, 10);
  const pages = await Promise.all(batch.map((id) => browseArtist(id).catch(() => null)));
  const nextTodo = todo.filter((id) => !batch.includes(id));
  pages.forEach((page, i) => {
    if (!page) return;
    used.add(batch[i]);
    for (const sh of page.shelves) {
      if (!/fans|similar|also like/i.test(sh.title)) continue;
      for (const x of sh.items) if (x.kind === 'artist' && !used.has(x.id) && !nextTodo.includes(x.id)) nextTodo.push(x.id);
    }
    page.songs.filter(isRealSong).slice(0, 4).forEach((s, j) => songs.push({ s, rank: 10 - j * 1.5, artistId: batch[i] }));
  });

  // Taste and extra words.
  const keys = songs.map((x) => artistKey(x.s.artist));
  const profiles = await loadProfiles(keys).catch(() => new Map());
  queueArtists(songs.map((x) => x.s.artist).filter((n) => !profiles.has(artistKey(n)))).catch(() => {});
  for (const x of songs) {
    const prof = profiles.get(artistKey(x.s.artist));
    const wantExtra = extraWords.length && prof?.tags.some((t: string) => extraWords.some((w) => t.includes(w))) ? 4 : 0;
    x.rank += affinity(taste, x.s.artist) * 4 + tagFit(taste, prof) * 3 + wantExtra + Math.random() * 3 - skipPenalty(taste, x.s.artist) * 5;
  }
  // Mix artists: best songs first, but never the same artist twice in a row.
  songs.sort((a, b) => b.rank - a.rank);
  const out: WebSong[] = [];
  const seen = new Set<string>();
  // One version of each song ("Bitter Sweet Symphony" and its extended version are the same song).
  const songKey = (x: WebSong) => `${artistKey(x.artist)}|${simple(x.title.replace(/[([][^)\]]*[)\]]/g, '').split(' - ')[0])}`;
  const rest = songs.filter((x) => {
    const k = songKey(x.s);
    if (seen.has(x.s.videoId) || seen.has(k)) return false;
    seen.add(x.s.videoId);
    seen.add(k);
    return true;
  });
  while (rest.length) {
    const last = out[out.length - 1]?.artist;
    const i = rest.findIndex((x) => x.s.artist !== last);
    out.push(rest.splice(i >= 0 ? i : 0, 1)[0].s);
  }
  return {
    songs: out,
    state: nextTodo.length ? { q, used: [...used].slice(-80), todo: nextTodo.slice(0, 40), seed: seedId } : null,
    picked: [seed?.name ? `like ${seed.name}` : q],
    liked: [...new Set(out.map((s) => artistKey(s.artist)).filter((k) => (taste.own.get(k) ?? 0) > 0.15))].slice(0, 12),
  };
}

// ---------------------------------------------------------------------------
// Artist blends (owner, 2026-12-03: "hyukoh + sultan of the disco with an
// upbeat feel" had no song by either and drifted to Maroon 5). Prompts that
// name artists — "hyukoh + sultan of the disco", "wave to earth, se so neon",
// "hyukoh x jannabi but chill", or just "hyukoh" — become a radio of those
// artists' own songs woven with the artists their fans also like, the ones
// shared by several of the named artists first. Words after the names
// ("with an upbeat feel") lift artists tagged with that mood's genres and push
// slow songs down for upbeat moods.

// Between artist names: + & , / x and plus meets vs.
const JOIN = /\s*(?:\+|&|,|\/|;|\s(?:x|and|plus|meets|vs\.?)\s)\s*/i;
// Where the names stop and the feel starts ("… with an upbeat feel", "… but chill",
// "… for a night drive", "… summer vibes"). Not a bare "for"/"in": band names use them.
const FEEL_START = /\s+(?:with|but|that|which)\s.*$|\s+(?:in|for)\s+(?:an?|the|some|my)\s.*$|\s+(?:[\p{L}-]+\s+)?(?:feel(?:ing)?|vibes?|energy|mood)\s*$/iu;
const LEAD = /^(?:(?:play|start|make|give me)\s+)?(?:a|an|some)?\s*(?:radio|mix|blend|playlist|songs?|music)\s+(?:of|from|by|with|mixing|blending)\s+/i;

export type ArtistSeeds = { artists: { id: string; name: string }[]; extra: string };

// What the artist check saw, for the diary (client_events kind 'radio', one row per word radio).
export type ArtistLog = { name: string; results: string[]; error?: string; hit?: string }[];

const bare = (s: string) => simple(s.replace(/^the\s+/i, '').replace(/\s*\([^)]*\)\s*/g, ' '));
async function findArtist(name: string, log?: ArtistLog): Promise<{ id: string; name: string } | null> {
  const want = bare(name);
  if (want.length < 2) return null;
  let found: Awaited<ReturnType<typeof searchArtists>> = [];
  let error: string | undefined;
  // One retry: a single failed search shouldn't turn a blend into a word radio.
  for (let i = 0; i < 2 && !found.length; i++) {
    try {
      found = await searchArtists(name);
    } catch (e) {
      error = String((e as Error).message ?? e);
    }
  }
  const hit = found.slice(0, 6).find((a) => bare(a.title) === want);
  log?.push({ name, results: found.slice(0, 4).map((a) => a.title), ...(error && !found.length ? { error } : {}), ...(hit ? { hit: hit.title } : {}) });
  return hit ? { id: hit.id, name: hit.title } : null;
}

// Does the prompt name artists? `vocab(word)` says a word is a mood/style/
// origin word: a prompt made only of those ("chill thai") is never looked up.
export async function findArtistSeeds(q: string, vocab: (w: string) => boolean, log?: ArtistLog): Promise<ArtistSeeds | null> {
  // Words in brackets are the feel: "hyukoh + sultan of the disco (upbeat)".
  const bracketed = [...q.matchAll(/[([{]([^)\]}]*)[)\]}]/g)].map((m) => m[1].trim()).filter(Boolean).join(' ');
  const raw = q.replace(/[([{][^)\]}]*[)\]}]/g, ' ').replace(/\s+/g, ' ').trim().replace(/[.!?]+$/, '');
  if (!raw || raw.length > 120) return null;
  const words = (t: string) => t.toLowerCase().split(/[^\p{L}\p{N}-]+/u).filter(Boolean);
  const onlyVocab = (t: string) => words(t).length > 0 && words(t).every(vocab);
  if (onlyVocab(raw)) return null;
  // The whole prompt as one artist first ("Death Cab for Cutie", "Simon & Garfunkel").
  const whole = await findArtist(raw.replace(LEAD, ''), log);
  if (whole) return { artists: [whole], extra: bracketed };
  // The feel words go after the last name: cut them off first.
  const feelAt = raw.search(FEEL_START);
  let names = (feelAt > 0 ? raw.slice(0, feelAt) : raw).replace(LEAD, '').trim();
  let extra = [feelAt > 0 ? raw.slice(feelAt).replace(/^\s*(?:with|but|that|which|in|for)\s+(?:an?|the|some|more|my)?\s*/i, '').trim() : '', bracketed].filter(Boolean).join(' ');
  if (!names || onlyVocab(names)) return null;
  const parts = names.split(JOIN).map((x) => x.trim()).filter(Boolean).slice(0, 4);
  if (parts.length === 1 && feelAt <= 0) return null; // already tried as a whole
  const found = await Promise.all(parts.map((x) => (onlyVocab(x) ? Promise.resolve(null) : findArtist(x, log))));
  const artists = found.filter((a): a is { id: string; name: string } => a !== null);
  if (!artists.length) return null;
  // Parts that weren't artists are feel words too ("hyukoh and something upbeat").
  const leftover = parts.filter((_, i) => !found[i]).join(' ');
  if (leftover) extra = `${leftover} ${extra}`.trim();
  const seen = new Set<string>();
  return { artists: artists.filter((a) => (seen.has(a.id) ? false : (seen.add(a.id), true))), extra };
}

const SLOW = /ballad|acoustic|piano ver|unplugged|lullaby|slow|sad|발라드|어쿠스틱|piano version|live ver/i;

// `wanted`: genre tags that fit the feel words; `upbeat`: push slow songs down.
export async function blendRadio(
  q: string,
  state: SimilarState | null,
  seed: ArtistSeeds | null,
  feel: { wanted: string[]; upbeat: boolean; slow: boolean },
) {
  const empty: Taste = { own: new Map(), similar: new Map(), tags: new Map(), voice: {}, skips: new Map(), languages: { main: ['english'], branch: [] } };
  const taste = await loadTaste().catch(() => empty);
  const seeds = seed?.artists.map((a) => a.id) ?? state?.seeds ?? [];
  const used = new Set(state?.used ?? []);
  const heard = new Set(state?.heard ?? []);
  let todo = state?.todo ?? [];
  const first = !state;
  const own: WebSong[][] = [];
  const shared = new Map<string, number>(); // similar artist → how many named artists list it

  // The named artists: their songs (top songs list when there is one), and their fans' artists.
  const seedPages = await Promise.all(seeds.map((id) => browseArtist(id).catch(() => null as WebArtist | null)));
  await Promise.all(
    seedPages.map(async (a, i) => {
      if (!a) return (own[i] = []);
      let list = a.songs;
      if (a.songsMore) list = await browseTopSongs(a.songsMore.id, a.songsMore.params).catch(() => a.songs);
      if (!list.length) list = a.songs;
      // Several named artists: a few each per batch; one artist: more of theirs.
      const per = seeds.length === 1 ? (first ? 12 : 5) : first ? 8 : 3;
      own[i] = list.filter((s) => isRealSong(s) && !heard.has(s.videoId) && !(feel.upbeat && SLOW.test(s.title))).slice(0, per);
      own[i].forEach((s) => heard.add(s.videoId));
      if (first) {
        const fans = a.shelves.find((sh) => /fans|similar|also like/i.test(sh.title))?.items.filter((x) => x.kind === 'artist') ?? [];
        fans.forEach((f, j) => shared.set(f.id, (shared.get(f.id) ?? 0) + 1 + (10 - Math.min(j, 10)) / 100));
      }
    }),
  );
  seeds.forEach((id) => used.add(id));
  if (first) {
    // Artists that several named artists share go first, then the rest woven from each list.
    todo = [...shared.entries()].filter(([id]) => !used.has(id)).sort((a, b) => b[1] - a[1]).map(([id]) => id);
  }

  // Next artists from the queue: their top songs, and their own similar artists for later.
  const batch = todo.filter((id) => !used.has(id)).slice(0, seeds.length > 1 ? 12 : 10);
  const pages = await Promise.all(batch.map((id) => browseArtist(id).catch(() => null)));
  const nextTodo = todo.filter((id) => !batch.includes(id));
  const others: { s: WebSong; rank: number }[] = [];
  pages.forEach((page, i) => {
    if (!page) return;
    used.add(batch[i]);
    for (const sh of page.shelves) {
      if (!/fans|similar|also like/i.test(sh.title)) continue;
      for (const x of sh.items) if (x.kind === 'artist' && !used.has(x.id) && !nextTodo.includes(x.id)) nextTodo.push(x.id);
    }
    const sharedBonus = ((shared.get(batch[i]) ?? 1) - 1) * 3;
    page.songs
      .filter(isRealSong)
      .slice(0, 4)
      .forEach((s, j) => others.push({ s, rank: 10 - j * 1.5 + sharedBonus }));
  });

  // Taste and feel.
  const keys = others.map((x) => artistKey(x.s.artist));
  const profiles = await loadProfiles(keys).catch(() => new Map());
  queueArtists(others.map((x) => x.s.artist).filter((n) => !profiles.has(artistKey(n)))).catch(() => {});
  for (const x of others) {
    const prof = profiles.get(artistKey(x.s.artist));
    const feelFit = feel.wanted.length && prof?.tags.some((t: string) => feel.wanted.some((w) => t.includes(w))) ? 3 : 0;
    const pace = feel.upbeat && SLOW.test(x.s.title) ? -6 : feel.slow && SLOW.test(x.s.title) ? 2 : 0;
    x.rank += affinity(taste, x.s.artist) * 3 + tagFit(taste, prof) * 2 + feelFit + pace + Math.random() * 3 - skipPenalty(taste, x.s.artist) * 5;
  }
  others.sort((a, b) => b.rank - a.rank);

  // One version of each song; never the same artist twice in a row.
  const seen = new Set<string>();
  const songKey = (x: WebSong) => `${artistKey(x.artist)}|${simple(x.title.replace(/[([][^)\]]*[)\]]/g, '').split(' - ')[0])}`;
  const fresh = (x: WebSong) => {
    const k = songKey(x);
    if (seen.has(x.videoId) || seen.has(k)) return false;
    seen.add(x.videoId);
    seen.add(k);
    return true;
  };
  // Named artists' songs taken in turn (A, B, A, B…).
  const mine: WebSong[] = [];
  for (let r = 0; own.some((l) => l.length > r); r++) for (const l of own) if (l[r] && fresh(l[r])) mine.push(l[r]);
  const rest = others.map((x) => x.s).filter(fresh);
  const woven: WebSong[] = [];
  const pushSpread = (x: WebSong) => {
    woven.push(x);
  };
  // Start with a named artist's song, then about one of theirs in every three.
  if (mine.length && first) pushSpread(mine.shift()!);
  while (rest.length || mine.length) {
    for (let k = 0; k < 2 && rest.length; k++) {
      const last = woven[woven.length - 1]?.artist;
      const i = rest.findIndex((x) => x.artist !== last);
      pushSpread(rest.splice(i >= 0 ? i : 0, 1)[0]);
    }
    if (mine.length) pushSpread(mine.shift()!);
  }
  const names = seed?.artists.map((a) => a.name) ?? [];
  return {
    songs: woven,
    state: nextTodo.length || seeds.length ? { q, used: [...used].slice(-80), todo: nextTodo.slice(0, 40), seeds, heard: [...heard].slice(-60) } : null,
    picked: [names.length ? names.join(' + ') : q],
    liked: [...new Set(woven.map((s) => artistKey(s.artist)).filter((k) => (taste.own.get(k) ?? 0) > 0.15))].slice(0, 12),
  };
}
