// Runs after `expo export -p web`. Expo puts assets from packages under
// dist/assets/node_modules/, and Cloudflare Pages never uploads a folder named
// node_modules, so the SQLite wasm and the icon font would 404 into index.html.
// Move them to dist/assets/vendor/ and rewrite the references in the bundles.
const fs = require('fs');
const path = require('path');

const dist = path.join(__dirname, '..', 'dist');
const from = path.join(dist, 'assets', 'node_modules');
const to = path.join(dist, 'assets', 'vendor');

if (!fs.existsSync(from)) {
  console.log('fix-web-assets: no assets/node_modules folder, nothing to do');
  process.exit(0);
}
fs.rmSync(to, { recursive: true, force: true });
fs.renameSync(from, to);

let rewritten = 0;
function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(file);
    } else if (/\.(js|html|json|css|map)$/.test(entry.name)) {
      const text = fs.readFileSync(file, 'utf8');
      if (text.includes('/assets/node_modules/')) {
        fs.writeFileSync(file, text.split('/assets/node_modules/').join('/assets/vendor/'));
        rewritten++;
      }
    }
  }
}
walk(dist);
console.log(`fix-web-assets: moved package assets to assets/vendor, rewrote ${rewritten} files`);
