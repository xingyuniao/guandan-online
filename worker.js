'use strict';
/**
 * 掼蛋四人联机 —— Cloudflare Workers + Durable Objects 版本
 * - 免信用卡、免服务器常开，自带 HTTPS / WSS
 * - 房间状态存于单个 DO 实例，前端协议与 Node 版 server.js 完全一致
 */
import E from './engine.esm.js';

function randToken(){
  const b=new Uint8Array(8);
  crypto.getRandomValues(b);
  return [...b].map(x=>x.toString(16).padStart(2,'0')).join('');
}
function send(ws,obj){
  if(!ws||ws.closed||!ws.sendFn)return;
  try{ws.sendFn(JSON.stringify(obj));}catch(e){}
}
function destroy(ws){
  if(!ws)return;
  ws.closed=true;
  try{if(ws.closeFn)ws.closeFn();}catch(e){}
}

/* ---------------- 房间与牌局（与 server.js 同构） ---------------- */
const partner=s=>(s+2)%4;
function newRoom(rooms){
  let code;
  do{code=String(1000+Math.floor(Math.random()*9000));}while(rooms.has(code));
  return {code,createdAt:Date.now(),players:[null,null,null,null],
    phase:'waiting',level:[2,2],levelRank:2,dealNo:0,hands:[[],[],[],[]],
    currentTurn:0,trick:null,passes:0,finishOrder:[],reported:[false,false,false,false],
    lastDeal:null,dealResult:null,tributeQueue:[],tributeCurrent:null,firstLeader:0,
    spectators:[],events:[]};
}
function findSeat(room,ws){return room.players.findIndex(p=>p&&p.ws===ws);}
function broadcast(room){
  for(let s=0;s<4;s++){const p=room.players[s];if(p&&p.ws)send(p.ws,{type:'state',state:publicState(room,s)});}
  for(const sp of room.spectators)if(sp&&sp.ws)send(sp.ws,{type:'state',state:publicState(room,null)});
}
function publicState(room,seat){
  const spec=seat===null||seat===-1;
  return {
    code:room.code,phase:room.phase,level:room.level,levelRank:room.levelRank,dealNo:room.dealNo,
    spectator:spec,spectators:room.spectators.filter(s=>s.connected).length,
    players:room.players.map((p,i)=>p?{
      seat:i,name:p.name,connected:p.connected,count:room.hands[i].length,
      reported:room.reported[i],finish:room.finishOrder.indexOf(i)+1||null
    }:null),
    hand:spec?[]:room.hands[seat],selfSeat:spec?-1:seat,
    currentTurn:room.currentTurn,trick:room.trick,passes:room.passes,
    finishOrder:room.finishOrder,dealResult:room.dealResult,
    tributeCurrent:room.tributeCurrent?{from:room.tributeCurrent.from,to:room.tributeCurrent.to,step:room.tributeCurrent.step}:null,
    events:room.events.slice(-4)
  };
}
function pushEvent(room,text,kind){room.events.push({text,kind:kind||'info',ts:Date.now()});if(room.events.length>12)room.events.shift();}
function dealCards(room){
  const deck=E.createDeck();
  for(let i=deck.length-1;i>0;i--){const j=Math.floor(Math.random()*(i+1));[deck[i],deck[j]]=[deck[j],deck[i]];}
  room.hands=deck.slice(0,108).reduce((acc,c,i)=>{acc[i%4].push(c);return acc;},[[],[],[],[]]);
  room.hands=room.hands.map(h=>E.sortHand(h,room.levelRank));
  room.trick=null;room.passes=0;room.finishOrder=[];room.reported=[false,false,false,false];
  room.dealResult=null;room.tributeQueue=[];room.tributeCurrent=null;room.dealNo++;
  room.levelRank=room.level[(room.lastDeal?room.lastDeal.upstream%2:0)];
  room.hands=room.hands.map(h=>E.sortHand(h,room.levelRank));
  room.events=[];
  if(room.dealNo===1){
    const candidates=deck.filter(c=>!E.isJoker(c)&&!(c.suit==='H'&&c.rank===2));
    const flip=candidates[Math.floor(Math.random()*candidates.length)];
    const holder=room.hands.findIndex(h=>h.some(c=>c.id===flip.id));
    room.firstLeader=holder>=0?holder:0;
    pushEvent(room,'首副明牌：'+E.RANK_LABEL[flip.rank]+'（'+flip.suit+'），抓到者先出','deal');
    beginPlaying(room,room.firstLeader);
  }else{
    setupTribute(room);
  }
}
function setupTribute(room){
  const ld=room.lastDeal;
  if(!ld){beginPlaying(room,0);return;}
  const losers=ld.doubleDown?[ld.downstream,partner(ld.downstream)]:[ld.downstream];
  const winners=[ld.upstream,partner(ld.upstream)];
  if(E.canResistTribute(room.hands[losers[0]],losers.length>1?room.hands[losers[1]]:[])){
    pushEvent(room,'下游抓到两张大王，抗贡！由上游先出','tribute');
    beginPlaying(room,ld.upstream);return;
  }
  const gifts=losers.map(from=>({from,card:E.tributeCard(room.hands[from],room.levelRank)}));
  gifts.sort((a,b)=>E.cmpRank(b.card,room.levelRank)-E.cmpRank(a.card,room.levelRank));
  if(!ld.doubleDown){
    room.tributeQueue=[{from:gifts[0].from,to:winners[0],cardId:gifts[0].card.id}];
    room.firstLeader=gifts[0].from;
  }else{
    room.tributeQueue=[
      {from:gifts[0].from,to:winners[0],cardId:gifts[0].card.id},
      {from:gifts[1].from,to:winners[1],cardId:gifts[1].card.id}
    ];
    room.firstLeader=gifts[0].from;
  }
  nextTribute(room);
}
function nextTribute(room){
  if(!room.tributeQueue.length){beginPlaying(room,room.firstLeader);return;}
  room.tributeCurrent={...room.tributeQueue[0],step:'tribute'};
  room.phase='tribute';
  pushEvent(room,room.players[room.tributeCurrent.from].name+' 需向 '+room.players[room.tributeCurrent.to].name+' 进贡','tribute');
  broadcast(room);
}
function beginPlaying(room,seat){
  room.phase='playing';room.currentTurn=seat;room.trick=null;room.passes=0;room.tributeCurrent=null;
  pushEvent(room,'轮到 '+room.players[seat].name+' 领出','play');
  broadcast(room);autoPlay(room);
}
function nextActive(room,from){
  let s=from;
  for(let k=0;k<4;k++){s=(s+1)%4;if(!room.finishOrder.includes(s))return s;}
  return from;
}
function autoPlay(room){
  const seat=room.currentTurn;
  const p=room.players[seat];
  if(room.phase!=='playing'||!p||p.connected)return;
  const token=room.autoToken=(room.autoToken||0)+1;
  setTimeout(()=>{
    if(room.autoToken!==token||room.phase!=='playing'||room.currentTurn!==seat||room.players[seat]?.connected)return;
    if(room.trick){doPass(room,seat);}
    else{
      const cards=E.suggestPlay(room.hands[seat],room.levelRank,null)||[room.hands[seat][room.hands[seat].length-1]];
      doPlay(room,seat,cards.map(c=>c.id),null);
    }
  },700);
}
function doPass(room,seat){
  room.passes++;
  pushEvent(room,room.players[seat].name+' 过牌','pass');
  const passLimit=Math.max(1,3-room.finishOrder.length);
  if(room.passes>=passLimit){
    const last=room.trick.seat;
    const leader=room.hands[last].length===0?partner(last):last;
    room.trick=null;room.passes=0;room.currentTurn=leader;
    pushEvent(room,(leader===partner(last)&&room.finishOrder.includes(last)?'对家接风：':'')+room.players[leader].name+' 领出','play');
  }else{
    room.currentTurn=nextActive(room,seat);
  }
  broadcast(room);autoPlay(room);
}
function doPlay(room,seat,ids,optionIndex){
  const hand=room.hands[seat];
  const byId=new Map(hand.map(c=>[c.id,c]));
  const cards=[];
  for(const id of ids){const c=byId.get(id);if(!c||cards.includes(c))return {error:'选中的牌无效'};cards.push(c);}
  const interps=E.interpret(cards,room.levelRank);
  if(!interps.length)return {error:'不是掼蛋合法牌型'};
  let interp;
  if(room.trick){
    const winners=interps.filter(i=>E.beats(i,room.trick.interp)).sort((a,b)=>a.power-b.power||a.rank-b.rank);
    if(!winners.length)return {error:'压不过上一手牌'};
    interp=winners[Math.min(Math.max(optionIndex||0,0),winners.length-1)];
  }else{
    const sorted=interps.slice().sort((a,b)=>b.power-a.power||b.rank-a.rank);
    interp=sorted[Math.min(Math.max(optionIndex||0,0),sorted.length-1)];
  }
  const remove=new Set(ids);
  room.hands[seat]=hand.filter(c=>!remove.has(c.id));
  room.trick={seat,cards:ids,cardList:cards,interp};room.passes=0;
  if(room.hands[seat].length<=10)room.reported[seat]=true;
  const label=interp.type==='fourJokers'?'四大天王':E.TYPE_NAME[interp.type]+'（'+E.RANK_LABEL[interp.rank]+(interp.len>4?' '+interp.len+'张':'')+'）';
  pushEvent(room,room.players[seat].name+' 出 '+label,'play');
  if(room.hands[seat].length===0){
    room.finishOrder.push(seat);
    const ord=['','上游','二游','三游','下游'][room.finishOrder.length];
    pushEvent(room,room.players[seat].name+' 出完牌，成为'+ord,'finish');
  }
  if(room.finishOrder.length>=3||(room.finishOrder.length===2&&room.finishOrder[0]%2===room.finishOrder[1]%2)){
    endDeal(room);return {ok:true};
  }
  room.currentTurn=nextActive(room,seat);
  broadcast(room);autoPlay(room);
  return {ok:true};
}
function endDeal(room){
  const order=room.finishOrder.slice();
  for(let s=0;s<4;s++)if(!order.includes(s))order.push(s);
  const res=E.settleDeal(order,room.level,room.levelRank);
  room.level[res.winSide]=res.nextLevel;
  room.lastDeal=res.lastDeal;
  room.dealResult=res;
  room.phase=res.passedA?'matchOver':'dealOver';
  room.trick=null;room.passes=0;
  pushEvent(room,(res.winSide===0?'东西方':'南北方')+'胜，升'+res.upgrade+'级至'+E.RANK_LABEL[res.nextLevel]+(res.passedA?'，过A获胜！':''),'result');
  broadcast(room);
}

