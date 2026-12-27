'use strict';
const GE=window.GuandanEngine;
const $=id=>document.getElementById(id);
const SUIT_SYM={S:'♠',H:'♥',D:'♦',C:'♣'};
const DIR=['东','南','西','北'];
let ws=null,state=null,selfSeat=null,myToken=null,myName='',selected=new Set(),sortMode=0,optionIndex=0;
let lobbyTab='create',connected=false,reconnectTimer=null,toastTimer=null,returnPick=null,lanBase=null,showInvite=false;
const isSpec=()=>selfSeat===-1;
const isLocal=()=>['localhost','127.0.0.1','::1'].includes(location.hostname);
const inviteBase=()=>isLocal()&&lanBase?lanBase:location.origin;

const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function toast(msg){
  const t=$('toast');t.textContent=msg;t.classList.add('show');
  clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.classList.remove('show'),2200);
}
function saveSession(room,token,name,spectator){
  try{localStorage.setItem('guandan_session',JSON.stringify({room,token,name,spectator:!!spectator}));}catch(e){}
  try{history.replaceState(null,'',location.pathname+'?room='+room);}catch(e){}
}
function loadSession(){try{return JSON.parse(localStorage.getItem('guandan_session')||'null');}catch(e){return null;}}
function connect(cb){
  return new Promise((resolve,reject)=>{
    const proto=location.protocol==='https:'?'wss:':'ws:';
    const sock=new WebSocket(proto+'//'+location.host+'/ws');
    sock.onopen=()=>{connected=true;ws=sock;resolve(sock);};
    sock.onerror=()=>reject(new Error('连接失败'));
    sock.onclose=()=>{
      connected=false;
      if(ws===sock&&state){
        toast('连接已断开，正在重连…');
        clearTimeout(reconnectTimer);
        reconnectTimer=setTimeout(()=>reconnect(cb).then(cb).catch(()=>{}),1200);
      }
    };
    sock.onmessage=e=>{
      let msg;try{msg=JSON.parse(e.data);}catch(err){return;}
      if(msg.type==='joined'){
        selfSeat=msg.seat;myToken=msg.token;
        saveSession(msg.code,msg.token,myName,!!msg.spectator);
        if(msg.spectator)toast('房间已满，已为你进入观众席');
        if(cb)cb(msg);
      }else if(msg.type==='state'){
        state=msg.state;
        if(state.phase!=='playing'){selected.clear();optionIndex=0;}
        render();
      }else if(msg.type==='error'){
        toast(msg.message||'操作失败');
      }
    };
  });
}
function send(obj){if(ws&&ws.readyState===1)ws.send(JSON.stringify(obj));else toast('尚未连接，请稍候');}

/* ---------- 扑克牌渲染 ---------- */
function cardHtml(c,cls){
  const wild=state&&GE.isWild(c,state.levelRank);
  const joker=c.suit==='J';
  const red=c.suit==='H'||c.suit==='D';
  const rank= c.rank===15?'大':(joker?'小':GE.RANK_LABEL[c.rank]);
  let inner;
  if(joker){
    inner='<span class="corner">'+rank+'</span><span class="jv">王</span><span class="suit-lg">★</span>';
  }else{
    const s=SUIT_SYM[c.suit];
    inner='<span class="corner">'+rank+'</span><span class="suit-sm">'+s+'</span><span class="suit-lg">'+s+'</span>';
  }
  if(wild)inner+='<span class="wild-badge">配</span>';
  return '<div class="card '+(joker?'joker':red?'red':'')+(wild?' wild':'')+(cls?' '+cls:'')+'" data-id="'+c.id+'">'+inner+'</div>';
}
function miniCards(cards,cls){return (cards||[]).map(c=>cardHtml(c,cls)).join('');}

