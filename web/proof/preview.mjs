import { buildProof } from './build.mjs';
import { serve } from './server.mjs';

await buildProof();
const server=await serve();
console.log('창가 책방  '+server.origin+'/proof.html');
console.log('그림 화면  '+server.origin+'/proof.html?flat');
console.log('Ctrl+C로 종료합니다.');
process.once('SIGINT',server.close);
process.once('SIGTERM',server.close);
