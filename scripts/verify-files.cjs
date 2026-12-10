const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
const manifestPath = path.join(root, 'verification/file-manifest.json');
const hash = p => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
function walk(dir) {
  return fs.readdirSync(dir, {withFileTypes:true}).flatMap(e => {
    const p = path.join(dir, e.name), rel = path.relative(root, p).split(path.sep).join('/');
    if (rel === '.git' || e.name === '.DS_Store' || rel === 'verification/file-manifest.json' || rel === 'verification/manifest-check.txt' || rel.endsWith('.zip')) return [];
    return e.isDirectory() ? walk(p) : e.isFile() ? [{path:rel, bytes:fs.statSync(p).size, sha256:hash(p)}] : [];
  });
}
if (process.argv.includes('--write')) {
  const entries = walk(root).sort((a,b)=>a.path.localeCompare(b.path));
  fs.writeFileSync(manifestPath, JSON.stringify({algorithm:'SHA-256', files:entries}, null, 2) + '\n');
  console.log(`已建立 ${entries.length} 個檔案的完整性清單。`);
} else {
  const {files} = JSON.parse(fs.readFileSync(manifestPath,'utf8'));
  const errors = files.flatMap(e => {
    const p=path.join(root,e.path);
    return !fs.existsSync(p) ? [`缺少：${e.path}`] : hash(p)!==e.sha256 ? [`內容已變更：${e.path}`] : [];
  });
  console.log(`檢查 ${files.length} 個檔案；缺少或內容不符：${errors.length}`);
  for (const e of errors) console.error(e);
  process.exitCode = errors.length ? 1 : 0;
}
