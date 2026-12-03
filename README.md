# Note / line

Turn a Songsterr song into readable letter notes: every pitch is a letter with its octave, the line underneath shows the rhythm, and lyrics sit under their notes. Pick any voice or instrument and practise along with playback that follows the score.

![God Only Knows open on the French horn part, with the parts list on the left, the transport above the score and the playing bar highlighted](docs/screenshots/score-reader.png)

## Read a song

1. Paste a Songsterr song link on the start screen (or use **Paste** on a phone). A recognisable link opens straight away. No link handy? Try one of the examples, or pick up a recent song where you left off.
2. Choose a part in **Parts**. Filter by family (Voices, Guitars, Keys…) or search by name. On a phone, **Parts** sits in the bottom bar.
3. Press **Play**. Playback starts at the first bar with notes, the playing bar is highlighted in yellow and the page follows it. Scroll away and **Back to bar N** brings you back.

Each letter is a note; the small number is its octave (`C4` is middle C). Higher notes sit higher, and dotted lines mark where an octave starts. Stems, beams and the blue line show how long each note lasts; stacked letters are chords. **Reading key** explains every symbol the open part uses, drawn exactly as on the page.

## Practise

- Click a bar to start there; double-click (or press Enter) to play from it. **Go to** jumps to any bar.
- **Loop** repeats the current section. Shift-click bars to choose the range, or set the start and end in **Settings**.
- Slow down with **Speed**. **Settings** adds count-in, click track, volume, follow playback, transpose, ♯/♭ names, note size and lyrics; wide screens keep the common ones above the score.
- Long rests count down the bars to go, and **Skip** jumps to the next entry.
- **Copy link** (or **Share** on a phone) shares the song, part, bar, speed and loop. **Print** saves a clean PDF.

With a keyboard: <kbd>Space</kbd> plays and pauses, <kbd>←</kbd> <kbd>→</kbd> move by bar, <kbd>L</kbd> loops, <kbd>F</kbd> follows, <kbd>G</kbd> goes to a bar, <kbd>P</kbd> picks a part and <kbd>?</kbd> opens the reading key.

## Lyrics and phones

<details>
<summary>Vocal part with aligned lyrics</summary>

*In My Life* by The Beatles, John Lennon's double-tracked lead vocal. Syllables sit under their notes; hyphens split words and lines hold a syllable.

![In My Life lead vocal with letter notes and lyrics under the melody](docs/screenshots/lyrics-reader.png)

</details>

<details>
<summary>Reading on a phone</summary>

On a phone the header folds into one row and the transport moves to a bottom bar with Play, Back, the bar readout, **Parts** and **Settings**. Share, the reading key, print and opening another song are under **Settings** › **More**.

<img src="docs/screenshots/mobile-reader.png" alt="In My Life lead vocal on a phone, with the opening notes and lyrics and the bottom playback bar" width="390">

</details>

## Run locally

With [Bun 1.4.2](https://bun.com) installed:

```bash
bun install
bun run dev
```

Open <http://localhost:4813>. Vite serves the frontend and proxies `/api` to the Bun server on port `3001`.

For production, stop the dev server and run:

```bash
bun run prod
```

This builds and serves the app on port `4813`. Override it with `PORT=4814 bun run prod`, or bind locally with `HOST=127.0.0.1 bun run prod`.

## Open directly from Songsterr

1. With Tampermonkey (or another userscript manager) installed, open the start screen and click **Add a “Read letter notes” button to Songsterr**. The script it installs already points at your server and updates itself from it.
2. On Songsterr, click **Read letter notes** below the song title to open the current part.

## Development

Built with Bun, Vite, React 19, and TypeScript.

```bash
bun run typecheck
bun run test
bun run build
```

See [Songsterr conversion](docs/songsterr-conversion.md) for pitch, rhythm, and support limits.
