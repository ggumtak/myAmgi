// The real built app and its card frame, with an in-memory loopback host.
// No account, database, media, or native preference bridge is used here.
import root from '../src/anki/generated/anki-json.js';

const type = name => root.lookupType('anki.'+name);
const encode = (name,data) => type(name).encode(data).finish();
const decode = (name,data) => type(name).decode(data);

export function fixture(flavor='pro') {
  let index=1;
  const errors=[];
  const prefs={
    'theme':'light', 'sync.auto':false, 'study.haptics':false, 'study.soundEffects':false,
  };
  const hosts={
    info:{appVersion:'test',build:100,flavor,platform:'desktop',eink:false,device:'test'},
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
      case 'getQueuedCards': {
        const n=decode('scheduler.GetQueuedCardsRequest',body).fetchLimit;
        return encode('scheduler.QueuedCards',{
          cards:Array.from({length:Math.max(1,Math.min(n,5))},(_,i)=>card(index+i)),reviewCount:1000-index,
        });
      }
      case 'answerCard': {
        const input=decode('scheduler.CardAnswer',body);
        if (Number(input.cardId)!==index) throw new Error('Mismatched reviewer transition');
        index++;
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
      if (name==='prefs.set') Object.assign(prefs,JSON.parse(body));
      data=JSON.stringify(name.startsWith('prefs.') ? prefs : hosts[name] || {});
      content='application/json';
    }
    response.writeHead(200,{'content-type':content,'cache-control':'no-store'});
    response.end(data);
    return true;
  }
  return {handle,errors,answers:()=>index-1};
}
