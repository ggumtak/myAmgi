/*
 * One particle taken out of an example sentence of the deck. It is asked only in front of a word that
 * settles it, and a wrong choice is offered only where it cannot stand. は and も fit almost anywhere,
 * and へ stands for many に, so they are never offered.
 */
export type Particle = 'を' | 'に' | 'が' | 'で' | 'と';
export const particles: Particle[] = ['を', 'に', 'が', 'で', 'と'];

export interface Piece { text: string; ruby?: string }
export interface Sentence { pieces: Piece[]; meaning: string; audio?: string; /** Where a piece of the text is a particle by itself. */ alone: Set<number> }

const plain = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ')
  .replace(/&#(?:x([0-9a-f]{1,4})|(\d{1,5}));/gi, (_, hex, decimal) => String.fromCodePoint(hex ? parseInt(hex, 16) : Number(decimal))).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

/** The sentences of a note. The copy with the pitch marks says how every piece is read: a particle は is わ. */
export function sentences(html: string): Sentence[] {
  return html.split('audio-scope').slice(1).flatMap(part => {
    const text = /class="_j4g[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(part)?.[1];
    const meaning = /class="_j4h[^"]*"[^>]*>([\s\S]*?)<\/div>/.exec(part)?.[1];
    if (!text || !meaning || unfit.test(meaning)) return [];
    const pieces: Piece[] = [];
    for (const m of text.matchAll(/<ruby>\s*<rb>([\s\S]*?)<\/rb>\s*<rt>([\s\S]*?)<\/rt>\s*<\/ruby>|([^<]+)|<[^>]*>/g)) {
      if (m[1]) pieces.push({ text: plain(m[1]), ruby: plain(m[2]) });
      else if (m[3]) pieces.push({ text: plain(m[3]) });
    }
    const alone = new Set<number>();
    let at = 0;
    for (const m of part.matchAll(/<span class="_jbh[^"]*" j0="([^"]*)" j1="[^"]*">([\s\S]*?)<\/span>/g)) {
      const written = plain(m[2].replace(/<rt>[\s\S]*?<\/rt>/g, ''));
      if ((particles as string[]).includes(written) && plain(m[1]) === `["${written}"]`) alone.add(at);
      at += written.length;
    }
    if (at !== pieces.reduce((n, p) => n + p.text.length, 0)) return [];
    const audio = /<audio[^>]*\ssrc="([^"]+)"/.exec(part)?.[1];
    return [{ pieces, meaning: plain(meaning).trim(), audio: audio && plain(audio), alone }];
  });
}

/** `after` has to follow at once. `before` has to stand in front. */
interface Rule { right: Particle; after: RegExp; before: RegExp; wrong: Particle[]; why: Reason }
const person = /(友達|友だち|先生|彼女?|母|父|親|兄|姉|弟|妹|家族|恋人|両親|子ども|子供|同僚|上司|部下|先輩|後輩|さん|客|社長|医者|仲間)$/;
// 家族で and 医者で are said as well.
const one = new RegExp(person.source.replace('家族|', '').replace('医者|', '').replace('|親|', '|(?<!肉)親|'));
// Some examples of a dictionary deck are not for a cheerful daily exercise.
const unfit = /음란|야한|섹스|강간|살인/;
const place = /(家|駅|学校|会社|公園|教室|部屋|図書館|病院|店|銀行|工場|大学|海|川|山|庭|町|村|市|国|外|(?<!日|年|晩)中|所|屋|館|園|場|室|日本|東京|ホテル|レストラン|スーパー|デパート|プール|カフェ|オフィス|ロビー)$/;
const destination = /(家|駅|学校|会社|公園|教室|部屋|図書館|病院|店|銀行|工場|大学|村|国|館|園|場|日本|東京|ホテル|レストラン|スーパー|デパート|プール|カフェ|オフィス)$/;
const ride = /(電車|車|船|飛行機|自転車|地下鉄|新幹線|バス|タクシー)$/;
const onto = /(車|船|飛行機|鉄|幹線|バス|タクシー|急行|特急|ボート|ヨット|馬|乗り物|バイク|エレベーター)$/;
const n = '[0-9０-９一二三四五六七八九十]+';
const clock = new RegExp(`(${n}時(半|${n}分)?|${n}月(${n}日)?|毎月${n}日|曜日)$`);
const noun = /[^の]$/;
const body = /(頭|歯|喉|のど|腹|おなか|足|目|胃|腰|手|耳|首|背中|肩|指|膝|顎|あご|胸|体)$/;

