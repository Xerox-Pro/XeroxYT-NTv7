import {useState,useEffect,type FormEvent} from 'react';

const publicKey='MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAo0jfUGPgqjoUnGKgVRg14G8p+qaD5GW5UHmKmQZu+EEHXnCgKhPS0R4SKf8sK5vtMtWef13Q9xDaT046ov/LPecnaJ0Htsugy711qAXeCZWJTsyw/PnJUzUGlDvZp/A/9aHd3KP7UK48eG5z2Lb3nBBcsdgcBRmHmCep1eTLhMekjjjrbM32IzN7UM53e1/4mqZRGgfyO6X2FrElkPpUWA7wglZVM/jbL8BJaWDsOAqSEdaRkYn4wqDbccAnbHY4Rg4NeukTT+I8nZf49G+KIIpcUlOj57zVMTWrv8/A03B4QHXeFxp/Hk/mjnZf0DAw1nc5OPkB/wTGTACRjLbV0QIDAQAB';
const base64=(data:ArrayBuffer)=>btoa(String.fromCharCode(...new Uint8Array(data)));

export async function seal(content: {title:string;body:string;kind:string}) {
  const rsa=await crypto.subtle.importKey('spki',Uint8Array.from(atob(publicKey),c=>c.charCodeAt(0)),
    {name:'RSA-OAEP',hash:'SHA-256'},false,['wrapKey']);
  const aes=await crypto.subtle.generateKey({name:'AES-GCM',length:256},true,['encrypt']);
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const data=await crypto.subtle.encrypt({name:'AES-GCM',iv},aes,new TextEncoder().encode(JSON.stringify(content)));
  const key=await crypto.subtle.wrapKey('raw',aes,rsa,{name:'RSA-OAEP'});
  return {key:base64(key),data:base64(data),iv:base64(iv.buffer)};
}

export function FeedbackForm(){
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(busy)return;
    const form=event.currentTarget;
    const values=new FormData(form);
    const read=(field:string)=>String(values.get(field)||'').trim();
    const title=read('title'),body=read('body');
    if(!title||!body)return setMessage('件名と内容を入力してください。');
    setBusy(true);
    setMessage('');
    try{
      const payload=await seal({title,body,kind:read('kind')});
      const res=await fetch('/api/feedback',{method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(25000)});
      if(res.status===429)return setMessage('送信は1時間に5件までです。');
      if(res.status===401)return setMessage('ログインしてから送信してください。');
      if(res.status!==201||!(await res.json()).ok)throw Error();
      form.reset();
      setMessage('送信しました。ご協力ありがとうございます。');
    }catch{setMessage('送信を確認できませんでした。時間をおいてお試しください。')}
    finally{setBusy(false)}
  }
  return <form onSubmit={submit} method="post" className="mt-3">
    <fieldset disabled={busy} className="grid gap-3">
      <label>種類<select name="kind" className="ml-2 rounded-lg border bg-transparent p-2">
        <option value="bug">バグ報告</option><option value="request">機能の要望</option>
      </select></label>
      <label>件名<input required name="title" maxLength={80} className="mt-1 block w-full rounded-lg border bg-transparent p-2"/></label>
      <label>内容<textarea required name="body" maxLength={500} rows={4} className="mt-1 block w-full rounded-lg border bg-transparent p-2"/></label>
      <p>端末で暗号化し、Cloudflareに非公開で保存します。管理者と定期メンテナンスで内容を確認します。個人情報やパスワードは書かないでください。</p>
      <button className="justify-self-start rounded-lg bg-blue-700 px-4 py-2 font-bold text-white disabled:opacity-50">{busy?'送信中…':'暗号化して送信'}</button>
    </fieldset>
    <p role="status">{message}</p>
  </form>
}

type Report={id:number;created:number;kind:'bug'|'request';title:string;body:string;error?:boolean};
const date=new Intl.DateTimeFormat('ja-JP',{dateStyle:'short',timeStyle:'medium',timeZone:'Asia/Tokyo'});
export function ReportInbox(){
  const [cursors,setCursors]=useState<number[]>([]);
  const [revision,refresh]=useState(0);
  const [result,setResult]=useState<{items:Report[];more:boolean}>();
  const [error,setError]=useState('');
  useEffect(()=>{
    const controller=new AbortController();
    setResult(undefined);
    setError('');
    const before=cursors.at(-1);
    async function load(){
      const res=await fetch('/api/feedback'+(before?'?before='+before:''),{
        cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(25000)])});
      if(!res.ok)throw Error();
      const data=await res.json();
      if(!Array.isArray(data.items))throw Error();
      if(!controller.signal.aborted)setResult(data);
    }
    load().catch(()=>{if(!controller.signal.aborted)setError('報告を取得できません。権限と接続を確認してください。')});
    return ()=>controller.abort();
  },[cursors,revision]);
  return <section className="grid gap-3 text-sm">
    <div className="flex items-center gap-4"><strong>非公開の要望・バグ報告</strong>
      <button className="rounded-lg border px-3 py-2" onClick={()=>{setCursors([]);refresh(n=>n+1)}}>最新に更新</button>
    </div>
    <p role="status">{error||(!result?'読み込み中…':result.items.length?'新着順（日本時間）':'投稿はありません。')}</p>
    {result?.items.map(item=><details key={item.id} className="min-w-0 rounded-xl border bg-white p-4 [overflow-wrap:anywhere]">
      <summary className="cursor-pointer">#{item.id} {item.error?'復号できません':item.kind==='bug'?'バグ報告':'要望'} ・ {date.format(item.created)}
        <strong className="mt-1 block">{item.title}</strong></summary>
      <p className="mt-3 whitespace-pre-wrap">{item.body}</p>
    </details>)}
    <div className="flex gap-4">
      {!!cursors.length&&<button onClick={()=>setCursors(c=>c.slice(0,-1))}>前へ</button>}
      {result?.more&&<button onClick={()=>setCursors([...cursors,result.items.at(-1)!.id])}>次へ</button>}
    </div>
  </section>
}
