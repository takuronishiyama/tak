/* =========================================================
   ゲーム本体：週の進行・各コマンド・レース進行
   ========================================================= */
window.GP = window.GP || {};

(function () {
  'use strict';
  const D = GP.data, S = GP.state, U = GP.ui, R = GP.race, RV = GP.raceview;
  const $ = id => document.getElementById(id);
  const money = U.money, esc = U.esc;
  let g = null;

  /* =======================================================
     画面ごとのモジュール
     main.js がひとつのファイルとして大きくなりすぎたので、
     画面の単位で src/screens/ に切り出している。
     切り出したコードは中身を変えていない。かわりに、
     ほかの画面から借りている名前だけを link() で受け取る。

     A は、その受け渡しのための場所。
     ・各モジュールは自分の api を A に生やす
     ・main.js が持っているものも A に載せる
     ・そのあと全モジュールの link() を呼ぶと、名前がつながる
     g だけは持ち替えが起きるので、syncG() で配り直す。
     ======================================================= */
  const A = {};
  const SCREENS = [];

  function installScreens() {
    Object.keys(GP.screens || {}).forEach(k => {
      const m = GP.screens[k](A);
      SCREENS.push(m);
      Object.keys(m.api).forEach(n => { A[n] = m.api[n]; });
    });
    // main.js 側に残っているもの
    const mine = {
      $: $, money: money, esc: esc, bindPick: bindPick, endWeek: endWeek,
      render: render, capSpend: capSpend, levelCheck: levelCheck,
      staffExp: staffExp, staffExpAll: staffExpAll,
      interiorHTML: interiorHTML, paintInterior: paintInterior,
      cmdRest: cmdRest,
      isRaceWeek: isRaceWeek, rivalTrends: rivalTrends,
      nextSeason: nextSeason, gameOver: gameOver, announceGen: announceGen,
      syncG: syncG
    };
    Object.keys(mine).forEach(n => { A[n] = mine[n]; });
    SCREENS.forEach(m => m.link());
    /* ヘルプの飛び札（ui.js の受け口）から呼べるようにしておく。
       画面ごとに配線しないで済ませるための、ただ1本の口 */
    GP.app = A;
    syncG();
  }
  /* g を持ち替えたら、各画面にも配り直す */
  function syncG() {
    /* 言い回しはシリーズで変わる。g を持ち替えたこの瞬間に入れ替える */
    S.applyWords(g);
    SCREENS.forEach(m => m.setG(g));
  }

  /* =======================================================
     週の進行
     ======================================================= */
  /* レース週かどうか。「ちょうどその週」ではなく「その週以降」で見る。
     何かの拍子に週を跨いでしまった保存データでも、決勝に行けるようにする
     （以前は === だったため、跨ぐと二度とレースに行けなくなっていた）  */
  /* ---- 縦向きのときだけ出る案内 ----
     一度閉じたら、その端末では二度と出さない。
     閉じ忘れると毎画面 60px を取り続けていたので、
     読むだけの時間が過ぎたら自分から引っ込む（そのときも覚える） */
  (function () {
    const tip = document.getElementById('rotateTip');
    const x = document.getElementById('rotateTipX');
    if (!tip || !x) return;
    const done = () => {
      if (tip.style.display === 'none') return;
      tip.style.display = 'none';
      try { localStorage.setItem('gp-rotate-ok', '1'); } catch (e) {}
      measureTop();
    };
    try { if (localStorage.getItem('gp-rotate-ok')) tip.style.display = 'none'; } catch (e) {}
    x.onclick = done;
    setTimeout(done, 9000);
  })();

  /* ---- 上部バーの高さを、CSS に渡す ----
     お知らせの札を「だいたいこのへん」で下げていたので、
     案内が1本増えたスマートフォンでは、
     出たお知らせが資金や研究の数字にかぶっていた。
     決め打ちをやめて、実際に測った高さのぶんだけ下げる。      */
  function measureTop() {
    const bar = document.querySelector('.topbar');
    if (!bar) return;
    const b = bar.getBoundingClientRect().bottom;
    document.documentElement.style.setProperty('--topH', Math.max(0, Math.round(b)) + 'px');
  }
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(measureTop);
    const bar = document.querySelector('.topbar');
    if (bar) ro.observe(bar);
    const tip2 = document.getElementById('rotateTip');
    if (tip2) ro.observe(tip2);
  }
  window.addEventListener('resize', measureTop);
  window.addEventListener('orientationchange', () => setTimeout(measureTop, 120));
  measureTop();

  /* 遊びかた。どの画面からでも、上部バーの ❓ で開く */
  (function () {
    const hb = document.getElementById('tHelp');
    if (hb) hb.onclick = () => A.cmdHelp();
  })();

  function isRaceWeek() { return g.nextRace < D.RACES && g.week >= S.raceWeek(g, g.nextRace); }

  function endWeek() {
    A.crunchConsume(true);
    // 固定費
    const cost = S.weeklyCost(g);
    g.funds -= cost;
    if (g.funds < 0) {
      U.log(g, '⚠️ 資金が底をついた！（' + money(g.funds) + '万）', 'bad');
      U.toast('⚠️ 資金がマイナスです！', 'bad');
      if (g.funds < -20000) return gameOver();
    }
    /* 製造方針が「予備も回す」なら、毎週すこしずつ組み上がる。
       思い出したときに買う一台ではなく、方針の結果として増える  */
    {
      const sp = S.tickSpare(g);
      if (sp && sp.done) {
        U.log(g, '🧰 予備が1台 組み上がった（いま ' + sp.now + ' / ' + D.SPARE.max +
          '）。壊した週末に載せ替えられる', 'good');
        U.toast('🧰 予備が組み上がった（' + sp.now + '台）', 'good');
      }
    }
    /* 煮詰めも、つなぎ込みと同じく部門の毎週の仕事。
       上限に届いたら、そこではじめてプレイヤーの判断が要る    */
    {
      const ai = S.autoImprove(g);
      if (ai) {
        g.lastImp = ai;
        if (ai.total >= 1.0) {
          U.log(g, '🏭 工房がパーツを煮詰めた（' +
            ai.rows.map(r => r.icon + r.name + ' +' + r.gain.toFixed(1)).join('／') +
            '）', 'good');
        }
        /* 上限に届いた瞬間だけは、はっきり知らせる。
           ここが「作るか、⚡イノベーションか」を決める場面   */
        if (ai.hitCap.length) {
          U.log(g, '🔩 ' + ai.hitCap.join('・') + ' が器の上限に届いた。' +
            'ここから先は、作り直すか、⚡イノベーションで器そのものを広げるか。' +
            '🏗️施設を伸ばしても器は広がる', 'warn');
          U.toast('🔩 ' + ai.hitCap[0] + ' が上限に届いた', 'warn');
        }
      }
    }
    /* つなぎ込みは、技術部門が黙って進めている。
       以前はこれを毎週プレイヤーに押させていたが、
       準備週は3週しかなく、押しても煮詰めるとの区別がつかなかった。
       週に一度ここで進めて、報告だけを日誌に残す                */
    {
      const ai = S.autoIntegrate(g);
      if (ai) {
        g.lastInt = ai;
        /* 毎週おなじ行が積むと読まれなくなるので、
           まとまった週だけ書く。それ以外は画面の数字で見せる   */
        if (ai.total >= 1.0) {
          U.log(g, '🔗 技術部門がつなぎ込みを進めた（' +
            ai.rows.map(r => r.icon + r.name + ' +' + r.gain.toFixed(1)).join('／') +
            '）', 'good');
        }
      }
    }
    // パーツを煮詰めきると、マシンそのものが次の世代へ進む
    const up = S.tryAdvanceGen(g);
    if (up) announceGen(up);
    // 研究ポイントの自然増
    /* 解析部門の厚みに丸ごと比例させていたので、
       人を入れるほど「何もしなくても溜まる」量が増え、
       中盤以降は入りの半分がそのまま余っていた。
       部門の効きは、週を使う「📊 データ解析」のほうへ寄せる    */
    g.rp += 2 + Math.round(S.analystPower(g) * 0.45);
    // ライバルも毎週マシンを煮詰めている
    S.developRivals(g);
    // 講習に出している人が、そろそろ戻ってくる
    S.tickSchool(g).forEach(d => {
      U.log(g, d.course.icon + ' ' + d.name + ' が「' + d.course.name + '」から戻った（技能 +' +
        d.up + (d.trait ? '／' + d.trait.icon + d.trait.name + ' を身につけた' : '') +
        (d.fia ? '／競技団体との関係 +' + d.fia : '') + '）', 'good');
      U.toast(d.course.icon + ' ' + d.name + ' が戻った（技能 +' + d.up + '）', 'good');
    });
    // こちらが配っているなら、渡したぶんが毎週相手に届く
    const gave = S.tickCustomers(g);
    if (gave.length) {
      const big = gave.filter(x => x.step >= 1.0);
      if (big.length) {
        U.log(g, '🔌 ' + big.map(x => x.team).join('・') +
          ' に回した最新仕様が仕上がった（先方の直線 +' +
          big.map(x => x.step.toFixed(1)).join('／') + '）', 'warn');
      }
    }
    // 供給を受けているなら、供給元が伸ばしたぶんが降りてくる
    const eng = S.tickEngine(g);
    if (eng > 0) {
      U.log(g, '🔌 ' + g.engine.team + ' が持ち込んだ最新仕様が回ってきた（性能 +' +
        eng.toFixed(1) + ' → ' + Math.round(g.equipped.pu.power) + '）', 'good');
    }
    // どこかのチームが何かを掘り当てていたら、そのぶんの報せを出す
    (g.innovLog || []).forEach(n => {
      // 秒数が分からないもの（古いデータ）は、無理に 0.00 秒と書かない
      const amt = n.sec > 0 ? ' 1周あたり約 ' + n.sec.toFixed(2) + '秒 速くなった' : '';
      U.log(g, n.copyOf
        ? '🔬 ' + n.team + ' が ' + n.copyOf + ' の「' + n.what + '」を写してきた。' + amt
        : '🔬 ' + n.team + ' が「' + n.what + '」を投入！' + amt, 'warn');
      U.toast('🔬 ' + n.team + (n.copyOf ? 'も「' : '「') + n.what + '」', 'warn');
    });
    g.innovLog = [];
    // FIA の裁定。掘り当てたものが、そのまま認められるとは限らない
    const tds = g.tdLog || [];
    g.tdLog = [];
    tds.forEach(t => {
      if (t.mine) {
        U.log(g, '⚖️ 「' + t.what + '」について FIA から照会があったが（' + t.why +
          '）、オーナーの顔が利いて不問に付された。', 'good');
        S.pushNews(g, 'tdSafe', t.what);
        U.toast('⚖️ 「' + t.what + '」は不問に', 'good');
      } else if (t.dismissed) {
        U.log(g, '⚖️ ' + t.team + ' の「' + t.what + '」に照会（' + t.why +
          '）。しかし不問に付され、そのまま使い続ける。', 'warn');
      } else {
        U.log(g, '⚖️ FIA が ' + t.team + ' の「' + t.what + '」に裁定（' + t.why +
          '）。次戦から使えなくなり、1周あたり約 ' + t.sec.toFixed(2) + '秒 を失った', 'good');
        U.toast('⚖️ ' + t.team + '「' + t.what + '」が使用禁止に', 'good');
      }
    });
    // 下部組織の若手が育つ
    S.growYouth(g);
    // コンディション変動（放っておけば平常に戻る。悪循環にはまり込まないように）
    const drift = d => { d.form = S.clamp(d.form + (100 - d.form) * 0.14 + S.rnd(-4.5, 5), 62, 122); };
    g.drivers.forEach(d => { drift(d); levelCheck(d); });
    g.rivals.forEach(t => t.drivers.forEach(drift));   // ライバルも同じ条件で
    // ファンの自然減と、話題の風化
    g.fans = Math.max(120, g.fans - Math.round(g.fans * 0.006));
    S.addHype(g, -(g.hype || 0) * 0.035);

    if (g.debrief > 0) g.debrief--;   // 反省会ができるのはレースの次の週まで
    g.yardDone = [];             // 週が変われば、また声をかけて回れる
    GP.base.setYard(isRaceWeek() || g.offseason ? [] : A.yardPeople());
    GP.base.invalidate();
    g.week++;
    g.special = null;
    offerSpecial();
    offerSponsor();

    if (g.week > S.seasonWeeks(g)) return seasonEnd();
    // シーズンの折り返し。工場ごと閉める2週間
    if (S.inSummer(g, g.week) && g.summerSeason !== g.season) { S.save(g); return doSummerBreak(); }
    S.save(g);
    render();
    if (isRaceWeek()) U.toast('🏁 今週はレースウィーク！', 'good');
    // 審議が来ていれば、その週はそれが出来事になる
    if ((g.tdPending || []).length) return askDirective();
    // 週の終わりの出来事。選ばせるものが出なければ、流れるものを1つ
    if (!choiceEvent()) randomEvent();
  }

  /* =======================================================
     サマーブレイク
     シーズンの折り返しに、工場ごと閉める2週間。
     実際のF1と同じで、ここは走ることも作ることもできない。
     どう過ごすかだけを決めて、後半戦へ向かう。
     ======================================================= */
  const SUMMER_PLANS = [
    { key: 'rest', icon: '🏖️', name: '全員で休む',
      desc: 'ファクトリーの鍵を閉める。誰も何もしない2週間',
      note: 'ドライバーの調子が大きく戻り、スタッフも頭が冴える' },
    { key: 'camp', icon: '🏕️', name: '合同合宿を張る',
      desc: '休みのあいだにドライバーを鍛える。費用がかかる',
      note: '2人の能力が伸びる。ただし休養にはならない' },
    { key: 'work', icon: '🏭', name: 'こっそり手を動かす',
      desc: '閉めたことにして、裏で手を動かす',
      note: 'パーツは伸びるが、人は休めない。見つかれば裁定が待っている' }
  ];

  function doSummerBreak() {
    g.summerSeason = g.season;
    const camp = Math.round(1800 + g.fans * 0.06);
    const rows = SUMMER_PLANS.map(p2 => {
      const cost = p2.key === 'camp' ? camp : 0;
      return {
        label: p2.icon + ' ' + p2.name,
        sub: p2.desc + '<br><em>' + p2.note + '</em>',
        cost: cost,
        disabled: cost > 0 && g.funds < cost,
        fn: () => runSummer(p2.key, cost)
      };
    });
    let body = '<div class="racehead"><b>🏖️ サマーブレイク</b>' +
      '<span>第' + S.SUMMER_AT + '戦まで終了</span></div>' +
      '<p class="lead">シーズンの折り返し。規則で、これから' +
      '<b>' + S.SUMMER_WEEKS + '週間</b>はファクトリーを閉めなければなりません。' +
      '走れず、作れず。<br>この2週間をどう使いますか。</p>' +
      '<div class="pick">';
    rows.forEach((r, i) => {
      body += '<button class="pickbtn" data-k="sb:' + i + '"' + (r.disabled ? ' disabled' : '') + '>' +
        '<span class="pb-body"><b>' + r.label + '</b><small>' + r.sub + '</small></span>' +
        '<span class="pb-cost">' + (r.cost ? '💰' + money(r.cost) + '万' : '費用なし') + '</span></button>';
    });
    body += '</div>';
    U.modal('🏖️ サマーブレイク', body, [], { wide: true, noClose: true });
    Array.prototype.forEach.call($('modalBody').querySelectorAll('[data-k^="sb:"]'), b => {
      b.onclick = () => { rows[+b.dataset.k.slice(3)].fn(); };
    });
  }

  function runSummer(key, cost) {
    const out = [];
    g.funds -= cost;
    if (key === 'rest') {
      g.drivers.forEach(d => {
        const p2 = S.persOf(d);
        const up = Math.round(S.rnd(14, 24) * p2.rest);
        d.form = S.clamp(d.form + up, 62, 124);
        out.push(d.name + ' 調子 +' + up);
      });
      staffExpAll(14);
      S.addHype(g, -2);
      out.push('スタッフ全員に経験 +14');
    } else if (key === 'camp') {
      g.drivers.forEach(d => {
        const ks = ['speed', 'technique', 'stamina', 'mental'];
        const got = [];
        ks.forEach(k => {
          const up = S.rnd(1.2, 3.4);
          d[k] = S.clamp(d[k] + up, 1, 199);
          got.push({ speed: '速さ', technique: '技術', stamina: '体力', mental: '精神' }[k] +
                    ' +' + up.toFixed(1));
        });
        d.form = S.clamp(d.form + S.rnd(-2, 6), 62, 122);
        out.push(d.name + '：' + got.join('／'));
      });
      staffExpAll(6);
    } else {
      // 閉めたことにして手を動かす。見つかれば裁定が待っている
      let gained = 0;
      D.PART_CATS.forEach(c => {
        const p2 = g.equipped[c.key];
        if (!p2 || (c.key === 'pu' && p2.supplied)) return;
        const up = 3.2 * (1 + S.devPower(g) * 0.10);
        p2.power = Math.round((p2.power + up) * 10) / 10;
        gained += up;
      });
      out.push('パーツの性能 合計 +' + gained.toFixed(1));
      g.drivers.forEach(d => {
        const dn = Math.round(S.rnd(4, 10));
        d.form = S.clamp(d.form - dn, 62, 122);
        out.push(d.name + ' 調子 -' + dn);
      });
      if (Math.random() < 0.34) {
        const fine = Math.round(2600 + g.fans * 0.08);
        g.funds -= fine;
        S.addHype(g, -6);
        out.push('⚖️ 休止期間の作業が発覚。制裁金 -' + money(fine) + '万／注目度 -6');
      } else {
        out.push('⚖️ 今回は誰にも気づかれなかった');
      }
    }
    // 2週間を消化して、後半戦へ
    g.week = S.summerTo(g) + 1;
    g.yardDone = [];
    S.save(g);
    const p3 = SUMMER_PLANS.find(x => x.key === key);
    U.modal(p3.icon + ' ' + p3.name,
      '<p class="lead">' + S.SUMMER_WEEKS + '週間が過ぎ、後半戦が始まります。</p>' +
      '<div class="rewardbox">' + out.map(x => '<div>' + esc(x) + '</div>').join('') + '</div>',
      [{ label: '後半戦へ', cls: 'primary', fn: () => {
        U.closeModal();
        U.log(g, '🏖️ サマーブレイク：' + p3.name, 'good');
        render();
        if (isRaceWeek()) U.toast('🏁 今週はレースウィーク！', 'good');
      } }], { wide: true });
    GP.sound.play('good');
  }

  /* チームが何をしたかを、関わったスタッフの経験にする */
  function staffExp(typeKey, amount) {
    reportStaffUps(S.addStaffExp(g, typeKey, amount));
  }
  function staffExpAll(amount) {
    reportStaffUps(S.addStaffExpAll(g, amount));
  }
  function reportStaffUps(ups) {
    (ups || []).forEach(u => {
      const tail = u.capped ? '（もう伸びしろがない）' : '';
      U.log(g, '⭐ ' + u.name + ' が Lv.' + u.lv + ' に上がった（技能 +' + u.gained + ' → ' +
               u.skill + '）' + tail, 'good');
      if (u.learned) {
        U.log(g, '🎓 ' + u.name + ' が「' + u.learned.name + '」を身につけた。', 'good');
        U.toast('🎓 ' + u.name + '「' + u.learned.name + '」', 'good');
      }
      GP.sound.play('levelup', 160);
    });
  }

  /* 開発と設備への支出を、今季の予算に記録する。
     上限を超えても止めはしないが、シーズン明けに罰金と風洞時間の削減が来る */
  let capWarned = false;
  function capSpend(amount) {
    const before = S.capSpent(g);
    S.spendCapped(g, amount);
    const cap = S.costCap(g);
    if (before <= cap && S.capSpent(g) > cap && !capWarned) {
      capWarned = true;
      U.log(g, '🧾 今季の予算上限（' + money(cap) + '万）を超えた。' +
               'シーズン明けに超過分の' + Math.round(D.COST_CAP_FINE * 100) + '%が罰金となり、' +
               '翌年の風洞時間も削られる。', 'bad');
      U.toast('🧾 予算上限を超えました', 'bad');
    }
  }

  function levelCheck(d) {
    while (d.exp >= 40 * d.expLv) {
      d.exp -= 40 * d.expLv;
      d.expLv++;
      const keys = ['speed', 'technique', 'stamina', 'mental'];
      const up = {};
      keys.forEach(k => { const v = S.rint(1, 4); d[k] = S.clamp(d[k] + v, 1, 199); up[k] = v; });
      d.salary = Math.round((d.speed + d.technique + d.stamina + d.mental) / 4 * 0.95 + 18);
      U.log(g, '⭐ ' + d.name + ' がレベルアップ！ (Lv.' + d.expLv + ')', 'good');
      U.pop('⭐ ' + d.name + ' Lv.' + d.expLv, 'good');
      GP.sound.play('levelup', 200);
      // レベルアップでスキルを閃くことがある
      const room = (d.skills || []).length < S.SKILL_MAX;
      if (room && Math.random() < 0.32) {
        const cand = S.learnableSkills(d);
        if (cand.length) {
          const sk = S.pick(cand);
          S.teachSkill(d, sk.key);
          U.log(g, '🎓 ' + d.name + ' がスキル「' + sk.name + '」を習得！', 'good');
          U.toast('🎓 ' + d.name + ' が ' + sk.icon + sk.name + ' を習得！', 'good');
        }
      }
    }
  }

  /* ---------- ランダムイベント（カイロ風の小さな事件） ---------- */
  const EVENTS = [
    { p: 0.06, run: () => { const m = S.rint(300, 1400); g.funds += m; return '💰 グッズが売れた！ +' + money(m) + '万'; } },
    { p: 0.05, run: () => { const f = S.rint(80, 400); g.fans += f; return '📺 テレビ特集が組まれた！ ファン +' + money(f); } },
    { p: 0.05, run: () => { const r = S.rint(6, 20); g.rp += r; return '💡 若手エンジニアがひらめいた！ 研究P +' + r; } },
    { p: 0.04, run: () => { const c = S.pick(D.PART_CATS); const p = g.equipped[c.key]; if (!p) return null;
        p.cond = S.clamp(p.cond - S.rint(8, 18), 10, 100); return '🔧 ' + p.name + 'に不具合が見つかった…'; } },
    { p: 0.04, run: () => { const d = S.pick(g.drivers); if (!d) return null; d.form = S.clamp(d.form + 12, 62, 122); return '😄 ' + d.name + ' の調子が上向いてきた！'; } },
    { p: 0.03, run: () => { const d = S.pick(g.drivers); if (!d) return null; d.form = S.clamp(d.form - 12, 62, 122); return '🤒 ' + d.name + ' が体調を崩している…'; } },
    { p: 0.03, run: () => { const m = S.rint(400, 1600); g.funds -= m; return '🧾 設備の修繕費がかかった… -' + money(m) + '万'; } },
    { p: 0.03, run: () => { const c = S.pick(D.PART_CATS); const p = g.equipped[c.key]; if (!p) return null;
        p.power = Math.round((p.power + 2) * 10) / 10; return '📐 ' + p.name + 'の設計を見直した！ 性能+2'; } },
    { p: 0.02, run: () => { const f = Math.round(g.fans * 0.06) + 50; g.fans += f; return '🎪 ファン感謝祭が大盛況！ ファン +' + money(f); } },
    { p: 0.02, run: () => { const d = S.pick(g.drivers); if (!d) return null; d.exp += 25; levelCheck(d); return '📚 ' + d.name + ' が自主練に励んだ！'; } },
    /* ---- ここから増やしたぶん ----
       どれも、そのチームに起きてはじめて意味があるものにしてある */
    { p: 0.035, run: () => { if (!(g.staff || []).length) return null;
        const p2 = S.pick(g.staff); p2.exp = (p2.exp || 0) + S.rint(18, 40);
        return '🧑‍🔧 ' + p2.name + ' が現場で腕を上げた'; } },
    { p: 0.03, run: () => { const m = Math.round(g.fans * 0.35) + 200; g.funds += m;
        return '🎫 地元の観戦ツアーが組まれた。入場料の分け前 +' + money(m) + '万'; } },
    { p: 0.03, run: () => { const c = S.pick(D.PART_CATS); const p2 = g.equipped[c.key]; if (!p2) return null;
        p2.cond = S.clamp(p2.cond + S.rint(10, 20), 10, 100);
        return '🧽 手すきの日に ' + p2.name + ' を丁寧に洗い出した。コンディションが戻った'; } },
    { p: 0.03, run: () => { if ((g.hype || 0) < 8) return null; S.addHype(g, -S.rnd(2, 5));
        return '📰 根も葉もない噂を書かれた…（注目度が少し落ちた）'; } },
    { p: 0.025, run: () => { const d = S.pick(g.drivers); if (!d) return null;
        S.addTrust(g, d, S.rint(4, 9));
        return '🍽️ ' + d.name + ' とクルーで飯を食った。ピットへの信頼が少し上がった'; } },
    { p: 0.025, run: () => { if (!(g.inventory || []).length) return null;
        const p2 = S.pick(g.inventory); const m = Math.round(200 + p2.power * 22); g.funds += m;
        g.inventory = g.inventory.filter(x => x.id !== p2.id);
        return '📦 保管していた ' + p2.name + ' を下位チームが買っていった +' + money(m) + '万'; } },
    { p: 0.025, run: () => { S.restCrew(g, S.rnd(6, 12));
        return '🏖️ 連戦のあいだに休みが取れた。クルーの疲れが抜けた'; } },
    { p: 0.02, run: () => { if ((g.youth || []).length < 1) return null;
        const y = g.youth[0]; y.exp = (y.exp || 0) + 40;
        return '🎓 ' + y.name + ' が下部カテゴリで表彰台に乗った'; } },
    { p: 0.02, run: () => { const c = S.pick(D.PART_CATS);
        // ラインの勘所が1回ぶん進む（作らずに、見て覚えた）
        S.addLineMade(g, c.key);
        return '🧪 ' + c.name + 'の作りかたで、ひとつ勘所が見えた'; } },
    { p: 0.02, run: () => { const m = S.rint(500, 1800); g.funds -= m;
        return '⚖️ 車検で細かい指摘を受け、直しに費用がかかった… -' + money(m) + '万'; } }
  ];
  /* ---------- その場で決める小事件 ----------
     結果が流れるだけのイベントとは別に、こちらは選ばせる。
     どちらを選んでも得と損があり、チームの状況で出るものが変わる。   */
  const CHOICES = [
    {
      key: 'expo', p: 0.05, icon: '🎪',
      when: () => g.fans >= 800,
      title: 'ファンイベントの打診',
      text: () => '街の主催者から「週末にファンイベントを開かないか」と話が来た。' +
                  'マシンを持ち出せば人は集まるが、そのぶん整備の手は止まる。',
      opts: () => [
        { label: 'マシンを持ち出す', note: 'ファンが大きく増えるが、パーツが少し傷む',
          run: () => { const f = Math.round(g.fans * 0.09) + 220;
            g.fans += f; S.addHype(g, 3.2); S.wearParts(g, S.rnd(2, 5));
            return '🎪 会場は満員。ファン +' + money(f) + '／注目度 +3.2（パーツは少し傷んだ）'; } },
        { label: 'パネル展示だけにする', note: '無難。少しだけファンが増える',
          run: () => { const f = Math.round(g.fans * 0.02) + 60; g.fans += f;
            return '🎪 落ち着いた催しになった。ファン +' + money(f); } },
        { label: '断る', note: '何も起きない。整備に集中できる',
          run: () => { D.PART_CATS.forEach(c => { const q = g.equipped[c.key];
              if (q) q.cond = S.clamp(q.cond + 4, 10, 100); });
            return '🔧 断ってファクトリーに籠った。パーツのコンディションが整った'; } }
      ]
    },
    {
      key: 'poach', p: 0.05, icon: '📨', when: () => (g.staff || []).length >= 2,
      title: '技術情報の売り込み',
      text: () => 'どこかのチームを辞めた人物から「うちの資料を買わないか」と連絡が来た。' +
                  '中身は本物らしいが、褒められた話ではない。',
      opts: () => [
        { label: '買う（💰2,400万）', note: '研究Pが一気に入る。ただし露見すると評判が落ちる',
          run: () => { if (g.funds < 2400) return '💸 資金が足りず、話は流れた';
            g.funds -= 2400; const r = S.rint(45, 90); g.rp += r;
            if (Math.random() < 0.30) { S.addHype(g, -6); g.fans = Math.max(120, g.fans - Math.round(g.fans * 0.04));
              return '📨 資料は本物だった。研究P +' + r + '…が、噂が広まった（注目度 -6／ファン減）'; }
            return '📨 資料は本物だった。研究P +' + r; } },
        { label: '断る', note: '何も起きないが、筋は通る',
          run: () => { S.addHype(g, 1.2); return '📨 丁重に断った。筋を通す姿勢は伝わったようだ（注目度 +1.2）'; } }
      ]
    },
    {
      key: 'burn', p: 0.05, icon: '🌙', when: () => (g.staff || []).length >= 1,
      title: '現場からの相談',
      text: () => '「このままだと次の週末までに間に合いません」と相談が来た。' +
                  '人を増やすか、今いる面々に踏ん張ってもらうか。',
      opts: () => [
        { label: '応援を呼ぶ（💰1,600万）', note: '金で解決する',
          run: () => { if (g.funds < 1600) return '💸 資金が足りない。頭を下げて回るしかなかった';
            g.funds -= 1600; capSpend(1600);
            D.PART_CATS.forEach(c => { const q = g.equipped[c.key];
              if (q) q.cond = S.clamp(q.cond + 8, 10, 100); });
            return '👥 応援を呼んで間に合わせた。パーツのコンディションが回復（予算 -1,600万）'; } },
        { label: '踏ん張ってもらう', note: '無料だが、クルーが消耗する',
          run: () => { S.restCrew(g, -S.rnd(8, 14));
            staffExp('mechanic', 10);
            return '🌙 徹夜でしのいだ。クルーは疲れたが、現場の経験にはなった'; } }
      ]
    },
    {
      key: 'young', p: 0.04, icon: '🎓',
      when: () => (g.youth || []).length > 0 && g.drivers.length >= 2,
      title: '若手の直訴',
      text: () => '下部組織の ' + esc((g.youth[0] || {}).name || '若手') +
                  ' が「一度でいいから乗らせてください」と言ってきた。',
      opts: () => [
        { label: 'テストに乗せる', note: '大きく伸びるが、マシンを傷めるかもしれない',
          run: () => { const d = g.youth[0];
            ['speed', 'technique'].forEach(k => { d[k] = S.clamp(d[k] + S.rnd(2, 5) * S.potOf(d).growth, 1, 199); });
            if (Math.random() < 0.28) { S.wearParts(g, S.rnd(3, 7));
              return '🎓 ' + d.name + ' は伸びた。ただしマシンを少し傷めた'; }
            return '🎓 ' + d.name + ' がテストで大きく伸びた！'; } },
        { label: 'まだ早いと諭す', note: '本人は納得しないが、マシンは無事',
          run: () => { const d = g.youth[0];
            d.mental = S.clamp(d.mental + S.rnd(2, 4), 1, 199);
            return '🎓 ' + d.name + ' は悔しがったが、そのぶん芯が強くなった（精神 +）'; } }
      ]
    },
    {
      key: 'title', p: 0.04, icon: '📺', when: () => (g.hype || 0) >= 30,
      title: '密着取材の申し込み',
      text: () => 'テレビ局から「1週間、チームに張り付かせてほしい」と依頼が来た。' +
                  '露出は大きいが、現場は落ち着かなくなる。',
      opts: () => [
        { label: '受ける', note: '注目度とファンが大きく伸びるが、開発が乱れる',
          run: () => { S.addHype(g, 9); const f = Math.round(g.fans * 0.10) + 300; g.fans += f;
            const c = S.pick(D.PART_CATS); const q = g.equipped[c.key];
            if (q) q.power = Math.max(1, Math.round((q.power - 2) * 10) / 10);
            return '📺 密着が入った。注目度 +9／ファン +' + money(f) + '（開発は少し遅れた）'; } },
        { label: '断る', note: '静かに仕事ができる',
          run: () => { staffExp('engineer', 8); return '📺 断った。現場は落ち着いて仕事ができた'; } }
      ]
    },
    /* ================= ここから増やしたぶん =================
       2シーズンで6種類しか出ていなかったので、8つ足す。
       どれも、そのときのチームの状況でしか出ない       */
    {
      key: 'supplier', p: 0.045, icon: '🏭',
      when: () => (g.sponsors || []).length >= 1,
      title: 'スポンサーからの注文',
      text: () => '契約しているスポンサーから「次の週末、うちの新製品を車に載せて走ってほしい」' +
                  'と言ってきた。試したいだけで、速くなる保証はない。',
      opts: () => [
        { label: '載せてみる', note: '当たれば大きい。外せば重りを積んで走ることになる',
          run: () => { const c = S.pick(D.PART_CATS); const q = g.equipped[c.key];
            if (!q) return '🏭 載せる場所がなかった';
            if (Math.random() < 0.55) { q.power = Math.round((q.power + S.rnd(2, 5)) * 10) / 10;
              return '🏭 これが当たった。' + q.name + ' の性能が上がった'; }
            q.cond = S.clamp(q.cond - S.rint(10, 22), 10, 100);
            return '🏭 まるで合わなかった。' + q.name + ' を痛めただけに終わった'; } },
        { label: '丁重に断る', note: '関係は少し冷える',
          run: () => { S.addHype(g, -1.5);
            return '🏭 断った。先方は納得していない顔だった'; } }
      ]
    },
    {
      key: 'rainmaker', p: 0.04, icon: '🌧️',
      when: () => g.nextRace < D.RACES,
      title: '週間予報',
      text: () => '気象班から「次の週末、荒れるかもしれません」と報告が来た。' +
                  '雨用の準備に手を回すか、いつもどおり進めるか。',
      opts: () => [
        { label: '雨の支度をする（💰900万）', note: '降れば効く。降らなければ無駄になる',
          run: () => { if (g.funds < 900) return '💸 資金が足りず、いつもどおりにした';
            g.funds -= 900;
            g.wetReady = (g.wetReady || 0) + 1;
            return '🌧️ 雨の支度を整えた。降ったときの備えができている'; } },
        { label: 'いつもどおり進める', note: '何も起きない',
          run: () => { staffExp('mechanic', 8);
            return '☀️ いつもどおり進めた。予報は予報でしかない'; } }
      ]
    },
    {
      key: 'clash', p: 0.045, icon: '💢',
      when: () => (g.drivers || []).length >= 2,
      title: 'ドライバー同士の衝突',
      text: () => (g.drivers[0] || {}).name + ' と ' + (g.drivers[1] || {}).name +
                  ' が、ガレージの奥で言い合いになった。どちらにも言い分がある。',
      opts: () => [
        { label: '序列をはっきりさせる', note: '速いほうが伸びる。もう一方の信頼は落ちる',
          run: () => { const a = g.drivers[0], b = g.drivers[1];
            const one = S.driverRating(a) >= S.driverRating(b) ? a : b;
            const two = one === a ? b : a;
            S.addTrust(g, one, 10); S.addTrust(g, two, -12);
            one.form = S.clamp(one.form + 8, 62, 122);
            return '💢 ' + one.name + ' を軸に据えた。' + two.name + ' は黙って席を立った'; } },
        { label: '二人とも呼んで話す', note: 'どちらも少し落ち着く。時間は取られる',
          run: () => { g.drivers.forEach(d => S.addTrust(g, d, 5));
            S.restCrew(g, -S.rnd(3, 6));
            return '🗣️ 二人と話した。角は取れたが、週の半分が消えた'; } },
        { label: '放っておく', note: '現場に任せる。転ぶかもしれない',
          run: () => { if (Math.random() < 0.45) { g.drivers.forEach(d => S.addTrust(g, d, -6));
              return '💢 放っておいたら、そのまま溝になった'; }
            return '💢 翌朝には二人とも忘れていた'; } }
      ]
    },
    {
      key: 'audit', p: 0.035, icon: '⚖️',
      when: () => g.season >= 1 && (g.points || 0) > 0,
      title: '抜き打ちの車検',
      text: () => 'FIAの技術委員が予告なしにファクトリーへ来た。' +
                  '灰色のところがないとは、言い切れない。',
      opts: () => [
        { label: 'すべて見せる', note: '疑いは晴れるが、手の内も見られる',
          run: () => { S.addHype(g, 2);
            if (Math.random() < 0.35) { const c = S.pick(D.PART_CATS); const q = g.equipped[c.key];
              if (q) q.power = Math.max(1, Math.round((q.power - S.rnd(1, 3)) * 10) / 10);
              return '⚖️ 潔白は証明された。ただ、解釈をひとつ直させられた'; }
            return '⚖️ 何も出なかった。委員は拍子抜けした顔で帰っていった'; } },
        { label: '見せられる範囲にとどめる', note: '手の内は守れるが、心証は悪い',
          run: () => { S.addHype(g, -3);
            return '⚖️ 一部を伏せた。委員は何も言わずにメモを取っていた'; } }
      ]
    },
    {
      key: 'market', p: 0.04, icon: '🗞️',
      when: () => (g.staff || []).length >= 3,
      title: '移籍市場の噂',
      text: () => 'よそのチームで、まとまった数の人間が動くらしい。' +
                  'いま声をかければ、腕のいいのが取れるかもしれない。',
      opts: () => [
        { label: '声をかけて回る（💰1,200万）', note: '雇える人の顔ぶれが変わる',
          run: () => { if (g.funds < 1200) return '💸 動くだけの金がなかった';
            g.funds -= 1200;
            A.refreshMarkets(true);        // 人事の顔ぶれが、そのまま入れ替わる
            return '🗞️ 何人かと話をつけた。声をかけられる顔ぶれが変わっている'; } },
        { label: '静観する', note: 'いまの面々に集中する',
          run: () => { (g.staff || []).forEach(p2 => { p2.exp = (p2.exp || 0) + 8; });
            return '🗞️ 動かなかった。いまいる面々が、そのぶん育った'; } }
      ]
    },
    {
      key: 'homegp', p: 0.05, icon: '🏠',
      when: () => g.nextRace < D.RACES && (g.fans || 0) >= 400,
      title: '地元の応援団',
      text: () => '地元の後援会から「次の週末、応援バスを出したい」と連絡が来た。' +
                  '出てくれるのはありがたいが、期待も背負うことになる。',
      opts: () => [
        { label: '来てもらう', note: 'ファンが増え、ドライバーが奮い立つ。結果が出ないと反動も大きい',
          run: () => { const f = Math.round(g.fans * 0.07) + 180; g.fans += f;
            (g.drivers || []).forEach(d => { d.form = S.clamp(d.form + 6, 62, 122); });
            return '🏠 応援バスが出ることになった。ファン +' + money(f) + '（二人とも気合が入っている）'; } },
        { label: '今回は見送ってもらう', note: '静かに戦える',
          run: () => { S.restCrew(g, 4);
            return '🏠 丁重に見送ってもらった。現場は落ち着いている'; } }
      ]
    },
    {
      key: 'parts', p: 0.04, icon: '📦',
      when: () => (g.inventory || []).length >= 2,
      title: '保管庫の整理',
      text: () => '保管庫が手狭になってきた。' +
                  '古いパーツは売れば金になる。取っておけば、規則が変わる年に解析の元手にもなる。',
      opts: () => [
        { label: '売って身軽になる', note: 'まとまった金になる',
          run: () => { const sell = (g.inventory || []).slice()
              .sort((a, b) => a.power - b.power).slice(0, 2);
            let m = 0;
            sell.forEach(p2 => { m += Math.round(260 + p2.power * 26);
              g.inventory = g.inventory.filter(x => x.id !== p2.id); });
            g.funds += m;
            return '📦 ' + sell.length + '点を手放した +' + money(m) + '万'; } },
        { label: 'ばらして調べる', note: '研究ポイントになる。ものは残らない',
          run: () => { const p2 = (g.inventory || []).slice()
              .sort((a, b) => b.power - a.power)[0];
            if (!p2) return '📦 何もなかった';
            const r = Math.round(12 + p2.power * 1.4); g.rp += r;
            g.inventory = g.inventory.filter(x => x.id !== p2.id);
            return '📦 ' + p2.name + ' をばらして調べた。研究P +' + r; } },
        { label: 'そのまま置いておく', note: '何もしない',
          run: () => '📦 まだ使い道があるかもしれない。そのままにした' }
      ]
    },
    {
      key: 'sim', p: 0.035, icon: '🕹️',
      when: () => (g.facilities || {}).sim >= 2 && (g.drivers || []).length >= 1,
      title: '週末前のシミュレーター',
      text: () => '次のコースを、シミュレーターで走り込んでおくかどうか。' +
                  '走り込めば読みは深まるが、本人は週末前に消耗する。',
      opts: () => [
        { label: '走り込ませる', note: 'セットアップが進む。ドライバーは少し疲れる',
          run: () => { const d = S.pick(g.drivers); if (!d) return '🕹️ 走らせる人がいなかった';
            g.simGain = (g.simGain || 0) + 1;
            d.form = S.clamp(d.form - 4, 62, 122);
            staffExp('engineer', 10);
            return '🕹️ ' + d.name + ' が走り込んだ。週末の支度が進んでいる'; } },
        { label: '休ませる', note: '調子を保つ',
          run: () => { (g.drivers || []).forEach(d => { d.form = S.clamp(d.form + 5, 62, 122); });
            return '🕹️ 休ませた。二人とも顔つきがいい'; } }
      ]
    }
  ];

  /* 週の終わりに、選ばせる事件が起きることがある */
  function choiceEvent() {
    if (g.offseason || isRaceWeek()) return false;
    const pool = CHOICES.filter(c => !c.when || c.when());
    for (const c of pool) {
      if (Math.random() >= c.p) continue;
      const opts = c.opts();
      let settled = false;
      const finish = fn => {
        if (settled) return;
        settled = true;
        const msg = fn();
        U.closeModal();
        if (msg) { U.log(g, msg); U.toast(msg); }
        S.save(g); render();
      };
      const body = '<p class="lead">' + c.text() + '</p><div class="pick">' +
        opts.map((o, i) => '<button class="pickbtn" data-k="ce:' + i + '">' +
          '<span class="pb-ic" style="background:#8a6ad0">' + c.icon + '</span>' +
          '<span class="pb-body"><b>' + o.label + '</b><small>' + o.note + '</small></span>' +
          '<span class="pb-cost">選ぶ</span></button>').join('') + '</div>';
      U.modal(c.icon + ' ' + c.title, body, []);
      GP.sound.play('light');
      bindPick(k => finish(opts[+k.split(':')[1]].run));
      // ✕で閉じたときは、いちばん無難な選択（最後の項目）にする
      const prevClose = $('modalClose').onclick;
      $('modalClose').onclick = () => {
        $('modalClose').onclick = prevClose;
        finish(opts[opts.length - 1].run);
      };
      return true;
    }
    return false;
  }

  function randomEvent() {
    for (const e of EVENTS) {
      if (Math.random() < e.p) {
        const msg = e.run();
        if (msg) { U.log(g, msg); U.toast(msg); }
        return;
      }
    }
  }

  /* ---------- スポンサーからのオファー ----------
     注目度が高いと、まだ契約していない大手から向こうが声を掛けてくる     */
  function offerSponsor() {
    // 期限切れのオファーは引っ込む
    if (g.sponsorOffer && g.sponsorOffer.until != null && g.week > g.sponsorOffer.until) {
      U.log(g, '📞 ' + g.sponsorOffer.name + ' からのオファーは期限切れになった…', 'warn');
      g.sponsorOffer = null;
    }
    if (g.sponsorOffer) return;
    const slots = 2 + g.facilities.market;
    if (g.sponsors.length >= slots) return;
    const have = g.sponsors.map(x => x.name);
    const cand = D.SPONSORS.filter(sp => have.indexOf(sp.name) < 0 && S.sponsorOpen(g, sp));
    if (!cand.length) return;
    // 注目度が高いほど声が掛かりやすい
    if (Math.random() > 0.06 + (g.hype || 0) / 100 * 0.22) return;
    const sp = cand[cand.length - 1];        // 条件を満たす中でいちばん大きいところ
    g.sponsorOffer = { name: sp.name, adv: Math.round(sp.per * 8), until: g.week + 4 };
    GP.sound.play('confirm');
    U.log(g, '📞 ' + sp.name + ' から契約のオファーが届いた！（「営業」で確認）', 'good');
    U.toast('📞 ' + sp.name + ' からオファー！', 'good');
  }

  /* ---------- 特別戦の誘い ---------- */
  function offerSpecial() {
    if (isRaceWeek() || g.nextRace >= D.RACES) return;
    if (g.week >= S.seasonWeeks(g) - 1) return;        // 最終盤には来ない
    if (Math.random() > 0.24) return;
    const pool = D.SPECIALS.filter(x => g.season >= x.minSeason);
    if (!pool.length) return;
    const sp = S.pick(pool);
    // 特別戦は、今年やらないコースも含めて一覧から選ぶ
    g.special = { key: sp.key, trackIndex: S.rint(0, D.TRACKS.length - 1) };
    U.log(g, sp.icon + ' 「' + sp.name + '」への招待が届いた！', 'good');
    U.toast(sp.icon + ' ' + sp.name + ' への招待が届いた！', 'good');
  }

  function specialOf(g2) {
    return g2.special ? D.SPECIALS.find(x => x.key === g2.special.key) : null;
  }

  function enterSpecial() {
    const sp = specialOf(g);
    if (!sp) return;
    if (g.funds < sp.entry) return U.toast('エントリー費が足りません', 'bad');
    g.funds -= sp.entry;
    A.beginRace(g.special.trackIndex, sp);
  }

  /* =======================================================
     ライバルの動向
     どのチームがどれだけ伸びたか、どの方向に開発しているかを見る。
     ライバルが毎週マシンを煮詰めているのを、見えるようにする。
     ======================================================= */
  function rivalTrends() {
    const track = S.trackAt(g, g.nextRace);
    const table = S.constructorTable(g);
    const rows = [];
    const mineStats = S.carStats(g);
    rows.push({ name: g.team, color: g.color, mine: true,
                stats: mineStats, base0: null,
                car: S.carScoreOf(mineStats, track),
                style: null,
                pts: g.points });
    (g.rivals || []).forEach(r => {
      rows.push({ name: r.name, color: r.color, mine: false,
                  stats: r.stats, base0: r.base0 || null,
                  car: S.carScoreOf(r.stats, track),
                  // いまの規則をどれだけ読めているか（開発ペースに出る）
                  era: S.eraReadOf(g, r),
                  owner: r.owner || null,
                  style: r.style, pts: r.points });
    });
    rows.sort((a, b) => b.car - a.car);
    const top = rows[0].car || 1;

    let h = '<p class="desc">' + esc(track.name) + ' でのマシンの出来と、開幕からどれだけ伸びたか。' +
      '色の割合は、3性能のうちどこに力を入れているかです。</p>' +
      '<div class="trends">';
    rows.forEach((r, i) => {
      const tot = Math.max(1, r.stats.speed + r.stats.corner + r.stats.accel);
      const sh = k => Math.round(r.stats[k] / tot * 100);
      // シーズン開始からの伸び
      let grew = null;
      if (r.base0) {
        const b = r.base0.speed + r.base0.corner + r.base0.accel;
        grew = Math.round((tot / Math.max(1, b) - 1) * 100);
      }
      const st = r.style ? D.STRAT_STYLES[r.style] : null;
      h += '<div class="trow' + (r.mine ? ' me' : '') + '">' +
        '<span class="t-pos">' + (i + 1) + '</span>' +
        '<span class="rk-chip" style="background:' + r.color + '"></span>' +
        '<span class="t-nm">' + esc(r.name) + (st ? ' <em>' + st.icon + st.name + '</em>' : '') +
          (r.era ? ' <em class="erachip" style="color:' + r.era.color + '" title="' +
            'いまの規則をどれだけ読めているか。開発の速さに出ます">' +
            r.era.icon + r.era.name + '</em>' : '') +
          (r.owner ? ' <em class="ownchip" title="このチームに金を出している相手">💰' +
            esc(r.owner) + '</em>' : '') + '</span>' +
        '<span class="t-bar"><i style="width:' + Math.round(r.car / top * 100) + '%"></i>' +
          '<b>' + Math.round(r.car) + '</b></span>' +
        '<span class="t-mix" title="最高速／コーナー／加速">' +
          '<u class="sp" style="width:' + sh('speed') + '%"></u>' +
          '<u class="co" style="width:' + sh('corner') + '%"></u>' +
          '<u class="ac" style="width:' + sh('accel') + '%"></u></span>' +
        '<span class="t-grew' + (grew > 0 ? ' up' : '') + '">' +
          (grew == null ? '—' : (grew >= 0 ? '+' : '') + grew + '%') + '</span>' +
        '</div>';
    });
    h += '</div>' +
      '<div class="seclegend"><span><i style="background:#e04a3f"></i>最高速</span>' +
      '<span><i style="background:#3a7ad9"></i>コーナー</span>' +
      '<span><i style="background:#4ea63f"></i>加速</span>' +
      '<em>右端はシーズン開始からの伸び</em></div>' +
      '<p class="note">🔥📈⚖️🌫️🧊 は、そのチームが<b>いまの規則をどれだけ読めているか</b>です。' +
      '規則が新しいうちほど当たり外れが大きく、年を追うごとにみな同じ答えへ寄っていきます。' +
      '読み切っているチームは、同じ金をかけても速く育ちます。</p>';
    return h;
  }

  /* =======================================================
     シーズン終了
     ======================================================= */
  function seasonEnd() {
    const table = S.constructorTable(g);
    const rank = table.findIndex(r => r.isPlayer) + 1;
    const prize = Math.round(D.PRIZE[Math.min(D.PRIZE.length - 1, rank - 1)]
                             * (1 + S.osk(g, 'money') * 0.05));   // 商才
    const dTable = S.driverTable(g);
    const champ = dTable[0];
    const myChamp = g.drivers.find(d => d.name === champ.name);
    const myChampPre = !!myChamp;
    /* この年の記録（王者と、うちの成績）。オフのあいだに人が動いても
       変わらないように、ここで取っておく。歴史に足すのは来季を始めるとき */
    g.seasonRec = S.seasonRecord(g);

    g.funds += prize;
    // シーズンの結果は大きな名声になる
    A.grantFame(Math.round(Math.max(0, 12 - rank) * D.fameOf('season') +
                         (rank === 1 ? D.fameOf('champion') : 0)), 'シーズンの結果');
    if (myChampPre) A.grantFame(D.fameOf('drvTitle'), 'ドライバーズタイトル');
    GP.sound.play(rank <= 3 ? 'win' : 'podium');
    if (rank === 1) { g.titles.teams++; g.fans += Math.round(g.fans * 0.3) + 2000; }
    if (myChamp) { g.titles.drivers++; g.fans += Math.round(g.fans * 0.2) + 1500; }

    let body = '<div class="racehead"><b>シーズン ' + g.season + ' 終了！</b><span>コンストラクターズ ' + rank + '位</span></div>';
    body += '<div class="gridlist">';
    table.forEach((r, i) => {
      body += '<div class="gridrow' + (r.isPlayer ? ' me' : '') + '">' +
        '<span class="gp-pos' + (i === 0 ? ' gold' : i === 1 ? ' silver' : i === 2 ? ' bronze' : '') + '">' + (i + 1) + '</span>' +
        '<span class="rk-chip" style="background:' + r.color + '"></span>' +
        '<span class="gp-nm">' + esc(r.name) + '</span><span class="gp-t">' + r.points + 'pt</span></div>';
    });
    body += '</div>';
    body += '<p class="note">🏅 ドライバーズチャンピオン：' + esc(champ.name) + '（' + esc(champ.team) + '） ' + champ.points + 'pt</p>';
    if (rank === 1) body += '<p class="note big">🏆🏆 コンストラクターズチャンピオン獲得！！ 🏆🏆</p>';
    if (myChamp) body += '<p class="note big">🎉 ' + esc(myChamp.name) + ' がドライバーズタイトルを獲得！</p>';
    body += '<div class="rewardbox"><div>💰 シーズン賞金 <b>+' + money(prize) + '万</b></div></div>';

    // 来季の風洞・CFD使用時間は、この順位で決まる
    g.lastRank = rank;
    const at = S.atrLabel(g);
    body += '<div class="atrbox" style="--ac:' + at.color + '">' +
      '<b>' + at.icon + ' 来季の風洞・CFD使用時間：' + at.name +
      '（開発の伸び ×' + S.atrOf(g).toFixed(2) + '）</b>' +
      '<small>上位で終えたチームほど、翌年に使える開発時間が減ります。' +
      '勝てば勝つほど次は苦しく、負ければ作り直す時間がもらえる、という制度です。</small></div>' +
      A.aduoBoxHTML(false);
    U.modal('🎊 シーズン終了', body,
      [{ label: '🌱 オフへ →', cls: 'primary', fn: A.enterOffseason }],
      { wide: true, noClose: true });
    U.log(g, '🎊 シーズン' + g.season + ' 終了。コンストラクターズ ' + rank + '位。賞金 +' + money(prize) + '万', 'good');
  }

  function nextSeason() {
    U.closeModal();
    g.offseason = false;
    g.offTalked = [];
    GP.base.invalidate();
    S.closeSeason(g);          // 記録を歴史に足し、王者の名前を本人とチームに刻む
    g.season++;
    /* 今年の顔ぶれを組み直す。走る数は変わらず、大会が入れ替わる。
       抜けた大会と入った大会は、開幕前に知らせる               */
    g.calendar = S.buildCalendar(g);
    g.prep = null; g.prepFor = '';   // 日程が変われば準備週も組み直す
    {
      const cd = S.calendarDiff(g);
      if (cd.added.length || cd.gone.length) {
        U.log(g, '📅 今季のカレンダーが出た。' +
          (cd.added.length ? '新しく ' + cd.added.map(t => t.country + t.name).join('・') + ' が入り、' : '') +
          (cd.gone.length ? cd.gone.map(t => t.country + t.name).join('・') + ' は今季お休み。' : ''));
      }
    }
    g.week = 1;
    g.aduoLevel = 0; g.aduoNews = null;   // 是正措置は選手権ごとに仕切り直す
    /* みんな1年分、キャリアが進む。
       伸びかたはこの年数を見ているので、
       ここを忘れると誰もルーキーのままになる        */
    [].concat(g.drivers || [], g.youth || [], g.reserve ? [g.reserve] : [])
      .forEach(d => { if (d) d.years = (d.years || 0) + 1; });
    S.restCrew(g, 100);          // オフを挟んでクルーの疲れは抜ける
    /* 開発チケットはその年のもの。持ち越せない。
       ただしタダで消すのではなく、連盟が買い取る     */
    const tkEnd = S.expireTickets(g);
    if (tkEnd) {
      U.log(g, '🎫 使わなかった開発チケット ' + tkEnd.n +
               '枚は失効し、連盟が買い取った（+' +
               money(tkEnd.cash) + '万）。', 'warn');
      U.toast('🎫 券' + tkEnd.n + '枚を買取 +' + money(tkEnd.cash) + '万', 'warn');
    }
    S.puReset(g);                // パワーユニットの使用基数も新品から数え直す
    const capRes = S.settleCap(g);   // 予算の精算
    capWarned = false;
    if (capRes) {
      U.log(g, '🧾 予算超過 ' + money(capRes.over) + '万。罰金 -' + money(capRes.fine) +
               '万、来季の風洞時間も削られる。', 'bad');
      U.toast('🧾 予算超過の罰金 -' + money(capRes.fine) + '万', 'bad');
    }
    S.fiaDrift(g);
    S.tickCustomerYears(g).forEach(name => {
      U.log(g, '🔌 ' + name + ' へのパワーユニット供給契約が満了した。', 'warn');
      U.toast('🔌 ' + name + ' への供給が満了', 'warn');
    });
    S.tickSupply(g).forEach(d => {
      U.log(g, '🏭 ' + d.name + ' とのサプライヤー契約が満了した。' +
               '装備の値段と維持費が元に戻る。', 'warn');
      U.toast('🏭 ' + d.name + ' との契約が満了', 'warn');
    });
    const goneTitle = S.tickTitle(g);
    if (goneTitle) {
      U.log(g, '👑 ' + goneTitle.name + ' とのタイトルスポンサー契約が満了した。', 'warn');
      U.toast('👑 冠スポンサーの契約が満了', 'warn');
    }
    g.nextRace = 0;
    // 4シーズンに一度、マシンの規則が変わる
    const regChange = S.regulationDue(g);
    if (regChange) S.applyRegulation(g);
    g.points = 0;
    g.results = [];
    // ドライバーの加齢
    const retired = [];
    g.drivers.forEach(d => {
      d.cpts = (d.cpts || 0) + (d.seasonPoints || 0);
      d.seasonPoints = 0; d.age++;
      if (d.age > 33) {
        const dec = (d.age - 33) * S.rnd(1.5, 4);
        ['speed', 'stamina'].forEach(k => { d[k] = S.clamp(d[k] - dec, 1, 199); });
      } else {
        d.mental = S.clamp(d.mental + S.rnd(1, 3), 1, 199);
      }
      if (d.age >= 38 && Math.random() < 0.45) retired.push(d);
    });
    retired.forEach(d => {
      g.drivers = g.drivers.filter(x => x.id !== d.id);
      U.log(g, '👋 ' + d.name + ' が引退を表明した。長い間おつかれさま。', 'warn');
      S.hallAdd(g, d, 'retire', { mine: true, season: g.season - 1 });
      S.pushNews(g, 'drvOut', d.name);
    });
    /* 2人とも引退することがある。席が空いたまま開幕すると出走できないので、
       リザーブ → 育成でいちばん育った子、の順でひとまず座らせる。
       市場から誰を取るかは、人事でプレイヤーが決める                */
    const seated = [];
    while (g.drivers.length < 2) {
      const r = S.promoteReserve(g);
      if (r) { seated.push('🪑 ' + r.name + '（リザーブから）'); continue; }
      const y = (g.youth || []).slice().sort((a, b) => S.driverRating(b) - S.driverRating(a))[0];
      if (y && S.promoteYouth(g, y.id)) { seated.push('🎓 ' + y.name + '（育成から）'); continue; }
      break;
    }
    if (seated.length) U.log(g, '🧑‍✈️ 空いた席に ' + seated.join('、') + ' を座らせた。', 'good');
    // スポンサーの達成ボーナス回数をリセット
    g.sponsors.forEach(sp2 => { sp2.hits = 0; });
    // 来季ぶんの仕込みは持ち越すが、使わないまま年を跨ぐと少し目減りする
    if (g.nextCar > 0) {
      g.nextCar = Math.round(g.nextCar * 0.8 * 10) / 10;
      U.log(g, '🌱 来季マシンの仕込みを持ち越した（' + Math.round(S.nextCarProgress(g) * 100) + '%）。', 'good');
    }
    // リザーブも1年ぶん歳を取り、負傷は明ける
    if (g.reserve) {
      g.reserve.cpts = (g.reserve.cpts || 0) + (g.reserve.seasonPoints || 0);
      g.reserve.age++; g.reserve.outFor = 0; g.reserve.seasonPoints = 0;
    }
    g.drivers.forEach(d => { d.outFor = 0; d.hurt = false; });
    // 若手の加齢と、育ちきった選手のお知らせ
    (g.youth || []).forEach(d => {
      d.age++;
      if (d.age >= 24) U.log(g, '🎓 ' + d.name + ' は育成年齢の上限が近い。昇格させるか決断のとき。', 'warn');
    });
    // 契約更改：活躍した人ほど報酬が上がる
    const rankNow = S.constructorTable(g).findIndex(r => r.isPlayer) + 1;
    const raises = S.renegotiate(g, rankNow);
    if (raises.length) {
      U.log(g, '📝 契約更改：' + raises.join('、') + '（チーム全体の人件費も上がった）', 'warn');
    }
    // スタッフの成長と、歳を重ねた人の引退
    const grown = S.growStaff(g);
    if (grown.length) U.log(g, '📈 スタッフが成長した：' + grown.join('、'), 'good');
    const left = S.retireStaff(g);
    left.forEach(st => {
      const t = D.STAFF_TYPES.find(x => x.key === st.type) || {};
      U.log(g, '🎩 ' + st.name + '（' + t.name + '／' + st.age + '歳）が現場を去った。長いあいだお疲れさま。', 'warn');
    });
    if (left.length) U.toast('🎩 ' + left.map(x => x.name).join('、') + ' が引退', 'warn');
    /* ---- オーナーの交代 ----
       下位が続いたチームには買い手がつき、
       長く上位にいたチームは後ろ盾に飽きられる。
       ライバルを作り直す前に回して、新しい地力を持ち越す      */
    const owners = S.tickRivalOwners(g);
    /* ライバルのドライバーは同じ人が走り続ける。
       歳を取り、引退し、席を失い、強いチームへ引き上げられる */
    const drvNews = S.rollRivals(g);
    {
      const rk = drvNews.filter(e => e.kind === 'rookie');
      if (rk.length) {
        U.log(g, '🆕 今季から走る新人：' +
          rk.map(e => e.name + '（' + e.team + '／' + e.age + '歳）').join('、'));
      }
      drvNews.filter(e => e.kind === 'move').forEach(e => {
        U.log(g, '🔁 ' + (e.interest > 0 ? '声をかけていた ' : '') + e.name + ' が ' +
          e.from + ' から ' + e.to + ' へ移籍した。' +
          (e.interest > 0 ? '心証は半分に戻った。' : ''), e.interest > 0 ? 'warn' : '');
      });
      drvNews.filter(e => e.kind === 'drop').forEach(e => {
        U.log(g, '📤 ' + e.name + ' は ' + e.team + ' のシートを失った。' +
          (e.interest > 0 ? '声をかけていた相手だったが、もうパドックには来ない。' : ''),
          e.interest > 0 ? 'warn' : '');
      });
      drvNews.filter(e => e.kind === 'retire').forEach(e => {
        U.log(g, '👋 ' + e.name + '（' + e.team + '）が ' + e.age + '歳で引退した。' +
          (e.titles ? '王者 ' + e.titles + '回、' : '') +
          (e.wins ? '通算 ' + e.wins + '勝。' : ''), 'warn');
      });
    }
    owners.forEach(o => {
      if (o.kind === 'buy') {
        U.log(g, '💰 ' + o.team + ' が身売りされた。新しいオーナーは「' + o.owner + '」。' +
          o.why + '。地力 ' + o.from + ' → ' + o.to + '。', 'warn');
        S.pushNews(g, 'owner', o.team + ' に新オーナー — ' + o.owner);
      } else if (o.kind === 'fail') {
        U.log(g, '📉 ' + o.team + ' から「' + o.owner + '」が手を引いた。' +
          '金は入れたが、結果は最後まで出なかった。地力 ' + o.from + ' → ' + o.to + '。', 'warn');
        S.pushNews(g, 'owner', o.team + ' のオーナーが撤退');
      } else {
        U.log(g, '📉 ' + o.team + ' が後ろ盾を失った。勝つのが当たり前になって、' +
          '出資者は次の刺激を探しに行った。地力 ' + o.from + ' → ' + o.to + '。', 'warn');
        S.pushNews(g, 'owner', o.team + ' がメインスポンサーを失う');
      }
    });
    if (owners.length) {
      U.toast('💰 ' + owners.map(o => o.team).join('、') + ' の体制が変わった', 'warn');
    }
    g.ownerNews = owners;
    A.refreshMarkets(true);
    U.log(g, '🚩 シーズン' + g.season + ' 開幕！', 'good');
    GP.sound.play('confirm');
    U.toast('🚩 シーズン' + g.season + ' 開幕！', 'good');
    S.save(g); render();
    if (regChange) {
      const lg = g.legacy;
      /* ---- 規則が変わった年の、朝いちばんの画面 ----
         ここは4年に一度しか来ない。日誌の一行で流すには大きすぎるので、
         「何が消えて」「何が残って」「うちはこの規則を読めているのか」を
         一枚で見せる。読みは年の頭に引き直され、その規則のあいだ変わらない  */
      const rd = S.myEraRead(g), fit = S.myEraFit(g);
      const fitPct = Math.round((fit - 1) * 100);
      /* 条文そのものが変わる。
         何が禁止されて、何が義務になったのかを先に読ませる */
      const rset = S.ruleSet(g);
      const ruleHtml = rset.length
        ? '<div class="rulelist">' + rset.map(r => {
            const ups = [], dns = [];
            Object.keys(r.mul || {}).forEach(k => {
              const c = D.PART_CATS.filter(x => x.key === k)[0];
              const nm = c ? (c.short || c.name) : k;
              (r.mul[k] >= 1 ? ups : dns).push(nm + ' ×' + r.mul[k].toFixed(2));
            });
            return '<div class="rulerow"><i>' + r.icon + '</i><span><b>' + esc(r.name) +
              '</b><small>' + esc(r.line) + '<br><em class="rn">' + esc(r.note) +
              '</em></small><span class="rchips">' +
              ups.map(t => '<em class="up">▲ ' + t + '</em>').join('') +
              dns.map(t => '<em class="dn">▼ ' + t + '</em>').join('') +
              '</span></span></div>';
          }).join('') + '</div>'
        : '';
      U.modal('📜 レギュレーション変更',
        '<p class="lead">新しい規則のもとで、マシンは一から作り直しになりました。</p>' +
        (ruleHtml ? '<div class="sub">📜 新しい条文</div>' +
          '<p class="desc">規則は全車に同じだけ効きます。違ってくるのは' +
          '<b>どこに金をかければ速くなるか</b>です。</p>' + ruleHtml : '') +
        '<div class="erabox big' + (fit >= 1.05 ? ' up' : fit <= 0.95 ? ' down' : '') + '">' +
        '<b>' + rd.icon + ' うちは、この規則を「' + rd.name + '」' +
        '<em>開発の伸び ' + (fitPct >= 0 ? '+' : '') + fitPct + '%</em></b>' +
        '<small>' +
        (fit >= 1.05
          ? '設計室が新しい規則の骨をつかんでいます。同じ金をかけても、よそより速く仕上がります。'
          : fit <= 0.95
            ? 'まだ骨がつかめていません。同じ金をかけても、仕上がりはよそより遅い。'
              + '<b>研究と技術に回して、読みの差を埋める年</b>にするのも手です。'
            : '飛び抜けても沈んでもいません。手の打ちかたでどちらにも転びます。') +
        'この読みは<b>いま引き直されたばかり</b>で、次の規則までは変わりません。' +
        'ライバルにも同じように当たり外れがあります。</small></div>' +
        '<div class="rewardbox">' +
        '<div>パーツ・車体 <b>白紙から</b><small>積んだ知見のぶんだけ、ゼロよりは良い所から。どこまで育つかの上限はそのまま</small></div>' +
        (lg && lg.count
          ? '<div>🧰 保管パーツ <b>遺産になった</b><small>' + lg.count + '個をばらして解析。研究P +' + lg.rp +
            (lg.up.length ? '／' + lg.up.map(x => x.cat + ' のレアリティが ★' + x.from + '→★' + x.to).join('、') : '') +
            '</small></div>'
          : '<div>保管パーツ <b>なし</b><small>持っていれば解析して次の規則に活かせました</small></div>') +
        '<div>📐 開発した技術 <b>そのまま</b><small>' +
          (S.techList(g).filter(t => t.lv > 0).map(t => t.icon + t.name + ' Lv.' + t.lv).join('／')
            || 'まだありません。技術は規則が変わっても残る、数少ないものです') + '</small></div>' +
        '<div>施設・スタッフ・ドライバー・ファン・資金・オーナー <b>そのまま</b><small>積み上げたチーム力は失われません</small></div>' +
        '</div>' +
        '<div class="erabox"><b>🔬 いまがいちばん掘れる年　' +
        '<em>ブレイクスルー ×' + S.innovFresh(g).toFixed(1) + '</em></b>' +
        '<small>新しい規則には、まだ誰も気づいていない抜け道が眠っています。' +
        '当たれば熟成が一気に進み、パーツの格が早く上がります。' +
        'ライバルも同じなので、突然1周 0.2〜0.5秒 速くなるチームが出はじめます。' +
        'ただし灰色の領域が広いぶん、掘り当てたものが' +
        '<b>あとから裁定で取り上げられる</b>確率も、いまがいちばん高い。</small></div>' +
        '<p class="desc">上位と下位の差は一度リセットされました。' +
        'ここからまた作り直しの勝負で、次の変更は ' + S.REG_EVERY + ' シーズン後です。</p>' +
        '<p class="note">まずは<b>🖊️ 設計室</b>でコンセプトを決め直し、' +
        '<b>🏭 工房</b>でパーツを作り直すところから。' +
        '読みの数字は設計室の「決める」にいつでも出ています。</p>',
        [{ label: 'やってやる', cls: 'primary', fn: () => { U.closeModal(); render(); } }]);
      U.log(g, '📜 レギュレーションが変わった。マシンは白紙から作り直し。', 'warn');
      S.pushNews(g, 'reg', '新しい規則');
      GP.sound.play('light');
    }
    if (retired.length) {
      U.toast(g.drivers.length < 2
        ? '引退で席が空いています。開幕までに「人事」で契約しましょう'
        : '引退したドライバーがいます。席はひとまず埋めました', 'warn');
    }
  }

  /* ---- 審議の席で出る声 ----
     技術側は見込みをそのまま言う。現場を仕切る側は情でも動くので、
     「勝ち目は薄い」と「それでも戦おう」が同じ席で並ぶことがある。
     決めるのはオーナー——という形にしたい                        */
  function hearingVoices(cs, canPay) {
    const odds = cs.odds / 100;
    // 技術側は、いる人のうちいちばん上の肩書きが答える
    const tm = g.managers && g.managers.technical;
    const an = (g.staff || []).filter(x => x.type === 'analyst' || x.type === 'engineer')
      .sort((a, b) => b.skill - a.skill)[0];
    const techWho = tm ? { icon: '🔬', name: tm.name, role: '開発責任者' }
      : an ? { icon: an.type === 'analyst' ? '📊' : '👷', name: an.name,
               role: (D.STAFF_TYPES.find(t => t.key === an.type) || {}).name || '' }
      : { icon: '🔧', name: '技術スタッフ', role: '' };
    const tier = D.TD.VOICE.tech.find(t => odds >= t.at) ||
                 D.TD.VOICE.tech[D.TD.VOICE.tech.length - 1];
    // 仕切る側。プリンシパルがいればその人、いなければオーナー本人
    const pr = g.managers && g.managers.principal;
    const bossWho = pr ? { icon: '👔', name: pr.name, role: 'チームプリンシパル' }
      : { icon: '🎩', name: (g.owner && g.owner.name) || 'オーナー', role: '' };
    // 争うか引くかは、見込みだけでは決まらない。金の余裕と、気性と、意地
    const ease = canPay ? Math.min(1, g.funds / Math.max(1, cs.fee * 5)) : 0;
    const p = S.clamp(0.15 + odds * 0.70 + ease * 0.20 + S.osk(g, 'nego') * 0.04, 0.05, 0.95);
    const fight = canPay && Math.random() < p;
    const line = S.pick(fight ? D.TD.VOICE.fight : D.TD.VOICE.fold);
    const row = (who, text, cls) =>
      '<div class="hv' + (cls ? ' ' + cls : '') + '">' +
        '<b>' + who.icon + ' ' + esc(who.name) + (who.role ? '<i>' + who.role + '</i>' : '') + '</b>' +
        '<span>' + esc(text) + '</span></div>';
    return '<div class="hvlist">' +
      row(techWho, S.pick(tier.lines), '') +
      row(bossWho, line, fight ? 'go' : 'no') +
      '</div>';
  }

  /* ---- 審議 ----  /* ---- 審議 ----
     照会を抜けてきた件は、受け入れるか、費用を払って争うかを選ぶ。
     争って通れば、以後その件で問われることはなくなる              */
  function askDirective() {
    const cs = (g.tdPending || [])[0];
    if (!cs) return;
    const where = cs.body
      ? '車体の' + ((D.BODY_ATTRS.find(a => a.key === cs.body) || {}).name || '')
      : ((D.PART_CATS.find(c => c.key === cs.cat) || {}).name || '');
    const rp = Math.round(cs.lost * D.TD.refundRp);
    const canPay = g.funds >= cs.fee;
    const body =
      '<p class="lead">FIA が「<b>' + esc(cs.what) + '</b>」の合法性を問うています。</p>' +
      '<div class="rewardbox"><div><b>' + esc(cs.why) + '</b><small>' +
        '認められなければ ' + esc(where) + ' の性能 <b>-' + cs.lost.toFixed(1) + '</b>' +
        (cs.rarUp ? '／パーツの格も1段下がります' : '') + '</small></div></div>' +
      '<div class="tdopt">' +
        '<div class="tdo"><b>🤝 受け入れる</b><small>コンセプトを取り下げます。' +
          'ばらして解析したぶん、研究P <b>+' + rp + '</b> は残ります。</small></div>' +
        '<div class="tdo' + (canPay ? '' : ' off') + '"><b>⚖️ 提訴する（' + money(cs.fee) + '万）</b>' +
          '<small>通る見込み <b>' + cs.odds + '%</b>。通れば<b>そのまま使い続けられ、' +
          'この件で二度と問われません</b>。<br>負ければ性能を失い、費用も戻らず、' +
          '解析するひまもありません（研究Pなし）。' +
          (canPay ? '' : '<br><b class="warn">資金が足りません。</b>') + '</small></div>' +
      '</div>' +
      hearingVoices(cs, canPay) +
      '<p class="desc">通る見込みは、オーナーの<b>交渉術</b>と<b>技術眼</b>、そして' +
      'アナリストが積んだ技術的な裏づけで上がります。' +
      '照会の段階で不問に付されるかどうかは、<b>交渉術</b>と<b>知名度</b>しだいです。</p>';
    U.modal('⚖️ テクニカルディレクティブ — 審議', body, [
      { label: '🤝 受け入れる', fn: () => resolveDirective(cs, false) },
      { label: '⚖️ 提訴する（' + money(cs.fee) + '万）', cls: 'primary',
        disabled: !canPay, fn: () => resolveDirective(cs, true) }
    ]);
    GP.sound.play('light');
  }

  function resolveDirective(cs, appeal) {
    const where = cs.body
      ? '車体の' + ((D.BODY_ATTRS.find(a => a.key === cs.body) || {}).name || '')
      : ((D.PART_CATS.find(c => c.key === cs.cat) || {}).name || '');
    const r = appeal ? S.tdAppealNow(g, cs) : S.tdAccept(g, cs);
    g.tdPending = (g.tdPending || []).slice(1);
    U.closeModal();
    if (appeal && r.win) {
      GP.sound.play('levelup');
      U.log(g, '⚖️ 提訴が認められた！「' + cs.what + '」はそのまま使える（費用 -' +
        money(cs.fee) + '万）。この件で問われることはもうない。', 'good');
      S.pushNews(g, 'tdWon', cs.what);
      U.toast('⚖️ 提訴が認められた！', 'good');
      U.pop('⚖️ 不問', 'crit');
    } else {
      GP.sound.play('dnf');
      U.log(g, '⚖️ 「' + cs.what + '」は使用禁止に。' + where + ' の性能 -' + r.lost.toFixed(1) +
        (r.rarDown ? '／パーツの格も1段下がった' : '') +
        (appeal ? '（提訴は退けられ、費用 -' + money(cs.fee) + '万）'
                : '。ばらして解析したぶん 研究P +' + r.rp), 'bad');
      U.toast('⚖️ 「' + cs.what + '」が使用禁止に', 'bad');
      S.pushNews(g, 'tdLost', cs.what);
    }
    S.save(g); render();
    // 続けて審議が残っていれば、次の件へ
    if ((g.tdPending || []).length) setTimeout(askDirective, 500);
  }

  /* マシンが次の世代に上がったことを知らせる */
  function announceGen(up) {
    GP.sound.play('crit');
    U.log(g, '🎊 パーツが出そろい、マシンが「' + up.to + '」に更新された！ ' +
             'パーツ上限 ' + up.cap + '／車体上限 ' + up.bodyCap, 'good');
    /* 仕込んであったぶんは、ここで新型の出発点になる。
       黙って消えると「バーが 0% に戻った」としか見えない      */
    if (up.advance > 0.05) {
      /* 日誌は素のテキストとして出す（ui.js が esc する）。
         ここに飾りのタグを混ぜると、そのまま文字として出てしまう  */
      U.log(g, '🌱 仕込んであった ' + up.stock + ' が、そのまま新型の出発点になった' +
               '（車体の各項目 +' + up.advance + '）。' +
               '仕込みはここで使い切ったので、また 0 から溜まります', 'good');
      U.pop('🌱 仕込み +' + up.advance, 'good');
    }
    U.toast('🎊 マシンが「' + up.to + '」に更新！', 'good');
    U.pop('🏎️ ' + up.to, 'crit');
  }

  function gameOver() {
    GP.sound.play('bad');
    U.modal('💀 ゲームオーバー', '<p class="lead">資金が尽き、チームは解散となった…</p>' +
      '<p class="desc">シーズン ' + g.season + ' ／ 通算タイトル：コンストラクターズ ' + g.titles.teams + ' 回、ドライバーズ ' + g.titles.drivers + ' 回</p>',
      [{ label: '最初からやり直す', cls: 'primary', fn: () => { S.wipe(); location.reload(); } }],
      { noClose: true });
  }

  /* =======================================================
     ヘルパー
     ======================================================= */
  function bindPick(fn) {
    Array.prototype.forEach.call($('modalBody').querySelectorAll('.pickbtn[data-k]'), b => {
      if (b.tagName === 'BUTTON') b.onclick = () => fn(b.dataset.k);
    });
  }

  /* =======================================================
     本拠地ハブ
     建物がそのまま入口になる。押すと、その設備の画面が開く。
     「休養」だけは押した瞬間に1週進むので、建物には割り当てない。
     ======================================================= */
  /* 施設の内装。コマンド画面の先頭に、その施設の部屋を出す。
     レベルが上がるほど機材と人が増え、部屋が広くなる。            */
  function interiorHTML(key) {
    /* 部屋は画面のいちばん上に出す。開いた瞬間に「どこに来たか」が
       見えるようにするため。縦持ちでは天井を切って帯の高さに収める  */
    return '<div class="intwrap top"><canvas id="intCv" width="' + GP.interior.W +
           '" height="' + GP.interior.H + '" data-fac="' + key + '"></canvas></div>';
  }
  function paintInterior() {
    const cv = $('intCv');
    if (cv) GP.interior.start(cv, g, cv.dataset.fac);
  }

  /* ---- コマンドの見返り ----
     どのコマンドも「1週」としか言っていなかったので、
     何が幾つ動くのかを比べられなかった。
     数字は、その画面が実際に使っている式から出す（二重に持たない） */
  function cmdHints() {
    const t = S.trackAt(g, g.nextRace);
    const h = {};
    // 整備：信頼性がどこまで戻るか（整備の画面と同じ関数 maintainPreview で出す）
    {
      const mp = A.maintainPreview ? A.maintainPreview() : null;
      const now = mp ? mp.now : S.reliability(g);
      const after = mp ? mp.after : now;
      h.cMaintain = Math.round(now) >= 99 ? '信頼性 99% 万全'
        : '信頼性 ' + Math.round(now) + '→' + Math.round(after);
    }
    // 開発：今週、工房と技術部門がひとりでに進めるぶん
    {
      /* 押さなくても毎週進むぶん。押すのは、その上に足す一手 */
      h.cCar = '自動で 今週 +' + S.autoImpStep(g, 'pu').toFixed(1);
    }
    // ドライバー：練習で能力がどれだけ伸びるか（doTrain と同じ式 trainExpect で出す）
    {
      const d = (g.drivers || [])[0];
      if (d && A.trainExpect) h.cDriver = '練習 能力 +' + A.trainExpect(d, 'speed').toFixed(1);
    }
    // 営業：プロモーションの見込み（doPromo と同じ式のならし）
    {
      const f = Math.round((180 + g.fans * 0.10) * (1 + g.facilities.market * 0.18));
      h.cSponsor = 'ファン +' + U.money(f);
    }
    // 休養：調子とクルーの疲れ
    {
      const cw = Math.round(S.crewPenalty(g).level);
      const fm = Math.round((g.drivers || []).reduce((a, d) => a + d.form, 0) /
                            Math.max(1, (g.drivers || []).length));
      const up = Math.min(122, fm + 10) - fm;
      // 疲れが溜まっていないときに「疲労 0→0」と言っても何も伝わらない
      h.cRest = cw >= 8 ? '疲労 -' + Math.min(cw, 18) + ' ／ 調子 +' + up
                        : (up > 0 ? '調子 +' + up : 'みんな万全');
    }
    h.cMeet = '週は進まない';
    {
      const row = g.crunchRow || 0;
      h.cCrunch = g.crunch ? '徹夜中。次の1回が2回ぶん'
        : row > 0 ? '反動あり。' + (row + 1) + '回目は高くつく'
        : '次の1回が2回ぶん';
    }
    return h;
  }

  function paintCmdHints() {
    let h = {};
    try { h = cmdHints(); } catch (e) { h = {}; }
    Object.keys(h).forEach(id => {
      const el = $(id);
      if (!el || !h[id]) return;
      let s2 = el.querySelector('.cmd-hint');
      if (!s2) {
        s2 = document.createElement('em');
        s2.className = 'cmd-hint';
        el.appendChild(s2);
      }
      s2.textContent = h[id];
    });
  }

  function render() {
    U.renderAll(g, specialOf(g));
    A.bindHub();
    const race = isRaceWeek();
    const offs = !!g.offseason;
    $('cmdNormal').style.display = (offs || race) ? 'none' : '';
    $('cmdRace').style.display = (!offs && race) ? '' : 'none';
    // カート場を持っているときだけ、週コマンドに出す
    const kb = $('cKart');
    if (kb) kb.style.display = S.hasEstate(g, 'kart') ? '' : 'none';
    // グリッドに立っている間は、大きなボタンをそのまま決勝への進行にする
    const rg = $('cRaceGo');
    if (rg) {
      const onGrid = !!g.onGrid && !!A.prePack;
      const W = S.seriesWords(g);
      rg.innerHTML = onGrid ? '<span>🚦</span>決勝へ進む！'
                            : '<span>🏁</span>' + W.go.replace('🏁 ', '');
      rg.classList.toggle('go', onGrid);
    }
    if ($('cmdOff')) $('cmdOff').style.display = offs ? '' : 'none';
    if (!offs && !race) paintCmdHints();
    const btn = $('specialGo');
    if (btn) btn.onclick = enterSpecial;
    const skip = $('specialSkip');
    if (skip) skip.onclick = () => {
      const sp = specialOf(g);
      g.special = null;
      if (sp) U.log(g, sp.icon + ' ' + sp.name + ' への招待を辞退した。');
      S.save(g); render();
    };
  }

  /* =======================================================
     初期化
     ======================================================= */
  /* 見た目の切り替え。HD-2D（オクトパストラベラー風）を既定にする */
  const SKIN_KEY = 'gp_skin';
  function applySkin(k) {
    if (k === 'hd') document.body.setAttribute('data-skin', 'hd');
    else document.body.removeAttribute('data-skin');
    try { localStorage.setItem(SKIN_KEY, k); } catch (e) {}
  }
  function currentSkin() {
    let k = null;
    try { k = localStorage.getItem(SKIN_KEY); } catch (e) {}
    return k === 'kairo' ? 'kairo' : 'hd';
  }
  function bindSkin() {
    const btn = $('tSkin');
    if (!btn) return;
    const paint = () => {
      const hd = currentSkin() === 'hd';
      btn.textContent = hd ? '🌙' : '🎨';
      btn.title = hd ? '見た目：HD-2D（押すとカイロ風へ）' : '見た目：カイロ風（押すとHD-2Dへ）';
    };
    applySkin(currentSkin());
    paint();
    btn.onclick = () => { applySkin(currentSkin() === 'hd' ? 'kairo' : 'hd'); paint(); };
  }

  /* =======================================================
     設定（⚙️）
     競技の切り替え・保存の枠・ファイルへの持ち出し・最初から。
     続きは競技ごとに自動で残るので、サーキットとラリーを行き来できる
     ======================================================= */
  function inRunningRace() {
    const vis = el => el && getComputedStyle(el).display !== 'none' && el.offsetHeight > 50;
    return vis($('raceScreen')) || vis($('rallyScreen'));
  }
  function fmtWhen(t) {
    const d = new Date(t);
    return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }
  function metaLine(m) {
    return (m.series === 'wrc' ? '🏁 ' : '🏎️ ') + esc(m.team) + '　S' + m.season + ' W' + m.week + '　💰' + money(m.funds) + '万';
  }
  function switchTo(g2) {
    g = g2; syncG(); U.closeModal(); U.closePopup();
    document.body.classList.remove('preboot'); render();
  }
  /* 公開ページ（claude.ai の中）では、ページが勝手に保存できない。
     用意されている保存の窓口があればそちらへ渡し、無ければふつうのダウンロード */
  function exportSave() {
    const txt = S.exportText(g);
    const name = 'grandprix_' + String(g.team || 'team').replace(/[\\/:*?"<>|]/g, '_') + '_S' + g.season + 'W' + g.week + '.json';
    const plain = () => {
      const blob = new Blob([txt], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 800);
      U.toast('📤 書き出しました', 'good');
    };
    const C = window.claude;
    if (!C || typeof C.use !== 'function') { plain(); return; }
    U.toast('📤 保存の確認を出します…', 'good');
    C.use('downloads').then(dl => {
      if (!dl) { plain(); return; }
      return dl.save({ filename: name, data: txt })
        .then(() => U.toast('📤 書き出しました', 'good'))
        .catch(e => {
          const code = e && e.code;
          if (code === 'declined') U.toast('書き出しをやめました', 'warn');
          else if (code === 'rate_limited') U.toast('少し待ってから、もう一度押してください', 'warn');
          else U.toast('ここでは書き出せませんでした（' + (code || 'unavailable') + '）', 'bad');
        });
    }).catch(plain);
  }
  function openSettings() {
    if (inRunningRace()) { U.toast('走り終えてから開けます', 'warn'); return; }
    const cur = S.seriesKey(g);
    const SER = [{ key: 'f1', icon: '🏎️', name: 'グランプリ' }, { key: 'wrc', icon: '🏁', name: 'ラリー' }];
    let body = '<div class="sub">🔀 競技を切り替える</div>' +
      '<p class="desc">グランプリとラリーは、別々に続きが残ります。切り替える前に、いまのチームは自動で保存されます。</p><div class="pick">';
    SER.forEach(x => {
      const on = x.key === cur;
      const m = on ? null : S.autoMeta(x.key);
      body += '<button class="pickbtn' + (on ? ' on' : '') + '" data-set="series" data-s="' + x.key + '">' +
        '<span class="pb-ic">' + x.icon + '</span><span class="pb-body"><b>' + x.name + (on ? '　いまここ' : '') + '</b>' +
        '<small>' + (on ? esc(g.team) + '　S' + g.season + ' W' + g.week
                        : m ? 'つづきから：' + metaLine(m) : '新しいチームを立ち上げる') + '</small></span></button>';
    });
    body += '</div>';
    body += '<div class="sub">💾 保存の枠</div>' +
      '<p class="desc">進み具合はいつも自動で残っています。ここは、あとで戻れるように取っておく枠です。</p>';
    for (let n = 1; n <= S.SLOTS; n++) {
      const m = S.slotMeta(n);
      body += '<div class="slotrow"><div class="slot-body"><b>枠 ' + n + '</b><small>' +
        (m ? metaLine(m) + '　<em>' + fmtWhen(m.at) + '</em>' : '空き') + '</small></div>' +
        '<button class="btn small" data-set="save" data-n="' + n + '">保存</button>' +
        (m ? '<button class="btn small" data-set="load" data-n="' + n + '">読み込む</button>' +
             '<button class="btn small danger" data-set="del" data-n="' + n + '">消す</button>' : '') + '</div>';
    }
    body += '<div class="sub">📦 ファイルにする</div>' +
      '<p class="desc">別の端末やブラウザへ持っていくとき、ブラウザのデータを消す前に。</p>' +
      '<div class="pick"><button class="pickbtn" data-set="export"><span class="pb-ic">📤</span>' +
      '<span class="pb-body"><b>ファイルに書き出す</b><small>いまのチームを .json で保存します</small></span></button>' +
      '<button class="pickbtn" data-set="import"><span class="pb-ic">📥</span>' +
      '<span class="pb-body"><b>ファイルから読み込む</b><small>書き出した .json を選びます。いまのチームは置き換わります</small></span></button></div>' +
      '<input type="file" id="setFile" accept=".json,application/json" style="display:none">';
    body += '<div class="sub">🗑️ 最初から</div><div class="pick"><button class="pickbtn cant" data-set="wipe">' +
      '<span class="pb-ic" style="background:#8a2a2a">🗑️</span><span class="pb-body"><b>この競技を最初から</b>' +
      '<small>いまのチームを消して、新しく立ち上げます。保存の枠は残ります</small></span></button></div>';
    U.modal('⚙️ 設定', body, [{ label: '閉じる', fn: U.closeModal }]);
    const serName = s => (s === 'wrc' ? '🏁 ラリー' : '🏎️ グランプリ');
    Array.prototype.forEach.call($('modalBody').querySelectorAll('[data-set]'), b => {
      b.onclick = () => {
        GP.sound.play('tap');
        const k = b.dataset.set, n = +b.dataset.n;
        if (k === 'series') {
          const s = b.dataset.s;
          if (s === cur) return;
          S.save(g);
          const g2 = S.loadAuto(s);
          if (g2) { switchTo(g2); S.save(g); U.toast(serName(s) + 'のチームに切り替えました', 'good'); }
          else { U.closeModal(); showTitle({ series: s, fresh: true }); }
          return;
        }
        if (k === 'save') {
          const doSave = () => { S.saveSlot(n, g); U.closePopup(); U.toast('💾 枠 ' + n + ' に保存しました', 'good'); openSettings(); };
          if (S.slotMeta(n)) {
            U.popup('枠 ' + n + ' に上書き？', '<p class="lead">いま入っている保存は消えます。</p>',
              [{ label: '上書きする', cls: 'primary', fn: doSave }, { label: 'やめる', fn: U.closePopup }]);
          } else doSave();
          return;
        }
        if (k === 'load') {
          U.popup('枠 ' + n + ' を読み込む？', '<p class="lead">いまのチームの進みは自動保存に残っていますが、画面はこの枠の内容に置き換わります。</p>',
            [{ label: '読み込む', cls: 'primary', fn: () => {
                const g2 = S.loadSlot(n);
                if (!g2) { U.toast('読み込めませんでした', 'bad'); return; }
                switchTo(g2); S.save(g); U.toast('📂 枠 ' + n + ' を読み込みました', 'good');
              } }, { label: 'やめる', fn: U.closePopup }]);
          return;
        }
        if (k === 'del') {
          U.popup('枠 ' + n + ' を消す？', '<p class="lead">元には戻せません。</p>',
            [{ label: '消す', cls: 'danger', fn: () => { S.deleteSlot(n); U.closePopup(); openSettings(); } },
             { label: 'やめる', fn: U.closePopup }]);
          return;
        }
        if (k === 'export') { exportSave(); return; }
        if (k === 'import') { const fi = $('setFile'); if (fi) fi.click(); return; }
        if (k === 'wipe') {
          U.popup('本当に最初から？', '<p class="lead">' + serName(cur) + 'のチームを消します。元には戻せません。</p>',
            [{ label: 'はい', cls: 'danger', fn: () => { S.wipe(cur); location.reload(); } },
             { label: 'いいえ', fn: U.closePopup }]);
        }
      };
    });
    const fi = $('setFile');
    if (fi) fi.onchange = () => {
      const f = fi.files && fi.files[0];
      if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        const g2 = S.importText(String(r.result || ''));
        if (!g2) { U.toast('このファイルは読めませんでした', 'bad'); return; }
        switchTo(g2); S.save(g); U.toast('📥 ' + g2.team + ' を読み込みました', 'good');
      };
      r.readAsText(f);
    };
  }
  function bindSettings() {
    const btn = $('tSet');
    if (btn) btn.onclick = () => { GP.sound.play('tap'); openSettings(); };
  }

  function bindSound() {
    const btn = $('tSound');
    const paint = () => { btn.textContent = GP.sound.isOn() ? '🔊' : '🔇'; btn.classList.toggle('off', !GP.sound.isOn()); };
    paint();
    btn.onclick = () => { GP.sound.setOn(!GP.sound.isOn()); paint(); };
    // ブラウザの制限があるので、最初の操作で音を使えるようにしておく。
    // Safari は pointerdown だけでは解除されないことがあるため、複数の操作で受ける
    const gestures = ['pointerdown', 'touchend', 'click', 'keydown'];
    const unlock = () => {
      GP.sound.unlock();
      gestures.forEach(g2 => document.removeEventListener(g2, unlock));
    };
    gestures.forEach(g2 => document.addEventListener(g2, unlock));
    // ボタン類には共通のクリック音を付ける
    document.addEventListener('pointerdown', ev => {
      const t = ev.target.closest && ev.target.closest('button');
      if (!t || t.disabled) return;
      if (t.id === 'tSound') return;
      GP.sound.play(t.classList.contains('cmd') || t.classList.contains('primary') ? 'click' : 'tap', 40);
    });
  }

  /* ---- 開発チケットの札 ----
     上のバーに出ているのに、押せないし名前もないので、
     何の絵なのか分からなかった。押したら答えるようにする   */
  function openTicketInfo() {
    const tk = g.tickets || 0;
    const d = S.diffOf(g);
    const h = '<div class="popsum"><span class="pb-ic" style="background:#c9a227">🎫</span>' +
      '<span class="popsum-b"><b>開発チケット</b>' +
      '<small>いま <b>' + tk + '枚</b> 持っています</small></span></div>' +
      '<p class="desc">入賞から遠ざかっているチームに、' +
      '連盟から届く券です。</p>' +
      '<div class="popcost"><span>使うと</span><span><b>その1回で週が進みません</b></span></div>' +
      '<div class="popcost"><span>資金と研究P</span><span>いつもどおりかかります</span></div>' +
      '<div class="popcost"><span>使える場所</span><span>🏎️ 開発 の中の<br>' +
      '設計室・工房・ガレージ・研究所</span></div>' +
      '<div class="popcost"><span>届く条件</span><span>入賞なしが <b>' +
      d.ticket + '戦</b> 続いたとき（' + esc(d.name) + '）</span></div>' +
      '<div class="popcost"><span>持てる枚数</span><span><b>' + D.TICKET.max +
      '枚まで</b>。これ以上は、券のかわりに<br>支援金が届きます（+' +
      money(S.ticketCash(g)) + '万）</span></div>' +
      '<div class="popcost"><span>年をまたぐと</span><span>失効します。残った1枚は<br>' +
      '<b>+' + money(S.ticketCash(g)) + '万</b> で連盟が買い取ります</span></div>' +
      '<p class="note">レースまでに動ける回数は、金よりずっと足りません。' +
      'この券はその1回をまるごと引き受けてくれるので、' +
      '<b>その週は、開発ともうひとつを両方やれます</b>。' +
      '強い券なので、貯め込めないようにしてあります。</p>';
    U.popup('🎫 開発チケット', h,
      [{ label: '閉じる', cls: 'primary', fn: () => { GP.sound.play('tap'); U.closePopup(); } }]);
  }

  function bindCommands() {
    const map = {
      cCar: A.cmdCar, cDriver: A.cmdDriverMenu, cMaintain: A.cmdMaintain,
      cSponsor: A.cmdSponsor, cRest: cmdRest, cMeet: A.cmdMeet,
      cLogi: A.cmdLogi, cLogiR: A.cmdLogi, cLogiO: A.cmdLogi,
      cGarage: A.cmdGarage, cFacility: A.cmdFacility, cStaff: A.cmdStaff, cInfo: A.cmdInfo,
      cRaceGo: () => (S.isRally(g) ? A.cmdRally() : A.cmdRace()), cGarageR: A.cmdGarage, cStaffR: A.cmdStaff,
      cOffGo: A.doOffNext, cStaffO: A.cmdStaff, cInfoO: A.cmdInfo,
      cGarageO: A.cmdGarage, cFacilityO: A.cmdFacility, cFacilityR: A.cmdFacility,
      cOwner: A.cmdOwner, cOwnerR: A.cmdOwner, cOwnerO: A.cmdOwner,
      cCrunch: A.cmdCrunch, cKart: A.askKart, tTicketBox: openTicketInfo,
      cEngine: A.cmdEngine, cEngineR: A.cmdEngine, cEngineO: A.cmdEngine
    };
    /* いま開いている画面がどのコマンドのものかを控えておく。
       ヘルプへ寄り道したあと、ここへ戻ってこられるようにするため。
       控えたものが実際にモーダルを開いたかどうかは ui.js が見分ける */
    Object.keys(map).forEach(id => {
      const el = $(id);
      if (!el) return;
      el.onclick = function () {
        A.pendingCmd = { fn: map[id], label: (el.textContent || '').replace(/\s+/g, ' ').trim() };
        /* クリックのイベントは渡さない。渡すと cmdInfo(tab) のような
           引数つきのコマンドが MouseEvent を「タブ」だと思い込み、
           どのタブにも当たらず最後の枝（記録）を開いていた        */
        return map[id].call(this);
      };
    });
    /* ホームの札に出したパワーユニットの一行。
       札は毎週描き直されるので、個々に繋がず、上から一度だけ受ける */
    /* 本拠地の「今週の一手」。押したら、その話をした人をそのまま開く */
    document.addEventListener('click', function (ev) {
      const t = ev.target && ev.target.closest ? ev.target.closest('[data-weektip]') : null;
      if (!t || t.closest('#modalBody')) return;
      ev.preventDefault();
      GP.sound.play('tap');
      if (A.openTalk) A.openTalk('technical');
      else if (A.cmdMeet) A.cmdMeet();
    });
    /* はじめの手引き。行を押したら、その部屋をそのまま開く */
    document.addEventListener('click', function (ev) {
      const off = ev.target && ev.target.closest ? ev.target.closest('[data-guideoff]') : null;
      if (off) {
        ev.preventDefault(); GP.sound.play('tap');
        g.guide = g.guide || {}; g.guide.off = 1; S.save(g); render();
        U.toast('🧭 案内をしまいました（❓ からいつでも読めます）', 'good');
        return;
      }
      const t = ev.target && ev.target.closest ? ev.target.closest('[data-guide]') : null;
      if (!t || t.closest('#modalBody')) return;
      ev.preventDefault();
      GP.sound.play('tap');
      const go = { design: 'cmdDesign', make: 'cmdShop', fit: 'cmdGarage',
                   hire: 'cmdStaff', race: 'cmdRace' }[t.dataset.guide];
      if (go && typeof A[go] === 'function') A[go]();
    });
    document.addEventListener('click', function (ev) {
      const b = ev.target && ev.target.closest ? ev.target.closest('[data-pu]') : null;
      if (!b) return;
      // 画面（モーダル・週末）の中のものは、その画面が自分で繋いでいる
      if (b.closest('#modalBody')) return;
      ev.preventDefault();
      GP.sound.play('tap');
      A.openPu();
    });
    /* Esc で閉じる。小窓が開いていればそちらが先。
       暗くして見た目だけ手前に出しても、
       キーボードには「閉じかた」が用意されていなかった   */
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape' && ev.keyCode !== 27) return;
      if (U.popupOpen()) { ev.preventDefault(); GP.sound.play('tap'); U.closePopup(); return; }
      const m = $('modal');
      // タイトル画面のように閉じさせない場面では、✕を隠してある
      if (m && /show/.test(m.className) && $('modalClose').style.display !== 'none') {
        ev.preventDefault(); GP.sound.play('tap'); U.closeModal();
      }
    });
    $('modalClose').onclick = U.closeModal;
    /* 小窓。✕と、外側の暗いところを触れば閉じる。
       下のモーダルは触らないので、閉じれば元の場所に戻る   */
    $('popClose').onclick = () => { GP.sound.play('tap'); U.closePopup(); };
    $('pop').onclick = ev => { if (ev.target === $('pop')) U.closePopup(); };
    // 数値は「レース全体を何秒で再生するか」。既定は「ゆっくり」
    /* じっくり（既定）を基準に、そこから3段だけ速くできる。
       数字は「レース全体を何秒で見せるか」 */
    const speeds = { rvSpeed0: 330, rvSpeed1: 170, rvSpeed2: 80, rvSpeed3: 22 };
    const allIds = Object.keys(speeds).concat(['rvSpeedReal']);
    const mark = id => allIds.forEach(o => { const el = $(o); if (el) el.classList.toggle('primary', o === id); });
    Object.keys(speeds).forEach(id => {
      $(id).onclick = () => { RV.setSpeed(speeds[id]); mark(id); };
    });
    // 実時間：実際のレースと同じ速さで進む。何分かかるかを添えておく
    const real = $('rvSpeedReal');
    if (real) real.onclick = () => {
      const sec = RV.setRealtime();
      mark('rvSpeedReal');
      U.toast('⏱ 実時間で進みます（残り約 ' + Math.ceil(sec / 60) + ' 分）', 'good');
    };
    $('rvSkip').onclick = () => RV.skip();
    // 📋 タイミング：全車のセクター・ラップ・ベスト・前車とのギャップ
    const tm = $('rvTiming');
    if (tm) tm.onclick = () => {
      const on = RV.setTiming(!tm.classList.contains('primary'));
      tm.classList.toggle('primary', on);
      GP.sound.play('tap');
    };
    Array.prototype.forEach.call($('rvCam').children, b => {
      b.onclick = () => { GP.sound.play('tap'); RV.setCamMode(b.dataset.cam); };
    });
  }

  /* ---------- 休養 ----------
     押した瞬間に1週が消えるだけで、何が起きたのかは
     「回復した」の一行しか出ていなかった。
     効き先が4つもあるのに、どれがどれだけ戻るのかが読めない。
     決める前に、いまの数字と休んだあとの数字を並べて見せる。   */
  /* 休むのは人。マシンは休んでも直らない——直すのは「🛠️ 整備」。
     以前はここで部品のコンディションまで戻していたが、
     整備の立場がぼやけるだけだったので外した                */
  const REST = { form: [6, 14], crew: [14, 22] };
  function restPreviewHTML() {
    const mid = a => (a[0] + a[1]) / 2;
    const cwNow = S.crewPenalty(g);
    const cwLv = Math.round(cwNow.level);
    const cwTo = Math.max(0, Math.round(cwNow.level - mid(REST.crew)));
    const cwAfter = (() => {
      const back = g.logi ? g.logi.crew : null;
      S.restCrew(g, mid(REST.crew));
      const v = S.crewPenalty(g);
      if (g.logi) g.logi.crew = back;
      return v;
    })();
    const row = (a, b, c2) => '<div class="popcost"><span>' + a + '</span><span>' + b +
      (c2 ? '<br><small>' + c2 + '</small>' : '') + '</span></div>';

    let h = '<p class="desc">1週を使って、チーム全体を休ませます。効くのは次の3つで、' +
      '<b>どれも人のほう</b>。マシンのコンディションは休んでも戻りません' +
      '（直すのは「🛠️ 整備」）。</p>' +
      (g.crunch
        ? '<p class="note"><b class="warn">いまは徹夜態勢です。</b>' +
          '休むと、この週の「2回ぶん」は使われないまま消えます。' +
          '開発・研究・整備・練習のどれかに使ってから休むほうが得です。</p>'
        : '');

    // ① ドライバーの調子
    h += '<div class="sub small">🧑‍✈️ ドライバーの調子</div>';
    (g.drivers || []).forEach(d => {
      const pr = S.persOf(d);
      const lo = Math.round(S.clamp(d.form + REST.form[0] * pr.rest, 62, 122));
      const hi = Math.round(S.clamp(d.form + REST.form[1] * pr.rest, 62, 122));
      h += row(esc(d.name) + ' <em class="pnote">' + pr.icon + ' ' + esc(pr.name) +
        ' ×' + pr.rest.toFixed(2) + '</em>',
        '<b>' + Math.round(d.form) + '</b> → <b>' + lo + '〜' + hi + '</b>' +
        (hi >= 122 ? '<br><small>上限 122 に届きます</small>' : ''));
    });
    h += '<p class="note">休みの効きは性格しだいです。調子が戻れば、そのまま速さに出ます。</p>';

    // ② クルーの疲労
    h += '<div class="sub small">🧑‍🔧 クルーの疲労</div>' +
      row('疲労', '<b>' + cwLv + '</b> → <b>' + cwTo + '</b>',
        'ピット作業 +' + cwNow.pit.toFixed(2) + '秒 → +' + cwAfter.pit.toFixed(2) + '秒' +
        '／信頼性 -' + cwNow.rel.toFixed(1) + ' → -' + cwAfter.rel.toFixed(1) +
        '／作業ミス ' + (cwNow.mistake * 100).toFixed(1) + '% → ' +
        (cwAfter.mistake * 100).toFixed(1) + '%');

    // ③ 徹夜の反動
    const rowN = g.crunchRow || 0;
    h += '<div class="sub small">🌙 徹夜の反動</div>' +
      row('連続徹夜', rowN ? '<b>' + rowN + '週ぶん</b> → <b>0</b>' : '<b>なし</b>',
        rowN ? '徹夜は続けるほど代償（調子とコンディションの減り、費用）が' +
               '大きくなります。休めば、積み上がったぶんは帳消しになります'
             : '徹夜を続けたあとに休むと、積み上がった代償が抜けます');
    return h;
  }

  function cmdRest() {
    U.popup('☕ 休養', restPreviewHTML(), [
      { label: '☕ 休む（1週）', cls: 'primary', fn: () => { U.closePopup(); doRest(); } },
      { label: 'やめる', fn: () => { GP.sound.play('tap'); U.closePopup(); } }
    ]);
  }

  function doRest() {
    g.crunchRow = 0;                 // 休むと徹夜の反動が抜ける
    const before = (g.drivers || []).map(d => d.form);
    g.drivers.forEach(d => { d.form = S.clamp(d.form + S.rnd(REST.form[0], REST.form[1]) * S.persOf(d).rest, 62, 122); });
    const crewBefore = Math.round(S.crewPenalty(g).level);
    S.restCrew(g, S.rnd(REST.crew[0], REST.crew[1]));
    const crewAfter = Math.round(S.crewPenalty(g).level);
    // 何がどれだけ戻ったのかを、そのまま書き残す
    const forms = (g.drivers || []).map((d, i) =>
      esc(d.name) + ' ' + Math.round(before[i]) + '→' + Math.round(d.form)).join('／');
    U.log(g, '☕ チーム全体で休養をとった。調子 ' + forms +
      '／クルーの疲労 ' + crewBefore + '→' + crewAfter + '。');
    U.pop('☕ 回復', 'good');
    endWeek();
  }

  /* ---------- タイトル画面 ---------- */
  function showTitle(opts) {
    opts = opts || {};
    const saved = S.load();
    /* 続きは競技ごとに残っている。古い保存だけがある端末では、それを出す */
    /* いま遊んでいた側は「いまの続き」のほうが新しい。競技ごとの控えは、もう片方のぶん */
    let autos = ['f1', 'wrc'].map(s => ({ s: s, g: (saved && S.seriesKey(saved) === s) ? saved : S.loadAuto(s) })).filter(x => x.g);
    // 最後に遊んでいたほうを先頭に。押す場所がいつも同じになる
    if (saved) autos.sort((a, b2) => (a.s === S.seriesKey(saved) ? -1 : 0) - (b2.s === S.seriesKey(saved) ? -1 : 0));
    if (opts.fresh) autos = [];
    const pre = opts.series || 'f1';
    const colors = ['#e04a3f', '#3a7ad9', '#4ea63f', '#f0a020', '#b06fd0', '#12b5b0'];
    /* どちらの競技で立ち上げるか。運営の部分はまったく同じで、
       回る場所と週末の中身だけが変わる                        */
    const SERIES = [
      { key: 'f1',  icon: '🏎️', name: 'グランプリ',
        short: 'ピットとタイヤの読み合い', desc: '予選で前に並び、決勝で抜く。ピットとタイヤの読み合い。' },
      { key: 'wrc', icon: '🏁', name: 'ラリー',
        short: 'ワールドラリー', desc: '1台ずつ出てタイムを競う。コ・ドライバー、路面、走行順。' }
    ];
    let body = '<div class="titlewrap">' +
      '<p class="lead">あなたは弱小チームの新オーナー。<br>マシンを開発し、ドライバーを育て、世界の頂点を目指そう！</p>' +
      '<label class="fld">チーム名<input id="inTeam" maxlength="12" value="ニューカマーGP"></label>' +
      '<div class="fld">どの競技で戦うか<div class="diffs series">' +
      SERIES.map((x, i) => '<button class="diffbtn' + (x.key === pre ? ' on' : '') + '" data-s="' + x.key + '"' +
        ' style="--dc:' + (i === 0 ? '#e2664a' : '#96683a') + '"><b>' + x.icon + ' ' + x.name +
        '</b><small>' + esc(x.short) + '</small></button>').join('') +
      '</div><p class="desc" id="serDesc"></p></div>' +
      '<div class="fld">チームカラー<div class="colors">' +
      colors.map((c, i) => '<button class="colorbtn' + (i === 0 ? ' on' : '') + '" data-c="' + c + '" style="background:' + c + '"></button>').join('') +
      '</div></div>' +
      '<div class="fld">難易度<div class="diffs">' +
      D.DIFFICULTIES.map(d => '<button class="diffbtn' + (d.key === 'normal' ? ' on' : '') + '" data-m="' + d.key + '"' +
        ' style="--dc:' + d.color + '"><b>' + d.icon + ' ' + d.name + '</b><small>' + esc(d.short) + '</small></button>').join('') +
      '</div><p class="desc" id="diffDesc"></p></div></div>';
    const btns = [{ label: '🏁 チームを立ち上げる', cls: 'primary', fn: () => {
      const name = ($('inTeam').value || '').trim() || 'ニューカマーGP';
      const c = $('modalBody').querySelector('.colorbtn.on').dataset.c;
      const m = $('modalBody').querySelector('.diffs:not(.series) .diffbtn.on').dataset.m;
      const sr = $('modalBody').querySelector('.diffs.series .diffbtn.on').dataset.s;
      g = S.newGame(name, c, m, sr);
      syncG();
      U.log(g, '🚩 ' + name + ' が発足！ 目指すは世界の頂点！', 'good');
      U.closeModal(); document.body.classList.remove('preboot'); S.save(g); render();
      U.toast('チーム「' + name + '」発足！', 'good');
    } }];
    autos.slice().reverse().forEach(x => btns.unshift({
      label: '▶ つづきから ' + (x.s === 'wrc' ? '🏁 ' : '🏎️ ') + esc(x.g.team) + '（S' + x.g.season + ' W' + x.g.week + '）', cls: 'primary',
      fn: () => { g = x.g; syncG(); U.closeModal();
                  document.body.classList.remove('preboot'); S.save(g); render(); } }));
    if (opts.fresh) btns.push({ label: '← 戻る', fn: U.closeModal });

    U.modal('🏎️ グランプリ物語', body, btns, { noClose: true });
    Array.prototype.forEach.call($('modalBody').querySelectorAll('.colorbtn'), b => {
      b.onclick = () => {
        Array.prototype.forEach.call(b.parentElement.children, c => c.classList.remove('on'));
        b.classList.add('on');
      };
    });
    const showDiff = key => {
      const d = D.DIFFICULTIES.find(x => x.key === key);
      $('diffDesc').textContent = d ? d.desc : '';
    };
    Array.prototype.forEach.call($('modalBody').querySelectorAll('.diffbtn'), b => {
      b.onclick = () => {
        Array.prototype.forEach.call(b.parentElement.children, c => c.classList.remove('on'));
        b.classList.add('on');
        if (b.dataset.m) showDiff(b.dataset.m);
        else if (b.dataset.s) showSeries(b.dataset.s);
      };
    });
    const showSeries = key => {
      const x = SERIES.filter(v => v.key === key)[0];
      if ($('serDesc')) $('serDesc').textContent = x ? x.desc : '';
    };
    showSeries('f1');
    showDiff('normal');
  }

  /* ---------- エラーの可視化 ----------
     手元で再現できない環境（別ブラウザ・別端末）で問題が起きたとき、
     何が起きたのか画面上で分かるようにしておく                        */
  function showFatal(msg, where) {
    if (document.getElementById('fatalBox')) return;
    const box = document.createElement('div');
    box.id = 'fatalBox';
    box.innerHTML =
      '<div class="fatal-inner"><b>⚠️ エラーが発生しました</b>' +
      '<p>この内容を伝えていただければ原因を特定できます。</p>' +
      '<code></code>' +
      '<button id="fatalClose">閉じる</button></div>';
    box.querySelector('code').textContent =
      String(msg) + (where ? '\n' + where : '') +
      '\n' + navigator.userAgent;
    document.body.appendChild(box);
    box.querySelector('#fatalClose').onclick = () => box.remove();
  }

  window.addEventListener('error', ev => {
    showFatal(ev.message, (ev.filename || '') + ':' + (ev.lineno || '') + ':' + (ev.colno || ''));
  });
  window.addEventListener('unhandledrejection', ev => {
    showFatal((ev.reason && ev.reason.message) || ev.reason, '');
  });

  /* ---------- Service Worker（オフライン対応）----------
     file:// で直接開いた場合は登録できないが、その場合も普通に遊べる    */
  function registerSW() {
    if (!('serviceWorker' in navigator)) return;
    if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('sw.js').catch(() => {});
    });
  }

  window.addEventListener('DOMContentLoaded', () => {
    // 画面モジュールを先につなぐ。
    // コマンドの割り当ては、つながったあとの関数を見にいくため
    installScreens();
    registerSW();
    bindSkin();
    bindSound();
    bindSettings();
    bindCommands();
    document.body.classList.add('preboot');
    g = S.newGame('ニューカマーGP', '#e04a3f');   // 仮state（チーム作成までは非表示）
    syncG();
    render();
    showTitle();
    /* ✕ の出し入れは U.modal が画面ごとに決めるので、
       ここで見張っている必要はなくなった                */
  });
})();
