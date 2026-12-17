import {teamDownloads} from './download-access.js';
const localHosts = ['127.0.0.1', 'localhost'];
const helperEndpoint = 'http://127.0.0.1:8793/';
const publishedSite = new URL('https://peichengwu0-a11y.github.io/xuntu-browser-gallery/');

function cloudAsset(item, imageUrl) {
  return {
    id: 'cos:' + item.id, cloudId: item.id, version: item.version, cloud: true,
    name: item.name, path: item.path, size: item.size, cch: '', shared: '',
    folders: item.path.split('/').slice(0, -1).filter(Boolean),
    imageUrl, features: null
  };
}

export async function fetchCosSnapshot() {
  const url = new URL('./cos-snapshot/manifest.json', import.meta.url);
  if (typeof DecompressionStream==='function' && location.hostname===publishedSite.hostname) {
    try {
      const packed=await fetch(new URL('catalog.gz',url),{priority:'high',signal:AbortSignal.timeout(12000)});
      if(packed.ok)return parseCatalog(await new Response(packed.body.pipeThrough(new DecompressionStream('gzip'))).json(),url);
    }catch{/* Fall back to the uncompressed manifest. */}
  }
  const response = await fetch(url, {cache:'no-cache', redirect:'error'});
  if (response.status === 404) return null;
  if (!response.ok) throw new Error('网站缩略图库读取失败（' + response.status + '）。');
  return parseCatalog(await response.json(),url);
}
function parseCatalog(manifest,url){
  if (manifest.schema !== 1 || !Array.isArray(manifest.assets)) throw new Error('网站缩略图库格式无效。');
  const assets = manifest.assets.map(item => {
    if (!/^[a-f0-9]{64}$/.test(item.id) || !/^[a-f0-9]{64}$/.test(item.version)
        || typeof item.path !== 'string' || typeof item.name !== 'string'
        || !Number.isSafeInteger(item.size) || item.size < 0
        || !/^thumbs\/[a-f0-9]{64}\.webp$/.test(item.preview)) {
      throw new Error('网站缩略图库包含无效记录。');
    }
    return cloudAsset(item, new URL(item.preview, url).href);
  });
  return {assets, expires:Infinity, snapshot:true};
}

export async function createCosGallery() {
  const response = await fetch(new URL('./cos-config.json', import.meta.url), {redirect:'error'});
  if (!response.ok) return null;
  const config = await response.json();
  const local = localHosts.includes(location.hostname);
  const cosHost = `${config.bucket}.cos.${config.region}.myqcloud.com`;
  const published = location.origin === publishedSite.origin && location.pathname.startsWith(publishedSite.pathname);
  const assistant = published ? createClient(new URL(helperEndpoint), cosHost, false, true) : null;
  const address = config.apiEndpoint || (local ? helperEndpoint : '');
  if (!address) return published ? teamDownloads(assistant,cosHost) : null;
  const endpoint = new URL(address);
  if (!['https:', 'http:'].includes(endpoint.protocol)
      || (endpoint.protocol !== 'https:' && !(local && localHosts.includes(endpoint.hostname)))
      || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) {
    throw new Error('云图库需要有效的 HTTPS 服务地址。');
  }
  if (!endpoint.pathname.endsWith('/')) endpoint.pathname += '/';
  const gallery = createClient(endpoint, cosHost, local, false);
  gallery.visitorHelper = assistant;
  return gallery;
}

function createClient(endpoint, cosHost, local, isAssistant) {
  const localCodeAccess = local && location.port === '8792' && endpoint.href === helperEndpoint;
  const sessionKey = local && localHosts.includes(endpoint.hostname)
    ? 'xuntu:cos-session:' + endpoint.href
    : '';
  let code = '';
  let photoshop = false;

  function savedCode() {
    if (!sessionKey) return '';
    try {
      const saved = localStorage.getItem(sessionKey);
      if (saved) return saved;
    } catch {}
    try { return sessionStorage.getItem(sessionKey) || ''; }
    catch { return ''; }
  }

  function remember(access) {
    if (!sessionKey) return;
    try {
      if (access) localStorage.setItem(sessionKey, access);
      else localStorage.removeItem(sessionKey);
      access = '';
    } catch {}
    try {
      if (access) sessionStorage.setItem(sessionKey, access);
      else sessionStorage.removeItem(sessionKey);
    } catch {}
  }

  async function request(path, method = 'GET', access = code, timeout = 45000) {
    let response;
    try {
      response = await fetch(new URL(path, endpoint), {
        method, headers: {Authorization: 'Bearer ' + access}, redirect: 'error',
        credentials: 'omit', referrerPolicy: 'no-referrer',
        cache: 'no-store', signal: AbortSignal.timeout(timeout)
      });
    } catch (error) {
      if (isAssistant) throw new Error('无法连接本机寻图助手。请先安装并启动新版助手，允许浏览器访问本地网络后再试。');
      throw error;
    }
    if (response.status === 401) {
      if (access === code) code = '';
      if (access === savedCode()) remember('');
      throw new Error('云图库访问码已失效或输入有误，请重新连接。');
    }
    if (!response.ok) {
      const result = await response.json().catch(() => null);
      throw new Error(result?.error || '云图库读取失败（' + response.status + '），请稍后再试。');
    }
    return response.json();
  }

  return {
    local, isAssistant, host:endpoint.host,
    get photoshop() { return photoshop; },
    get canCopyCode() { return Boolean(localCodeAccess && code); },
    async copyCode() {
      if (!localCodeAccess || !code) throw new Error('请先连接本机素材库。');
      await navigator.clipboard.writeText(code);
    },
    get connected() { return Boolean(code); },
    get canResume() { return Boolean(savedCode()); },
    disconnect() { code = ''; photoshop = false; remember(''); },
    async authorize(access) {
      const status = await request('usage', 'GET', access, isAssistant ? 10000 : 45000);
      if (isAssistant && typeof status.photoshop !== 'boolean') throw new Error('请更新并重新启动本机寻图助手，再连接在线图库。');
      photoshop = status.photoshop === true;
      code = access;
      remember(access);
    },
    async catalog(access = code || savedCode(), {refresh=false} = {}) {
      if (isAssistant) throw new Error('在线图库使用网站自带的缩略图。');
      const result = await request(refresh ? 'catalog?refresh=1' : 'catalog', 'GET', access);
      const assets = result.assets.map(item => {
        const image = new URL(item.preview, endpoint);
        if (image.origin !== endpoint.origin || !image.pathname.startsWith(endpoint.pathname + 'preview/')) {
          throw new Error('云图库返回了无效的缩略图地址。');
        }
        return cloudAsset(item, image.href);
      });
      code = access;
      remember(access);
      return {assets, expires: result.expires, photoshop:result.photoshop === true, canSync:result.canSync === true};
    },
    async usage() { return request('usage'); },
    async importToPs(id) { return request('photoshop/' + id, 'POST', code, 90000); },
    async original(id) {
      const result = await request('original/' + id, 'POST');
      const url = new URL(result.url);
      if (url.protocol !== 'https:' || url.host !== cosHost || url.username || url.password) {
        throw new Error('云图库返回了无效的 COS 原图地址。');
      }
      return url.href;
    }
  };
}
