#!/usr/bin/env node
// Builds the static dictionary shards in ../dict from three openly licensed sources:
//   EJDict-hand (CC0)            English → Japanese          https://github.com/kujirahand/EJDict
//   WordNet 3.0 (Princeton)       English definitions + irregular forms (*.exc)
//                                 npm: wndb-with-exceptions
//   CMUdict (BSD 2-clause)        US pronunciations → IPA     https://github.com/cmusphinx/cmudict
//
// Usage:
//   node tools/build-dict.mjs --ejdict <EJDict/src> --wordnet <WordNet dict dir> \
//        --exc <dir with *.exc> --cmudict <cmudict.dict> [--out dict]
//
// Output: dict/<shard>.json where shard = first two letters of the word ("_" for none),
// each file mapping word → { j: 和訳, p: IPA, d: [[pos, [definitions]]], l: [base forms] }.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const args = Object.fromEntries(process.argv.slice(2).reduce((a, v, i, all) => {
  if (v.startsWith('--')) a.push([v.slice(2), all[i + 1]]);
  return a;
}, []));
for (const k of ['ejdict', 'wordnet', 'exc', 'cmudict']) {
  if (!args[k]) { console.error('missing --' + k); process.exit(1); }
}
const OUT = path.resolve(args.out || 'dict');
const WORD = /^[a-z]+(?:'[a-z]+)?$/;            // what the reader can tap: plain words, optional apostrophe
const DEFS_PER_POS = 3;

const entries = new Map();                       // key → entry
const get = k => { let e = entries.get(k); if (!e) entries.set(k, e = {}); return e; };

/* ---------- EJDict ---------- */
// Lower-case headwords win over capitalised ones ("be" vs "Be" = beryllium); capitalised
// meanings are used only when the word has no lower-case headword.
const ejLower = new Map(), ejCased = new Map();
let ejCount = 0;
const tidyJa = m => {
  // grammar labels such as "〈C〉" sometimes stand alone between slashes: attach them to the next sense
  const out = [];
  let pending = '';
  for (const part of m.split(' / ').map(x => x.trim()).filter(Boolean)) {
    if (/^(〈[^〉]*〉|《[^》]*》)+$/.test(part)) { pending += part; continue; }
    out.push(pending + part); pending = '';
  }
  if (pending) out.push(pending);
  return out.join(' / ');
};
for (const f of fs.readdirSync(args.ejdict).filter(f => f.endsWith('.txt')).sort()) {
  for (const line of fs.readFileSync(path.join(args.ejdict, f), 'utf8').split('\n')) {
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    const meaning = tidyJa(line.slice(tab + 1).trim().replace(/[『』]/g, ''));
    if (!meaning) continue;
    for (const h of line.slice(0, tab).split(',')) {
      const head = h.trim();
      const k = head.toLowerCase();
      if (!WORD.test(k)) continue;
      const m = head === k ? ejLower : ejCased;
      m.set(k, m.has(k) ? m.get(k) + ' / ' + meaning : meaning);
      ejCount++;
    }
  }
}
for (const [k, v] of ejLower) get(k).j = v;
for (const [k, v] of ejCased) if (!ejLower.has(k)) get(k).j = v;

/* ---------- WordNet ---------- */
const POS = { noun: 'n', verb: 'v', adj: 'a', adv: 'r' };
const glossOf = new Map();                       // "pos:offset" → definition
for (const [file, p] of Object.entries(POS)) {
  for (const line of fs.readFileSync(path.join(args.wordnet, 'data.' + file), 'utf8').split('\n')) {
    if (!line || line.startsWith(' ')) continue;
    const bar = line.indexOf(' | ');
    if (bar < 0) continue;
    let g = line.slice(bar + 3).trim();
    const ex = g.search(/;\s*"/);                // examples follow the definition in quotes
    if (ex >= 0) g = g.slice(0, ex);
    g = g.replace(/\s+/g, ' ').replace(/;\s*$/, '').trim();
    if (g) glossOf.set(p + ':' + line.slice(0, 8), g);
  }
}
let wnCount = 0;
for (const [file, p] of Object.entries(POS)) {
  for (const line of fs.readFileSync(path.join(args.wordnet, 'index.' + file), 'utf8').split('\n')) {
    if (!line || line.startsWith(' ')) continue;
    const t = line.trim().split(' ');
    const lemma = t[0];
    if (!WORD.test(lemma)) continue;             // skips multi-word lemmas (they contain "_")
    const synCnt = Number(t[2]);
    const offsets = t.slice(t.length - synCnt);  // ordered by sense frequency
    const defs = [];
    for (const off of offsets) {
      const g = glossOf.get(p + ':' + off);
      if (g && !defs.includes(g)) defs.push(g);
      if (defs.length >= DEFS_PER_POS) break;
    }
    if (!defs.length) continue;
    const e = get(lemma);
    (e.d ||= []).push([p, defs]);
    wnCount++;
  }
}

/* ---------- irregular forms ---------- */
const lemmasOf = new Map();
const addForm = (form, base) => {
  if (!WORD.test(form) || !WORD.test(base) || form === base) return;
  const s = lemmasOf.get(form) || new Set();
  s.add(base);
  lemmasOf.set(form, s);
};
for (const f of ['noun', 'verb', 'adj', 'adv']) {
  const file = path.join(args.exc, f + '.exc');
  if (!fs.existsSync(file)) continue;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const [form, ...bases] = line.trim().split(/\s+/);
    for (const b of bases) addForm(form, b);
  }
}
// forms WordNet leaves out (function words)
const EXTRA = {
  be: ['am', 'is', 'are', 'was', 'were', 'been', 'being'],
  have: ['has', 'had', 'having'],
  do: ['does', 'did', 'done', 'doing'],
  i: ['me', 'my', 'mine', 'myself'], he: ['him', 'his', 'himself'], she: ['her', 'hers', 'herself'],
  we: ['us', 'our', 'ours', 'ourselves'], they: ['them', 'their', 'theirs', 'themselves'],
  you: ['your', 'yours', 'yourself', 'yourselves'], it: ['its', 'itself']
};
for (const [base, forms] of Object.entries(EXTRA)) for (const f of forms) addForm(f, base);
for (const [form, set] of lemmasOf) {
  const bases = [...set].filter(b => entries.has(b));
  if (bases.length) get(form).l = bases;
}

/* ---------- CMUdict → IPA ---------- */
const V = {
  AA: 'ɑ', AE: 'æ', AH: 'ʌ', AO: 'ɔ', AW: 'aʊ', AY: 'aɪ', EH: 'e', ER: 'ɚ', EY: 'eɪ',
  IH: 'ɪ', IY: 'i', OW: 'oʊ', OY: 'ɔɪ', UH: 'ʊ', UW: 'u'
};
const C = {
  B: 'b', CH: 'tʃ', D: 'd', DH: 'ð', F: 'f', G: 'ɡ', HH: 'h', JH: 'dʒ', K: 'k', L: 'l', M: 'm',
  N: 'n', NG: 'ŋ', P: 'p', R: 'r', S: 's', SH: 'ʃ', T: 't', TH: 'θ', V: 'v', W: 'w', Y: 'j', Z: 'z', ZH: 'ʒ'
};
// consonant clusters that can begin an English syllable (for placing the stress mark)
const ONSETS = new Set(['pl', 'pr', 'bl', 'br', 'tr', 'dr', 'kl', 'kr', 'ɡl', 'ɡr', 'fl', 'fr', 'θr', 'ʃr',
  'sp', 'st', 'sk', 'sm', 'sn', 'sl', 'sw', 'spl', 'spr', 'str', 'skr', 'skw', 'kw', 'tw', 'dw', 'ɡw', 'pj', 'bj', 'kj', 'fj', 'mj', 'hj', 'vj']);
function toIPA(phones) {
  const seg = phones.map(ph => {
    const m = ph.match(/^([A-Z]+)([0-2])?$/);
    if (!m) return null;
    const [, base, st] = m;
    if (V[base]) {
      let v = V[base];
      if (base === 'AH' && st === '0') v = 'ə';
      if (base === 'ER' && st !== '0') v = 'ɚ';
      return { v: true, s: v, st: st || '0' };
    }
    return C[base] ? { v: false, s: C[base] } : null;
  });
  if (seg.includes(null)) return '';
  const vowels = seg.filter(x => x.v).length;
  const out = seg.map(x => x.s);
  if (vowels > 1) {
    for (let i = seg.length - 1; i >= 0; i--) {
      if (!seg[i].v || seg[i].st === '0') continue;
      const mark = seg[i].st === '1' ? 'ˈ' : 'ˌ';
      let k = i;                                 // start of the consonant run before this vowel
      while (k > 0 && !seg[k - 1].v) k--;
      let j = i;
      if (k === 0) j = 0;                        // word-initial cluster belongs to the syllable
      else {
        // longest legal onset taken from the end of the run (a single consonant is always fine, except ŋ)
        for (let s = k; s < i; s++) {
          const cl = seg.slice(s, i).map(x => x.s).join('');
          if ((i - s === 1 && cl !== 'ŋ') || ONSETS.has(cl)) { j = s; break; }
        }
      }
      out[j] = mark + out[j];
    }
  }
  return '/' + out.join('') + '/';
}
const RULES = [
  ['ies', 'y'], ['ses', 's'], ['xes', 'x'], ['zes', 'z'], ['ches', 'ch'], ['shes', 'sh'], ['es', 'e'], ['es', ''], ['s', ''],
  ['men', 'man'], ['ied', 'y'], ['ed', 'e'], ['ed', ''], ['ing', 'e'], ['ing', ''],
  ['ier', 'y'], ['iest', 'y'], ['er', 'e'], ['er', ''], ['est', 'e'], ['est', ''], ['ily', 'y'], ['ly', '']
];
const isInflection = w => RULES.some(([suf, rep]) => {
  if (!w.endsWith(suf)) return false;
  const stem = w.slice(0, -suf.length);
  const ok = b => b.length >= 2 && entries.has(b) && (entries.get(b).j || entries.get(b).d);
  return ok(stem + rep) || (!rep && /([b-df-hj-np-tv-z])\1$/.test(stem) && ok(stem.slice(0, -1)));
});
let ipaCount = 0, formIpa = 0;
for (const line of fs.readFileSync(args.cmudict, 'utf8').split('\n')) {
  if (!line || line.startsWith(';;;')) continue;
  const body = line.replace(/\s+#.*$/, '').trim();
  const [w, ...ph] = body.split(/\s+/);
  if (!w || /\(\d+\)$/.test(w) || !WORD.test(w)) continue;   // keep the first (most common) pronunciation
  let e = entries.get(w);
  if (e && e.p) continue;
  if (!e) {
    if (!isInflection(w)) continue;              // pronunciation-only entry for "walked", "stayed", ...
    e = get(w); formIpa++;
  }
  const ipa = toIPA(ph);
  if (ipa) { e.p = ipa; ipaCount++; }
}

/* ---------- write shards ---------- */
const shardOf = k => (/[a-z]/.test(k[0]) ? k[0] : '_') + (/[a-z]/.test(k[1] || '') ? k[1] : '_');
const shards = new Map();
for (const [k, e] of [...entries].sort(([a], [b]) => (a < b ? -1 : 1))) {
  if (!e.j && !e.d && !e.l && !e.p) continue;
  const s = shardOf(k);
  if (!shards.has(s)) shards.set(s, {});
  shards.get(s)[k] = e;
}
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
let bytes = 0;
const hash = crypto.createHash('sha1');
for (const [s, obj] of shards) {
  const json = JSON.stringify(obj);
  bytes += Buffer.byteLength(json);
  hash.update(s).update(json);
  fs.writeFileSync(path.join(OUT, s + '.json'), json);
}
// list of shards for the app's "download for offline" button; version changes whenever data changes
fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({
  version: hash.digest('hex').slice(0, 12),
  bytes,
  shards: [...shards.keys()].sort()
}));
console.log(`EJDict headwords: ${ejCount}, WordNet lemma/pos: ${wnCount}, IPA: ${ipaCount} (inflected forms: ${formIpa}), irregular forms: ${lemmasOf.size}`);
console.log(`words: ${entries.size}, shards: ${shards.size}, total: ${(bytes / 1048576).toFixed(1)} MB`);
