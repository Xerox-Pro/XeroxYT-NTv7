import {useEffect,useRef,useState} from "react"
import {ChevronLeft,ChevronRight,Play,X} from "lucide-react"
import "./play-shelf.css"
const stories=[
 ["xerox-vision","Xerox Vision","空から選ぶ着地点。街に降りたら、次の一手は君が決める。"],
 ["aeria-starfall","Aeria · Starfall","リラと星の門へ。二つの空をつなぐ旅に出よう。"],
 ["neon-run","NEON RUN","ネオンの高架を二段ジャンプで駆け抜けよう。"],
 ["sky-hop","SKY HOP","羽ばたく高さを調整して、雲のゲートの中心へ。"],
 ["flip-dash","FLIP DASH","一瞬で上下反転。ふたつのレールを渡り歩こう。"]
]
const games="https://xerox-games-omega.vercel.app"
export default function PlayShelf(){
 const ref=useRef<HTMLVideoElement>(null)
 const [closed,close]=useState(()=>{try{return sessionStorage.getItem("hideGamesFilm")==="1"}catch{return false}})
 const [which,select]=useState(()=>Math.floor(Math.random()*stories.length))
 const [running,setRun]=useState(false)
 const [slug,title,desc]=stories[which]
 function go(i:number){setRun(false);select((which+i+stories.length)%stories.length)}
 useEffect(()=>{
   const hide=()=>{if(document.hidden)ref.current?.pause()}
   const observer=typeof IntersectionObserver==="undefined"?undefined:new IntersectionObserver(items=>{if(!items[0].isIntersecting)ref.current?.pause()})
   if(ref.current)observer?.observe(ref.current)
   document.addEventListener("visibilitychange",hide)
   return ()=>{document.removeEventListener("visibilitychange",hide);observer?.disconnect()}
 },[running,which,closed])
 if(closed)return null
 return <aside className="xg-promo" aria-label="Xerox Games の広告動画">
   <div className="xg-trailer">{running?
     <video ref={ref} key={slug} autoPlay muted controls playsInline src={"/xg/"+slug+".mp4"} poster={"/xg/"+slug+".webp"} aria-label={title+" の紹介動画"} onError={()=>setRun(false)}/>:
     <button className="xg-poster" onClick={()=>setRun(true)} aria-label={title+" の紹介動画を再生"}>
       <img loading="lazy" alt="" src={"/xg/"+slug+".webp"}/><span><Play fill="white" size={22}/></span>
     </button>}</div>
   <div className="xg-caption">
     <small>広告　·　Xerox Games</small>
     <strong>{title}</strong><p>{desc}</p>
     <div><a href={games+"/?play="+slug} onClick={e=>{
       if(window.parent===window||location.pathname!=="/game-hub")return
       e.preventDefault()
       const parentUrl=document.referrer?new URL(document.referrer).origin:games
       if([games,"https://xeroxapp044.vercel.app"].includes(parentUrl))parent.postMessage({xg:"launch",game:slug},parentUrl)
     }}>ゲームを開く</a>
     <button aria-label="前のゲーム" onClick={()=>go(-1)}><ChevronLeft size={18}/></button>
     <span>{which+1} / {stories.length}</span>
     <button aria-label="次のゲーム" onClick={()=>go(1)}><ChevronRight size={18}/></button></div>
   </div>
   <button aria-label="今回の広告を閉じる" className="xg-close" onClick={()=>{close(true);try{sessionStorage.setItem("hideGamesFilm","1")}catch{}}}><X size={17}/></button>
 </aside>
}
