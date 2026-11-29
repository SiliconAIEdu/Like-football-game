import {diveEnvelope,beginDivePlant} from './keeper-biomechanics.js?v=2';
import {KEEPER_DIVE_SECONDS,KEEPER_RECOVERY_SECONDS,keeperCanDive,tickKeeperRecovery} from './keeper-timing.js';
import {randomShotStarts} from './shot-starts.js?v=1';
let shotStarts=[];
import {difficultyFor} from './difficulty.js?v=2';
import * as THREE from 'three';
import {QUICK_KICK_START,RonaldoDribble} from './ronaldo-motion.js?v=3w';
import {Locomotion,sampleRoot,rootInWorld,wrapAngle} from './locomotion.js?v=3j';
import {players,buildRoster,cardDesign} from './roster.js?v=haaland-v1';
import {FootballWorld} from './world.js?v=keeper-reach-v2';
import {MatchAudio} from './audio.js?v=3j';
import {clamp,flight,flightPoint,inGoal,sweptContact,movingContact,GRAVITY,randomRefScenarios,randomKeeperTargets,shotTarget,BEST_POWER_MIN,BEST_POWER_MAX,GOAL_Z,strikeRoot} from './rules.js?v=keeper-random-v3';
const $=s=>document.querySelector(s),screens=[...document.querySelectorAll('.screen')],audio=new MatchAudio(),keys=new Set();
let locomotion,npcMotion;
let difficultyId='normal';
try{const saved=localStorage.getItem('homeground-v3-difficulty');if(['easy','normal','hard','expert'].includes(saved))difficultyId=saved;}catch{}
let difficulty=difficultyFor(difficultyId);
function chooseDifficulty(id){
 difficultyId=id;difficulty=difficultyFor(id);
 document.querySelectorAll('[data-difficulty]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.difficulty===id)));
 $('#difficulty-description').textContent=difficulty.description+' 守门挑战的来球速度、裁判挑战的判断时间也会调整。';
 try{localStorage.setItem('homeground-v3-difficulty',id)}catch{}
}
document.querySelectorAll('[data-difficulty]').forEach(b=>b.onclick=()=>chooseDifficulty(b.dataset.difficulty));
chooseDifficulty(difficultyId);

const reboundVelocity=new THREE.Vector3();
const ronaldoDribble=new RonaldoDribble();
let reboundActive=false,aiDiveUsed=false;const rollingVelocity=new THREE.Vector3();let lastTouch=-1,shotPending=false;
let world;try{world=new FootballWorld($('#world'))}catch(e){$('#fatal').hidden=false;$('#fatal').textContent='球场未能启动。请使用支持三维图形的浏览器，并开启硬件加速后重试。';throw e}
const roles={player:{name:'球员',title:'五球，征服全场。',goal:'五次射门，五个不同位置。调整角度与力度，尽可能多地得分。',instruction:'<div>每轮自动更换射门位置，左右角度和距离都会变化</div><div>点击球门锁定落点，或用方向键微调</div><div>按住「蓄力」按钮或 <kbd>空格</kbd>，松开射门</div><div>触屏：点球门选落点，按住蓄力，松开射门</div>',label:'多点射门挑战',max:5},keeper:{name:'门将',title:'你的球门，你来守。',goal:'五次来球，观察出脚方向，移动或扑救。',instruction:'<div><kbd>A</kbd><kbd>D</kbd> 左右移动</div><div><kbd>空格</kbd> 扑救，遇到高球会起跳，贴地球会压低身体</div><div>站在球路上可以直接挡球，扑救范围更大</div><div>触屏：左侧方向键移动，右侧按钮扑救</div>',label:'守门挑战',max:5},referee:{name:'裁判',title:'看清每一次接触。',goal:'四次争球，跟随跑动，判断是否犯规。',instruction:'<div><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> 跑动观察</div><div><kbd>F</kbd> 鸣哨判犯规　<kbd>C</kbd> 比赛继续</div><div>争球结束后可直接判罚，也可点击「再看一次」</div><div>触屏：点击下方的判罚按钮</div>',label:'执法挑战',max:4}};
let refRounds=[],refReplayT=null;
let keeperTargets=[];
let chosen=players[0],loadedId=null,loadSerial=0;
let role='player',screen='start',loaded=false,loading=null,paused=false,phase='idle',phaseT=0,round=0,score=0,results=[],totalTime=0,shotTime=0,power=0,charging=false,aim={x:1.5,y:1.2,z:GOAL_Z},ballFlight=null,flightT=0,diveT=-1,diveDir=0,refPhase=0;const actorPos=new THREE.Vector3(),velocity=new THREE.Vector3();let strikePlayed=false,shotRoot=null,shotOrigin=null;
const opponents={player:'courtois',keeper:'ronaldo',referee:'ronaldo',second:'messi'};
function matchLineup(){return {opponent:players.find(p=>p.id===opponents[role]),extra:role==='referee'?players.find(p=>p.id===opponents.second):null};}
function lineupKey(){const team=matchLineup();return [chosen.id,role,team.opponent.id,team.extra?.id||''].join(':');}
function renderOpponents(){
 const first=$('#opponent-first'),second=$('#opponent-second');
 $('#opponent-label').textContent=role==='player'?'对方门将':role==='keeper'?'对方射手':'持球球员';
 $('#opponent-second-label').hidden=role!=='referee';
 if(role==='referee'&&opponents.referee===opponents.second)opponents.second=players.find(p=>p.id!==opponents.referee).id;
 first.replaceChildren(...players.map(p=>new Option(p.name,p.id,false,p.id===opponents[role])));
 second.replaceChildren(...players.filter(p=>p.id!==opponents.referee).map(p=>new Option(p.name,p.id,false,p.id===opponents.second)));
 const team=matchLineup();
 $('#lineup-summary').textContent=role==='referee'?`${team.opponent.name} 对阵 ${team.extra.name}`:`${chosen.name} 对阵 ${team.opponent.name}`;
}
$('#opponent-first').onchange=e=>{opponents[role]=e.target.value;renderOpponents();load();};
$('#opponent-second').onchange=e=>{opponents.second=e.target.value;renderOpponents();load();};
function chooseStar(p){chosen=p;document.querySelectorAll('[data-player]').forEach(b=>{const active=b.dataset.player===p.id;b.setAttribute('aria-pressed',String(active));b.querySelector('.selected-mark').textContent=active?'✓ 已选择':'选择'});$('#chosen-name').textContent=p.name;$('#chosen-country').textContent=`${p.country} · ${p.number} 号`;$('#choose-role').textContent=`选定 ${p.name} →`;$('#role-star').textContent=p.name;try{localStorage.setItem('homeground-v3-star',p.id)}catch{}}
buildRoster($('#roster'),chooseStar);chooseStar(players[0]);
const fullCard=$('#full-player-card');
const cardFrame=fullCard.querySelector('iframe');
$('#view-full-card').onclick=()=>{
 $('#full-player-card-title').textContent=chosen.name+' · 完整球星卡';
 cardFrame.src=cardDesign(chosen).page;
 fullCard.showModal();
};
$('#close-full-card').onclick=()=>fullCard.close();
fullCard.addEventListener('close',()=>cardFrame.removeAttribute('src'));
function go(next){if(!screens.some(s=>s.id===next))next='start';screen=next;document.body.dataset.screen=next;for(const el of screens)el.hidden=el.id!==next;$('#pause').hidden=next!=='match';$('#view').hidden=next!=='match';keys.clear();cancelCharge();paused=false;$('#pause-panel').hidden=true;world.endCutaway();document.body.dataset.cutaway='false';$('#broadcast').hidden=true;world.aim.visible=next==='match'&&role==='player';if(next!=='match'){phase='idle';world.cameraMode=next==='brief'?'portrait':'menu';if(loaded){world.clearKeeperCatch(world.player);world.clearKeeperCatch(world.opponent);world.player.root.visible=next==='brief';world.player.root.position.set(0,0,0);world.player.root.rotation.set(0,0,0);world.animate(world.player,'idle');world.opponent.root.visible=false;world.extra.root.visible=false}world.ball.visible=next==='start';}if(location.hash||location.search)history.replaceState(null,'',location.pathname);const heading=$('#'+next+' h1, #'+next+' h2');if(heading){heading.setAttribute('tabindex','-1');heading.focus({preventScroll:true})}}
$('#choose-star').onclick=()=>go('stars');$('#choose-role').onclick=()=>go('roles');document.querySelectorAll('[data-back]').forEach(b=>b.onclick=()=>go(b.dataset.back));$('.brand').onclick=e=>{e.preventDefault();if(screen==='match')togglePause();else go('start')};
document.querySelectorAll('[data-role]').forEach(b=>b.onclick=()=>{role=b.dataset.role;document.querySelectorAll('[data-role]').forEach(o=>{o.classList.toggle('active',o===b);o.setAttribute('aria-pressed',String(o===b))});$('#role-selected').textContent=roles[role].name});
async function load(){if(loadedId===lineupKey()&&loaded)return;const ticket=++loadSerial;loaded=false;const current=chosen,currentKey=lineupKey(),team=matchLineup();$('#kickoff').disabled=true;$('#kickoff').textContent='球员准备中…';$('#load-status').textContent=`${current.name}正在入场…`;
 loading=world.loadPlayer(current,p=>{if(ticket===loadSerial)$('#load-status').textContent=`${current.name}入场中 · ${p}%`},team).then(()=>{if(ticket!==loadSerial)return;loaded=true;loadedId=currentKey;locomotion=new Locomotion(world,world.player);npcMotion=new Locomotion(world,world.opponent);world.player.root.visible=screen==='brief';world.player.root.position.set(0,0,0);world.player.root.rotation.set(0,0,0);world.setRole(role);$('#load-status').textContent=`${current.name}已准备好`;$('#kickoff').disabled=false;$('#kickoff').textContent='开始比赛 ↗';}).catch(e=>{if(ticket!==loadSerial)return;$('#load-status').textContent=`${current.name}暂时未能加载，请重试或选择另一位球星。`;$('#kickoff').disabled=false;$('#kickoff').textContent='重新加载球员';loading=null;console.error(e)});return loading}
$('#prepare').onclick=()=>{const r=roles[role];$('#brief-title').textContent=r.title;$('#brief-goal').textContent=r.goal;$('#instructions').innerHTML=r.instruction;renderOpponents();go('brief');if(loaded&&loadedId===lineupKey()){world.setRole(role);$('#kickoff').disabled=false;$('#kickoff').textContent='开始比赛 ↗';$('#load-status').textContent=`${chosen.name}已准备好`}else{if(world.player)world.player.root.visible=false;load()}};
$('#kickoff').onclick=()=>{if(!loaded){$('#kickoff').disabled=true;load().catch(()=>{});return}startMatch()};$('#again').onclick=()=>$('#prepare').click();$('#change-role').onclick=()=>go('roles');
$('#sound').onclick=()=>{const enabled=audio.toggle();$('#sound').textContent='声音 '+(enabled?'开':'关');$('#sound').setAttribute('aria-pressed',String(enabled))};
function togglePause(force){if(screen!=='match')return;paused=typeof force==='boolean'?force:!paused;$('#pause-panel').hidden=!paused;keys.clear();cancelCharge()}
$('#view').onclick=()=>{world.sideView=!world.sideView;$('#view').textContent=world.sideView?'视角：场边':'视角：跟随'};
$('#pause').onclick=()=>togglePause();$('#resume').onclick=()=>togglePause(false);$('#exit-match').onclick=()=>go('roles');document.addEventListener('visibilitychange',()=>{if(document.hidden)togglePause(true)});window.addEventListener('blur',()=>{keys.clear();if(screen==='match')togglePause(true)});
function announce(title='',detail='',small=''){ $('#event-title').textContent=title;$('#event-detail').textContent=detail;$('#event-small').textContent=small;$('#event').style.opacity=title?'1':'0'}
function updateScore(){const r=roles[role];$('#score').innerHTML=`${score} <em>/ ${r.max}</em>`;$('#round-label').textContent=`第 ${Math.min(round+1,r.max)} / ${r.max} ${role==='referee'?'次判罚':'球'}`;$('#round-dots').innerHTML=Array.from({length:r.max},(_,i)=>`<i class="${i<results.length?(results[i]?'win':'lose'):i===round?'current':''}"></i>`).join('')}
let chargeStart=0,chargeInput=null;
function chargePower(now=performance.now()){
 return (1-Math.cos(Math.max(0,now-chargeStart)/difficulty.chargeMs))/2;
}
function updatePower(){
 const shown=Math.round(power*100);
 const optimal=power>=BEST_POWER_MIN&&power<=BEST_POWER_MAX;
 $('#power').style.width=power*100+'%';
 $('.power-track').setAttribute('aria-valuenow',String(shown));
 $('#power-value').textContent=shown+'%'+(charging&&optimal?' · 好力量！':'');
 if(role==='player'&&(phase==='playing'||phase==='countdown'||phase==='idle')){
  $('#action').innerHTML=charging?'松开射门 <span>绿色区域力度最佳</span>':'按住蓄力 <span>松开射门 ↗</span>';
 }
}
function clearChargeInput(){
 const input=chargeInput;
 chargeInput=null;
 charging=false;
 if(typeof input==='number'&&$('#action').hasPointerCapture(input)){
  $('#action').releasePointerCapture(input);
 }
}
function cancelCharge(){
 clearChargeInput();
 power=0;
 updatePower();
}
function startMatch(){if(role==='player')shotStarts=randomShotStarts();if(role==='referee')refRounds=randomRefScenarios();if(role==='keeper')keeperTargets=randomKeeperTargets(Math.random,difficultyId==='expert');document.body.dataset.role=role;$('#touch-pad').hidden=role==='player';go('match');world.startCrowd();round=0;score=0;results=[];totalTime=0;world.cameraMode=role;world.player.root.visible=true;world.opponent.root.visible=true;world.extra.root.visible=role==='referee';world.setRole(role);world.selectedStar=chosen.id;$('#mode-label').textContent=roles[role].label+' · '+difficulty.name;$('#player-tag').textContent=`${chosen.name} · ${roles[role].name}｜${$('#lineup-summary').textContent}`;$('#shot-controls').hidden=role==='referee';$('#ref-controls').hidden=role!=='referee';$('.power-label').hidden=role!=='player';$('.power-track').hidden=role!=='player';$('#action').textContent=role==='keeper'?'扑救！':'射门';$('#match-help').innerHTML=role==='player'?'每轮不同位置 · 瞄准后射门<br>点球门锁定落点，按住按钮或空格蓄力，松开射门<br>绿色区域为最佳力度 ·　<kbd>R</kbd> 重新摆球':role==='keeper'?'<kbd>A D</kbd> 移动　<kbd>空格</kbd> 扑救<br>观察球路，守住球门':'<kbd>W A S D</kbd> 跟随跑动<br><kbd>F</kbd> 犯规　<kbd>C</kbd> 继续';resetRound();audio.whistle()}
function resetRound(){cancelCharge();ronaldoDribble.reset();reboundActive=false;aiDiveUsed=false;refReplayT=null;$('#ref-replay').disabled=true;$('#aim-status').textContent='点击球门选择落点';$('#action').textContent=role==='keeper'?'扑救！':'射门';locomotion?.reset();npcMotion?.reset();rollingVelocity.set(0,0,0);shotPending=false;world.player.strike=null;world.player.reactionUntil=0;phase='countdown';phaseT=0;world.endCutaway();document.body.dataset.cutaway='false';$('#broadcast').hidden=true;velocity.set(0,0,0);shotTime=0;ballFlight=null;flightT=0;diveT=-1;world.player.diveReach=null;world.opponent.diveReach=null;world.player.diveRecoveryLeft=0;world.opponent.diveRecoveryLeft=0;world.player.glovePositions?.clear();world.opponent.glovePositions?.clear();world.clearKeeperCatch(world.player);world.clearKeeperCatch(world.opponent);power=0;charging=false;world.ball.visible=true;world.player.root.rotation.set(0,role==='keeper'?0:Math.PI+(world.motionInfo('kick')?.root?.[0]?.yaw||0),0);world.opponent.root.rotation.set(0,Math.PI,0);world.setSpeed(world.player,1);world.setSpeed(world.opponent,1);world.extra.root.rotation.set(0,Math.PI/2,0);world.animate(world.player,'idle');world.animate(world.opponent,'idle');world.animate(world.extra,'idle');if(role==='player'){world.player.root.position.set((round%3-1)*1.5,0,3);world.opponent.root.position.set(0,0,-13.3);world.opponent.root.rotation.y=0;aim={x:round%2? -1.8:1.8,y:1.15,z:GOAL_Z};const contact=world.player.strikeContract?.contact||world.motionData?.kick?.contact||{x:.12,z:.85};const spot=shotStarts[round];world.ball.position.set(spot.x,.12,GOAL_Z+spot.distance);const heading=Math.atan2(aim.x-world.ball.position.x,aim.z-world.ball.position.z),ready=strikeRoot(world.ball.position,heading,contact,chosen.height/1.87);world.player.root.position.set(ready.x,0,ready.z);world.player.root.rotation.y=heading+(world.motionInfo('kick')?.root?.[0]?.yaw||0);world.aim.position.set(aim.x,aim.y,GOAL_Z+.05)}else if(role==='keeper'){world.player.root.position.set(0,0,-13.2);world.opponent.root.position.set((round%3-1)*2,0,-1);const contact=world.opponent.strikeContract?.contact||world.motionData?.kick?.contact||{x:0,z:.6};world.ball.position.set(world.opponent.root.position.x-contact.x*world.opponent.height/1.87,.12,world.opponent.root.position.z-contact.z*world.opponent.height/1.87)}else{world.player.root.position.set(3.8,0,.5);world.player.root.rotation.y=-Math.PI/2;placeRefScene(0);$('#foul').disabled=true;$('#play-on').disabled=true}announce('准备好了吗？',role==='player'?'本轮射门位置已就绪，瞄准后蓄力射门':role==='keeper'?'观察来球，随时准备扑救':'跟上球员，留意争球时的接触',`ROUND ${round+1}`);updateScore();updatePower()}
function finishRound(win,title,detail){if(phase==='feedback'||phase==='done')return;results.push(win);if(win)score++;phase='feedback';phaseT=0;cancelCharge();world.aim.visible=false;if(diveT<0||role!=='keeper')world.setSpeed(world.player,1);if(diveT<0||role!=='player')world.setSpeed(world.opponent,1);if(win||role!=='player')world.animate(world.opponent,'idle');world.crowdReaction(win);audio.crowd(win);if(role!=='referee'){world.startCutaway(win,role);$('#broadcast').hidden=false;document.body.dataset.cutaway='true';$('#broadcast-label').textContent=win?'球星特写':'场边镜头';}announce(title,detail,win?'WELL PLAYED':'NEXT CHANCE');updateScore();if(role==='player'){world.player.reactionName=win?'reactgoal':'reactmiss';if(!world.player.strike){world.animate(world.player,world.player.reactionName,true,true);world.player.reactionUntil=worldTime+2.8;}}}
function finishMatch(){phase='done';go('results');const max=roles[role].max;$('#result-title').textContent=score===max?'全场，为你沸腾。':score>=Math.ceil(max*.6)?'精彩表现！':'下一场，更进一步。';$('#result-score').innerHTML=`${score} <span>/ ${max}</span>`;$('#result-desc').textContent=role==='player'?`${chosen.name}完成 ${max} 次射门，打进 ${score} 球。${score<max?'试着换个角度，把球送进远角。':'每一次机会，你都把握住了。'}`:role==='keeper'?`你成功守住了 ${score} 次来球。${score<max?'提早移动，最后一刻再扑救。':'这座球门，由你守护。'}`:`你作出了 ${score} 次正确判罚。${score<max?'留意防守队员先碰到的是球，还是对手。':'清晰判断，让比赛更精彩。'}`;audio.whistle()}
function beginAction(input='Space'){
 if(screen!=='match'||paused)return;
 if(role==='player'&&phase==='playing'){
  if(charging)return;
  chargeInput=input;chargeStart=performance.now();
  charging=true;
  power=0;
  updatePower();
 }else if(role==='keeper'&&(phase==='playing'||phase==='shooting')&&diveT<0&&keeperCanDive(world.player)){
  const keeper=world.player;
  const intercept=phase==='shooting'&&strikePlayed&&ballFlight?keeperIntercept(keeper):null;
  const targetX=intercept?.point.x??world.ball.position.x;
  const delta=targetX-keeper.root.position.x;
  const input=keeperInput();
  const centralJump=!input&&intercept?.high&&Math.abs(delta)<=.65;
  const direction=centralJump?0:input||Math.sign(delta)||1;
  const profile=centralJump?centerJump:intercept?.high?highDive:
   intercept&&intercept.point.y<.95?groundDive:lowDive;
  // Shorten a low dive when the keeper is already close to the ball's path.
  const distance=profile===groundDive&&direction*delta>0?
   clamp((Math.abs(delta)-.75)/.70,.55,profile.distance):profile.distance;
  startDive(keeper,direction,profile,distance);
  audio.tone(170,.12,'triangle',.06);
 }
}
function releaseAction(input){
 if(!charging||chargeInput!==input)return;
 power=chargePower();
 clearChargeInput();
 if(screen==='match'&&!paused&&role==='player'&&phase==='playing')shoot();
 else power=0;
 updatePower();
}
function beginStrike(actor,target,power){
 const info=world.motionInfo('kick',actor),contract=actor.strikeContract||world.motionData?.kick||world.strikeContract;
 const contact=contract.contact,scale=actor.height/1.87,yaw=Math.atan2(target.x-world.ball.position.x,target.z-world.ball.position.z);
 const root=strikeRoot(world.ball.position,yaw,contact,scale),origin=new THREE.Vector3(root.x,0,root.z);
 const startYaw=yaw+(info?.root?.[0]?.yaw||0),distance=origin.distanceTo(actor.root.position),aligned=Math.abs(wrapAngle(startYaw-actor.root.rotation.y))<.35;
 actor.strike={stage:distance<.12&&aligned?'ready':'approach',origin,yaw,startYaw,t:0,info,contract,scale,ball:world.ball.position.clone(),target:{...target},power,waypoint:distance>.65||!aligned?origin.clone().add(new THREE.Vector3(-Math.sin(startYaw)*1.1,0,-Math.cos(startYaw)*1.1)):null};
 actor.strike.clipStart=0;
 if(actor.actions.kickquick&&info?.root?.length&&contract.time>QUICK_KICK_START){
  const entry=sampleRoot(info,QUICK_KICK_START);
  const entryPosition=rootInWorld(origin,yaw,{x:entry.x*scale,z:entry.z*scale});
  const entryYaw=yaw+entry.yaw;
  if(actor.root.position.distanceTo(entryPosition)<.12&&Math.abs(wrapAngle(entryYaw-actor.root.rotation.y))<.25){
   actor.strike.clipStart=QUICK_KICK_START;
   actor.strike.stage='ready';
   actor.strike.startYaw=entryYaw;
  }
 }
 rollingVelocity.set(0,0,0);flightT=-contract.time;strikePlayed=false;ballFlight=flight(world.ball.position,target,power);
}
function updateStrike(actor,dt){
 const s=actor.strike;if(!s)return false;
 if(s.stage==='approach'){
  const mover=actor===world.player?locomotion:npcMotion;
  const destination=s.waypoint||s.origin,dir=destination.clone().sub(actor.root.position);dir.y=0;const distance=dir.length();
  if(s.waypoint&&distance<.32){s.waypoint=null;return false;}
  if(!s.waypoint){
   if(!s.approachCurve){
    const start=actor.root.position.clone(),handle=Math.max(.3,Math.min(.8,distance*.45));
    const forward=new THREE.Vector3(Math.sin(actor.root.rotation.y),0,Math.cos(actor.root.rotation.y));
    const finalForward=new THREE.Vector3(Math.sin(s.startYaw),0,Math.cos(s.startYaw));
    s.approachCurve=new THREE.CubicBezierCurve3(start,start.clone().addScaledVector(forward,handle),s.origin.clone().addScaledVector(finalForward,-handle),s.origin.clone());
    s.approachLength=s.approachCurve.getLength();s.approachDistance=0;s.approachSpeed=Math.min(mover.speed,.8);
   }
   const remaining=s.approachLength-s.approachDistance,walkSpeed=(world.motionInfo('walk')?.nominalSpeed||1.2)*s.scale;
   const wanted=Math.min(walkSpeed,Math.sqrt(Math.max(0,remaining)*2.4));
   s.approachSpeed+=clamp(wanted-s.approachSpeed,-dt*2.4,dt*2.4);
   s.approachDistance=Math.min(s.approachLength,s.approachDistance+Math.max(.12,s.approachSpeed)*dt);
   const u=s.approachDistance/Math.max(.001,s.approachLength),tangent=s.approachCurve.getTangentAt(u);
   actor.root.position.copy(s.approachCurve.getPointAt(u));actor.root.rotation.y=Math.atan2(tangent.x,tangent.z);
   world.animate(actor,'walk');world.setSpeed(actor,Math.max(.1,s.approachSpeed/walkSpeed));
   if(u<1)return false;
   s.stage='ready';mover.reset();
  }else{mover.step(dir.normalize(),dt,{limit:false,targetSpeed:Math.min(world.motionInfo('walk')?.nominalSpeed||1.4,Math.max(.22,distance*2)),recordedTurns:false});return false;}
 }
 if(s.stage==='ready'){
  s.stage='kick';s.t=s.clipStart;if(actor===world.player)$('#action').textContent='出脚！';actor.root.rotation.y=s.startYaw;world.setSpeed(actor,1);world.animate(actor,s.clipStart?'kickquick':'kick',true,true);
 }
 s.t+=dt;
 const r=sampleRoot(s.info,s.t);actor.root.position.copy(rootInWorld(s.origin,s.yaw,{x:r.x*s.scale,z:r.z*s.scale}));actor.root.rotation.y=s.yaw+(r.yaw||0);
 flightT=s.t-s.contract.time;
 if(flightT<0){world.ball.position.copy(s.ball);return false;}
 if(!strikePlayed){strikePlayed=true;audio.kick();}
 return true;
}
function shoot(){$('#action').disabled=true;$('#action').textContent='助跑中…';$('#aim-status').textContent='落点已锁定，准备出脚';phase='shooting';phaseT=0;velocity.set(0,0,0);const target=shotTarget(aim,power,Math.random,difficulty.accuracy);beginStrike(world.player,target,power);announce();}
const actionButton=$('#action');
actionButton.addEventListener('pointerdown',event=>{
 if(event.button!==0||role!=='player'||screen!=='match'||paused||phase!=='playing'||charging)return;
 event.preventDefault();
 actionButton.setPointerCapture(event.pointerId);
 beginAction(event.pointerId);
});
actionButton.addEventListener('pointerup',event=>releaseAction(event.pointerId));
for(const type of ['pointercancel','lostpointercapture']){
 actionButton.addEventListener(type,event=>{
  if(chargeInput===event.pointerId)cancelCharge();
 });
}
actionButton.addEventListener('click',()=>{
 if(role==='keeper')beginAction();
});
actionButton.addEventListener('blur',()=>{
 if(chargeInput==='Enter')cancelCharge();
});
document.querySelectorAll('[data-key]').forEach(b=>{
 b.addEventListener('pointerdown',e=>{e.preventDefault();b.setPointerCapture(e.pointerId);keys.add(b.dataset.key)});
 for(const type of ['pointerup','pointercancel','lostpointercapture'])b.addEventListener(type,()=>keys.delete(b.dataset.key));
});
window.addEventListener('keydown',e=>{
 if(screen!=='match')return;
 if(e.code==='Escape'){if(!e.repeat)togglePause();return;}
 if(e.target?.matches?.('input,select,textarea,[contenteditable="true"]'))return;
 const actionKey=e.code==='Space'||(e.code==='Enter'&&e.target===actionButton);
 if(actionKey||['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.code))e.preventDefault();
 if(paused)return;
 keys.add(e.code);
 if(!e.repeat&&e.code==='KeyR'&&role==='player'&&phase==='playing'){resetRound();return;}
 if(!e.repeat&&actionKey)beginAction(e.code);
 if(!e.repeat&&e.code==='KeyF')judge(true);
 if(!e.repeat&&e.code==='KeyC')judge(false);
});
window.addEventListener('keyup',e=>{
 keys.delete(e.code);
 if(e.code==='Space'||e.code==='Enter')releaseAction(e.code);
});
$('#world').addEventListener('pointerdown',e=>{
 if(e.button===0&&screen==='match'&&!paused&&!charging&&role==='player'&&phase==='playing')setAim(e);
});
function setAim(e){
 const p=world.aimAtPointer(e.clientX,e.clientY);
 // Only clicks on the actual goal select a target; grass and HUD clicks do not.
 if(!p||Math.abs(p.x)>3.66||p.y<0||p.y>2.44)return;
 aim.x=clamp(p.x,-3.45,3.45);aim.y=clamp(p.y,.25,2.2);
 world.aim.position.set(aim.x,aim.y,GOAL_Z+.05);
 world.player.facial?.lookToward(new THREE.Vector3(aim.x,aim.y,GOAL_Z));
 $('#aim-status').textContent='落点已锁定 · 点击「射门」';
}
function moveKeeper(actor,speed,dt,limit){
 if(dt<=0)return;
 const position=actor.root.position;
 const nextX=clamp(position.x+speed*dt,-limit,limit);
 const stride=(nextX-position.x)/dt;
 const moving=Math.abs(stride)>.08;
 const faceBall=Math.atan2(world.ball.position.x-position.x,Math.max(2,world.ball.position.z-position.z));
 const facing=clamp(faceBall+(moving&&!actor.mbappe?Math.sign(stride)*.95:0),-1.35,1.35);
 actor.root.rotation.y=THREE.MathUtils.damp(actor.root.rotation.y,facing,11,dt);
 position.x=nextX;
 world.animate(actor,moving?(actor.mbappe?(stride>0?'keeperleft':'keeperright'):'walk'):'idle');
 const walkSpeed=actor.mbappe?2.5:world.motionInfo('walk',actor)?.nominalSpeed||1.2;
 world.setSpeed(actor,moving?clamp(Math.abs(stride)/walkSpeed,.45,1.9):1);
}

function keeperInput(){
 // The camera behind the goal sees world +X on the left.
 const left=keys.has('KeyA')||keys.has('ArrowLeft');
 const right=keys.has('KeyD')||keys.has('ArrowRight');
 return Number(left)-Number(right);
}

function moveActor(dt){
 let dx=(keys.has('KeyD')?1:0)-(keys.has('KeyA')?1:0),dz=(keys.has('KeyS')?1:0)-(keys.has('KeyW')?1:0);
 if(role==='keeper'){
  if(diveT>=0)return;
  velocity.x=THREE.MathUtils.damp(velocity.x,keeperInput()*2.5,9,dt);
  moveKeeper(world.player,velocity.x,dt,difficulty.keeperSpeed);
  return;
 }
 const input=new THREE.Vector3(dx,0,dz).normalize();const speed=locomotion.step(input,dt,{sprint:keys.has('ShiftLeft')||keys.has('ShiftRight')});
 const yaw=world.player.root.rotation.y;velocity.set(Math.sin(yaw)*speed,0,Math.cos(yaw)*speed);
}
function rollBall(dt){
 const ball=world.ball.position,player=world.player,yaw=player.root.rotation.y,forward=new THREE.Vector3(Math.sin(yaw),0,Math.cos(yaw));
 const speed=locomotion.speed;
 if(chosen.id==='ronaldo'){
  if(ronaldoDribble.update(world,player,ball,rollingVelocity,speed,worldTime,dt))audio.tone(95,.035,'sine',.015);
 }else if(speed>.25&&worldTime-lastTouch>.23){
  for(const side of ['l','r']){
   const foot=world.footPosition(player,side);if(!foot)continue;
   const toBall=ball.clone().sub(foot);toBall.y=0;
   if(foot.y<.4&&toBall.length()<.38&&toBall.dot(forward)>-.06){
    rollingVelocity.copy(forward).multiplyScalar(speed*.85+1.6);lastTouch=worldTime;audio.tone(95,.035,'sine',.015);break;
   }
  }
 }
 const old=ball.clone();ball.addScaledVector(rollingVelocity,dt);rollingVelocity.multiplyScalar(Math.exp(-dt*2.0));ball.y=.12;
 ball.x=clamp(ball.x,-10,10);ball.z=clamp(ball.z,-11,9);
 const distance=old.distanceTo(ball);world.ball.rotateOnWorldAxis(new THREE.Vector3(rollingVelocity.z,0,-rollingVelocity.x).normalize(),distance/.12);
}
function tickPlayer(dt){if(phase==='playing'){shotTime+=dt;if(keys.has('ArrowLeft'))aim.x-=dt*2.8;if(keys.has('ArrowRight'))aim.x+=dt*2.8;if(keys.has('ArrowUp'))aim.y+=dt*1.5;if(keys.has('ArrowDown'))aim.y-=dt*1.5;aim.x=clamp(aim.x,-4.5,4.5);aim.y=clamp(aim.y,.3,3.1);world.aim.position.set(aim.x,aim.y,GOAL_Z+.05);world.aim.visible=true;moveKeeper(world.opponent,clamp((world.player.root.position.x*.22-world.opponent.root.position.x)*2,-1,1),dt,difficulty.keeperSpeed);if(charging){power=chargePower();updatePower()}if(shotTime>difficulty.time)finishRound(false,'机会稍纵即逝','时间到了。下一球试着更果断地出脚。');}
if(phase==='shooting'&&ballFlight)updateShot(world.player,world.opponent,dt);
}

const keeperReactionTimes=[.15,.28,.19,.33,.22];
const lowDive={distance:1.75,lift:.18,tilt:.43};
const highDive={distance:2.55,lift:1.02,tilt:.18,quickPush:true};
const groundDive={distance:2.35,lift:.06,tilt:.69,quickPush:true};
const centerJump={distance:0,lift:.52,tilt:0};
const aiMidDive={distance:2.45,lift:.43,tilt:.35,quickPush:true};

function startDive(keeper,direction,profile=lowDive,distance=profile.distance){
 if(diveT>=0||!keeperCanDive(keeper))return;
 diveT=0;
 diveDir=direction;
 beginDivePlant(keeper,direction);
 keeper.root.rotation.y=0;
 const position=keeper.root.position;
 keeper.diveReach={
  target:new THREE.Vector3(position.x+direction*1.55,1.15,position.z+.32),
  weight:0,
  direction,
  distance,
  profile
 };
 if(keeper===world.player)velocity.x=0;
 const sideAction=profile===highDive?'highdive':'dive';
 const action=direction===0?'jumpsave':sideAction+(direction>0?'mirror':'');
 const duration=keeper.actions[action]?.getClip().duration||.86;
 world.setSpeed(keeper,duration/KEEPER_DIVE_SECONDS);
 world.animate(keeper,action,true,true);
}

function advanceDive(keeper,dt){
 const previous=clamp(diveT/KEEPER_DIVE_SECONDS,0,1);
 diveT+=dt;
 const progress=clamp(diveT/KEEPER_DIVE_SECONDS,0,1);
 keeper.diveReach.progress=progress;
 keeper.diveReach.weight=diveEnvelope(progress).reach;
 const {profile,distance}=keeper.diveReach;
 const travel=t=>diveEnvelope(t).travel;
 keeper.root.position.x=clamp(keeper.root.position.x+diveDir*distance*(travel(progress)-travel(previous)),-4,4);
 keeper.root.position.y=profile.lift*diveEnvelope(progress).flight;
 keeper.root.rotation.z=0; // Pelvis animation owns body tilt; do not apply it twice.
 if(progress===1){
  diveT=-1;
  keeper.diveReach=null;
  keeper.divePlant=null;
  keeper.diveRecoveryLeft=KEEPER_RECOVERY_SECONDS;
  keeper.root.position.y=0;
  keeper.root.rotation.z=0;
  world.setSpeed(keeper,1);
  world.animate(keeper,'idle');
 }
}

const gloveFingers=['thumb','index','middle','ring','pinky'];
const keeperBodyColliders=[
 ['spine_02',.27],['pelvis',.23],
 ['calf_l',.13],['calf_r',.13],['foot_l',.13],['foot_r',.13]
];

function keeperContact(keeper,from,to){
 keeper.model.updateWorldMatrix(true,true);
 let first=null;
 const center=new THREE.Vector3();
 const fingers=new THREE.Vector3();
 const positions=keeper.glovePositions??=new Map();
 const palms=[];
 const check=(radius,withHands,key)=>{
  const reach=.12+radius*keeper.height/1.87;
  const previous=positions.get(key);
  const hit=withHands&&previous?movingContact(from,to,previous,center,reach):
   sweptContact(from,to,center,reach);
  if(withHands){
   if(previous)previous.copy(center);
   else positions.set(key,center.clone());
  }
  if(hit!==null&&(!first||hit<first.time))first={time:hit,withHands};
 };
 for(const side of ['l','r']){
  const wrist=keeper.model.getObjectByName('hand_'+side);
  if(!wrist)continue;
  wrist.getWorldPosition(center);
  const knuckle=keeper.model.getObjectByName('middle_01_'+side);
  if(knuckle)center.lerp(knuckle.getWorldPosition(fingers),.65);
  const previousPalm=positions.get('palm_'+side);
  palms.push({from:previousPalm?.clone()??center.clone(),to:center.clone()});
  check(.11,true,'palm_'+side);
  for(const finger of gloveFingers){
   for(const segment of ['02','03']){
    const name=finger+'_'+segment+'_'+side;
    const joint=keeper.model.getObjectByName(name);
    if(!joint)continue;
    joint.getWorldPosition(center);
    check(.045,true,name);
   }
  }
 }
 if(diveT<0)for(const [name,radius] of keeperBodyColliders){
  const bone=keeper.model.getObjectByName(name);
  if(!bone)continue;
  bone.getWorldPosition(center);
  check(radius,false);
 }
 if(first?.withHands&&palms.length===2){
  const ballAtContact=new THREE.Vector3().copy(from).lerp(to,first.time);
  const catchRadius=.12+.18*keeper.height/1.87;
  first.bothHands=palms.every(palm=>palm.from.lerp(palm.to,first.time).distanceTo(ballAtContact)<=catchRadius);
 }
 return first;
}

function keeperIntercept(keeper){
 const plane=keeper.root.position.z+.32;
 const fraction=clamp((plane-ballFlight.start.z)/(ballFlight.target.z-ballFlight.start.z),0,1);
 const interceptTime=fraction*ballFlight.duration;
 const point=flightPoint(ballFlight,interceptTime);
 return {point,interceptTime,high:point.y>1.75&&inGoal(ballFlight.target)};
}

function updateShot(shooter,keeper,dt){
 if(!updateStrike(shooter,dt))return;
 const ball=world.ball.position;
 const next=flightPoint(ballFlight,flightT);
 const {point,interceptTime,high}=keeperIntercept(keeper);
 const remaining=interceptTime-flightT;
 const catchableSpeed=13+shooter.strike.power*13<=20.5;
 if(role==='player'&&flightT>Math.max(.08,keeperReactionTimes[round]+difficulty.reaction)&&diveT<0&&!aiDiveUsed){
  const delta=point.x-keeper.root.position.x;
  const centralJump=high&&Math.abs(delta)<=.65;
  const profile=centralJump?centerJump:high?highDive:point.y<.95?groundDive:aiMidDive;
  const canReach=centralJump||(Math.abs(delta)>.55&&Math.abs(delta)<profile.distance*difficulty.diveScale+.75);
  if(remaining>0&&remaining<(.49*KEEPER_DIVE_SECONDS/.86)&&canReach){
   aiDiveUsed=true;
   startDive(keeper,centralJump?0:Math.sign(delta),profile,profile.distance*difficulty.diveScale);
  }else{
   moveKeeper(keeper,clamp(delta*5,-2.65,2.65),dt,difficulty.keeperSpeed);
  }
 }
 keeper.readyReach=null;
 if(diveT>=0){
  keeper.diveReach.target.set(point.x,point.y,point.z);
 }else if(catchableSpeed&&remaining<.24&&remaining>-.025&&
  Math.abs(point.x-keeper.root.position.x)<.32&&point.y>.80&&point.y<1.6){
  keeper.readyReach={
   target:new THREE.Vector3(point.x,point.y,point.z),
   weight:clamp((.24-remaining)/.12,0,1)
  };
 }
 world.updateActorPose(keeper,dt);
 keeper.poseUpdated=true;
 const contact=keeperContact(keeper,ball,next);
 if(contact!==null){
  keeper.readyReach=null;
  if(contact.bothHands&&catchableSpeed){
   ball.lerp(next,contact.time);
   reboundActive=false;
   world.catchBall(keeper);
   audio.tone(145,.10,'triangle',.07);
   if(role==='keeper')finishRound(true,'稳稳接住！','你用双手把球抱住了。');
   else finishRound(false,'门将接住了！','试着把球踢向远离门将的位置。');
   return;
  }
  reboundVelocity.set(next.x-ball.x,0,next.z-ball.z).normalize().multiplyScalar(-4.5);
  reboundVelocity.x+=2*Math.sign(next.x-keeper.root.position.x||diveDir||1);
  reboundVelocity.y=1.55;
  ball.lerp(next,contact.time);
  reboundActive=true;
  audio.tone(145,.10,'triangle',.07);
  if(role==='keeper')finishRound(true,contact.withHands?'漂亮的扑救！':'挡住了！',contact.withHands?'你用手扑出了来球。':'你站在球路上挡住了来球。');
  else finishRound(false,'被挡住了！','试试球门的远角。');
  return;
 }
 world.ball.rotation.x-=(ball.z-next.z)/.12;
 ball.copy(next);
 if(flightT<ballFlight.duration)return;
 const goal=inGoal(next);
 if(goal){
  const direction=new THREE.Vector3(ballFlight.target.x-ballFlight.start.x,0,GOAL_Z-ballFlight.start.z);
  reboundVelocity.copy(direction.normalize().multiplyScalar(4));
  reboundActive=true;
 }
 if(role==='keeper'){
  finishRound(!goal,goal?'差一点！':'来球偏出',goal?'下一球提前调整站位，再把握扑救时机。':'球没有越过球门范围。');
 }else{
  finishRound(goal,goal?'好球！':next.y>=2.32?'高了一点！':'擦门而过！',goal?'球进了！看台为你欢呼。':'试试调整球门上的落点。');
 }
}

function tickKeeper(dt){
 if(phase==='playing'||phase==='shooting')moveActor(dt);
 if(phase==='playing'&&phaseT>2.1){
  phase='shooting';
  phaseT=0;
  beginStrike(world.opponent,keeperTargets[round],difficulty.incomingPower+round*.025);
  announce('来球了！','','准备扑救');
 }
 if(phase==='shooting'&&ballFlight)updateShot(world.opponent,world.player,dt);
}

function updateRebound(dt){
 const ball=world.ball.position;
 reboundVelocity.y-=GRAVITY*dt;
 ball.addScaledVector(reboundVelocity,dt);
 if(ball.z<-15.1&&reboundVelocity.z<0){
  ball.z=-15.1;
  reboundVelocity.multiplyScalar(.2);
  reboundVelocity.z=0;
 }
 if(ball.y<.12){
  ball.y=.12;
  reboundVelocity.y=Math.abs(reboundVelocity.y)>.7?-reboundVelocity.y*.28:0;
  const friction=Math.exp(-3.8*dt);
  reboundVelocity.x*=friction;
  reboundVelocity.z*=friction;
  if(reboundVelocity.lengthSq()<.01)reboundActive=false;
 }
}

const refContact=1.65, refSceneDuration=3.1;

function placeRefScene(time, playbackRate=1){
 const scenario=refRounds[round];
 const attacker=world.opponent, defender=world.extra;
 const approach=Math.min(time,refContact);
 const elapsed=Math.max(0,time-refContact);
 const follow=1-Math.pow(1-clamp(elapsed/1.15,0,1),2);
 const attackerX=-4+approach*2.1;
 const push=scenario.type==='push';
 const defenderX=push?-5.15+approach*2.48:attackerX+.52;
 const defenderZ=push?-4:-5.8+approach*.88;
 attacker.root.position.set(attackerX,0,-4);
 defender.root.position.set(defenderX,0,defenderZ);
 attacker.root.rotation.set(0,Math.PI/2,0);
 defender.root.rotation.set(0,push?Math.PI/2:Math.atan2(2.1,.88),0);
 const stride=.07*Math.sin(time*15);
 world.ball.position.set(attackerX+.53+stride,.12,-4);
 if(time===0)return;
 world.setSpeed(attacker,playbackRate);
 world.setSpeed(defender,playbackRate);
 if(time<refContact){
  world.animate(attacker,'run');
  world.animate(defender,'run');
  const runSpeed=world.motionInfo('run')?.nominalSpeed||3;
  world.setSpeed(attacker,2.1/runSpeed*playbackRate);
  world.setSpeed(defender,(push?2.48:Math.hypot(2.1,.88))/runSpeed*playbackRate);
  return;
 }
 if(scenario.foul){
  attacker.root.position.x+=.56*follow;
  defender.root.position.x+=.34*follow;
  world.ball.position.x=attackerX+.53+.95*follow;
  world.animate(attacker,'fall',true);
  world.animate(defender,scenario.type==='trip'?'kick':'runstop',true);
 }else{
  const clean=scenario.type==='clean';
  attacker.root.position.x+=(clean?.36:1.6)*follow;
  defender.root.position.x+=(clean?1.65:1.08)*follow;
  defender.root.position.z-=(clean?.65:0)*follow;
  const possession=clamp(elapsed/.28,0,1);
  const contactX=attackerX+.53+.07*Math.sin(refContact*15);
  world.ball.position.x=clean?THREE.MathUtils.lerp(contactX,defender.root.position.x+.47,possession):attacker.root.position.x+.53;
  world.ball.position.z=clean?THREE.MathUtils.lerp(-4,defender.root.position.z,possession):-4;
  world.animate(attacker,'runstop',true);
  world.animate(defender,'runstop',true);
 }
}

function tickRef(dt){
 if(phase!=='playing')return;
 moveActor(dt);
 if(refReplayT!==null){
  phaseT-=dt;
  refReplayT+=dt*.65;
  placeRefScene(Math.min(refReplayT,refSceneDuration),.65);
  if(refReplayT>=refSceneDuration){
   refReplayT=null;
   phaseT=refSceneDuration;
   refPhase=0;
  }
  return;
 }
 if(phaseT<refSceneDuration){
  placeRefScene(phaseT);
 }else if(refPhase!==2){
  refPhase=2;
  $('#ref-replay').disabled=false;
  $('#foul').disabled=false;
  $('#play-on').disabled=false;
  announce('你的判罚是？','鸣哨判犯规，或让比赛继续。','MAKE THE CALL');
 }
 if(phaseT>difficulty.judgeTime&&refPhase===2)judge(null);
}

$('#ref-replay').onclick=()=>{
 if(screen!=='match'||paused||role!=='referee'||phase!=='playing'||refPhase!==2)return;
 refReplayT=0;
 refPhase=1;
 $('#foul').disabled=true;
 $('#play-on').disabled=true;
 $('#ref-replay').disabled=true;
 world.setSpeed(world.opponent,.65);
 world.setSpeed(world.extra,.65);
 world.animate(world.opponent,'run',false,true);
 world.animate(world.extra,'run',false,true);
 placeRefScene(0);
 announce('再看一次','看完后选择判犯规或比赛继续','慢动作');
};
function judge(foul){if(screen!=='match'||paused||role!=='referee'||phase!=='playing'||refPhase!==2)return;$('#foul').disabled=true;$('#play-on').disabled=true;$('#ref-replay').disabled=true;const s=refRounds[round],correct=foul===s.foul;if(foul===true)audio.whistle();finishRound(correct,correct?'判罚正确！':foul===null?'判罚时间到了':'再仔细看一点',s.explain)}$('#foul').onclick=()=>judge(true);$('#play-on').onclick=()=>judge(false);
let last=performance.now(),worldTime=0;function frame(ms){requestAnimationFrame(frame);const dt=Math.min((ms-last)/1000,.05);last=ms;$('#action').disabled=paused||screen!=='match'||(role==='player'?phase!=='playing':role==='keeper'?!(phase==='playing'||phase==='shooting')||diveT>=0||!keeperCanDive(world.player):true);if(!paused){tickKeeperRecovery(world.player,dt);tickKeeperRecovery(world.opponent,dt);worldTime+=dt;if(screen==='match'){totalTime+=dt;phaseT+=dt;if(phase==='countdown'&&phaseT>2){phase='playing';phaseT=0;refPhase=0;announce(role==='keeper'?'准备接球':role==='referee'?'跟上这次争球':'',role==='keeper'?'看清出脚方向，移动到球路上。':'');}if(diveT>=0)advanceDive(role==='player'?world.opponent:world.player,dt);if(reboundActive)updateRebound(dt);if(role==='player')tickPlayer(dt);else if(role==='keeper')tickKeeper(dt);else tickRef(dt);if(phase==='feedback'&&role==='player'&&world.player.strike){const s=world.player.strike;if(s.t<(s.info?.duration||1)){s.t+=dt;const r=sampleRoot(s.info,s.t);world.player.root.position.copy(rootInWorld(s.origin,s.yaw,{x:r.x*s.scale,z:r.z*s.scale}));world.player.root.rotation.y=s.yaw+(r.yaw||0);}else{world.animate(world.player,world.player.reactionName||'idle',true,true);world.player.reactionUntil=worldTime+2.8;world.player.strike=null;}}if(world.player?.reactionUntil&&worldTime>world.player.reactionUntil){world.animate(world.player,'idle');world.player.reactionUntil=0;}if(phase==='feedback'&&phaseT>(role==='referee'?3.2:5.6)){round++;if(round>=roles[role].max)finishMatch();else resetRound()}const seconds=role==='player'?Math.max(0,Math.ceil(difficulty.time-shotTime)):Math.floor(totalTime);$('#clock').textContent=`${String(Math.floor(seconds/60)).padStart(2,'0')}:${String(seconds%60).padStart(2,'0')}`;}world.update(dt,worldTime);if(world.cutaway)$('#broadcast-label').textContent=world.cutawayLabel}else world.render()}$('#skip-cutaway').onclick=()=>{if(phase==='feedback')phaseT=8};go('stars');requestAnimationFrame(frame);
