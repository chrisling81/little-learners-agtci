# Little Learners shared audio (LLA) — natural voice, pure phonics sounds, better music

Pilot (Dec 2026): Phonic the Hedgehog (`/phonic-hedgehog/`) and Unicorn/Dino Phonics (`/phonics/`).
Source and tools live on the box in `/workspace/audio-shared`; the published runtime is `/audio-shared/llaudio.js` on the site.

## What a game loads
```html
<script src="../audio-shared/llaudio.js"></script>
<script>LLA.init({base:"./", shared:"../audio-shared/", musicBase:"./",
  musicMap:{"xx-title":"xx-title"}, packs:["phonemes-libby","xx-core"]});</script>
```
- **Voice packs** (`<game>/xx-*.js`): `LLA.addPack(name,{v:{normalisedText: base64mp3}, f:[["pre","which word is"],...], next:"part-2"})`.
  Lines are looked up by normalised text (lower case, punctuation stripped), split at sentence ends. "Frames" let one clip ("Which word is…") join a word clip ("neck").
  Lines with no clip (typed names, rare text) fall back to the game's own Web Speech function, per sentence.
- **Pure sounds** (`/audio-shared/phonemes-libby.js`, 46 sounds): text may contain tokens like `⟦s⟧`, `⟦sh⟧`, `⟦igh⟧` which play the pure sound.
- **Music** (`<game>/music-<id>.js`): `{m:{id:{d:base64mp3, ls, le}}}`. Seamless loops (the file is periodic; loopStart/loopEnd one period apart). Lazy-loaded the first time a track is wanted.
- **SFX** (`/audio-shared/sfx-kids.js`): chime, sparkle, tada, pop, soft, tap, boop, ding, bell, harp, step, grow.

## Runtime API (window.LLA)
`say(text,{fallback(t,done), phFallback(id), onEnd})`, `stop()`, `has(text)`, `hasPh(id)`, `loadPack(name)`,
`music.play(name)/stop()/rate(r)/has(name)`, `setMusic(on,vol)`, `setSfx(on,vol)`, `sfx(name)`, `jingle(name)`, `log` (= `window.__llaLog`).
Own AudioContext, unlocked on the first tap (pointerdown/touchstart/touchend/mousedown/keydown/click) with a silent buffer, resumed from
"suspended" and iOS "interrupted" on every tap, on visibilitychange, pageshow and focus. Music is ducked to 30% while the voice speaks.

## Rolling out to another game (checklist)
1. Harvest every line the game can say (see `games/phonic/harvest-footer.ts`, `games/unicorn/harvest-footer.tsx`): run the game's content generators in node and collect the spoken strings.
2. `node tools/plan.js tagged.json plan.json` (finds frames) → write `spec.json` (items with pack + priority, budgets) → `./venv/bin/python tools/build_voice.py spec.json packs`.
   Clips are cached in `cache/voice` (sha1 of voice|rate|text), so re-runs only render new lines.
3. Change the game's speak function: if `window.LLA` and the Natural voice setting is on, call `LLA.say(text,{fallback: webSpeechUtter})`; keep the old Web Speech path for "off".
   Replace stretched spellings ("sss") with `⟦s⟧` tokens where a pure sound is meant.
4. Music: write `songs.json` (melody/chords in the compact notation, instruments) → `tools/music.py songs.json outdir`; hook the game's startSong/music() to `LLA.music.play` when `LLA.music.has(name)`.
5. Add the two script tags in the page head, add a "Natural voice" toggle in Settings/Grown-ups, stage, push, md5-verify.

## Tools
- `tools/tts.py`, `tools/build_voice.py`: edge-tts (Microsoft neural voices) en-GB-LibbyNeural, rate −6%, trimmed, levelled to −20 dBFS RMS, mp3 22.05 kHz mono 24 kbps.
- `tools/phonemes.py` + `tools/pack_phonemes.py`: pure sounds cut from carrier words said by the same voice (final fricatives from bus/fish/puff/bath, final stops from cat/cap/back, vowels from s_t words, nasals from hum/sun/ring/bell), stretched with WSOLA (ffmpeg atempo) where needed, checked with `tools/specsheet.py` (spectrogram sheets) and acoustic measures in `phon/report.json`.
- `tools/music.py`: arrangement generator (lead/harmony/pad/comp/bass/arp/drums with A and B sections, fills, crash) → MIDI (mido) → FluidSynth with FluidR3_GM (MIT licence) → mastered loop → mp3 32 kHz stereo 48–56 kbps.
- `tools/sfx.py`: UI sounds via FluidSynth.
- `stage.sh`: assembles the publishable files into `site/`.

## Licences
Melodies are original (written for these games). FluidR3_GM soundfont: MIT. Voice: Microsoft Edge neural TTS output (edge-tts). No copyrighted tunes.
