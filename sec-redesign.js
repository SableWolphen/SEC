/* Gamedays Down South — simple navigation and dashboard layer.
   UI-only: never writes leagues, games, memberships, or picks. */
(()=>{'use strict';
const go=v=>document.querySelector('[data-nav="'+v+'"]')?.click();
const sport=v=>{if(v==='football')go('picks');else go(v)};
const make=(tag,cls,text)=>{const n=document.createElement(tag);n.className=cls;if(text)n.textContent=text;return n};
function dashboard(){
 const host=document.getElementById('sec-home-root');if(!host||document.getElementById('sec-simple-home'))return;
 const pane=make('section','sec-simple-home');pane.id='sec-simple-home';
 const label=make('div','sec-simple-heading','Start here');pane.append(label);
 const league=make('button','sec-simple-club');league.type='button';league.dataset.nav='league';
 league.innerHTML='<span aria-hidden="true">🏆</span><span><strong>Your leagues</strong><small>Members, standings and all three sports</small></span><span aria-hidden="true">›</span>';
 pane.append(league);
 const hint=make('p','sec-simple-hint','Choose your sport, then pick the winners.');
 pane.append(hint);
 const tiles=make('div','sec-simple-sports');
 [['football','🏈','Football'],['basketball','🏀','Basketball'],['baseball','⚾','Baseball']].forEach(([id,emoji,name])=>{
  const b=make('button','sec-simple-sport');b.type='button';b.dataset.simpleSport=id;
  b.innerHTML='<span class="sec-simple-emoji" aria-hidden="true">'+emoji+'</span><strong>'+name+'</strong><small>Make picks ›</small>';
  tiles.append(b);
 });pane.append(tiles);
 const row=make('div','sec-simple-quick');
 [['game-center','🏅 Scores'],['trophies','🏆 Trophies'],['more','⚙️ More']].forEach(([id,label])=>{
  const b=make('button','sec-simple-link',label);b.type='button';b.dataset.nav=id;row.append(b);
 });pane.append(row);
 host.parentNode.insertBefore(pane,host); // Keep dashboard persistent when live Home content refreshes.
}
const appearanceKey='gd-appearance-v1';
const themes=[['stadium','Stadium','#090e17','#151e2c','#c6f65e'],['broadcast','Broadcast','#0a1428','#192a44','#67aaff'],['championship','Championship','#111110','#242422','#edc477'],['light','Modern Light','#f1f4f8','#ffffff','#2054d6']];
function themeChoice(value){return themes.find(t=>t[0]===value)||themes[0];}
function applyAppearance(value,persist=false){
 const t=themeChoice(value);
 document.documentElement.dataset.gdTheme=t[0];
 document.querySelector('meta[name="theme-color"]')?.setAttribute('content',t[2]);
 if(persist){try{localStorage.setItem(appearanceKey,t[0]);}catch{window.SEC_BRIDGE?.toast?.('Theme changed for this visit only.');}}
 document.querySelectorAll('[data-gd-theme-option]').forEach(b=>{
 const active=b.dataset.gdThemeOption===t[0];b.setAttribute('aria-pressed',String(active));
 const label=b.querySelector('.gd-theme-selected');if(label)label.textContent=active?'Selected':'Tap to apply';
 });
}
function mountAppearance(){
 const root=document.getElementById('gd-appearance');if(!root)return;
 const heading=make('h2','','Appearance');const desc=make('p','','Choose your app theme. Saved on this device.');
 const grid=make('div','gd-theme-grid');
 for(const t of themes){
 const b=make('button','gd-theme-option');b.type='button';b.dataset.gdThemeOption=t[0];b.setAttribute('aria-label',t[1]+' theme');
 const swatches=make('span','gd-theme-swatches');swatches.setAttribute('aria-hidden','true');
 for(const color of t.slice(2)){const sw=make('i','');sw.style.backgroundColor=color;swatches.append(sw);}
 b.append(swatches,make('strong','gd-theme-label',t[1]),make('span','gd-theme-selected','Tap to apply'));
 b.addEventListener('click',()=>applyAppearance(t[0],true));grid.append(b);
 }
 root.replaceChildren(heading,desc,grid);let saved=null;try{saved=localStorage.getItem(appearanceKey);}catch{}applyAppearance(saved||document.documentElement.dataset.gdTheme);
}
function simplify(){
 mountAppearance();
 // Five main destinations; account and appearance stay reachable through profile.
 document.querySelectorAll('.bottom-nav [data-nav="settings"],.desktop-nav [data-nav="settings"]').forEach(b=>{
 b.dataset.nav='more';b.setAttribute('aria-label','More destinations');const span=b.querySelector('span');if(span)span.textContent='More';else b.textContent='More';
 });
 // The native Home already has progress, sport links, and quick actions.
 // Do not mount a second dashboard above it.
 enhance();
 // Existing sport modules redraw asynchronously; enhance after those redraws.
 const root=document.querySelector('main');if(root){
   // Coalesce bursts of async widget updates. Avoid running expensive card
   // layout scans on every mutation or during background/hidden tabs.
   let timer=0;
   const observer=new MutationObserver(records=>{
    if(document.visibilityState==='hidden')return;
    if(!records.some(record=>[...record.addedNodes,...record.removedNodes].some(node=>
     node.nodeType===1&&(
      node.matches?.('#games-list,.game-card,.sport-game-card,#sec-home-root,#league-content,#sports-hub,[data-sport-game]')||
      node.querySelector?.('.game-card,.sport-game-card,[data-sport-game],#games-list,#league-content')
     ))))return;
    clearTimeout(timer);
    timer=setTimeout(()=>{timer=0;enhance();},120);
   });
   observer.observe(root,{childList:true,subtree:true});
   document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')enhance();});
  }
}

/* Pick details use the same authenticated save handler as the existing cards. */
let dialog=null;
let activePickListener=null;
function closeDetails(){if(activePickListener){document.removeEventListener('sec-sport-pick-result',activePickListener);activePickListener=null;}if(dialog){dialog.remove();dialog=null;}}
function details(card){
 closeDetails();
 const options=[...card.querySelectorAll('[data-sport-action="pick"]')];
 if(options.length!==2)return;
 const title=options.map(b=>b.querySelector('.sport-team-name')?.textContent?.trim()||'Team');
 const meta=card.querySelector('.sport-kickoff')?.textContent?.trim()||'';
 const time=card.querySelector('.sport-game-top span:last-child')?.textContent?.trim()||'';
 const overlay=make('div','sec-pick-overlay');
 const panel=make('section','sec-pick-modal');
 panel.setAttribute('role','dialog');panel.setAttribute('aria-modal','true');panel.setAttribute('aria-label','Pick a winner');
 const header=make('div','sec-pick-modal-head');const heading=make('h2','',title.join(' vs '));
 const close=make('button','sec-pick-close','✕');close.type='button';close.setAttribute('aria-label','Close pick details');close.addEventListener('click',closeDetails);
 header.append(heading,close);panel.append(header);
 const sub=make('p','sec-pick-meta',meta+' · '+time);panel.append(sub);
 const msg=make('p','sec-pick-intro','Choose a team, then save your pick.');panel.append(msg);
 const teamRow=make('div','sec-pick-modal-teams');let selected=null;
 options.forEach((source,i)=>{
  const b=make('button','sec-pick-modal-team',title[i]);b.type='button';b.disabled=source.disabled;
  if(source.getAttribute('aria-pressed')==='true'){selected=source;b.classList.add('selected');}
  b.addEventListener('click',()=>{selected=source;teamRow.querySelectorAll('button').forEach(x=>x.classList.remove('selected'));b.classList.add('selected');});
  teamRow.append(b);
 });panel.append(teamRow);
 const info=make('details','sec-pick-info');info.innerHTML='<summary>Game information</summary>';
 const content=card.querySelector('.sport-game-provider');if(content)info.append(make('p','',content.textContent));
 panel.append(info);
 const save=make('button','sec-pick-save','Save pick');save.type='button';
 const onResult=e=>{
  if(!selected||e.detail?.game!==selected.dataset.game||e.detail?.sport!==selected.dataset.sport)return;
  document.removeEventListener('sec-sport-pick-result',onResult);activePickListener=null;
  if(e.detail.ok){closeDetails();return;}
  save.disabled=false;save.textContent='Try saving again';
  msg.textContent=e.detail.message||'Unable to save. Your previous pick was not changed.';
 };
 save.addEventListener('click',()=>{
  if(!selected){msg.textContent='Select a team first.';return;}
  if(selected.disabled){msg.textContent='This matchup is unavailable for picks.';return;}
  save.disabled=true;save.textContent='Saving…';msg.textContent='Waiting for secure confirmation';
  document.removeEventListener('sec-sport-pick-result',onResult);
  document.addEventListener('sec-sport-pick-result',onResult);activePickListener=onResult;
  selected.click();
 });panel.append(save);
 overlay.append(panel);overlay.addEventListener('click',e=>{if(e.target===overlay)closeDetails();});
 overlay.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();closeDetails();}if(e.key==='Tab'){const controls=[...panel.querySelectorAll('button:not(:disabled),summary,[tabindex]')].filter(x=>x.getClientRects().length);if(!controls.length)return;const first=controls[0],last=controls.at(-1);if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}}});
 document.body.append(overlay);dialog=overlay;close.focus();
}
function enhanceSportCards(){
 document.querySelectorAll('.sport-game-card').forEach(card=>{
  if(card.classList.contains('sport-football-style'))return; // Direct team picks, identical to football.
  if(card.querySelector('.sec-open-pick'))return;
  const opts=card.querySelectorAll('[data-sport-action="pick"]');
  if(opts.length!==2)return;
  const open=make('button','sec-open-pick',opts[0].disabled&&opts[1].disabled?'View game details':'Open game & pick winner');
  open.type='button';open.addEventListener('click',()=>details(card));
  card.querySelector('.sport-team-options')?.after(open);
  card.classList.add('sec-card-enhanced');
 });
}
function enhanceSecondary(){
 const league=document.getElementById('league-view');
 if(league&&!document.getElementById('sec-league-intro')){
  const t=make('div','sec-screen-intro');t.id='sec-league-intro';
  t.innerHTML='<strong>🏆 Your league</strong><p>See your standings, members and competition in one place.</p>';
  league.querySelector('.page-intro')?.after(t);
 }
 const scores=document.getElementById('game-center-view');
 if(scores&&!document.getElementById('sec-score-shortcuts')){
  const shortcuts=make('div','sec-score-shortcuts');shortcuts.id='sec-score-shortcuts';
  [['football','🏈 Football'],['basketball','🏀 Basketball'],['baseball','⚾ Baseball']].forEach(([id,label])=>{
   const b=make('button','sec-score-shortcut',label);b.type='button';b.dataset.simpleSport=id;shortcuts.append(b);
  });
  scores.querySelector('h1')?.after(shortcuts);
 }
 const profile=document.getElementById('settings-view');
 if(profile&&!document.getElementById('sec-profile-intro')){
  const intro=make('div','sec-screen-intro');intro.id='sec-profile-intro';
  intro.innerHTML='<strong>👤 Your profile</strong><p>Manage your account, notifications, preferences and game settings.</p>';
  profile.querySelector('.page-intro')?.after(intro);
 }
 const more=document.getElementById('more-view');
 if(more&&!document.getElementById('sec-more-guide')){
  const guide=make('div','sec-more-guide');guide.id='sec-more-guide';
  [['settings','👤 My profile & settings','Manage your account, reminders and preferences'],['trophies','🏆 Trophies','Your wins and achievements'],['news','📰 SEC news','Stay informed'],['teams','🏟️ Teams','Browse SEC schools']].forEach(([id,label,desc])=>{
   const b=make('button','sec-more-row');b.type='button';b.dataset.nav=id;
   const name=make('strong','',label);const sub=make('small','',desc);b.append(name,sub);guide.append(b);
  });more.querySelector('.page-intro')?.after(guide);
 }
}
function enhanceNextGame(){
 const pane=document.getElementById('sec-simple-home');if(!pane)return;
 let area=pane.querySelector('.sec-next-match');
 if(!area){area=make('section','sec-next-match');pane.querySelector('.sec-simple-sports')?.after(area);}
 const list=[['basketball','🏀'],['baseball','⚾']].flatMap(([sport,emoji])=>{
  const data=window.SEC_SPORTS?.getState?.(sport);return (data?.games||[]).filter(g=>g.game_status==='scheduled'&&Date.parse(g.kickoff_at)>Date.now()&&!data.picks?.[g.id]?.pick_code)
  .map(g=>({sport,emoji,...g}));
 }).sort((a,b)=>Date.parse(a.kickoff_at)-Date.parse(b.kickoff_at));
 const first=list[0];const signature=first?.id||'none';if(area.dataset.game===signature)return;area.dataset.game=signature;area.replaceChildren();
 if(!first)return;
 area.append(make('strong','', 'Next pick to make'));
 const b=make('button','sec-next-match-button');b.type='button';b.dataset.simpleSport=first.sport;
 b.append(make('span','',first.emoji+' '+first.away_name+' vs '+first.home_name),make('small','',new Date(first.kickoff_at).toLocaleString('en-US',{timeZone:'America/Chicago',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})+' CT · Open picks ›'));
 area.append(b);
}
function enhanceDashboardProgress(){
 const pane=document.getElementById('sec-simple-home');if(!pane)return;
 let target=pane.querySelector('.sec-live-progress');
 if(!target){target=make('div','sec-live-progress');pane.querySelector('.sec-simple-hint')?.after(target);}
 const sports=[['football','🏈','Football'],['basketball','🏀','Basketball'],['baseball','⚾','Baseball']];
 const rows=sports.map(([id,emoji,name])=>{
  const state=window.SEC_SPORTS?.getState?.(id);
  if(!state?.games?.length)return null;
  const now=Date.now();
  const eligible=state.games.filter(g=>g.game_status==='scheduled'&&Date.parse(g.kickoff_at)>now);
  const picks=state.picks||{};
  const outstanding=eligible.filter(g=>!picks[g.id]?.pick_code).length;
  return {id,emoji,name,outstanding,total:eligible.length};
 }).filter(Boolean);
 const signature=JSON.stringify(rows);
 if(target.dataset.signature===signature)return;
 target.dataset.signature=signature;
 target.replaceChildren();
 for(const row of rows){
  const b=make('button','sec-progress-row');b.type='button';b.dataset.simpleSport=row.id;
  const name=make('span','',row.emoji+' '+row.name);
  const count=make('strong','',row.total===0?'No upcoming games':row.outstanding===0?'All caught up':row.outstanding+' picks remaining');
  b.append(name,count);target.append(b);
 }
}
function enhanceProfileStats(){
 const profile=document.getElementById('settings-view');if(!profile)return;
 let area=profile.querySelector('#sec-profile-sport-stats');
 if(!area){area=make('section','sec-profile-sport-stats');area.id='sec-profile-sport-stats';profile.querySelector('#sec-profile-intro')?.after(area);}
 const rows=[['football','🏈','Football'],['basketball','🏀','Basketball'],['baseball','⚾','Baseball']].map(([id,icon,name])=>{
  const state=window.SEC_SPORTS?.getState?.(id);
  if(!state?.games?.length)return null;
  const picks=state.picks||{};
  const made=Object.values(picks).filter(p=>p?.pick_code).length;
  const graded=state.games.filter(g=>g.game_status==='final'&&g.winner_code&&picks[g.id]?.pick_code);
  const correct=graded.filter(g=>picks[g.id].pick_code===g.winner_code).length;
  return {id,icon,name,made,graded:graded.length,correct};
 }).filter(Boolean);
 const signature=JSON.stringify(rows);if(area.dataset.signature===signature)return;
 area.dataset.signature=signature;area.replaceChildren();
 if(!rows.length)return;
 area.append(make('h2','', 'Your picks by sport'));
 rows.forEach(r=>{
  const row=make('button','sec-profile-stat-row');row.type='button';row.dataset.simpleSport=r.id;
  const title=make('strong','',r.icon+' '+r.name);
  const desc=make('span','',r.made+' picks made · '+(r.graded?r.correct+' / '+r.graded+' correct':'Results pending'));
  row.append(title,desc);area.append(row);
 });
}
function enhanceLeagueSports(){
 const league=document.getElementById('league-view');
 if(!league||document.getElementById('sec-league-sports'))return;
 const wrapper=make('section','sec-league-sports');wrapper.id='sec-league-sports';
 wrapper.append(make('strong','', 'Choose a sport to make picks'));
 const nav=make('div','sec-score-shortcuts');
 [['football','🏈 Football'],['basketball','🏀 Basketball'],['baseball','⚾ Baseball']].forEach(([id,label])=>{
  const b=make('button','sec-score-shortcut',label);b.type='button';b.dataset.simpleSport=id;nav.append(b);
 });
 wrapper.append(nav);
 league.querySelector('#sec-league-intro')?.after(wrapper);
}
let footballGameId=null;
function enhanceFootballSwipe(){
 const grid=document.getElementById('games-list');
 if(!grid||!grid.closest('#picks-view'))return;
 const cards=[...grid.querySelectorAll('.game-card[data-game-id]')];
 const tools=document.getElementById('slate-pick-tools');
 if(!tools)return;
 let nav=tools.querySelector('.sec-football-swipe');
 if(!nav){
  nav=make('div','sport-swipe-tools sec-football-swipe');
  const hint=make('span','', 'Swipe between matchups');
  const controls=make('div','');
  const prev=make('button','','‹');prev.type='button';prev.setAttribute('aria-label','Previous football matchup');
  const count=make('output','sport-swipe-count','');count.setAttribute('aria-live','polite');
  const next=make('button','','›');next.type='button';next.setAttribute('aria-label','Next football matchup');
  const move=step=>{
   const all=[...grid.querySelectorAll('.game-card[data-game-id]')];if(!all.length)return;
   const current=Math.max(0,all.findIndex(c=>c.dataset.gameId===footballGameId));
   const target=all[Math.min(all.length-1,Math.max(0,current+step))];
   if(target)grid.scrollTo({left:target.offsetLeft-all[0].offsetLeft,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
  };
  prev.addEventListener('click',()=>move(-1));next.addEventListener('click',()=>move(1));
  controls.append(prev,count,next);nav.append(hint,controls);tools.append(nav);
 }
 if(!cards.length){nav.hidden=true;footballGameId=null;return;}
 nav.hidden=false;grid.classList.add('sec-football-swipe-grid');
 const current=Math.max(0,cards.findIndex(c=>c.dataset.gameId===footballGameId));
 const output=nav.querySelector('output');
 const update=()=>{
  const all=[...grid.querySelectorAll('.game-card[data-game-id]')];if(!all.length)return;
  const i=all.reduce((best,card,index)=>Math.abs(card.offsetLeft-all[0].offsetLeft-grid.scrollLeft)<Math.abs(all[best].offsetLeft-all[0].offsetLeft-grid.scrollLeft)?index:best,0);
  footballGameId=all[i].dataset.gameId;
  const label=(i+1)+' / '+all.length;if(output.textContent!==label)output.textContent=label;
 };
 if(!grid.dataset.secSwipeBound){grid.dataset.secSwipeBound='1';grid.addEventListener('scroll',update,{passive:true});}
 if(cards[current].dataset.gameId!==footballGameId&&footballGameId){footballGameId=cards[0].dataset.gameId;}
 requestAnimationFrame(()=>{if(grid.scrollLeft===0&&current>0)grid.scrollLeft=cards[current].offsetLeft-cards[0].offsetLeft;update();});
}
function enhance(){
 enhanceFootballSwipe();enhanceSportCards();enhanceSecondary();enhanceLeagueSports();enhanceProfileStats();
}

document.addEventListener('click',e=>{
 const b=e.target.closest?.('[data-simple-sport]');if(!b)return;
 e.preventDefault();sport(b.dataset.simpleSport);
});
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',simplify,{once:true});else simplify();
})();
