'use strict';
/**
 * 竞技掼蛋规则引擎（依据国家体育总局棋牌运动管理中心审定《竞技掼蛋竞赛规则（试行）》2022）
 * 纯逻辑，无 I/O，便于服务端与单元测试共用。
 */
const SUITS = ['S', 'H', 'D', 'C'];
const RANK_LABEL = { 2:'2',3:'3',4:'4',5:'5',6:'6',7:'7',8:'8',9:'9',10:'10',11:'J',12:'Q',13:'K',14:'A',15:'大王' };
const LEVELS = [2,3,4,5,6,7,8,9,10,11,12,13,14];
const NORMAL_TYPES = ['single','pair','triple','triplePair','triplePairRun','steelPlate','straight'];
const TYPE_NAME = {
  single:'单张', pair:'对子', triple:'三同张', tripleWithPair:'三带对',
  straight:'顺子', triplePairRun:'三连对', steelPlate:'钢板',
  bomb:'炸弹', straightFlush:'同花顺', fourJokers:'四大天王'
};

function createDeck(){
  const deck=[];
  for(let d=0;d<2;d++){
    for(const s of SUITS)for(let r=2;r<=14;r++)deck.push({id:s+r+'_'+d,suit:s,rank:r,deck:d});
    deck.push({id:'J14_'+d,suit:'J',rank:14,deck:d});
    deck.push({id:'J15_'+d,suit:'J',rank:15,deck:d});
  }
  return deck;
}
function isWild(c,level){return c.suit==='H'&&c.rank===level;}
function isJoker(c){return c.suit==='J';}
function cmpRank(c,level){
  if(c.rank===15)return 17;
  if(c.suit==='J')return 16; // 小王
  if(c.rank===level)return 15;
  return c.rank;
}
function sortHand(cards,level){
  return cards.slice().sort((a,b)=>cmpRank(b,level)-cmpRank(a,level)||a.suit.localeCompare(b.suit)||a.id.localeCompare(b.id));
}
/** 连续牌点检测；A 可作 1（A2345 最小），返回最大牌点（A2345 记为 5，10JQKA 记为 14） */
function consecutiveTop(ranks){
  const sorted=ranks.slice().sort((a,b)=>a-b);
  const variants=sorted.includes(14)?[sorted,sorted.map(r=>r===14?1:r).sort((a,b)=>a-b)]:[sorted];
  for(const v of variants){
    let ok=true;
    for(let i=1;i<v.length;i++)if(v[i]!==v[i-1]+1){ok=false;break;}
    if(ok)return v[v.length-1];
  }
  return null;
}
function groupByRank(cards){
  const m=new Map();
  for(const c of cards){if(!m.has(c.rank))m.set(c.rank,[]);m.get(c.rank).push(c);}
  return m;
}
/** 对一手具体牌（无百搭）列出全部合法解释 */
function classifyConcrete(cards,level){
  const out=[];const n=cards.length;
  const dup=new Map();
  for(const c of cards){const k=c.suit+c.rank;dup.set(k,(dup.get(k)||0)+1);}
  for(const v of dup.values())if(v>2)return out; // 同一张具体牌最多两副共2张
  const jokers=cards.filter(isJoker);
  const add=(type,rank,len)=>out.push({type,rank,len,power:powerOf(type,len)});
  if(n===4&&jokers.length===4&&groupByRank(jokers).size===2){add('fourJokers',100,4);return out;}
  if(n===1){add('single',cmpRank(cards[0],level),1);return out;}
  if(n===2&&cards[0].rank===cards[1].rank){add('pair',cmpRank(cards[0],level),2);return out;}
  if(n===3&&jokers.length===0&&groupByRank(cards).size===1){add('triple',cmpRank(cards[0],level),3);return out;}
  if(n>=4&&jokers.length===0&&groupByRank(cards).size===1){add('bomb',cmpRank(cards[0],level),n);return out;}
  const groups=groupByRank(cards);
  if(n===5&&jokers.length===0){
    const sizes=[...groups.values()].map(g=>g.length).sort((a,b)=>a-b);
    if(sizes[0]===2&&sizes[1]===3){
      const tripleRank=[...groups.entries()].find(([,g])=>g.length===3)[0];
      add('tripleWithPair',cmpRank({rank:tripleRank,suit:'S'},level),5);
    }
    const top=consecutiveTop([...groups.keys()]);
    if(top!==null)add('straight',top,5);
    if(new Set(cards.map(c=>c.suit)).size===1&&top!==null)add('straightFlush',top,5);
    return out;
  }
  if(n===6&&jokers.length===0){
    const sizes=[...groups.values()].map(g=>g.length);
    if(sizes.length===3&&sizes.every(s=>s===2)){
      const top=consecutiveTop([...groups.keys()]);if(top!==null)add('triplePairRun',top,6);
    }
    if(sizes.length===2&&sizes.every(s=>s===3)){
      const top=consecutiveTop([...groups.keys()]);if(top!==null)add('steelPlate',top,6);
    }
    return out;
  }
  return out;
}
function powerOf(type,len){
  if(type==='fourJokers')return 1000;
  if(type==='bomb'){
    if(len>=6)return 100+(len-6)*20;
    if(len===5)return 80;
    return 70;
  }
  if(type==='straightFlush')return 90;
  return 10;
}
/** 列出选中牌（含红心级牌逢人配）的所有合法牌型解释 */
function interpret(cards,level){
  const wilds=cards.filter(c=>isWild(c,level));
  const others=cards.filter(c=>!isWild(c,level));
  // 为每个逢人配枚举：保持级牌本身 + 替代 2~A 任意花色（不含大小王）
  const options=[[null]];
  for(let r=2;r<=14;r++)for(const s of SUITS)options.push([r,s]);
  let candidates=[];
  if(wilds.length===0)candidates=[cards];
  else if(wilds.length===1){
    for(const o of options){
      const rep=o[0]===null?wilds[0]:{id:'W',suit:o[1],rank:o[0],deck:0};
      candidates.push(others.concat([rep]));
    }
  }else{
    for(const o1 of options)for(const o2 of options){
      const w1=o1[0]===null?wilds[0]:{id:'W1',suit:o1[1],rank:o1[0],deck:0};
      const w2=o2[0]===null?wilds[1]:{id:'W2',suit:o2[1],rank:o2[0],deck:0};
      candidates.push(others.concat([w1,w2]));
    }
  }
  const seen=new Set(),result=[];
  for(const cand of candidates){
    for(const it of classifyConcrete(cand,level)){
      const key=it.type+'|'+it.rank+'|'+it.len;
      if(!seen.has(key)){seen.add(key);result.push(it);}
    }
  }
  result.sort((a,b)=>b.power-a.power||b.rank-a.rank);
  return result;
}
function beats(cand,target){
  if(!cand||!target)return false;
  if(cand.power!==target.power)return cand.power>target.power;
  if(cand.power===1000)return false; // 四大天王最大
  if(cand.power===10&&cand.type!==target.type)return false; // 七种普通牌型必须同型同张数
  return cand.rank>target.rank;
}
/** 领出时取大优先；跟牌时选最小的可压制解释 */
function chooseInterpretation(interps,target){
  if(!interps||!interps.length)return null;
  if(!target)return interps[0];
  const winners=interps.filter(i=>beats(i,target)).sort((a,b)=>a.power-b.power||a.rank-b.rank);
  return winners[0]||null;
}
/** 进贡：除红心级牌外牌点最大的一张 */
function tributeCard(hand,level){
  const pool=hand.filter(c=>!isWild(c,level));
  if(!pool.length)return hand[0];
  return pool.slice().sort((a,b)=>cmpRank(b,level)-cmpRank(a,level))[0];
}
/** 还贡：牌点不超过10（自然点数）的一张；没有则还最小牌 */
function returnOptions(hand,level){
  const low=hand.filter(c=>!isJoker(c)&&c.rank<=10);
  return low.length?sortHand(low,level):[sortHand(hand,level)[hand.length-1]];
}
/** 抗贡：本方两人合计抓到两张大王 */
function canResistTribute(hand1,hand2){
  return (hand1||[]).concat(hand2||[]).filter(c=>c.rank===15&&c.suit==='J').length>=2;
}
/** 从手牌中贪心寻找一手可出的牌（用于手机端「提示」按钮） */
function suggestPlay(hand,level,target){
  const cards=sortHand(hand,level);
  const byRank=new Map();
  for(const c of cards){if(!byRank.has(c.rank))byRank.set(c.rank,[]);byRank.get(c.rank).push(c);}
  const wilds=cards.filter(c=>isWild(c,level));
  const naturalRanks=[...byRank.keys()].filter(r=>r!==undefined).sort((a,b)=>a-b);
  const take=(rank,count)=>{
    const res=[];
    for(const c of (byRank.get(rank)||[])){if(res.length<count&&!isWild(c,level))res.push(c);}
    return res;
  };
  const withWild=(base,need)=>{
    const res=base.slice();
    let w=0;for(const c of wilds){if(res.length<need&&w<need-base.length){res.push(c);w++;}}
    return res.length===need?res:null;
  };
  const cands=[];
  // 任意单张（含王与逢人配）都是合法一手
  for(const c of cards)cands.push([c]);
  // 逢人配参与的对子/三同张/炸弹
  for(const r of naturalRanks){
    const g=(byRank.get(r)||[]).filter(c=>!isWild(c,level));
    if(g.length>=1&&wilds.length>=1)cands.push([g[0],wilds[0]]);
    if(g.length>=2&&wilds.length>=1)cands.push([g[0],g[1],wilds[0]]);
    if(g.length>=3&&wilds.length>=1)cands.push([g[0],g[1],g[2],wilds[0]]);
  }
  // 单张 / 对子 / 三张 / 炸弹
  for(const r of naturalRanks){
    const g=byRank.get(r).filter(c=>!isWild(c,level));
    if(g.length>=1)cands.push(g.slice(0,1));
    if(g.length>=2)cands.push(g.slice(0,2));
    if(g.length>=3)cands.push(g.slice(0,3));
    if(g.length>=4)cands.push(g.slice(0,Math.min(g.length+wilds.length,10)));
  }
  // 三带对、顺子、三连对、钢板、同花顺
  for(const r of naturalRanks){
    const trip=take(r,3);
    if(trip.length===3){
      for(const pr of naturalRanks){
        const pair=take(pr,2);
        if(pair.length===2&&pr!==r)cands.push(trip.concat(pair));
      }
      if(naturalRanks.includes(r+1)&&take(r+1,3).length===3)cands.push(trip.concat(take(r+1,3)));
    }
    if(take(r,2).length===2&&naturalRanks.includes(r+1)&&take(r+1,2).length===2&&naturalRanks.includes(r+2)&&take(r+2,2).length===2)
      cands.push(take(r,2).concat(take(r+1,2),take(r+2,2)));
  }
  const seqRanks=[1,2,3,4,5,6,7,8,9,10,11,12,13,14];
  for(let i=0;i<=seqRanks.length-5;i++){
    const run=seqRanks.slice(i,i+5);
    const rs=run.map(x=>x===1?14:x);
    const flat=[];
    for(const r of rs){const c=take(r,1);if(!c.length)break;flat.push(c[0]);}
    if(flat.length===5)cands.push(flat);
    // 同花顺
    for(const s of SUITS){
      const sf=[];for(const r of rs){const c=(byRank.get(r)||[]).find(x=>x.suit===s&&!isWild(x,level));if(!c)break;sf.push(c);}
      if(sf.length===5)cands.push(sf);
    }
  }
  // 用百搭补齐的顺子 / 三带对 / 炸弹等候选
  for(let i=0;i<=seqRanks.length-5;i++){
    const rs=seqRanks.slice(i,i+5).map(x=>x===1?14:x);
    const flat=[],miss=[];
    for(const r of rs){const c=take(r,1);if(c.length)flat.push(c[0]);else miss.push(r);}
    if(miss.length<=wilds.length&&miss.length>0)cands.push(flat.concat(wilds.slice(0,miss.length)));
  }
  for(const r of naturalRanks){
    const g=(byRank.get(r)||[]).filter(c=>!isWild(c,level));
    if(g.length>=3&&wilds.length>=2){const pr=[];for(const rr of naturalRanks)if(rr!==r&&take(rr,2).length===2){pr.push(...take(rr,2));break;}
      if(pr.length===2)cands.push(g.slice(0,3).concat(wilds.slice(0,2)));}
    if(g.length>=2&&wilds.length>=2)cands.push(g.slice(0,2).concat(wilds.slice(0,2))); // 逢人配组炸弹
  }
  let best=null,bestScore=null;
  for(const cs of cands){
    const it=chooseInterpretation(interpret(cs,level),target);
    if(!it)continue;
    // 优先出最小的能压制的牌；领出时优先普通牌型中牌点小的
    const score=it.power*100+it.rank;
    if(bestScore===null||score<bestScore){bestScore=score;best=cs;}
  }
  return best||(target?null:[cards[cards.length-1]]);
}
/** 判定升级与过A */
function settleDeal(finishOrder,levels,currentLevel){
  const upstream=finishOrder[0];
  const winSide=upstream%2;
  const partner=(upstream+2)%4;
  const partnerPlace=finishOrder.indexOf(partner)+1; // 2/3/4 游
  const upgrade=partnerPlace===2?3:partnerPlace===3?2:1;
  const doubleDown=finishOrder[2]%2!==winSide&&finishOrder[3]%2!==winSide;
  const passedA=levels[winSide]===14&&partnerPlace!==4;
  const nextLevel=levels[winSide]===14?14:Math.min(14,levels[winSide]+upgrade);
  return {
    upstream,winSide,partnerPlace,upgrade,doubleDown,passedA,
    nextLevel,finishOrder,
    lastDeal:{upstream,downstream:finishOrder[3],doubleDown,winSide}
  };
}

const API={
  SUITS,RANK_LABEL,LEVELS,NORMAL_TYPES,TYPE_NAME,
  createDeck,isWild,isJoker,cmpRank,sortHand,consecutiveTop,
  classifyConcrete,interpret,beats,chooseInterpretation,powerOf,
  tributeCard,returnOptions,canResistTribute,suggestPlay,settleDeal
};
if(typeof module!=='undefined'&&module.exports)module.exports=API;
if(typeof window!=='undefined')window.GuandanEngine=API;