const rules: Rule[] = [
  { right: 'に', after: /^乗(?!り(越|換|遅|出|込|切|継|過))(?!れ[るたなま])[らりるれろっ]/, before: onto, wrong: ['を', 'で', 'が'], why: '乗る' },
  { right: 'に', after: /^住(?!み(着|替|込|やす|にく|心地|よ))[まみむめもん]/, before: /[^こ]$/, wrong: ['を', 'が'], why: '住む' },
  { right: 'に', after: /^会[わいうえおっ]/, before: one, wrong: ['を', 'で'], why: '会う' },
  { right: 'に', after: /^入(?!り(口|江|組|込|乱|浸))[らりるろっ]/, before: /(部屋|店|家|建物|教室|庭|山|川|大学|浴場|境内|喫茶)$/, wrong: ['が', 'で'], why: '入る' },
  { right: 'に', after: /^入れ[るたてまなよ]/, before: /(冷蔵庫|財布|箱|かばん|鞄|ポケット|封筒|籠|容器|アルバム|ロッカー|袋|引き出し|クーラー)$/, wrong: ['が', 'で'], why: '入れる' },
  { right: 'に', after: /^着[くいきけ]/, before: new RegExp(destination.source + '|空港$|港$|目的地$|ふもと$'), wrong: ['を', 'で', 'が'], why: '着く' },
  { right: 'に', after: /^座[らりるれろっ]/, before: /(席|椅子|いす|ソファー?|ベンチ|ここ|そこ|近く|隣|前|縁側)$/, wrong: ['を', 'が'], why: '座る' },
  { right: 'に', after: /^通[わいうえおっ]/, before: place, wrong: ['を', 'で'], why: '通う' },
  { right: 'に', after: /^(参加|出席)[しすさ]/, before: /(?<!的|無事|なし|人|者|員)$/, wrong: ['を', 'が'], why: '参加する' },
  { right: 'に', after: /^慣れ(?!てい|てな)[るたてまな]/, before: /(仕事|生活|学校|環境|寒さ|暑さ)$/, wrong: ['を', 'が'], why: '慣れる' },
  { right: 'に', after: /^似[てた]/, before: person, wrong: ['を', 'で'], why: '似る' },
  { right: 'に', after: /^(行(?!き(詰|渡|届|違|来|過))[かきくけこっ]|来[るまてた]|帰[らりるれろっ])/, before: destination, wrong: ['を', 'で', 'が'], why: '行く' },
  { right: 'に', after: /^(?!な[らりるっ]|変|決|セット|合わせ|当た)./, before: clock, wrong: ['を', 'と', 'が'], why: '時' },
  { right: 'が', after: /^(分か|わか)(る。|らない(。|ので|から)|らなく[てな]|りません|りま|った。|りやす|りにく)/, before: noun, wrong: ['を', 'に'], why: '分かる' },
  { right: 'が', after: /^(好き|嫌い|上手|下手|得意|苦手)(だ(?!と|って)|です|で[、はもし]|なので|じゃ)|^(欲し|ほし)い(です)?。/, before: /(?<!自由|司会|さん|人|彼|彼女|あなた|君|子|母|父|先生)$/, wrong: ['を', 'に', 'と'], why: '好き' },
  { right: 'が', after: /^必要(だ(?!と|って)|です(?!と)|でし|な(?![のい]))/, before: noun, wrong: ['を', 'と'], why: '必要だ' },
  { right: 'が', after: /^痛(い(?!と)|く|む|み)/, before: body, wrong: ['を', 'と'], why: '痛い' },
  { right: 'が', after: /^(見え[るたてなま]|見えにく|聞こえ)/, before: /(?<!の|^山|夕日|音声|光|明かり|中|客様|大きな.{1,3})$/, wrong: ['を', 'で'], why: '見える' },
  { right: 'が', after: /^足り/, before: noun, wrong: ['を', 'と'], why: '足りる' },
  { right: 'が', after: /^降[らりるっ]/, before: /(雨|雪)$/, wrong: ['を', 'で'], why: '降る' },
  { right: 'が', after: /^咲[かきくい]/, before: /(花|桜|バラ|梅)$/, wrong: ['を', 'で'], why: '降る' },
  { right: 'が', after: /^吹[かきくい]/, before: /風$/, wrong: ['を', 'で'], why: '降る' },
  { right: 'が', after: /^(鳴[らりるっ]|始ま[らりるっ]|止ま[らりるっ]|増え|減[らりるっ])/, before: /(?<!の|鳥|ピンポン)$/, wrong: ['を', 'と'], why: '始まる' },
  { right: 'が', after: /^起き[るたまて]/, before: /(事故|事件|問題|トラブル|地震|災害|奇跡|洪水|暴動|騒ぎ|騒動|爆発|惨事|飢饉|出来事|炎症|ブーム|何)$/, wrong: ['を', 'と'], why: '起きる' },
  { right: 'を', after: /^(食べ[るたてまな]|飲(?!み(物|水|会|屋))[まみむん]|買(?!い替)[わいうっ]|読[まみむん]|洗[わいうっ]|開け|閉め|覚え|忘れ|作[らりるっ]|着[るてたまな]|習[わいうっ]|借り|調べ|集め|始め|続け(?!て(?!い))|押[さしす]|切(?!り(替|分|出))[らりるっ])/, before: /(?<!の|人|相手|作者|保存食|惣菜|読み物|ダイエット|昼|朝|晩|夜|ご飯|夕飯|朝食|昼食|夕食|ランチ|おかず|デザート|贈り物|プレゼント|土産)$/, wrong: ['が', 'に'], why: '食べる' },
  { right: 'を', after: /^撮[らりるっ]/, before: /(写真|レントゲン)$/, wrong: ['が', 'と'], why: '食べる' },
  { right: 'を', after: /^待[たちつっ]/, before: /(結果|返事|発表|天命)$/, wrong: ['が', 'に'], why: '食べる' },
  { right: 'を', after: /^使[わいうっ]/, before: /(?<!の|機器|器具|電機|袋|容器|材料|教材|肥料|堆肥|農薬|技術|電子辞書|机|畑|マイク|ペン|テキスト|たとえ|統計|表現)$/, wrong: ['が', 'に'], why: '食べる' },
  { right: 'を', after: /^出(る|た|て(?!い?る)|ま)/, before: /(家|部屋|教室)$/, wrong: ['に', 'が'], why: '出る' },
  { right: 'を', after: /^降り/, before: /(電車|車|バス|タクシー|船|飛行機)$/, wrong: ['に', 'が'], why: '降りる' },
  { right: 'を', after: /^渡[らりるっ]/, before: /(橋|道|道路|川|横断歩道)$/, wrong: ['に', 'が'], why: '渡る' },
  { right: 'を', after: /^曲が[らりるっ]/, before: /角$/, wrong: ['に', 'が'], why: '曲がる' },
  { right: 'を', after: /^散歩/, before: /(公園|道|町|街|海岸)$/, wrong: ['に', 'が'], why: '渡る' },
  { right: 'で', after: /^(働(い(て|た。)|き|く(。|つ|よ|の|こ))|遊[ばびぶん]|食べ|待(?!ち合)[たちつっ]|会[わいうっ])/, before: place, wrong: ['を', 'が'], why: '働く' },
  { right: 'で', after: /^勉強/, before: place, wrong: ['が', 'に'], why: '働く' },
  { right: 'で', after: /^買[わいうっ]/, before: /を[^、。]*(店|屋|館|スーパー|デパート|駅)$/, wrong: ['を', 'に'], why: '働く' },
  { right: 'で', after: /^泳[がぎぐい]/, before: /(海|川|プール|湖)$/, wrong: ['に', 'が'], why: '働く' },
  { right: 'で', after: /^(行[かきくっ]|来[るまてた]|帰[らりるっ]|通[わいうっ])/, before: ride, wrong: ['を', 'に'], why: '電車で' },
  { right: 'と', after: /^(結婚|離婚|別れ|けんか|喧嘩)/, before: person, wrong: ['を', 'で'], why: '結婚する' },
  { right: 'と', after: /^遊[ばびぶん]/, before: person, wrong: ['を', 'に'], why: '結婚する' },
  { right: 'に', after: /^な(?!るべく)[らりるっ]/, before: /(春|夏|秋|冬|夜|朝|医者|先生|歌手|大人|教師|選手|俳優|作家|病気|社長|大学生|看護師|弁護士|画家|研究者|[歳才]|[時月年])$/, wrong: ['を', 'が', 'で'], why: 'なる' },
  { right: 'に', after: /^[^、。はがに]{1,9}を(もら|借り|習[わいうっ]|教わ|教えてもら|貸してもら)/, before: person, wrong: ['を', 'で'], why: 'もらう' },
  { right: 'に', after: /^[^、。はがに]{1,9}を(あげ|教え[るたてま]|見せ|貸[しすさ]|送[らりるっ]|渡[さしす]|話[さしす]|プレゼント)/, before: one, wrong: ['を', 'で'], why: 'あげる' },
  { right: 'に', after: /^(見せ|教え|渡[さしす])/, before: one, wrong: ['を', 'で'], why: 'あげる' },
  { right: 'に', after: /^(電話(し|す)|連絡(し|す)|相談(し|す)|聞[かきくけい]|話[さしす]|頼[まみむん]|謝[らりるっ]|伝え)/, before: one, wrong: ['を', 'で'], why: '話す' },
  { right: 'に', after: /^[^、。をはにで]{1,8}が(あ[るりっ]|い[るまた])/, before: /(の上|の下|の中|の隣|の横|の後ろ|のそば|の近く|部屋|庭|駅前|机|公園|町|村)$/, wrong: ['を', 'で'], why: 'ある' },
  { right: 'を', after: /^(履[いくかき]|はい[たて]|脱[いぐがぎ]|かぶ[っりるら]|消[すしさ]|壊[すしさ]|拾[っいうわ]|直[すしさ]|捨て|卒業|着け|磨|なくし|無くし|落とし)/, before: /(?<!の|彼|女|人|さ|ん|水)$/, wrong: ['が', 'に'], why: '食べる' },
  { right: 'を', after: /^払[っいうわ]/, before: /(?<!の|彼|女|人|さ|ん)$/, wrong: ['が', 'と'], why: '食べる' },
  { right: 'を', after: /^(ください|下さい)/, before: noun, wrong: ['が', 'と'], why: 'ください' },
  { right: 'を', after: /^見[るたてまな]/, before: /(映画|テレビ|ドラマ|番組|試合|アニメ|動画|ニュース|花火|景色|桜)$/, wrong: ['が', 'に'], why: '見る' },
  { right: 'を', after: /^(聞[いかきく]|聴[いかきく])/, before: /(音楽|歌|ラジオ|曲|声|音)$/, wrong: ['が', 'に'], why: '見る' },
  { right: 'で', after: /^(?![^、。]*を撮)[^、。]{1,9}を/, before: /(はさみ|ナイフ|箸|フォーク|スプーン|包丁|カメラ|スマホ|スマートフォン|石鹸|せっけん|洗剤|タオル|のこぎり|人差し指|親指|辞書|辞典)$/, wrong: ['を', 'に'], why: '道具' },
  { right: 'で', after: /^[^、。]{1,9}を書/, before: /(ペン|鉛筆)$/, wrong: ['を', 'が'], why: '道具' },
  { right: 'と', after: /^(言[わいうえっ]|答え|叫)/, before: /[」』”]$/, wrong: ['に', 'が', 'で'], why: '言う' },
  { right: 'と', after: /^思[わいうえっ]/, before: /(?<!か|こ)(い|だ|る|た|う|ん)$/, wrong: ['を', 'に', 'で'], why: '思う' },
  { right: 'と', after: /^(一緒|いっしょ)に/, before: person, wrong: ['を', 'に'], why: '一緒に' },
  { right: 'が', after: /^(閉ま[らりるっ]|壊れ|消え|割れ|倒れ|治[らりるっ]|直[らりるっ]|見つか|届[いくかき]|汚れ|折れ|破れ|枯れ|乾([くかき]|いて)|沸[いくかき])/, before: /(?<!の|店|人|父|母|兄|姉|弟|妹|祖父|祖母|さん|先生|子供|子ども)$/, wrong: ['を', 'と'], why: '閉まる' },
  { right: 'が', after: /^(あ[るりっ]|な[いくか])/, before: /(時間|お金|用事|熱|自信|興味|人気|意味|才能|勇気|食欲|元気)$/, wrong: ['を', 'に'], why: '時間' },
  { right: 'に', after: /^(興味|関心)[がを]/, before: noun, wrong: ['を', 'で'], why: '興味' },
  { right: 'に', after: /^勤め[るたてま]/, before: noun, wrong: ['を', 'が'], why: '勤める' },
  { right: 'に', after: /^(気をつけ|気を付け)/, before: /(?<!の|よう)$/, wrong: ['が', 'で'], why: '気をつける' },
  { right: 'に', after: /^(ついて|よると|対して)/, before: /(?<!の|こと|壁|矛盾|弱点|核心|盲点|隙|床|手|席)$/, wrong: ['を', 'が', 'で'], why: 'について' },
  { right: 'に', after: /^とって/, before: /(?<!の|こと|壁|床|手|席)$/, wrong: ['を', 'で'], why: 'について' },
  { right: 'に', after: /^泊[まりめっ]/, before: noun, wrong: ['を', 'が'], why: '泊まる' },
];

