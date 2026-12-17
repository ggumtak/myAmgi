import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { delimiter, resolve } from 'node:path';
import { web, out } from './build.mjs';

const java = process.env.JAVA_HOME ? resolve(process.env.JAVA_HOME,'bin/java') : 'java';
const cache = resolve(process.env.GRADLE_USER_HOME ?? resolve(homedir(),'.gradle'),'caches/modules-2/files-2.1');
function jar(group,name,version) {
  const dir = resolve(cache,group,name,version);
  const file = readdirSync(dir).map(hash=>resolve(dir,hash,name+'-'+version+'.jar')).find(p=>existsSync(p));
  if (!file) throw Error(name+' 라이브러리를 찾지 못했어요.');
  return file;
}
const compiler = ['stdlib','compiler-embeddable','build-tools-api','script-runtime','daemon-embeddable']
  .map(n=>jar('org.jetbrains.kotlin','kotlin-'+n,'2.4.20')).concat(
    jar('org.jetbrains.kotlin','kotlin-reflect','1.6.10'),
    jar('org.jetbrains.kotlinx','kotlinx-coroutines-core-jvm','1.8.0'),
    jar('org.jetbrains','annotations','13.0'));
const cp = [compiler[0],...['json','core'].map(n=>jar('org.jetbrains.kotlinx','kotlinx-serialization-'+n+'-jvm','1.12.0'))];
const host = resolve(web,'../core/src/main/kotlin/com/ggumtak/myamgi/host');
const dest = resolve(out,'transfer.jar');
execFileSync(java,['-Dfile.encoding=UTF-8','-Dstdout.encoding=UTF-8','-Dstderr.encoding=UTF-8','-cp',compiler.join(delimiter),'org.jetbrains.kotlin.cli.jvm.K2JVMCompiler',
  '-no-stdlib','-no-reflect','-cp',cp.join(delimiter),'-d',dest,resolve(host,'HostError.kt'),
  resolve(host,'ProfileLedger.kt'),resolve(host,'JsonUtil.kt'),resolve(host,'TransferPreferences.kt'),resolve(web,'proof/TransferRoundTrip.kt')],{stdio:'inherit'});
execFileSync(java,['-Dfile.encoding=UTF-8','-Dstdout.encoding=UTF-8','-Dstderr.encoding=UTF-8','-cp',[...cp,dest].join(delimiter),
  'com.ggumtak.myamgi.host.TransferRoundTripKt', process.env.UI_PROOF_PROFILES || resolve(out,'profiles.json')],{stdio:'inherit'});
