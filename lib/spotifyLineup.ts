// Working out how to change what Spotify plays next WITHOUT restarting the
// current song. Spotify only lets us add to the end of its own queue (which
// plays before the rest of the list it was started with); nothing can be
// removed or moved. So a song already queued that now sits in the wrong place
// is marked "dropped" (the player skips it when it comes up) and added again
// in the right place if it's still wanted.

export type Run = {
  ids: string[]; // everything Spotify will play, in its order, from the start of the run
  idx: number[]; // the hub queue position of each (-1 = dropped)
  sent: number;
  topping?: boolean;
  list?: boolean;
  qd?: boolean[]; // qd[k]: song k went into Spotify's own queue
  drop?: boolean[]; // drop[k]: still in Spotify's queue, but to be skipped
};

/** Songs in Spotify's own queue it hasn't reached yet, dropped ones included. */
export function queuedAhead(run: Run, pos: number): number {
  let n = 0;
  for (let k = pos + 1; k < run.ids.length; k++) if (run.qd?.[k]) n++;
  return n;
}

/** The next song that should really be heard after pos, or -1. */
export function nextLive(run: Run, pos: number): number {
  for (let k = pos + 1; k < run.ids.length; k++) if (!run.drop?.[k]) return k;
  return -1;
}

/** Positions after pos that should really be heard. */
export function liveAhead(run: Run, pos: number): number[] {
  const out: number[] = [];
  for (let k = pos + 1; k < run.ids.length; k++) if (!run.drop?.[k]) out.push(k);
  return out;
}

export type Plan = { drop: number[]; add: string[]; at: number };

/**
 * ids = what the hub wants from the current song on; hubLen = how many songs
 * the hub knows from there. Returns the change, or why it can't be done.
 */
export function planChange(run: Run, pos: number, ids: string[], hubLen: number): Plan | string {
  if (pos < 0 || ids[0] !== run.ids[pos]) return 'current song differs';
  let at = pos + 1; // first song after Spotify's queue = where added songs land
  while (at < run.ids.length && run.qd?.[at]) at++;
  const queued: number[] = [];
  for (let k = pos + 1; k < at; k++) if (!run.drop?.[k]) queued.push(k);
  const rest = run.ids.slice(at);

  // How many songs should play before the rest of Spotify's list?
  let t = -1;
  if (!rest.length) t = Math.min(ids.length - 1, queued.length + 1); // the ones after that are added as the music plays
  else {
    for (let tryN = 0; tryN <= queued.length + 20 && t < 0; tryN++) {
      const after = ids.slice(1 + tryN);
      const k = Math.min(after.length, rest.length);
      if (k > 0 && after.slice(0, k).join() === rest.slice(0, k).join()) t = tryN;
    }
  }
  if (t < 0) return 'the rest of the list changed';
  if (hubLen < 1 + t + rest.length) return 'the list got shorter';

  const want = ids.slice(1, 1 + t);
  const drop: number[] = [];
  let kept = 0;
  for (const k of queued) {
    if (kept < want.length && run.ids[k] === want[kept]) kept++;
    else drop.push(k);
  }
  const add = want.slice(kept);
  if (queuedAhead(run, pos) + add.length > 30) return 'too many songs queued';
  return { drop, add, at };
}

/** Records a change that Spotify accepted. */
export function applyChange(run: Run, plan: Plan): void {
  // Full-length lists: with gaps, the marks used to land on the wrong songs.
  const full = (a?: boolean[]) => run.ids.map((_, k) => Boolean(a?.[k]));
  const qd = full(run.qd);
  const drop = full(run.drop);
  for (const k of plan.drop) {
    drop[k] = true;
    run.idx[k] = -1;
  }
  qd.splice(plan.at, 0, ...plan.add.map(() => true));
  drop.splice(plan.at, 0, ...plan.add.map(() => false));
  run.ids.splice(plan.at, 0, ...plan.add);
  run.idx.splice(plan.at, 0, ...plan.add.map(() => -1)); // filled in by remapRun
  run.qd = qd;
  run.drop = drop;
  run.sent = run.ids.length;
}

/** Points Spotify's line-up (from pos on) at the right hub songs again. */
export function remapRun(run: Run, pos: number, hub: { id: string; j: number }[]): void {
  let h = 0;
  for (let k = pos; k < run.ids.length; k++) {
    if (run.drop?.[k]) continue;
    let f = h;
    while (f < hub.length && hub[f].id !== run.ids[k]) f++;
    if (f >= hub.length) continue;
    run.idx[k] = hub[f].j;
    h = f + 1;
  }
}