/** The order is the number in the log. New ones go at the end. */
export const reasons = ['乗る', '住む', '会う', '入る', '入れる', '着く', '座る', '通う', '参加する', '慣れる', '似る', '行く', '時', '分かる', '好き', '必要だ', '痛い', '見える', '足りる', '降る', '始まる', '起きる', '食べる', '出る', '降りる', '渡る', '曲がる', '働く', '電車で', '結婚する', 'なる', 'もらう', 'あげる', '話す', 'ある', 'ください', '見る', '道具', '言う', '思う', '一緒に', '閉まる', '時間', '興味', '勤める', '気をつける', 'について', '泊まる'] as const;
export type Reason = typeof reasons[number];
/** How the use is named at the end of a round, where it is more than the particle and the word. */
const names: Partial<Record<Reason, string>> = {
  '食べる': '〜を', '始まる': '〜が始まる・止まる', '閉まる': '〜が閉まる・壊れる', '降る': '〜が降る・吹く', '渡る': '〜を渡る・散歩する',
  '見る': '〜を見る・聞く', '働く': '〜で働く・遊ぶ', '結婚する': '〜と結婚する・遊ぶ', 'について': '〜について・対して', '興味': '〜に興味がある',
  '道具': '道具で', '電車で': '電車で', '時間': '時間がある', 'あげる': '人にあげる', 'もらう': '人にもらう', '話す': '人に話す', '時': '〜時に',
};
export const particleOf = Object.fromEntries(rules.map(r => [r.why, r.right])) as Record<Reason, Particle>;
export const particleName = (why: Reason) => names[why] ?? '〜' + particleOf[why] + why;

