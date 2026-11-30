const {createInterface} = require('node:readline/promises');
const {randomBytes} = require('node:crypto');
const {join} = require('node:path');
const {tmpdir} = require('node:os');
const {createGateway} = require('./server.cjs');
const {createPhotoshopImporter} = require('./ps-import.cjs');

async function main() {
  const {teamDownloads} = await import('../download-access.js');
  const {bucket,region} = require('../cos-config.json');
  const downloads = teamDownloads(null, bucket+'.cos.'+region+'.myqcloud.com');
  const prompt = createInterface({input:process.stdin,output:process.stdout});
  try {
    await downloads.authorize((await prompt.question('请输入管理员发给你的团队下载码：')).trim());
  } finally { prompt.close(); }
  const accessCode = randomBytes(32).toString('base64url');
  const origin = 'https://peichengwu0-a11y.github.io';
  const manifest = require('../cos-snapshot/manifest.json');
  const byPath = new Map(manifest.assets.map(asset => [asset.path,asset]));
  const store = {
    async original(asset){return downloads.original(asset.id);},
    async read(key,limit){
      const asset = byPath.get(key);
      if(!asset || asset.size>limit)throw Error('无法导入这张原图。');
      const response = await fetch(await downloads.original(asset.id),{redirect:'error',signal:AbortSignal.timeout(45000)});
      if(!response.ok || Number(response.headers.get('content-length'))>limit){
        await response.body?.cancel(); throw Error('原图下载失败。');
      }
      const chunks=[];
      let size=0;
      for await(const chunk of response.body){
        size+=chunk.length;
        if(size>limit)throw Error('原图超过导入上限。');
        chunks.push(chunk);
      }
      return Buffer.concat(chunks,size);
    }
  };
  const server=createGateway({store,accessCode,origins:[origin],snapshotFile:join(__dirname,'../cos-snapshot/manifest.json'),
    importToPs:createPhotoshopImporter({executable:join(__dirname,'XuntuCosPhotoshop.exe'),tempRoot:join(tmpdir(),'xuntu-ps')})});
  server.on('error',e=>{console.error(e.code==='EADDRINUSE'?'本机助手已经运行，请使用已有助手的访问码。':'助手启动失败。');process.exitCode=1;});
  server.listen(8793,'127.0.0.1',()=>console.log('本机助手访问码：'+accessCode+'\n请打开目标 PS 文档，在网站点击「导入 PS」，输入上面的本机码。使用期间保持此窗口打开。'));
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
