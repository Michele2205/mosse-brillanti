import { Chess } from 'chess.js';

const BC = 'https://wdeloo.github.io/Brilliant-Chess/';
const SF19 = 'https://unpkg.com/stockfish@19.0.1/bin/';
const ENGINES = {
  sf19: { name: 'Stockfish 19', js: SF19 + 'stockfish-19-single.js', wasm: SF19 + 'stockfish-19-single.wasm', parts: 0, size: 99169054, tag: '~sf19' },
  sf19lite: { name: 'Stockfish 19 lite', js: SF19 + 'stockfish-19-lite-single.js', wasm: SF19 + 'stockfish-19-lite-single.wasm', parts: 0, size: 1845971, tag: '~sf19l' },
  sf17bc: { name: 'Stockfish 17 di Brilliant Chess', js: BC + 'engine/stockfish-single.js', wasm: BC + 'engine/stockfish-single.wasm', parts: 6, size: 6 * 11572497, tag: '' },
};
const OPENINGS = BC + 'openings/openings.json';
const HASH_MB = 1024;
const ENGINE_CACHE = 'motori-stockfish-v1';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const MONTHS = ['Gennaio','Febbraio','Marzo','Aprile','Maggio','Giugno','Luglio','Agosto','Settembre','Ottobre','Novembre','Dicembre'];
const TC_LABEL = {bullet:'Bullet',blitz:'Blitz',rapid:'Rapid',slow:'Classica',daily:'Daily'};

const msg = (t, err) => { $('msg').textContent = t; $('msg').className = err ? 'err' : ''; };

/* ---------- Porting fedele di src/engine/stockfish.ts (Brilliant Chess, MIT) ---------- */
const invertColor = c => c === 'w' ? 'b' : 'w';

function formatMove(line) {
  const l = line.split('\n').filter(x => x.startsWith('bestmove'))[0];
  const move = l?.split(/\s+/)[1];
  if (move === '(none)') return { none: true };
  return { movement: move ? [move.slice(0, 2), move.slice(2, 4)] : undefined, uci: move };
}
function formatStaticEval(line) {
  const l = line.split('\n').filter(x => x.startsWith('info')).pop();
  const f = l?.split(/\s+/);
  return f?.slice(f.indexOf('score') + 1, f.indexOf('nodes'));
}
// Linea migliore (pv) dell'ultima riga "info": si legge soltanto, non cambia la ricerca né la valutazione.
function formatPv(line) {
  const l = line.split('\n').filter(x => x.startsWith('info') && x.includes(' pv ')).pop();
  return l ? l.split(' pv ')[1].trim().split(/\s+/).slice(0, 12) : undefined;
}
function getBestMove(program, depth, signal) {
  program.postMessage(`go depth ${depth}`);
  let staticEval, pv;
  return new Promise((resolve, reject) => {
    let dog;
    const arm = () => { clearTimeout(dog); dog = setTimeout(() => { cleanUp(); reject(new Error('timeout')); }, 180000); };
    function cleanUp() { clearTimeout(dog); program.removeEventListener('message', read); signal.removeEventListener('abort', abort); }
    function read(e) {
      if (typeof e.data !== 'string') return;
      arm();
      const { movement, none, uci } = formatMove(e.data);
      staticEval = formatStaticEval(e.data) ?? staticEval;
      pv = formatPv(e.data) ?? pv;
      // Unica aggiunta: con "bestmove (none)" l'originale resterebbe in attesa per sempre.
      if (movement || none) { cleanUp(); resolve({ staticEval: staticEval ?? [], uci: none ? undefined : uci, pv }); }
    }
    function abort() { cleanUp(); reject(new Error('canceled')); }
    signal.addEventListener('abort', abort);
    program.addEventListener('message', read);
    arm();
  });
}
let posDone = 0; // posizioni analizzate in tutto: serve a misurare la velocità reale del dispositivo
async function analyzeFen(program, fen, depth, signal) {
  program.postMessage(`position fen ${fen}`);
  const r = await getBestMove(program, depth, signal);
  posDone++;
  return r;
}

/* Solo i rami che portano a "book", "brilliant" o altro: le regole delle brilliant sono copiate riga per riga. */
function getMoveRating(staticEval, prev, fen, color, sacrifice, previousSacrifice, openings) {
  for (let i = 0; i < 4; i++) if (prev[i] === undefined) prev[i] = [];
  const winning = Number(staticEval[1]) < 0;
  const getStandardRating = d => { let r = 'excellent'; if (d >= 0.4) r = 'good'; if (d >= 0.8) r = 'inaccuracy'; if (d >= 4) r = 'blunder'; return r; };
  const keepMating = (m, pm, c) => c === 'w' ? m < pm : m > pm;
  const prevAmount = n => { const cc = n % 2 === 0 ? 'b' : 'w'; return Number(prev[n][1]) / 100 * (color === cc ? -1 : 1); };
  const staticEvalAmount = Number(staticEval[1]) / 100 * (color === 'w' ? -1 : 1);
  const wasNotMate = n => prev[n][0] !== 'mate' && prev[n + 1][0] !== 'mate';
  const isNotMateRelated = staticEval[0] !== 'mate' && prev[0][0] !== 'mate';
  if (openings[fen]) return 'book';
  const prevDiff = n => { const cc = n % 2 === 0 ? 'b' : 'w'; return color === cc ? prevAmount(n + 1) - prevAmount(n) : prevAmount(n) - prevAmount(n + 1); };
  const prevRating = n => getStandardRating(prevDiff(n));
  const evaluationDiff = color === 'w' ? prevAmount(0) - staticEvalAmount : staticEvalAmount - prevAmount(0);
  const standardRating = getStandardRating(evaluationDiff);
  const bad = r => r === 'inaccuracy' || r === 'blunder';
  const previousBrilliant = wasNotMate(0) && previousSacrifice && prevRating(0) === 'excellent';
  if (!previousBrilliant && isNotMateRelated && standardRating === 'excellent' && sacrifice &&
      (bad(prevRating(0)) || (!bad(prevRating(1)) && bad(prevRating(2))))) return 'brilliant';
  if (sacrifice && prev[0][0] !== 'mate' && staticEval[0] === 'mate' && winning) return 'brilliant';
  if (sacrifice && prev[0][0] === 'mate' && staticEval[0] === 'mate' && keepMating(staticEvalAmount, prevAmount(0), color) && winning) return 'brilliant';
  return 'other';
}

/* getMoveRating completo (tutti i giudizi), copiato riga per riga da Brilliant Chess: serve all'analisi della partita. */
function rateFull(staticEval, prev, bestMoveSan, moveSan, fen, color, sacrifice, previousSacrifice, openings) {
  for (let i = 0; i < 4; i++) if (prev[i] === undefined) prev[i] = [];
  const winning = Number(staticEval[1]) < 0;
  const previousWinig = Number(prev[0][1]) > 0;
  const previousColor = invertColor(color);
  const std = d => { let r = 'excellent'; if (d >= 0.4) r = 'good'; if (d >= 0.8) r = 'inaccuracy'; if (d >= 4) r = 'blunder'; return r; };
  const losingGreat = (ev, pev, c) => { const G = 2; return c === 'w' ? pev >= G && ev < G : pev <= -G && ev > -G; };
  const givingGreat = (ev, pev, c) => { const G = -2; return c === 'w' ? pev >= G && ev < G : pev <= -G && ev > -G; };
  const keepMating = (m, pm, c) => c === 'w' ? m < pm : m > pm;
  const advanceMate = (m, pm, c) => c === 'w' ? m > pm : m < pm;
  const pa = n => { const cc = n % 2 === 0 ? 'b' : 'w'; return Number(prev[n][1]) / 100 * (color === cc ? -1 : 1); };
  const sea = Number(staticEval[1]) / 100 * (color === 'w' ? -1 : 1);
  const wnm = n => prev[n][0] !== 'mate' && prev[n + 1][0] !== 'mate';
  const inmr = staticEval[0] !== 'mate' && prev[0][0] !== 'mate';
  if (openings[fen]) return 'book';
  const pd = n => { const cc = n % 2 === 0 ? 'b' : 'w'; return color === cc ? pa(n + 1) - pa(n) : pa(n) - pa(n + 1); };
  const pr = n => std(pd(n));
  const evaluationDiff = color === 'w' ? pa(0) - sea : sea - pa(0);
  const sr = std(evaluationDiff);
  const bad = r => r === 'inaccuracy' || r === 'blunder';
  const previousMistake = wnm(0) && wnm(1) && pr(0) === 'inaccuracy' && pd(0) >= 1.2 && (losingGreat(pa(0), pa(1), previousColor) || givingGreat(pa(0), pa(1), previousColor));
  const previousPreviousMistake = wnm(1) && wnm(2) && pr(1) === 'inaccuracy' && pd(1) >= 1.2 && (losingGreat(pa(1), pa(2), color) || givingGreat(pa(1), pa(2), color));
  const previousMiss = wnm(0) && (previousPreviousMistake || pr(1) === 'blunder') && bad(pr(0)) && (pd(0) <= pd(1) + 0.5);
  const previousBrilliant = wnm(0) && previousSacrifice && pr(0) === 'excellent';
  if (!previousBrilliant && inmr && sr === 'excellent' && sacrifice && (bad(pr(0)) || (!bad(pr(1)) && bad(pr(2))))) return 'brilliant';
  if (sacrifice && prev[0][0] !== 'mate' && staticEval[0] === 'mate' && winning) return 'brilliant';
  if (sacrifice && prev[0][0] === 'mate' && staticEval[0] === 'mate' && keepMating(sea, pa(0), color) && winning) return 'brilliant';
  if (!previousMiss && wnm(0) && inmr && sr === 'excellent' && (previousMistake || pr(0) === 'blunder')) return 'great';
  if (bestMoveSan === moveSan) return 'best';
  if (staticEval[0] === 'mate' && !staticEval[1]) return 'excellent';
  if (prev[0][0] !== 'mate' && staticEval[0] === 'mate' && winning) return 'excellent';
  if (prev[0][0] === 'mate' && staticEval[0] === 'mate' && keepMating(sea, pa(0), color) && winning) return 'excellent';
  if (prev[0][0] === 'mate' && staticEval[0] === 'mate' && !keepMating(sea, pa(0), color) && winning) return 'good';
  if (prev[0][0] === 'mate' && staticEval[0] === 'mate' && advanceMate(sea, pa(0), color) && !winning) return 'good';
  if (prev[0][0] === 'mate' && staticEval[0] !== 'mate' && previousWinig) return 'miss';
  if (!previousMiss && inmr && (previousMistake || pr(0) === 'blunder') && bad(sr) && (evaluationDiff <= pd(0) + 0.5)) return 'miss';
  if (inmr && sr === 'inaccuracy' && evaluationDiff >= 1.2 && losingGreat(sea, pa(0), color)) return 'mistake';
  if (inmr && sr === 'inaccuracy' && evaluationDiff >= 1.2 && givingGreat(sea, pa(0), color)) return 'mistake';
  if (prev[0][0] !== 'mate' && staticEval[0] === 'mate' && !winning && (color === 'w' ? pa(0) <= -2 : pa(0) >= 2)) return 'mistake';
  if ((prev[0][0] !== 'mate' && staticEval[0] === 'mate' && !winning) || (prev[0][0] === 'mate' && staticEval[0] === 'mate' && !winning && previousWinig)) return 'blunder';
  return sr;
}
function uciToSan(uci, fen) {
  if (!uci) return '';
  try { return new Chess(fen).move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san; } catch { return ''; }
}

function getAttackersDefenders(chess, color, to) {
  const attackers = chess.attackers(to, invertColor(color));
  const legalAttackers = attackers.filter(a => chess.moves({ verbose: true }).findIndex(m => m.from === a && m.to === to) !== -1);
  const legalAttackersPieces = legalAttackers.map(a => chess.get(a));
  let defenders, legalDefenders;
  if (attackers.length === 1) {
    const t = new Chess(chess.fen());
    try { t.move({ from: attackers[0], to }); } catch {}
    defenders = t.attackers(to, color);
    legalDefenders = defenders.filter(d => t.moves({ verbose: true }).findIndex(m => m.from === d && m.to === to) !== -1);
  } else {
    defenders = chess.attackers(to, color);
    legalDefenders = defenders.filter(d => {
      for (const a of legalAttackers) {
        const t = new Chess(chess.fen());
        try { t.move({ from: a, to }); } catch {}
        if (t.moves({ verbose: true }).findIndex(m => m.from === d && m.to === to) === -1) return false;
      }
      return true;
    });
  }
  return { attackers: { pieces: legalAttackersPieces, length: legalAttackers.length }, defenders: { length: legalDefenders.length } };
}
function couldBeSaved(chess, square, color) {
  if (!chess.attackers(square, color).length) {
    for (const m of chess.moves({ verbose: true })) if (m.from !== square) return true;
  } else {
    for (const m of chess.moves({ verbose: true, square })) {
      const t = new Chess(m.after);
      if (!t.attackers(m.to, color).length) return true;
    }
  }
  return false;
}
function isSacrifice(move) {
  const chess = new Chess(move.after), before = new Chess(move.before);
  const sac = [];
  for (const row of chess.board()) for (const sq of row) {
    if (!sq || sq.type === 'p' || sq.color !== move.color) continue;
    const { attackers, defenders } = getAttackersDefenders(chess, move.color, sq.square);
    if (!defenders.length && attackers.length && (!move.captured || move.captured === 'p')) { sac.push(sq); continue; }
    if ((sq.type === 'n' || sq.type === 'b') && !move.captured && attackers.pieces.findIndex(p => p?.type === 'p') !== -1) { sac.push(sq); continue; }
    if (sq.type === 'r' && attackers.length && (move.captured !== 'r' && move.captured !== 'q') && !(attackers.length === 1 && (attackers.pieces[0]?.type === 'q' || attackers.pieces[0]?.type === 'r') && defenders.length) && !(defenders.length && (move.captured === 'n' || move.captured === 'b'))) { sac.push(sq); continue; }
    if (sq.type === 'q' && attackers.length && move.captured !== 'q' && !(attackers.length === 1 && attackers.pieces[0]?.type === 'q' && defenders.length) && !(attackers.length === 1 && attackers.pieces[0]?.type === 'r' && move.captured === 'r' && defenders.length)) { sac.push(sq); continue; }
  }
  for (const sq of sac) {
    const b = before.get(sq.square)?.color === chess.get(sq.square)?.color && before.get(sq.square)?.type === chess.get(sq.square)?.type ? sq.square : move.from;
    if (couldBeSaved(before, b, invertColor(move.color))) return true;
  }
  return false;
}
// Stessa logica di isSacrifice, ma restituisce i pezzi sacrificati (serve solo a spiegare la brilliant).
function sacrificedPieces(move) {
  const chess = new Chess(move.after), before = new Chess(move.before);
  const sac = [], out = [];
  for (const row of chess.board()) for (const sq of row) {
    if (!sq || sq.type === 'p' || sq.color !== move.color) continue;
    const { attackers, defenders } = getAttackersDefenders(chess, move.color, sq.square);
    if (!defenders.length && attackers.length && (!move.captured || move.captured === 'p')) { sac.push(sq); continue; }
    if ((sq.type === 'n' || sq.type === 'b') && !move.captured && attackers.pieces.findIndex(p => p?.type === 'p') !== -1) { sac.push(sq); continue; }
    if (sq.type === 'r' && attackers.length && (move.captured !== 'r' && move.captured !== 'q') && !(attackers.length === 1 && (attackers.pieces[0]?.type === 'q' || attackers.pieces[0]?.type === 'r') && defenders.length) && !(defenders.length && (move.captured === 'n' || move.captured === 'b'))) { sac.push(sq); continue; }
    if (sq.type === 'q' && attackers.length && move.captured !== 'q' && !(attackers.length === 1 && attackers.pieces[0]?.type === 'q' && defenders.length) && !(attackers.length === 1 && attackers.pieces[0]?.type === 'r' && move.captured === 'r' && defenders.length)) { sac.push(sq); continue; }
  }
  for (const sq of sac) {
    const b = before.get(sq.square)?.color === chess.get(sq.square)?.color && before.get(sq.square)?.type === chess.get(sq.square)?.type ? sq.square : move.from;
    if (couldBeSaved(before, b, invertColor(move.color))) out.push({ type: sq.type, square: sq.square });
  }
  return out;
}
const isForced = move => new Chess(move.before).moves().length === 1;
function waitTillReady(engine, signal, ms = 120000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { clean(); reject(new Error('timeout')); }, ms);
    function clean() { clearTimeout(t); engine.removeEventListener('message', ok); signal?.removeEventListener('abort', ab); }
    function ok(e) { if (e.data === 'readyok') { clean(); resolve(true); } }
    function ab() { clean(); reject(new Error('canceled')); }
    signal?.addEventListener('abort', ab);
    engine.addEventListener('message', ok);
    engine.postMessage('isready');
  });
}