/* ---------------- 消息路由 ---------------- */
function onMessage(rooms,ws,msg){
  let room=rooms.get(msg.room);
  if(msg.type==='create'){
    room=newRoom(rooms);rooms.set(room.code,room);
    const token=randToken();
    room.players[0]={name:(msg.name||'玩家1').slice(0,12),ws,token,connected:true};
    send(ws,{type:'joined',code:room.code,seat:0,token});
    broadcast(room);return;
  }
  if(msg.type==='join'){
    if(!room){send(ws,{type:'error',message:'房间不存在或已解散'});return;}
    let seat=-1;
    if(msg.token){seat=room.players.findIndex(p=>p&&p.token===msg.token);}
    if(seat>=0){
      const old=room.players[seat].ws;if(old&&old!==ws)destroy(old);
      room.players[seat].ws=ws;room.players[seat].connected=true;
      send(ws,{type:'joined',code:room.code,seat,token:room.players[seat].token});
      broadcast(room);return;
    }
    if(msg.token){
      const sp=room.spectators.find(s=>s.token===msg.token);
      if(sp){
        const old=sp.ws;if(old&&old!==ws)destroy(old);
        sp.ws=ws;sp.connected=true;sp.name=(msg.name||sp.name).slice(0,12);
        send(ws,{type:'joined',code:room.code,seat:-1,token:sp.token,spectator:true});
        broadcast(room);return;
      }
    }
    seat=room.players.findIndex(p=>!p);
    if(seat>=0){
      const token=randToken();
      room.players[seat]={name:(msg.name||('玩家'+(seat+1))).slice(0,12),ws,token,connected:true};
      send(ws,{type:'joined',code:room.code,seat,token});
      broadcast(room);return;
    }
    if(room.spectators.length>=60){send(ws,{type:'error',message:'观战人数已满（60人）'});return;}
    const token=randToken();
    const name=(msg.name||'观众').slice(0,12);
    room.spectators.push({name,ws,token,connected:true});
    send(ws,{type:'joined',code:room.code,seat:-1,token,spectator:true});
    broadcast(room);return;
  }
  const spIdx=room?room.spectators.findIndex(s=>s.ws===ws):-1;
  if(spIdx>=0){
    if(msg.type==='chat'&&msg.text){
      pushEvent(room,'观众 '+room.spectators[spIdx].name+'：'+String(msg.text).slice(0,40),'chat');
      broadcast(room);
    }else{
      send(ws,{type:'error',message:'观众只能观看，不能操作牌局'});
    }
    return;
  }
  const seat=room?findSeat(room,ws):-1;
  if(!room||seat<0){send(ws,{type:'error',message:'请先加入房间'});return;}
  if(msg.type==='start'){
    if(room.players.some(p=>!p)){send(ws,{type:'error',message:'需要4人全部入座才能开始'});return;}
    if(room.phase!=='waiting'&&room.phase!=='matchOver'){send(ws,{type:'error',message:'本局尚在进行中'});return;}
    if(room.phase==='matchOver'){room.level=[2,2];room.lastDeal=null;}
    dealCards(room);return;
  }
  if(msg.type==='tribute'){
    if(room.phase!=='tribute'||!room.tributeCurrent||seat!==room.tributeCurrent.from)return;
    const tc=room.tributeCurrent;
    const expected=E.tributeCard(room.hands[seat],room.levelRank);
    if(msg.cardId!==expected.id){send(ws,{type:'error',message:'进贡必须给出除红心级牌外最大的一张牌'});return;}
    const card=room.hands[seat].find(c=>c.id===msg.cardId);
    room.hands[seat]=room.hands[seat].filter(c=>c.id!==msg.cardId);
    room.hands[tc.to].push(card);
    room.tributeCurrent={...tc,step:'return',given:card.id};
    pushEvent(room,room.players[seat].name+' 向 '+room.players[tc.to].name+' 进贡','tribute');
    broadcast(room);return;
  }
  if(msg.type==='return'){
    if(room.phase!=='tribute'||!room.tributeCurrent||room.tributeCurrent.step!=='return'||seat!==room.tributeCurrent.to)return;
    const tc=room.tributeCurrent;
    const allowed=E.returnOptions(room.hands[seat],room.levelRank);
    if(!allowed.some(c=>c.id===msg.cardId)){send(ws,{type:'error',message:'还牌必须为不超过10的牌（否则还最小牌）'});return;}
    const card=room.hands[seat].find(c=>c.id===msg.cardId);
    room.hands[seat]=room.hands[seat].filter(c=>c.id!==msg.cardId);
    room.hands[tc.from].push(card);
    room.hands[seat]=E.sortHand(room.hands[seat],room.levelRank);
    room.hands[tc.from]=E.sortHand(room.hands[tc.from],room.levelRank);
    pushEvent(room,room.players[seat].name+' 还牌给 '+room.players[tc.from].name,'tribute');
    room.tributeQueue.shift();room.tributeCurrent=null;
    nextTribute(room);return;
  }
  if(msg.type==='play'){
    if(room.phase!=='playing'||seat!==room.currentTurn){send(ws,{type:'error',message:'还没轮到你出牌'});return;}
    const res=doPlay(room,seat,msg.cards||[],msg.optionIndex);
    if(res.error)send(ws,{type:'error',message:res.error});
    return;
  }
  if(msg.type==='pass'){
    if(room.phase!=='playing'||seat!==room.currentTurn||!room.trick){send(ws,{type:'error',message:'当前不能过牌'});return;}
    doPass(room,seat);return;
  }
  if(msg.type==='nextDeal'){
    if(room.phase!=='dealOver')return;
    dealCards(room);return;
  }
  if(msg.type==='chat'&&msg.text){
    pushEvent(room,room.players[seat].name+'：'+String(msg.text).slice(0,40),'chat');
    broadcast(room);return;
  }
}
function onDisconnect(rooms,ws){
  for(const room of rooms.values()){
    const spIdx=room.spectators.findIndex(s=>s.ws===ws);
    if(spIdx>=0){room.spectators.splice(spIdx,1);broadcast(room);break;}
    const seat=findSeat(room,ws);
    if(seat<0)continue;
    room.players[seat].ws=null;room.players[seat].connected=false;
    pushEvent(room,room.players[seat].name+' 暂时掉线，可重新扫码回到原座位','info');
    broadcast(room);autoPlay(room);
    if(room.players.every(p=>!p||!p.connected)){
      setTimeout(()=>{if(room.players.every(p=>!p||!p.connected))rooms.delete(room.code);},30*60*1000);
    }
    break;
  }
}