/* ---------- 牌桌渲染 ---------- */
function relLabel(seat){
  if(isSpec())return DIR[seat]+'位';
  if(seat===selfSeat)return '我';
  if(seat===(selfSeat+2)%4)return '对家';
  if(seat===(selfSeat+3)%4)return '上家';
  return '下家';
}
function seatBoxHtml(seat){
  const p=state.players[seat];
  if(!p)return '<div class="seat-box empty">空位</div>';
  const turn=state.phase==='playing'&&state.currentTurn===seat;
  const ord=['','上游','二游','三游','下游'][p.finish||0];
  return '<div class="seat-box'+(turn?' turn':'')+'">'+
    '<div class="avatar'+(p.connected?'':' off')+'">'+esc(p.name.slice(0,1))+'</div>'+
    '<div class="seat-info"><span class="seat-name">'+relLabel(seat)+' · '+esc(p.name)+'</span>'+
    '<span class="seat-sub">'+(p.finish?ord+' ✓':p.count+' 张')+(p.reported?' · 报牌':'')+'</span></div>'+
    (p.finish?'<span class="finish-tag">'+ord+'</span>':'')+'</div>';
}
function renderTable(){
  if(!state||state.phase==='waiting')return;
  $('table').classList.remove('hidden');$('topbar').classList.remove('hidden');
  $('tbRoom').textContent='房间 '+state.code+(state.spectators?' · '+state.spectators+'人观战':'');
  const spec=isSpec();
  if(spec){
    $('tbLevel').textContent='观众观战 · 东西打 '+GE.RANK_LABEL[state.level[0]]+' · 南北打 '+GE.RANK_LABEL[state.level[1]];
  }else{
    const mySide=selfSeat%2,oppSide=1-mySide;
    $('tbLevel').textContent='我方打 '+GE.RANK_LABEL[state.level[mySide]]+' · 对方打 '+GE.RANK_LABEL[state.level[oppSide]];
  }
  const partner=spec?0:(selfSeat+2)%4,prev=spec?1:(selfSeat+3)%4,next=spec?2:(selfSeat+1)%4;
  $('boxPartner').innerHTML=seatBoxHtml(partner);
  $('boxPrev').innerHTML=seatBoxHtml(prev);
  $('boxNext').innerHTML=seatBoxHtml(next);
  for(const [el,seat] of [['playPartner',partner],['playPrev',prev],['playNext',next]]){
    $(el).innerHTML=(state.trick&&state.trick.seat===seat)?miniCards(state.trick.cardList,'mini'):'';
  }
  const trick=state.trick;
  $('centerPlay').innerHTML=trick?miniCards(trick.cardList,'mid-card'):'<span style="color:#bfe6d6;font-size:12px">新一轮领出</span>';
  const myTurn=!spec&&state.phase==='playing'&&state.currentTurn===selfSeat;
  $('centerInfo').textContent=spec?
    (state.phase==='playing'?'👀 观战中 · 轮到 '+state.players[state.currentTurn].name+' 出牌':
     state.phase==='tribute'?'👀 观战中 · 进贡 / 还贡中':state.phase==='dealOver'?'👀 本副结束':'👀 比赛结束'):
    (myTurn?(trick?'轮到你跟牌（或过牌）':'轮到你领出'):
     (state.phase==='playing'?'轮到 '+state.players[state.currentTurn].name+' 出牌':
      state.phase==='tribute'?'进贡 / 还贡中':state.phase==='dealOver'?'本副结束':'比赛结束'));
  const events=state.events.slice(-2).map(e=>esc(e.text)).join(' ｜ ');
  $('ticker').textContent=events||('级牌 '+GE.RANK_LABEL[state.levelRank]+' · 红桃'+GE.RANK_LABEL[state.levelRank]+'为逢人配');
  if(spec){
    $('hand').innerHTML='';$('handHint').textContent='观众模式 · 看不到任何人的手牌';
    $('typeHint').textContent='';$('optionChips').innerHTML='';
    $('spectatorBar').classList.remove('hidden');
    $('spectatorBar').innerHTML='<span class="spec-badge">👀 观众席 · 观战中</span>'+
      '<div class="spec-seat">'+seatBoxHtml(3)+
      (state.trick&&state.trick.seat===3?'<div class="spec-play">'+miniCards(state.trick.cardList,'mini')+'</div>':'')+'</div>'+
      '<button class="spec-exit" id="btnSpecExit">退出观战</button>';
    $('btnSpecExit').onclick=leaveRoom;
    for(const id of ['btnSort','btnHint','btnClear','btnPass','btnPlay'])$(id).disabled=true;
    return;
  }
  $('spectatorBar').classList.add('hidden');
  // 手牌
  let hand=state.hand.slice();
  if(sortMode===1)hand.sort((a,b)=>a.suit.localeCompare(b.suit)||GE.cmpRank(b,state.levelRank)-GE.cmpRank(a,state.levelRank));
  $('hand').innerHTML=hand.map(c=>cardHtml(c,selected.has(c.id)?'sel':'')).join('');
  updateTypeHint();
  // 按钮状态
  $('btnHint').disabled=!myTurn;
  $('btnPlay').disabled=!myTurn||selected.size===0;
  $('btnPass').disabled=!myTurn||!trick;
  $('btnClear').disabled=selected.size===0;
}
function updateTypeHint(){
  const sel=state?state.hand.filter(c=>selected.has(c.id)):[];
  $('handHint').textContent='已选 '+sel.length+' 张';
  const hint=$('typeHint'),chips=$('optionChips');
  chips.innerHTML='';
  if(!sel.length){hint.textContent='点选要出的牌';hint.style.color='#ffe3a3';return;}
  const interps=GE.interpret(sel,state.levelRank);
  const target=state.trick?state.trick.interp:null;
  const opts=target?interps.filter(i=>GE.beats(i,target)).sort((a,b)=>a.power-b.power||a.rank-b.rank)
                   :interps.slice().sort((a,b)=>b.power-a.power||b.rank-a.rank);
  if(!opts.length){hint.textContent=target?'压不过上一手':'不是合法牌型';hint.style.color='#ffb3b3';return;}
  if(optionIndex>=opts.length)optionIndex=0;
  const pick=opts[optionIndex];
  hint.textContent='可出 '+GE.TYPE_NAME[pick.type]+'（'+GE.RANK_LABEL[pick.rank]+(pick.len>4?' '+pick.len+'张':'')+'）';
  hint.style.color='#ffe3a3';
  const distinct=[...new Set(opts.map(i=>i.type))];
  if(distinct.length>1||opts.length>1){
    opts.forEach((o,i)=>{
      const b=document.createElement('button');b.className='option-chip'+(i===optionIndex?' active':'');
      b.textContent=GE.TYPE_NAME[o.type]+'·'+GE.RANK_LABEL[o.rank];
      b.onclick=()=>{optionIndex=i;updateTypeHint();};
      chips.appendChild(b);
    });
  }
}

