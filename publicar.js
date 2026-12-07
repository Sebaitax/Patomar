// Levanta el servidor + un túnel gratis de Cloudflare y muestra el link público.
// Uso: npm run publicar   (Ctrl+C para cerrar todo)
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const exe = path.join(__dirname, 'tools', process.platform === 'win32' ? 'cloudflared.exe' : 'cloudflared');

// cloudflared no va en el repo (pesa ~55 MB): se descarga la primera vez desde los releases oficiales de Cloudflare.
async function ensureCloudflared() {
  if (fs.existsSync(exe)) return;
  const arch = process.arch === 'arm64' ? 'arm64' : 'amd64';
  const file = { win32: `cloudflared-windows-${arch}.exe`, linux: `cloudflared-linux-${arch}` }[process.platform];
  if (!file) {
    console.error('\n  Falta cloudflared. En Mac: brew install cloudflared y copia el binario a tools/cloudflared\n');
    process.exit(1);
  }
  const url = 'https://github.com/cloudflare/cloudflared/releases/latest/download/' + file;
  console.log('  Descargando cloudflared (solo la primera vez, ~55 MB)…');
  const r = await fetch(url);
  if (!r.ok) { console.error('  No se pudo descargar: ' + url); process.exit(1); }
  fs.mkdirSync(path.dirname(exe), { recursive: true });
  fs.writeFileSync(exe, Buffer.from(await r.arrayBuffer()));
  if (process.platform !== 'win32') fs.chmodSync(exe, 0o755);
  console.log('  Listo.\n');
}

ensureCloudflared().then(start);

function start() {
const server = spawn(process.execPath, [path.join(__dirname, 'server.js')], { stdio: 'inherit' });
const tunnel = spawn(exe, ['tunnel', '--no-autoupdate', '--url', 'http://localhost:' + (process.env.PORT || 3000)]);

let shown = false;
const watch = (buf) => {
  const m = String(buf).match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
  if (m && !shown) {
    shown = true;
    console.log('\n  ==========================================================');
    console.log('   🌍 LINK PÚBLICO (ábrelo en cualquier teléfono):');
    console.log('   ' + m[0]);
    console.log('  ==========================================================');
    console.log('   El link cambia cada vez que lo vuelves a abrir.');
    console.log('   Este PC tiene que quedar prendido mientras juegan.\n');
  }
};
tunnel.stdout.on('data', watch);
tunnel.stderr.on('data', watch);

const stop = () => { server.kill(); tunnel.kill(); process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
server.on('exit', stop);
tunnel.on('exit', (code) => { console.error('El túnel se cerró (código ' + code + ')'); stop(); });
}