/* Equivalente di parsePGN: analizza ogni posizione nello stesso ordine e restituisce le mosse "brilliant" del giocatore. */
async function analyzeGame(engine, game, depth, openings, signal, smart, stats) {
  const chess = new Chess();
  chess.loadPgn(game.pgn.replace(/^%.*/gm, ''));
  const history = chess.history({ verbose: true });
  const hd = chess.header(), mine = game.color === 'w' ? hd.White : hd.Black;
  if (game.me && mine && mine.toLowerCase() !== String(game.me).toLowerCase()) throw new Error('color');
  if (smart) return analyzeSmart(engine, game, history, depth, openings, signal, stats);
  stats.pos += history.length + 1;
  engine.postMessage('stop'); engine.postMessage('ucinewgame');
  await waitTillReady(engine, signal);
  let prevEvals = [], prevSac = false;
  const found = [], ev = [];
  for (let i = 0; i < history.length; i++) {
    if (signal.aborted) throw new Error('canceled');
    const move = history[i];
    if (i === 0) { const r = await analyzeFen(engine, move.before, depth, signal); prevEvals = [r.staticEval]; prevSac = false; ev.push({ e: r.staticEval, u: r.uci }); }
    chess.load(move.after);
    let sacrifice, staticEval, forced, uci;
    if (chess.isCheckmate()) { sacrifice = false; staticEval = ['mate']; forced = false; }
    else {
      sacrifice = move.promotion ? false : isSacrifice(move);
      ({ staticEval, uci } = await analyzeFen(engine, move.after, depth, signal));
      forced = isForced(move);
    }
    ev.push({ e: staticEval, u: uci });
    const rating = forced ? 'forced' : getMoveRating(staticEval, prevEvals, move.after, move.color, sacrifice, prevSac, openings);
    if (rating === 'brilliant' && move.color === game.color)
      found.push({ ply: i + 1, san: move.san, from: move.from, to: move.to, fen: move.after });
    prevEvals = [staticEval, ...prevEvals];
    prevSac = sacrifice;
  }
  return { found, ev };
}

/* Analisi rapida, verdetto identico all'analisi completa.
   1) In getMoveRating tutte e tre le regole "brilliant" richiedono sacrifice === true, e isSacrifice non usa il motore:
      le partite senza nessuna mossa-sacrificio del giocatore non possono contenere brilliant e vengono saltate.
   2) Nelle altre il motore analizza le posizioni nello stesso ordine dell'analisi completa (dopo ucinewgame),
      dall'inizio fino all'ultima mossa-sacrificio: la ricerca a profondità fissa su un solo thread è deterministica,
      quindi ogni valutazione è identica a quella che darebbe l'analisi completa. Si salta solo la coda della partita,
      che non serve a giudicare nessuna mossa candidata. */
async function analyzeSmart(engine, game, H, depth, openings, signal, stats) {
  const sac = new Map();
  const sacOf = j => {
    if (j < 0) return false;
    if (!sac.has(j)) { const m = H[j]; sac.set(j, m.promotion || new Chess(m.after).isCheckmate() ? false : isSacrifice(m)); }
    return sac.get(j);
  };
  const cands = [];
  for (let i = 0; i < H.length; i++) {
    const m = H[i];
    if (m.color !== game.color || openings[m.after] || isForced(m)) continue;
    if (sacOf(i)) cands.push(i);
  }
  if (!cands.length) { stats.skipped += H.length + 1; stats.gamesSkipped++; return { found: [], ev: [] }; }
  const last = cands[cands.length - 1];
  const need = []; for (let j = -1; j <= last; j++) need.push(j);
  engine.postMessage('stop'); engine.postMessage('ucinewgame');
  await waitTillReady(engine, signal);
  const E = new Map();
  for (const j of need) {
    if (signal.aborted) throw new Error('canceled');
    const fen = j === -1 ? H[0].before : H[j].after;
    if (new Chess(fen).isCheckmate()) E.set(j, { e: ['mate'] });
    else { const r = await analyzeFen(engine, fen, depth, signal); E.set(j, { e: r.staticEval, u: r.uci, p: r.pv }); }
  }
  stats.pos += need.length; stats.skipped += H.length + 1 - need.length;
  const found = [];
  for (const i of cands) {
    const prev = [];
    for (let k = 0; k < 4; k++) if (i - 1 - k >= -1) prev[k] = E.get(i - 1 - k).e;
    const m = H[i];
    if (getMoveRating(E.get(i).e, prev, m.after, m.color, true, sacOf(i - 1), openings) === 'brilliant')
      found.push({ ply: i + 1, san: m.san, from: m.from, to: m.to, fen: m.after });
  }
  // Le valutazioni (posizione iniziale compresa) servono all'analisi partita: sono le stesse che darebbe l'analisi completa.
  return { found, ev: need.map(j => E.get(j)) };
}

/* ---------- Motore: Stockfish 17 caricato dal sito di Brilliant Chess ---------- */
/* Il file .wasm del motore viene scaricato una sola volta qui (con la barra di avanzamento) e passato ai motori:
   così 4 motori non scaricano 4 volte gli stessi ~100 MB. */
const engineFiles = {};
async function loadEngineParts(eng) {
  if (engineFiles[eng.wasm]) return engineFiles[eng.wasm];
  const urls = eng.parts ? [...Array(eng.parts).keys()].map(i => eng.wasm.replace(/\.wasm$/, `-part-${i}.wasm`)) : [eng.wasm];
  let got = 0;
  const show = () => { msg(`Scarico ${eng.name}: ${(got / 1048576).toFixed(0)} / ${(eng.size / 1048576).toFixed(0)} MB (solo la prima volta, poi resta salvato nel browser)`); $('pbar').style.width = Math.min(100, got / eng.size * 100).toFixed(1) + '%'; };
  // La cache HTTP del browser spesso non tiene file da 100 MB: il motore va in Cache Storage, così si scarica una volta sola.
  let cache = null;
  try { cache = await caches.open(ENGINE_CACHE); } catch {}
  const blobs = await Promise.all(urls.map(async url => {
    try { const hit = await cache?.match(url); if (hit) { const b = await hit.blob(); if (b.size) return [url, b]; } } catch {}
    const r = await fetch(url);
    if (!r.ok) throw new Error('engine');
    const rd = r.body.getReader(), chunks = [];
    for (;;) { const { done, value } = await rd.read(); if (done) break; chunks.push(value); got += value.length; show(); }
    const b = new Blob(chunks, { type: 'application/wasm' });
    try { await cache?.put(url, new Response(b, { headers: { 'Content-Type': 'application/wasm' } })); } catch {}
    return [url, b];
  }));
  return engineFiles[eng.wasm] = Object.fromEntries(blobs);
}
const WORKER_SRC = `
let files = null; const realFetch = self.fetch.bind(self);
self.fetch = (req, init) => {
  const url = typeof req === 'string' ? req : req.url;
  const b = files && files[url];
  return b ? Promise.resolve(new Response(b, { headers: { 'Content-Type': 'application/wasm' } })) : realFetch(req, init);
};
self.onmessage = e => { files = e.data.parts; self.onmessage = null; importScripts(e.data.src); };`;
const workerUrl = URL.createObjectURL(new Blob([WORKER_SRC], { type: 'text/javascript' }));
async function createEngine(eng, parts) {
  const w = new Worker(workerUrl + '#' + encodeURIComponent(eng.wasm));
  w.postMessage({ parts, src: eng.js });
  await waitTillReady(w, null, 90000);
  // Stesse impostazioni di prepareStockfish/setHashValue del sito: Threads = core, Hash = 1/4 della memoria stimata (1024 MB su PC), ridotto se manca memoria.
  w.postMessage('uci');
  w.postMessage(`setoption name Threads value ${navigator.hardwareConcurrency ?? 1}`);
  let hash = HASH_MB;
  const reduce = () => { hash -= 50; w.postMessage(`setoption name Hash value ${hash}`); if (hash - 50 < 0) w.removeEventListener('error', reduce); };
  w.addEventListener('error', reduce);
  setTimeout(() => w.removeEventListener('error', reduce), 2000);
  w.postMessage(`setoption name Hash value ${hash}`);
  await waitTillReady(w, null, 30000);
  return w;
}
/* Motori già avviati restano pronti per qualche minuto: la ricerca e l'analisi partita non ripagano ogni volta
   i secondi di avvio. Ogni uso ricomincia con stop + ucinewgame + isready, quindi un motore riusato dà gli stessi
   risultati di uno nuovo (impostazioni identiche, tabella hash svuotata). */
const enginePool = {};
let poolTimer = 0;
/* Capacità del dispositivo: quanti motori far lavorare insieme.
   Ogni motore usa un thread del processore e circa 1,25 GB di memoria (1 GB di tabella hash, come Brilliant Chess,
   più rete neurale e codice). Si lascia un thread libero per la pagina e si usa al massimo il 70% della memoria. */
const isMobile = /Android|iPhone|iPad|iPod|Mobi/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
const deviceThreads = navigator.hardwareConcurrency || 2;
const deviceRamGB = navigator.deviceMemory || (isMobile ? 4 : 8); // Safari e Firefox non la dicono: stima prudente
// Nessun tetto fisso: si usano tutti i thread meno uno. Chrome dichiara al massimo 8 GB anche su PC con molta più
// memoria, quindi la memoria limita solo quando il browser dice chiaramente che è poca (meno di 8 GB).
const memEngines = deviceRamGB >= 8 && !isMobile ? Infinity : Math.max(1, Math.floor(deviceRamGB * 0.7 / 1.25));
const autoEngines = Math.max(1, Math.min(deviceThreads - 1, memEngines));
/* Modalità automatica: il sito misura quanti motori rendono davvero su questo dispositivo e se lo ricorda.
   { good: motori che hanno dato il miglior risultato, ceiling: oltre non conviene (o la pagina si è chiusa), trying: prova in corso } */
const TUNE_KEY = 'bfMotori';
function loadTune() {
  try {
    const t = JSON.parse(localStorage.getItem(TUNE_KEY) || 'null');
    if (!t || t.threads !== deviceThreads) return null;
    // una prova lasciata a metà vuol dire che la pagina si è chiusa (memoria finita): non si supera più il valore buono
    if (t.trying) { const fixed = { good: t.good, ceiling: t.good, crashTs: Date.now() }; saveTune(fixed); return fixed; }
    // il limite dovuto a una chiusura vale un giorno: magari quella volta c'erano altri programmi aperti
    if (t.ceiling && (!t.crashTs || Date.now() - t.crashTs > 864e5)) { delete t.ceiling; delete t.crashTs; }
    return t;
  } catch { return null; }
}
function saveTune(t) { try { localStorage.setItem(TUNE_KEY, JSON.stringify({ ...t, threads: deviceThreads })); } catch {} }
// Si riparte sempre da pochi motori (al massimo 4) e si risale misurando: se ora ci sono altri programmi aperti
// che occupano processore o memoria, la velocità smette di crescere prima e il sito si ferma prima.
const tunedEngines = () => Math.min(loadTune()?.good || 4, 4, Math.max(1, deviceThreads - 1));
async function takeEngines(f, parts, n) {
  for (const k in enginePool) if (k !== f.engKey) { enginePool[k].forEach(w => w.terminate()); delete enginePool[k]; }
  const got = (enginePool[f.engKey] ||= []).splice(0, n);
  // quelli avanzati occuperebbero memoria per niente
  enginePool[f.engKey].splice(0).forEach(w => w.terminate());
  const more = await Promise.allSettled([...Array(Math.max(0, n - got.length))].map(() => createEngine(f.eng, parts)));
  for (const m of more) if (m.status === 'fulfilled') got.push(m.value);
  if (!got.length) throw new Error('engine');
  return got;
}
function giveEngines(engKey, ws) {
  (enginePool[engKey] ||= []).push(...ws.filter(Boolean));
  clearTimeout(poolTimer);
  poolTimer = setTimeout(() => { for (const k in enginePool) { enginePool[k].forEach(w => w.terminate()); delete enginePool[k]; } }, 180000);
}

