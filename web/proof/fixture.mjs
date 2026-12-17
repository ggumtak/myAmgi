// The real built app and its card frame, with an in-memory loopback host.
// No account, database, media, or native preference bridge is used here.
import root from '../src/anki/generated/anki-json.js';

const type = name => root.lookupType('anki.'+name);
const encode = (name,data) => type(name).encode(data).finish();
const decode = (name,data) => type(name).decode(data);

export function fixture(flavor='pro', initial={}) {
  let index=1;
  const errors=[], log=[], profiles=[];
  let skew=0, recent, fixed, last=Date.now();
  const now=()=>(fixed??Date.now())+skew;
  let total=Number(initial['room.ledger']?.at??0)||initial['room.wallet']?.at||0, fault='', staleRead=false;
  let days=1;
  const prefs={
    'theme':'light', 'sync.auto':false, 'study.keepScreenOn':false, 'study.haptics':false, 'study.soundEffects':false,...structuredClone(initial),
  };
  const hosts={
    info:{appVersion:'test',build:100,flavor,platform:'desktop',profileProtocol:2,eink:false,device:'test'},
    'sync.status':{running:false,loggedIn:false},
    'collection.status':{open:true,size:100000},
  };
  const card = id=>({
    card:{ id,noteId:id,deckId:1,queue:2,type:2,templateIdx:0,interval:1,due:1 },
    states:Object.fromEntries(['current','again','hard','good','easy'].map((key,i)=>[
      key,{normal:{review:{scheduledDays:i+1,elapsedDays:1,easeFactor:2.5}}},
    ])),
    queue:2,
  });
  function rpc(name,body) {
    switch (name) {
      case 'graphs': {
        const count=total;
        return encode('stats.GraphsResponse',{
          buttons:{allTime:{learning:[0,0,0,0],young:[0,0,count,0],mature:[0,0,0,0]}},
          reviews:{count:Object.fromEntries(Array.from({length:days},(_,i)=>[-i,{young:i===0?count:0}]))},
          rolloverHour:4, today:{answerCount:count},cardCounts:{includingInactive:{mature:1000}},
        });
      }
      case 'deckTree':return encode('decks.DeckTreeNode',{name:'',children:[{name:'연습',deckId:1,reviewCount:100}]});
      case 'getQueuedCards': {
        const n=decode('scheduler.GetQueuedCardsRequest',body).fetchLimit;
        return encode('scheduler.QueuedCards',{
          cards:Array.from({length:Math.max(1,Math.min(n,5))},(_,i)=>card(index+i)),reviewCount:1000-index,
        });
      }
      case 'answerCard': {
        const input=decode('scheduler.CardAnswer',body);
        if (Number(input.cardId)!==index) throw new Error('Mismatched reviewer transition');
        index++; total++; last=now();
        return encode('collection.OpChanges',{card:true});
      }
      case 'renderExistingCard': {
        const id=Number(decode('card_rendering.RenderExistingCardRequest',body).cardId);
        return encode('card_rendering.RenderCardResponse',{
          questionNodes:[{text:'<div data-front="'+id+'">문제 '+id+'</div>'}],
          answerNodes:[{text:'<div data-back="'+id+'">해답 '+id+'</div>'}],
          css:'.card { text-align: center }',
        });
      }
      case 'getDeck':return encode('decks.Deck',{id:1,name:'연습',normal:{configId:1},common:{}});
      case 'getDeckConfigsForUpdate':return encode('deck_config.DeckConfigsForUpdate',{currentDeck:{configId:1}});
      case 'getNote':return encode('notes.Note',{
        id:decode('notes.NoteId',body).nid, notetypeId:1, fields:['문제','해답'], tags:[],
      });
      case 'describeNextStates':return encode('generic.StringList',{vals:['1분','5분','1일','3일']});
      case 'getSchedulingStates':return encode('scheduler.SchedulingStates',card(index).states);
      default:return Buffer.alloc(0);
    }
  }
  async function handle(request,response,path) {
    if (!path.startsWith('_anki/') && !path.startsWith('api/host/')) return false;
    const parts=[];
    for await (const chunk of request) parts.push(chunk);
    const body=Buffer.concat(parts);
    const name=path.split('/').at(-1);
    log.push(name);
    let data, content;
    if (path.endsWith('.css') || path.endsWith('.js')) {
      // Use card-frame.html's built-in plain HTML renderer on this host.
      data='';
      content=path.endsWith('.css')?'text/css':'text/javascript';
    } else if (name==='events') {
      response.writeHead(204);
      response.end();
      return true;
    } else if (path.startsWith('_anki/')) {
      content='application/binary';
      try { data=rpc(name,body); }
      catch(error) { errors.push(error.message); response.writeHead(500); response.end(); return true; }
    } else {
      if ((staleRead || fault==='read') && (name==='prefs.get'||name==='profile.snapshot')) {
        staleRead=false; fault='';
        response.writeHead(503,{'content-type':'application/json'});
        response.end('{}');
        return true;
      }
      if (name==='profile.snapshot') {
        hosts[name]={epoch:'a'.repeat(32),generation:prefs['room.history']?.token??null,prefs,
          stamp:['b'.repeat(32),'c'.repeat(32),String(now()),String(now())],
          activity:{count:total,latest:last,recent:recent??total}};
      }
      if (name==='prefs.set'||name==='profile.commit') {
        const req=JSON.parse(body), patch=name==='prefs.set'?req:req.patch;
        if(name==='profile.commit' && (flavor==='comet'||req.epoch!=='a'.repeat(32)||
          req.rev!==(prefs['room.ledger']?.rev??'0')||req.generation!==(prefs['room.history']?.token??null))){
          response.writeHead(409,{'content-type':'application/json'});response.end('{}');return true;
        }
        if (fault==='before'||fault==='offline') {
          fault=fault==='offline'?'before':''; response.writeHead(503,{'content-type':'application/json'}); response.end('{}');return true;
        }
        if(req.reconcile)delete prefs['room.history'];
        for (const [key,value] of Object.entries(patch)) {
          if (value===null) delete prefs[key];
          else prefs[key]=value;
        }
        profiles.push(structuredClone(prefs));
        if (fault==='after' || fault==='both') {
          staleRead=fault==='both'; fault='';
          response.writeHead(200,{'content-type':'application/json','content-length':'1024','connection':'close'});
          response.end('{');
          return true;
        }
      }
      data=JSON.stringify(name.startsWith('prefs.')||name==='profile.commit' ? prefs : hosts[name] || {});
      content='application/json';
    }
    response.writeHead(200,{'content-type':content,'cache-control':'no-store'});
    response.end(data);
    return true;
  }
  return {handle,errors,answers:()=>index-1,log,prefs,profiles,
    freeze:()=>{fixed??=Date.now();},elapse:ms=>{skew+=ms;},recent:n=>{recent=n;},hosts,
    fail:kind=>{fault=kind;}, reviews:n=>{total=n;}, days:n=>{days=n;} };
}
