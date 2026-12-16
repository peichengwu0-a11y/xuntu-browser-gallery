// Run only on the owner's machine. Publish expiring read links for the website catalog only.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {gzipSync} = require('node:zlib');
const {execFileSync} = require('node:child_process');
const COS = require('cos-nodejs-sdk-v5');
const root = path.resolve(__dirname,'..');
const config = require('../cos-config.json');
const repo = 'repos/peichengwu0-a11y/xuntu-browser-gallery';
const branch = 'download-grants';
const file = 'originals-v1.bin';
const lifetime = 72 * 3600;

async function renew(){
  const key = Buffer.from(process.env.XUNTU_TEAM_KEY || '', 'base64url');
  if(key.length!==32 || !process.env.COS_SECRET_ID || !process.env.COS_SECRET_KEY) throw Error('Missing local signing credentials');
  const client = new COS({SecretId:process.env.COS_SECRET_ID,SecretKey:process.env.COS_SECRET_KEY});
  const {assets} = JSON.parse(fs.readFileSync(path.join(root,'cos-snapshot/manifest.json')));
  const expires = Date.now()+lifetime*1000;
  const urls = {};
  for(const a of assets){
    if(crypto.createHash('sha256').update(a.path).digest('hex')!==a.id) throw Error('Invalid catalog');
    const result = await new Promise((resolve,reject)=>client.getObjectUrl({
      Bucket:config.bucket,Region:config.region,Key:a.path,Sign:true,Expires:lifetime,Protocol:'https:',
      Query:{'response-content-disposition':"attachment; filename*=UTF-8''"+encodeURIComponent(a.name).replace(/['()*]/g,c=>'%'+c.charCodeAt(0).toString(16))}
    },(error,value)=>error?reject(error):resolve(value)));
    if(!result.Url.includes('q-signature=')) throw Error('COS signing failed');
    urls[a.id]=result.Url;
  }
  const iv=crypto.randomBytes(12), cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
  const data=Buffer.concat([iv,cipher.update(gzipSync(JSON.stringify({expires,urls}))),cipher.final(),cipher.getAuthTag()]);
  const run=(args,input)=>execFileSync('gh',['api',...args],{encoding:'utf8',input,stdio:['pipe','pipe','pipe'],maxBuffer:4*1024*1024}).trim();
  const tree=JSON.parse(run([repo+'/git/trees/'+branch]));
  const old=tree.tree.find(e=>e.path===file);
  run(['--method','PUT',repo+'/contents/'+file,'--input','-'],JSON.stringify({branch,message:'Renew encrypted download grants',sha:old?.sha,content:data.toString('base64')}));
  const publicFile='public-originals.gz';
  run(['--method','PUT',repo+'/contents/'+publicFile,'--input','-'],JSON.stringify({
    branch,message:'Refresh public catalog downloads',sha:tree.tree.find(e=>e.path===publicFile)?.sha,
    content:gzipSync(JSON.stringify({expires,urls})).toString('base64')
  }));
  console.log('Renewed '+assets.length+' download grants through '+new Date(expires).toISOString());
}
renew().catch(e=>{console.error('Renewal failed:',e.status||e.code||e.name);process.exitCode=1;});