/* ---------- Archivio locale (IndexedDB) ---------- */
let dbp;
function db() {
  return dbp ??= new Promise((res, rej) => {
    const r = indexedDB.open('brilliant-finder', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('games', { keyPath: 'key' });
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function cacheAll(prefix) {
  try {
    const d = await db();
    return await new Promise((res, rej) => {
      const q = d.transaction('games').objectStore('games').getAll(IDBKeyRange.bound(prefix, prefix + '￿'));
      q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error);
    });
  } catch { return []; }
}
async function cachePut(...recs) {
  try {
    const d = await db();
    await new Promise((res, rej) => {
      const tx = d.transaction('games', 'readwrite'), st = tx.objectStore('games');
      for (const r of recs) st.put(r);
      tx.oncomplete = res; tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error);
    });
    return true;
  } catch { return false; }
}
async function cacheDel(key) {
  try { const d = await db(); d.transaction('games', 'readwrite').objectStore('games').delete(key); } catch {}
}

/* ---------- Partite dalle API pubbliche ---------- */
function speedOf(tc) { return tc === 'bullet' || tc === 'ultraBullet' ? 'bullet' : tc === 'blitz' ? 'blitz' : tc === 'rapid' ? 'rapid' : 'slow'; }
async function getJSON(url) {
  for (let i = 0; i < 6; i++) {
    let r;
    try { r = await fetch(url); } catch { r = { status: 429 }; } // un 429 senza intestazioni CORS appare come errore di rete
    if (r.status === 429 || r.status >= 500) { await new Promise(s => setTimeout(s, 3000 * (i + 1))); continue; }
    if (r.status === 404) throw new Error('notfound');
    if (!r.ok) throw new Error('http ' + r.status);
    return r.json();
  }
  throw new Error('ratelimit');
}
async function* chesscomGames(user, R) {
  const { archives } = await getJSON(`https://api.chess.com/pub/player/${encodeURIComponent(user)}/games/archives`);
  let myUuid = null; // codice permanente del giocatore: resta uguale anche se l'account cambia nome
  for (const url of archives.slice().reverse()) {
    const [y, m] = url.split('/').slice(-2).map(Number);
    if (new Date(y, m, 1).getTime() <= R.since) break;
    if (new Date(y, m - 1, 1).getTime() >= R.until) continue;
    const { games } = await getJSON(url);
    const cnt = new Map();
    for (const g of games) {
      for (const s of [g.white, g.black]) {
        if (s.uuid) cnt.set(s.uuid, (cnt.get(s.uuid) || 0) + 1);
        if (!myUuid && s.uuid && s.username?.toLowerCase() === user) myUuid = s.uuid;
      }
    }
    // Nell'archivio di un giocatore lui compare in ogni partita: è l'uuid più frequente del mese.
    const top = [...cnt].sort((a, b) => b[1] - a[1]);
    const owner = top.length && top[0][1] >= 2 && (top.length < 2 || top[0][1] > top[1][1]) ? top[0][0] : null;
    for (const g of games.slice().reverse()) {
      if (g.rules !== 'chess' || !g.pgn) continue;
      if (g.end_time * 1000 < R.since || g.end_time * 1000 >= R.until) continue;
      const isMe = s => (myUuid && s.uuid === myUuid) || s.username?.toLowerCase() === user;
      let white = isMe(g.white), black = isMe(g.black);
      if (!white && !black && owner) { white = g.white.uuid === owner; black = g.black.uuid === owner; }
      const id = g.url.split('/').slice(-2).join('-');
      if (white === black) { yield { id, url: g.url, color: null }; continue; } // colore incerto: partita saltata
      const me = white ? g.white : g.black, op = white ? g.black : g.white;
      yield { id, url: g.url, pgn: g.pgn, ts: g.end_time * 1000, me: me.username,
        color: white ? 'w' : 'b', speed: speedOf(g.time_class), tcName: g.time_class === 'daily' ? 'daily' : speedOf(g.time_class),
        opp: op.username, oppR: op.rating, myR: me.rating,
        res: me.result === 'win' ? 'w' : op.result === 'win' ? 'l' : 'd' };
    }
  }
}
async function* lichessGames(user, R) {
  let q = 'pgnInJson=true&clocks=false&evals=false&opening=false';
  if (R.since > 0) q += '&since=' + R.since;
  if (isFinite(R.until)) q += '&until=' + R.until;
  const r = await fetch(`https://lichess.org/api/games/user/${encodeURIComponent(user)}?${q}`, { headers: { Accept: 'application/x-ndjson' } });
  if (r.status === 404) throw new Error('notfound');
  if (!r.ok) throw new Error('http ' + r.status);
  const rd = r.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    const { done, value } = await rd.read();
    if (value) buf += value;
    const lines = buf.split('\n'); buf = done ? '' : lines.pop();
    for (const ln of lines) {
      if (!ln.trim()) continue;
      const g = JSON.parse(ln);
      if (g.variant !== 'standard' || !g.pgn || g.status === 'aborted' || g.status === 'noStart') continue;
      const white = g.players.white.user?.id === user, black = g.players.black.user?.id === user;
      if (white === black) { yield { id: g.id, url: `https://lichess.org/${g.id}`, color: null }; continue; }
      const me = white ? g.players.white : g.players.black, op = white ? g.players.black : g.players.white;
      yield { id: g.id, url: `https://lichess.org/${g.id}${white ? '' : '/black'}`, pgn: g.pgn, ts: g.createdAt, me: me.user?.name,
        color: white ? 'w' : 'b', speed: speedOf(g.speed), tcName: g.speed === 'correspondence' ? 'daily' : speedOf(g.speed),
        opp: op.user?.name ?? (op.aiLevel ? 'Stockfish lv ' + op.aiLevel : 'Anonimo'), oppR: op.rating, myR: me.rating,
        res: !g.winner ? 'd' : (g.winner === 'white') === white ? 'w' : 'l' };
    }
    if (done) break;
  }
}

/* ---------- Esecuzione ---------- */
let run = null;
let shown = { key: '', list: [], analyzed: 0 };

function getRange(per) {
  const from = $('from').value, to = $('to').value;
  const mlabel = v => { const [y, m] = v.split('-').map(Number); return `${MONTHS[m - 1].toLowerCase()} ${y}`; };
  if (from || to) {
    const [ty, tm] = to ? to.split('-').map(Number) : [];
    return { since: from ? new Date(from + '-01T00:00:00').getTime() : 0, until: to ? new Date(ty, tm, 1).getTime() : Infinity,
      label: from && to ? `da ${mlabel(from)} a ${mlabel(to)}` : from ? `da ${mlabel(from)}` : `fino a ${mlabel(to)}` };
  }
  if (per === 'all') return { since: 0, until: Infinity, label: 'in tutta la storia' };
  const d = new Date(); d.setMonth(d.getMonth() - +per);
  return { since: d.getTime(), until: Infinity, label: { 1: "nell'ultimo mese", 3: 'negli ultimi 3 mesi', 12: "nell'ultimo anno" }[per] };
}
function fmtTime(s) { if (!isFinite(s) || s <= 0) return '—'; const h = Math.floor(s / 3600), m = Math.round(s % 3600 / 60); return h ? `${h} h ${m} min` : `${Math.max(1, m)} min`; }
function updateStats() {
  if (!run) return;
  const done = run.cached + run.done;
  $('sFound').textContent = run.found; $('sCache').textContent = run.cached; $('sDone').textContent = run.done; $('sAct').textContent = run.active;
  $('pbar').style.width = (run.found ? done / run.found * 100 : 0).toFixed(1) + '%';
  const el = (performance.now() - run.t0) / 1000;
  const rate = run.done / el;
  $('sEta').textContent = run.listed && run.done >= 2 ? fmtTime((run.found - done) / rate) : (run.listed ? '—' : 'calcolo…');
}

function readForm() {
  const plat = document.querySelector('[name=plat]:checked').value;
  const user = $('user').value.trim().toLowerCase();
  const depth = +$('depth').value, per = document.querySelector('[name=per]:checked').value;
  const speeds = new Set([...document.querySelectorAll('#tc input:checked')].map(i => i.value));
  const engKey = ENGINES[$('eng').value] ? $('eng').value : 'sf19', eng = ENGINES[engKey];
  // Ogni motore ha il suo archivio: le valutazioni di motori diversi non si mescolano.
  return { plat, user, depth, per, speeds, R: getRange(per), par: +$('par').value, smart: $('smart').checked, engKey, eng,
    ok: /^[a-z0-9_-]{2,30}$/.test(user), prefix: `${plat}|${user}|${depth}${eng.tag}|` };
}
/* Carica dall'archivio le partite già analizzate e le mostra subito, senza avviare il motore. */
async function loadView(f) {
  const cached = await cacheAll(f.prefix);
  const inView = g => g.ts >= f.R.since && g.ts < f.R.until && f.speeds.has(g.tc === 'daily' ? 'slow' : g.tc);
  const vis = cached.filter(r => inView(r.g));
  shown = { list: vis.flatMap(r => r.br.map(b => ({ ...b, g: r.g, k: r.key }))), games: vis.map(r => r.g), label: f.R.label, user: f.user };
  $('arch').textContent = cached.length
    ? `In archivio per ${f.user} (${f.eng.name}, profondità ${f.depth}): ${cached.length} partite già analizzate, ${vis.length} nel periodo scelto. Non verranno rifatte.`
    : (f.user ? `Nessuna partita di ${f.user} in archivio con ${f.eng.name} a profondità ${f.depth}.` : '');
  return cached;
}
let viewT = 0;
function showArchive() {
  clearTimeout(viewT);
  viewT = setTimeout(async () => {
    if (run) return;
    const f = readForm();
    if (!f.ok) { $('arch').textContent = ''; return; }
    await loadView(f); render(f.user, f.plat);
  }, 300);
}

async function start(e) {
  e.preventDefault();
  if (run) return;
  const f = readForm();
  const { plat, user, depth, speeds, par, R, prefix, smart } = f;
  if (!f.ok) { $('prog').classList.add('on'); msg('Il nickname può contenere solo lettere, numeri, "_" e "-".', true); return; }
  try { localStorage.setItem('bf', JSON.stringify({ plat, user, depth, par, per: f.per, smart, eng2: f.engKey })); } catch {}
  try { navigator.storage?.persist?.(); } catch {}

  const cached = await loadView(f);
  const seen = new Map(cached.map(r => [r.id, r]));
  const ctrl = new AbortController();
  const stats = { pos: 0, skipped: 0, gamesSkipped: 0 };
  run = { ctrl, found: 0, done: 0, cached: 0, unknown: 0, active: 0, listed: false, t0: performance.now(), queue: [], waiters: [], engines: [] };
  $('go').disabled = true; $('stop').disabled = false; $('prog').classList.add('on'); msg('');
  updateStats(); render(user, plat);
  let wake; try { wake = await navigator.wakeLock?.request('screen'); } catch {}

  const push = g => { const w = run.waiters.shift(); if (w) w(g); else run.queue.push(g); };
  const next = () => run.queue.length ? Promise.resolve(run.queue.shift()) : run.listed || ctrl.signal.aborted ? Promise.resolve(null) : new Promise(r => run.waiters.push(r));

  try {
    const [parts, openings] = await Promise.all([loadEngineParts(f.eng), fetch(OPENINGS).then(r => r.json())]);
    if (ctrl.signal.aborted) throw new Error('canceled');
    msg(`Avvio di ${f.eng.name}…`);
    const auto = par === 0;
    run.engines.push(...await takeEngines(f, parts, auto ? tunedEngines() : par));
    run.retire = new Set();
    if (ctrl.signal.aborted) throw new Error('canceled');
    msg(`Analisi in corso con ${run.engines.length} ${run.engines.length > 1 ? 'motori' : 'motore'}. Puoi lasciare la pagina aperta in un'altra scheda.`);

    const producer = (async () => {
      try {
        const gen = plat === 'chesscom' ? chesscomGames(user, R) : lichessGames(user, R);
        const drop = url => {
          shown.list = shown.list.filter(b => b.g.url !== url); shown.games = shown.games.filter(x => x.url !== url); render(user, plat);
        };
        for await (const g of gen) {
          if (ctrl.signal.aborted) break;
          const old = seen.get(g.id);
          if (!g.color) { // non si sa con certezza con che colore hai giocato: meglio saltarla che attribuirti mosse altrui
            run.unknown++;
            if (old) { drop(old.g.url); cacheDel(prefix + g.id); seen.delete(g.id); }
            continue;
          }
          if (!speeds.has(g.speed)) continue;
          run.found++;
          if (old && old.g.color === g.color) { run.cached++; updateStats(); continue; }
          if (old) { drop(old.g.url); seen.delete(g.id); } // in archivio con il colore sbagliato: si rianalizza
          push(g); updateStats();
        }
      } catch (err) {
        if (err.message === 'notfound') msg(`Nessun giocatore "${user}" su ${plat === 'chesscom' ? 'Chess.com' : 'Lichess'}.`, true);
        else if (!ctrl.signal.aborted) msg('Errore nello scaricare le partite: ' + err.message, true);
      } finally {
        run.listed = true; run.waiters.splice(0).forEach(w => w(null)); updateStats();
      }
    })();

    const loop = async idx => {
      for (;;) {
        if (run.retire.has(idx)) { run.engines[idx]?.terminate(); run.engines[idx] = null; return; } // motore in più che non rendeva
        const g = await next();
        if (!g || ctrl.signal.aborted) return;
        run.active++; updateStats();
        try {
          const { found: br, ev } = await analyzeGame(run.engines[idx], g, depth, openings, ctrl.signal, smart, stats);
          const meta = { url: g.url, ts: g.ts, color: g.color, me: g.me, tc: g.tcName, opp: g.opp, oppR: g.oppR, myR: g.myR, res: g.res, pgn: br.length ? g.pgn : undefined };
          // Per le partite con brilliant si tengono anche le valutazioni: l'analisi partita le riusa e parte già da lì.
          const rec = { key: prefix + g.id, id: g.id, g: meta, br };
          if (br.length && ev.length) rec.ev = { eng: f.engKey, depth, list: ev };
          if (!await cachePut(rec) && !run.warned) { run.warned = true; msg('Attenzione: il browser non permette di salvare l\'archivio (navigazione in incognito?). I risultati si perderanno chiudendo la pagina.', true); }
          if (smart && stats.pos + stats.skipped && !$('msg').classList.contains('err')) msg(`Analisi rapida con ${run.engines.length} ${run.engines.length > 1 ? 'motori' : 'motore'}: ${stats.gamesSkipped} partite senza alcun tuo sacrificio saltate, ${stats.skipped} posizioni su ${stats.pos + stats.skipped} non necessarie (${Math.round(stats.skipped / (stats.pos + stats.skipped) * 100)}%). Ogni partita è salvata appena finita.`);
          seen.set(g.id, true);
          shown.games.push(meta);
          if (br.length) shown.list.push(...br.map(b => ({ ...b, g: meta, k: prefix + g.id })));
          render(user, plat);
          run.done++;
        } catch (err) {
          if (ctrl.signal.aborted) return;
          if (err.message === 'timeout') {
            try { run.engines[idx].terminate(); } catch {}
            run.engines[idx] = null; // un motore chiuso non deve tornare tra quelli riutilizzabili
            try { run.engines[idx] = await createEngine(f.eng, parts); } catch { return; }
          }
          run.done++; // partita non leggibile o motore bloccato: saltata
        } finally { run.active--; updateStats(); }
      }
    };
    run.loops = run.engines.map((_, i) => loop(i));
    /* Taratura automatica: si aggiungono motori a gradini e si misurano le posizioni analizzate al secondo.
       Ci si ferma quando un gradino non porta almeno l'8% in più, se un motore non parte o se finiscono i thread.
       Il numero di motori non cambia le valutazioni (ogni partita ha il suo motore), quindi i risultati restano identici. */
    const tuner = auto ? (async () => {
      const wait = async ms => { const end = performance.now() + ms; while (performance.now() < end && !run.tuneStop && !ctrl.signal.aborted) await new Promise(r => setTimeout(r, 500)); };
      const measure = async () => { await wait(10000); const p0 = posDone, t0 = performance.now(); await wait(30000); return run.tuneStop || ctrl.signal.aborted ? 0 : (posDone - p0) / ((performance.now() - t0) / 1000); };
      const t = loadTune() || {};
      const ceiling = Math.min(t.ceiling ?? Infinity, deviceThreads - 1);
      const alive = () => run.engines.filter(Boolean).length - run.retire.size;
      let rate = await measure();
      while (rate && !ctrl.signal.aborted && !run.tuneStop) {
        const n = alive();
        if (n >= ceiling || (run.listed && run.queue.length < n)) break;
        const add = Math.min(ceiling - n, Math.max(1, Math.round(n / 2)));
        saveTune({ good: n, trying: n + add, ceiling: t.ceiling });
        msg(`Misuro le prestazioni di questo dispositivo: ${n} motori → ${(rate * 60).toFixed(0)} posizioni al minuto, provo con ${n + add}…`);
        const fresh = (await Promise.allSettled([...Array(add)].map(() => createEngine(f.eng, parts)))).filter(x => x.status === 'fulfilled').map(x => x.value);
        if (!fresh.length || ctrl.signal.aborted || run.tuneStop) { fresh.forEach(w => w.terminate()); saveTune(fresh.length ? { good: n } : { good: n, ceiling: n, crashTs: Date.now() }); break; }
        const ids = fresh.map(w => run.engines.push(w) - 1);
        ids.forEach(i => run.loops.push(loop(i)));
        const r2 = await measure();
        if (!r2) { saveTune({ good: n, ceiling: t.ceiling }); break; }
        if (r2 < rate * 1.08) { ids.forEach(i => run.retire.add(i)); saveTune({ good: n }); msg(`Prestazioni misurate: oltre ${n} motori questo dispositivo non va più veloce. Uso ${n} motori.`); break; }
        rate = r2; saveTune({ good: alive(), ceiling: t.ceiling });
        msg(`Prestazioni misurate: con ${alive()} motori ${(rate * 60).toFixed(0)} posizioni al minuto.`);
      }
    })() : null;
    while (run.loops.length) await Promise.all(run.loops.splice(0));
    run.tuneStop = true;
    await tuner;
    while (run.loops.length) await Promise.all(run.loops.splice(0));
    await producer;
    if (!ctrl.signal.aborted && !$('msg').classList.contains('err')) msg(`Finito: ${run.found} partite controllate, ${shown.list.length} brilliant trovate.` +
      (run.unknown ? ` ${run.unknown} partite saltate perché non risulta con certezza con quale colore giocavi.` : ''));
  } catch (err) {
    if (err.message === 'engine' || err.message === 'timeout') msg('Il motore non si è avviato. Ricarica la pagina e riprova (serve una connessione a internet).', true);
    else if (err.message !== 'canceled') msg('Errore: ' + err.message, true);
  } finally {
    giveEngines(f.engKey, run.engines);
    try { wake?.release(); } catch {}
    run = null; $('go').disabled = false; $('stop').disabled = true;
    await loadView(f);
    render(user, plat);
  }
}

/* ---------- Copia di sicurezza dell'archivio ---------- */
$('exp').addEventListener('click', async () => {
  const all = await cacheAll('');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify({ app: 'brilliant-finder', v: 1, games: all })], { type: 'application/json' }));
  const d = new Date(); a.download = `analisi-brilliant-${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.json`;
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  $('arch').textContent = `Esportate ${all.length} partite analizzate (tutti i nickname e i motori). Trovi il file tra i download del browser.`;
});
$('imp').addEventListener('click', () => $('impf').click());
$('impf').addEventListener('change', async e => {
  const files = [...e.target.files]; e.target.value = ''; if (!files.length) return;
  if (run) { $('arch').textContent = 'Ferma prima l\'analisi in corso, poi importa.'; return; }
  try {
    const have = new Set((await cacheAll('')).map(r => r.key));
    let recs = [];
    for (const file of files) {
      const data = JSON.parse(await file.text());
      recs.push(...(data.games || []).filter(r => typeof r?.key === 'string' && typeof r.id === 'string' && r.g && typeof r.g.ts === 'number' && Array.isArray(r.br)));
    }
    if (!recs.length) throw new Error();
    const fresh = recs.filter(r => !have.has(r.key)).length;
    if (!await cachePut(...recs)) throw new Error();
    $('arch').textContent = `Analisi importata: ${recs.length} partite lette, ${fresh} nuove per questo browser. Le altre c'erano già.`;
    setTimeout(showArchive, 2500);
  } catch { $('arch').textContent = 'Questo file non è un\'analisi esportata da questa pagina.'; }
});
function stop() {
  if (!run) return;
  run.ctrl.abort(); run.waiters.splice(0).forEach(w => w(null));
  msg('Fermato. Le partite già analizzate sono salvate: premi di nuovo "Trova le brilliant" per riprendere.');
}