export interface Blank { at: number; right: Particle; wrong: Particle[]; why: Reason }

/** Every place in the sentence that can be asked. */
export function blanks({ pieces, alone }: Sentence): Blank[] {
  const text = pieces.map(p => p.text).join('');
  return [...alone].flatMap(at => {
    const right = text[at] as Particle;
    const before = text.slice(0, at);
    const after = text.slice(at + 1);
    const rule = rules.find(r => r.right === right && r.after.test(after) && r.before.test(before));
    // 教えてもらう and 聞かれる turn the direction around, and the reason with it.
    if (rule && (rule.why === 'あげる' || rule.why === '話す') && /^[^、。]{0,12}?([てで](もら|いただ|ほし|欲し)|られ|[かさまらわ]れ[たてるまなず、])/.test(after)) return [];
    if (!rule || !before || (right === 'を' && /^[^、。]{0,8}(た[いくか]|たが|[てで](ほし|欲し|ある|あり|あっ)|やす[いくか]|にく[いくか]|られ)/.test(after))) return [];
    // の + に / で reads as のに / ので.
    const wrong = /の$/.test(before) ? rule.wrong.filter(p => p !== 'に' && p !== 'で') : rule.wrong;
    return wrong.length < 2 ? [] : [{ at, right, wrong, why: rule.why }];
  });
}
