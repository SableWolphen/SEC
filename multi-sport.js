/* Saturdays Down South — separate basketball/baseball Pick'em.
 * Legacy football storage, RPCs, and season are deliberately untouched.
 */
(()=>{
"use strict";
const SPORT={
 basketball:{name:"Men's Basketball",short:"Basketball",emoji:"🏀",startMonth:11,seasonStartYearOffset:-1,
  tagline:"Every possession. Every pick.",units:"points",maxTotal:300},
 baseball:{name:"Baseball",short:"Baseball",emoji:"⚾",startMonth:2,seasonStartYearOffset:0,
  tagline:"Nine innings. One winner.",units:"runs",maxTotal:80}
};
const MODES={straight:"Straight Picks",confidence:"Confidence",spread:"Against the Spread",h2h:"Head to Head"};
let feed={sports:{}},feedUpdated=null,feedIssue="",lastFeed=0,baseballSeries=null,seriesLoading=false;
const cache={basketball:{},baseball:{}};
const loading={basketball:false,baseball:false};
const pendingReload={basketball:false,baseball:false};
let lastAccountId=undefined;
const selectedWeeks={basketball:0,baseball:0};
for(const sport of Object.keys(selectedWeeks)){
 try{
  const stored=Number(sessionStorage.getItem("sec-week-"+sport+"-"+currentSeason(sport)));
  if(Number.isInteger(stored)&&stored>0&&stored<=70)selectedWeeks[sport]=stored;
 }catch(_error){/* private browsing can disable browser storage */}
}
const statusFilters={basketball:"all",baseball:"all"};
const notices={basketball:"",baseball:""};
const updating={basketball:0,baseball:0};
let refreshTimer=0;
// Live game night: score-only reads every 30s around tip-off, plus realtime
// nudges when the database publishes sport score changes.
const LIVE_COLUMNS="id,game_status,status_detail,away_score,home_score,winner_code,kickoff_at,updated_at";
const liveBusy={basketball:false,baseball:false},liveQueued={basketball:false,baseball:false};
const liveChecked={basketball:0,baseball:0},liveError={basketball:"",baseball:""};
const quietLoad={basketball:false,baseball:false};
const scheduleTeam={basketball:null,baseball:null};
const openSchedule=new Set(),openMonths=new Set();
let sportChannel=null,sportRealtime=false;
const esc=v=>String(v==null?"":v).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const client=()=>window.secOnline?.getClient?.()||null;
const user=()=>window.secOnline?.getUser?.()||null;
const authPending=()=>Boolean(window.secOnline?.configured)&&window.secOnline?.isAuthReady?.()===false;
const whenAuthReady=()=>window.secOnline?.whenAuthReady?.()||Promise.resolve();
const unwrap=result=>{if(result.error)throw result.error;return result.data;};
// A hoisted declaration: the saved-week restore above runs before this line,
// and a const arrow threw there (silently caught), so the week was lost.
function currentSeason(sport,now=new Date()){
 const yr=now.getUTCFullYear();
 return now.getUTCMonth()>=7?yr+1:yr;
}
const seasons=(now=new Date())=>{
 const year=now.getUTCFullYear();
 return [
  {sport:"football",since:new Date(Date.UTC(now.getUTCMonth()>=7?year:year-1,7,1))},
  {sport:"basketball",since:new Date(Date.UTC(now.getUTCMonth()>=10?year:year-1,10,1))},
  {sport:"baseball",since:new Date(Date.UTC(now.getUTCMonth()>=1?year:year-1,1,1))}
 ];
};
function recommended(now=new Date()){
 return seasons(now).sort((a,b)=>b.since-a.since)[0].sport;
}
function year(sport){return currentSeason(sport);}
function seasonLabel(sport){
 const y=year(sport);
 return sport==="basketball"?(y-1)+"–"+String(y).slice(-2):String(y);
}
function nameOf(sport){return sport==="football"?"Football":SPORT[sport].name;}
function target(sport){return sport==="football"?"picks":sport;}
function prettyTime(input){
 const d=new Date(input);
 if(!Number.isFinite(d.getTime()))return "Time pending";
 return d.toLocaleString("en-US",{timeZone:"America/Chicago",month:"short",day:"numeric",
  hour:"numeric",minute:"2-digit",timeZoneName:"short"});
}
function timeLabel(iso){
 const ms=new Date(iso).getTime();
 if(!Number.isFinite(ms))return "Time unknown";
 if(ms<=Date.now())return "Locked";
 const mins=Math.ceil((ms-Date.now())/60000);
 if(mins<60)return "Locks in "+mins+"m";
 if(mins<1440)return "Locks in "+Math.floor(mins/60)+"h";
 return "Locks "+prettyTime(iso);
}
const byId=id=>document.getElementById(id);
const banner=(text,cls="sport-note")=>'<div class="'+cls+'" role="status">'+esc(text)+'</div>';
function renderHub(){
 const root=byId("sports-hub");if(!root)return;
 const active=recommended();
 const choices=["football","basketball","baseball"].sort((a,b)=>{const newest=seasons();return newest.find(x=>x.sport===b).since-newest.find(x=>x.sport===a).since;});
 const info={
 football:{emoji:"🏈",title:"Football",period:"Fall · Aug–Dec",detail:"The original SEC Pick'em. Leagues, chat, rivalry trophies and four modes."},
 basketball:{emoji:"🏀",title:"Basketball",period:"Winter · Nov–Apr",detail:"SEC men's basketball. Weekly winner picks and private leagues."},
 baseball:{emoji:"⚾",title:"Baseball",period:"Spring · Feb–Jun",detail:"SEC college baseball. Pick series games and track weekly results."}
 };
 root.innerHTML='<div class="sport-hub-intro"><div class="card-kicker">ONE CLUB · THREE SPORTS</div>'+
   '<h2>Choose your <span>game.</span></h2><p>One account. Three separate seasons of picks and competition.</p>'+
   '<div class="sport-auto-current">✦ Most recently started season: <strong>'+esc(nameOf(active))+'</strong></div></div>'+
   '<div class="sport-hub-grid">'+choices.map(s=>{
    const b=info[s];
    const count=Math.max(feed.sports?.[s]?.games?.length||0,cache[s]?.games?.filter?.(g=>g.sport===s&&g.season===year(s))?.length||0);
    return '<button type="button" class="sport-selection '+(s===active?"is-current":"")+'" data-go-sport="'+s+'">'+
     '<div class="sport-selection-top"><span class="sport-large-icon">'+b.emoji+'</span>'+
     (s===active?'<span class="sport-current-badge">LATEST SEASON</span>':'')+'</div>'+
     '<h3>'+b.title+'</h3><p class="sport-season-pill">'+b.period+'</p>'+
     '<p>'+b.detail+'</p>'+
     '<div class="sport-selection-footer">'+(s==="football"?"2026 season":String(year(s))+" season")+
     (typeof count==="number"&&s!=="football"?" · "+count+" verified games":"")+
     ' <span>Open picks →</span></div></button>';
   }).join("")+'</div>'+
   '<p class="sport-hub-footnote">Schedules come from verified sources. Seasons are chosen automatically by calendar date; switch sports anytime. '+
   'Football picks and leagues stay separate from the other sports.</p>';
}
async function fetchFeed(force=false){
 if(!force&&Date.now()-lastFeed<5*60000)return feed;
 try{
  const res=await fetch("./sports-schedules.json?refresh=1",{cache:"no-store"});
  if(!res.ok)throw Error("The sports schedule feed is temporarily unavailable");
  const data=await res.json();
  if(!data||typeof data.sports!=="object")throw Error("Unexpected sports schedule data");
  feed=data;feedUpdated=data.updated_at||null;feedIssue="";lastFeed=Date.now();
 }catch(e){feedIssue=e.message||"Schedule updates temporarily unavailable";}
 renderHub();return feed;
}
async function getBaseballSeries(){
 if(baseballSeries||seriesLoading)return;
 seriesLoading=true;
 try{
  const res=await fetch("./baseball-2027-series.json",{cache:"no-store"});
  if(!res.ok)throw Error("Conference series preview unavailable");
  const data=await res.json();
  if(data.season===2027&&Array.isArray(data.series)){
   baseballSeries=data;
  }
 }catch(error){console.warn("Baseball series schedule:",error.message);}
 finally{seriesLoading=false;if(window.SEC_BRIDGE?.view?.()==="baseball")renderSport("baseball");}
}
function renderSeries(s){
 if(s!=="baseball"||!baseballSeries||baseballSeries.season!==year("baseball"))return "";
 const all=baseballSeries.series;
 const weekends=[...new Set(all.map(x=>x.weekend))];
 const today=Date.now();
 const next=weekends.find(w=>all.some(x=>x.weekend===w&&Date.parse(x.end_date+"T23:59:59Z")>=today))||weekends.at(-1);
 const chosen=cache.baseball.seriesWeek||next;
 const group=all.filter(x=>x.weekend===chosen);
 return '<section class="sport-series-preview" aria-label="Official SEC baseball series schedule">'+
  '<div class="card-kicker">⚾ SEC BASEBALL · OFFICIAL 2027 SERIES</div>'+
  '<h3>Conference series preview <span>80 verified pairings</span></h3>'+
  '<p>Ten SEC weekends, eight series each. The SEC has released the opponents and weekend windows, but not every individual first pitch. '+
  'These series previews are <strong>not pickable games</strong>. Winner picks unlock when individual games have verified start dates.</p>'+
  '<div class="sport-week-list" role="group" aria-label="Baseball conference weekends">'+
  weekends.map(n=>'<button type="button" class="sport-week-button '+(chosen===n?"active":"")+
   '" data-series-week="'+n+'" aria-pressed="'+(chosen===n)+'">Series '+n+'</button>').join("")+'</div>'+
  '<div class="sport-series-grid">'+group.map(x=>'<article class="sport-series-card">'+
   '<strong>'+esc(x.away)+' <span>at</span> '+esc(x.home)+'</strong>'+
   '<small>SEC Weekend '+x.weekend+' · '+esc(x.start_date)+'–'+esc(x.end_date)+'</small>'+
   '<div class="sport-series-pending">Game dates &amp; first-pitch times pending</div>'+
   (window.SEC_FAN?.seriesPreviewCard?.(x)||"")+'</article>').join("")+'</div>'+
  '<p class="sport-series-source">Source: <a href="'+esc(baseballSeries.source_url)+
   '" target="_blank" rel="noopener noreferrer">SEC 2027 conference schedule ↗</a>. '+
  'Games may be rescheduled for TV, weather, travel or doubleheaders.</p></section>';
}
const allGames=(s,dbGames=cache[s].games)=>{
 const publicList=Array.isArray(feed.sports?.[s]?.games)?feed.sports[s].games:[];
 const dbList=(Array.isArray(dbGames)?dbGames:[]).filter(g=>g.sport===s&&g.season===year(s));
 // Server rows are the canonical pick identity. The published fixture feed can
 // use a different ID for the same matchup; reconcile before rendering cards.
 const merged=new Map(publicList.filter(g=>g.season===year(s)).map(g=>[g.id,{...g,imported:false}]));
 const fixtureKey=g=>[g.sport||s,g.season,String(g.away_code),String(g.home_code)].join("|");
 for(const g of dbList){
  const candidates=[...merged.entries()].filter(([,x])=>fixtureKey(x)===fixtureKey(g)&&
   Math.abs(Date.parse(x.kickoff_at)-Date.parse(g.kickoff_at))<=36*3600000);
  // Only merge an unambiguous fixture: never reassign picks across doubleheaders.
  if(candidates.length===1)merged.delete(candidates[0][0]);
  merged.set(g.id,{...(candidates.length===1?candidates[0][1]:{}),...g,imported:true});
 }
 return [...merged.values()].sort((a,b)=>new Date(a.kickoff_at)-new Date(b.kickoff_at));
};
const groups=(s,dbGames)=>{
 const map=new Map();
 for(const game of allGames(s,dbGames)){
  if(!map.has(game.week))map.set(game.week,[]);
  map.get(game.week).push(game);
 }
 return [...map.entries()].sort((a,b)=>a[0]-b[0]).map(([num,games])=>({num,games}));
};
const curWeek=(s,dbGames)=>{
 const sets=groups(s,dbGames);
 if(!sets.length)return null;
 const chosen=selectedWeeks[s];
 if(sets.some(w=>w.num===chosen))return sets.find(w=>w.num===chosen);
 const open=sets.find(w=>w.games.some(g=>g.game_status==="scheduled"&&new Date(g.kickoff_at).getTime()>Date.now()));
 selectedWeeks[s]=(open||sets.at(-1)).num;
 return open||sets.at(-1);
};
const ownLeague=s=>(cache[s].leagues||[]).find(l=>l.id===cache[s].active)||null;
function modeDesc(mode){
 return {straight:"One point for every correctly picked winner.",
 confidence:"Rank your confidence 1–N each week. Correct picks earn the assigned points.",
 spread:"Pick the team to cover the published spread. No line means the matchup cannot be selected.",
 h2h:"Compete against another member's weekly picks; pairings and scores update with finalized results."}[mode]||"";
}
function inLiveWindow(g,t=Date.now()){
 if(g?.game_status==="live")return true;
 const tip=Date.parse(g?.kickoff_at||"");
 return g?.game_status==="scheduled"&&Number.isFinite(tip)&&t>=tip-30*60000&&t<tip+5*3600000;
}
// How a live score looks for the player's pick: straight-up lead, or the
// cover margin in a spread league. Live leads never count as results.
function liveStanding(g,pick,mode){
 if(!pick?.pick_code||g.game_status!=="live"||!validSportScore(g.away_score)||!validSportScore(g.home_score))return "";
 const code=String(pick.pick_code);
 let margin=Number(g.home_score)-Number(g.away_score);
 if(mode==="spread"){
  if(g.spread_home===null||g.spread_home===undefined||!Number.isFinite(Number(g.spread_home)))return "";
  margin+=Number(g.spread_home);
 }
 if(margin===0)return "even";
 return code===String(margin>0?g.home_code:g.away_code)?"ahead":"behind";
}
function liveStrip(s,picks,mode){
 const t=Date.now(),games=allGames(s);
 const live=games.filter(g=>g.game_status==="live");
 const soon=games.filter(g=>g.game_status==="scheduled"&&Date.parse(g.kickoff_at)>t&&Date.parse(g.kickoff_at)-t<=3*3600000);
 if(!live.length&&!soon.length)return "";
 const label={ahead:mode==="spread"?"Covering":"Your pick leads",behind:mode==="spread"?"Not covering":"Your pick trails",even:"Even"};
 const rows=live.map(g=>{
  const standing=liveStanding(g,picks[g.id],mode);
  return '<button type="button" class="sport-live-row" data-sport-week="'+esc(g.week)+'" data-sport="'+s+'">'+
   '<span class="sport-live-teams"><b>'+esc(g.away_name)+'</b> '+(validSportScore(g.away_score)?Number(g.away_score):"–")+
   ' <span aria-hidden="true">·</span> '+(validSportScore(g.home_score)?Number(g.home_score):"–")+' <b>'+esc(g.home_name)+'</b></span>'+
   '<small>'+esc(g.status_detail||"Live")+(standing?' · <span class="is-'+standing+'">'+label[standing]+'</span>':
    picks[g.id]?.pick_code?'':' · No pick')+'</small></button>';
 }).join("");
 const next=soon[0];
 const nextLine=next?'<button type="button" class="sport-live-row is-next" data-sport-week="'+esc(next.week)+'" data-sport="'+s+'">'+
  '<span class="sport-live-teams">Next tip: <b>'+esc(next.away_name)+'</b> at <b>'+esc(next.home_name)+'</b></span>'+
  '<small>'+esc(timeLabel(next.kickoff_at))+(picks[next.id]?.pick_code?' · Picked':' · Needs your pick')+'</small></button>':"";
 const feedNote=liveError[s]?"Retrying the score feed":live.length?(sportRealtime?"Live updates on":"Scores refresh every 30 seconds"):"Live scores start at tip-off";
 return '<section class="sport-live-strip" aria-label="Live '+esc(SPORT[s].short)+' scores" aria-live="polite">'+
  '<div class="sport-live-title"><strong>'+(live.length?'🔴 '+live.length+' game'+(live.length===1?'':'s')+' live':SPORT[s].emoji+' Game night')+
  '</strong><span>'+esc(feedNote)+'</span></div>'+rows+nextLine+'</section>';
}
// The whole published season, grouped by month, filterable by school.
function renderSeasonSchedule(s){
 const all=allGames(s);
 if(!all.length)return "";
 const teams=new Map();
 for(const g of all)for(const [code,name] of [[g.away_code,g.away_name],[g.home_code,g.home_name]])
  if(SEC_IDS[String(code)]&&!teams.has(String(code)))teams.set(String(code),String(name||SEC_IDS[String(code)]));
 const favorite=window.SEC_BRIDGE?.state?.()?.favorite;
 const favoriteId=Object.keys(SEC_IDS).find(id=>SEC_IDS[id]===favorite);
 if(scheduleTeam[s]===null)scheduleTeam[s]=favoriteId&&teams.has(favoriteId)?favoriteId:"all";
 const chosen=teams.has(scheduleTeam[s])?scheduleTeam[s]:"all";
 const shown=chosen==="all"?all:all.filter(g=>String(g.away_code)===chosen||String(g.home_code)===chosen);
 const monthOf=d=>new Intl.DateTimeFormat("en-US",{timeZone:"America/Chicago",year:"numeric",month:"long"}).format(d);
 const byMonth=new Map();
 for(const g of shown){
  const d=new Date(g.kickoff_at);if(!Number.isFinite(d.getTime()))continue;
  const m=monthOf(d);if(!byMonth.has(m))byMonth.set(m,[]);byMonth.get(m).push(g);
 }
 const upcoming=shown.find(g=>Date.parse(g.kickoff_at)>=Date.now())||shown.at(-1);
 const currentMonth=upcoming?monthOf(new Date(upcoming.kickoff_at)):"";
 const picks=cache[s].picks||{};
 const options='<option value="all"'+(chosen==="all"?' selected':'')+'>All SEC teams</option>'+
  [...teams].sort((a,b)=>a[1].localeCompare(b[1])).map(([id,name])=>'<option value="'+esc(id)+'"'+(id===chosen?' selected':'')+'>'+
   (id===favoriteId?'★ ':'')+esc(name)+'</option>').join("");
 const record=chosen==="all"?"":(()=>{
  const done=shown.filter(g=>g.game_status==="final"&&g.winner_code);
  const won=done.filter(g=>String(g.winner_code)===chosen).length;
  return done.length?' · '+won+'–'+(done.length-won):'';
 })();
 return '<details class="sport-season-schedule" data-schedule-sport="'+s+'"'+(openSchedule.has(s)?' open':'')+'>'+
  '<summary><strong>'+SPORT[s].emoji+' Full '+esc(seasonLabel(s))+' schedule</strong>'+
  '<span>'+shown.length+' games'+esc(record)+'</span></summary>'+
  '<div class="sport-season-filter"><label for="sport-schedule-team-'+s+'">Team</label>'+
  '<select class="field" id="sport-schedule-team-'+s+'" data-schedule-team="'+s+'">'+options+'</select></div>'+
  [...byMonth].map(([month,games])=>{
   const key=s+"|"+month,open=openMonths.has(key)||(!openMonths.has(key+"|closed")&&month===currentMonth);
   return '<details class="sport-season-month" data-schedule-month="'+esc(key)+'"'+(open?' open':'')+'>'+
   '<summary><strong>'+esc(month)+'</strong><span>'+games.length+' games</span></summary>'+
   '<div class="sport-season-rows">'+games.map(g=>{
    const provisional=g.provisional===true||/provisional|pending/i.test(g.source||"");
    const when=provisional?new Date(g.kickoff_at).toLocaleDateString("en-US",{timeZone:"America/Chicago",
      weekday:"short",month:"short",day:"numeric"})+' · time TBA':prettyTime(g.kickoff_at);
    const scored=["live","final"].includes(g.game_status)&&validSportScore(g.away_score)&&validSportScore(g.home_score);
    const state=g.game_status==="final"?"Final"+(scored?" "+Number(g.away_score)+"–"+Number(g.home_score):""):
     g.game_status==="live"?"Live"+(scored?" "+Number(g.away_score)+"–"+Number(g.home_score):""):
     g.game_status==="canceled"?"Canceled":g.game_status==="postponed"?"Postponed":picks[g.id]?.pick_code?"Picked":"Open";
    return '<button type="button" class="sport-season-game" data-sport-week="'+esc(g.week)+'" data-sport="'+s+'"'+
     ' aria-label="Open Week '+esc(g.week)+': '+esc(g.away_name)+' at '+esc(g.home_name)+'">'+
     '<time>'+esc(when)+'</time><strong>'+esc(g.away_name)+' <span>at</span> '+esc(g.home_name)+'</strong>'+
     '<small>'+esc(state)+' · Week '+esc(g.week)+'</small></button>';
   }).join("")+'</div></details>';
  }).join("")+
  '<p class="sport-season-source">Games appear as official sources publish them. Unknown tournament opponents are never invented.</p></details>';
}
function alertsOn(){
 const id=user()?.id;if(!id)return false;
 try{return localStorage.getItem("sec-fan-alerts-"+id)==="on";}catch(_error){return false;}
}
// In-app pick reminder, the basketball/baseball twin of football's
// "picks lock in the next two hours" alert. Uses the same opt-in switch.
function remindSport(s){
 if(!SPORT[s]||!alertsOn())return;
 const t=Date.now(),picks=cache[s]?.picks||{};
 const due=(cache[s]?.games||[]).filter(g=>g.game_status==="scheduled"&&!picks[g.id]?.pick_code&&
  Date.parse(g.kickoff_at)>t&&Date.parse(g.kickoff_at)-t<=2*3600000)
  .sort((a,b)=>Date.parse(a.kickoff_at)-Date.parse(b.kickoff_at));
 if(!due.length)return;
 const key="sec-sport-remind-"+user().id+"-"+s+"-"+due[0].id;
 try{if(sessionStorage.getItem(key))return;sessionStorage.setItem(key,"1");}catch(_error){return;}
 const msg=SPORT[s].emoji+" "+due.length+" "+SPORT[s].short.toLowerCase()+" pick"+(due.length===1?"":"s")+
  " lock"+(due.length===1?"s":"")+" "+timeLabel(due[0].kickoff_at).replace(/^Locks /,"").toLowerCase()+": "+due[0].away_name+" at "+due[0].home_name+".";
 if(document.visibilityState==="visible")window.SEC_BRIDGE?.toast?.(msg);
 else if(typeof Notification!=="undefined"&&Notification.permission==="granted"){
  try{new Notification("Gamedays Down South",{body:msg,tag:key});}catch(_error){}
 }
}
async function liveRefresh(s,extraIds=[]){
 const c=client(),games=cache[s]?.games;
 if(!SPORT[s]||!c||typeof c.from!=="function"||!Array.isArray(games)||!games.length)return;
 if(liveBusy[s]){liveQueued[s]=true;return;}
 const ids=[...new Set([...games.filter(g=>inLiveWindow(g)).map(g=>g.id),...extraIds.filter(id=>games.some(g=>g.id===id))])];
 if(!ids.length)return;
 liveBusy[s]=true;const seq=updating[s];
 try{
  const result=await c.from("sec_sport_games").select(LIVE_COLUMNS).in("id",ids);
  if(result?.error)throw result.error;
  if(seq!==updating[s]||cache[s]?.games!==games)return;
  let changed=false,finished=false;
  for(const row of Array.isArray(result?.data)?result.data:[]){
   const local=games.find(g=>g.id===row.id);
   if(!local||!["scheduled","live","final","canceled","postponed"].includes(row.game_status))continue;
   const fields=["game_status","status_detail","away_score","home_score","winner_code","kickoff_at"];
   if(fields.some(f=>(local[f]??null)!==(row[f]??null))){
    if(local.game_status!=="final"&&row.game_status==="final")finished=true;
    for(const f of fields)local[f]=row[f]??null;
    local.updated_at=row.updated_at||local.updated_at;
    changed=true;
   }
  }
  liveChecked[s]=Date.now();liveError[s]="";
  if(changed){
   const typing=document.activeElement?.matches?.("input,textarea,select");
   if(window.SEC_BRIDGE?.view?.()===s&&!typing)renderSport(s);
   window.SEC_GAMEDAY?.renderSport?.(s);
  }
  // A verified final changes standings; re-read them once, quietly.
  if(finished)void load(s,false,true);
 }catch(e){
  liveError[s]="Scores temporarily unavailable";
  console.info("SEC "+s+" live scores:",e?.message||"Unavailable");
 }finally{
  liveBusy[s]=false;
  if(liveQueued[s]){liveQueued[s]=false;void liveRefresh(s);}
 }
}
// Realtime is a nudge only: re-read the public score row rather than trusting
// the socket payload. Needs sec_sport_games in the realtime publication;
// without it, the 30-second score reads keep working.
function subscribeSportScores(){
 const c=client();
 if(!c?.channel||sportChannel)return;
 try{
  sportChannel=c.channel("sec-public-sport-scores");
  sportChannel.on("postgres_changes",{event:"UPDATE",schema:"public",table:"sec_sport_games"},event=>{
   const s=String(event?.new?.sport||""),id=String(event?.new?.id||"");
   if(!SPORT[s]||!id||document.visibilityState==="hidden"||window.SEC_BRIDGE?.view?.()!==s)return;
   if(!(cache[s]?.games||[]).some(g=>g.id===id))return;
   void liveRefresh(s,[id]);
  }).subscribe(status=>{
   sportRealtime=status==="SUBSCRIBED";
  });
 }catch(e){
  sportChannel=null;sportRealtime=false;
  console.info("SEC sport realtime unavailable; timed score reads remain active:",e?.message||"Unavailable");
 }
}
function renderSport(s){
 const root=byId("sport-"+s+"-content");if(!root)return;
 const conf=SPORT[s],active=ownLeague(s),w=curWeek(s),weeks=groups(s);
 const person=user(),signed=Boolean(person&&client()),data=cache[s]||{};
 const picks=data.picks||{},saved=data.tiebreakers||{};

 const isSpread=active?.mode==="spread";
 const weekFinal=w?w.games.filter(g=>g.game_status==="final"):[];
 const chosen=w?w.games.filter(g=>Boolean(picks[g.id]?.pick_code)).length:0;
 // Cards and the weekly strip share one grader so a spread pick is never
 // labelled by the straight-up winner.
 const graded=weekFinal.filter(g=>["correct","incorrect"].includes(pickOutcome(g,picks[g.id],active?.mode)));
 const right=graded.filter(g=>pickOutcome(g,picks[g.id],active?.mode)==="correct").length;
 const scoreLabel=isSpread?"COVERS RIGHT":"RIGHT PICKS";
 const sportStrip=w?'<section class="weekly-score-strip sport-week-score" aria-label="Your Week '+w.num+' results">'+
   '<div class="week-score-primary"><small>WEEK '+w.num+' · '+scoreLabel+'</small><strong>'+right+'<span> / '+graded.length+'</span></strong>'+
   '<small>'+(graded.length?(graded.length-right)+' missed · confirmed winners':'No picks graded yet')+'</small></div>'+
   '<div class="week-score-metric"><strong>'+chosen+'<span>/'+w.games.length+'</span></strong><small>Picks made</small></div>'+
   '<div class="week-score-metric"><strong>'+weekFinal.length+'<span>/'+w.games.length+'</span></strong><small>Final games</small></div></section>':"";
 const header='<div class="sport-heading"><div class="sport-heading-icon">'+conf.emoji+'</div>'+
  '<div><div class="card-kicker">SEC '+conf.name.toUpperCase()+' · '+seasonLabel(s)+'</div>'+
  '<h2>'+esc(conf.tagline)+'</h2><p>Pick each winner. Score points together. Win your league.</p></div>'+
  '</div>';
 const feedStatus=feed.sports?.[s]||{};
 const totalGames=allGames(s).length;
 const teamCounts=feedStatus.sec_team_game_counts||{};
 const coverageCount=Object.entries(feedStatus.team_coverage||{}).filter(([id,n])=>SEC_IDS[id]&&Number(n)>0).length;
 const health='<details class="sport-schedule-health"><summary>Schedule health · '+totalGames+
   ' games · '+coverageCount+'/16 school feeds</summary><div class="sport-health-details">'+
   '<p>Last synced: '+esc(feedUpdated?prettyTime(feedUpdated):"Not yet synced")+
   '. Updates check official imports and ESPN school schedules. Missing games are flagged, not invented.</p>'+
   (Object.keys(teamCounts).length?'<p>Games per SEC school: '+
    Object.entries(teamCounts).sort((a,b)=>Number(a[1])-Number(b[1]))
     .map(([id,n])=>esc(id)+': '+Number(n)).join(' · ')+'</p>':'')+
   '<button type="button" class="ghost-btn" data-sport-action="refresh" data-sport="'+s+'">Recheck schedule</button>'+
   '</div></details>';
 const due=allGames(s).filter(g=>g.game_status==="scheduled"&&Date.parse(g.kickoff_at)>Date.now())
   .sort((a,b)=>Date.parse(a.kickoff_at)-Date.parse(b.kickoff_at));
 const needsPick=due.filter(g=>!picks[g.id]?.pick_code);
 const nextPick=needsPick[0];
 const quickAction=nextPick?'<section class="sport-next-pick" aria-label="Your next unpicked game">'+
   '<div><strong>'+needsPick.length+' upcoming games need picks</strong>'+
   '<small>Next: '+esc(nextPick.away_name)+' at '+esc(nextPick.home_name)+' · '+esc(prettyTime(nextPick.kickoff_at))+'</small></div>'+
   '<button type="button" data-sport-week="'+nextPick.week+'" data-sport="'+s+'">Pick now →</button></section>':'';
 const note=feedStatus.warning?banner(feedStatus.warning,"sport-warning"):"";
 const status=feedIssue?banner(feedIssue,"sport-warning"):"";
 const stale=data.error?banner(data.error,"sport-warning"):"";
 const loadingText=loading[s]&&!quietLoad[s]?banner("Checking verified games and league results…"):"";
 const leagues=renderLeagues(s,signed,active);
 const statusOf=g=>g.game_status==="live"?"live":
   g.game_status==="final"?"final":"upcoming";
 const selectedStatus=statusFilters[s]||"needs-pick";
 let games="";
 if(!weeks.length){
  games='<div class="sport-empty"><span>'+conf.emoji+'</span><h3>Waiting for the official schedule</h3>'+
   '<p>The '+year(s)+' '+conf.name.toLowerCase()+' schedule will appear as verified fixtures become available. '+
   'No kickoff times or winners will be made up.</p>'+
   '<button type="button" class="ghost-btn" data-sport-action="refresh" data-sport="'+s+'">Check for matchups</button></div>';
 }else{
  games='<div class="sport-week-list" role="group" aria-label="Choose a game week">'+weeks.map(group=>
   '<button type="button" data-sport-week="'+group.num+'" data-sport="'+s+'" class="sport-week-button '+(group.num===w?.num?"active":"")+
   '" aria-pressed="'+(group.num===w?.num)+'">Week '+group.num+'<small>'+group.games.length+' games</small></button>').join("")+'</div>'+
   '<div class="sport-slate-heading"><div><div class="card-kicker">THE SLATE</div><h3>Week '+w.num+' matchups <span>('+w.games.length+')</span></h3></div>'+
   '<div class="sport-mode-label">'+esc(active?MODES[active.mode]:"Straight Picks")+'</div></div>'+
   '<div class="sport-game-filters" role="group" aria-label="Filter '+conf.short+' games by status">'+
   [["needs-pick","To pick"],["all","All games"],["upcoming","Upcoming"],["live","Live"],["final","Final"]].map(([key,label])=>
    '<button type="button" class="sport-game-filter '+(selectedStatus===key?"active":"")+
    '" data-sport-filter="'+key+'" data-sport="'+s+'" aria-pressed="'+(selectedStatus===key)+'">'+
    label+' <small>'+w.games.filter(g=>key==="all"||(key==="needs-pick"?g.game_status==="scheduled"&&Date.parse(g.kickoff_at)>Date.now()&&!picks[g.id]?.pick_code:statusOf(g)===key)).length+'</small></button>').join("")+'</div>'+
   '<div class="sport-swipe-tools"><span>Swipe between matchups</span><div><button type="button" data-swipe-step="-1" data-sport="'+s+'" aria-label="Previous matchup">‹</button><output class="sport-swipe-count" aria-live="polite">1 / '+w.games.length+'</output><button type="button" data-swipe-step="1" data-sport="'+s+'" aria-label="Next matchup">›</button></div></div>'+ 
   '<div class="sport-games-grid sport-swipe-grid" data-swipe-grid="'+s+'">'+(w.games.filter(g=>selectedStatus==="all"||(selectedStatus==="needs-pick"?g.game_status==="scheduled"&&Date.parse(g.kickoff_at)>Date.now()&&!picks[g.id]?.pick_code:statusOf(g)===selectedStatus))
    .map(g=>gameCard(s,g,active,picks,w)).join("")||
    '<p class="sport-games-no-status">'+(selectedStatus==="needs-pick"?"All available picks are done for this week! Choose All games to review them.":"No games in this view. Choose All games to see the full slate.")+'</p>')+
   '</div>'+
   renderTiebreak(s,w,active,saved);
 }
 // Keep the basketball/baseball picks pages task-first, like football.
 // League management and diagnostic information remain accessible, but do not
 // interrupt the week picker and game cards.
 const leagueOptions='<option value="solo" '+(!active?'selected':'')+'>My Picks · Solo</option>'+
  (data.leagues||[]).map(l=>'<option value="'+esc(l.id)+'" '+(l.id===active?.id?'selected':'')+'>'+esc(l.name)+'</option>').join("");
 const compactContext='<div class="sport-pick-context"><strong>'+conf.emoji+' '+esc(conf.name)+' Picks</strong>'+
  '<label class="sport-quick-league">League <select data-change-sport="'+s+'" aria-label="Choose '+esc(conf.name)+' league">'+leagueOptions+'</select></label></div>';
 const extras='<details class="sport-picks-extras"><summary>League options &amp; schedule details</summary>'+
  leagues+health+renderSeries(s)+'</details>';
 root.innerHTML=compactContext+note+status+stale+loadingText+liveStrip(s,picks,active?.mode)+games+
  (w?sportStrip:'')+extras+renderSeasonSchedule(s);
}
function renderLeaguePanel(s){
 if(!SPORT[s])return "";
 return renderLeagues(s,!!user(),ownLeague(s));
}
function renderLeagues(s,signed,league){
 const data=cache[s],season=year(s);
 const available=data.leagues||[];
 const options='<option value="solo" '+(!data.active?'selected':'')+'>My Picks · Solo</option>'+available.map(l=>'<option value="'+esc(l.id)+'" '+(l.id===data.active?'selected':'')+'>'+
  esc(l.name)+' · '+esc(MODES[l.mode])+'</option>').join("");
 const notice=notices[s]?banner(notices[s],"sport-notice"):"";
 if(!signed){
  if(authPending())return '<section class="sport-league-shell" aria-live="polite"><div class="sport-league-top">'+
   '<div><div class="card-kicker">YOUR PLAYER ACCOUNT</div><h3>Restoring your account…</h3>'+
   '<p>Checking your existing SEC Pick’em login. No new account is needed when you switch sports.</p></div></div></section>';
  return '<section class="sport-league-shell"><div class="sport-league-top"><div><div class="card-kicker">YOUR PLAYER ACCOUNT</div>'+
   '<h3>Use your existing account.</h3><p>One login works for football, basketball and baseball. Sign in to continue; do not create another account.</p></div>'+
   '<button type="button" data-nav="league" class="primary-btn">Log in to your account</button></div></section>'+notice;
 }
 const dropdown=true?'<div class="sport-active-choice"><label class="input-label" for="sport-league-'+s+'">Playing in</label>'+
  '<select class="field" id="sport-league-'+s+'" data-change-sport="'+s+'">'+options+'</select></div>':"";
 const tools='<div class="sport-league-tools"><details><summary>Create a '+esc(SPORT[s].short)+' league</summary>'+
  '<label class="input-label" for="sport-name-'+s+'">League name</label>'+
  '<input id="sport-name-'+s+'" class="field" maxlength="70" placeholder="My '+esc(SPORT[s].short)+' crew">'+
  '<label class="input-label" for="sport-mode-'+s+'">How should picks be scored?</label>'+
  '<select class="field" id="sport-mode-'+s+'">'+Object.entries(MODES).map(([k,v])=>'<option value="'+k+'">'+esc(v)+'</option>').join("")+'</select>'+
  '<p class="helper">Each sport league has its own invite link, leaderboard and picks.</p>'+
  '<button type="button" class="primary-btn" data-sport-action="create" data-sport="'+s+'">Create league</button></details>'+
  '<details><summary>Join with invite code</summary><label class="input-label" for="sport-invite-'+s+'">Invite code</label>'+
  '<input class="field" id="sport-invite-'+s+'" maxlength="10" placeholder="10-character code">'+
  '<button type="button" class="ghost-btn" data-sport-action="join" data-sport="'+s+'">Join league</button></details></div>';
 const leagueMeta=league?'<div class="sport-current-league"><div class="card-kicker">'+esc(MODES[league.mode])+' · '+season+'</div>'+
  '<strong>'+esc(league.name)+'</strong><p>'+esc(modeDesc(league.mode))+'</p>'+
  '<div class="sport-league-actions"><button class="ghost-btn" type="button" data-sport-action="share" data-sport="'+s+'">Share invite</button>'+
  '<button class="ghost-btn" type="button" data-sport-action="refresh" data-sport="'+s+'">Refresh standings</button></div></div>':"";
 const standings=league?renderStandings(s,league):'<p class="helper">Solo picks are saved to your account. Join a league only to compete.</p>';
 return '<section class="sport-league-shell" aria-label="Online sports leagues">'+
  '<div class="sport-account-banner" role="status"><span aria-hidden="true">✓</span> Signed in as <strong>'+esc(user()?.email||"your SEC account")+'</strong>'+
  ' <span>· Same account for all three sports</span></div>'+
  '<div class="sport-league-top"><div><div class="card-kicker">YOUR '+esc(SPORT[s].short.toUpperCase())+' LEAGUE</div>'+
  '<h3>Make your picks count.</h3><p>Choose solo for personal picks, or a league to compete with friends.</p></div>'+
  (league?'<span class="sport-league-code">Invite: '+esc(league.invite_code)+'</span>':'')+'</div>'+
  dropdown+leagueMeta+standings+tools+'</section>'+notice;
}
function renderStandings(s,league){
 const rows=cache[s].standings||[];
 const head='<div class="sport-scoreboard-title"><h4>League standings</h4><span>Confirmed finals only</span></div>';
 if(!rows.length)return head+'<p class="helper">No verified standings yet.</p>';
 const table='<div class="sport-score-scroll"><table class="sport-standings"><thead><tr>'+
  '<th>Rank</th><th>Player</th><th>Picks</th><th>Week</th><th>Season</th></tr></thead><tbody>'+
  rows.map((r,i)=>'<tr><td>'+String(i+1)+'</td><td data-player-id="'+esc(r.user_id)+'">'+esc(r.display_name||"Player")+(window.SEC_PRIDE?.badge?.(r.user_id)||"")+
   (r.user_id===user()?.id?' ★':'')+'</td><td>'+Number(r.picked||0)+'</td>'+
   '<td>'+Number(r.week_points||0)+'</td><td>'+Number(r.season_points||0)+'</td></tr>').join("")+
  '</tbody></table></div>';
 let extra="";
 if(league.mode==="h2h"){
  const pairs=cache[s].pairings||[];
  extra='<div class="sport-h2h-matches"><strong>Head-to-head this week</strong>'+
   (pairs.length?pairs.map(p=>'<div class="sport-h2h-pair">'+esc(p.a_name)+' '+Number(p.a_points||0)+
    ' vs '+(p.b_name?esc(p.b_name)+' '+Number(p.b_points||0):'BYE')+
    ' <span>'+esc(p.status)+'</span></div>').join(""):'<p class="helper">Matchups appear when players join.</p>')+'</div>';
 }
 return head+table+extra;
}
const SEC_IDS={333:"ALA",8:"ARK",2:"AUB",57:"FLA",61:"UGA",96:"UK",99:"LSU",145:"MISS",344:"MSST",142:"MIZ",201:"OU",2579:"SC",2633:"TENN",251:"TEX",245:"TAMU",238:"VAN"};
const schoolMark=code=>{const school=SEC_IDS[String(code)];return school?window.SDS_VISUALS?.mark?.(school,{className:"mini-logo"})||"":"";};
function sportTeamContext(s,g,code){
 const school=SEC_IDS[String(code)],record=school?window.SEC_TEAM_RECORDS?.entry?.(school,s):null,parts=[];
 const badge=school?window.SEC_RANKINGS?.badge?.(school,s):"";
 if(badge)parts.push(badge);
 if(record?.overall)parts.push("Record "+esc(record.overall));
 if(g.spread_home!=null&&Number.isFinite(Number(g.spread_home))){
  const spread=(String(code)===String(g.home_code)?1:-1)*Number(g.spread_home);
  parts.push("Line "+(spread>0?"+":"")+spread.toFixed(1));
 }
 return parts.length?'<small class="sport-team-context">'+parts.join(" · ")+'</small>':"";
}
function validSportScore(value){
 return value!==null&&value!==undefined&&value!==""&&Number.isInteger(Number(value))&&Number(value)>=0&&Number(value)<=999;
}
function pickOutcome(g,pick,mode){
 if(!pick?.pick_code||g.game_status!=="final")return null;
 const code=String(pick.pick_code);
 if(mode!=="spread")return g.winner_code?(String(g.winner_code)===code?"correct":"incorrect"):null;
 if(g.spread_home===null||g.spread_home===undefined||g.spread_home===""||!Number.isFinite(Number(g.spread_home))||
    !validSportScore(g.home_score)||!validSportScore(g.away_score))return null;
 const margin=Number(g.home_score)-Number(g.away_score)+Number(g.spread_home);
 if(margin===0)return "push";
 return code===String(margin>0?g.home_code:g.away_code)?"correct":"incorrect";
}
function gameCard(s,g,league,picks,week){
 const mode=league?.mode||"straight",old=picks[g.id];
 const start=new Date(g.kickoff_at).getTime();
 const locked=!(Number.isFinite(start)&&start>Date.now()&&g.game_status==="scheduled");
 const canPick=Boolean(user()&&g.imported&&!locked&&(mode!=="spread"||g.spread_home!==null&&g.spread_home!==undefined&&Number.isFinite(Number(g.spread_home))));
 const scored=["live","final"].includes(g.game_status)&&validSportScore(g.away_score)&&validSportScore(g.home_score);
 const phase=String(g.status_detail||"").slice(0,42);
 const result=g.game_status==="final"?(g.winner_code?"FINAL · "+(g.winner_code===g.home_code?g.home_name:g.away_name)+" wins":"FINAL") :
  g.game_status==="live"?"LIVE"+(phase?" · "+phase:""):g.game_status==="canceled"?"CANCELED":timeLabel(g.kickoff_at);
 const outcome=pickOutcome(g,old,mode);
 const verdict=outcome==="push"?"Push · no points":outcome==="correct"?
  (mode==="spread"?"✓ Correct cover":"✓ Correct pick"):outcome==="incorrect"?
  (mode==="spread"?"✕ Incorrect cover":"✕ Incorrect pick"):
  old&&g.game_status==="final"?"Result pending verification":"";
 const availability=!user()?"Sign in to pick":!g.imported?"Syncing game to secure pick server":locked?"Picks locked":
  mode==="spread"&&(g.spread_home===null||g.spread_home===undefined)?"Waiting for a published spread":"Choose a winner";
 const opt=code=>'<button type="button" class="sport-team-option '+(String(old?.pick_code)===String(code)?'selected':'')+
  '" data-sport-action="pick" data-sport="'+s+'" data-game="'+esc(g.id)+'" data-sport-pick="'+esc(code)+'"'+(SEC_IDS[String(code)]?' data-sds-school="'+SEC_IDS[String(code)]+'"':'')+' '+
  (!canPick?'disabled':'')+' aria-pressed="'+(String(old?.pick_code)===String(code))+'">'+
  '<span class="sport-team-top"><span class="sport-team-label">'+schoolMark(code)+'<span class="sport-team-name">'+esc(code===g.away_code?g.away_name:g.home_name)+sportTeamContext(s,g,code)+'</span></span>'+
  (scored?'<span class="sport-team-score '+(Number(code===g.away_code?g.away_score:g.home_score)>Number(code===g.away_code?g.home_score:g.away_score)?"is-leading":"")+
   '" aria-label="'+esc(code===g.away_code?g.away_name:g.home_name)+' score">'+Number(code===g.away_code?g.away_score:g.home_score)+'</span>':"")+'</span>'+
  '<span class="sport-check">'+(String(old?.pick_code)===String(code)?"✓":"○")+'</span></button>';
 const num=week?.games.length||1;
 const weekIds=new Set((week?.games||[]).map(x=>x.id));
 const used=new Set(Object.entries(picks).filter(([id,p])=>id!==g.id&&weekIds.has(id)).map(([,p])=>p.confidence_points));
 const options=Array.from({length:num},(_,i)=>i+1).map(n=>
   '<option value="'+n+'" '+(n===old?.confidence_points?'selected':'')+' '+(used.has(n)?'disabled':'')+'>'+n+' point'+(n===1?'':'s')+'</option>').join("");
 const currentName=old?.pick_code===g.home_code?g.home_name:old?.pick_code===g.away_code?g.away_name:"";
 // An unconfirmed tipoff/first pitch is only a provisional pick lock, never a real start time.
 const provisional=g.provisional===true||String(g.source||"").includes("provisional");
 const lockText=locked?"Picks locked":provisional?"Provisional pick lock "+prettyTime(g.kickoff_at):g.imported?"Locks at start":"Awaiting verified game";
 return '<article class="sport-game-card sport-football-style"><div class="sport-game-top"><span>'+String(g.week).padStart(2,"0")+' / MATCHUP</span>'+
  '<span class="'+(g.game_status==="live"?"sport-live":"")+'">'+esc(provisional&&!locked?"Tipoff TBA":prettyTime(g.kickoff_at))+'</span></div>'+
  '<p class="sport-kickoff">'+esc(g.away_name)+' vs '+esc(g.home_name)+'</p>'+
  '<div class="sport-team-options">'+opt(g.away_code)+'<span class="sport-vs">VS</span>'+opt(g.home_code)+'</div>'+
  '<div class="sport-pick-status"><span>'+esc(currentName?"Your pick: "+currentName:verdict||availability)+'</span><span class="sport-lock-label">'+esc(lockText)+'</span></div>'+
  (mode==="confidence"&&canPick?'<div class="sport-confidence"><label>Confidence value</label>'+
    '<select data-confidence="'+esc(g.id)+'" aria-label="Confidence points for '+esc(g.away_name)+' vs '+esc(g.home_name)+'">'+
    '<option value="">Choose</option>'+options+'</select></div>':'')+
  (mode==="spread"&&g.spread_home!==null&&g.spread_home!==undefined?
   '<p class="sport-odds">Published home spread: '+Number(g.spread_home)+' · pick the team to cover</p>':'')+
  (window.SEC_FAN?.sportCenter?.(s,g)?'<details class="sport-game-more"><summary>Game details &amp; source</summary>'+window.SEC_FAN.sportCenter(s,g)+'</details>':"")+
  (verdict?'<p class="sport-game-foot">'+esc(verdict)+'</p>':"")+
  '<small class="sport-game-provider">Source: '+esc(g.source||"ESPN")+'</small></article>';
}
function renderTiebreak(s,w,league,saved){
 if(!w||!w.games.length)return "";
 const last=w.games.slice().sort((a,b)=>Date.parse(b.kickoff_at)-Date.parse(a.kickoff_at))[0];
 const past=Date.now()>=Date.parse(last.kickoff_at)||last.game_status!=="scheduled";
 const done=saved?.[w.num];
 const can=Boolean(league&&user()&&last.imported&&!past);
 return '<section class="sport-tiebreak"><div class="card-kicker">🎯 WEEK '+w.num+' TIEBREAKER</div>'+
  '<h3>Predict the combined '+esc(SPORT[s].units)+'.</h3>'+
  '<p>'+esc(last.away_name)+' vs '+esc(last.home_name)+
   ' · Last scheduled kickoff of this week. Closest total breaks a tie.</p>'+
  '<div class="sport-tie-form"><input class="field" id="sport-total-'+s+'" type="number" min="0" max="'+SPORT[s].maxTotal+
   '" value="'+esc(done?.predicted_total??"")+'" placeholder="Combined '+SPORT[s].units+'" '+(!can?'disabled':'')+'>'+
  '<button type="button" class="primary-btn" data-sport-action="total" data-sport="'+s+'" '+(!can?'disabled':'')+'>Save prediction</button></div>'+
  '<div class="helper">'+esc(done?"Saved: "+done.predicted_total+" total "+SPORT[s].units:past?"Prediction closed":"Submit before the last game starts")+'</div></section>';
}
function inform(s,msg){notices[s]=msg;renderSport(s);
 if(window.SEC_BRIDGE?.view?.()==="league")window.SEC_FAN?.renderLeagueChoice?.();
}
async function load(s,force=false,quiet=false){
 if(!SPORT[s])return;
 if(loading[s]){if(force)pendingReload[s]=true;return;}
 loading[s]=true;quietLoad[s]=quiet;
 // Background refreshes keep the slate on screen instead of flashing a banner.
 if(!quiet)renderSport(s);
 const seq=++updating[s];
 try{
  await whenAuthReady();
  await fetchFeed(force);
  const c=client(),u=user(),yr=year(s);
  if(!c||!u){
   let games=[];
   if(c){
    const list=await c.from("sec_sport_games").select("*").eq("sport",s).eq("season",yr).order("kickoff_at");
    if(!list.error)games=(list.data||[]).filter(g=>g.sport===s&&g.season===yr);
   }
   if(seq!==updating[s])return; // A login change happened while fetching public games.
   cache[s]={games,leagues:[],picks:{},standings:[],tiebreakers:{},pairings:[],active:null};
   return;
  }
  // First load server-registered fixtures and saved picks immediately.
  // ESPN sync is maintenance work, not a prerequisite for tapping a team:
  // a failed/slow sync must never block pick interaction.
  const shouldSync=force||Date.now()-(cache[s].lastServerSync||0)>16*60000;
  const [g,l]=await Promise.all([
   c.from("sec_sport_games").select("*").eq("sport",s).eq("season",yr).order("kickoff_at"),
   c.from("sec_sport_leagues").select("id,name,mode,invite_code,owner_id,sport,season").eq("sport",s).eq("season",yr).order("created_at")
  ]);
  const games=(unwrap(g)||[]).filter(x=>x.sport===s&&x.season===yr);
  const leagues=(unwrap(l)||[]).filter(x=>x.sport===s&&x.season===yr);
  let active=cache[s].active||localStorage.getItem("ss-sec-sport-league-"+s+"-"+yr);
  if(active==="solo")active=null;
   else if(!leagues.some(item=>item.id===active))active=leagues[0]?.id||null;
  const invitation=new URLSearchParams(location.search);
  if(invitation.get("sport")===s&&invitation.get("sportLeague")&&invitation.get("sportLeague")?.length===10){
   const invite=invitation.get("sportLeague");
   try{
    const join=unwrap(await c.rpc("sec_sport_join_league",{p_code:invite}));
    active=join;localStorage.setItem("ss-sec-sport-league-"+s+"-"+yr,active);
    const again=unwrap(await c.from("sec_sport_leagues").select("id,name,mode,invite_code,owner_id,sport,season").eq("sport",s).eq("season",yr));
    leagues.splice(0,leagues.length,...(again||[]));
    const url=new URL(location.href);url.searchParams.delete("sport");url.searchParams.delete("sportLeague");
    history.replaceState(null,"",url.pathname+url.search+"#"+s);
   }catch(e){notices[s]="Invite error: "+e.message;}
  }
  let picks={},standings=[],tiebreakers={},pairings=[];
  if(!active){
   const ids=games.map(g=>g.id);
   const result=ids.length?await c.from("sec_sport_personal_picks").select("game_id,pick_code").eq("user_id",u.id).in("game_id",ids):null;
    if(result?.error){notices[s]="Solo cloud saving requires the personal-picks database migration.";}
    const p=result&&!result.error?result.data:[];
   picks=Object.fromEntries((p||[]).map(x=>[x.game_id,x]));

  }

  const standingsWeek=curWeek(s,games)?.num||1;
  if(active){
   const [p,st,t]=await Promise.all([
    c.from("sec_sport_picks").select("game_id,pick_code,confidence_points").eq("league_id",active).eq("user_id",u.id),
    c.rpc("sec_sport_standings",{p_league:active,p_week:standingsWeek}),
    c.from("sec_sport_tiebreakers").select("week,predicted_total,game_id").eq("league_id",active).eq("user_id",u.id)
   ]);
   picks=Object.fromEntries((unwrap(p)||[]).map(x=>[x.game_id,x]));
   standings=unwrap(st)||[];
   tiebreakers=Object.fromEntries((unwrap(t)||[]).map(x=>[x.week,x]));
   const target=leagues.find(x=>x.id===active);
   if(target?.mode==="h2h"){
    const h=await c.rpc("sec_sport_h2h_week",{p_league:active,p_week:standingsWeek});
    pairings=unwrap(h)||[];
   }
  }
  if(seq!==updating[s]||user()?.id!==u.id)return;
  const oldSync=cache[s].lastServerSync;
  cache[s]={games,leagues,picks,standings,tiebreakers,pairings,active,lastServerSync:shouldSync?Date.now():oldSync,error:""};
  // The player may have opened another week while this request was running.
  if(active&&curWeek(s)?.num!==standingsWeek)void refreshWeek(s);
  localStorage.setItem("ss-sec-sport-league-"+s+"-"+yr,active||"solo");
  if(shouldSync&&typeof c.functions?.invoke==="function"){
   // Never await sync here; it can return 503 without affecting existing picks.
   void c.functions.invoke("sec-sport-sync",{body:{sport:s}})
    .then(response=>{if(response?.error)console.warn("Sport schedule sync:",response.error.message);})
    .catch(error=>console.warn("Sport schedule sync:",error?.message));
  }
 }catch(e){cache[s].error=e.message||"This sport is temporarily unavailable";console.warn("SEC sports:",e);}
 finally{
  loading[s]=false;quietLoad[s]=false;
  if(!quiet||!document.activeElement?.matches?.("input,textarea,select"))renderSport(s);
  renderHub();window.SEC_GAMEDAY?.renderSport?.(s);
  subscribeSportScores();remindSport(s);
  if(window.SEC_BRIDGE?.view?.()==="league")window.SEC_FAN?.renderLeagueChoice?.();
  if(pendingReload[s]){pendingReload[s]=false;void load(s,true);}
 }
}
async function action(btn){
 const s=btn.dataset.sport;const what=btn.dataset.sportAction;
 if(!SPORT[s])return;
 const c=client(),me=user(),l=ownLeague(s);
 try{
  if(what==="refresh"){await load(s,true);return;}
  if(!c||!me)throw Error("Sign in under League first.");
  if(what==="create"){
   const n=byId("sport-name-"+s)?.value?.trim(),m=byId("sport-mode-"+s)?.value;
   if(!n||n.length<2)throw Error("Enter a league name.");
   const rows=unwrap(await c.rpc("sec_sport_create_league",{p_sport:s,p_season:year(s),p_name:n,p_mode:m}));
   cache[s].active=rows?.[0]?.league_id;
   notices[s]="League created! Share the invite code with friends.";
   await load(s,true);return;
  }
  if(what==="join"){
   const code=byId("sport-invite-"+s)?.value?.trim().toUpperCase();
   if(!code||code.length!==10)throw Error("Enter a 10-character league code.");
   cache[s].active=unwrap(await c.rpc("sec_sport_join_league",{p_code:code}));
   notices[s]="Welcome to your new league!";
   await load(s,true);return;
  }
  if(!l&&what!=="pick")throw Error("Create or join a "+SPORT[s].short+" league first.");
  if(what==="pick"){
   const g=allGames(s).find(game=>game.id===btn.dataset.game);
   if(!g||!g.imported)throw Error("This game hasn't been validated by the server yet. Refresh.");
   if(Date.now()>=Date.parse(g.kickoff_at))throw Error("This game is locked.");
   const conf=l?.mode==="confidence"?Number(document.querySelector('[data-confidence="'+g.id+'"]')?.value):null;
   if(l?.mode==="confidence"&&!conf)throw Error("Choose a unique weekly confidence value first.");
   if(l)unwrap(await c.rpc("sec_sport_save_pick",{p_league:l.id,p_game:g.id,p_pick:btn.dataset.sportPick,p_confidence:conf}));
    else unwrap(await c.rpc("sec_sport_save_personal_pick",{p_game:g.id,p_pick:btn.dataset.sportPick}));
   notices[s]=l?"League pick saved online.":"Personal pick saved online.";
   document.dispatchEvent(new CustomEvent("sec-sport-pick-result",{detail:{sport:s,game:g.id,ok:true}}));
   if(statusFilters[s]==="needs-pick")statusFilters[s]="all";
   // The server confirmed this pick; keep it in view without a full reload.
   cache[s].picks={...(cache[s].picks||{}),[g.id]:{
    game_id:g.id,pick_code:btn.dataset.sportPick,
    ...(conf?{confidence_points:conf}:{})
   }};
   renderSport(s);
   requestAnimationFrame(()=>{const grid=document.querySelector('[data-swipe-grid="'+s+'"]');const cards=[...grid?.querySelectorAll(".sport-game-card")||[]];const target=cards.find(card=>card.querySelector('[data-game="'+g.id+'"]'));if(grid&&target)grid.scrollLeft=target.offsetLeft-(cards[0]?.offsetLeft||0);});return;
  }
  if(what==="total"){
   const week=curWeek(s);if(!week)throw Error("No games this week.");
   const last=week.games.slice().sort((a,b)=>Date.parse(b.kickoff_at)-Date.parse(a.kickoff_at))[0];
   const raw=byId("sport-total-"+s)?.value?.trim();
   if(!raw||!Number.isInteger(Number(raw)))throw Error("Enter a whole-number total.");
   unwrap(await c.rpc("sec_sport_save_tiebreaker",{p_league:l.id,p_game:last.id,p_total:Number(raw)}));
   notices[s]="Week "+week.num+" tiebreaker saved.";await load(s);return;
  }
  if(what==="share"){
   const url=new URL(location.href);
   url.searchParams.set("sport",s);url.searchParams.set("sportLeague",l.invite_code);url.hash=s;
   try{if(navigator.share){await navigator.share({title:"Join my SEC "+SPORT[s].short+" league",url:url.href});return;}}
   catch(e){if(e.name==="AbortError")return;}
   await navigator.clipboard.writeText(url.href);
   notices[s]="Invite link copied!";renderSport(s);return;
  }
 }catch(error){if(what==="pick")document.dispatchEvent(new CustomEvent("sec-sport-pick-result",{detail:{sport:s,game:btn.dataset.game,ok:false,message:error.message||"Could not save pick"}}));inform(s,error.message||"Something went wrong");}
}
document.addEventListener("click",ev=>{
 const to=ev.target.closest?.("[data-go-sport]");
 if(to){ev.preventDefault();window.SEC_BRIDGE?.setView(to.dataset.goSport==="football"?"picks":to.dataset.goSport);return;}
 const button=ev.target.closest?.("[data-sport-action]");
 if(button){ev.preventDefault();if(button.dataset.sportAction==="pick"){if(button.dataset.saving==="1")return;button.dataset.saving="1";button.setAttribute("aria-busy","true");const card=button.closest(".sport-game-card");const status=card?.querySelector(".sport-pick-status > span");if(status)status.textContent="Saving pick…";void action(button).finally(()=>{button.dataset.saving="0";button.removeAttribute("aria-busy");});}else void action(button);return;}
 const statusButton=ev.target.closest?.("[data-sport-filter]");
 if(statusButton&&SPORT[statusButton.dataset.sport]&&
   ["needs-pick","all","upcoming","live","final"].includes(statusButton.dataset.sportFilter)){
  ev.preventDefault();
  statusFilters[statusButton.dataset.sport]=statusButton.dataset.sportFilter;
  renderSport(statusButton.dataset.sport);return;
 }
 const swipe=ev.target.closest?.("[data-swipe-step]");
 if(swipe){ev.preventDefault();const grid=document.querySelector('[data-swipe-grid="'+swipe.dataset.sport+'"]');if(grid){const cards=[...grid.querySelectorAll('.sport-game-card')];const current=Math.round(grid.scrollLeft/Math.max(grid.clientWidth,1));const target=Math.max(0,Math.min(cards.length-1,current+Number(swipe.dataset.swipeStep)));if(cards[target])grid.scrollTo({left:cards[target].offsetLeft-cards[0].offsetLeft,behavior:window.matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});}return;}
 const series=ev.target.closest?.("[data-series-week]");
 if(series){cache.baseball.seriesWeek=Number(series.dataset.seriesWeek);renderSport("baseball");return;}
  const week=ev.target.closest?.("[data-sport-week]");
 if(week){selectedWeeks[week.dataset.sport]=Number(week.dataset.sportWeek);
  try{sessionStorage.setItem("sec-week-"+week.dataset.sport+"-"+year(week.dataset.sport),String(selectedWeeks[week.dataset.sport]));}catch(_error){}
  // A jump from the live strip or full schedule shows the whole week's slate.
  const jump=week.closest?.(".sport-season-schedule,.sport-live-strip");
  if(jump)statusFilters[week.dataset.sport]="all";
  renderSport(week.dataset.sport); /* Avoid a full fetch on week navigation. */
  if(jump)byId("sport-"+week.dataset.sport+"-content")?.scrollIntoView?.({behavior:"smooth",block:"start"});
  if(!loading[week.dataset.sport])void refreshWeek(week.dataset.sport); }
});
document.addEventListener("scroll",ev=>{const grid=ev.target?.closest?.('[data-swipe-grid]');if(!grid)return;const cards=grid.querySelectorAll('.sport-game-card');if(!cards.length)return;const current=Math.min(cards.length,Math.max(1,Math.round(grid.scrollLeft/Math.max(grid.clientWidth,1))+1));const count=grid.previousElementSibling?.querySelector('.sport-swipe-count');if(count)count.textContent=current+' / '+cards.length;},true);
document.addEventListener("change",ev=>{
 const team=ev.target.dataset?.scheduleTeam;
 if(SPORT[team]){scheduleTeam[team]=String(ev.target.value||"all");openSchedule.add(team);renderSport(team);return;}
 const s=ev.target.dataset?.changeSport;
 if(!SPORT[s])return;
 selectLeague(s,ev.target.value);
});
function authChanged(){
 const next=user()?.id||null;
 if(lastAccountId===next)return;
 lastAccountId=next;
 // Keep all cached picks scoped to their player; never show the previous user's leagues.
 for(const sport of Object.keys(SPORT)){cache[sport]={};notices[sport]="";updating[sport]++;}
 const active=window.SEC_BRIDGE?.view?.();
 if(SPORT[active]){renderSport(active);void load(active,true);}
}
// Week navigation stays instant; only the week-specific standings and
// head-to-head pairings are re-read, and only if nothing newer replaced them.
async function refreshWeek(s){
 const c=client(),u=user(),active=cache[s]?.active,week=curWeek(s)?.num;
 if(!c||!u||!active||!week)return;
 const seq=updating[s];
 try{
  const mode=(cache[s].leagues||[]).find(x=>x.id===active)?.mode;
  const [st,h]=await Promise.all([
   c.rpc("sec_sport_standings",{p_league:active,p_week:week}),
   mode==="h2h"?c.rpc("sec_sport_h2h_week",{p_league:active,p_week:week}):Promise.resolve(null)
  ]);
  if(seq!==updating[s]||cache[s].active!==active||curWeek(s)?.num!==week||user()?.id!==u.id)return;
  cache[s].standings=unwrap(st)||[];
  if(h)cache[s].pairings=unwrap(h)||[];
  renderSport(s);
 }catch(e){console.warn("SEC sports week:",e?.message||e);}
}
function selectLeague(s,id){
 if(!SPORT[s]||typeof id!=="string"||!id)return;
 updating[s]++;cache[s].picks={};cache[s].standings=[];
 cache[s].tiebreakers={};cache[s].pairings=[];notices[s]="";
 cache[s].active=id==="solo"?null:id;
 localStorage.setItem("ss-sec-sport-league-"+s+"-"+year(s),id);
 renderSport(s);
 void load(s,true);
}
// Home reads a short, picks-only summary of the sport that is in season, so
// the Home screen follows basketball in winter instead of an empty football week.
function homeSummary(s){
 if(!SPORT[s]||!Array.isArray(cache[s]?.games))return null;
 const sets=groups(s);if(!sets.length)return null;
 const now=Date.now(),picks=cache[s].picks||{};
 const open=sets.find(w=>w.games.some(g=>g.game_status==="scheduled"&&Date.parse(g.kickoff_at)>now));
 const w=open||sets.at(-1);
 let chosen=0,unpickedOpen=0,lockedMissing=0,live=0;
 for(const g of w.games){
  const picked=Boolean(picks[g.id]?.pick_code);
  const openGame=g.game_status==="scheduled"&&Date.parse(g.kickoff_at)>now;
  if(g.game_status==="live")live++;
  if(picked)chosen++;else if(openGame)unpickedOpen++;else if(!["canceled","postponed"].includes(g.game_status))lockedMissing++;
 }
 const total=w.games.length;
 return {sport:s,week:w.num,total,chosen,unpickedOpen,lockedMissing,open:w.games.filter(g=>g.game_status==="scheduled"&&Date.parse(g.kickoff_at)>now).length,
  percent:total?Math.round(chosen*100/total):0,live,signedIn:Boolean(user()&&client())};
}
function warm(s){
 if(!SPORT[s])return Promise.resolve();
 if(Array.isArray(cache[s]?.games)||loading[s])return Promise.resolve();
 return load(s,false,true);
}
function mount(route){
 renderHub();
 if(!SPORT[route]){void fetchFeed();return;}
 renderSport(route);
 void window.SEC_TEAM_RECORDS?.refresh?.()?.then?.(()=>{
  if(window.SEC_BRIDGE?.view?.()===route)renderSport(route);
 });
 if(route==="baseball")void getBaseballSeries();
 void load(route);
}
// Game night: score-only reads every 30 seconds around tip-off. Leagues,
// picks and standings re-load quietly every five minutes, and right after a
// verified final. Pick reminders check the cached slate on the same timer.
let lastPoll=0;
setInterval(()=>{
 for(const sport of Object.keys(SPORT))remindSport(sport);
 const active=window.SEC_BRIDGE?.view?.();
 if(!SPORT[active]||document.visibilityState!=="visible")return;
 const moment=Date.now();
 if((cache[active]?.games||[]).some(g=>inLiveWindow(g,moment)))void liveRefresh(active);
 if(document.activeElement?.matches?.("input,textarea,select")||moment-lastPoll<300000)return;
 lastPoll=moment;void load(active,false,true);
},30000);
document.addEventListener("visibilitychange",()=>{
 const active=window.SEC_BRIDGE?.view?.();
 if(document.visibilityState==="visible"&&SPORT[active])void liveRefresh(active);
});
// Remember which schedule panels are open so 30-second score updates do not
// fold them shut. "toggle" does not bubble, so listen in the capture phase.
document.addEventListener("toggle",ev=>{
 const el=ev.target;
 if(el?.dataset?.scheduleSport){el.open?openSchedule.add(el.dataset.scheduleSport):openSchedule.delete(el.dataset.scheduleSport);}
 const month=el?.dataset?.scheduleMonth;
 if(month){
  if(el.open){openMonths.add(month);openMonths.delete(month+"|closed");}
  else{openMonths.delete(month);openMonths.add(month+"|closed");}
 }
},true);
window.SEC_SPORTS=Object.freeze({mount,recommended,homeSummary,warm,year,seasonLabel,allGames,liveRefresh,liveStanding,groups,renderHub,renderSport,load,authChanged,selectLeague,renderLeaguePanel,getState:s=>cache[s]});
if(["sports","basketball","baseball"].includes(window.SEC_BRIDGE?.view?.()))mount(window.SEC_BRIDGE.view());
})();