/* ---------- Disegno dei risultati ---------- */
const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
// mark (solo analisi partita): casa selezionata e case dove il pezzo può andare
function boardHTML(fen, from, to, flip, badge = { t: '!!' }, mark = null) {
  const cells = [];
  fen.split(' ')[0].split('/').forEach((row, r) => {
    let c = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) { for (let k = 0; k < +ch; k++, c++) cells.push({ sq: 'abcdefgh'[c] + (8 - r), r, c }); }
      else { cells.push({ sq: 'abcdefgh'[c] + (8 - r), r, c, p: ch }); c++; }
    }
  });
  if (flip) cells.reverse();
  return `<div class="board${mark ? ' play' : ''}" aria-hidden="true">` + cells.map(x => {
    const cls = ((x.r + x.c) % 2 ? 'd' : 'l') + (x.sq === from || x.sq === to ? ' h' : '') +
      (mark ? (x.sq === mark.sel ? ' sel' : '') + (mark.dots?.has(x.sq) ? (x.p ? ' cap' : ' dot') : '') : '');
    if (mark) return `<span class="${cls}" data-sq="${x.sq}">${x.p ? `<b class="${x.p === x.p.toUpperCase() ? 'pw' : 'pb'}">${GLYPH[x.p.toLowerCase()]}︎</b>` : ''}${x.sq === to && badge ? `<i class="bb"${badge.c ? ` style="background:${badge.c};color:#fff"` : ''}>${badge.t}</i>` : ''}</span>`;
    const pc = x.p ? `<b class="${x.p === x.p.toUpperCase() ? 'pw' : 'pb'}">${GLYPH[x.p.toLowerCase()]}︎</b>` : '';
    return `<span class="${cls}">${pc}${x.sq === to && badge ? `<i class="bb"${badge.c ? ` style="background:${badge.c};color:#fff"` : ''}>${badge.t}</i>` : ''}</span>`;
  }).join('') + '</div>';
}
function card(b, plat) {
  const g = b.g, d = new Date(g.ts);
  const n = Math.ceil(b.ply / 2), num = b.ply % 2 ? `${n}.` : `${n}…`;
  const link = plat === 'lichess' ? `${g.url}#${b.ply}` : g.url;
  const res = { w: ['w', 'Vinta'], l: ['l', 'Persa'], d: ['', 'Patta'] }[g.res];
  return `<article class="card">${boardHTML(b.fen, b.from, b.to, g.color === 'b')}
   <div class="mv"><b>${esc(num)} ${esc(b.san)}<em>!!</em></b><span class="res ${res[0]}">${res[1]}</span></div>
   <div class="meta">Mossa di <strong>${esc(g.me || shown.user)}</strong> col ${g.color === 'w' ? 'Bianco' : 'Nero'}<br>contro ${esc(g.opp)}${g.oppR ? ' (' + esc(g.oppR) + ')' : ''}<br>${d.toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' })} · ${esc(TC_LABEL[g.tc] || g.tc)}</div>
   <div class="acts"><button type="button" data-rv="${esc(g.url)}" data-ply="${b.ply}">Analizza partita</button><a href="${esc(link)}" target="_blank" rel="noopener">Vedi ↗</a><button type="button" data-pgn="${esc(g.url)}">Copia PGN</button></div>
  </article>`;
}
/* ---------- Grafici di analisi ---------- */
const per100 = (b, g) => g ? (b / g * 100).toLocaleString('it-IT', { maximumFractionDigits: 1 }) : '0';
/* Filtri: ogni riga dei grafici è un pulsante che filtra le brilliant mostrate sotto.
   Un valore per tipo; tipi diversi si combinano (es. Apertura + Blitz). */
