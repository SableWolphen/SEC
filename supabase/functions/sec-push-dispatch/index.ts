// SEC private Web Push dispatcher: verified football, basketball and baseball
// fixtures/finals for each subscriber's favorite school.
import {createClient} from "npm:@supabase/supabase-js@2.75.0";
import webpush from "npm:web-push@3.6.7";
const json=(v:unknown,status=200)=>new Response(JSON.stringify(v),{status,headers:{"content-type":"application/json","cache-control":"no-store"}});
const good=n=>Number.isInteger(n)&&n>=0&&n<=999;
// ESPN team IDs used by sec_sport_games, mapped to the school codes that
// push subscribers store as their favorite.
const ESPN:Record<string,string>={"333":"ALA","8":"ARK","2":"AUB","57":"FLA","61":"UGA","96":"UK","99":"LSU","145":"MISS",
 "344":"MSST","142":"MIZ","201":"OU","2579":"SC","2633":"TENN","251":"TEX","245":"TAMU","238":"VAN"};
const codes=new Set(["ALA","ARK","AUB","FLA","UGA","UK","LSU","MISS","MSST","MIZ","OU","SC","TENN","TEX","TAMU","VAN"]);
type G={sport?:string;id:string;away_code:string;home_code:string;winner:string|null;game_status:string;away_score:number|null;home_score:number|null;kickoff_at:string;score_updated_at:string|null};
type SG={id:string;sport:string;away_code:string;home_code:string;winner_code:string|null;game_status:string;
 away_score:number|null;home_score:number|null;kickoff_at:string;updated_at:string|null;away_name:string|null;home_name:string|null};
// Basketball/baseball rows in the football shape, keeping only games that
// involve an SEC school. Non-SEC opponents keep their ESPN id as a label.
function sportRows(list:SG[]):G[]{
 return list.filter(g=>ESPN[String(g.away_code)]||ESPN[String(g.home_code)]).map(g=>{
  const away=ESPN[String(g.away_code)]||String(g.away_code),home=ESPN[String(g.home_code)]||String(g.home_code);
  const winner=g.winner_code==null?null:String(g.winner_code)===String(g.away_code)?away:String(g.winner_code)===String(g.home_code)?home:null;
  return {sport:g.sport,id:g.id,away_code:away,home_code:home,winner,game_status:g.game_status,
   away_score:g.away_score,home_score:g.home_score,kickoff_at:g.kickoff_at,score_updated_at:g.updated_at};
 });
}
type S={id:string;endpoint:string;p256dh:string;auth_secret:string;favorite_school:string|null};
function matches(list:G[],now:number){
 const result:{game:G;type:"kickoff"|"final"}[]=[];
 for(const g of list){
  const t=Date.parse(g.kickoff_at),updated=Date.parse(g.score_updated_at||"");
  if(!Number.isFinite(t))continue;
  if(g.game_status==="scheduled"&&t-now>=14*60000&&t-now<=25*60000)
   result.push({game:g,type:"kickoff"});
  const final=g.game_status==="final"&&good(g.away_score)&&good(g.home_score)&&
   g.away_score!==g.home_score&&
   ((g.winner===g.away_code&&Number(g.away_score)>Number(g.home_score))||
    (g.winner===g.home_code&&Number(g.home_score)>Number(g.away_score)));
  // Sport rows refresh updated_at on every sync, so also require a recent
  // tip-off; that keeps old finals from being sent when push is first enabled.
  if(final&&Number.isFinite(updated)&&now-updated>=0&&now-updated<=30*60000&&now-t<=12*3600000)
   result.push({game:g,type:"final"});
 }
 return result;
}
Deno.serve(async(req)=>{
 if(req.method!=="POST")return json({error:"Method not allowed"},405);
 const token=req.headers.get("x-sec-job-token")||"";
 if(token.length<32)return json({error:"Forbidden"},403);
 const url=Deno.env.get("SUPABASE_URL"),service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
 if(!url||!service)return json({error:"Service unavailable"},503);
 const db=createClient(url,service,{auth:{persistSession:false}});
 const checked=await db.rpc("sec_verify_scores_job",{p_token:token});
 if(checked.error||checked.data!==true)return json({error:"Forbidden"},403);
 const [secret,publicKey]=await Promise.all([
  db.rpc("sec_push_vapid_private"),Promise.resolve(Deno.env.get("SEC_PUSH_PUBLIC_KEY"))
 ]);
 if(secret.error||!secret.data||!publicKey)return json({error:"VAPID not configured"},503);
 webpush.setVapidDetails("https://sablewolphen.github.io/SEC/",publicKey,String(secret.data));
 const now=Date.now();
 const [data,recipients]=await Promise.all([
  db.from("sec_games").select("id,away_code,home_code,winner,game_status,away_score,home_score,kickoff_at,score_updated_at")
   .gte("kickoff_at",new Date(now-8*86400000).toISOString())
   .lte("kickoff_at",new Date(now+48*3600000).toISOString()).limit(300),
  db.from("sec_push_subscriptions").select("id,endpoint,p256dh,auth_secret,favorite_school").limit(500)
 ]);
 if(data.error||recipients.error)return json({error:"Feeds unavailable"},503);
 // Basketball and baseball are optional: a failed read never blocks football.
 const sports=await db.from("sec_sport_games")
  .select("id,sport,away_code,home_code,winner_code,game_status,away_score,home_score,kickoff_at,updated_at,away_name,home_name")
  .in("sport",["basketball","baseball"])
  .gte("kickoff_at",new Date(now-2*86400000).toISOString())
  .lte("kickoff_at",new Date(now+48*3600000).toISOString()).limit(400);
 const events=matches([...(data.data as G[]||[]),...(sports.error?[]:sportRows(sports.data as SG[]||[]))],now);
 let delivered=0,skipped=0,failed=0;
 for(const s of recipients.data as S[]||[]){
  if(!s.favorite_school||!codes.has(s.favorite_school))continue;
  for(const {game:g,type} of events.filter(x=>
   x.game.home_code===s.favorite_school||x.game.away_code===s.favorite_school)){
   const eventKey=type+":"+g.id;
   const claim=await db.from("sec_push_deliveries").insert({subscription_id:s.id,event_key:eventKey});
   if(claim.error){skipped++;continue;} // unique claim prevents repeat sends
   const label=g.away_code+" vs "+g.home_code;
   const sport=g.sport==="basketball"||g.sport==="baseball"?g.sport:"football";
   const start=sport==="basketball"?"tip-off":sport==="baseball"?"first pitch":"kickoff";
   const push=type==="kickoff"?
    {title:"SEC "+start+" reminder",body:label+" starts soon. Lock in your pick.",route:sport==="football"?"picks":sport,tag:eventKey}:
    {title:"Verified SEC final",body:label+": "+g.away_score+"–"+g.home_score+". See your results.",route:sport==="football"?"results":sport,tag:eventKey};
   try{
    await webpush.sendNotification({endpoint:s.endpoint,keys:{p256dh:s.p256dh,auth:s.auth_secret}},
     JSON.stringify(push),{TTL:1800,urgency:"normal"});
    delivered++;
   }catch(e){
    failed++;
    const status=(e as {statusCode?:number})?.statusCode;
    if(status===404||status===410)await db.from("sec_push_subscriptions").delete().eq("id",s.id);
    else await db.from("sec_push_deliveries").delete().eq("subscription_id",s.id).eq("event_key",eventKey);
   }
  }
 }
 return json({delivered,skipped,failed,eligible:events.length});
});
