import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fixture } from './fixture.mjs';
import { serve } from './server.mjs';
import { out } from './build.mjs';

const name=process.argv[2];
const profile=name?JSON.parse(await readFile(resolve(out,'examples.json')))[name]:{};
if (!profile) throw new Error('합성 기록을 확인해 주세요.');
const server=await serve(fixture('pro',profile));
console.log('창가 책방  '+server.origin+'/ui/#/animals');
console.log('Ctrl+C로 종료합니다.');
process.once('SIGINT',server.close);
process.once('SIGTERM',server.close);