const mk = ts => { const d = new Date(ts); return d.getFullYear() * 12 + d.getMonth(); };
const mName = k => `${MONTHS[k % 12]} ${Math.floor(k / 12)}`;
const pieceOf = s => ({ K: 'Re', Q: 'Donna', R: 'Torre', B: 'Alfiere', N: 'Cavallo', O: 'Re' })[s[0]] || 'Pedone';
const phaseOf = b => { const n = Math.ceil(b.ply / 2); return n <= 15 ? 'Apertura' : n <= 35 ? 'Mediogioco' : 'Finale'; };
const RES_OF = { w: 'Vinte', d: 'Patte', l: 'Perse' };
const FK = {
  y: { t: 'Anno', f: b => new Date(b.g.ts).getFullYear() },
  m: { t: 'Mese', f: b => mk(b.g.ts), lab: k => mName(+k) },
  tc: { t: 'Cadenza', f: b => b.g.tc, lab: k => TC_LABEL[k] || k },
  pc: { t: 'Pezzo', f: b => pieceOf(b.san) },
  ph: { t: 'Fase', f: phaseOf },
  co: { t: 'Colore', f: b => b.g.color, lab: k => k === 'w' ? 'Bianco' : 'Nero' },
  es: { t: 'Esito', f: b => RES_OF[b.g.res] },
};
const sel = new Map();          // tipo -> valore (stringa)
let selUser = '';
const closed = new Set();       // id delle sezioni anno/mese compresse
const isSel = (k, v) => sel.get(k) === String(v);
const fAttr = (k, v, label, tip) => `data-fk="${k}" data-fv="${esc(String(v))}" aria-pressed="${isSel(k, v)}" title="${esc(tip || label)} · clic: mostra solo queste brilliant"`;
function hbars(rows, fk) {
  const max = Math.max(1e-9, ...rows.map(r => r.v));
  return rows.map(r => `<button type="button" class="hb${isSel(fk, r.key) ? ' on' : ''}" ${fAttr(fk, r.key, r.label)}><span>${esc(r.label)}</span><span class="track"><i style="width:${(r.v / max * 100).toFixed(1)}%"></i></span><span>${esc(r.text)}${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</span></button>`).join('');
}
function rateRows(keys, keyOf, labelOf, list, games) {
  return keys.map(k => {
    const b = list.filter(x => keyOf(x.g) === k).length, g = games.filter(x => keyOf(x) === k).length;
    return { key: k, label: labelOf(k), v: g ? b / g : 0, text: `${per100(b, g)} / 100`, sub: `${b} su ${g} partite` };
  }).filter(r => r.sub !== '0 su 0 partite');
}
function charts(list, games) {
  if (!games.length) return '';
  // linea del tempo mese per mese, dalla prima all'ultima partita analizzata
  const gm = new Map(), bm = new Map();
  for (const g of games) gm.set(mk(g.ts), (gm.get(mk(g.ts)) || 0) + 1);
  for (const b of list) bm.set(mk(b.g.ts), (bm.get(mk(b.g.ts)) || 0) + 1);
  const lo = Math.min(...gm.keys()), hi = Math.max(...gm.keys());
  const months = []; for (let k = lo; k <= hi; k++) months.push(k);
  const tmax = Math.max(1, ...bm.values());
  const best = [...bm].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
  const step = months.length > 36 ? 12 : months.length > 12 ? 3 : 1;
  const tl = `<div class="tl${sel.has('m') ? ' has-on' : ''}" aria-label="Brilliant per mese">${months.map(k => {
      const b = bm.get(k) || 0, g = gm.get(k) || 0;
      return `<button type="button" class="${isSel('m', k) ? 'on' : ''}" ${fAttr('m', k, mName(k), `${mName(k)}: ${b} brilliant su ${g} partite`)} aria-label="${mName(k)}: ${b} brilliant su ${g} partite"><i${b ? ` style="height:${(b / tmax * 100).toFixed(1)}%"` : ' class="z"'}></i></button>`;
    }).join('')}</div><div class="tlx">${months.map((k, i) => `<span>${(k % 12) % step === 0 || i === 0 ? (step === 12 || k % 12 === 0 || i === 0 ? Math.floor(k / 12) : MONTHS[k % 12].slice(0, 3)) : ''}</span>`).join('')}</div>`;
  const yearsK = [...new Set(games.map(g => new Date(g.ts).getFullYear()))].sort((a, b) => b - a);
  const countBy = (arr, f, keys) => keys.map(k => ({ key: k, label: k, v: arr.filter(x => f(x) === k).length })).map(r => ({ ...r, text: String(r.v) }));
  const brGames = [...new Map(list.map(b => [b.g.url, b.g])).values()];
  return `<section class="charts"><h2>Grafici di analisi</h2><p>Calcolati sulle ${games.length} partite analizzate ${esc(shown.label)}, con le cadenze scelte. <strong>Clicca un dato</strong> per vedere solo quelle brilliant; clicca di nuovo per toglierlo.</p><div class="cg">
   <div class="cc wide"><h3>Brilliant mese per mese</h3>${tl}<p class="note">${best ? `Mese migliore: ${mName(best[0])} con ${best[1]} brilliant.` : 'Nessuna brilliant per ora.'} Clicca una colonna per vedere le brilliant di quel mese.</p></div>
   <div class="cc"><h3>Frequenza per anno</h3>${hbars(rateRows(yearsK, g => new Date(g.ts).getFullYear(), String, list, games), 'y')}<p class="note">Brilliant ogni 100 partite.</p></div>
   <div class="cc"><h3>Frequenza per cadenza</h3>${hbars(rateRows(['bullet', 'blitz', 'rapid', 'slow', 'daily'], g => g.tc, k => TC_LABEL[k], list, games), 'tc')}<p class="note">Brilliant ogni 100 partite.</p></div>
   <div class="cc"><h3>Pezzo protagonista</h3>${hbars(countBy(list, b => pieceOf(b.san), ['Donna', 'Torre', 'Alfiere', 'Cavallo', 'Pedone', 'Re']).filter(r => r.v), 'pc')}<p class="note">Il pezzo che ha giocato la mossa brillante.</p></div>
   <div class="cc"><h3>Fase della partita</h3>${hbars(countBy(list, phaseOf, ['Apertura', 'Mediogioco', 'Finale']), 'ph')}<p class="note">Apertura: mosse 1–15 · mediogioco: 16–35 · finale: dalla 36.</p></div>
   <div class="cc"><h3>Colore</h3>${hbars(rateRows(['w', 'b'], g => g.color, k => k === 'w' ? 'Bianchi' : 'Neri', list, games), 'co')}<p class="note">Brilliant ogni 100 partite con ciascun colore.</p></div>
   <div class="cc"><h3>Esito delle partite con brilliant</h3>${hbars(countBy(brGames, g => RES_OF[g.res], ['Vinte', 'Patte', 'Perse']), 'es')}<p class="note">Su ${brGames.length} ${brGames.length === 1 ? 'partita' : 'partite'} con almeno una brilliant.</p></div>
  </div></section>`;
}
let renderT = 0, lastR = ['', ''];
function render(user, plat) {
  lastR = [user, plat];
  clearTimeout(renderT);
  renderT = setTimeout(() => draw(user, plat), 250);
}
function draw(user, plat) {
    const all = shown.list.slice().sort((a, b) => b.g.ts - a.g.ts || b.ply - a.ply);
    const out = $('out');
    if (selUser !== shown.user) { sel.clear(); selUser = shown.user; }
    if (!all.length) {
      if (!run && !shown.games.length) { out.innerHTML = `<div class="empty"><h2>Nessuna partita analizzata</h2>Premi "Trova le brilliant" per analizzare le partite di ${esc(user)} ${esc(shown.label)}. Ogni partita viene salvata nell'archivio appena è pronta.</div>`; return; }
      out.innerHTML = `<div class="empty"><h2>${run ? 'Ancora nessuna brilliant' : 'Nessuna brilliant trovata'}</h2>${run ? 'Le brilliant compaiono qui man mano che le partite vengono analizzate, dalla più recente alla più vecchia.' : `Brilliant Chess non ha giudicato brilliant nessuna delle mosse di ${esc(user)} nelle ${shown.games.length} partite analizzate ${esc(shown.label)}. Prova ad ampliare periodo o cadenze.`}</div>`;
      return;
    }
    const byYear = arr => {
      const years = new Map();
      for (const b of arr) {
        const d = new Date(b.g.ts), y = d.getFullYear(), m = d.getMonth();
        if (!years.has(y)) years.set(y, new Map());
        const ms = years.get(y); if (!ms.has(m)) ms.set(m, []); ms.get(m).push(b);
      }
      return years;
    };
    const counts = [...byYear(all)].map(([y, ms]) => [y, [...ms.values()].reduce((s, a) => s + a.length, 0)]);
    const max = Math.max(...counts.map(c => c[1]));
    const games = new Set(all.map(b => b.g.url)).size, nAll = shown.games.length;
    let h = `<section class="sum"><div class="big num">${all.length}<small>mosse brilliant di <strong>${esc(user)}</strong> ${esc(shown.label)}<br>in ${games} ${games === 1 ? 'partita' : 'partite'} su ${nAll} analizzate</small></div>
      <div class="yrs">${counts.map(([y, c]) => `<button type="button" class="yr${isSel('y', y) ? ' on' : ''}" ${fAttr('y', y, String(y))}><span>${y}</span><span class="track"><i style="width:${(c / max * 100).toFixed(1)}%"></i></span><span>${c}</span></button>`).join('')}</div></section>`;
    h += charts(all, shown.games);
    // brilliant che rispettano tutti i filtri scelti
    const list = all.filter(b => [...sel].every(([k, v]) => String(FK[k].f(b)) === v));
    const years = byYear(list);
    const chips = [...sel].map(([k, v]) => `<button type="button" class="chip" data-fk="${k}" data-fv="${esc(v)}" title="Togli questo filtro">${FK[k].t}: <b>${esc(FK[k].lab ? FK[k].lab(v) : v)}</b> ✕</button>`).join('');
    h += `<section class="fbar" id="fbar"><h2>${sel.size ? `${list.length} ${list.length === 1 ? 'brilliant' : 'brilliant'} su ${all.length}` : 'Tutte le brilliant'}</h2>
      <div class="chips">${chips}${sel.size ? '<button type="button" class="chip clr" data-fclear>Mostra tutte</button>' : '<span class="hint">Clicca un dato nei grafici per filtrare.</span>'}</div>
      <div class="fold"><button type="button" data-fold="1">Comprimi tutto</button><button type="button" data-fold="0">Espandi tutto</button></div></section>`;
    if (!list.length) h += `<div class="empty">Nessuna brilliant con questi filtri.</div>`;
    for (const [y, ms] of years) {
      const c = [...ms.values()].reduce((s, a) => s + a.length, 0);
      h += `<details class="year" id="y${y}" data-id="y${y}"${closed.has('y' + y) ? '' : ' open'}><summary><h2>${y} <small>${c} brilliant</small></h2></summary>`;
      for (const [m, arr] of ms) {
        const id = `m${y}-${m}`;
        h += `<details class="month" data-id="${id}"${closed.has(id) ? '' : ' open'}><summary><h3>${MONTHS[m]} <small>· ${arr.length}</small></h3></summary><div class="grid">${arr.map(b => card(b, plat)).join('')}</div></details>`;
      }
      h += '</details>';
    }
    out.innerHTML = h;
}
/* ---------- Analisi gratuita della partita (tutte le mosse, regole di Brilliant Chess) ---------- */
const RT = {
  brilliant: ['Brillante', '!!', '#1baca6'], great: ['Ottima', '!', '#5b8bb0'], best: ['Migliore', '★', '#6f9e3c'],
  excellent: ['Eccellente', '✓', '#81b64c'], good: ['Buona', '✓', '#8a9f82'], book: ['Teoria', '≡', '#a88865'],
  inaccuracy: ['Imprecisione', '?!', '#d9a72e'], mistake: ['Errore', '?', '#e6812c'], miss: ['Occasione persa', '×', '#e5604f'],
  blunder: ['Grave errore', '??', '#ca3431'], forced: ['Forzata', '→', '#8a9f82'],
};
let openingsP = null;
const getOpenings = () => openingsP ??= fetch(OPENINGS).then(r => r.json()).catch(e => { openingsP = null; throw e; });
async function cacheGet(key) {
  try { const d = await db(); return await new Promise((res, rej) => { const q = d.transaction('games').objectStore('games').get(key); q.onsuccess = () => res(q.result); q.onerror = () => rej(q.error); }); } catch { return null; }
}
// valutazione dal punto di vista del Bianco; stm = chi deve muovere nella posizione valutata
function whiteEval(e, stm) {
  const s = stm === 'w' ? 1 : -1;
  if (!e || !e.length) return { v: 0, t: '–' };
  if (e[0] === 'mate') {
    if (e[1] === undefined) return { v: -s * 10, t: 'matto' };
    const n = Number(e[1]); return { v: s * Math.sign(n) * 10, t: `${s * n > 0 ? '+' : '−'}M${Math.abs(n)}` };
  }
  const v = Number(e[1]) / 100 * s;
  return { v: Math.max(-10, Math.min(10, v)), t: `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(1)}` };
}
let rv = null;
// analisi salvata per motore e profondità: ogni profondità ha la sua, cambiarla non cancella le altre
const revKey = f => `${f.engKey}|${f.depth}`;
const getRev = (rec, f) => rec?.revs?.[revKey(f)] || (rec?.rev && rec.rev.eng === f.engKey && rec.rev.depth === f.depth ? rec.rev : null);
const withRev = (rec, f, rev) => {
  const revs = { ...(rec.revs || {}) };
  if (rec.rev) revs[revKey({ engKey: rec.rev.eng, depth: rec.rev.depth })] ??= rec.rev; // analisi salvate prima di questa versione
  revs[revKey(f)] = rev;
  return { ...rec, rev, revs };
};
// scelta della profondità ogni volta che si apre un'analisi
function syncDepthSel() {
  const sel = $('rvDepth'), d = String(rv.f.depth);
  if (![...sel.options].some(o => o.value === d)) sel.add(new Option(`profondità ${d}`, d));
  sel.value = d;
  const n = $('rvDNote'), diff = rv.f.depth !== rv.scanDepth;
  n.hidden = !diff;
  n.textContent = diff ? `La ricerca delle brilliant è stata fatta a profondità ${rv.scanDepth}: a una profondità diversa alcuni giudizi, anche quello della brilliant, possono cambiare.` : '';
}
$('rvDepth').addEventListener('change', () => {
  if (!rv) return;
  openReview(rv.item.g.url, rv.ply, +$('rvDepth').value);
});
async function openReview(url, ply, depthOv) {
  const item = shown.list.find(x => x.g.url === url && x.ply === ply) || shown.list.find(x => x.g.url === url);
  if (!item?.g.pgn || !Chess) return;
  const f = readForm(), scanDepth = f.depth;
  if (depthOv) f.depth = depthOv;
  const c = new Chess(); c.loadPgn(item.g.pgn.replace(/^%.*/gm, ''));
  const H = c.history({ verbose: true }), hd = c.header();
  rv?.ctrl.abort(); endLive(rv);
  rv = { H, item, ply, f, why: {}, flip: item.g.color === 'b', moves: [], e0: null, pv: [], lineReq: {}, alt: null, v: null, pick: null, scanDepth, ctrl: new AbortController(), white: hd.White || 'Bianco', black: hd.Black || 'Nero' };
  $('rvT').textContent = `${rv.white} – ${rv.black} · ${new Date(item.g.ts).toLocaleDateString('it-IT', { day: 'numeric', month: 'long', year: 'numeric' })}`;
  syncDepthSel(); if (!$('rv').open) $('rv').showModal(); drawReview();
  const rec = await cacheGet(item.k);
  const sv = getRev(rec, f);
  if (sv && sv.moves.length === H.length) {
    rv.moves = sv.moves; rv.e0 = sv.e0; rv.pv = sv.pvs || []; $('rvProg').textContent = `Analisi salvata (${f.eng.name}, profondità ${f.depth}).`; drawReview(); return;
  }
  const me = rv, signal = me.ctrl.signal;
  /* Analisi in parallelo. Le posizioni sono 0..L (0 = iniziale, p = dopo la mossa p).
     - Se la ricerca delle brilliant ha salvato le valutazioni, la prima parte è già pronta ed è identica.
     - Altrimenti il primo motore analizza in ordine dalla posizione iniziale fino alla brilliant compresa,
       esattamente come l'analisi completa: la brilliant della scheda resta la stessa.
     - Il resto della partita è diviso fra gli altri motori, a blocchi di posizioni consecutive. */
  const L = H.length, E = new Array(L + 1);
  const st = rec?.ev;
  if (st && st.eng === f.engKey && st.depth === f.depth) st.list.forEach((x, p) => { if (p <= L && x) E[p] = x; });
  let known = 0; while (known <= L && E[known]) known++;
  const bmax = Math.max(0, ...shown.list.filter(x => x.k === item.k).map(x => x.ply));
  if (known <= bmax) { E.fill(undefined); known = 0; }
  const info = H.map(m => {
    const c = new Chess(m.after), mate = c.isCheckmate();
    return { mate, over: c.isGameOver(), sac: mate || m.promotion ? false : isSacrifice(m), forced: mate ? false : isForced(m) };
  });
  info.forEach((x, i) => { if (x.mate) E[i + 1] = { e: ['mate'] }; });
  const todo = [];
  for (let p = known; p <= L; p++) if (!E[p]) todo.push(p);
  let ws = [], failed = false, openings, done = 0;
  const rate = () => {
    while (me.moves.length < L) {
      const i = me.moves.length;
      if (!E[0] || !E[i + 1]) break;
      const m = H[i], x = info[i];
      const prev = []; for (let k = 0; k < 4 && i - k >= 0; k++) prev.push(E[i - k].e);
      const prevBest = i === 0 ? uciToSan(E[0].u, H[0].before) : info[i - 1].over ? '' : uciToSan(E[i].u, H[i - 1].after);
      const prevSac = i === 0 ? false : info[i - 1].sac;
      const r = x.forced ? 'forced' : rateFull(E[i + 1].e, prev, prevBest, m.san, m.after, m.color, x.sac, prevSac, openings);
      me.moves.push({ r, e: E[i + 1].e, b: prevBest });
    }
    me.e0 = E[0]?.e ?? null;
    E.forEach((x, p) => { if (x && me.pv[p] === undefined && (x.p || x.e?.[0] === 'mate')) me.pv[p] = x.p || []; });
  };
  try {
    $('rvProg').textContent = `Preparo ${f.eng.name}…`;
    let files;
    [files, openings] = await Promise.all([loadEngineParts(f.eng), getOpenings()]);
    rate();
    if (todo.length) {
      const par = f.par || loadTune()?.good || tunedEngines();
      const want = Math.max(1, Math.min(run ? Math.ceil(par / 2) : par, todo.length));
      ws = await takeEngines(f, files, want);
      if (signal.aborted) return;
      // blocchi di posizioni consecutive (la tabella hash di un motore aiuta la posizione successiva)
      const split = (list, k) => [...Array(k).keys()].map(i => list.slice(Math.floor(list.length * i / k), Math.floor(list.length * (i + 1) / k))).filter(c => c.length);
      let chunks;
      if (known === 0 && ws.length > 1) {
        const after = todo.findIndex(p => p > bmax);
        const first = after < 0 ? todo : todo.slice(0, Math.max(after, Math.ceil(todo.length / ws.length)));
        chunks = [first, ...split(todo.slice(first.length), ws.length - 1)];
      } else chunks = split(todo, ws.length);
      const show = () => { if (rv === me) { $('rvProg').textContent = `Analisi con ${f.eng.name}, profondità ${f.depth}, ${chunks.length} ${chunks.length > 1 ? 'motori in parallelo' : 'motore'}: posizione ${done} di ${todo.length}…`; drawReview(); } };
      show();
      const results = await Promise.allSettled(chunks.map(async (chunk, i) => {
        const w = ws[i];
        w.postMessage('stop'); w.postMessage('ucinewgame'); await waitTillReady(w, signal);
        for (const p of chunk) {
          if (signal.aborted) throw new Error('canceled');
          const r = await analyzeFen(w, p === 0 ? H[0].before : H[p - 1].after, f.depth, signal);
          E[p] = { e: r.staticEval, u: r.uci, p: r.pv };
          done++; rate(); show();
        }
      }));
      const bad = results.find(x => x.status === 'rejected');
      if (bad) { failed = bad.reason?.message !== 'canceled'; throw bad.reason; }
    }
    rate();
    if (rec && me.moves.length === L) { const cur = await cacheGet(item.k) || rec; await cachePut(withRev(cur, f, { eng: f.engKey, depth: f.depth, e0: me.e0, moves: me.moves, pvs: me.pv })); }
    if (rv === me) { $('rvProg').textContent = `Analisi completata e salvata (${f.eng.name}, profondità ${f.depth}).`; drawReview(); }
  } catch (err) {
    if (rv === me && !signal.aborted) $('rvProg').textContent = 'Analisi interrotta: ' + (err.message === 'engine' ? 'il motore non si è caricato.' : err.message);
  } finally {
    if (failed) ws.forEach(w => w.terminate()); else giveEngines(f.engKey, ws);
  }
}
/* ---------- Spiegazione di una brilliant ----------
   Le cifre vengono dalle stesse valutazioni e dalle stesse soglie che hanno deciso la brilliant (regole di Brilliant Chess).
   Il motore serve solo per la linea migliore e per mostrare cosa succede se l'avversario accetta il sacrificio. */
