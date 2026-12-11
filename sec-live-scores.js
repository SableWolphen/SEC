/* Secure SEC football live scores. Reads public confirmed scores only.
   The existing private scoreboard job handles provider calls / authorization.
   This browser client never writes results or changes anyone's picks. */
(()=>{
"use strict";
const app=()=>window.SEC_BRIDGE;
const client=()=>window.secOnline?.getClient?.();
const host=()=>document.getElementById("sec-live-score-strip");
const esc=x=>String(x==null?"":x).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
let busy=false,queued=false,lastRequest=0,lastError="",activeRequest=0;
let realtimeConnected=false,realtimeChannel=null;
const fingerprints=new Map();
const now=()=>Date.now();
const visible=()=>document.visibilityState!=="hidden";
const isScore=x=>Number.isInteger(x)&&x>=0;
const clock=g=>Date.parse(g?.kickoff||g?.kickoff_at||"");
function liveWindow(g,time=now()){
 const kick=clock(g);
 if(g?.liveStatus==="live")return true;
 return Number.isFinite(kick)&&kick>0&&time>=kick-30*60000&&time<=kick+7*3600000&&
    !["final","canceled","postponed"].includes(g?.liveStatus);
}
function shouldFetchFast(){
 const w=app()?.week?.();
 return Boolean(w?.games?.some(g=>liveWindow(g))||
   (app()?.view?.()==="game-center"&&liveWindow(window.SEC_PREMIUM?.chooseGame?.())));
}
function renderStatus(){
 const el=host(),a=app();if(!el||a?.view?.()!=="picks")return;
 const games=a.week()?.games||[];
 const unpicked=games.filter(g=>now()<clock(g)&&
   !a.state?.().picks?.[g.id]&&!window.SEC_FEATURES?.isUnavailable?.(g));
 const live=games.filter(g=>g.liveStatus==="live");
 const starting=games.filter(g=>liveWindow(g));
 const gameDay=live.length>0||starting.length>0;
 document.body?.classList?.toggle?.("sec-game-day-active",gameDay);
 if(!gameDay){el.hidden=true;el.innerHTML="";return;}
 el.hidden=false;
 const recent=live.map(g=>g.scoreUpdatedAt).filter(Boolean).map(Date.parse).filter(Number.isFinite);
 const newest=recent.length?Math.max(...recent):0;
 const age=newest?now()-newest:null;
 const stale=age!=null&&age>3*60000;
 const heading=live.length?'🔴 '+live.length+' game'+(live.length===1?'':'s')+' LIVE':'🏈 Game-day scores';
 const scores=live.map(g=>'<span class="sec-live-mini-score"><b>'+esc(g.away)+'</b> '+(isScore(g.awayScore)?g.awayScore:'–')+
    ' <span aria-hidden="true">·</span> '+(isScore(g.homeScore)?g.homeScore:'–')+' <b>'+esc(g.home)+'</b>'+
    (g.statusDetail?' <small>'+esc(g.statusDetail)+'</small>':'')+'</span>').join("");
 el.innerHTML='<div class="sec-live-strip-title"><strong>'+heading+'</strong><span>'+
   (stale?'Score feed delayed':lastError?'Retrying score feed':live.length?(realtimeConnected?'Live updates on':'Auto-updating scores'):'Automatic updates near kickoff')+
   '</span></div>'+(scores?'<div class="sec-live-mini-scores">'+scores+'</div>':'')+
   (unpicked.length?'<button type="button" data-slate-next class="sec-live-next-pick">'+
     unpicked.length+' open pick'+(unpicked.length===1?'':'s')+' · Jump to next ↓</button>':'')+
   '<small>Provider-confirmed scores · refreshes automatically while this page is open</small>';
}
function matchValue(g){
 return [g.game_status,g.status_detail,g.away_score,g.home_score,g.winner,g.kickoff_at,g.espn_event_id,
  g.live_possession_code,g.live_down,g.live_distance,g.live_position_text,g.live_field_percent,
  g.live_drive_summary,g.live_last_play,g.live_situation_updated_at].join("|");
}
async function refresh(force=false){
 const a=app(),c=client();
 const viewing=a?.view?.();
 if(!a||!["home","picks","league","game-center"].includes(viewing)||!visible()||!c)return;
 // A forced refresh (week change, realtime nudge) during a poll runs right after it.
 if(busy){if(force)queued=true;return;}
 // Unchanged pregame schedules need just an occasional recheck, never 30s.
 if(!force&&now()-lastRequest<(shouldFetchFast()?30000:180000))return;
 const selected=a.week?.();
 const primary=viewing==="game-center"?(window.SEC_SCORE_HUB?.scoreGames?.()||selected?.games||[]):["home","picks"].includes(viewing)?(selected?.games||[]):[];
 const focused=viewing==="game-center"?window.SEC_PREMIUM?.chooseGame?.():null;
 const games=["home","picks","game-center"].includes(viewing)?
  [...new Map([...primary,...(focused?[focused]:[])].map(g=>[g.id,g])).values()]:
  (a.weeks||[]).flatMap(w=>w.games)
   .filter(g=>Math.abs(now()-clock(g))<12*3600000||g.liveStatus==="live");
 if(!games.length)return;
 const ids=games.map(g=>g.id);
 const selectedWeek=viewing==="game-center"?(window.SEC_SCORE_HUB?.scoreWeekNumber?.()||selected?.num):selected?.num;
 busy=true;lastRequest=now();const request=++activeRequest;
 try{
  const response=await c.from("sec_games").select(
   "id,kickoff_at,winner,game_status,status_detail,away_score,home_score,score_updated_at,espn_event_id,provisional,spread_home,spread_source,"+
   "live_possession_code,live_down,live_distance,live_position_text,live_field_percent,live_drive_summary,live_last_play,live_situation_updated_at"
  ).in("id",ids);
  if(response?.error)throw response.error;
  if(!Array.isArray(response?.data))throw Error("Missing score response");
  const rows=response.data.filter(g=>ids.includes(g.id));
  // Never let a response from a previous view/week repaint a new one.
  if(request!==activeRequest||a.view?.()!==viewing||
     (viewing==="game-center"?(window.SEC_SCORE_HUB?.scoreWeekNumber?.()||a.week?.()?.num)!==selectedWeek:
      ["home","picks"].includes(viewing)&&a.week?.()?.num!==selectedWeek))return;
  const valid=rows.filter(g=>["scheduled","live","final","canceled","postponed"].includes(g.game_status));
  let changed=false,justFinal=false;
  for(const row of valid){
   const previous=fingerprints.get(row.id),signature=matchValue(row);
   if(previous!==signature){changed=true;fingerprints.set(row.id,signature);}
   const local=a.gameById?.[row.id];
   if(local&&row.game_status==="final"&&local.liveStatus!=="final"&&
      now()-Date.parse(row.kickoff_at)<30*3600000)justFinal=true;
   if(local){
    if(row.kickoff_at)local.kickoff=row.kickoff_at;
    local.liveStatus=row.game_status;
    local.statusDetail=row.status_detail||"";
    local.awayScore=row.away_score;
    local.homeScore=row.home_score;
    local.scoreUpdatedAt=row.score_updated_at;
     local.espnEventId=row.espn_event_id||null;
    local.livePossessionCode=row.live_possession_code||null;
    local.liveDown=row.live_down??null;
    local.liveDistance=row.live_distance??null;
    local.livePositionText=row.live_position_text||null;
    local.liveFieldPercent=row.live_field_percent??null;
    local.liveDriveSummary=row.live_drive_summary||null;
    local.liveLastPlay=row.live_last_play||null;
    local.liveSituationUpdatedAt=row.live_situation_updated_at||null;
    if(row.spread_home!=null&&row.spread_source){
     local.spread_home=row.spread_home;local.spread_source=row.spread_source;
    }
    if(row.provisional!=null)local.onlineProvisional=row.provisional;
    if(row.winner&&row.game_status==="final")a.state().results[row.id]=row.winner;
   }
  }
  window.SEC_FEATURES?.updateGames?.(valid,a);
  window.SEC_FAN?.ingestScores?.(valid);
  lastError="";
  if(viewing==="picks"){
   if(changed&&!document.activeElement?.matches?.("input,textarea,select"))a.renderPicks?.();
   renderStatus();
   window.SEC_GAMEDAY?.refresh?.();
  }
  if(viewing==="home"&&(changed||justFinal))window.SEC_HOME?.refresh?.();
  if(viewing==="game-center"&&(changed||justFinal))window.SEC_PREMIUM?.mount?.("game-center");
  if(viewing==="league")window.SEC_COMPETITIVE?.refreshPath?.();
  if(justFinal&&window.secOnline?.isSignedIn?.()){
   // Refresh only after an actual verified final, never on live estimates.
   // Club, football leaderboard and power rankings all use server RPCs.
   void window.secOnline?.refreshStandings?.(false);
   void window.SEC_LEAGUE_SETTINGS?.load?.(true);
   void window.SEC_POWER?.show?.(undefined,true);
  }
 }catch(e){
  lastError="Scores temporarily unavailable";
  if(a.view?.()==="picks")renderStatus();
  console.info("SEC live score refresh:",e?.message||"Unavailable");
 }finally{
  busy=false;
  if(queued){queued=false;void refresh(true);}
 }
}
// A game-score change is safe to use only as a notification; re-read the
// RLS-controlled score rows rather than blindly trusting a WebSocket payload.
// Realtime reduces the UI lag after the server's ESPN import, while polling
// remains essential if the socket is disconnected, suspended, or blocked.
function subscribeToScores(){
 const c=client();
 if(!c?.channel||realtimeChannel)return;
 try{
  realtimeChannel=c.channel("sec-public-game-scores");
  realtimeChannel.on("postgres_changes",{
   event:"UPDATE",schema:"public",table:"sec_games"
  },event=>{
   const id=String(event?.new?.id||"");
   const a=app();
   if(!id||!visible()||!["home","picks","league","game-center"].includes(a?.view?.()))return;
   // Only refresh if the updated result matters to the visible slate.
   if(["home","picks","game-center"].includes(a.view())&&!a.week?.()?.games?.some(g=>g.id===id)&&
    !(a.view()==="game-center"&&window.SEC_PREMIUM?.chooseGame?.()?.id===id))return;
   void refresh(true);
  }).subscribe(status=>{
   realtimeConnected=status==="SUBSCRIBED";
   if(app()?.view?.()==="picks")renderStatus();
  });
 }catch(e){
  realtimeConnected=false;
  realtimeChannel=null;
  console.info("SEC realtime unavailable; timed updates remain active:",e?.message||"Unavailable");
 }
}

document.addEventListener("click",event=>{
 if(event.target.closest?.('[data-week],[data-nav="picks"],[data-sport-tab="football"],[data-nav="current-sport"],[data-nav="league"],[data-nav="home"],[data-sdsx-game]')){
  setTimeout(()=>{renderStatus();void refresh(true);},0);
 }
});
document.addEventListener("visibilitychange",()=>{
 if(visible()){renderStatus();void refresh(true);}
});
setInterval(()=>{if(visible())void refresh();},30000);
renderStatus();
void refresh(true);
subscribeToScores();
window.SEC_LIVE_SCORES=Object.freeze({refresh,liveWindow,renderStatus});
})();
