/*
 * What the rules cannot know: which verbs a person decides on, and which wrong choice happens to be a real word.
 * Checked by hand against every verb of the deck (1,490).
 */
import type { Form, VerbClass } from './verbs';

const words = (text: string) => new Set(text.split(' '));

/** 자동사 that are still something one decides to do. */
export const willed = words('行く 来る 帰る 戻る 入る 出る 出かける 座る 立つ 歩く 走る 泳ぐ 飛ぶ 遊ぶ 休む 寝る 起きる 働く 乗る 降りる 下りる 登る 上る 渡る 通う '
  + '泊まる 住む 会う 別れる 頑張る 答える 並ぶ 急ぐ 逃げる 引っ越す 謝る 踊る 笑う 泣く 怒る 通る 寄る 動く 集まる 止まる 進む 向かう 隠れる 潜る 勝つ '
  + '近づく 付き合う 従う 暮らす 立ち上がる 立ち止まる 駆けつける 加わる 眠る 騒ぐ 黙る 逆らう 出席する 帰ってくる 立ち寄る 話し合う '
  + '生きる 戦う 叫ぶ 離れる 去る 取り組む 努める 乗り越える 飛び込む 近寄る 腰掛ける 引き返す 応じる しゃがむ 微笑む 争う 競う 抜け出す 追いつく 飛び降りる '
  + 'くつろぐ 移る 励む 取り掛かる 気をつける 声をかける 家を出る 持っていく お風呂に入る シャワーを浴びる 授業を受ける 辞書を引く 掃除機をかける 話をする '
  + '絵を描く お茶を入れる 世話をする 面倒を見る 目を通す 身につける');

/** 타동사 that happen to a person, or that one says only of others. */
export const unwilled = words('思う くれる 願う 終わる 吹く 感じる 嫌う 憎む 恐れる 疑う 悲しむ 含む 示す 得る 帯びる 伴う 逃す 欠く 被る 負う 見失う 見落とす '
  + '聞き逃す 誤る 催す 引き起こす もたらす 悩む 思い出す 巻き込む 意味する 間違う 当たる 抜ける 思いつく 及ぼす 通じる 嫌がる 怖がる 亡くす 好む 好く '
  + '向く 覚ます 引き落とす よこす 取れる 増す 生じる 垂れる 迫る 見かける 通りかかる 使い込む 話し込む 免れる 患う 来す 上回る 募る 突っ張る そそる '
  + '秘める 掠る 思い詰める 傷める 損なう 損ねる 損する 悔やむ 悔いる 嘆く 恨む 羨む 妬む 憐れむ 恥じる 危ぶむ 案じる 忌み嫌う 慕う 蔑む 侮る 貪る '
  + '渋る 兼ねる 害する 要する 騒がす 揺るがす 惑わす 滅ぼす 召し上がる 承る 賜る 申す 申し上げる 伺う 奉る 司る 悟る 馳せる 産む 吐く 喜ぶ 誇る');

/** Things one is only ever told not to do. */
export const warned = words('忘れる 無くす なくす 失う 間違える 落とす 買い忘れる 殺す 盗む 奪う 騙す 殴る いじめる 裏切る 脅す 脅かす 襲う 欺く 偽る 侵す 刺す 撃つ 葬る '
  + '苦しめる ぶつける 濡らす こぼす 汚す 荒らす 漏らす 欠かす 抜かす 見逃す 怠る 負ける 乗り越す');

/** The Korean and the Japanese do not line up in tense, or the form itself is unusual. */
export const dropped = words('似る 似通う 優れる 長ける ありふれる 透き通る 澄む 冴える そびえる お腹が空く 渇く 持て余す 連れる 存じる 懲りる 行き詰まる 行き届く '
  + '否む 罪する 毒する 召す 訳する 略する 全うする くわえる 締め出す');

/** Over at once, so 〜ている says that it is done: 辞めている. */
export const instant = words('辞める やめる 見つける 終える 済ませる 済ます 決める 取り消す 踏み切る 思い切る');

/** Single forms whose Korean cue asks for something else. 빌려 주세요 is 貸してください, 알아요 is 知っています. */
export const without: Record<string, Form[]> = { 借りる: ['teKudasai'], 知る: ['masu'], 住む: ['masu'], 待ち合わせる: ['potential'], 知らせる: ['causative'] };

/** Where the first meaning of the deck leads away from the everyday one. */
export const glosses: Record<string, string> = {
  覚える: '외우다', 割る: '깨다', 求める: '요구하다', 納める: '납부하다', 込める: '담다', 見上げる: '올려다보다', 進める: '진행하다', 起こす: '깨우다',
  張る: '치다', 背く: '거역하다', 黙る: '입을 다물다', 間に合う: '시간에 맞다', 加わる: '합류하다', 当てる: '맞히다', 挟む: '끼우다', 煽る: '부추기다',
  押し付ける: '떠넘기다', 放る: '던지다', 抜かす: '빠뜨리다', 仕込む: '미리 준비하다', 据える: '설치하다', 覚ます: '(잠을) 깨다',
};

/** Verbs one of whose forms looks like a slip for another verb: 開けば for 開ける, 歩んで for 歩く. */
export const lookalikes: Record<Exclude<VerbClass, 'kuru'>, string> = {
  godan: '選る 頼る 返る 渡る 鳴る 探る 起こる 直る 噛る 写る 残る 結う 回る 向う 移る 囲う 転がる 治る 除る 通る 戻る 拭う 交わる 盗る 担う 放る 映る 散らかる '
    + '経つ 下る 潜る 育つ 覆う 研る 潤う 歩む 急く 鳴く 割く 育む 好く 弾む 食む 歩く 好む 止む 弾く 剥く 妬く 頼む 潜む 詰む 知らす 飛ばす 動かす 驚かす 済ます '
    + '合わす 急がす 沸かす 鳴らす 乾かす 騒がす 減らす 溶かす 抜かす 膨らます 吊るす 散らす 照らす 欠かす 励ます 凝らす 剥がす 切る 結ぶ 絡む 縮む 開く つなぐ 降ろす 積もる 及ぼす 滅ぼす 止る 積る 解る 仰る 裁つ',
  ichidan: '降りる 下りる 滅びる 開ける 繋げる 任せる 済ませる 驚かせる 急がせる 遅らせる 膨らませる 騒がせる 急かせる',
  suru: '略する 託する',
};
export const realWords = ['切ない', '切なかった', '切ないでください', '切なければならない', '眠たい', '話しよう'];
