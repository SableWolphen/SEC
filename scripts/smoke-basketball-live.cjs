/* Game-night basketball: live score strip, 30-second score reads, the
 * full-season schedule by team, pick reminders and Home's in-season summary.
 * All Supabase calls are mocked; nothing is written anywhere.
 */
"use strict";
const fs=require("node:fs"),vm=require("node:vm"),assert=require("node:assert/strict");
const NOW=Date.parse("2026-12-11T19:00:00Z");
const iso=ms=>new Date(ms).toISOString();
const base={sport:"basketball",season:2027,source:"ESPN",winner_code:null,away_score:null,home_score:null,status_detail:null};
const liveGame={...base,id:"bb-live",week:6,kickoff_at:iso(NOW-60*60000),away_code:"2633",away_name:"Tennessee",
 home_code:"333",home_name:"Alabama",game_status:"live",away_score:41,home_score:38,status_detail:"2nd Half 12:04"};
const soonGame={...base,id:"bb-soon",week:6,kickoff_at:iso(NOW+60*60000),away_code:"57",away_name:"Florida",
 home_code:"96",home_name:"Kentucky",game_status:"scheduled"};
const janGame={...base,id:"bb-jan",week:10,kickoff_at:"2027-01-09T23:00:00Z",away_code:"333",away_name:"Alabama",
 home_code:"99",home_name:"LSU",game_status:"scheduled"};
const games=[liveGame,soonGame,janGame];
let liveReads=0,serverScore={home_score:38,away_score:41,game_status:"live"};
const me={id:"person-9"};
function query(table){
 const q={filters:{},select(){return q;},eq(){return q;},order(){return q;},
  in(col,ids){q.filters.in=ids;return q;},
  then(ok,bad){
   let data=[];
   if(table==="sec_sport_games"){
    if(q.filters.in){liveReads++;data=games.filter(g=>q.filters.in.includes(g.id)).map(g=>g.id==="bb-live"?{...g,...serverScore}:{...g});}
    else data=games.map(g=>({...g}));
   }
   if(table==="sec_sport_personal_picks")data=[{game_id:"bb-live",pick_code:"2633"}];
   return Promise.resolve({data,error:null}).then(ok,bad);
  }};
 return q;
}
let channelName="";
const db={from:query,rpc:()=>Promise.resolve({data:[]}),functions:{invoke:()=>Promise.resolve({data:{ok:true}})},
 channel(name){channelName=name;const ch={on(){return ch;},subscribe(cb){cb?.("SUBSCRIBED");return ch;}};return ch;}};
const roots={"sports-hub":{innerHTML:""},"sport-basketball-content":{innerHTML:"",scrollIntoView(){}},"sport-baseball-content":{innerHTML:""}};
const toasts=[],events={};
let view="basketball";
const store={["sec-fan-alerts-"+me.id]:"on"};
const window={SEC_BRIDGE:{view:()=>view,setView:v=>{view=v;},toast:m=>toasts.push(m),state:()=>({favorite:"ALA"})},
 secOnline:{configured:true,getUser:()=>me,getClient:()=>db,isAuthReady:()=>true,whenAuthReady:()=>Promise.resolve()},
 location:{hash:"#basketball"}};
const document={addEventListener(t,h){(events[t]||=[]).push(h);},dispatchEvent(){return true;},
 getElementById:id=>roots[id]||null,querySelector(){return null;},visibilityState:"visible",
 activeElement:{matches(){return false;}}};
const mem=o=>({getItem:k=>Object.prototype.hasOwnProperty.call(o,k)?o[k]:null,setItem:(k,v)=>{o[k]=String(v);},removeItem:k=>{delete o[k];}});
class TestDate extends Date{constructor(...a){super(...(a.length?a:[NOW]));}static now(){return NOW;}}
const context={window,document,localStorage:mem(store),sessionStorage:mem({}),CustomEvent:class{},URL,URLSearchParams,
 Date:TestDate,console:{...console,warn(){}},navigator:{},location:{hash:"#basketball",href:"https://example.test/#basketball"},
 history:{replaceState(){}},setInterval(){},setTimeout,
 fetch:async()=>({ok:true,json:async()=>({sports:{basketball:{season:2027,games:[]},baseball:{season:2027,games:[]}}})})};
vm.runInNewContext(fs.readFileSync("multi-sport.js","utf8"),context,{filename:"multi-sport.js"});
const app=window.SEC_SPORTS;
const settle=async()=>{for(let i=0;i<20;i++)await new Promise(r=>setImmediate(r));};
(async()=>{
 assert.equal(app.recommended(new Date(NOW)),"basketball","December recommends basketball");
 assert.equal(app.seasonLabel("basketball"),"2026–27");
 app.mount("basketball");await settle();
 const html=()=>roots["sport-basketball-content"].innerHTML;
 assert.match(html(),/sport-live-strip/,"live strip renders on game night");
 assert.match(html(),/41/,"live away score shows");
 assert.match(html(),/Next tip/,"next tip-off row shows");
 assert.equal(channelName,"sec-public-sport-scores","subscribes to live score updates");
 // Full-season schedule: favorite school first, grouped by month.
 assert.match(html(),/data-schedule-team/,"team filter renders");
 assert.match(html(),/sport-season-month/,"months render");
 assert.match(html(),/January/,"later months are in the full-season view");
 // Pick reminder for the unpicked game that locks within two hours, once.
 assert.equal(toasts.length,1,"one reminder toast");
 assert.match(toasts[0],/Florida at Kentucky/);
 app.load("basketball",false,true);await settle();
 assert.equal(toasts.length,1,"reminder is not repeated");
 // Score-only refresh merges a new verified score and re-renders.
 serverScore={home_score:44,away_score:41,game_status:"live"};
 const before=liveReads;
 await app.liveRefresh("basketball");await settle();
 assert.ok(liveReads>before,"live refresh reads only score columns");
 assert.match(html(),/44/,"updated home score renders");
 // Pick standing against the live score.
 assert.equal(app.liveStanding({...liveGame,away_score:41,home_score:44},{pick_code:"2633"},"straight"),"behind");
 assert.equal(app.liveStanding({...liveGame,away_score:50,home_score:44},{pick_code:"2633"},"straight"),"ahead");
 // Home summary follows the in-season sport.
 const sum=app.homeSummary("basketball");
 assert.equal(sum.week,6);
 assert.equal(sum.total,2);
 assert.equal(sum.chosen,1);
 assert.equal(sum.unpickedOpen,1);
 assert.equal(sum.live,1);
 console.log("Basketball game night smoke: live strip, score refresh, schedule, reminders, Home summary PASS");
})().catch(e=>{console.error(e);process.exit(1);});
