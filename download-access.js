const source = 'https://raw.githubusercontent.com/peichengwu0-a11y/xuntu-browser-gallery/download-grants/originals-v1.bin';

export function teamDownloads(visitorHelper, cosHost) {
  let key, grants;
  async function unlock(candidate) {
    const response = await fetch(source, {cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error'});
    if (!response.ok) throw new Error('暂时无法读取原图授权，请稍后再试。');
    const bytes = new Uint8Array(await response.arrayBuffer());
    let clear;
    try {
      clear = await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.slice(0,12)},candidate,bytes.slice(12));
    } catch { throw new Error('团队下载码有误，请核对后重试。'); }
    const stream = new Blob([clear]).stream().pipeThrough(new DecompressionStream('gzip'));
    const next = await new Response(stream).json();
    if (!(next.expires > Date.now())) throw new Error('原图授权已到期，请联系图库管理员续期。');
    grants = next;
    key = candidate;
  }
  return {
    visitorHelper, host:'在线图库', teamDownloads:true,
    get connected(){return Boolean(key);},
    disconnect(){key=null;grants=null;},
    async authorize(code){
      if(!/^[A-Za-z0-9_-]{43}$/.test(code)) throw new Error('请输入管理员提供的团队下载码。');
      const bytes = Uint8Array.from(atob(code.replace(/-/g,'+').replace(/_/g,'/')),s=>s.charCodeAt(0));
      await unlock(await crypto.subtle.importKey('raw',bytes,'AES-GCM',false,['decrypt']));
    },
    async original(id){
      if(!key) throw new Error('请先输入团队下载码。');
      if(grants.expires-Date.now()<60000) await unlock(key);
      if(!grants.urls[id]) throw new Error('此素材暂时没有原图授权。');
      const url = new URL(grants.urls[id]);
      if(url.origin!=='https://'+cosHost||url.username||url.password) throw new Error('无效的原图地址。');
      return url.href;
    }
  };
}