/* ---------------- Durable Object：持有全部房间状态 ---------------- */
export class GuandanRoom {
  constructor(state,env){
    this.state=state;
    this.env=env;
    this.rooms=new Map();
  }
  async fetch(request){
    const pair=new WebSocketPair();
    const [client,server]=Object.values(pair);
    server.accept();
    const ws={
      closed:false,
      sendFn:d=>server.send(d),
      closeFn:()=>server.close()
    };
    server.addEventListener('message',ev=>{
      let msg;try{msg=JSON.parse(String(ev.data));}catch(e){return;}
      onMessage(this.rooms,ws,msg);
    });
    server.addEventListener('close',()=>{ws.closed=true;onDisconnect(this.rooms,ws);});
    server.addEventListener('error',()=>{ws.closed=true;onDisconnect(this.rooms,ws);});
    return new Response(null,{status:101,webSocket:client});
  }
}

export default {
  async fetch(request,env){
    const url=new URL(request.url);
    if(url.pathname==='/health'){
      return new Response(JSON.stringify({ok:true}),{headers:{'Content-Type':'application/json'}});
    }
    if(url.pathname==='/info'){
      return new Response(JSON.stringify({lanBase:null,lanIPs:[]}),{headers:{'Content-Type':'application/json'}});
    }
    if(url.pathname==='/ws'){
      const stub=env.ROOM.get(env.ROOM.idFromName('main'));
      return stub.fetch(request);
    }
    return env.ASSETS.fetch(request);
  }
};
