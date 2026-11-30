const {spawn} = require('node:child_process');
const {createInterface} = require('node:readline');
const {mkdir, mkdtemp, writeFile, unlink, rmdir} = require('node:fs/promises');
const {join, extname} = require('node:path');

const maxBytes = 64 * 1024 * 1024;
const isFileType = {
  '.png': data => data.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')),
  '.jpg': data => data[0] === 255 && data[1] === 216 && data[2] === 255,
  '.webp': data => data.toString('ascii',0,4) === 'RIFF' && data.toString('ascii',8,12) === 'WEBP',
  '.tiff': data => ['49492a00','4d4d002a'].includes(data.toString('hex',0,4))
};
isFileType['.jpeg'] = isFileType['.jpg'];
isFileType['.tif'] = isFileType['.tiff'];

function session(executable) {
  const env = {...process.env};
  for (const name of ['COS_SECRET_ID','COS_SECRET_KEY','COS_SESSION_TOKEN','XUNTU_ACCESS_CODE']) delete env[name];
  const helper = spawn(executable, [], {windowsHide:true, stdio:['pipe','pipe','ignore'], env});
  const lines = createInterface({input:helper.stdout});
  let pending, closed = false;
  function fail(error) {
    closed = true;
    pending?.reject(error);
  }
  helper.on('error', () => fail(new Error('无法启动本机 PS 助手。')));
  helper.stdin.on('error', () => fail(new Error('本机 PS 助手已断开。')));
  lines.on('close', () => fail(new Error('PS 助手已结束，请确认 Photoshop 正在运行。')));
  lines.on('line', line => {
    if (!pending) return;
    try {
      const result = JSON.parse(line);
      if (result.ok) pending.resolve(result);
      else pending.reject(new Error(result.error || 'PS 导入失败。'));
    } catch { pending.reject(new Error('PS 助手返回了无效结果。')); }
  });
  return {
    call(data, timeout) {
      return new Promise((resolve,reject) => {
        if (closed) return reject(new Error('PS 助手已断开。'));
        const timer = setTimeout(() => fail(new Error('等待 Photoshop 超时，请检查 PS 中是否有弹窗。')), timeout);
        const finish = next => value => { clearTimeout(timer); pending = null; next(value); };
        pending = {resolve:finish(resolve), reject:finish(reject)};
        helper.stdin.write(JSON.stringify(data) + '\n','utf8');
      });
    },
    close() { helper.stdin.end(); lines.close(); helper.kill(); }
  };
}

function createPhotoshopImporter({executable, tempRoot}) {
  let busy = false;
  return async (asset, download) => {
    if (busy) throw new Error('已有一张素材在导入 PS，请稍候。');
    const ext = extname(asset.name).toLowerCase();
    const validate = isFileType[ext];
    if (!validate) throw new Error('导入 PS 支持 PNG、JPG、WebP、TIFF。其他格式可下载原图。');
    if (asset.size > maxBytes) throw new Error('原图超过 64 MB，请下载后手动导入 PS。');
    busy = true;
    let bridge, dir, file;
    try {
      bridge = session(executable);
      await bridge.call({op:'capture'}, 15_000);
      const data = await download(maxBytes);
      if (!validate(data)) throw new Error('原图内容和文件格式不符，已停止导入。');
      await mkdir(tempRoot,{recursive:true});
      dir = await mkdtemp(join(tempRoot,'import-'));
      file = join(dir,'original'+ext);
      await writeFile(file,data,{flag:'wx'});
      return await bridge.call({op:'place',file,name:asset.name.slice(0,200)}, 40_000);
    } finally {
      bridge?.close();
      if (file) await unlink(file).catch(()=>{});
      if (dir) await rmdir(dir).catch(()=>{});
      busy = false;
    }
  };
}

module.exports = {createPhotoshopImporter};