/* ---------- 大厅 / 房间 / 弹窗 ---------- */
function showPanel(html){$('panel').innerHTML=html;$('overlay').classList.remove('hidden');}
function hidePanel(){$('overlay').classList.add('hidden');$('panel').innerHTML='';}
function renderLobby(){
  const params=new URLSearchParams(location.search);
  const roomParam=params.get('room')||'';
  if(roomParam)lobbyTab='join';
  showPanel(
    '<h1>🃏 四人掼蛋</h1><p>两副牌 · 对家搭档 · 标准竞技掼蛋规则</p>'+
    '<div class="tabs"><div class="tab '+(lobbyTab==='create'?'active':'')+'" data-tab="create">创建房间</div>'+
    '<div class="tab '+(lobbyTab==='join'?'active':'')+'" data-tab="join">扫码 / 加入房间</div></div>'+
    '<div class="field"><label>你的昵称</label><input id="inName" maxlength="12" placeholder="如：老王" value="'+esc(myName||'牌友'+Math.floor(100+Math.random()*900))+'"></div>'+
    (lobbyTab==='join'?'<div class="field"><label>房间号（扫码会自动填入）</label><input id="inRoom" inputmode="numeric" maxlength="4" placeholder="4位数字" value="'+esc(roomParam)+'"></div>':'')+
    '<button class="btn" id="btnLobbyGo">'+(lobbyTab==='create'?'创建房间并生成二维码':'加入房间')+'</button>'+
    '<div class="rules-box"><b>标准规则速览</b><br>'+
    '• 108张两副牌，每人27张；对家（东-西、南-北）互为搭档<br>'+
    '• 红心级牌为「逢人配」，可配除大小王外任意牌<br>'+
    '• 十大牌型：单张/对子/三同张/三带对/顺子/三连对/钢板/炸弹/同花顺/四大天王<br>'+
    '• 双上升3级、带三游升2级、带末游升1级；A级必打，过A获胜<br>'+
    '• 下游向上游进贡、上游还≤10的牌；抓双大王可抗贡；对家接风</div>'
  );
  $('panel').querySelectorAll('.tab').forEach(t=>t.onclick=()=>{lobbyTab=t.dataset.tab;renderLobby();});
  $('btnLobbyGo').onclick=async()=>{
    myName=$('inName').value.trim()||'牌友';
    try{
      await connect();
      if(lobbyTab==='create')send({type:'create',name:myName});
      else{
        const code=($('inRoom').value||'').trim();
        if(!/^\d{4}$/.test(code)){toast('请输入4位房间号');return;}
        send({type:'join',room:code,name:myName});
      }
    }catch(e){toast('网络连接失败，请检查网络');}
  };
}
function renderRoom(){
  const code=state.code,url=inviteBase()+'/?room='+code;
  const qr=qrcode(0,'M');qr.addData(url);qr.make();
  const seats=state.players.map((p,i)=>
    '<div class="seat-slot'+(p?'':' empty')+(i===selfSeat?' me':'')+'"><b>'+DIR[i]+'位'+(i===selfSeat?'（我）':'')+'</b>'+
    (p?esc(p.name)+(p.connected?'':' · 掉线'):'等待扫码加入')+'</div>').join('');
  const isHost=selfSeat===0,ready=state.players.every(Boolean);
  showPanel(
    '<h2>房间已就绪</h2><p>让同事用手机扫码，或输入房间号加入</p>'+
    '<div class="room-code">'+code+'</div>'+
    '<div class="qr-wrap" id="qrBox">'+qr.createSvgTag({cellSize:4,margin:2})+'</div>'+
    (isLocal()?'<p style="font-size:11px;color:#ffd166">当前是本机地址，同事手机无法访问。请让手机连同一 Wi-Fi，'+
      (lanBase?'<a href="'+lanBase+'/?room='+code+'" style="color:#ffe6a8">点此切换到局域网地址</a>':'用电脑的局域网 IP 打开本页')+'后再扫码。</p>':'')+
    '<button class="btn ghost" id="btnCopy">复制邀请链接</button>'+
    '<div class="seat-list">'+seats+'</div>'+
    '<p style="font-size:11px;color:#a9d8c6">对家搭档：东-西、南-北 · 逆时针出牌</p>'+
    '<p style="font-size:11px;color:#a9d8c6">4 人满座后，其他同事扫码进入即可旁观牌局（看不到手牌）</p>'+
    (isHost?'<button class="btn" id="btnStart" '+(ready?'':'disabled')+'>'+(ready?'开始发牌':'等待 4 人入座')+'</button>'
           :'<button class="btn ghost" disabled>等待房主开始发牌…</button>')+
    '<button class="btn ghost" id="btnLeaveRoom">退出房间</button>'
  );
  $('btnCopy').onclick=()=>{
    if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(url).then(()=>toast('邀请链接已复制')).catch(()=>toast(url));
    else toast(url);
  };
  if(isHost)$('btnStart').onclick=()=>send({type:'start'});
  $('btnLeaveRoom').onclick=leaveRoom;
}
function renderInvite(){
  const code=state.code,url=inviteBase()+'/?room='+code;
  const qr=qrcode(0,'M');qr.addData(url);qr.make();
  showPanel('<h2>邀请观战</h2><p>把二维码给同事扫码，房间满 4 人后自动进入观众席</p>'+
    '<div class="room-code">'+code+'</div>'+
    '<div class="qr-wrap" id="qrBox">'+qr.createSvgTag({cellSize:4,margin:2})+'</div>'+
    '<p style="font-size:11px;color:#a9d8c6">观众可看牌桌、出牌与结算，看不到任何人的手牌，也不能出牌</p>'+
    (state.spectators?'<p style="font-size:12px;color:#ffe6a8">当前 '+state.spectators+' 人观战</p>':'')+
    '<button class="btn ghost" id="btnCloseInvite">返回牌桌</button>');
  $('btnCloseInvite').onclick=()=>{showInvite=false;renderOverlay();};
}
function renderTribute(){
  const tc=state.tributeCurrent;
  if(!tc){hidePanel();return;}
  if(isSpec()){
    showPanel('<h2>👀 进贡 / 还贡中</h2>'+
      '<p>'+esc(state.players[tc.from].name)+' → '+esc(state.players[tc.to].name)+'</p>'+
      '<p style="font-size:12px;color:#a9d8c6">观众席不可查看手牌，请稍候…</p>');
    return;
  }
  const fromMe=selfSeat===tc.from,toMe=selfSeat===tc.to;
  let html='<h2>'+(tc.step==='tribute'?'进贡':'还贡')+'</h2>'+
    '<p>'+esc(state.players[tc.from].name)+' → '+esc(state.players[tc.to].name)+'</p>';
  if(tc.step==='tribute'){
    if(fromMe){
      const card=GE.tributeCard(state.hand,state.levelRank);
      html+='<p>请向 '+esc(state.players[tc.to].name)+' 进贡最大的一张牌（红心级牌除外）</p>'+
        '<div class="center-play">'+cardHtml(card,'mid-card')+'</div>'+
        '<button class="btn" id="btnTribute">确认进贡</button>';
    }else html+='<p>等待 '+esc(state.players[tc.from].name)+' 进贡…</p>';
  }else{
    if(toMe){
      const opts=GE.returnOptions(state.hand,state.levelRank);
      if(!returnPick||!opts.some(c=>c.id===returnPick))returnPick=opts[0].id;
      html+='<p>请选择一张牌还给 '+esc(state.players[tc.from].name)+'（不超过10，无则还最小牌）</p>'+
        '<div class="center-play" id="returnCards">'+opts.map(c=>cardHtml(c,'mid-card'+(returnPick===c.id?' sel':''))).join('')+'</div>'+
        '<button class="btn" id="btnReturn">确认还牌</button>';
    }else html+='<p>等待 '+esc(state.players[tc.to].name)+' 还牌…</p>';
  }
  showPanel(html);
  if(tc.step==='tribute'&&fromMe){
    $('btnTribute').onclick=()=>{send({type:'tribute',room:state.code,cardId:GE.tributeCard(state.hand,state.levelRank).id});};
  }
  if(tc.step==='return'&&toMe){
    $('returnCards').querySelectorAll('.card').forEach(el=>el.onclick=()=>{
      returnPick=el.dataset.id;
      $('returnCards').querySelectorAll('.card').forEach(x=>x.classList.toggle('sel',x.dataset.id===returnPick));
    });
    $('btnReturn').onclick=()=>{if(returnPick)send({type:'return',room:state.code,cardId:returnPick});};
  }
}
function renderDealOver(){
  const r=state.dealResult;if(!r)return;
  const spec=isSpec();
  const order=r.finishOrder.map((s,i)=>'<div class="result-row"><span>'+['','上游','二游','三游','下游'][i]+'</span><b>'+esc(state.players[s].name)+'</b></div>').join('');
  showPanel('<h2>'+(spec?'本副结束':(r.winSide===selfSeat%2?'本方获胜':'对方获胜'))+'</h2>'+
    '<p>'+(r.doubleDown?'双上/双下 · ':'')+'升级 '+(spec?(r.winSide===0?'东西方':'南北方')+' ':'')+'升 '+r.upgrade+' 级 → '+GE.RANK_LABEL[r.nextLevel]+'</p>'+
    order+(spec?'<p style="font-size:12px;color:#a9d8c6">等待选手开始下一副…</p>':'<button class="btn" id="btnNext">下一副</button>'));
  if(!spec)$('btnNext').onclick=()=>send({type:'nextDeal',room:state.code});
}
function renderMatchOver(){
  const r=state.dealResult,spec=isSpec();
  const title=spec?'比赛结束':(r&&r.winSide===selfSeat%2?'恭喜过A获胜！':'对方过A，本轮结束');
  const lv=spec?('最终级数：东西打 '+GE.RANK_LABEL[state.level[0]]+' · 南北打 '+GE.RANK_LABEL[state.level[1]])
    :('最终级数：我方 '+GE.RANK_LABEL[state.level[selfSeat%2]]+' · 对方 '+GE.RANK_LABEL[state.level[1-selfSeat%2]]);
  showPanel('<div style="font-size:44px">🏆</div><h2>'+title+'</h2>'+
    '<p>'+lv+'</p>'+
    (spec?'<p style="font-size:12px;color:#a9d8c6">等待房主重新开局…</p>'
         :(selfSeat===0?'<button class="btn" id="btnRestart">重新开局（从2打起）</button>':'<p>等待房主重新开局…</p>'))+
    '<button class="btn ghost" id="btnLeaveEnd">退出房间</button>');
  if(!spec&&selfSeat===0)$('btnRestart').onclick=()=>send({type:'start',room:state.code});
  $('btnLeaveEnd').onclick=leaveRoom;
}
function renderOverlay(){
  if(!state){renderLobby();return;}
  if(showInvite){renderInvite();return;}
  if(state.phase==='waiting'){renderRoom();return;}
  if(state.phase==='tribute'){renderTribute();return;}
  if(state.phase==='dealOver'){renderDealOver();return;}
  if(state.phase==='matchOver'){renderMatchOver();return;}
  hidePanel();
}
function render(){
  renderTable();
  renderOverlay();
}
function leaveRoom(){
  try{localStorage.removeItem('guandan_session');}catch(e){}
  showInvite=false;
  if(ws)ws.close();ws=null;state=null;selfSeat=null;myToken=null;
  $('table').classList.add('hidden');$('topbar').classList.add('hidden');
  renderLobby();
}