const PIECE = { p: 'il pedone', n: 'il cavallo', b: "l'alfiere", r: 'la torre', q: 'la donna', k: 'il re' };
const PVAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const fmtNum = x => (Math.round(x * 10) / 10).toLocaleString('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const moveNum = (i, H) => { const n = Math.ceil((i + 1) / 2); return H[i].color === 'w' ? `${n}.` : `${n}…`; };
// sequenza di mosse UCI in notazione italiana numerata a partire da una posizione
function lineSan(fen, ucis, max = 8) {
  if (!ucis?.length) return '';
  const c = new Chess(fen), parts = [];
  let n = Number(fen.split(' ')[5]) || 1, side = fen.split(' ')[1];
  for (const u of ucis.slice(0, max)) {
    let mv; try { mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { break; }
    parts.push(side === 'w' ? `${n}. ${mv.san}` : parts.length ? mv.san : `${n}… ${mv.san}`);
    if (side === 'b') n++;
    side = side === 'w' ? 'b' : 'w';
  }
  return parts.join(' ');
}
function explainBrilliant(i) {
  const { H, moves } = rv, m = H[i], col = m.color === 'w' ? 'Bianco' : 'Nero';
  const evAt = k => k === 0 ? rv.e0 : moves[k - 1]?.e;
  const stmAt = k => k === 0 ? H[0].color : invertColor(H[k - 1].color);
  const pawns = k => { const e = evAt(k); if (!e || e[0] === 'mate' || e[1] === undefined) return null; return Number(e[1]) / 100 * (stmAt(k) === 'w' ? 1 : -1); };
  // pedoni persi dalla mossa j per chi l'ha giocata (come evaluationDiff / prevDiff di Brilliant Chess)
  const loss = j => { if (j < 0) return null; const a = pawns(j), b = pawns(j + 1); if (a === null || b === null) return null; return H[j].color === 'w' ? a - b : b - a; };
  const bad = d => d !== null && d >= 0.8;
  const out = [];
  const pcs = sacrificedPieces(m);
  if (pcs.length) out.push(`<p><b>Il sacrificio.</b> Con ${esc(moveNum(i, H))} ${esc(m.san)} il ${col} lascia ${pcs.map(p => `${PIECE[p.type]} in ${p.square}`).join(' e ')} alla mercé dell'avversario: ${pcs.length > 1 ? 'possono' : 'può'} essere ${pcs.length > 1 ? 'catturati' : 'catturat' + (['r', 'q'].includes(pcs[0].type) ? 'a' : 'o')} senza un compenso immediato, anche se ${pcs.length > 1 ? 'si potevano' : 'si poteva'} salvare.</p>`);
  const after = evAt(i + 1);
  if (after?.[0] === 'mate' && after[1] !== undefined) {
    out.push(`<p><b>Perché è brilliant.</b> Il sacrificio porta a uno scacco matto forzato in ${Math.abs(Number(after[1]))} ${Math.abs(Number(after[1])) === 1 ? 'mossa' : 'mosse'}: per Brilliant Chess un sacrificio che avvia (o prosegue) un matto forzato è brilliant.</p>`);
  } else {
    const my = loss(i), o1 = loss(i - 1), me2 = loss(i - 2), o3 = loss(i - 3);
    const opp = bad(o1) ? { j: i - 1, d: o1 } : (!bad(me2) && bad(o3)) ? { j: i - 3, d: o3 } : null;
    const keep = my === null ? '' : my <= 0.05 ? 'non perde nulla rispetto alla posizione precedente' : `perde solo ${fmtNum(my)} ${my === 1 ? 'pedone' : 'pedoni'} di valutazione`;
    out.push(`<p><b>Perché è brilliant.</b> È un sacrificio e allo stesso tempo una delle mosse migliori: ${keep} (la soglia di Brilliant Chess è 0,4).` +
      (opp ? ` Inoltre sfrutta un errore dell'avversario: con ${esc(moveNum(opp.j, H))} ${esc(H[opp.j].san)} il ${opp.j % 2 ? 'Nero' : 'Bianco'} aveva perso ${fmtNum(opp.d)} pedoni di valutazione.` : '') + '</p>');
  }
  const it = s => s.replace('.', ',');
  const tb = it(whiteEval(evAt(i), stmAt(i)).t), ta = it(whiteEval(after, stmAt(i + 1)).t);
  out.push(`<p><b>Valutazione.</b> Prima della mossa ${esc(tb)}, dopo ${esc(ta)} <span class="hint">(+ = vantaggio del Bianco, − = del Nero)</span>.</p>`);
  const w = rv.why[i];
  if (!w) out.push('<p class="hint">Calcolo la linea migliore e cosa succede se il sacrificio viene accettato…</p>');
  else if (w.err) out.push(`<p class="hint">${esc(w.err)}</p>`);
  else {
    if (w.pv?.length && !rv.pv[i + 1]?.length) out.push(`<p><b>La linea di Stockfish dopo la mossa.</b> ${esc(lineSan(m.after, w.pv))}</p>`);
    if (w.acc) out.push(`<p><b>Se l'avversario accetta il sacrificio</b> con ${esc(lineSan(m.after, [w.acc.u]))}: ${w.acc.p?.length ? `${esc(lineSan(w.acc.fen, w.acc.p))}, e la` : 'la'} valutazione è ${esc(it(whiteEval(w.acc.e, m.color).t))}.</p>`);
  }
  return out.join('');
}
// parte del motore: linea migliore dopo la brilliant e risposta alla cattura del pezzo sacrificato
async function loadWhy(i) {
  const me = rv; if (!me || me.why[i] !== undefined) return;
  me.why[i] = null;
  const { H, f } = me, m = H[i], key = `${f.engKey}|${f.depth}|${i}`;
  let w = null;
  try {
    const rec = await cacheGet(me.item.k);
    if (rec?.why?.[key]) { me.why[i] = rec.why[key]; if (rv === me) drawReview(); return; }
    const files = await loadEngineParts(f.eng);
    [w] = await takeEngines(f, files, 1);
    const sig = me.ctrl.signal;
    w.postMessage('stop'); w.postMessage('ucinewgame'); await waitTillReady(w, sig);
    const res = {};
    if (!new Chess(m.after).isGameOver()) res.pv = (await analyzeFen(w, m.after, f.depth, sig)).pv;
    // la cattura più naturale del pezzo sacrificato: quella col pezzo che vale meno
    const pcs = sacrificedPieces(m), pos = new Chess(m.after);
    const caps = pos.moves({ verbose: true }).filter(x => pcs.some(p => p.square === x.to)).sort((a, b) => PVAL[a.piece] - PVAL[b.piece]);
    if (caps.length) {
      const cap = caps[0], fen = cap.after, u = cap.from + cap.to + (cap.promotion || '');
      const c2 = new Chess(fen);
      if (c2.isCheckmate()) res.acc = { u, fen, e: ['mate'], p: [] };
      else { const r = await analyzeFen(w, fen, f.depth, sig); res.acc = { u, fen, e: r.staticEval, p: r.pv }; }
    }
    me.why[i] = res;
    // si rilegge il record appena prima di scrivere: intanto l'analisi partita potrebbe aver salvato la sua parte
    const cur = await cacheGet(me.item.k);
    if (cur) await cachePut({ ...cur, why: { ...(cur.why || {}), [key]: res } });
  } catch (err) {
    me.why[i] = err.message === 'canceled' ? undefined : { err: 'Linea del motore non disponibile: ' + (err.message === 'engine' ? 'il motore non si è caricato.' : err.message) };
  } finally {
    if (w) giveEngines(f.engKey, [w]);
    if (rv === me) drawReview();
  }
}
/* ---------- Commento di ogni mossa: classificazione, mossa migliore e perché ----------
   Le valutazioni sono quelle che hanno deciso la classificazione; le linee sono le varianti principali di Stockfish
   (posizione prima della mossa = cosa si doveva giocare, posizione dopo = come risponde l'avversario). */
// catena di posizioni: k = posizione (0 = iniziale), la mossa j porta dalla posizione j alla j+1
function gameChain() {
  const { H, moves } = rv;
  return { ev: k => k === 0 ? rv.e0 : moves[k - 1]?.e, stm: k => k === 0 ? H[0].color : invertColor(H[k - 1].color), mv: j => H[j] };
}
// la partita fino alla posizione base, poi le mosse della variante
function varChain(v) {
  const g = gameChain(), L = v.list;
  return { ev: k => k <= v.base ? g.ev(k) : L[k - v.base - 1]?.e, stm: k => k <= v.base ? g.stm(k) : invertColor(L[k - v.base - 1].color), mv: j => j < v.base ? rv.H[j] : L[j - v.base] };
}
const mvNum = (i, mv) => { const n = Math.ceil((i + 1) / 2); return mv.color === 'w' ? `${n}.` : `${n}…`; };
function evalKit(ch = gameChain()) {
  const evAt = ch.ev, stmAt = ch.stm;
  const pawns = k => { const e = evAt(k); if (!e || e[0] === 'mate' || e[1] === undefined) return null; return Number(e[1]) / 100 * (stmAt(k) === 'w' ? 1 : -1); };
  const loss = j => { if (j < 0) return null; const a = pawns(j), b = pawns(j + 1); if (a === null || b === null) return null; return ch.mv(j).color === 'w' ? a - b : b - a; };
  // matto forzato nella posizione k: chi dà matto e in quante mosse
  const mateAt = k => { const e = evAt(k); if (e?.[0] !== 'mate' || e[1] === undefined) return null; const n = Number(e[1]); return { n: Math.abs(n), side: n > 0 ? stmAt(k) : invertColor(stmAt(k)) }; };
  return { evAt, stmAt, loss, mateAt };
}
const pedoni = d => `${fmtNum(d)} ${fmtNum(d) === '1,0' ? 'pedone' : 'pedoni'}`;
// mosse di una linea UCI con la posizione dopo ciascuna (per mostrarle sulla scacchiera)
function lineMoves(fen, ucis, max = 10) {
  const out = []; if (!ucis?.length) return out;
  const c = new Chess(fen);
  let n = Number(fen.split(' ')[5]) || 1, side = fen.split(' ')[1];
  for (const u of ucis.slice(0, max)) {
    let mv; try { mv = c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }); } catch { break; }
    out.push({ label: side === 'w' ? `${n}. ${mv.san}` : out.length ? mv.san : `${n}… ${mv.san}`, fen: c.fen(), from: mv.from, to: mv.to });
    if (side === 'b') n++;
    side = side === 'w' ? 'b' : 'w';
  }
  return out;
}
function lineHTML(i, tag, ms) {
  const al = rv.alt;
  return `<span class="rvline">${ms.map((x, k) => `<button type="button" data-alt="${tag}" data-k="${k}" class="${al && al.i === i && al.tag === tag && al.k === k ? 'cur' : ''}">${esc(x.label)}</button>`).join(' ')}</span>`;
}
// o (varianti): { ch, m, a, pvB, pvA, plain }; senza o, la mossa i della partita
function explainMove(i, o = {}) {
  const ch = o.ch || gameChain(), m = o.m || rv.H[i], a = o.a || rv.moves[i], who = m.color === 'w' ? 'il Bianco' : 'il Nero';
  const K = evalKit(ch), d = K.loss(i), mb = K.mateAt(i), ma = K.mateAt(i + 1);
  const best = a.b && a.b !== m.san ? a.b : '';
  const lost = d === null ? '' : d <= 0.05 ? 'non perde nulla' : `perde ${pedoni(d)} di valutazione`;
  const o1 = K.loss(i - 1), oppErr = o1 !== null && o1 >= 0.8 ? `${mvNum(i - 1, ch.mv(i - 1))} ${ch.mv(i - 1).san}` : '';
  const out = [];
  let s = '';
  switch (a.r) {
    case 'brilliant': s = 'Brilliant! È un sacrificio e allo stesso tempo una delle mosse migliori (regole di Brilliant Chess).'; break;
    case 'book': s = 'Mossa di teoria: la posizione è nel libro delle aperture.'; break;
    case 'forced': s = "Era l'unica mossa legale."; break;
    case 'best': s = 'È la mossa migliore secondo Stockfish.'; break;
    case 'excellent': s = `Quasi perfetta: ${lost || 'resta vicinissima alla migliore'}${best ? ` rispetto a ${best}, la scelta di Stockfish` : ''}.`; break;
    case 'good': s = `Buona mossa, ma non la migliore: ${lost || 'cede un po’ di vantaggio'}${best ? `. Stockfish preferiva ${best}` : ''}.`; break;
    case 'great': s = oppErr ? `Ottima: punisce subito l'errore dell'avversario (${oppErr}, che gli era costato ${pedoni(o1)}) ed è tra le mosse migliori.` : "Ottima: è la mossa giusta in un momento critico, quando l'alternativa costava cara."; break;
    case 'inaccuracy': s = `Imprecisione: ${lost}.${best ? ` La migliore era ${best}.` : ''}`; break;
    case 'mistake': s = `Errore: ${lost}.${best ? ` La migliore era ${best}.` : ''}`; break;
    case 'blunder': s = `Grave errore: ${lost || 'cambia il risultato della partita'}.${best ? ` La migliore era ${best}.` : ''}`; break;
    case 'miss': s = `Occasione persa: ${oppErr ? `l'avversario aveva sbagliato con ${oppErr} (−${fmtNum(o1)})` : 'c\'era un modo per approfittarne'}, ma questa mossa non ne approfitta${d !== null && d > 0.05 ? ` e ${lost}` : ''}.${best ? ` Si doveva giocare ${best}.` : ''}`; break;
  }
  if (s) out.push(`<p>${esc(s)}</p>`);
  if (m.san.endsWith('#')) out.push('<p><b>Scacco matto.</b></p>');
  else {
    const myMate = x => x && x.side === m.color;
    if (myMate(mb) && !myMate(ma)) out.push(`<p>${esc(who[0].toUpperCase() + who.slice(1))} aveva un matto forzato in ${mb.n} e se lo lascia sfuggire.</p>`);
    else if (myMate(ma)) out.push(`<p>Da qui c'è un matto forzato in ${ma.n}.</p>`);
    if (ma && !myMate(ma) && !(mb && !myMate(mb))) out.push(`<p>Concede all'avversario un matto forzato in ${ma.n}.</p>`);
  }
  const it = t => t.replace('.', ',');
  out.push(`<p class="hint">Valutazione: prima ${esc(it(whiteEval(K.evAt(i), K.stmAt(i)).t))}, dopo ${esc(it(whiteEval(K.evAt(i + 1), K.stmAt(i + 1)).t))} (+ = vantaggio del Bianco, − = del Nero).</p>`);
  // linee: cosa si doveva giocare e come risponde l'avversario
  const showBest = best && !['best', 'book', 'forced'].includes(a.r);
  const pvB = 'pvB' in o ? o.pvB : rv.pv[i], pvA = 'pvA' in o ? o.pvA : rv.pv[i + 1];
  // nelle varianti le linee sono testo: per provarle basta muovere i pezzi
  const showLine = (tag, fen, pv) => o.plain ? `<span class="rvline txt">${esc(lineSan(fen, pv, 10))}</span>` : lineHTML(i, tag, lineMoves(fen, pv));
  const vedi = (tag, t) => o.plain ? '' : `<button type="button" class="vedi" data-alt="${tag}" data-k="0">${t}</button>`;
  if (showBest) {
    if (pvB === undefined) out.push('<p class="hint">Calcolo la linea della mossa migliore…</p>');
    else if (pvB.length) out.push(`<p><b>Mossa migliore: ${esc(best)}.</b> ${vedi('b', 'Vedi')}<br>${showLine('b', m.before, pvB)}</p>`);
  }
  if (!m.san.endsWith('#')) {
    const bad = ['inaccuracy', 'mistake', 'blunder', 'miss'].includes(a.r);
    if (pvA === undefined) out.push('<p class="hint">Calcolo il seguito…</p>');
    else if (pvA.length) out.push(`<p><b>${bad ? 'Perché è un errore' : 'Il seguito'}:</b> ${bad ? `dopo ${esc(m.san)} l'avversario risponde così.` : 'la risposta migliore e come prosegue.'} ${vedi('a', bad ? 'Vedi perché' : 'Vedi')}<br>${showLine('a', m.after, pvA)}</p>`);
  }
  return out.join('');
}
// linee mancanti (analisi salvate prima di questa funzione): un motore, stessa profondità
async function loadLines(i) {
  const me = rv; if (!me || me.lineReq[i]) return;
  me.lineReq[i] = true;
  const { H, f } = me, L = H.length;
  const fenAt = p => p === 0 ? H[0].before : H[p - 1].after;
  const need = [i, i + 1].filter(p => p <= L && me.pv[p] === undefined);
  if (!need.length) return;
  let w = null;
  try {
    for (const p of need) if (new Chess(fenAt(p)).isGameOver()) me.pv[p] = [];
    const todo = need.filter(p => me.pv[p] === undefined);
    if (todo.length) {
      const files = await loadEngineParts(f.eng);
      [w] = await takeEngines(f, files, 1);
      const sig = me.ctrl.signal;
      w.postMessage('stop'); w.postMessage('ucinewgame'); await waitTillReady(w, sig);
      for (const p of todo) me.pv[p] = (await analyzeFen(w, fenAt(p), f.depth, sig)).pv || [];
    }
    const cur = await cacheGet(me.item.k);
    const cr = getRev(cur, f);
    if (cr) {
      const pvs = cr.pvs || [];
      for (const p of need) pvs[p] = me.pv[p];
      await cachePut(withRev(cur, f, { ...cr, pvs }));
    }
  } catch (err) {
    if (err.message === 'canceled') delete me.lineReq[i];
    else for (const p of need) if (me.pv[p] === undefined) me.pv[p] = [];
  } finally {
    if (w) giveEngines(f.engKey, [w]);
    if (rv === me) drawReview();
  }
}
/* ---------- Mosse alternative: si muovono i pezzi sulla scacchiera dell'analisi ----------
   rv.v = { base: posizione della partita da cui parte la variante, list: [mosse], k: mossa mostrata (0 = base) }.
   Ogni mossa viene valutata in diretta da un motore dedicato (profondità crescente fino a quella scelta),
   poi classificata con le stesse regole di Brilliant Chess usate per le mosse della partita. */
