/* =========================================================
   UI 描画
   ========================================================= */
window.GP = window.GP || {};

GP.ui = (function () {
  'use strict';
  const D = GP.data, S = GP.state;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const money = n => Math.round(n).toLocaleString('ja-JP');

  /* ---------- トップバー ---------- */
  let curG = null;          // 直近に描いたゲーム状態（モーダルの見出しで使う）

  /* モーダルの見出しに、いまの手持ちを出す。
     モーダルは画面を覆うので、上のバーの数字が見えなくなる。
     買い物をする画面で、残りが分からないのは怖い                  */
  function paintModalFunds(g) {
    const el = $('modalFunds');
    if (!el) return;
    const g2 = g || curG;
    if (!g2) { el.textContent = ''; return; }
    el.innerHTML = '<b>💰' + money(g2.funds) + '万</b><i>🔬' + Math.round(g2.rp) + '</i>' +
      (g2.tickets ? '<i>🎫' + g2.tickets + '</i>' : '');
    el.className = 'mfunds' + (g2.funds < 0 ? ' bad' : g2.funds < 3000 ? ' low' : '');
  }

  function renderTop(g) {
    curG = g;
    paintModalFunds(g);
    const nextIdx = g.nextRace % D.RACES;
    const rw = S.raceWeek(g, g.nextRace);
    const left = Math.max(0, rw - g.week);
    $('tTeam').textContent = S.teamLabel(g);
    $('tTeamDot').style.background = g.color;
    $('tFunds').textContent = money(g.funds);
    $('tFans').textContent = money(g.fans);
    // ファンが何を生んでいるかを、数字のそばで分かるようにする
    const ft = S.fanTier(g);
    const fw = $('tFans').parentElement;
    if (fw) {
      const ic = fw.querySelector('.ic');
      if (ic) ic.textContent = ft.icon;
      fw.title = ft.name + '／グッズ・入場料 +' + money(S.fanIncome(g)) + '万（1戦あたり）\n'
               + 'ファンが期待している順位：' + S.fanExpectation(g) + '位';
    }
    $('tRp').textContent = money(g.rp);
    $('tSeason').textContent = g.season;
    $('tWeek').textContent = g.week;
    if (g.nextRace >= D.RACES) {
      $('tNext').innerHTML = 'シーズン終了';
      $('tNext').className = '';
    } else if (left === 0) {
      $('tNext').innerHTML = '★ 今週レース！';
      $('tNext').className = 'race-imminent';
    } else {
      // 1コマンド＝1週なので、残り週数がそのまま「あと何回動けるか」になる
      let pips = '';
      for (let i = 0; i < left; i++) pips += '<i></i>';
      $('tNext').innerHTML = '第' + (g.nextRace + 1) + '戦まで <b>あと' + left + '週</b>' +
        '<span class="pips" title="レースまでに実行できるコマンド数">' + pips + '</span>' +
        '<em>コマンドあと' + left + '回</em>';
      $('tNext').className = left <= 1 ? 'race-soon' : '';
    }
    const ht = S.hypeTier(g);
    $('tHypeIc').textContent = ht.icon;
    $('tHypeVal').textContent = Math.round(g.hype || 0);
    $('tHypeBar').style.width = Math.round(g.hype || 0) + '%';
    $('tHypeBar').style.background = ht.color;
    $('tHypeBox').title = 'メディアでの扱い：' + ht.name +
      '（スポンサー収入 ×' + S.hypeBonus(g).toFixed(2) + '）';
    const tk = g.tickets || 0;
    $('tTicket').textContent = tk;
    $('tTicketBox').style.display = tk ? '' : 'none';
    $('tTicketBox').classList.toggle('has', tk > 0);
    const dm = S.diffOf(g);
    const md = $('tMode');
    md.textContent = dm.icon + dm.name;
    md.style.background = dm.color;
    const sc = GP.base.scale(g);
    const el = $('tRank');
    if (el && el.textContent !== sc.rank) {
      el.textContent = sc.rank;
      el.classList.remove('grow');
      void el.offsetWidth;
      el.classList.add('grow');
    }
    $('tFunds').parentElement.classList.toggle('danger', g.funds < 0);
  }

  /* ---- 今週の一手 ----
     中身は 🗣️相談 の開発責任者がすでに出しているもの。
     押すと、その人の話がそのまま開く                              */
  function weekTipHTML(g, left) {
    if (left <= 0 || !GP.app || !GP.app.weekTip) return '';
    let t = null;
    try { t = GP.app.weekTip(); } catch (e) { return ''; }
    if (!t || !t.head) return '';
    /* 赤くしない。これは警告ではなく助言で、
       開幕直後はどのチームも mood が bad になる            */
    return '<button class="weektip" data-weektip="1">' +
      '<i>🗣️</i><span><u>今週の一手</u><b>' + esc(t.head) + '</b></span><em>›</em></button>';
  }

  /* ---------- はじめての手引き ----------
     1年目だけ、本拠地のいちばん上に出す。
     「決める→作る→載せる」の順に一度ずつ触れば消える。
     済んだ行は畳まず、線を引いて残す。順番そのものが説明になる  */
  function guideCard(g) {
    if (!S.guideOn || !S.guideOn(g)) return '';
    const steps = S.guideSteps(g);
    const done = steps.filter(x => x.done).length;
    const now = steps.filter(x => !x.done)[0];
    return '<div class="card guide"><div class="card-h">🧭 はじめの手引き' +
      '<b class="foldnote">' + done + ' / ' + steps.length + '</b></div>' +
      '<div class="pad">' +
      '<p class="gd-lead">1週につき、下のコマンドを<b>ひとつ</b>だけ選べます。' +
      'まずはこの順に一度ずつ。</p>' +
      '<div class="gdlist">' + steps.map(x =>
        '<button class="gdrow' + (x.done ? ' done' : x === now ? ' now' : '') + '"' +
        (x.done || !x.tap ? ' disabled' : ' data-guide="' + x.key + '"') + '>' +
        '<i>' + (x.done ? '✔' : x.icon) + '</i>' +
        '<span><b>' + x.name + '</b><small>' + x.note + '</small></span>' +
        (x.done || !x.tap ? '' : '<em>›</em>') + '</button>').join('') +
      '</div>' +
      '<button class="gd-off" data-guideoff="1">この案内をしまう</button>' +
      '</div></div>';
  }

  /* ---------- 路面との相性 ----------
     区間ごとの相性（サーキット）の、ラリー版。
     砂利は蹴り出し、舗装は曲がる力、雪はその中間が効く。
     いまの車の振り分けが、その路面に向いているかを出す        */
  function surfaceFitHTML(g, t) {
    const RD = GP.rallydata;
    if (!RD) return '';
    const st = S.carStats(g);
    const tot = Math.max(1, st.speed + st.corner + st.accel);
    const corner = st.corner / tot, accel = st.accel / tot;
    const rows = ['gravel', 'tarmac', 'snow'].map(k => {
      const sf = RD.SURFACES[k];
      const fit = k === 'tarmac' ? (corner - 0.34) * 3.2
                : k === 'snow'   ? (accel - 0.33) * 2.4
                                 : (accel - 0.33) * 3.0;
      const pct = fit * 3.0;                 // 見せるための割合（%）
      const now = t.surface === k;
      return '<div class="secfit' + (pct >= 0.6 ? ' good' : pct <= -0.6 ? ' bad' : '') + '">' +
        '<i style="background:' + sf.color + '">' + sf.icon + '</i>' +
        '<span><b>' + sf.name + (now ? '　← 今週' : '') + '</b>' +
        '<small>' + esc(sf.note) + '</small></span>' +
        '<em>' + (pct >= 0 ? '+' : '') + pct.toFixed(1) + '%</em></div>';
    }).join('');
    return '<b class="sub small">路面との相性</b><div class="secfits">' + rows + '</div>' +
      '<p class="desc">砂利では<b>蹴り出し</b>、舗装では<b>曲がる力</b>がタイムを左右します。' +
      '雪はその中間。路面に合っていないと、' +
      '同じ車でも一日で1分は置いていかれます。</p>';
  }

  /* ラリーの路面と、日程の一行 */
  function rallySurface(t) {
    const RD = GP.rallydata;
    return (RD && RD.SURFACES[t.surface]) || { icon: '🪨', name: 'グラベル' };
  }
  function rallyLine(t) {
    const days = (t.days || []).reduce((a, b) => a + b, 0);
    return '全' + days + 'SS ／ ' + (t.days || []).length + '日間' +
           (t.mix ? '　途中で路面が変わる' : '');
  }

  /* ---------- 次戦カード ---------- */
  function nextRaceCard(g) {
    if (g.nextRace >= D.RACES) {
      return '<div class="card"><div class="card-h">🏁 シーズン最終節</div>' +
        '<div class="pad">全' + D.RACES + '戦が終了しました。「次の週へ」でシーズンを締めましょう。</div></div>';
    }
    const t = S.trackAt(g, g.nextRace);
    const rally = !t.path;              // ラリーには周回のコース図が無い
    const sc = S.carScore(g, t);
    const left = Math.max(0, S.raceWeek(g, g.nextRace) - g.week);
    const pips = left > 0 ? new Array(left + 1).join('<i></i>') : '';
    /* 準備の回数は戦ごとに変わる。なぜ多い／少ないのかを、
       移動の種類でその場に出す（同じ地域の連戦なら1回しかない） */
    const hop = S.hopDef(S.hopOf(g, g.nextRace));
    const prep = S.prepWeeks(g, g.nextRace);
    const nx = g.nextRace + 1 < D.RACES
      ? { t: S.trackAt(g, g.nextRace + 1), p: S.prepWeeks(g, g.nextRace + 1),
          h: S.hopDef(S.hopOf(g, g.nextRace + 1)) } : null;
    return '<div class="card foldable" data-fold="race">' +
      '<div class="card-h">🏁 第' + (g.nextRace + 1) + '戦 ' + t.country + ' ' + esc(t.name) +
      '<b class="foldnote">あと' + left + '週</b></div>' +
      '<div class="pad">' +
      '<div class="countdown' + (left === 0 ? ' now' : '') + '">' +
      (left === 0
        ? '<b>★ 今週が決勝です</b><span>「レースへ向かう！」を押してください</span>'
        : '<b>準備できるのは あと ' + left + ' 回</b>' +
          '<span class="pips">' + pips + '</span>' +
          '<span>' + hop.icon + ' ' + esc(hop.note) + '。準備は ぜんぶで <b>' + prep + '回</b></span>') +
      '</div>' +
      (nx ? '<div class="nextup">つぎは ' + nx.t.country + ' ' + esc(nx.t.name) +
            '　' + nx.h.icon + nx.h.name + '<b>準備 ' + nx.p + '回</b></div>' : '') +
      /* 今週の一手。開発責任者の結論を、相談を開かなくても読めるところに出す。
         ここが「何をすればいいか分からない」への直接の答えになる      */
      weekTipHTML(g, left) +
      '<div class="track-mini" id="trackMini"></div>' +
      (rally
        ? '<div class="tinfo"><span>' + rallySurface(t).icon + ' <b>' +
            rallySurface(t).name + '</b></span><span>難易度 <b>' +
            '★'.repeat(Math.round(t.risk * 2)) + '</b></span></div>' +
          '<div class="seclegend"><em>' + esc(rallyLine(t)) + '</em></div>'
        : '<div class="tinfo"><span>周回数 <b>' + t.laps + '</b></span><span>難易度 <b>' + '★'.repeat(Math.round(t.risk * 2)) + '</b></span></div>' +
          '<div class="seclegend">' +
          '<span><i style="background:' + SECTOR_COLORS[0] + '"></i>S1</span>' +
          '<span><i style="background:' + SECTOR_COLORS[1] + '"></i>S2</span>' +
          '<span><i style="background:' + SECTOR_COLORS[2] + '"></i>S3</span>' +
          (t.landmarks ? '<em>◯ ' + t.landmarks.map(esc).join(' ／ ') + '</em>' : '') +
          '</div>') +
      '<p class="desc">' + esc(t.desc) + '</p>' +
      '<div class="req">求められる性能：' +
      reqBar('最高速', t.weight.speed) + reqBar('コーナー', t.weight.corner) + reqBar('加速', t.weight.accel) +
      '</div>' +
      (rally ? surfaceFitHTML(g, t) : sectorFitHTML(g, t)) +
      '<div class="score">' + (rally ? 'このラリー' : 'このコース') +
      'でのマシン評価 <b>' + Math.round(sc) + '</b></div>' +
      '</div></div>';
  }

  /* ---------- 区間ごとの相性 ----------
     同じ1周でも、区間によって求められるものが違う。
     曲がりどころの多い区間はダウンフォースが、長い直線の区間は
     パワーがそのままタイムになる。うちのマシンがどこで稼いで
     どこで失うのかを、秒数にして出す。                        */
  function sectorFitHTML(g, t) {
    const sw = GP.geom.sectorWeights(t);
    const st = S.carStats(g);
    const all = S.carScoreOf(st, t);
    const rows = sw.w.map((w, k) => {
      const my = S.carScoreOf(st, { weight: w });
      /* 区間タイムの差。同じ力で性格だけ釣り合った車と比べて何秒ちがうか。
         レースの中の計算（区間の時間配分）とまったく同じ式で出している  */
      const d = -(my - all) * 0.60 * 0.00092 * t.base * sw.share0[k];
      const gg = sw.geo[k];
      const cs = Math.round(gg.cornerLen / Math.max(1, gg.dist) * 100);
      /* その区間の性格は、コース全体と比べてどこが濃いかで決める。
         全体が曲がりどころ寄りのコースでは、どの区間も
         「コーナー」になってしまって役に立たない                  */
      const rel = { speed: w.speed / t.weight.speed, corner: w.corner / t.weight.corner,
                    accel: w.accel / t.weight.accel };
      const kind = (rel.corner >= rel.speed && rel.corner >= rel.accel)
        ? { i: '🌀', n: '曲がりどころ' }
        : (rel.speed >= rel.accel ? { i: '➡️', n: '直線の伸び' } : { i: '⚡', n: '立ち上がり' });
      const cls = d <= -0.02 ? ' good' : d >= 0.02 ? ' bad' : '';
      return '<div class="secfit' + cls + '">' +
        '<i style="background:' + SECTOR_COLORS[k] + '">S' + (k + 1) + '</i>' +
        '<span><b>' + kind.i + kind.n + '</b>' +
        '<small>曲がり ' + cs + '％ ／ 立ち上がり ' + gg.exits + '回</small></span>' +
        '<em>' + (d > 0 ? '+' : '') + d.toFixed(2) + '秒</em></div>';
    }).join('');
    const kind = S.tyreKind(g);
    const pct = Math.round((1 - kind) * 100);
    return '<b class="sub small">区間ごとの相性</b>' +
      '<div class="secfits">' + rows + '</div>' +
      '<p class="desc">ダウンフォースが厚いほど曲がりどころの区間で稼ぎ、' +
      'パワーがあるほど直線の区間で稼ぎます。</p>' +
      '<div class="tyrekind' + (pct > 0 ? ' good' : pct < 0 ? ' bad' : '') + '">' +
      '<span>🛞 タイヤの持ち</span>' +
      '<b>' + (pct > 0 ? '+' : '') + pct + '%</b>' +
      '<small>ダウンフォースと軽量化のぶん</small></div>';
  }
  function reqBar(name, v) {
    return '<div class="reqrow"><span>' + name + '</span><i><b style="width:' +
      Math.round(v * 180) + '%"></b></i><em>' + Math.round(v * 100) + '%</em></div>';
  }

  /* ---------- マシンパネル ---------- */
  function stars(n) { return '★'.repeat(n) + '☆'.repeat(5 - n); }

  /* タグはチームの技術になったので、どのパーツにも同じものが乗る。
     レベルつきで並べて、載せ替えても失われないことが分かるようにする   */
  function partTraitChips(p, g) {
    if (!g) return '';
    return D.PART_TRAITS.map(t => {
      const lv = S.techLv(g, t.key);
      if (!lv) return '';
      const now = t.per >= 1 ? '+' + (lv * t.per).toFixed(1)
                             : '+' + Math.round(lv * t.per * 100) + '%';
      return '<span class="ptr" title="' + esc(t.desc) + '（' + now + '）チームの技術なので、' +
        'パーツを載せ替えても残ります">' + t.icon + t.name + '<em>' + lv + '</em></span>';
    }).join('');
  }

  /* パーツ1行（装備画面・保管一覧でも使う） */
  function partRow(g, p, opts) {
    opts = opts || {};
    const c = D.PART_CATS.find(x => x.key === p.cat);
    const q = S.qualOf(p);
    const qt = S.qualTier(q);
    const mt = D.MATERIALS[p.mat || 0] || D.MATERIALS[0];
    const cap = S.partCap(g, p);
    const pct = Math.min(100, p.power / cap * 100);
    /* 星の数ではなく、品質と素材を出す。
       「同じパーツでも出来がちがう」ことを、その場で読ませたい */
    return '<div class="part">' +
      '<span class="p-ic ic-art" style="background:' + c.color + '">' +
        partIcon(c.key, 18, S.qualStars(q)) + '</span>' +
      '<span class="p-nm">' + esc(p.name) +
        '<small><span class="p-rar" style="color:' + qt.color + '"' +
        ' title="品質 ' + q.toFixed(2) + '。作った時に決まり、改良しても変わりません">' +
        qt.name + ' ' + q.toFixed(2) + '</span> ' +
        '<span class="p-mat" title="' + esc(mt.note) + '">' + mt.icon + mt.name + '</span></small></span>' +
      '<span class="p-lv">' + Math.round(p.power) + '<small>/' + cap + '</small></span>' +
      '<span class="p-bar"><i style="width:' + pct + '%;background:' + c.color + '"></i></span>' +
      '<span class="p-cond ' + (p.cond < 45 ? 'bad' : p.cond < 70 ? 'warn' : '') + '"' +
        ' title="' + (c.key === 'pu'
          ? 'いま載せているユニットの残り。使い切ったら次のユニットに替わります'
          : 'パーツのコンディション。整備で戻ります') + '">' +
        (c.key === 'pu' ? '<i class="p-cl">残量</i>' : '') +
        Math.round(p.cond) + '%</span>' +
      (opts.trailing || '') +
      (partTraitChips(p, g) ? '<span class="p-trs">' + partTraitChips(p, g) + '</span>' : '') +
      // 供給を受けているパワーユニットは、何を買っているのかをその場に出す
      (p.supplied && g.engine
        ? '<span class="supnote">🔌 <b>' + esc(g.engine.team) + '</b> から供給中' +
          '　供給元が開発したぶんが毎週降りてくる（今季ここまで <b>+' +
          (g.engine.grown || 0).toFixed(1) + '</b>）' +
          '／ほかの開発 <b>+' + Math.round((D.ENGINE.freeDev - 1) * 100) + '%</b>' +
          '／信頼性 <b>+' + D.ENGINE.relBonus + '</b>' +
          '　<em>供給料 ' + money(g.engine.fee) + '万/戦・自分では開発できません</em></span>'
        : '') +
      // その世代で何が変わったのか。読み飛ばせるが、読むと分かる
      (S.partNote ? '<span class="p-note">' + esc(S.partNote(p.cat, p.gen)) + '</span>' : '') +
      '</div>';
  }

  /* ---- パワーユニットの一行 ----
     基数・残量・出力モードは毎週の判断なのに、
     「マシン」画面のいちばん下に置いてあった。
     ホームの札にも出して、押せば小窓で載せ替えまでできるようにする */
  function puLine(g) {
    const pu = S.puOf(g);
    const left = Math.max(0, S.puLimit(g) - pu.used);
    const mode = S.puMode(g);
    const life = Math.round(pu.life);
    const cls = pu.grid ? 'bad' : life < 25 ? 'bad' : life < 50 ? 'warn' : 'good';
    return '<button class="puline' + (pu.grid ? ' pen' : '') + '" data-pu="1">' +
      '<span class="pl-h">⚙️ パワーユニット' +
        '<em>' + pu.n + '基目／今季 ' + pu.used + '基（あと ' + left + '基）</em></span>' +
      '<span class="skbar big"><i class="' + (life < 25 ? 'f2' : life < 50 ? 'f1' : 'f0') +
        '" style="width:' + life + '%"></i></span>' +
      '<span class="pl-f">残り <b class="' + cls + '">' + life + '%</b>' +
        '　' + mode.icon + ' ' + mode.name +
        (pu.grid ? '　<b class="bad">次戦 ' +
          (pu.grid >= D.PU_PENALTY_BACK ? '最後尾スタート' : pu.grid + 'グリッド降格') +
          '</b>' : '') +
        '<i class="pl-go">押すと載せ替え・出力モード ▸</i></span>' +
      '</button>';
  }

  function carCard(g) {
    const st = S.carStats(g), rel = S.reliability(g);
    const gen = D.CAR_GENS[g.carGen];
    let parts = '';
    D.PART_CATS.forEach(c => {
      const p = g.equipped[c.key];
      parts += p ? partRow(g, p)
        : '<div class="part empty"><span class="p-ic ic-art">' + partIcon(c.key, 18, 0) + '</span>' +
          '<span class="p-nm">' + c.name + '<small>未装着</small></span></div>';
    });
    const ers = S.ersOf(g);
    const cap = S.bodyCap(g);
    let bodyRows = '';
    D.BODY_ATTRS.forEach(a => {
      const v = (g.body && g.body[a.key]) || 0;
      const pct = Math.min(100, v / cap * 100);
      bodyRows += '<div class="battr" title="' + esc(a.desc) + '">' +
        '<span>' + a.icon + a.name + '</span>' +
        '<i><b style="width:' + pct + '%;background:' + a.color + '"></b></i>' +
        '<em>' + (Math.round(v * 10) / 10) + '<small>/' + cap + '</small></em></div>';
    });
    return '<div class="card foldable" data-fold="car">' +
      '<div class="card-h">🏎️ マシン <b class="gen">' + gen.name + '</b>' +
      /* 畳んだときも、開く価値があるかどうかは見出しで分かるようにする。
         「総合」は次のコースでの評価。コースがない週は素の平均で出す  */
      '<b class="foldnote">総合 ' +
      Math.round(g.nextRace < D.RACES
                 ? S.carScore(g, S.trackAt(g, g.nextRace))
                 : (st.speed + st.corner + st.accel) / 3) +
      '／信頼 ' + Math.round(rel) + '%</b></div>' +
      /* パワーユニットは毎週の判断なので、札を畳んでいても見えるところに置く。
         pad の中に入れると、畳んだとたんに隠れてしまう            */
      puLine(g) +
      '<div class="pad">' +
      '<div class="statrow">' + statBar('最高速', st.speed, '#e04a3f') + statBar('コーナー', st.corner, '#3a7ad9') + statBar('加速', st.accel, '#4ea63f') + '</div>' +
      '<div class="ersrow" title="ERSの容量はエレクトロニクスの性能で決まります。直線で放電し、前の車に迫るときは多めに使います">' +
      '<span>🔋 バッテリー</span>' +
      '<em>容量 <b>' + Math.round(ers.capacity) + '</b></em>' +
      '<em>回生 <b>' + ers.recover + '</b>/周</em>' +
      '<em>放電 <b>' + ers.deploy + '</b>/周</em></div>' +
      '<div class="rel">信頼性 <b class="' + (rel < 55 ? 'bad' : rel < 75 ? 'warn' : 'good') + '">' + Math.round(rel) + '%</b>' +
      '<small>低いとリタイアしやすい。「整備」で回復。</small></div>' +
      '<div class="sub small">インテグレート（扇の中）</div>' +
      '<div class="bodyattrs">' + bodyRows + '</div>' +
      '<div class="sub small">装着パーツ</div>' +
      '<div class="parts">' + parts + '</div>' +
      (g.inventory.length ? '<div class="invnote">📦 保管パーツ ' + g.inventory.length + ' 個（「マシン」で装着・合成）</div>' : '') +
      '</div></div>';
  }
  function statBar(name, v, col) {
    const pct = Math.min(100, v / 1.6);
    return '<div class="sb"><span>' + name + '</span><i><b style="width:' + pct + '%;background:' + col + '"></b></i><em>' + Math.round(v) + '</em></div>';
  }

  /* ---------- ドライバーカード ---------- */
  function driverCards(g) {
    let h = '<div class="card"><div class="card-h">🧑‍✈️ 所属ドライバー</div><div class="pad drvwrap">';
    g.drivers.forEach((d, i) => { h += driverCard(d, i); });
    if (g.drivers.length < 2) h += '<div class="drv empty">シートが空いています<br><small>「人事」から雇いましょう</small></div>';
    h += '</div></div>';
    return h;
  }
  /* この車からどれだけ引き出せているか。
     100%を超えてくる人が、たまにいる        */
  function pullLine(d) {
    const g2 = curG;
    if (!g2 || !S.driverFit) {
      return '<div class="drv-note">どれも「車から引き出す力」です</div>';
    }
    const fit = S.driverFit(g2, d);
    const pc = Math.round(fit.out * 100);
    /* この数字は「腕」と「車の乗り味」の掛け算。
       まとめて出すと、ドライバーの札なのに
       実は車のほうが支配的、ということが起きる。
       新しいチームだと乗り味が -8% ほど引いている。
       だから両方を並べて、どちらのせいか読めるようにする  */
    const arm = Math.round(S.driverOut(S.driverRating(d), d) * 100);
    const dv = Math.round((fit.drive - 1) * 100);
    return '<div class="drv-pull' + (fit.over ? ' over' : '') + '">' +
      'この車の力を <b>' + pc + '%</b> 引き出せています' +
      (fit.over ? '<i>★ 車の持ち分を超えています</i>' : '') +
      '<small>腕 ' + arm + '%　×　乗り味 ' + (dv >= 0 ? '+' : '') + dv + '%</small></div>';
  }
  function driverCard(d, i) {
    const r = Math.round(S.driverRating(d));
    const p = S.persOf(d), na = S.nationOf(d), ct = S.careTier(d);
    return '<div class="drv">' +
      '<div class="drv-head">' + face(d, 34) +
      '<span class="drv-id"><span class="drv-nm">' + esc(d.name) + '</span>' +
      '<span class="drv-sub">' + na.flag + ' ' + d.age + '歳 ／ <b title="' + esc(p.desc) + '">' + p.icon + p.name + '</b>' +
        ' ／ <b class="drv-care" style="color:' + ct.color + '" title="' + esc(ct.note) +
        '（安定感 ' + Math.round(S.careOf(d)) + '）">' + ct.icon + ct.name + '</b>' +
        /* 伸びかたと何年目か。
           これが見えていないと、「いま育てるべき人」が分からない */
        (S.growTypeOf ? '／<b class="drv-grow" title="' + esc(S.growTypeOf(d).note) + '">' +
          S.growTypeOf(d).icon + S.growTypeOf(d).name +
          '<em>' + (S.drvYears(d) + 1) + '年目</em></b>' : '') +
        '</span></span>' +
      '</div>' +
      '<div class="skills">' + skillChips(d) + '</div>' +
      '<div class="drv-stats">' +
      D.DRIVER_ATTRS.map(a => mini(a.name, d[a.key], a.desc)).join('') +
      '</div>' +
      /* 4つの棒が並んでいるだけだと、何の数字か分からない。
         「この車からどれだけ引き出せているか」を、
         その人の数字で言う。ガレージにしかなかった表示だが、
         開発の入口で謳っている話なので、人の札にも出す   */
      pullLine(d) +
      '<div class="drv-foot">' +
      '<span>総合 <b>' + r + '</b></span>' +
      '<span>調子 <b class="' + (d.form >= 108 ? 'good' : d.form <= 88 ? 'bad' : '') + '">' + formLabel(d.form) + '</b></span>' +
      '<span>今季 <b>' + d.seasonPoints + 'pt</b></span>' +
      '</div>' +
      '<div class="drv-sal">給料 ' + money(d.salary) + '万/週' +
        ((d.races || 0) > 0 ? '　通算 ' + d.races + '戦 ' + (d.wins || 0) + '勝' +
          (d.titles ? '・王者 ' + d.titles + '回' : '') : '') + '</div>' +
      '</div>';
  }
  /* =========================================================
     ドライバーの顔（種から作るドット絵。SVGなので拡大しても崩れない）
     ========================================================= */
  const SKIN  = ['#f2c9a0', '#e0a878', '#c8865a', '#9a6440', '#6e4630', '#f7dcc0'];
  const HAIR  = ['#2b1c12', '#4a2f1a', '#8a5a2a', '#c8a040', '#d8d2c8', '#8a2a2a', '#2a4a8a', '#1c1c1c'];
  const EYES  = ['#3a2a18', '#2a4a70', '#2f5a3a', '#5a3a6a', '#1c1c22'];
  const SUITS = ['#c8362c', '#2f66c0', '#3f9440', '#d8a020', '#9a4fc0', '#2aa0b8'];

  /* ---------- パーツのアイコン ----------
     カテゴリごとに、そのものの形を16×16のドット絵で描く。
     絵文字だと端末ごとに絵が変わってしまうので、自前で持つ。
     rar（レア度 0..4）が上がるほど、金属の照りと縁の輝きが強くなる。   */
  function partIcon(key, px, rar) {
    px = px || 20; rar = rar || 0;
    const r = (x, y, w, h, c) => '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + h + '" fill="' + c + '"/>';
    const shine = 0.10 + rar * 0.10;                       // レアほど光る
    const hi = 'rgba(255,255,255,' + (0.30 + shine).toFixed(2) + ')';
    let g = '';

    if (key === 'pu') {
      // パワーユニット：Vバンクのエンジンブロック
      g += r(3, 5, 10, 8, '#5a5f6a') + r(3, 5, 10, 2, '#7c828e');
      g += r(2, 7, 1, 5, '#454a54') + r(13, 7, 1, 5, '#454a54');
      g += r(4, 2, 2, 4, '#8d94a0') + r(7, 2, 2, 4, '#8d94a0') + r(10, 2, 2, 4, '#8d94a0'); // 排気管
      g += r(4, 2, 2, 1, hi) + r(7, 2, 2, 1, hi) + r(10, 2, 2, 1, hi);
      g += r(4, 8, 8, 1, '#2f333b') + r(4, 10, 8, 1, '#2f333b');                            // 冷却フィン
      g += r(5, 13, 6, 2, '#3a3f48');                                                       // オイルパン
      g += r(3, 5, 3, 1, hi);

    } else if (key === 'aero') {
      // エアロ：多段のリアウイングと翼端板
      g += r(2, 4, 12, 2, '#2b2f38') + r(2, 4, 12, 1, hi);        // 上段
      g += r(3, 8, 10, 2, '#343945') + r(3, 8, 10, 1, hi);        // 下段
      g += r(1, 3, 2, 9, '#4a5160') + r(1, 3, 1, 9, '#5f6778');   // 翼端板
      g += r(13, 3, 2, 9, '#4a5160');
      g += r(7, 6, 2, 3, '#2b2f38');                              // 支柱
      g += r(4, 12, 8, 2, '#242830') + r(4, 12, 8, 1, 'rgba(255,255,255,.18)');  // ディフューザー

    } else if (key === 'chas') {
      // シャシー：モノコックの骨組み
      g += r(3, 3, 10, 11, '#4a4f5a');
      g += r(4, 4, 8, 9, '#6a707d');
      g += r(4, 4, 8, 2, hi);
      g += r(6, 6, 4, 5, '#343945');                              // コクピット開口
      g += r(2, 5, 1, 7, '#3a3f48') + r(13, 5, 1, 7, '#3a3f48');
      g += r(3, 13, 10, 2, '#2c3038');                            // フロア
      // 織り目（カーボン）
      g += r(4, 8, 8, 1, 'rgba(0,0,0,.22)') + r(4, 11, 8, 1, 'rgba(0,0,0,.22)');

    } else if (key === 'susp') {
      // サスペンション：コイルスプリングとダンパー
      g += r(7, 2, 2, 12, '#5a606c');                             // シャフト
      g += r(7, 2, 1, 12, '#7a818e');
      for (let y = 3; y < 12; y += 2) {                           // コイル
        g += r(4, y, 8, 1, '#9aa2b0') + r(4, y, 8, 0.5, hi);
        g += r(4, y + 1, 8, 1, '#5e6572');
      }
      g += r(5, 1, 6, 2, '#454a54') + r(5, 13, 6, 2, '#454a54');  // 上下のマウント
      g += r(5, 1, 6, 1, hi);

    } else {
      // エレクトロニクス：基板とチップ
      g += r(2, 3, 12, 10, '#1e5a35') + r(2, 3, 12, 1, '#2f7a48');
      g += r(5, 6, 6, 5, '#22262e') + r(5, 6, 6, 1, '#3c414c');   // チップ
      g += r(6, 7, 4, 3, '#2f353f');
      for (let x = 3; x < 13; x += 3) {                           // 配線
        g += r(x, 4, 1, 2, '#c8a53a') + r(x, 11, 1, 2, '#c8a53a');
      }
      g += r(3, 8, 2, 1, '#c8a53a') + r(11, 8, 2, 1, '#c8a53a');
      g += r(4, 5, 1, 1, hi) + r(10, 5, 1, 1, hi);                // はんだの光
      if (rar >= 2) g += r(11, 4, 2, 2, '#7ce8ff');               // 動作ランプ
    }

    // レアなパーツは縁が光る
    const edge = rar >= 3 ? '<rect x="0.5" y="0.5" width="15" height="15" fill="none" stroke="rgba(255,224,150,'
                            + (0.35 + rar * 0.12).toFixed(2) + ')" stroke-width="1"/>' : '';
    return '<svg class="picon" viewBox="0 0 16 16" width="' + px + '" height="' + px +
      '" shape-rendering="crispEdges">' + g + edge + '</svg>';
  }

  /* ---------- ドライバーの顔 ----------
     24×24 のドット絵。d.face を種にして、肌・髪・目・髪型・特徴を決める。
     調子（form）で表情が変わり、レーシングスーツの色で個体差を出す。      */
  function face(d, px) {
    px = px || 34;
    let h = (d.face != null ? d.face : 0) >>> 0;
    // 種を撹拌してから使う。そのまま回すと、近い種で似た顔ばかりになる
    h ^= h >>> 15; h = Math.imul(h, 2246822519) >>> 0;
    h ^= h >>> 13; h = Math.imul(h, 3266489917) >>> 0;
    h ^= h >>> 16;
    const nx = m => { h = (Math.imul(h, 1103515245) + 12345) >>> 0; return (h >>> 8) % m; };
    const skin  = SKIN[nx(SKIN.length)];
    const hair  = HAIR[nx(HAIR.length)];
    const eye   = EYES[nx(EYES.length)];
    const suit  = SUITS[nx(SUITS.length)];
    const style = nx(6);           // 髪型
    const brow  = nx(2);           // 眉の高さ
    const extra = nx(7);           // ヒゲ・そばかす等
    const f = d.form == null ? 100 : d.form;

    // 肌と髪の陰影を作る
    const mix = (hex, amt) => {
      const n = parseInt(hex.slice(1), 16);
      const c = v => Math.max(0, Math.min(255, Math.round(v + 255 * amt)));
      return 'rgb(' + c((n >> 16) & 255) + ',' + c((n >> 8) & 255) + ',' + c(n & 255) + ')';
    };
    const skinSh = mix(skin, -0.11), skinHi = mix(skin, 0.09);
    const hairHi = mix(hair, 0.16),  hairSh = mix(hair, -0.10);
    const suitSh = mix(suit, -0.14), suitHi = mix(suit, 0.16);

    const r = (x, y, w, ht, c) => '<rect x="' + x + '" y="' + y + '" width="' + w + '" height="' + ht + '" fill="' + c + '"/>';
    let g = '';

    // ---- 肩とレーシングスーツ ----
    g += r(2, 19, 20, 5, suitSh);
    g += r(3, 20, 18, 4, suit);
    g += r(3, 20, 18, 1, suitHi);                    // 肩の照り
    g += r(9, 19, 6, 5, mix(suit, -0.22));           // 襟の合わせ
    g += r(11, 19, 2, 5, '#e8e4d8');                 // ファスナー
    // ---- 首 ----
    g += r(9, 16, 6, 4, skinSh);
    g += r(10, 16, 4, 3, skin);

    // ---- 顔の輪郭 ----
    g += r(5, 4, 14, 14, skin);
    g += r(4, 6, 1, 9, skin) + r(19, 6, 1, 9, skin); // 耳
    g += r(15, 4, 4, 14, skinSh);                    // 右側は影
    g += r(5, 4, 3, 14, skinHi);                     // 左側に光
    g += r(5, 16, 14, 2, skinSh);                    // 顎の下

    // ---- 髪型 ----
    if (style === 0) {                                // 短髪
      g += r(4, 1, 16, 5, hair) + r(4, 5, 2, 5, hair) + r(18, 5, 2, 5, hair);
      g += r(5, 1, 8, 2, hairHi);
    } else if (style === 1) {                         // 立ち上げ
      g += r(5, 0, 14, 5, hair) + r(7, -1, 3, 2, hair) + r(13, -1, 3, 2, hair);
      g += r(6, 0, 7, 2, hairHi);
    } else if (style === 2) {                         // 長髪
      g += r(4, 1, 16, 5, hair) + r(2, 4, 3, 13, hair) + r(19, 4, 3, 13, hair);
      g += r(5, 1, 8, 2, hairHi) + r(19, 5, 1, 10, hairSh);
    } else if (style === 3) {                         // 分け目
      g += r(4, 1, 16, 4, hair) + r(4, 4, 3, 4, hair) + r(18, 4, 2, 4, hair);
      g += r(4, 4, 7, 2, hair) + r(5, 1, 6, 2, hairHi);
    } else if (style === 4) {                         // 坊主／短く刈る
      g += r(5, 2, 14, 3, hair) + r(4, 4, 2, 3, hair) + r(18, 4, 2, 3, hair);
      g += r(6, 2, 7, 1, hairHi);
    } else {                                          // 結んだ髪
      g += r(4, 1, 16, 5, hair) + r(4, 5, 2, 4, hair) + r(18, 5, 2, 4, hair);
      g += r(19, 8, 4, 7, hair) + r(20, 9, 2, 5, hairSh) + r(5, 1, 8, 2, hairHi);
    }

    // ---- 眉と目（調子で表情が変わる）----
    const ey = f < 88 ? 12 : 11;
    g += r(7, ey - 3 + brow, 4, 1, hairSh) + r(13, ey - 3 + brow, 4, 1, hairSh);
    if (f >= 112) {                                   // 好調：目を細めて笑う
      g += r(7, ey, 4, 1, '#2a2028') + r(13, ey, 4, 1, '#2a2028');
    } else {
      g += r(7, ey, 4, 3, '#f4f2ee') + r(13, ey, 4, 3, '#f4f2ee');   // 白目
      g += r(8, ey + 1, 2, 2, eye) + r(14, ey + 1, 2, 2, eye);       // 虹彩
      g += r(8, ey + 1, 1, 1, '#ffffff') + r(14, ey + 1, 1, 1, '#ffffff'); // 光
      g += r(7, ey, 4, 1, mix(skin, -0.20)) + r(13, ey, 4, 1, mix(skin, -0.20)); // まぶたの影
    }
    // ---- 鼻と口 ----
    g += r(11, ey + 3, 2, 2, skinSh);
    if (f >= 108)      g += r(9, ey + 6, 6, 1, '#8e3a30') + r(10, ey + 7, 4, 1, '#b05a48');
    else if (f <= 88)  g += r(9, ey + 7, 6, 1, '#7e3a34');
    else               g += r(10, ey + 6, 4, 1, '#8a4038');

    // ---- 個性 ----
    if (extra === 0) g += r(8, ey + 5, 8, 3, hairSh) + r(9, ey + 8, 6, 1, hairSh);   // ヒゲ
    if (extra === 1) g += r(6, ey + 2, 2, 1, mix(skin, -0.16)) + r(16, ey + 2, 2, 1, mix(skin, -0.16)); // そばかす
    if (extra === 2) g += r(6, ey - 1, 12, 4, 'rgba(26,26,34,.82)') + r(7, ey, 3, 1, 'rgba(255,255,255,.35)'); // サングラス
    if (extra === 3) g += r(4, 5, 16, 2, '#e8e4d8') + r(4, 5, 16, 1, '#ffffff');     // ハチマキ
    if (extra === 4) g += r(8, ey + 6, 8, 2, hairSh);                                // 口ひげ

    return '<svg class="face" viewBox="0 0 24 24" width="' + px + '" height="' + px + '" shape-rendering="crispEdges">' +
      '<rect width="24" height="24" fill="#3f4d61"/>' +
      '<rect width="24" height="13" fill="#54657e"/>' + g + '</svg>';
  }

  function skillChips(d) {
    if (!d.skills || !d.skills.length) return '<span class="skill none">スキルなし</span>';
    return d.skills.map(k => {
      const s = D.SKILLS.find(x => x.key === k);
      return s ? '<span class="skill" title="' + esc(s.desc) + '">' + s.icon + s.name + '</span>' : '';
    }).join('');
  }

  function mini(n, v, tip) {
    return '<div class="mst"' + (tip ? ' title="' + esc(tip) + '"' : '') + '>' +
      '<span>' + n + '</span><i><b style="width:' + Math.min(100, v / 1.9) + '%"></b></i>' +
      '<em>' + Math.round(v) + '</em></div>';
  }
  function formLabel(f) {
    if (f >= 112) return '絶好調';
    if (f >= 104) return '好調';
    if (f >= 96) return '普通';
    if (f >= 88) return '不調';
    return '絶不調';
  }
  /* ---------- サイドパネル（タブ）---------- */
  let sideTab = 'log';
  function renderSide(g) {
    const tabs = [['log', '📜 日誌'], ['team', '📊 チーム順位'], ['drv', '🏅 ドライバー順位'], ['staff', '👥 スタッフ']];
    let h = '<div class="tabs">';
    tabs.forEach(t => { h += '<button class="tab' + (sideTab === t[0] ? ' on' : '') + '" data-tab="' + t[0] + '">' + t[1] + '</button>'; });
    h += '</div><div class="tabbody">';
    if (sideTab === 'log') {
      h += '<div class="loglist">' + g.log.slice(-70).reverse().map(l =>
        '<div class="logline ' + (l.t || '') + '">' + esc(l.s) + '</div>').join('') + '</div>';
    } else if (sideTab === 'team') {
      h += '<table class="rank"><tr><th>#</th><th>チーム</th><th>pt</th></tr>' +
        S.constructorTable(g).map((r, i) =>
          '<tr class="' + (r.isPlayer ? 'me' : '') + '"><td>' + (i + 1) + '</td><td>' +
          '<span class="rk-chip" style="background:' + r.color + '"></span>' + esc(r.name) +
          '</td><td>' + r.points + '</td></tr>').join('') + '</table>';
    } else if (sideTab === 'drv') {
      const rows = S.driverTable(g).slice(0, 22);
      h += '<table class="rank"><tr><th>#</th><th>ドライバー</th><th>チーム</th><th>pt</th></tr>' +
        rows.map((r, i) => '<tr class="' + (r.isPlayer ? 'me' : '') + '"><td>' + (i + 1) + '</td><td>' + esc(r.name) +
          '</td><td><span class="rk-chip" style="background:' + r.color + '"></span>' + esc(r.team) + '</td><td>' + r.points + '</td></tr>').join('') +
        '</table>';
    } else {
      h += '<div class="stafflist">';
      g.staff.forEach(s => {
        const t = D.STAFF_TYPES.find(x => x.key === s.type);
        h += '<div class="staff"><span class="s-ic">' + t.icon + '</span><span class="s-nm">' + esc(s.name) +
          '<small>' + t.name + '</small></span><span class="s-sk">技能 ' + s.skill + '</span><span class="s-sal">' + money(s.salary) + '万</span></div>';
      });
      if (!g.staff.length) h += '<p class="desc">スタッフがいません。</p>';
      h += '</div><div class="facs">';
      D.FACILITIES.forEach(f => {
        h += '<div class="fac"><span>' + f.icon + ' ' + f.name + '</span><b>Lv.' + g.facilities[f.key] + '</b></div>';
      });
      h += '</div>';
      h += '<div class="spons"><div class="sub">スポンサー</div>';
      g.sponsors.forEach(s => {
        const bits = [];
        if (s.per) bits.push('💰' + money(s.per));
        if (s.rp) bits.push('🔬' + s.rp);
        if (s.fan) bits.push('👥' + money(s.fan));
        h += '<div class="spon">' + s.icon + ' ' + esc(s.name) + '<em>' + bits.join(' ') + '</em></div>';
      });
      h += '</div>';
    }
    h += '</div>';
    $('sidePanel').innerHTML = h;
    Array.prototype.forEach.call($('sidePanel').querySelectorAll('.tab'), b => {
      b.onclick = () => { sideTab = b.dataset.tab; renderSide(g); };
    });
  }
  /* ---------- ミニコース図 ---------- */
  const SECTOR_COLORS = ['#f0a020', '#4ea63f', '#3a7ad9'];

  function drawMini(track) {
    const el = $('trackMini');
    if (!el || !track) return;
    /* ラリーには周回のコース図が無い（毎回ちがう道を一度ずつ通る）。
       代わりに、SSの長さを棒で並べた日程の絵を出す               */
    if (!track.path) { el.innerHTML = stageMiniHTML(track); return; }
    const w = 260, h = 108, pad = 14;
    const poly = GP.geom.buildPoly(track.path, w, h, pad);
    const geo = GP.geom.analyze(track);
    const pts = poly.pts, n = poly.n;
    const seg = (from, to) => {
      let d = '', k = from, steps = 0;
      const span = (to - from + n) % n;
      while (steps <= span) {
        const p = pts[k % n];
        d += (steps ? 'L' : 'M') + p[0].toFixed(1) + ' ' + p[1].toFixed(1);
        k++; steps++;
      }
      return d;
    };
    let outline = 'M' + pts[0][0].toFixed(1) + ' ' + pts[0][1].toFixed(1);
    for (let i = 1; i < n; i++) outline += 'L' + pts[i][0].toFixed(1) + ' ' + pts[i][1].toFixed(1);
    outline += 'Z';

    // セクターごとに色分けし、どこで速さが要るのか一目で分かるようにする
    let secPaths = '';
    (geo.sectors || []).forEach((sc, i) => {
      secPaths += '<path class="sec" d="' + seg(sc.from, sc.to) + '" fill="none" stroke="' + SECTOR_COLORS[i] +
        '" stroke-width="6" stroke-linejoin="round" stroke-linecap="round"/>';
    });
    // 名物コーナーの位置
    let marks = '';
    (geo.corners || []).slice().sort((a, b) => b.peak - a.peak)
      .slice(0, (track.landmarks || []).length).forEach(cn => {
        const mid = pts[Math.round(cn.from + ((cn.to - cn.from + n) % n) / 2) % n];
        marks += '<circle cx="' + mid[0].toFixed(1) + '" cy="' + mid[1].toFixed(1) +
          '" r="3.2" fill="#fff" stroke="#4a2f1a" stroke-width="1.6"/>';
      });
    const start = pts[0];
    el.innerHTML = '<svg viewBox="0 0 ' + w + ' ' + h + '" width="100%" height="' + h + '" preserveAspectRatio="xMidYMid meet">' +
      '<path d="' + outline + '" fill="none" stroke="#4a2f1a" stroke-width="10" stroke-linejoin="round" stroke-linecap="round"/>' +
      secPaths + marks +
      '<circle cx="' + start[0].toFixed(1) + '" cy="' + start[1].toFixed(1) + '" r="4.5" fill="#e04a3f" stroke="#4a2f1a" stroke-width="2"/></svg>';
  }

  /* =========================================================
     収支ダッシュボード
     ========================================================= */
  function finance(g) {
    const f = S.finances(g);
    const cyc = S.prepWeeks(g, g.nextRace) + 1;   // 次の1戦にかかる週数
    const rows = [
      ['👥 スタッフ給料', f.staff], ['👔 首脳陣の報酬', f.managers],
      ['🧑‍✈️ ドライバー給料', f.drivers], ['🎓 育成の費用', f.youth],
      ['🏗️ 施設の維持費', f.facilities],
    ].concat(f.engine ? [['🔌 PU供給料', f.engine]] : [])
     .concat(f.estate ? [['🏪 事業の維持費', f.estate]] : [])
     .concat(f.gearUp ? [['🔧 装備の維持費', f.gearUp]] : [])
     .concat(f.supply ? [['🏭 サプライヤー契約料', f.supply]] : [])
     .concat([['📋 その他', f.other]]);
    const raw = rows.reduce((a, r) => a + r[1], 0);
    let h = '<div class="sub">💹 収支</div>' +
      '<div class="fin"><div class="fin-col"><div class="fin-h">毎週の支出</div>';
    rows.forEach(r => {
      h += '<div class="fin-row"><span>' + r[0] + '</span><b>' + money(r[1]) + '</b></div>';
    });
    if (f.cut > 0) {
      h += '<div class="fin-row cut"><span>🚚 ロジスティクス削減</span><b>-' +
        Math.round(f.cut * 100) + '%</b></div>';
    }
    h += '<div class="fin-row total"><span>合計</span><b>' + money(f.weekly) + '万 / 週</b></div>' +
      '</div><div class="fin-col"><div class="fin-h">レース1回あたり</div>' +
      '<div class="fin-row"><span>📣 スポンサー収入</span><b class="good">+' + money(f.sponsorPerRace) + '</b></div>' +
      '<div class="fin-row"><span>' + S.fanTier(g).icon + ' グッズ・入場料（' + S.fanTier(g).name + '）</span><b class="good">+' + money(f.merch) + '</b></div>' +
      /* 出走賞金はここに出していなかったので、
         毎戦かならず入るものが勘定から抜けていた         */
      '<div class="fin-row"><span>🏁 出走賞金（2台完走での最低保証）</span><b class="good">+' +
        money(f.racePrize) + '</b></div>' +
      (f.sponsorRpPerRace ? '<div class="fin-row"><span>🔬 スポンサーの研究P</span><b class="good">+' + f.sponsorRpPerRace + '</b></div>' : '') +
      (f.puSupply ? '<div class="fin-row"><span>🔌 PUの供給料（よそへ）</span><b class="good">+' + money(f.puSupply) + '</b></div>' : '') +
      (f.paid ? '<div class="fin-row"><span>💼 ドライバーの持ち込み</span><b class="good">+' + money(f.paid) + '</b></div>' : '') +
      '<div class="fin-row"><span>💸 ' + cyc + '週ぶんの支出</span><b class="bad">-' + money(f.cycleCost - f.shipping) + '</b></div>' +
      '<div class="fin-row"><span>' + S.logiPlan(g).icon + ' 次戦への輸送費（' + S.logiPlan(g).name + '）</span><b class="bad">-' + money(f.shipping) + '</b></div>' +
      ((g.repairPaid || 0) > 0
        ? '<div class="fin-row"><span>🔧 今季ここまでの修理費</span><b class="bad">-' +
          money(g.repairPaid) + '</b></div>' : '') +
      '<div class="fin-row total"><span>差し引き</span><b class="' + (f.net >= 0 ? 'good' : 'bad') + '">' +
      (f.net >= 0 ? '+' : '') + money(f.net) + '万</b></div>' +
      '<p class="desc">※ここに賞金が加わります。賞金は順位しだいなので、' +
      'この差し引きがマイナスでも上位に入れば黒字になります。</p>' +
      '</div></div>';
    if (f.net < 0) {
      h += '<p class="note">スポンサー収入だけでは ' + money(-f.net) + '万 足りません。' +
        '順位を上げて賞金と注目度を稼ぐか、支出を見直しましょう。</p>';
    }
    return h;
  }

  /* =========================================================
     チャンピオンシップ順位表
     実際のF1と同じ配点（25-18-15-12-10-8-6-4-2-1）＋
     10位以内で完走したファステストラップに +1
     ========================================================= */
  function standings(g) {
    const rounds = g.results.filter(r => r.season === g.season);
    let h = '<div class="sub">🏆 ドライバーズランキング</div>';

    // ラウンドごとの獲得ポイントを名前で引けるようにする
    const byRound = {};
    rounds.forEach((r, i) => {
      r.rows.forEach(row => {
        byRound[row.name] = byRound[row.name] || [];
        byRound[row.name][i] = { pts: row.pts, pos: row.pos, dnf: row.dnf, fl: row.fl };
      });
    });

    /* 勝ち数などは今季の結果から数える。
       ドライバーが持っている数字は通算なので、ここに出すと年をまたいで混ざる
       （通算は「記録」のほうに出している）                              */
    const stats = {};
    rounds.forEach(r => r.rows.forEach(row => {
      const s = stats[row.name] = stats[row.name] || { wins: 0, podiums: 0, poles: 0, fastestLaps: 0 };
      if (row.grid === 1) s.poles++;
      if (row.fl) s.fastestLaps++;
      if (row.dnf) return;
      if (row.pos === 1) s.wins++;
      if (row.pos <= 3) s.podiums++;
    }));

    const rows = S.driverTable(g);
    h += '<div class="tablewrap"><table class="rank champ"><tr>' +
      '<th>#</th><th>ドライバー</th><th>チーム</th><th title="優勝">🏆</th>' +
      '<th title="表彰台">🥉</th><th title="ポールポジション">P</th>' +
      '<th title="ファステストラップ">⚡</th><th>pt</th></tr>';
    rows.forEach((r, i) => {
      const d = stats[r.name] || {};
      h += '<tr class="' + (r.isPlayer ? 'me' : '') + '"><td>' + (i + 1) + '</td>' +
        '<td class="nm">' + esc(r.name) + '</td>' +
        '<td><span class="rk-chip" style="background:' + r.color + '"></span>' + esc(r.team) + '</td>' +
        '<td>' + (d.wins || 0) + '</td><td>' + (d.podiums || 0) + '</td>' +
        '<td>' + (d.poles || 0) + '</td><td>' + (d.fastestLaps || 0) + '</td>' +
        '<td class="pt">' + r.points + '</td></tr>';
    });
    h += '</table></div>';

    h += '<div class="sub">🏭 コンストラクターズランキング</div>';
    h += '<div class="tablewrap"><table class="rank champ"><tr><th>#</th><th>チーム</th><th>pt</th></tr>';
    S.constructorTable(g).forEach((r, i) => {
      h += '<tr class="' + (r.isPlayer ? 'me' : '') + '"><td>' + (i + 1) + '</td>' +
        '<td class="nm"><span class="rk-chip" style="background:' + r.color + '"></span>' + esc(r.name) + '</td>' +
        '<td class="pt">' + r.points + '</td></tr>';
    });
    h += '</table></div>';

    // ラウンド別のポイント推移（上位ドライバーぶん）
    if (rounds.length) {
      h += '<div class="sub">📈 ラウンド別の獲得ポイント</div>';
      h += '<div class="tablewrap"><table class="rank grid"><tr><th class="nm">ドライバー</th>';
      rounds.forEach(r => { h += '<th title="' + esc(r.track) + '">R' + r.round + '</th>'; });
      h += '<th>計</th></tr>';
      rows.slice(0, 12).forEach(r => {
        h += '<tr class="' + (r.isPlayer ? 'me' : '') + '"><td class="nm">' + esc(r.name) + '</td>';
        rounds.forEach((rd, i) => {
          const c = (byRound[r.name] || [])[i];
          if (!c) { h += '<td class="dim">-</td>'; return; }
          const cls = c.dnf ? 'dnf' : c.pos === 1 ? 'gold' : c.pos <= 3 ? 'pod' : c.pts ? 'pts' : 'dim';
          h += '<td class="' + cls + '" title="' + (c.dnf ? 'リタイア' : c.pos + '位') +
            (c.fl ? ' / ファステストラップ' : '') + '">' + (c.dnf ? '×' : (c.pts || '·')) + '</td>';
        });
        h += '<td class="pt">' + r.points + '</td></tr>';
      });
      h += '</table></div>';
      h += '<p class="desc">セルの数字はその戦で得たポイント。🏆金＝優勝、緑＝表彰台、× はリタイア。</p>';
    }
    return h;
  }

  /* ---------- 特別戦の招待カード ---------- */
  function specialCard(g, sp) {
    if (!sp || !g.special) return '';
    const t = D.TRACKS[g.special.trackIndex];
    const laps = Math.max(4, Math.round(t.laps * sp.lapMul));
    return '<div class="card special"><div class="card-h">' + sp.icon + ' 特別戦の招待 — ' + esc(sp.name) + '</div>' +
      '<div class="pad">' +
      '<p class="lead">' + esc(sp.desc) + '</p>' +
      '<div class="sp-meta"><span>会場 <b>' + t.country + ' ' + esc(t.name) + '</b></span>' +
      '<span>距離 <b>' + laps + '周</b></span>' +
      '<span>エントリー費 <b>💰' + money(sp.entry) + '万</b></span></div>' +
      '<p class="note">' + esc(sp.note) + '</p>' +
      '<p class="desc">選手権のポイントには関わりませんが、参加すると1週を使います。</p>' +
      '<div class="sp-btns">' +
      '<button class="btn primary" id="specialGo"' + (g.funds < sp.entry ? ' disabled' : '') + '>' + sp.icon + ' 参加する</button>' +
      '<button class="btn" id="specialSkip">見送る</button></div>' +
      '</div></div>';
  }

  /* ---------- 全体再描画 ---------- */
  function renderAll(g, special) {
    renderTop(g);
    $('viewPanel').innerHTML = guideCard(g) + specialCard(g, special) + hubCard(g) +
                               nextRaceCard(g) + carCard(g) + driverCards(g);
    applyFolds($('viewPanel'));
    if (g.nextRace < D.RACES) drawMini(S.trackAt(g, g.nextRace));
    renderSide(g);
  }

  /* ---------- 本拠地（ここが操作の起点になる）----------
     建物を押すと、その設備の画面が開く。何が開くかは main.js が決める。 */
  function hubCard(g) {
    const sc = GP.base.scale(g);
    // レースウィークは、本拠地ではなくサーキットのパドックにいる
    const race = g.nextRace < D.RACES && g.week === GP.state.raceWeek(g, g.nextRace);
    const track = g.nextRace < D.RACES ? S.trackAt(g, g.nextRace) : null;
    const head =
      g.onGrid ? '<div class="card-h">🏁 スターティンググリッド <b class="hubrank">' +
                   esc(track ? track.name : '') + '</b></div>'
    : g.offseason ? '<div class="card-h">🌱 シーズンオフ <b class="hubrank">S' + g.season + ' 終了</b></div>'
    : race ? '<div class="card-h">🏁 パドック <b class="hubrank">' + esc(track.name) + '</b></div>'
           : '<div class="card-h">🏠 チーム本拠地 <b class="hubrank">' + esc(sc.rank) + '</b></div>';
    // 絵の広さは場所によって違う。合わせておかないと右側が空く
    const map = g.onGrid ? GP.grid : (race && !g.offseason ? GP.paddock : GP.base);
    /* 絵は「いまどこに居るか」を見せるためのもの。
       操作は下のタイルで完結する（建物を押しても同じところへ行く） */
    return '<div class="card hub">' + head +
      '<div class="pad">' +
      '<div class="basewrap"><canvas id="hubCv" width="' + map.W + '" height="' + map.H + '"></canvas>' +
      '<div class="maptags" id="hubTags"></div></div>' +
      '<div class="hublist" id="hubList"></div>' +
      '</div></div>';
  }

  /* ---------- ラリーの日程を、棒で見せる ----------
     周回のコース図の代わり。SSの長さがそのまま棒の長さになり、
     日ごとに区切る。路面の色で、どんな道かが分かる              */
  function stageMiniHTML(rally) {
    if (!GP.rally || !GP.rallydata) return '';
    const g2 = GP.app && GP.app.g;
    const seed = ((g2 && g2.season) || 1) * 97 + (((g2 && g2.nextRace) || 0)) * 13;
    const stages = GP.rally.buildStages(rally, seed);
    const maxKm = Math.max.apply(null, stages.map(s => s.km));
    let h = '<div class="stmini">';
    let day = -1;
    stages.forEach(s => {
      if (s.day !== day) {
        day = s.day;
        h += '<i class="stday">' + (day + 1) + '日目</i>';
      }
      const sf = GP.rallydata.SURFACES[s.surface] || GP.rallydata.SURFACES.gravel;
      h += '<b class="stbar" style="height:' + Math.round(18 + s.km / maxKm * 30) +
           'px;background:' + sf.color + '"' +
           ' title="SS' + s.n + ' ' + esc(s.name) + ' ' + s.km.toFixed(1) + 'km"></b>';
    });
    return h + '</div>';
  }

  /* ---------- ログ ---------- */
  /* =======================================================
     シリーズごとの言い換え

     開発のデータ側（PART_CATS など）は state.applyWords が
     まるごと入れ替える。けれど画面の説明文には、
     「パワーユニットの購入」のように地の文へ書いた言葉が残る。
     そこだけを、出す直前に置き換える。

     置き換えるのは、ほかの意味に取りようのない語だけ。
     「コーナー」のような一般語には手を出さない                */
  const RWORDS = [
    ['パワーユニット', 'エンジン'],
    ['エアロダイナミクス', 'デフと旋回'],
    ['ギアボックス', 'トランスミッション'],
    ['サーキット', 'ラリー'],
    ['スターティンググリッド', 'スタート順'],
    ['グリッド', 'スタート順'],
    ['ピットレーン', 'サービスパーク'],
    ['ピット作業', 'サービス作業'],
    ['ピットストップ', 'サービス'],
    ['フォーミュラ', 'ラリー']
  ];
  function rword(t) {
    if (!GP.rallyLook || typeof t !== 'string') return t;
    let out = t;
    for (let i = 0; i < RWORDS.length; i++) out = out.split(RWORDS[i][0]).join(RWORDS[i][1]);
    return out;
  }

  function log(g, s, type) {
    s = rword(s);
    g.log.push({ s: '[S' + g.season + ' W' + g.week + '] ' + s, t: type || '' });
    if (g.log.length > 400) g.log.splice(0, g.log.length - 400);
  }

  /* ---------- トースト ---------- */
  function toast(text, type) {
    if (GP.sound) {
      if (type === 'bad') GP.sound.play('bad', 300);
      else if (type === 'warn') GP.sound.play('warn', 300);
    }
    const el = document.createElement('div');
    el.className = 'toast ' + (type || '');
    el.innerHTML = rword(text);
    $('toastLayer').appendChild(el);
    setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 400); }, 2200);
  }

  /* ---------- 数値ポップ ---------- */
  function pop(text, type) {
    const el = document.createElement('div');
    el.className = 'numpop ' + (type || '');
    el.textContent = text;
    el.style.left = (40 + Math.random() * 20) + '%';
    $('toastLayer').appendChild(el);
    setTimeout(() => el.remove(), 1400);
  }

  /* ---------- モーダル ---------- */
  function modal(title, body, buttons, opts) {
    opts = opts || {};
    const m = $('modal');
    /* 同じ窓を描き直すとき（雇ったあとの人事など）は、見ていた場所を保つ。
       毎回いちばん上に戻ると、どこを見ていたのか分からなくなる  */
    const same = /show/.test(m.className) && $('modalTitle').innerHTML === rword(title);
    const keep = same ? $('modalBody').scrollTop : 0;
    m.className = 'show' + (opts.wide ? ' wide' : '');
    $('modalTitle').innerHTML = rword(title);
    paintModalFunds(null);
    $('modalBody').innerHTML = rword(body);
    if (keep) $('modalBody').scrollTop = keep;
    const bar = $('modalBtns');
    bar.innerHTML = '';
    (buttons || [{ label: '閉じる', fn: closeModal }]).forEach(b => {
      const el = document.createElement('button');
      el.className = 'btn ' + (b.cls || '');
      el.innerHTML = b.label;
      el.disabled = !!b.disabled;
      el.onclick = b.fn;
      bar.appendChild(el);
    });
    sectionize($('modalBody'));
    /* ---- ✕ は、画面を開くたびに素の状態へ戻す ----
       いくつかの画面は「✕＝この選択」と割り当てて、
       選び終わったら元に戻す約束になっていた。
       ところがボタンで選んだときは戻し忘れていて、
       その手がそのまま次の画面へ持ち越されていた。
       乗っ取られた先（シーズン終了・来季へ・サマーブレイクの結果）では、
       ✕ を押しても関係のない昔の処理が走るだけで、画面は閉じなかった。
       割り当てたい画面は U.modal のあとで付け直す（順番はそのまま効く） */
    const x = $('modalClose');
    if (x) {
      x.onclick = closeModal;
      // 閉じさせない場面は、✕ そのものを出さない（押せるのに効かない、をなくす）
      x.style.display = opts.noClose ? 'none' : '';
    }
    /* 直前に押されたコマンドがあれば、この画面の持ち主として控える。
       無ければ持ち主なし（本拠地の札などから開かれた画面）。
       こうしておかないと、古い控えを戻り先として出してしまう      */
    if (GP.app) {
      GP.app.lastCmd = GP.app.pendingCmd || null;
      GP.app.pendingCmd = null;
    }
    grabFocus('#modal .modal-box', 'modal');
    return $('modalBody');
  }

  /* ---- 長いモーダルを、たたんだり飛んだりできるようにする ----
     見出し（.sub）から次の見出しまでを一区画として包み、
     上に飛び先の並びを出す。見出しは触るとたためる。
     短いモーダルには何もしない。                                  */
  function sectionize(body) {
    if (!body) return;
    const kids = Array.prototype.slice.call(body.children);
    const subs = kids.filter(el => el.classList && el.classList.contains('sub') &&
                                   !el.classList.contains('small'));
    if (subs.length < 2) return;
    // 1画面半に収まるものは、そのままのほうが読みやすい
    if (body.scrollHeight < body.clientHeight * 1.5) return;

    subs.forEach(h => {
      const sec = document.createElement('div');
      sec.className = 'msec';
      h.parentNode.insertBefore(sec, h);
      sec.appendChild(h);
      let n = sec.nextSibling;
      while (n && !(n.classList && n.classList.contains('sub') &&
                    !n.classList.contains('small'))) {
        const nx = n.nextSibling;
        sec.appendChild(n);
        n = nx;
      }
      h.classList.add('msec-h');
      h.setAttribute('role', 'button');
      h.onclick = () => { sec.classList.toggle('closed'); };
    });

    // 飛び先の並び。上に貼りついて、いまどこに居るかが分かる
    const secs = Array.prototype.slice.call(body.querySelectorAll('.msec'));
    const nav = document.createElement('div');
    nav.className = 'msecbar';
    /* どの区画を開けているのかを、並びのほうにも出す */
    const paint = () => {
      secs.forEach((sec, i) => {
        const b = nav.children[i];
        if (b) b.className = sec.classList.contains('closed') ? '' : 'on';
      });
    };
    /* 一度に開いているのはひとつだけ。
       全部開いていたころは、設計室で最初の選択肢まで
       1,231px（画面2枚弱）スクロールさせていた      */
    const openOnly = (sec) => {
      secs.forEach(x => { if (x !== sec) x.classList.add('closed'); });
      sec.classList.remove('closed');
      paint();
    };
    secs.forEach((sec, i) => {
      const b = document.createElement('button');
      /* 見出しに付いている数の札（2人／力 2.0 など）は、飛び先の名前には要らない。
         入れたままだと札6つで画面の3分の1を使っていた            */
      const lab = sec.firstChild.cloneNode(true);
      Array.prototype.forEach.call(lab.querySelectorAll('.gsum,.slotchip,.grp-n,.foldnote'),
        e => { if (e.parentNode) e.parentNode.removeChild(e); });
      b.textContent = (lab.textContent || '').trim();
      b.onclick = () => {
        openOnly(sec);
        body.scrollTop = Math.max(0, sec.offsetTop - nav.offsetHeight - 4);
        /* 並びは貼りつくし、閉じたひょうしで上の高さも変わる。
           計算で当てに行くと、見出しが画面の上に逃げる。
           置いてから実寸を測って、行き過ぎたぶんを戻す   */
        requestAnimationFrame(() => {
          const d = sec.getBoundingClientRect().top -
                    (nav.getBoundingClientRect().bottom + 4);
          if (Math.abs(d) > 2) body.scrollTop += d;
        });
      };
      nav.appendChild(b);
      /* 見出しを触ったときも、並びの表示を合わせる */
      const was = sec.firstChild.onclick;
      sec.firstChild.onclick = () => { if (was) was(); paint(); };
    });
    body.insertBefore(nav, secs[0]);
    /* 開いて始めるのは最初の区画だけ */
    openOnly(secs[0]);
  }
  /* =======================================================
     継手（噛み合いの一組）

     車の部位どうしも、人のグループどうしも、
     「両方が育っていて初めて効く」という同じ形をしている。
     どちらか一方をいくら厚くしても、細いほうで止まる。

     それを絵で言うために、左右に相手を置き、あいだを継手でつなぐ。
       ・丸の大きさ … その側の充実ぶり
       ・下の目盛り … 同じ物差しに載せた比較（丸だけでは差が潰れるため）
       ・継手の詰まり … いま出ている効き
       ・切れ目 … まだ届いていないぶん
     細いほうを警告色にしてあるので、犯人は読まなくても分かる。
     ======================================================= */
  function coupling(o) {
    const W = 196, H = 76, CY = 23;
    const ax = 26, bx = W - 26;
    const ratio = Math.max(0, Math.min(1, o.ratio || 0));
    const rOf = v => 8 + Math.max(0, Math.min(1, v)) * 11;
    const ra = rOf(o.aFill), rb = rOf(o.bFill);
    const aWeak = !!o.aWeak;

    const x0 = ax + ra + 4, x1 = bx - rb - 4;
    const span = Math.max(8, x1 - x0);
    const fill = span * Math.max(0.03, ratio);
    let h = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="cpl" role="img">';
    h += '<rect x="' + x0.toFixed(1) + '" y="' + (CY - 5) + '" width="' + span.toFixed(1) +
         '" height="10" rx="5" class="cpl-slot"></rect>';
    h += '<rect x="' + x0.toFixed(1) + '" y="' + (CY - 5) + '" width="' + fill.toFixed(1) +
         '" height="10" rx="5" class="cpl-fill' + (o.on ? ' on' : '') + '"></rect>';
    if (ratio < 0.97) {
      const gx = x0 + fill;
      h += '<path d="M' + gx.toFixed(1) + ' ' + (CY - 9) + 'L' + gx.toFixed(1) + ' ' + (CY + 9) +
           '" class="cpl-cut"></path>';
    }
    const disc = (cx, r, ic, weak, col) =>
      '<circle cx="' + cx + '" cy="' + CY + '" r="' + r.toFixed(1) + '" class="cpl-d' +
        (weak ? ' weak' : '') + '" style="fill:' + col + '"></circle>' +
      '<text x="' + cx + '" y="' + (CY + 4.5) + '" class="cpl-ic">' + ic + '</text>';
    h += disc(ax, ra, o.aIcon, aWeak, o.aColor) + disc(bx, rb, o.bIcon, !aWeak, o.bColor);

    const GW = 44, GY = 48;
    const gauge = (cx, v, weak) => {
      const gx = cx - GW / 2;
      const w = GW * Math.max(0.02, Math.min(1, v));
      return '<rect x="' + gx + '" y="' + GY + '" width="' + GW + '" height="6" rx="3" class="cpl-gs"></rect>' +
        '<rect x="' + gx + '" y="' + GY + '" width="' + w.toFixed(1) + '" height="6" rx="3" class="cpl-gf' +
        (weak ? ' weak' : '') + '"></rect>';
    };
    h += gauge(ax, o.aFill, aWeak) + gauge(bx, o.bFill, !aWeak);
    h += '<text x="' + ax + '" y="' + (H - 4) + '" class="cpl-lb' + (aWeak ? ' weak' : '') +
         '" text-anchor="middle">' + esc(o.aName) + '</text>' +
         '<text x="' + bx + '" y="' + (H - 4) + '" class="cpl-lb' + (!aWeak ? ' weak' : '') +
         '" text-anchor="middle">' + esc(o.bName) + '</text>';
    return h + '</svg>';
  }

  /* ---- ホームの長いカードを畳む ----
     横向きのスマートフォンでは、ホームの左の列は 243px しか見えないのに
     中身は 1,610px あった。大きなカードは畳んでおいて、
     見たい人が見出しを押したときだけ開く。
     どれを開いていたかは端末に覚えておく（毎回たたみ直させない） */
  const FOLD_KEY = 'gp-open-cards';
  let openCards = null;
  function foldState() {
    if (openCards) return openCards;
    try { openCards = JSON.parse(localStorage.getItem(FOLD_KEY) || '{}') || {}; }
    catch (e) { openCards = {}; }
    return openCards;
  }
  function applyFolds(root) {
    const st = foldState();
    (root || document).querySelectorAll('.card.foldable').forEach(c => {
      const k = c.getAttribute('data-fold');
      c.classList.toggle('open', !!st[k]);
    });
  }
  document.addEventListener('click', function (e) {
    const h = e.target && e.target.closest ? e.target.closest('.card.foldable > .card-h') : null;
    if (!h) return;
    const c = h.parentElement;
    const k = c.getAttribute('data-fold');
    const st = foldState();
    st[k] = !st[k];
    c.classList.toggle('open', !!st[k]);
    try { localStorage.setItem(FOLD_KEY, JSON.stringify(st)); } catch (e2) {}
    if (GP.sound) GP.sound.play('tap');
  });

  function closeModal() { $('modal').className = ''; giveBack('modal'); }

  /* ---- ヘルプへの飛び札 ----
     仕組みの説明は「遊びかた」に集めてある。
     使う場所には1行だけ残し、続きを読みたい人だけがここから飛ぶ。
     押したときの行き先は data-help に入れておき、
     下の1本の受け口でまとめて拾う（画面ごとに配線しないで済む） */
  /* 「くわしく」だけでは、押した先に何があるのか分からない。
     行き先の見出しをそのまま札にする（情報の匂い）        */
  function helpName(key) {
    const ts = (GP.app && GP.app.HELP_TOPICS) || [];
    const t = ts.filter(x => x.key === key)[0];
    return t ? t.name : 'くわしく';
  }
  function helpLink(key, label) {
    return '<button class="hp-more" data-help="' + key + '">❓ ' +
           (label || helpName(key)) + '</button>';
  }
  document.addEventListener('click', function (e) {
    const b = e.target && e.target.closest ? e.target.closest('[data-help]') : null;
    if (!b) return;
    e.preventDefault();
    const fn = (GP.app && GP.app.cmdHelp) || null;
    if (fn) fn(b.getAttribute('data-help'));
  });

  /* ---- 決める場面の小窓 ----
     モーダルの上に重ねる。下の画面は作り直さないので、
     閉じればさっき見ていたところへそのまま戻ってくる。
     長い画面の底まで下りていってボタンを押す、という往復が要らなくなる */
  /* ---- どこを触っているのかを、装置にも伝える ----
     暗幕で見た目は際立っていても、focus は後ろの画面に残ったままだった。
     キーボードと読み上げにとっては「まだ後ろに居る」ことになる。
     開いたら中へ移し、閉じたら開いた場所へ返す            */
  let focusBack = { modal: null, pop: null };
  function grabFocus(boxSel, which) {
    const box = document.querySelector(boxSel);
    if (!box) return;
    focusBack[which] = document.activeElement;
    box.setAttribute('tabindex', '-1');
    try { box.focus({ preventScroll: true }); } catch (e) { box.focus(); }
  }
  function giveBack(which) {
    const el = focusBack[which];
    focusBack[which] = null;
    const put = t => { try { t.focus({ preventScroll: true }); } catch (e) { t.focus(); } };
    if (el && el.isConnected && typeof el.focus === 'function') return put(el);
    /* 押した札そのものが描き直されて消えていることがある。
       そのときは、せめて同じ層（開いているモーダル）へ返す。
       何も無ければ触らない——body へ飛ばすと画面が上まで戻ってしまう */
    const m = $('modal');
    if (which === 'pop' && m && /show/.test(m.className)) {
      const box = m.querySelector('.modal-box');
      if (box) { box.setAttribute('tabindex', '-1'); put(box); }
    }
  }

  function popup(title, body, buttons, opts) {
    opts = opts || {};
    const m = $('pop');
    const same = /show/.test(m.className) && $('popTitle').innerHTML === rword(title);
    const keep = same ? $('popBody').scrollTop : 0;
    m.className = 'show' + (opts.wide ? ' wide' : '');
    $('popTitle').innerHTML = rword(title);
    $('popBody').innerHTML = rword(body);
    if (keep) $('popBody').scrollTop = keep;
    const bar = $('popBtns');
    bar.innerHTML = '';
    (buttons || [{ label: '閉じる', fn: closePopup }]).forEach(b => {
      const el = document.createElement('button');
      el.className = 'btn ' + (b.cls || '');
      el.innerHTML = b.label;
      el.disabled = !!b.disabled;
      el.onclick = b.fn;
      bar.appendChild(el);
    });
    grabFocus('#pop .pop-box', 'pop');
    return $('popBody');
  }
  function closePopup() {
    const m = $('pop');
    if (m) m.className = '';
    giveBack('pop');
  }
  function popupOpen() {
    const m = $('pop');
    return !!m && /show/.test(m.className);
  }

  return { renderAll, hubCard, puLine, partIcon, renderTop, renderSide, log, rword, toast, pop, modal, closeModal,
           popup, closePopup, popupOpen, coupling, helpLink,
           money, esc, paintModalFunds, driverCard, drawMini, partRow, skillChips, stars, partTraitChips, face, standings, finance, $ };
})();