/* ---------- 事件绑定 ---------- */
$('hand').addEventListener('click',e=>{
  const el=e.target.closest('.card');if(!el||!state||state.phase!=='playing')return;
  const id=el.dataset.id;
  if(selected.has(id)){selected.delete(id);el.classList.remove('sel');}
  else{selected.add(id);el.classList.add('sel');}
  optionIndex=0;updateTypeHint();
  $('btnPlay').disabled=state.currentTurn!==selfSeat||selected.size===0;
});
$('btnPlay').onclick=()=>{
  if(!selected.size)return;
  send({type:'play',room:state.code,cards:[...selected],optionIndex});
  selected.clear();
};
$('btnPass').onclick=()=>{send({type:'pass',room:state.code});selected.clear();};
$('btnClear').onclick=()=>{selected.clear();optionIndex=0;renderTable();};
$('btnSort').onclick=()=>{sortMode=1-sortMode;renderTable();};
$('btnHint').onclick=()=>{
  if(!state)return;
  const sug=GE.suggestPlay(state.hand,state.levelRank,state.trick?state.trick.interp:null);
  if(!sug){toast('当前没有能压过的牌，建议过牌');return;}
  selected=new Set(sug.map(c=>c.id));optionIndex=0;renderTable();
  toast('已为你选好一手牌，点「出牌」即可');
};
$('btnInvite').onclick=()=>{
  if(!state)return;
  showInvite=true;renderInvite();
};
$('btnRules').onclick=()=>{
  showPanel('<h2>标准掼蛋规则</h2><div class="rules-box" style="text-align:left">'+
    '<b>牌张与座次</b>：两副牌108张，每人27张；对家互为搭档，逆时针抓牌出牌。<br>'+
    '<b>牌点</b>：大王＞小王＞级牌＞A＞K＞Q＞J＞10＞…＞2；顺子/连对/钢板中A可作1。<br>'+
    '<b>逢人配</b>：两张红心级牌可替代除大小王外的任意牌，取大优先。<br>'+
    '<b>十大牌型</b>：单张、对子、三同张、三带对、顺子(5张)、三连对(6张)、钢板(6张)、炸弹(4张+)、同花顺、四大天王。<br>'+
    '<b>大小</b>：四大天王＞6张及以上炸弹＞同花顺＞5张炸弹＞4张炸弹＞七种普通牌型；普通牌型须同型同张数压制。<br>'+
    '<b>进贡还贡</b>：第二副起下游进贡最大牌(红心级牌除外)，上游还≤10的牌；抓双大王可抗贡。<br>'+
    '<b>升级</b>：双上升3级，带三游升2级，带末游升1级；A必打，上游搭档非下游即过A。<br>'+
    '<b>接风与报牌</b>：上游/二游出完且无人压时由对家接风；剩牌≤10张自动报牌。</div>'+
    '<button class="btn ghost" id="btnCloseRules">返回牌桌</button>');
  $('btnCloseRules').onclick=()=>renderOverlay();
};
$('btnQuit').onclick=()=>{if(confirm(isSpec()?'确定退出观战吗？':'确定退出当前房间吗？'))leaveRoom();};

/* ---------- 启动：扫码链接自动入房 ---------- */
(async function init(){
  try{const r=await fetch('/info');const j=await r.json();lanBase=j.lanBase;}catch(e){}
  const params=new URLSearchParams(location.search);
  const roomParam=params.get('room');
  const sess=loadSession();
  if(roomParam&&sess&&sess.room===roomParam&&sess.token){
    myName=sess.name||'牌友';
    try{
      await connect();
      send({type:'join',room:roomParam,name:myName,token:sess.token,spectate:!!sess.spectator});
      toast(sess.spectator?'正在回到观众席…':'正在回到原座位…');
    }catch(e){renderLobby();}
  }else{
    if(roomParam&&sess)myName=sess.name||'';
    renderLobby();
  }
})();