const baseFen = p => p === 0 ? rv.H[0].before : rv.H[p - 1].after;
function viewFen() {
  const v = rv.v;
  if (v && v.k > 0) return v.list[v.k - 1].after;
  return baseFen(v ? v.base : rv.ply);
}
const shownNode = me => me.v && me.v.k > 0 ? me.v.list[me.v.k - 1] : null;
function playMove(from, to) {
  const fen = viewFen(), c = new Chess(fen);
  const piece = c.get(from);
  const promo = piece?.type === 'p' && (to[1] === '8' || to[1] === '1') ? 'q' : undefined;
  let mv; try { mv = c.move({ from, to, promotion: promo }); } catch { return false; }
  const uci = from + to + (promo || '');
  rv.pick = null; rv.alt = null;
  let v = rv.v;
  // è la mossa giocata in partita: si va semplicemente avanti nella partita
  const gm = (!v || v.k === 0) ? rv.H[v ? v.base : rv.ply] : null;
  if (gm && gm.from + gm.to + (gm.promotion || '') === uci) { rv.v = null; goPly((v ? v.base : rv.ply) + 1); return true; }
  if (!v) v = rv.v = { base: rv.ply, list: [], k: 0 };
  // è già la mossa successiva della variante
  if (v.list[v.k]?.uci === uci) { v.k++; liveKick(rv); drawReview(); return true; }
  const mate = c.isCheckmate();
  const node = { san: mv.san, uci, from, to, color: mv.color, before: mv.before, after: mv.after,
    sac: mate || mv.promotion ? false : isSacrifice(mv), forced: mate ? false : isForced(mv), e: mate ? ['mate'] : null, pv: mate ? [] : null, live: null };
  v.list = v.list.slice(0, v.k); v.list.push(node); v.k++;
  liveKick(rv); drawReview();
  return true;
}
// classificazione di una mossa della variante (null finché mancano le valutazioni)
function rateNode(v, j) {
  const n = v.list[j]; if (!n.e || !rv.openings) return null;
  const ch = varChain(v), q = v.base + j;
  const prev = []; for (let k = 0; k < 4 && q - k >= 0; k++) { const e = ch.ev(q - k); if (k === 0 && !e) return null; prev.push(e || []); }
  const bestU = j === 0 ? null : v.list[j - 1].u;
  if (j > 0 && !v.list[j - 1].e) return null;
  const best = j === 0 ? (rv.moves[v.base]?.b ?? '') : (bestU ? uciToSan(bestU, n.before) : '');
  const prevMv = j === 0 ? (v.base > 0 ? rv.H[v.base - 1] : null) : v.list[j - 1];
  const prevSac = !prevMv ? false : j === 0 ? (new Chess(prevMv.after).isCheckmate() || prevMv.promotion ? false : isSacrifice(prevMv)) : prevMv.sac;
  const r = n.forced ? 'forced' : rateFull(n.e, prev, best, n.san, n.after, n.color, n.sac, prevSac, rv.openings);
  return { r, e: n.e, b: best };
}
// motore dedicato alle varianti: analizza prima la mossa mostrata, poi le altre ancora da valutare
function liveKick(me) {
  if (!me.openings && !me.openP) me.openP = getOpenings().then(o => { me.openings = o; if (rv === me) drawReview(); }).catch(() => {});
  const cur = me.liveCur;
  if (me.liveBusy) {
    const want = shownNode(me);
    const gone = cur && !me.v?.list.includes(cur);
    if (cur && (gone || (want && !want.e && want !== cur))) { cur.cut = true; me.liveW?.postMessage('stop'); }
    return;
  }
  if (me.v?.list.some(n => !n.e)) liveLoop(me);
}
async function liveLoop(me) {
  me.liveBusy = true;
  try {
    if (!me.liveW) {
      const files = await loadEngineParts(me.f.eng);
      const [w] = await takeEngines(me.f, files, 1);
      if (rv !== me) { giveEngines(me.f.engKey, [w]); return; }
      me.liveW = w; w.postMessage('stop'); w.postMessage('ucinewgame'); await waitTillReady(w, me.ctrl.signal);
    }
    for (;;) {
      if (rv !== me || !me.v) return;
      const want = shownNode(me);
      const node = want && !want.e ? want : me.v.list.find(n => !n.e);
      if (!node) return;
      me.liveCur = node; node.cut = false;
      const r = await liveSearch(me, node);
      me.liveCur = null;
      if (node.cut) { node.live = null; continue; }
      node.e = r.staticEval; node.u = r.uci; node.pv = r.pv || [];
      liveDraw(me);
    }
  } catch (err) {
    if (err.message !== 'canceled' && rv === me) { me.liveErr = err.message === 'engine' ? 'il motore non si è caricato.' : err.message; drawReview(); }
  } finally { me.liveBusy = false; me.liveCur = null; }
}
function liveSearch(me, node) {
  const w = me.liveW, sig = me.ctrl.signal;
  w.postMessage(`position fen ${node.after}`);
  w.postMessage(`go depth ${me.f.depth}`);
  return new Promise((res, rej) => {
    let se, pv;
    const read = e => {
      if (typeof e.data !== 'string') return;
      for (const l of e.data.split('\n')) {
        if (l.startsWith('info') && l.includes(' score ')) {
          const t = l.trim().split(/\s+/);
          se = formatStaticEval(l) ?? se; pv = formatPv(l) ?? pv;
          if (!node.cut) { node.live = { e: se, depth: +t[t.indexOf('depth') + 1], pv }; liveDraw(me); }
        } else if (l.startsWith('bestmove')) {
          done(); const u = l.trim().split(/\s+/)[1];
          res({ staticEval: se ?? [], uci: u && u !== '(none)' ? u : undefined, pv }); return;
        }
      }
    };
    const ab = () => { done(); rej(new Error('canceled')); };
    const done = () => { w.removeEventListener('message', read); sig.removeEventListener('abort', ab); };
    w.addEventListener('message', read); sig.addEventListener('abort', ab);
  });
}
function liveDraw(me) {
  if (me.drawT) return;
  me.drawT = setTimeout(() => { me.drawT = 0; if (rv === me) drawReview(); }, 120);
}
function endLive(me) {
  if (!me?.liveW) return;
  me.liveW.postMessage('stop'); giveEngines(me.f.engKey, [me.liveW]); me.liveW = null;
}
function explainNode(v, j) {
  const n = v.list[j], i = v.base + j, a = rateNode(v, j);
  const it = t => t.replace('.', ',');
  const stmAfter = invertColor(n.color);
  if (!a) {
    const L = n.live, D = rv.f.depth;
    const out = [`<h3><span class="rb live">…</span>${esc(mvNum(i, n))} ${esc(n.san)} · valutazione in diretta</h3>`];
    if (rv.liveErr) out.push(`<p class="hint">Motore non disponibile: ${esc(rv.liveErr)}</p>`);
    else if (L?.e) out.push(`<p><b class="liveev">${esc(it(whiteEval(L.e, stmAfter).t))}</b> <span class="hint">profondità ${L.depth || 0} di ${D}</span></p><div class="depthbar"><i style="width:${Math.min(100, (L.depth || 0) / D * 100)}%"></i></div>` +
      (L.pv?.length ? `<p><b>Linea:</b> <span class="rvline txt">${esc(lineSan(n.after, L.pv, 10))}</span></p>` : ''));
    else out.push(`<p class="hint">${n.e ? 'Aspetto la valutazione della posizione precedente…' : 'Avvio il motore…'}</p>`);
    return out.join('');
  }
  const pvB = j === 0 ? rv.pv[v.base] : v.list[j - 1].pv;
  return `<h3><span class="rb" style="background:${RT[a.r][2]}">${RT[a.r][1]}</span>${esc(mvNum(i, n))} ${esc(n.san)} · ${RT[a.r][0]} <small class="hint">&nbsp;variante</small></h3>` +
    explainMove(i, { ch: varChain(v), m: n, a, pvB: pvB ?? undefined, pvA: n.pv ?? undefined, plain: true });
}
function varBar(v) {
  const H = rv.H;
  const from = v.base === 0 ? 'dalla posizione iniziale' : `dopo ${mvNum(v.base - 1, H[v.base - 1])} ${H[v.base - 1].san}`;
  const ms = v.list.map((n, j) => {
    const a = rateNode(v, j), i = v.base + j;
    const lab = n.color === 'w' || j === 0 ? `${mvNum(i, n)} ${n.san}` : n.san;
    return `<button type="button" data-vk="${j + 1}" class="${v.k === j + 1 ? 'cur' : ''}">${a ? `<span class="rb" style="background:${RT[a.r][2]}">${RT[a.r][1]}</span>` : ''}${esc(lab)}</button>`;
  }).join(' ');
  return `<span class="varhd"><b>Variante</b> ${esc(from)}</span><span class="rvline">${ms}</span><button type="button" class="vedi" data-back>Torna alla partita</button>`;
}
function drawReview() {
  if (!rv) return;
  const { H, moves, ply } = rv;
  const m = ply > 0 ? H[ply - 1] : null, a = ply > 0 ? moves[ply - 1] : null;
  const fen = m ? m.after : H[0].before;
  // variante mostrata sulla scacchiera (mossa migliore o seguito), senza cambiare la mossa della partita
  let alt = rv.alt && m && rv.alt.i === ply - 1 ? rv.alt : null, altMv = null;
  if (alt) {
    const ms = lineMoves(alt.tag === 'b' ? m.before : m.after, rv.pv[ply - 1 + (alt.tag === 'b' ? 0 : 1)] || []);
    altMv = ms[Math.min(alt.k, ms.length - 1)]; if (!altMv) alt = rv.alt = null;
  }
  // pezzo selezionato per una mossa alternativa: case raggiungibili
  const v = rv.v, vn = v ? shownNode(rv) : null, va = vn ? rateNode(v, v.k - 1) : null;
  let mark = null;
  if (!altMv) {
    mark = { sel: rv.pick, dots: new Set() };
    if (rv.pick) { try { for (const x of new Chess(viewFen()).moves({ square: rv.pick, verbose: true })) mark.dots.add(x.to); } catch {} }
  }
  $('rvBoard').innerHTML = altMv ? boardHTML(altMv.fen, altMv.from, altMv.to, rv.flip, null)
    : vn ? boardHTML(vn.after, vn.from, vn.to, rv.flip, va ? { t: RT[va.r][1], c: RT[va.r][2] } : { t: '…', c: '#6b7d7a' }, mark)
    : boardHTML(fen, m?.from, m?.to, rv.flip, a ? { t: RT[a.r][1], c: RT[a.r][2] } : null, mark);
  $('rvBoard').classList.toggle('alt', !!altMv || !!vn);
  if (v) {
    $('rvNow').innerHTML = varBar(v);
    if (vn) {
      const why = $('rvWhy');
      why.hidden = false; why.style.borderLeftColor = va ? RT[va.r][2] : 'var(--mute)';
      why.innerHTML = explainNode(v, v.k - 1);
    }
  }
  else if (!m) $('rvNow').innerHTML = 'Posizione iniziale. <span class="hint">Muovi un pezzo per provare una mossa diversa.</span>';
  else if (altMv) $('rvNow').innerHTML = `<b>Variante: ${esc(altMv.label)}</b> <span class="hint">(non giocata)</span> <button type="button" class="vedi" data-back>Torna alla partita</button>`;
  else {
    const n = Math.ceil(ply / 2), num = ply % 2 ? `${n}.` : `${n}…`;
    const ev = a ? whiteEval(a.e, m.color === 'w' ? 'b' : 'w') : null;
    $('rvNow').innerHTML = `<b>${esc(num)} ${esc(m.san)}</b> ${a ? `<span class="rb" style="background:${RT[a.r][2]}">${RT[a.r][1]}</span>${RT[a.r][0]} · valutazione ${esc(ev.t)}${a.b && a.b !== m.san && !['best', 'book', 'forced', 'brilliant'].includes(a.r) ? ` · la migliore era <b>${esc(a.b)}</b>` : ''}` : '· in analisi…'}`;
  }
  // commento della mossa selezionata (per le brilliant, la spiegazione completa del sacrificio)
  const why = $('rvWhy');
  if (vn) { /* commento della variante già scritto sopra */ }
  else if (a) {
    const i = ply - 1;
    why.hidden = false;
    why.style.borderLeftColor = RT[a.r][2];
    if (a.r === 'brilliant') {
      why.innerHTML = `<h3><span class="rb" style="background:${RT.brilliant[2]}">!!</span>Perché ${esc(m.san)} è brilliant</h3>` + explainBrilliant(i) +
        (rv.pv[i + 1]?.length ? `<p><button type="button" class="vedi" data-alt="a" data-k="0">Vedi la linea sulla scacchiera</button><br>${lineHTML(i, 'a', lineMoves(m.after, rv.pv[i + 1]))}</p>` : '');
      if (rv.why[i] === undefined && moves.length === H.length) loadWhy(i);
    } else {
      why.innerHTML = `<h3><span class="rb" style="background:${RT[a.r][2]}">${RT[a.r][1]}</span>${esc(moveNum(i, H))} ${esc(m.san)} · ${RT[a.r][0]}</h3>` + explainMove(i);
    }
    if ((rv.pv[i] === undefined || rv.pv[i + 1] === undefined) && moves.length === H.length) loadLines(i);
  } else { why.hidden = true; why.innerHTML = ''; }
  // grafico della valutazione
  const pts = [whiteEval(rv.e0, 'w').v, ...moves.map((x, i) => whiteEval(x.e, H[i].color === 'w' ? 'b' : 'w').v)];
  const N = Math.max(1, H.length), X = i => (i / N * 100).toFixed(2), Y = v => (20 - v * 1.9).toFixed(2);
  $('rvGraph').innerHTML = `<path d="M0 40 ${pts.map((v, i) => `L${X(i)} ${Y(v)}`).join(' ')} L${X(pts.length - 1)} 40 Z" fill="#f2f2ee"/>
    <line x1="0" y1="20" x2="100" y2="20" stroke="#8a9" stroke-width=".3"/>
    ${moves.map((x, i) => ['brilliant', 'great', 'mistake', 'miss', 'blunder'].includes(x.r) ? `<circle cx="${X(i + 1)}" cy="${Y(pts[i + 1])}" r="1.1" fill="${RT[x.r][2]}" vector-effect="non-scaling-stroke"/>` : '').join('')}
    <line x1="${X(ply)}" y1="0" x2="${X(ply)}" y2="40" stroke="${RT.brilliant[2]}" stroke-width=".6"/>`;
  // riepilogo per giocatore
  const cnt = col => k => moves.filter((x, i) => x.r === k && H[i].color === col).length;
  const keys = Object.keys(RT).filter(k => moves.some(x => x.r === k));
  $('rvSum').innerHTML = `<tr><th></th><th>${esc(rv.white)}</th><th>${esc(rv.black)}</th></tr>` +
    keys.map(k => `<tr><td><span class="rb" style="background:${RT[k][2]}">${RT[k][1]}</span>${RT[k][0]}</td><td>${cnt('w')(k)}</td><td>${cnt('b')(k)}</td></tr>`).join('');
  // lista mosse
  let h = '';
  for (let i = 0; i < H.length; i += 2) {
    h += `<span>${i / 2 + 1}.</span>`;
    for (const j of [i, i + 1]) {
      if (j >= H.length) { h += '<i></i>'; continue; }
      const x = moves[j];
      h += `<button type="button" data-p="${j + 1}" class="${ply === j + 1 ? 'cur' : ''}">${x ? `<span class="rb" style="background:${RT[x.r][2]}">${RT[x.r][1]}</span>` : ''}${esc(H[j].san)}</button>`;
    }
  }
  $('rvMoves').innerHTML = h;
  const box = $('rvMoves'), cur = box.querySelector('.cur');
  if (cur && (cur.offsetTop < box.scrollTop || cur.offsetTop + cur.offsetHeight > box.scrollTop + box.clientHeight)) box.scrollTop = cur.offsetTop - box.clientHeight / 2;
}
function goPly(p) { if (!rv) return; rv.alt = null; rv.pick = null; rv.v = null; rv.ply = Math.max(0, Math.min(rv.H.length, p)); liveKick(rv); drawReview(); }
// avanti/indietro: dentro la variante si scorrono le sue mosse, altrimenti la partita
function stepPly(d) {
  if (!rv) return;
  const v = rv.v;
  if (!v) return goPly(rv.ply + d);
  rv.pick = null; rv.alt = null;
  if (d < 0 && v.k === 0) return goPly(v.base - 1);
  v.k = Math.max(0, Math.min(v.list.length, v.k + d));
  liveKick(rv); drawReview();
}
// clic sulla scacchiera: primo clic sceglie il pezzo, secondo clic la casa di arrivo
$('rvBoard').addEventListener('click', e => {
  if (!rv) return;
  if (rv.alt) { rv.alt = null; drawReview(); return; }
  const sq = e.target.closest('[data-sq]')?.dataset.sq; if (!sq) return;
  const c = new Chess(viewFen());
  if (rv.pick && rv.pick !== sq && c.moves({ square: rv.pick, verbose: true }).some(x => x.to === sq)) { playMove(rv.pick, sq); return; }
  const p = c.get(sq);
  rv.pick = p && p.color === c.turn() && rv.pick !== sq ? sq : null;
  drawReview();
});
// "Vedi": mostra sulla scacchiera la mossa migliore o il seguito; ogni mossa della linea si può cliccare
for (const id of ['rvWhy', 'rvNow']) $(id).addEventListener('click', e => {
  if (!rv) return;
  if (e.target.closest('[data-back]')) { if (rv.alt) { rv.alt = null; drawReview(); } else if (rv.v) goPly(rv.v.base); return; }
  const vk = e.target.closest('[data-vk]');
  if (vk && rv.v) { rv.v.k = +vk.dataset.vk; rv.pick = null; rv.alt = null; liveKick(rv); drawReview(); return; }
  const b = e.target.closest('[data-alt]'); if (!b) return;
  rv.alt = { i: rv.ply - 1, tag: b.dataset.alt, k: +b.dataset.k }; drawReview();
});
$('rvMoves').addEventListener('click', e => { const b = e.target.closest('button[data-p]'); if (b) goPly(+b.dataset.p); });
document.querySelector('.rvnav').addEventListener('click', e => {
  const n = e.target.closest('button')?.dataset.n; if (!n || !rv) return;
  if (n === 'prev' || n === 'next') return stepPly(n === 'prev' ? -1 : 1);
  goPly({ first: 0, last: rv.H.length }[n]);
});
$('rvGraph').addEventListener('click', e => { if (!rv) return; const r = $('rvGraph').getBoundingClientRect(); goPly(Math.round((e.clientX - r.left) / r.width * rv.H.length)); });
$('rv').addEventListener('keydown', e => {
  if (!rv) return;
  if (e.key === 'ArrowLeft') { stepPly(-1); e.preventDefault(); }
  if (e.key === 'ArrowRight') { stepPly(1); e.preventDefault(); }
});
$('rvX').addEventListener('click', () => $('rv').close());
$('rv').addEventListener('close', () => { rv?.ctrl.abort(); endLive(rv); rv = null; });

