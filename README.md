# CAPE Notes - Learn & Quiz

Interactive study app generated from Squ1shification/CAPE-Notes.

- `node build.js` regenerates `dist/data.js` (modules, topics, quiz questions) from `src/notes`.
- Open `dist/index.html` or serve `dist/`.
- Run `npm test` with Node.js 18 or later to check the existing `dist/` assets and generated data offline. The tests check data shape, IDs, answer flags and subsection links, and local note images; they do not regenerate data or verify question accuracy.


Live: https://cape-notes-learn.vercel.app (Vercel) and https://ctfer1.github.io/cape-notes-learn/ (GitHub Pages).
