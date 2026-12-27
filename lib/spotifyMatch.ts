// Finds Spotify versions of songs that only came from YouTube (YouTube
// playlists, discoveries, radio songs), so Spotify mode can hand Spotify a
// whole line-up and keep playing with the phone locked. Each song is looked
// up once and remembered in `spotify_matches`: first in your own library
// (songs you imported from Spotify, no Spotify call at all), then with
// Spotify search.
//
// v2 (2026-12-27, owner: a K-pop playlist played only YouTube versions though
// Spotify has the songs): YouTube titles are often bilingual ("화장을 하고
// Graze", "두 개의 달이 뜨는 밤 Two Moons") while Spotify names the same song
// "Graze" or "Believe (믿어요)", so v1 saved them as "not on Spotify" forever.
// Titles are now compared by their parts (each script, bracket contents), and
// "not on Spotify" answers from before v2 are looked up again.
import { db } from './db';
import { spotifyFetch } from './spotifyPlayer';
import { splitTitle } from './titles';

export type MatchAsk = { key: string; title: string; artist: string };

// "Not on Spotify" answers saved before this moment came from the old,
// stricter comparison and are looked up again.
const RECHECK_NULLS_BEFORE = Date.parse('2026-12-27T05:00:00Z');

// Lower case, accents and brackets dropped, letters and digits only (any script).
function simple(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[([{【「].*?[)\]}】」]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, '');
}
const letters = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');