// sezioni anno/mese compresse: lo stato resta anche quando la pagina si aggiorna durante la ricerca
$('out').addEventListener('toggle', e => {
  const id = e.target.dataset?.id; if (!id) return;
  if (e.target.open) closed.delete(id); else closed.add(id);
}, true);
$('out').addEventListener('click', async e => {
  const fb = e.target.closest('[data-fk]');
  if (fb) {
    const k = fb.dataset.fk, v = fb.dataset.fv, adding = sel.get(k) !== v;
    if (adding) sel.set(k, v); else sel.delete(k);
    if (adding) for (const id of [...closed]) closed.delete(id); // mostra subito i risultati
    clearTimeout(renderT); draw(...lastR);
    if (adding) $('fbar')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    return;
  }
  if (e.target.closest('[data-fclear]')) { sel.clear(); clearTimeout(renderT); draw(...lastR); return; }
  const fo = e.target.closest('[data-fold]');
  if (fo) {
    const shut = fo.dataset.fold === '1';
    for (const d of $('out').querySelectorAll('details[data-id]')) d.open = !shut;
    return;
  }
  const rb = e.target.closest('button[data-rv]');
  if (rb) { openReview(rb.dataset.rv, +rb.dataset.ply); return; }
  const btn = e.target.closest('button[data-pgn]'); if (!btn) return;
  const b = shown.list.find(x => x.g.url === btn.dataset.pgn);
  try { await navigator.clipboard.writeText(b.g.pgn); btn.textContent = 'Copiato ✓'; }
  catch { btn.textContent = 'Copia non riuscita'; }
  setTimeout(() => btn.textContent = 'Copia PGN', 1800);
});

/* ---------- Avvio pagina ---------- */
const tuned = loadTune();
$('par').innerHTML = `<option value="0" selected>Automatico: misura questo dispositivo${tuned ? ` (ora ${tuned.good})` : ''}</option>` +
  [...Array(Math.max(deviceThreads, autoEngines)).keys()].map(i => `<option value="${i + 1}">${i + 1}</option>`).join('');
$('parHint').textContent = `Questo dispositivo: ${deviceThreads} thread del processore. In automatico il sito parte con ${tunedEngines()} motori, ` +
  `poi ne aggiunge e misura la velocità reale finché conviene (fino a ${Math.min(tuned?.ceiling ?? Infinity, deviceThreads - 1)}), e si ricorda il risultato. ` +
  `Il numero di motori non cambia le brilliant trovate.`;
try {
  const s = JSON.parse(localStorage.getItem('bf') || 'null');
  if (s) {
    $('user').value = s.user || '';
    document.querySelector(`[name=plat][value=${s.plat === 'lichess' ? 'lichess' : 'chesscom'}]`).checked = true;
    if ([12, 15, 18, 21].includes(s.depth)) $('depth').value = s.depth;
    const pr = document.querySelector(`[name=per][value="${['1', '3', '12'].includes(s.per) ? s.per : 'all'}"]`); if (pr) pr.checked = true;
    if (s.smart === false) $('smart').checked = false;
    if (ENGINES[s.eng2]) $('eng').value = s.eng2;
  }
} catch {}
$('f').addEventListener('submit', start);
for (const el of document.querySelectorAll('#f input, #depth, #eng, #tc input, #from, #to')) el.addEventListener(el.type === 'text' ? 'input' : 'change', showArchive);
showArchive();
$('stop').addEventListener('click', stop);
