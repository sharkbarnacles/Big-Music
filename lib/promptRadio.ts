// A radio from words ("niche underground chill thai"). A single song's radio
// drifts away from what you asked for, so this one is built from playlists
// people made for those words instead:
// 1. Split the words into an origin/language ("thai") and the feel ("chill",
//    "underground"), and search YouTube Music for playlists with several
//    combinations, including the language's own name for its music.
// 2. Score playlists by how many of your words their title has; when you
//    named an origin, a playlist must mention it (or be written in its script).
// 3. Pool their songs. For languages with their own script, songs written in
//    it go first; songs from playlists that mention the origin are trusted.
// 4. Spread artists out. More comes from the next playlists as you listen.
import { searchPlaylists, browseCollection, type WebSong } from './ytBrowse';
import { blendRadio, findArtistSeeds, findSimilarSeed, similarRadio, type ArtistLog } from './similarRadio';
import { db } from './db';
import { MOOD_TAGS, tagHits, tasteNeighbourhood } from './tasteNeighbourhood';
import { affinity, artistKey, languageFit, loadProfiles, loadTaste, queueArtists, songLanguage, tagFit, voiceFit, type Taste, skipPenalty } from './taste';

type Origin = { words: string[]; script?: RegExp; notScript?: RegExp; native?: string[] };
// Words people use for where music is from, and how to recognise it.
const ORIGINS: Origin[] = [
  { words: ['thai', 'thailand', 'tpop', 't-pop'], script: /[฀-๿]/, native: ['เพลงไทย', 'เพลงไทย ชิล'] },
  { words: ['korean', 'korea', 'kpop', 'k-pop', 'k-indie', 'khiphop', 'k-hiphop', 'krnb', 'k-rnb'], script: /[가-힯]/, native: ['한국 인디', '국내 음악'] },
  { words: ['japanese', 'japan', 'jpop', 'j-pop', 'j-rock', 'jrock', 'city pop', 'citypop', 'vocaloid', 'anime'], script: /[぀-ヿ]/, native: ['邦楽', 'シティポップ'] },
  { words: ['chinese', 'china', 'mandarin', 'cpop', 'c-pop', 'mandopop', 'taiwanese', 'taiwan'], script: /[一-鿿]/, notScript: /[\u3040-\u30FF\uAC00-\uD7AF]/, native: ['华语', '中文歌'] },
  { words: ['cantonese', 'cantopop', 'hong kong', 'hk'], script: /[一-鿿]/, notScript: /[\u3040-\u30FF\uAC00-\uD7AF]/, native: ['廣東歌'] },
  { words: ['vietnamese', 'vietnam', 'vpop', 'v-pop'], script: /[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i, native: ['nhạc việt', 'nhạc chill'] },
  { words: ['indonesian', 'indonesia', 'indo'], native: ['lagu indonesia', 'indie indonesia'] },
  { words: ['malaysian', 'malaysia', 'malay'], native: ['lagu melayu'] },
  { words: ['filipino', 'philippines', 'pinoy', 'opm', 'tagalog'], native: ['opm', 'tagalog songs'] },
  { words: ['indian', 'india', 'hindi', 'bollywood', 'desi'], script: /[ऀ-ॿ]/, native: ['hindi songs'] },
  { words: ['punjabi'], script: /[਀-੿]/ },
  { words: ['tamil', 'kollywood'], script: /[஀-௿]/ },
  { words: ['arabic', 'arab', 'egyptian', 'lebanese', 'khaleeji'], script: /[؀-ۿ]/, native: ['اغاني عربية'] },
  { words: ['persian', 'iranian', 'farsi'], script: /[؀-ۿ]/, native: ['آهنگ ایرانی'] },
  { words: ['turkish', 'turkey'], script: /[ğışçöüİ]/i, native: ['türkçe şarkılar'] },
  { words: ['russian', 'russia'], script: /[Ѐ-ӿ]/, native: ['русская музыка'] },
  { words: ['ukrainian', 'ukraine'], script: /[Ѐ-ӿ]/, native: ['українська музика'] },
  { words: ['greek', 'greece'], script: /[Ͱ-Ͽ]/, native: ['ελληνικά τραγούδια'] },
  { words: ['hebrew', 'israeli'], script: /[֐-׿]/ },
  { words: ['spanish', 'latin', 'latino', 'reggaeton', 'mexican', 'argentine', 'colombian', 'chilean'], native: ['música en español'] },
  { words: ['brazilian', 'brazil', 'portuguese', 'mpb', 'bossa nova'], native: ['música brasileira'] },
  { words: ['french', 'france', 'francophone'], native: ['chanson française'] },
  { words: ['german', 'germany', 'deutsch'], native: ['deutsche musik'] },
  { words: ['italian', 'italy'], native: ['musica italiana'] },
  { words: ['african', 'afrobeats', 'nigerian', 'ghanaian', 'amapiano', 'south african'], native: ['afrobeats'] },
];
// Moods weigh more than scene words ("niche", "underground"), and a playlist
// title counts as matching if it has any of the mood's usual words.
const MOODS: Record<string, string[]> = {
  chill: ['chill', 'chilled', 'relax', 'calm', 'mellow', 'soft', 'lofi', 'lo-fi', 'easy', 'ชิล', '잔잔', '칠', 'まったり', '放松', '轻松', '慵懒', '放鬆'],
  dark: ['dark', 'gloomy', 'bleak', 'melancholic', 'brooding', 'nihilist', '致郁', '暗黑', '黑暗', '頹', '颓'],
  sad: ['sad', 'heartbreak', 'broken', 'melancholy', 'cry', 'เศร้า', '이별', '슬픈', '伤感', '傷感', '悲伤'],
  happy: ['happy', 'feel good', 'upbeat', 'sunny', 'cheerful'],
  aggressive: ['aggressive', 'hard', 'heavy', 'metal', 'intense', 'angry', 'rage', 'hardcore'],
  energetic: ['energetic', 'hype', 'workout', 'gym', 'party', 'dance', 'upbeat'],
  romantic: ['romantic', 'love', 'รัก', '사랑'],
  dreamy: ['dreamy', 'dream', 'ethereal', 'hazy', 'floaty', 'ambient', '梦幻', '夢幻', '몽환', '夢', 'ฝัน', 'onírico', 'rêveur', 'мечтательн'],
  soft: ['soft', 'dainty', 'delicate', 'gentle', 'feminine', 'soft girl', 'soft feminine', 'pastel', 'cute', 'sweet', '温柔', '溫柔', '甜', '소프트', '잔잔한', 'ゆるふわ', 'かわいい', 'นุ่ม', 'suave', 'douce', 'нежн'],
  whimsical: ['whimsical', 'fairytale', 'fairy tale', 'fairy', 'magical', 'enchanted', 'storybook', 'quirky', 'playful', '童话', '童話', '동화', 'メルヘン', 'ファンタジー', 'mágico', 'féerique', 'сказочн'],
  night: ['night', 'late night', 'midnight', 'นอน'],
  rainy: ['rain', 'rainy', '비', '雨'],
  sleep: ['sleep', 'bedtime', 'lullaby'],
  focus: ['focus', 'study', 'concentration', 'work'],
  acoustic: ['acoustic', 'unplugged'],
};
const moodOf = (w: string) => Object.entries(MOODS).find(([k, syn]) => k === w || syn.includes(w))?.[0] ?? null;

// Styles: like moods, they must show up in a playlist's title (or a synonym,
// in English or the language itself), or the playlist drops far down.
const STYLES: Record<string, string[]> = {
  artsy: ['existential', 'philosophical', 'introspective', 'art rock', 'art pop', 'post-punk', 'indie', 'alternative', '独立', '獨立', '后摇', '後搖', '存在主义', '另类', '另類'],
  experimental: ['experimental', 'avant-garde', 'avant garde', 'avant', 'art rock', 'art pop', 'noise', 'post-rock', 'post rock', 'math rock', 'leftfield', 'abstract', '实验音乐', '實驗音樂', '实验摇滚', '實驗搖滾', '前卫摇滚', '前衛搖滾', '前卫', '前衛', '后摇', '後搖', '噪音', '실험음악', '実験音楽'],
  grunge: ['grunge', 'grungy', 'noise rock', 'garage rock', 'shoegaze', 'sludge', 'post-punk', 'post punk', '垃圾摇滚', '垃圾搖滾', '后朋克', '後龐克', '噪音', '그런지', 'グランジ'],
  indie: ['indie', 'independent', 'underground', 'alternative', 'alt', '独立', '獨立', '地下', '인디', 'インディー', 'อินดี้', 'นอกกระแส'],
  shoegaze: ['shoegaze', 'shoegazing', 'dream pop', 'dreampop', 'noise pop', '自赏', '自賞', '盯鞋', '슈게이징', '슈게이즈', 'シューゲイザー', 'シューゲイズ', 'ชูเกซ', 'шугейз'],
  psychedelic: ['psychedelic', 'psych', 'trippy', '迷幻', '사이키델릭'],
  folk: ['folk', 'acoustic', 'singer-songwriter', '民谣', '民謠', '포크'],
  electronic: ['electronic', 'electronica', 'synth', 'techno', 'house', 'idm', '电子', '電子', '일렉'],
  hiphop: ['hip hop', 'hip-hop', 'hiphop', 'rap', 'trap', 'drill', '说唱', '饶舌', '嘻哈', '힙합', 'ラップ'],
  rnb: ['r&b', 'rnb', 'neo soul', 'soul', '节奏布鲁斯'],
  jazz: ['jazz', 'jazzy', '爵士', '재즈'],
  rock: ['rock', 'band', 'alt rock', 'alternative rock', 'indie rock', 'garage rock', 'post-rock', 'art rock', 'prog', 'progressive rock', 'hard rock', 'j-rock', 'jrock', 'k-rock', '摇滚', '搖滾', '록', '밴드', 'ロック', 'バンド', 'ร็อก', 'roca', 'рок'],
  goth: ['goth', 'gothic', 'gothic rock', 'goth rock', 'darkwave', 'deathrock', 'coldwave', 'cold wave', 'ethereal wave', 'dark wave', 'witch house', 'gothic metal', '哥特', '哥德', '暗潮', '고딕', 'ゴシック', 'ゴス', 'โกธิค', 'gótico', 'gothique', 'готик', 'готи'],
  emo: ['emo', 'midwest emo', 'emo rock', 'emocore', 'post-hardcore', 'post hardcore', 'pop punk', 'pop-punk', '情绪硬核', '情緒搖滾', '이모', 'エモ', 'อีโม', 'эмо'],
  screamo: ['screamo', 'skramz', 'post-hardcore', 'post hardcore', 'hardcore', 'emoviolence', '스크리모', 'スクリーモ', 'скримо'],
  metal: ['metal', 'heavy metal', 'metalcore', 'melodic metalcore', 'deathcore', 'death metal', 'melodic death metal', 'melodeath', 'black metal', 'doom', 'sludge', 'djent', 'nu metal', 'nu-metal', 'progressive metal', 'symphonic metal', 'power metal', 'thrash', 'post-metal', '金属', '金屬', '死亡金属', '메탈', '메탈코어', 'メタル', 'メタルコア', 'デスメタル', 'เมทัล', 'метал'],
  visualkei: ['visual kei', 'visual-kei', 'vkei', 'v-kei', 'ヴィジュアル系', 'ビジュアル系', 'v系', '視覺系', '视觉系', '비주얼계', '비쥬얼'],
  industrial: ['industrial', 'ebm', 'industrial rock', 'industrial metal', 'aggrotech', 'noise industrial', '工业', '工業', '인더스트리얼', 'インダストリアル', 'индастриал'],
  cottagecore: ['cottagecore', 'cottage core', 'folk', 'indie folk', 'pastoral', 'acoustic', 'chamber pop', 'baroque pop', 'fairy', 'forest', '田园', '田園', '森系', '코티지코어', '森ガール', 'campestre', 'champêtre'],
  postpunk: ['post-punk', 'post punk', 'new wave', 'coldwave', 'gothic rock', '后朋克', '後龐克', '포스트펑크', 'ポストパンク', 'пост-панк', 'постпанк'],
  pop: ['pop'],
};
// Related styles to also search for: they fill the same corner when the exact word is rare.
const RELATED: Record<string, string[]> = {
  experimental: ['post-punk', 'post punk', 'shoegaze', 'noise', 'alternative', 'post-rock', 'art rock', 'indie', '另類', '另类', '独立', '獨立', '地下'],
  artsy: ['indie', 'art rock', 'post-rock', 'post-punk', 'alternative', '独立', '獨立', '另類'],
  grunge: ['indie rock', 'alternative rock', 'shoegaze', 'post-punk', 'noise', '另類', '地下'],
  shoegaze: ['dream pop', 'indie', 'noise pop', 'ethereal wave', 'slowcore'],
  goth: ['post-punk', 'darkwave', 'coldwave', 'industrial', 'shoegaze', 'deathrock'],
  emo: ['post-hardcore', 'screamo', 'pop punk', 'math rock', 'midwest emo'],
  screamo: ['emo', 'post-hardcore', 'hardcore', 'skramz'],
  metal: ['metalcore', 'post-hardcore', 'deathcore', 'heavy', 'hardcore'],
  visualkei: ['j-rock', 'jrock', 'gothic', 'ヴィジュアル系', 'ロック'],
  industrial: ['ebm', 'darkwave', 'aggrotech', 'goth'],
  cottagecore: ['indie folk', 'folk', 'chamber pop', 'dream pop', 'acoustic', 'whimsical'],
  postpunk: ['darkwave', 'coldwave', 'goth', 'shoegaze', 'new wave'],
  psychedelic: ['indie', 'psych rock'],
};
// Words that look like a style but aren't: 实验小学 = "experimental primary school".
const FALSE_STYLE = /实验(小学|中学|高中|班|学校|室|动画|電影|电影|技术)|實驗(小學|中學|班|室)|indie game|rock(et| band hero)/i;
const styleOf = (w: string) => Object.entries(STYLES).find(([k, syn]) => k === w || syn.includes(w))?.[0] ?? null;
// Old songs: pushed down unless you ask for them.
const OLD = /\b(classic|classics|oldies|old songs|golden|evergreen|throwback|retro|vintage|[5-9]0s|19[5-9]\d)\b|经典|經典|老歌|怀旧|懷舊|金曲|老情歌/i;
const WANTS_OLD = /\b(old|oldies|classic|retro|vintage|throwback|[5-9]0s|19[5-9]\d)\b|经典|老歌|怀旧/i;

// Words that say nothing about the music on their own.
const FILLER = new Set(['music', 'songs', 'song', 'playlist', 'mix', 'radio', 'some', 'the', 'and', 'of', 'a', 'an', 'with', 'for', 'like', 'that', 'is', 'vibes', 'vibe', 'type', 'kind']);

export type PromptState = { q: string; used: string[]; todo?: string[]; seed?: string; seeds?: string[]; heard?: string[] };
// `liked`: artists in this batch you already love (their keys), for mixing in your own songs.
export type PromptBatch = { songs: WebSong[]; state: PromptState | null; picked: string[]; liked: string[]; debug?: string[] };

function parse(q: string) {
  const lower = q.toLowerCase();
  const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const has = (w: string) => new RegExp(`(^|[^\\p{L}])${esc(w)}($|[^\\p{L}])`, 'u').test(lower);
  const origin = ORIGINS.find((o) => o.words.some(has)) ?? null;
  const originWord = origin?.words.find(has) ?? null;
  // Whole phrases first ("visual kei", "melodic metalcore", "soft feminine"),
  // in English or the language itself; the words they used are taken out.
  let rest = ` ${lower} `;
  const take = (table: Record<string, string[]>) => {
    const out: string[] = [];
    for (const [key, syn] of Object.entries(table)) {
      const hit = [key, ...syn].sort((a, b) => b.length - a.length).find((w) => (/^[\p{Script=Latin}\d\s&'-]+$/u.test(w) ? new RegExp(`(^|[^\\p{L}])${esc(w)}($|[^\\p{L}])`, 'u').test(rest) : rest.includes(w)));
      if (hit) {
        out.push(key);
        rest = rest.replace(hit, ' ');
      }
    }
    return out;
  };
  const moods = take(MOODS);
  const styles = take(STYLES).filter((st) => !moods.includes(st));
  const feel = lower.split(/[^\p{L}\p{N}-]+/u).filter((w) => w && !FILLER.has(w) && !(origin?.words.includes(w)));
  const scene = rest
    .split(/[^\p{L}\p{N}-]+/u)
    .filter((w) => w && !FILLER.has(w) && !(origin?.words.includes(w)));
  return { origin, originWord, feel, moods, styles, scene, wantsOld: WANTS_OLD.test(lower) };
}

const norm = (t: string) => t.toLowerCase().normalize('NFKC');

// "My taste", "my music", "something for me", "my vibe": a radio from your
// own corner of music, no playlist search at all.
const TASTE_ME = /\b(my|mine)\b[^.!?]{0,30}\b(taste|music|vibes?|style|faves?|favou?rites?|type|songs|sound)\b|\bfor me\b|\b(i|i'd|i would|i'll) (like|love|enjoy)\b/i;

// Not a song by an artist: hour-long mixes, "lofi beats" compilations, and
// the AI music channels that flood these searches.
const NOT_A_SONG = /動態歌詞|动态歌词|拼音歌詞|高音質|lyrics? video|\blyrics?\b|\bcover\b|翻唱|抖音|tiktok|\b8d\b|nightcore|sped up|slowed|\b(mix|mixtape|playlist|compilation|nonstop|non-stop|1 ?hour|2 ?hours|\d+ ?hrs?|hours? of|full album|beats to|lofi beats|lo-fi beats|study music|sleep music|relaxing music|background music|type beat|bgm)\b|🎧|🎶|🎵|☕|🌙|✨|🌧/i;
export function isRealSong(s: WebSong): boolean {
  if (s.durationMs && (s.durationMs > 12 * 60_000 || s.durationMs < 60_000)) return false;
  if (NOT_A_SONG.test(s.title)) return false;
  return true;
}
// A playlist mostly by one name is a channel's own catalogue, not a playlist someone curated.
function curated(songs: WebSong[]): boolean {
  if (songs.length < 8) return songs.length > 0;
  const counts = new Map<string, number>();
  for (const s of songs) {
    const k = norm(s.artist.split(/,|&/)[0].trim());
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const top = Math.max(...counts.values());
  return top / songs.length < 0.4 && counts.size >= Math.min(8, songs.length / 3);
}

// A word that describes music rather than naming an artist.
const VOCAB = new Set([...FILLER, 'niche', 'underground', 'new', 'old', 'best', 'top', 'hits', 'good', 'some', 'more', 'feel', 'mood', 'night', 'day']);
function isVocab(w: string): boolean {
  return VOCAB.has(w) || !!moodOf(w) || !!styleOf(w) || ORIGINS.some((o) => o.words.includes(w)) || Object.values(STYLES).some((l) => l.includes(w));
}
// The feel words of an artist blend → genre tags to lift, and whether to push slow songs down.
const UPBEAT = /\b(upbeat|up-beat|happy|energetic|energy|dance|danceable|groovy|groove|funky|fun|bouncy|lively|hype|party|fast|bright|sunny|cheerful)\b/i;
const SLOWISH = /\b(slow|chill|calm|mellow|sad|soft|sleepy|quiet|ballads?)\b/i;
function blendFeel(extra: string, whole?: string) {
  // On continuations only the prompt is kept: take the feel words from it again.
  const text = whole ?? extra;
  const { moods, styles } = parse(text);
  const latin = (w: string) => /^[a-z0-9 &'/-]+$/.test(w);
  const wanted = [...new Set([...moods.flatMap((m) => MOOD_TAGS[m] ?? []), ...styles.flatMap((st) => [st, ...(STYLES[st] ?? [])].filter(latin))])];
  if (UPBEAT.test(text)) wanted.push('funk', 'disco', 'indie pop', 'city pop', 'dance', 'synth-pop', 'garage rock');
  return { wanted, upbeat: UPBEAT.test(text), slow: !UPBEAT.test(text) && SLOWISH.test(text) };
}

export async function promptRadio(q: string, state: PromptState | null): Promise<PromptBatch> {
  // "Similar to <artist>" / "like <artist>": a radio of artists like that one.
  if (state?.seeds) return blendRadio(q, state, null, blendFeel(q, state.q));
  if (state?.todo || state?.seed) return similarRadio(q, state);
  if (!state) {
    const seed = await findSimilarSeed(q);
    if (seed) return similarRadio(q, null, seed);
    // Named artists ("hyukoh + sultan of the disco with an upbeat feel"): their songs + artists like them.
    const log: ArtistLog = [];
    let failed = '';
    const artists = TASTE_ME.test(q)
      ? null
      : await findArtistSeeds(q, isVocab, log).catch((e) => {
          failed = String(e);
          return null;
        });
    // Diary: which way the words went (select * from client_events where kind='radio' order by at desc).
    await Promise.resolve(
      db()
        .from('client_events')
        .insert({ kind: 'radio', message: artists ? `artist blend: ${artists.artists.map((a) => a.name).join(' + ')}` : 'word radio (no artists found)', detail: { q, log, extra: artists?.extra ?? null, failed: failed || null } }),
    ).catch(() => {});
    if (artists) return blendRadio(q, null, artists, blendFeel(artists.extra));
  }
  const { origin, originWord, feel, moods, styles, scene, wantsOld } = parse(q);
  const used = new Set(state?.used ?? []);
  const tasteMe = TASTE_ME.test(q);
  // Genre tags that fit the words: moods → their usual genres, styles → themselves and neighbours.
  const latin = (w: string) => /^[a-z0-9 &'/-]+$/.test(w);
  const wanted = [
    ...new Set([
      ...moods.flatMap((m) => MOOD_TAGS[m] ?? []),
      ...styles.flatMap((st) => [st, ...(STYLES[st] ?? []), ...(RELATED[st] ?? [])].filter(latin)),
    ]),
  ];
  const script = origin?.script;
  const o = originWord ?? '';

  // Searches: the words as typed, then origin + each feel word, then the native name.
  const queries = [q];
  if (o) {
    // Styles and moods first: they decide what the radio sounds like.
    for (const st of styles.slice(0, 2)) queries.push(`${o} ${st}`, `${st} ${o} music`);
    for (const rel of styles.flatMap((st) => RELATED[st] ?? []).slice(0, 2)) queries.push(`${o} ${rel}`);
    for (const m of moods.slice(0, 2)) queries.push(`${o} ${m}`, `${m} ${o} songs`);
    // The same in the language itself ("华语 实验"), when there's a word for it.
    for (const k of [...styles, ...moods].slice(0, 2)) {
      const local = (STYLES[k] ?? MOODS[k] ?? []).find((w) => script?.test(w));
      if (local) queries.push(`${origin?.native?.[0] ?? ''} ${local}`.trim());
    }
    queries.push(`${o} ${feel.join(' ')}`.trim());
    for (const f of scene.slice(0, 2)) queries.push(`${o} ${f}`);
    if (!styles.length && !moods.length) for (const n of origin?.native ?? []) queries.push(n);
  } else if (feel.length > 1) {
    queries.push(feel.slice(0, 2).join(' '));
  }
  const unique = tasteMe ? [] : [...new Set(queries.map((x) => x.trim()).filter(Boolean))].slice(0, 11);
  const empty: Taste = { own: new Map(), similar: new Map(), tags: new Map(), voice: {}, skips: new Map(), languages: { main: ['english'], branch: [] } };
  const inScriptOf = (x: WebSong) => {
    const t = `${x.title} ${x.artist}`;
    return origin?.script ? origin.script.test(t) && !origin.notScript?.test(t) : false;
  };
  // Your corner of music in this mood (lib/tasteNeighbourhood.ts), searched
  // alongside the playlists. With a language that has its own script only
  // songs in it are kept; for other languages there's no way to tell, so
  // only the playlists are used.
  const useMine = tasteMe || ((moods.length > 0 || styles.length > 0) && (!origin || Boolean(origin.script)));
  const taste = await loadTaste().catch(() => empty);
  const [found, nb] = await Promise.all([
    Promise.all(unique.map((x) => searchPlaylists(x).catch(() => []))).then((r) => r.flat()),
    useMine
      ? tasteNeighbourhood({ taste, wanted: tasteMe && !moods.length && !styles.length ? [] : wanted, used, keep: origin?.script ? inScriptOf : undefined }).catch(() => null)
      : Promise.resolve(null),
  ]);
  for (const v of nb?.seeds ?? []) used.add(`v:${v}`);

  // Score each playlist by its title.
  const mentionsOrigin = (title: string) => {
    const t = norm(title);
    return Boolean(origin && (origin.words.some((w) => t.includes(w)) || origin.script?.test(title) || origin.native?.some((n) => t.includes(norm(n)))));
  };
  const scored = new Map<string, { id: string; title: string; score: number; origin: boolean }>();
  for (const p of found) {
    if (!p.id.startsWith('VL') || used.has(p.id) || scored.has(p.id)) continue;
    const t = norm(p.title);
    const hasOrigin = mentionsOrigin(p.title);
    if (origin && !hasOrigin) continue; // you asked for an origin: the playlist must be about it
    let score = hasOrigin ? 5 : 0;
    if (NOT_A_SONG.test(p.title.replace(/\b(mix|playlist|mixtape)\b/gi, '')) || /🎧|☕|🌙/.test(p.title)) score -= 6;
    const moodHits = moods.filter((m) => MOODS[m].some((w) => t.includes(norm(w)))).length;
    const styleHits = FALSE_STYLE.test(p.title) ? 0 : styles.filter((st) => STYLES[st].some((w) => t.includes(norm(w)))).length;
    const sceneHits = scene.filter((w) => t.includes(w)).length;
    const relatedHits = new Set(styles.flatMap((st) => RELATED[st] ?? []).filter((w) => t.includes(norm(w)))).size;
    score += Math.min(relatedHits, 3) * 3;
    score += moodHits * 6 + styleHits * 7 + sceneHits * 3;
    // Moods and styles you asked for that the title doesn't have count against it.
    // Two or more close styles in the title (post-punk, shoegaze, alternative…) count as a match.
    const styleMet = Math.min(styles.length, styleHits + (relatedHits >= 2 ? 1 : 0));
    score -= (moods.length - moodHits) * 4 + (styles.length - styleMet) * 5;
    // You described the sound but the title matches none of it: almost certainly off.
    if (feel.length && !moodHits && !styleHits && !sceneHits && !relatedHits) score -= 6;
    // Classics and oldies only when you ask for them.
    if (!wantsOld && OLD.test(p.title)) score -= 7;
    if (/\bktv\b|卡拉ok|karaoke/i.test(p.title)) score -= 6;
    // A title that's just "playlist" / "test" with a word in front isn't a curated playlist.
    if (/播放列表|歌单测试|\btest\b|测试|未命名|untitled|new playlist|my playlist/i.test(p.title)) score -= 9;
    // Asked for no origin: a playlist about a particular country is off-topic.
    // No language named: a mix is fine, so a country playlist only loses a little.
    if (!origin && ORIGINS.some((x) => x.words.some((w) => new RegExp(`\\b${w}\\b`).test(t)))) score -= 1;
    if (/\b(mix|radio)\b/.test(t)) score -= 0.5;
    scored.set(p.id, { id: p.id, title: p.title, score, origin: hasOrigin });
  }
  // Look at a few more than needed: some turn out not to be what they say.
  const ranked = [...scored.values()].sort((a, b) => b.score - a.score);
  const candidates = ranked.slice(0, 8);
  const debug = process.env.PROMPT_DEBUG
    ? [`queries: ${unique.join(' | ')}`, `your artists: ${(nb?.artists ?? []).join(', ')} (tags: ${wanted.slice(0, 12).join(', ')})`, ...ranked.slice(0, 14).map((c) => `${c.score.toFixed(1)}  ${c.title}`)]
    : undefined;
  if (!candidates.length && !nb?.songs.length) return { songs: [], state: null, picked: [], liked: [] };

  const lists = await Promise.all(candidates.map((p) => browseCollection(p.id, 120).catch(() => null)));
  // In the language's script (and, for Chinese, not Japanese or Korean, which share characters).
  const inScript = (x: WebSong) => {
    const t = `${x.title} ${x.artist}`;
    return origin?.script ? origin.script.test(t) && !origin.notScript?.test(t) : false;
  };
  const usedNow = candidates.filter((_, i) => lists[i]).map((c) => c.id);
  // Genres of the artists in these playlists, to check each playlist really
  // sounds like the words (and like you), not just has them in its title.
  const listProfiles = await loadProfiles(
    lists.flatMap((l) => (l?.songs ?? []).slice(0, 40).map((x) => artistKey(x.artist))),
  ).catch(() => new Map());
  // Each playlist: does it fit the words (title score), is it really in the
  // language you asked for, and how close is it to your taste?
  const valid = lists
    .map((list, i) => {
      if (!list) return null;
      list.songs = list.songs.filter(isRealSong);
      if (!list.songs.length || !curated(list.songs)) return null;
      const share = origin?.script ? list.songs.filter(inScript).length / list.songs.length : 1;
      if (origin?.script && share < 0.3) return null;
      const sample = list.songs.slice(0, 60);
      const fit = sample.reduce((sum, x) => sum + affinity(taste, x.artist), 0) / sample.length;
      let score = candidates[i].score + fit * 12;
      // How much of it is near your taste (artists you like or ones like them,
      // or genres you play), and how much sounds like the mood/style asked
      // for (by the artists' genres, where known).
      const profs = sample.slice(0, 40).map((x) => listProfiles.get(artistKey(x.artist)));
      const near = sample.slice(0, 40).filter((x, j) => affinity(taste, x.artist) > 0 || tagFit(taste, profs[j]) >= 0.2).length / Math.min(40, sample.length);
      const known = profs.filter((p) => p?.tags.length);
      const moodShare = known.length ? known.filter((p) => tagHits(p!.tags, wanted) > 0).length / known.length : 1;
      // Nothing in it is anywhere near you: someone else's world (owner:
      // "dreamy rainy night" brought 2000s R&B). Not applied to a language
      // you asked for, where your library may simply not reach.
      if (!origin && taste.own.size && near < 0.08) return null;
      // Its artists' genres don't match the mood/style at all (a "rainy day
      // metal" playlist for "rainy day").
      if (wanted.length && known.length >= 5 && moodShare < 0.15) score -= 10;
      score += near * 6;
      return { list, share, title: candidates[i].title, score };
    })
    .filter((x): x is NonNullable<typeof x> => x !== null);
  // You described a sound: real playlists for a niche style share artists with
  // each other; one that shares none with the others is probably an impostor
  // (e.g. mainstream pop under an "experimental" title).
  if ((styles.length || moods.length) && valid.length >= 3) {
    const sets = valid.map((v) => new Set(v.list.songs.map((x) => artistKey(x.artist))));
    valid.forEach((v, i) => {
      let shared = 0;
      for (const k of sets[i]) if (sets.some((other, j) => j !== i && other.has(k))) shared++;
      v.score += Math.min(shared, 6) * 1.5 - (shared === 0 ? 8 : 0);
    });
  }
  const rated = valid.sort((a, b) => b.score - a.score).slice(0, 3);
  const picked = rated.map((r) => r.title);
  // Profiles of the artists in these playlists (genres, tags, vocals), from the tagging job.
  const names = [...rated.flatMap((r) => r.list.songs.map((x) => x.artist)), ...(nb?.songs ?? []).map((x) => x.artist)];
  const profiles = await loadProfiles(names.map(artistKey)).catch(() => new Map());
  // Artists the hub doesn't know yet get tagged later, so the next radios fit better.
  queueArtists(names.filter((n) => !profiles.has(artistKey(n)))).catch(() => {});
  const pool: { s: WebSong; rank: number }[] = [];
  for (const r of rated) {
    for (const x of r.list.songs) {
      const mine = inScript(x);
      // Only an almost entirely in-language playlist keeps Latin-named songs
      // (many artists use Latin names); otherwise just the songs in that script.
      if (origin?.script && !mine && r.share < 0.85) continue;
      // Your taste lifts artists you love (and ones like them) towards the front.
      // Official releases first; anyone's uploads last.
      const official = x.release === 'song' ? 2 : x.release === 'video' ? 1 : x.release === 'upload' ? -3 : 0;
      // Asked for a language with its own script: your taste only lifts songs in it
      // (so a favourite from elsewhere doesn't slip into a Thai radio).
      let lift = (origin?.script && !mine ? 0 : affinity(taste, x.artist) * 5) - skipPenalty(taste, x.artist) * 6;
      // Deeper taste: how well the artist's genres/tags fit yours, and your vocal
      // preference for this language (a gentle lift, never a filter).
      const prof = profiles.get(artistKey(x.artist));
      // Artists tagged with the style you asked for (MusicBrainz: "experimental", "post-rock"…).
      const styleTag = prof && styles.some((st) => [...STYLES[st], ...(RELATED[st] ?? [])].some((w) => prof.tags.some((t: string) => t.includes(w)))) ? 3 : 0;
      // You asked for a style: your favourites only get lifted if they're known to fit it
      // (a K-pop favourite shouldn't lead a metalcore radio). Untagged artists keep a little.
      if (styles.length && !styleTag) lift *= prof?.tags.length ? 0 : 0.3;
      const deep = tagFit(taste, prof) * 4 + styleTag + voiceFit(taste, songLanguage(`${x.title} ${x.artist}`, prof), prof) * 2.5;
      // Taste gate: an artist far from anything you play (known genres that
      // don't fit, no link to artists you like) sinks; unknown ones a little.
      const near = affinity(taste, x.artist);
      const moodOk = prof?.tags.length ? tagHits(prof.tags, wanted) > 0 : false;
      const far = prof?.tags.length ? tagFit(taste, prof) < 0.12 && near < 0.1 && !moodOk : near === 0;
      // With enough songs from your own corner, playlist songs by artists far
      // from you (or unknown and unrelated to anyone you like) are left out.
      if (far && (nb?.songs.length ?? 0) >= 25 && !origin) continue;
      const gate = far ? (prof?.tags.length ? -6 : -3) : 0;
      pool.push({ s: x, rank: r.score + official + (mine ? 2 : 0) + lift + deep + gate + Math.random() * 3 });
    }
  }

  // Your corner of music in this mood (radios from your own artists that fit
  // the words): ranked by how well each artist fits the mood and your taste.
  const poolB: { s: WebSong; rank: number }[] = [];
  const base = rated[0]?.score ?? 10;
  for (const x of nb?.songs ?? []) {
    if (!isRealSong(x)) continue;
    const prof = profiles.get(artistKey(x.artist));
    const moodFit = prof ? Math.min(tagHits(prof.tags, wanted), 3) : 0;
    // You asked for a mood or style and this artist's genres are known but fit none of it.
    const off = wanted.length && prof?.tags.length && moodFit === 0 ? -5 : 0;
    const lang = songLanguage(`${x.title} ${x.artist}`, prof);
    poolB.push({
      s: x,
      rank:
        base +
        tagFit(taste, prof) * 4 +
        affinity(taste, x.artist) * 3 +
        moodFit * 2 +
        off +
        (origin ? 0 : languageFit(taste, lang) * 3) +
        voiceFit(taste, lang, prof) * 2 -
        skipPenalty(taste, x.artist) * 6 +
        Math.random() * 3,
    });
  }
  // Best first within each source, then woven: about three songs from your
  // corner for every two from the playlists.
  pool.sort((a, b) => b.rank - a.rank);
  poolB.sort((a, b) => b.rank - a.rank);
  const merged: { s: WebSong; rank: number }[] = [];
  for (let i = 0, a = 0, b = 0; a < pool.length || b < poolB.length; i++) {
    const wantB = [1, 0, 1, 0, 1][i % 5] === 1;
    if ((wantB && b < poolB.length) || a >= pool.length) merged.push(poolB[b++]);
    else merged.push(pool[a++]);
  }
  // No repeats, no artist twice in a row, at most 3 per artist per batch.
  const seen = new Set<string>();
  const perArtist = new Map<string, number>();
  const ordered: WebSong[] = [];
  for (const { s } of merged) {
    const key = `${norm(s.artist)}|${norm(s.title)}`;
    if (seen.has(s.videoId) || seen.has(key)) continue;
    const a = norm(s.artist.split(/,|&| x | feat/i)[0].trim());
    if ((perArtist.get(a) ?? 0) >= 3) continue;
    seen.add(s.videoId);
    seen.add(key);
    perArtist.set(a, (perArtist.get(a) ?? 0) + 1);
    ordered.push(s);
  }
  // Light shuffle within the ranking, keeping the same artist apart.
  const out: WebSong[] = [];
  const rest = ordered.slice();
  while (rest.length) {
    const window = rest.slice(0, 6);
    const last = out[out.length - 1]?.artist;
    const pick = window.findIndex((s) => s.artist !== last && Math.random() < 0.6);
    const i = pick >= 0 ? pick : window.findIndex((s) => s.artist !== last);
    out.push(rest.splice(i >= 0 ? i : 0, 1)[0]);
  }
  return {
    songs: out.slice(0, 80),
    state: { q, used: [...used, ...usedNow] },
    picked,
    debug,
    liked: [...new Set(out.map((x) => artistKey(x.artist)).filter((k) => (taste.own.get(k) ?? 0) > 0.15))].slice(0, 12),
  };
}

export const encodeState = (s: PromptState) => 'p:' + Buffer.from(JSON.stringify(s)).toString('base64url');
export function decodeState(token: string): PromptState | null {
  if (!token.startsWith('p:')) return null;
  try {
    const s = JSON.parse(Buffer.from(token.slice(2), 'base64url').toString('utf8'));
    if (typeof s?.q !== 'string' || !Array.isArray(s.used)) return null;
    return {
      q: s.q.slice(0, 150),
      used: s.used.slice(0, 80).map(String),
      ...(Array.isArray(s.todo) ? { todo: s.todo.slice(0, 40).map(String) } : {}),
      ...(typeof s.seed === 'string' ? { seed: s.seed } : {}),
      ...(Array.isArray(s.seeds) ? { seeds: s.seeds.slice(0, 4).map(String) } : {}),
      ...(Array.isArray(s.heard) ? { heard: s.heard.slice(0, 60).map(String) } : {}),
    };
  } catch {
    return null;
  }
}
