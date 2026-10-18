// ffprobe-static ships binaries for every OS (~250 MB). Keep just ours.
const { rmSync, readdirSync, existsSync } = require('node:fs');
const { join } = require('node:path');

exports.default = async function afterPack(ctx) {
  const res = ctx.electronPlatformName === 'darwin'
    ? join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
    : join(ctx.appOutDir, 'resources');
  const bin = join(res, 'app.asar.unpacked', 'node_modules', 'ffprobe-static', 'bin');
  if (!existsSync(bin)) return;
  const keepOs = { darwin: 'darwin', win32: 'win32', linux: 'linux' }[ctx.electronPlatformName];
  const arch = { 0: 'ia32', 1: 'x64', 2: 'armv7l', 3: 'arm64', 4: 'universal' }[ctx.arch] ?? 'x64';
  for (const os of readdirSync(bin)) {
    if (os !== keepOs) { rmSync(join(bin, os), { recursive: true, force: true }); continue; }
    for (const a of readdirSync(join(bin, os))) {
      if (a !== arch && !(arch === 'universal')) rmSync(join(bin, os, a), { recursive: true, force: true });
    }
  }
};
