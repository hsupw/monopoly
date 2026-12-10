const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const dist = path.join(root, 'dist');
fs.rmSync(dist, { recursive: true, force: true });
fs.mkdirSync(dist, { recursive: true });
for (const name of ['index.html', 'robots.txt', 'manifest.webmanifest', 'css', 'js', 'icons', 'themes', 'fonts']) {
  fs.cpSync(path.join(root, name), path.join(dist, name), { recursive: true });
}
console.log('Static site prepared in dist/');
