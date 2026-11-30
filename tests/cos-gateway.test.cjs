const { test } = require('node:test');
const assert = require('node:assert/strict');
const { mkdtemp, readdir, rm, writeFile } = require('node:fs/promises');
const { createHash } = require('node:crypto');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { createGateway } = require('../cos-gateway/server.cjs');

test('a new helper resolves authorized website downloads without listing COS', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'xuntu-snapshot-test-'));
  t.after(()=>rm(dir, {recursive:true, force:true}));
  const snapshotFile = join(dir,'manifest.json'), key = '主品/01.png';
  const id = createHash('sha256').update(key).digest('hex');
  await writeFile(snapshotFile, JSON.stringify({schema:1,assets:[{id,path:key,size:15}]}));
  const origin = 'https://peichengwu0-a11y.github.io';
  const code = 'this-is-a-test-only-access-code-00000';
  let calls = 0;
  const server = createGateway({accessCode:code,origins:[origin],snapshotFile,
    store:{async original(asset){calls++; assert.equal(asset.key,key); return 'test-link';}}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url = 'http://127.0.0.1:'+server.address().port+'/original/';
  const headers = {origin, authorization:'Bearer '+code};
  assert.equal((await fetch(url+id,{method:'POST',headers:{origin}})).status,401);
  assert.equal((await fetch(url+'0'.repeat(64),{method:'POST',headers})).status,404);
  assert.deepEqual(await (await fetch(url+id,{method:'POST',headers})).json(),{url:'test-link'});
  assert.equal(calls,1);
});

