import { goal, offer as improvement, pinOf, purchase } from '../offers';
import { encode } from '../ledger';
import type { HostPrefs } from '../../host';
import type { createStudyGame } from '../../components/study/studyGame';
import { items, offered, quote, type Offer } from './inventory';
import { readWorld, roomPatch } from './records';
import type { Route } from './delivery';
import type { Room, Scene, World } from './state';

export type Command =
  | { kind:'buy'; offer:Offer }
  | { kind:'room'; room:Room }
  | { kind:'route'; draft:Route }
  | { kind:'favorite'; scene:Scene };

export function transaction(prefs: HostPrefs, version: string, command: Command) {
  const world = readWorld(prefs);
  if (!world || world.version!==version) return null;
  let patch: HostPrefs;
  if (command.kind==='buy') {
    const { offer } = command;
    if (!offered(world.pages,world.owned).includes(offer.id)) return null;
    const current = quote(offer.id,world.owned,offer.to>offer.from+1);
    const mill = world.record.mill;
    const next = improvement(mill, 'P', items.indexOf(offer.id), BigInt(offer.to));
    if (!mill.rev || !current || current.from!==offer.from || current.to!==offer.to
        || current.price!==offer.price || !next || !purchase(mill, next)) return null;
    // A purchase here can fulfill the pinned goal just like a purchase on the main screen.
    mill.pin ??= pinOf(goal(mill));
    patch = { 'room.ledger': encode(mill), 'room.owned': mill.owned };
  } else {
    if (command.kind==='favorite') {
      const { scene } = command;
      if (items.some(id=>scene.owned[id]!==world.owned[id])) return null;
      patch = roomPatch(prefs,{ ...world, favorite:scene });
    } else if (command.kind==='room') {
      patch = roomPatch(prefs,{ ...world,room:command.room });
    } else patch = roomPatch(prefs,{ ...world,draft:command.draft });
  }
  const result = readWorld({ ...prefs,...patch });
  return result ? { patch,result } : null;
}

export function execute(game: Pick<ReturnType<typeof createStudyGame>,'mutate'>, world: World, command: Command) {
  const key = command.kind==='buy' ? command.kind+'-'+command.offer.id : command.kind;
  return game.mutate(key,prefs=>transaction(prefs,world.version,command));
}
