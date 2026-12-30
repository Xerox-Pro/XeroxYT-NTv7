import {useEffect,useRef,useState,type FormEvent} from "react"
import {apiFetch} from "../lib/apiTransport.mjs"

const allowed=["https://xerox-games-omega.vercel.app","https://xeroxapp044.vercel.app"]
export function gamesIntent(){
 const entry=history.state?.__xerox_page?.path
 const q=new URLSearchParams(location.search||String(entry||"").split("?")[1]||"").get("xerox")
 return window.opener&&(q==="account"||q==="video")?q:""
}
type Choice={videoId:string;title:string;author?:string;channelTitle?:string}
export default function GamesLink({username}:{username:string}){
 const intent=gamesIntent()
 const [partner,setPartner]=useState<{target:string;nonce:string}|null>(null)
 const [msg,setMsg]=useState("ゲーム画面と接続中…")
 const [busy,setBusy]=useState(false)
 const [items,setItems]=useState<Choice[]>([])
 const job=useRef<AbortController|undefined>(undefined)
 useEffect(()=>{
   function receive(e:MessageEvent){
     if(e.source!==window.opener||!allowed.includes(e.origin)||e.data?.xg!==intent||
       !/^[0-9a-f]{64}$/.test(e.data.nonce))return
     setPartner({target:e.origin,nonce:e.data.nonce})
     setMsg("")
   }
   window.addEventListener("message",receive)
   for(const domain of allowed)window.opener?.postMessage({xg:"ready",intent},domain)
   return ()=>{window.removeEventListener("message",receive);job.current?.abort()}
 },[intent])
 const send=(payload:object)=>{
   if(!partner||!window.opener||window.opener.closed){setMsg("ゲーム画面から開き直してください。");return}
   window.opener.postMessage({...payload,xg:intent,nonce:partner.nonce},partner.target)
   setMsg("ゲームに戻ります。");window.setTimeout(()=>window.close(),250)
 }
 async function approve(){
   if(busy||!partner)return
   setBusy(true)
   try{
     const r=await fetch("/api/account/xerox-grant",{method:"POST",credentials:"same-origin",
       headers:{"Content-Type":"application/json"},cache:"no-store",signal:AbortSignal.timeout(20000),
       body:JSON.stringify({...partner,expected:username})})
     if(!r.ok)throw Error()
     const body=await r.json();if(!body.proof)throw Error()
     send({proof:body.proof})
   }catch{setMsg("連携できませんでした。ログイン状態を確認して、もう一度お試しください。");setBusy(false)}
 }
 async function search(e:FormEvent<HTMLFormElement>){
   e.preventDefault()
   const q=String(new FormData(e.currentTarget).get("search")||"").trim()
   if(!q||!partner)return
   job.current?.abort()
   const a=job.current=new AbortController()
   setBusy(true);setItems([]);setMsg("検索しています…")
   try{
     const r=await apiFetch("/api/search?page=1&q="+encodeURIComponent(q),{credentials:"same-origin",signal:a.signal})
     const data=await r.json()
     if(!r.ok)throw Error()
     const choices:Choice[]=(Array.isArray(data)?data:data.videos||[]).filter((v:Choice)=>/^[\w-]{11}$/.test(v.videoId)&&typeof v.title==="string").slice(0,24)
     if(!a.signal.aborted){setItems(choices);setMsg(choices.length?"ゲーム内の小窓で開く動画を選択":"該当する動画がありません。")}
   }catch{if(!a.signal.aborted)setMsg("検索できませんでした。ログインと通信をご確認ください。")}
   finally{if(!a.signal.aborted)setBusy(false)}
 }
 const video=intent==="video"
 return <main className="min-h-screen bg-gray-100 p-4 sm:p-10 text-gray-950">
   <section className="max-w-xl mx-auto bg-white p-6 rounded-3xl shadow-sm border border-gray-200">
     <div className="text-sm font-medium text-blue-700 mb-3">{video?"XeroxYT-NT2":"Xerox Account"}　 /　{username}</div>
     <h1 className="text-2xl font-semibold">{video?"動画を選ぶ":"Xerox Games と連携"}</h1>
     {video?<form onSubmit={search} className="flex gap-2 mt-4">
       <input name="search" required aria-label="動画を検索" maxLength={130} type="search" placeholder="キーワードで検索" className="min-w-0 flex-1 p-3 bg-gray-100 rounded-xl"/>
       <button className="bg-blue-700 text-white font-medium px-5 rounded-xl" disabled={!partner||busy}>検索</button>
     </form>:<>
       <p className="my-4 text-sm leading-6">ユーザー名とアカウントIDを共有し、ゲームの記録をこのアカウントに保存します。パスワードと視聴履歴は共有しません。</p>
       <p className="text-xs text-gray-500 break-all mb-5">{partner?.target}</p>
       <button className="w-full bg-blue-700 disabled:opacity-40 py-3 text-white rounded-xl font-medium" disabled={!partner||busy} onClick={approve}>{busy?"連携中…":"同意してゲームに戻る"}</button>
     </>}
     <p role="status" className="mt-4 text-sm text-gray-500">{msg}</p>
     {items.map((v,i)=><button className="flex items-center gap-3 text-left w-full py-3 border-b border-gray-100" key={v.videoId+i} onClick={()=>send({video:v.videoId,title:v.title.slice(0,128)})}>
       <img loading="lazy" width={108} height={61} className="rounded-lg object-cover aspect-video" alt="" src={"https://i.ytimg.com/vi/"+v.videoId+"/mqdefault.jpg"}/>
       <span className="text-sm line-clamp-3">{v.title}</span>
     </button>)}
     <button className="py-3 mt-3 w-full text-sm" onClick={()=>window.close()}>キャンセル</button>
   </section>
 </main>
}