const firstArtist = (a: string) =>
  a.split(/\s*(?:,|&|\bx\b|\bfeat\.?|\bft\.?|\band\b|·|\/|\()\s*/i)[0]?.trim() || a;
// YouTube channels are often "Artist - Topic" or "ArtistVEVO".
const cleanArtist = (a: string) => a.replace(/\s*-\s*topic$/i, '').replace(/vevo$/i, '').trim();

export function matchKey(title: string, artist: string): string {
  return `${simple(firstArtist(cleanArtist(artist)))}|${simple(splitTitle(title).title)}`;
}

// The title without YouTube upload noise: "BIGBANG(GD&T.O.P) - 쩔어(ZUTTER) M/V"
// → "쩔어(ZUTTER)"; "Song MV" → "Song".
function tidyTitle(title: string, artist: string): string {
  let t = splitTitle(title).title;
  const dash = t.match(/^(.+?)\s+[-–]\s+(.+)$/);
  if (dash) {
    const left = letters(dash[1]);
    const a = letters(firstArtist(cleanArtist(artist)));
    if (a && (left.startsWith(a) || a.startsWith(left))) t = dash[2];
  }
  t = t
    .replace(/\s+(?:official\s+)?(?:m\/v|mv|music\s+video|audio|lyrics?|teaser|performance\s+video)\s*$/i, '')
    .trim();
  return t || title;
}

const LATIN = /[a-z0-9]/i;
const NON_LATIN = /[^\p{Script=Latin}\p{N}\s\p{P}\p{S}]/u;

// Every way the song's name can be read: the whole name (brackets dropped),
// what's inside the brackets, and, for bilingual names, each script's part.
// "내가 제일 잘 나가 (I Am The Best)" → 내가제일잘나가, iamthebest.
// "화장을 하고 Graze" → 화장을하고graze, 화장을하고, graze.
function titleForms(raw: string): Set<string> {
  const forms = new Set<string>();
  const add = (s: string) => {
    const f = letters(s);
    // Very short pieces ("y", one syllable) would match too much.
    const short = NON_LATIN.test(f) ? f.length < 2 : f.length < 3;
    if (f && !short) forms.add(f);
  };
  const whole = simple(raw);
  if (whole) forms.add(whole);
  const bare = raw.replace(/[([{【「].*?[)\]}】」]/g, ' ');
  for (const m of raw.matchAll(/[([{【「](.*?)[)\]}】」]/g)) add(m[1]);
  for (const piece of [bare, ...[...raw.matchAll(/[([{【「](.*?)[)\]}】」]/g)].map((m) => m[1])]) {
    if (!LATIN.test(piece) || !NON_LATIN.test(piece)) continue;
    // Split into runs of Latin-ish and other-script words.
    const words = piece.split(/[\s·/]+/).filter(Boolean);
    const latin = words.filter((w) => !NON_LATIN.test(w)).join(' ');
    const other = words.filter((w) => NON_LATIN.test(w)).join(' ');
    add(latin);
    add(other);
  }
  return forms;
}

function titleFits(ourTitle: string, theirName: string): boolean {
  // Spotify adds versions after a dash: "Song - Remastered 2011", "Song - Korean Ver.".
  const theirs = new Set([...titleForms(theirName), ...titleForms(theirName.replace(/\s+-\s+.*$/, ''))]);
  for (const a of titleForms(ourTitle)) if (theirs.has(a)) return true;
  // Whole names may also differ by a short tail ("Machine" vs "Machine!"),
  // but not by a word ("Love" is not "Love Shot").
  const a = simple(ourTitle);
  const b = simple(theirName);
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  return Boolean(s.length >= 4 && l.startsWith(s) && s.length / l.length >= 0.75);
}

function artistFits(names: string[], artist: string): boolean {
  const a = simple(firstArtist(cleanArtist(artist)));
  const whole = simple(cleanArtist(artist));
  return names.some((n) => {
    const s = simple(n);
    return Boolean(s && a && (s === a || s.includes(a) || a.includes(s) || (whole && whole.includes(s))));
  });
}

function fits(name: string, artists: string[], title: string, artist: string): boolean {
  return titleFits(tidyTitle(title, artist), name) && artistFits(artists, artist);
}

// Names to search Spotify with: the tidy title first, then its separate parts.
function searchTitles(title: string, artist: string): string[] {
  const t = tidyTitle(title, artist);
  const out = [t.replace(/[([{【「].*?[)\]}】」]/g, ' ').replace(/\s+/g, ' ').trim()];
  for (const m of t.matchAll(/[([{【「](.*?)[)\]}】」]/g)) out.push(m[1].trim());
  const words = out[0].split(/\s+/).filter(Boolean);
  if (words.some((w) => NON_LATIN.test(w)) && words.some((w) => !NON_LATIN.test(w) && LATIN.test(w))) {
    out.push(words.filter((w) => !NON_LATIN.test(w)).join(' '));
    out.push(words.filter((w) => NON_LATIN.test(w)).join(' '));
  }
  return [...new Set(out.filter((s) => s.length >= 2))].slice(0, 3);
}

async function search(title: string, artist: string): Promise<string | null | 'busy'> {
  const a = firstArtist(cleanArtist(artist));
  const titles = searchTitles(title, artist);
  const queries = [...titles.map((t) => `track:${t} artist:${a}`), `${titles[0]} ${a}`];
  for (const q of queries) {
    const res = await spotifyFetch(`/search?type=track&limit=10&q=${encodeURIComponent(q)}`);
    if (res.status === 429) return 'busy';
    if (!res.ok) return null;
    const body = await res.json().catch(() => ({}));
    const hit = (body.tracks?.items ?? []).find(
      (it: any) => it?.id && fits(it.name ?? '', (it.artists ?? []).map((x: any) => x?.name ?? ''), title, artist),
    );
    if (hit) return hit.id as string;
    await new Promise((ok) => setTimeout(ok, 150));
  }
  return null;
}

// Your own Spotify songs by these artists (imported from Spotify), to match
// YouTube copies of songs you already have without asking Spotify.
async function fromLibrary(asks: MatchAsk[]): Promise<Map<MatchAsk, string>> {
  const found = new Map<MatchAsk, string>();
  const byArtist = new Map<string, MatchAsk[]>();
  for (const a of asks) {
    const name = firstArtist(cleanArtist(a.artist));
    if (name.length < 2) continue;
    byArtist.set(name, [...(byArtist.get(name) ?? []), a]);
  }
  for (const [name, group] of [...byArtist].slice(0, 15)) {
    const pattern = `${name.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const { data } = await db()
      .from('tracks')
      .select('title, artist, track_sources!inner(service, external_id)')
      .eq('track_sources.service', 'spotify')
      .ilike('artist', pattern)
      .limit(1000);
    for (const a of group) {
      const hit = (data ?? []).find((r: any) => fits(r.title ?? '', [r.artist ?? ''], a.title, a.artist));
      const id = (hit as any)?.track_sources?.[0]?.external_id;
      if (id) found.set(a, id);
    }
  }
  return found;
}

// Returns { key: spotifyId | null } for each song asked about (a song still
// unknown after `budget` searches is left out, to be asked again later).
export async function matchSongs(asks: MatchAsk[], budget = 12): Promise<Record<string, string | null>> {
  const out: Record<string, string | null> = {};
  const byMk = new Map<string, MatchAsk[]>();
  for (const a of asks.slice(0, 60)) {
    const mk = matchKey(a.title, a.artist);
    if (!mk.includes('|') || mk.endsWith('|')) {
      out[a.key] = null;
      continue;
    }
    byMk.set(mk, [...(byMk.get(mk) ?? []), a]);
  }
  const keys = [...byMk.keys()];
  if (!keys.length) return out;
  const { data } = await db().from('spotify_matches').select('match_key, spotify_id, checked_at').in('match_key', keys);
  const known = new Map<string, string | null>();
  for (const r of (data ?? []) as any[]) {
    const stale = r.spotify_id == null && Date.parse(r.checked_at) < RECHECK_NULLS_BEFORE;
    if (!stale) known.set(r.match_key, r.spotify_id);
  }
  const fresh: { match_key: string; spotify_id: string | null; checked_at: string }[] = [];
  const now = new Date().toISOString();

  // Your library first: free and instant.
  const unknown = keys.filter((mk) => !known.has(mk));
  if (unknown.length) {
    const lib = await fromLibrary(unknown.map((mk) => byMk.get(mk)![0])).catch(() => new Map<MatchAsk, string>());
    for (const mk of unknown) {
      const id = lib.get(byMk.get(mk)![0]);
      if (id) {
        known.set(mk, id);
        fresh.push({ match_key: mk, spotify_id: id, checked_at: now });
      }
    }
  }

  let left = budget;
  for (const mk of keys) {
    let id: string | null | undefined = known.get(mk);
    if (id === undefined) {
      if (left-- <= 0) continue;
      const a = byMk.get(mk)![0];
      const r = await search(a.title, a.artist);
      if (r === 'busy') break; // Spotify wants a pause: stop looking for now
      id = r;
      fresh.push({ match_key: mk, spotify_id: id, checked_at: now });
      await new Promise((ok) => setTimeout(ok, 250));
    }
    for (const a of byMk.get(mk)!) out[a.key] = id;
  }
  if (fresh.length) await db().from('spotify_matches').upsert(fresh, { onConflict: 'match_key' });
  return out;
}

// For tests (scripts/try_match.mts).
export const _test = { titleForms, tidyTitle, fits, searchTitles };