test('private bucket listing, cached previews and on-demand original links', async t => {
  const code = 'test-code-for-mock-bucket-0123456789';
  const origin = 'http://127.0.0.1:8792';
  const headers = {origin, authorization: 'Bearer ' + code};
  const calls = [];
  const prefix = '产品/主品/';
  let changed = false;
  let now = Date.now();
  const server = createGateway({
    origins: [origin], accessCode: code, prefix, now: () => now, allowLocalSync: true,
    thumbnailPrefix: 'thumbs/',
    store: {
      async list(folder, marker) {
        assert.equal(folder, prefix);
        calls.push(['list', marker]);
        if (!marker) return {IsTruncated: 'true', Contents: [{Key: prefix + 'a.jpg', Size: 500, ETag: 'a1'}]};
        const contents = [{Key: prefix + 'b.png', Size: 800}, {Key: prefix + 'info.txt'}];
        if (changed) contents.push({Key: prefix + 'c.png', Size: 900});
        return {IsTruncated: 'false', Contents: contents};
      },
      async read(key, _limit, optional) {
        calls.push(['read', key]);
        return optional?Buffer.from('thumbnail'):Buffer.from('source');
      },
      async original(asset) {
        calls.push(['original', asset.key]);
        return 'https://example.cos.ap-guangzhou.myqcloud.com/original';
      }
    },
    resize: async data => data
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base = 'http://127.0.0.1:' + server.address().port + '/';
  const request = (path, options) => fetch(base + path, options);

  assert.equal((await request('catalog')).status, 401);
  assert.equal((await request('catalog', {headers:{...headers, origin:'https://untrusted.test'}})).status, 403);
  assert.equal(calls.length, 0);
  const catalog = await (await request('catalog', {headers})).json();
  assert.deepEqual(catalog.assets.map(asset=>asset.path), [prefix + 'a.jpg', prefix + 'b.png']);
  const [asset] = catalog.assets;
  assert.equal((await request(asset.preview.replace(/token=.*/, 'token=wrong'))).status, 403);
  const previews = await Promise.all([request(asset.preview), request(asset.preview)]);
  for(const response of previews){
    assert.equal(response.headers.get('content-type'), 'image/webp');
    assert.equal(await response.text(), 'thumbnail');
  }
  assert.equal((await request('original/' + asset.id, {method:'POST'})).status, 401);
  assert.equal((await request('original/' + asset.id, {method:'POST',headers})).status, 200);
  const usage = await (await request('usage', {headers})).json();
  assert.deepEqual([usage.list, usage.thumbnail, usage.originalLinks], [2, 1, 1]);
  assert.deepEqual(calls, [
    ['list', ''], ['list', prefix+'a.jpg'], ['read', 'thumbs/'+prefix+'a.jpg.webp'], ['original', prefix+'a.jpg']
  ]);
  changed = true;
  now+=120_000;
  assert.equal((await (await request('catalog',{headers})).json()).assets.length,2);
  assert.equal((await (await request('catalog?refresh=1',{headers})).json()).assets.length,3);
  now=catalog.expires+1;
  assert.equal((await request(asset.preview)).status, 403);
});

test('disk catalog and previews are shared across visitors and survive a gateway restart', async t => {
  const cacheDir = await mkdtemp(join(tmpdir(), 'xuntu-cache-test-'));
  const origin = 'https://example.github.io';
  const code = 'test-gallery-access-for-disk-cache-1234';
  const syncCode = 'test-gallery-sync-key-012345678999';
  const headers = {origin, authorization:'Bearer '+code};
  const calls = {lists:0, images:[]};
  let addImage = false;
  let offline = false;
  const store = {
    async list(){
      calls.lists++;
      assert.equal(offline, false, 'unexpected COS directory request');
      const Contents = [{Key:'a.jpg', ETag:'1'}, {Key:'missing.png', ETag:'1'}, {Key:'only-prefetched.png', ETag:'1'}];
      if(addImage) Contents.push({Key:'b.png', ETag:'1'});
      return {Contents};
    },
    async read(key){
      calls.images.push(key);
      assert.equal(offline, false, 'unexpected COS thumbnail source request');
      if(key==='missing.png' && !addImage)throw new Error('temporary source failure');
      return Buffer.from(key);
    }
  };
  let server;
  const close = async () => {
    if (!server?.listening) return;
    await new Promise(resolve=>server.close(resolve));
  };
  t.after(async () => { await close(); await rm(cacheDir, {recursive:true, force:true}); });
  const start = async () => {
    server = createGateway({store, resize:async data=>data, origins:[origin], accessCode:code, syncCode, cacheDir});
    await new Promise(resolve=>server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:'+server.address().port+'/';
    return (path, options={})=>fetch(base+path, {headers,...options});
  };
  let request = await start();
  const catalog = async (path='catalog') => {
    const response = await request(path);
    assert.equal(response.status,200);
    return response.json();
  };
  const [first, second] = await Promise.all([catalog(),catalog()]);
  assert.deepEqual(first.assets,second.assets);
  assert.equal(calls.lists,1);
  const [firstPreview, missingPreview] = first.assets.map(asset=>asset.preview);
  assert.equal(await (await request(firstPreview)).text(),'a.jpg');
  assert.equal((await request(missingPreview)).status,404);
  assert.equal((await request(missingPreview)).status,404);
  const warmDeadline = Date.now()+2000;
  while ((await readdir(cacheDir)).filter(file=>file.endsWith('.webp')).length < 3 && Date.now()<warmDeadline) {
    await new Promise(resolve=>setTimeout(resolve,10));
  }
  assert.deepEqual(calls.images.sort(),['a.jpg','missing.png','only-prefetched.png']);
  await close();

  offline = true;
  request = await start();
  assert.equal(await (await request(firstPreview)).text(),'a.jpg');
  assert.equal((await request(missingPreview)).status,404);
  assert.equal(await (await request(first.assets[2].preview)).text(),'only-prefetched.png');
  assert.equal((await catalog('catalog?refresh=1')).assets.length,3);
  assert.equal((await request('sync',{method:'POST'})).status,403);
  assert.deepEqual(calls,{lists:1, images:['a.jpg','missing.png','only-prefetched.png']});

  offline = false;
  addImage = true;
  const sync = await request('sync',{method:'POST',headers:{authorization:'Bearer '+syncCode}});
  assert.equal(sync.status,200);
  assert.deepEqual(await sync.json(),{assets:4});
  const updated = await catalog();
  assert.equal(await (await request(updated.assets[0].preview)).text(),'a.jpg');
  // Wait for the explicit background retry even if the first viewer still hit the unavailable marker.
  const deadline = Date.now()+2000;
  let retried;
  do {
    retried = await request(updated.assets[1].preview);
    if (retried.ok) break;
    await retried.text();
    await new Promise(resolve=>setTimeout(resolve,10));
  } while (Date.now()<deadline);
  assert.equal(await retried.text(),'missing.png');
  assert.equal(await (await request(updated.assets[3].preview)).text(),'b.png');
  assert.equal(calls.lists,2);
  assert.deepEqual(calls.images.sort(),['a.jpg','b.png','missing.png','missing.png','only-prefetched.png']);
});

test('Photoshop import requires authorization and a trusted website on the local helper', async t => {
  const code = 'test-code-for-local-import-0123456789';
  const local = 'http://127.0.0.1:8792', remote = 'https://example.github.io';
  const published = 'https://peichengwu0-a11y.github.io';
  const auth = {authorization:'Bearer '+code, origin:local};
  const image = Buffer.from('original-file');
  let opened = false, reads = 0;
  const server = createGateway({
    accessCode:code, origins:[local,remote,published], resize:async data => data,
    store:{
      async list(){return {Contents:[{Key:'products/sample.png', Size:image.length}]};},
      async read(key, limit){
        assert.equal(key,'products/sample.png');
        assert.equal(limit,64*1024*1024);
        reads++;
        return image;
      }
    },
    async importToPs(asset, download) {
      if (!opened) throw new Error('请先打开 Photoshop');
      assert.equal(asset.name,'sample.png');
      assert.deepEqual(await download(64*1024*1024),image);
      return {documentName:'测试文档', boardName:'当前画布'};
    }
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const base='http://127.0.0.1:'+server.address().port+'/';
  const catalog = await (await fetch(base+'catalog',{headers:auth})).json();
  assert.equal(catalog.photoshop,true);
  const path = base+'photoshop/'+catalog.assets[0].id;
  const call = headers => fetch(path,{method:'POST',headers});
  const preflight = await fetch(path,{method:'OPTIONS',headers:{origin:published,'access-control-request-private-network':'true'}});
  assert.equal(preflight.headers.get('Access-Control-Allow-Private-Network'),'true');
  assert.equal((await call({origin:published})).status,401);
  const capability=await (await fetch(base+'usage',{headers:{...auth,origin:published}})).json();
  assert.equal(capability.photoshop,true);
  assert.equal((await call({origin:local})).status,401);
  assert.equal((await call({...auth,origin:remote})).status,403);
  assert.equal((await call({authorization:auth.authorization})).status,403);
  assert.equal((await call(auth)).status,422);
  assert.equal(reads,0);
  opened=true;
  const success=await call({...auth,origin:published});
  assert.equal(success.status,200);
  assert.deepEqual(await success.json(),{documentName:'测试文档',boardName:'当前画布'});
  const usage=await (await fetch(base+'usage',{headers:auth})).json();
  assert.equal(reads,1);
  assert.equal(usage.psOriginalReads,1);
  assert.equal(usage.originalLinks,0);
});
