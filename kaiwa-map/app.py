"""会話マップ: リアルタイムの会話を「話題の地図」として表示するローカルサーバー。

  python app.py            マイク入力（Apple Silicon Mac）
  python app.py --demo     サンプル会話を再生（マイク不要）
  python app.py --no-mic   画面のテキスト入力だけで使う
"""
from __future__ import annotations

import faulthandler

faulthandler.enable()  # 異常終了したとき、どこで落ちたかを表示する

import argparse
import asyncio
import json
import os
import re
import sys
import time
from contextlib import asynccontextmanager
from pathlib import Path

import numpy as np
import uvicorn
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

ROOT = Path(__file__).parent
EMBED_MODEL = "sentence-transformers/paraphrase-multilingual-MiniLM-L12-v2"
CLAUDE_MODEL = os.environ.get("KAIWA_MODEL", "claude-haiku-5-5")
INSIGHT_INTERVAL = float(os.environ.get("KAIWA_INSIGHT_INTERVAL", "10"))
MIN_SUBSTANTIVE = 8  # これより短い発言（相槌など）は話題の判定に使わない


# ---------- 埋め込み（発言 → ベクトル） ----------

class Embedder:
    """fastembed の多言語モデルを使う。読み込めないときは文字ベースの簡易版に落とす。"""

    def __init__(self, kind: str):
        self.model = None
        self.name = "簡易（文字ベース）"
        self.join_th = 0.16
        if kind == "hash":
            return
        try:
            from fastembed import TextEmbedding

            # 既定の保存先は一時フォルダで、Mac の再起動で消えて毎回ダウンロードし直しになるため、消えない場所に置く
            self.model = TextEmbedding(EMBED_MODEL, cache_dir=str(Path.home() / ".cache" / "kaiwa-map"))
            self.name = "multilingual-MiniLM"
            self.join_th = 0.45
        except Exception as e:  # モデル未取得・オフライン初回など
            print(f"[embed] モデルを読み込めないため簡易版を使います: {e}")

    def __call__(self, text: str) -> np.ndarray:
        if self.model is not None:
            v = np.asarray(next(iter(self.model.embed([text]))), dtype=np.float32)
        else:
            v = self._hash(text)
        n = float(np.linalg.norm(v))
        return v / n if n else v

    @staticmethod
    def _hash(text: str, dim: int = 1024) -> np.ndarray:
        import zlib

        core = re.sub(r"[぀-ゟ\s、。！？!?,.「」・ー]", "", text)  # ひらがな・記号を除く
        v = np.zeros(dim, dtype=np.float32)
        grams = list(core) + [core[i : i + 2] for i in range(len(core) - 1)]
        for g in grams:
            v[zlib.crc32(g.encode()) % dim] += 2.0 if len(g) == 2 else 1.0
        return v


# ---------- 出てきたワードの抜き出し ----------

WORD_RE = re.compile(r"[一-龥々ヶ]{2,8}|[ァ-ヴー]{3,}|[A-Za-z][A-Za-z0-9]+")
STOP = set("今日 明日 昨日 今年 去年 来年 今回 次回 前回 最初 最後 必要 場合 感じ 自分 本当 大丈夫 以上 以下 一つ 二つ "
           "意味 一番 全部 一緒 最近 結構 多分 普通 問題 部分 以外 時間 可能 現実的 効率的 今年度".split())


def extract_words(text: str) -> list[str]:
    """漢字・カタカナ・英字のまとまりを語として拾う（形態素解析なしの簡易版）。"""
    return list(dict.fromkeys(w for w in WORD_RE.findall(text) if w not in STOP))


# ---------- 会話の状態 ----------

class Board:
    def __init__(self, embed: Embedder, join_th: float | None = None):
        self.embed = embed
        self.join_th = join_th or embed.join_th
        self.reset()
        self.current_speaker = "話者1"
        self.status = {"embedder": embed.name, "claude": "未接続", "source": ""}

    def reset(self):
        self.utts: list[dict] = []
        self.topics: list[dict] = []
        self.vecs: list[np.ndarray] = []
        self.stances: dict[str, str] = {}
        self.extra_speakers: list[str] = []
        self.now = ""
        self.direction = ""
        self.phase = ""
        self.decided: list[str] = []
        self.open: list[str] = []
        self.current_topic: int | None = None
        self.tasks: list[dict] = []          # やること {who, what, due}
        self.overall: list[str] = []         # ここまでの議論全体の要約（箇条書き。周期ごとに書き直す）
        self.digests: list[dict] = []        # 確定した「直近の要約」{from, to, text}（from/to は発言ID）
        self.pending: dict | None = None     # まだ発言が続いている区間の要約（次の周期で書き直す）

    def add(self, speaker: str, text: str, t: float | None = None) -> dict:
        vec = self.embed(text)
        substantive = len(text) >= MIN_SUBSTANTIVE
        topic = self._pick_topic(vec, substantive)
        if topic is None:
            topic = {"id": len(self.topics), "label": "", "summary": "", "sum": np.zeros_like(vec),
                     "centroid": vec, "utts": [], "fallback": text[:14]}
            self.topics.append(topic)
        if substantive:
            topic["sum"] = topic["sum"] + vec
            n = float(np.linalg.norm(topic["sum"]))
            topic["centroid"] = topic["sum"] / n if n else vec
        utt = {"id": len(self.utts), "t": t or time.time(), "speaker": speaker, "text": text, "topic": topic["id"],
               "words": extract_words(text)}
        topic["utts"].append(utt["id"])
        self.utts.append(utt)
        self.vecs.append(vec)
        self.current_topic = topic["id"]
        return utt

    def _pick_topic(self, vec, substantive):
        if not self.topics:
            return None
        cur = self.topics[self.current_topic] if self.current_topic is not None else None
        if not substantive and cur is not None:
            return cur  # 相槌は直前の話題にぶら下げる
        sims = np.array([float(t["centroid"] @ vec) for t in self.topics])
        if cur is not None:
            sims[cur["id"]] += 0.05  # 話の流れは続きやすいので少しひいきする
        best = int(sims.argmax())
        return self.topics[best] if sims[best] >= self.join_th else None

    def motion(self) -> str:
        """直近10発言の動き方（Claude なしでも出せる、議論の向きの目安）。"""
        recent = self.utts[-10:]
        if len(self.utts) < 4:
            return ""
        new = sum(1 for t in self.topics if t["utts"][0] >= recent[0]["id"])
        switches = sum(1 for a, b in zip(recent, recent[1:]) if a["topic"] != b["topic"])
        if new >= 2:
            return "広がっている"
        return "行き来している" if switches >= 4 else "深まっている"

    def snapshot(self) -> dict:
        names = list(dict.fromkeys([u["speaker"] for u in self.utts] + self.extra_speakers + [self.current_speaker]))
        counts = {n: 0 for n in names}
        topics = []
        tf: list[dict[str, int]] = []  # 話題ごとの語の出現数
        for t in self.topics:
            c: dict[str, int] = {}
            for uid in t["utts"]:
                for w in self.utts[uid]["words"]:
                    c[w] = c.get(w, 0) + 1
            tf.append(c)
        for t in self.topics:
            shares: dict[str, int] = {}
            for uid in t["utts"]:
                sp = self.utts[uid]["speaker"]
                shares[sp] = shares.get(sp, 0) + 1
                counts[sp] += 1
            # その話題でよく出て、ほかの話題にはあまり出ない語を上位に
            score = lambda w, n: n * (1 + np.log(len(tf) / sum(1 for c in tf if w in c)))
            words = sorted(tf[t["id"]].items(), key=lambda kv: -score(*kv))[:5]
            topics.append({"id": t["id"], "label": t["label"] or t["fallback"], "labeled": bool(t["label"]),
                           "summary": t["summary"], "count": len(t["utts"]), "shares": shares, "words": words})
        links = []
        for i, a in enumerate(self.topics):
            for b in self.topics[i + 1 :]:
                sim = float(a["centroid"] @ b["centroid"])
                if sim >= self.join_th * 0.6:
                    links.append({"a": a["id"], "b": b["id"], "sim": round(sim, 3)})
        return {
            "speakers": [{"name": n, "count": counts[n], "stance": self.stances.get(n, "")} for n in names],
            "current_speaker": self.current_speaker,
            "topics": topics,
            "utts": self.utts,
            "links": links,
            "current_topic": self.current_topic,
            "now": self.now,
            "direction": self.direction,
            "phase": self.phase or self.motion(),
            "decided": self.decided,
            "open": self.open,
            "tasks": self.tasks,
            "overall": self.overall,
            "digests": self.digests + ([self.pending] if self.pending else []),
            "status": self.status,
        }


# ---------- Claude による意味づけ（話題名・要約・各人のスタンス） ----------

INSIGHT_SYSTEM = """あなたは進行中の会議をリアルタイムで整理するアシスタントです。
発言は音声認識の結果なので、誤変換や言い淀みを含みます。文脈から補って読んでください。
発言は意味の近さで自動的に「話題」へ振り分け済みです。各話題について次を日本語で返してください。

- label: その話題を表す短い名前（12文字以内、体言止め）。発言が少なく判断できない場合も、最もありそうな名前を付ける。
- summary: その話題で何が話されたかを1文で。決まったこと・割れている点があれば含める。
- now: いま会議全体で焦点になっている論点を1〜2文で。
- direction: 議論全体がどこへ向かっているかを1文で（例：「会場を先に確定させ、それに合わせて予算を組み直す方向」）。
- phase: 議論のいまの状態を選択肢から1つ。
- decided: ここまでに合意・決定したこと（短い箇条書き、なければ空）。はっきり合意した発言があるものだけ。
- open: まだ決まっていない論点（短い箇条書き、なければ空）。
- tasks: 誰かが引き受けた、または頼まれた作業（やること）。who は担当者（渡された話者名。分からなければ空文字）、what は作業内容、due は期限（発言になければ空文字）。発言にあるものだけを挙げ、すでに挙げたものは消さずに残す。
- overall: ここまでの議論全体の要約を、話の流れの順に3〜6個の箇条書きで（各1文）。「これまでの要約」を土台に、新しい発言で加わった点・変わった点を反映して書き直す。前半の内容も消さず、短くまとめて残す。
- recent: 「要約する発言」に並んだ発言で何が話されたかを1〜2文で。誰が何を言ったかが分かるように書く。
- speakers: 各話者がどんな立場・関心で発言しているかを1文ずつ。発言から読み取れることだけを書き、推測で人物像を作らない。

渡された話題IDと話者名はそのまま使い、新しいものを作らないでください。"""

INSIGHT_SCHEMA = {
    "type": "object",
    "properties": {
        "topics": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"id": {"type": "integer"}, "label": {"type": "string"}, "summary": {"type": "string"}},
                "required": ["id", "label", "summary"],
                "additionalProperties": False,
            },
        },
        "now": {"type": "string"},
        "overall": {"type": "array", "items": {"type": "string"}},
        "recent": {"type": "string"},
        "direction": {"type": "string"},
        "phase": {"type": "string", "enum": ["広げている", "深めている", "まとめに向かっている", "意見が割れている", "停滞している"]},
        "decided": {"type": "array", "items": {"type": "string"}},
        "open": {"type": "array", "items": {"type": "string"}},
        "tasks": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"who": {"type": "string"}, "what": {"type": "string"}, "due": {"type": "string"}},
                "required": ["who", "what", "due"],
                "additionalProperties": False,
            },
        },
        "speakers": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"name": {"type": "string"}, "stance": {"type": "string"}},
                "required": ["name", "stance"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["topics", "now", "overall", "recent", "direction", "phase", "decided", "open", "tasks", "speakers"],
    "additionalProperties": False,
}


DIGEST_UTTS, DIGEST_SECONDS, DIGEST_MAX = 6, 90, 40  # 要約ひとかたまりの目安（発言数・秒）と、一度に渡す上限


def digest_range(board: Board, limit: int = DIGEST_MAX) -> tuple[int, int]:
    """まだ要約が確定していない発言の範囲。たまりすぎているとき（復元直後など）は新しい分だけにする。"""
    start = board.digests[-1]["to"] + 1 if board.digests else 0
    end = len(board.utts) - 1
    return max(start, end - limit + 1), end


LIGHT_DIGEST = 20  # Mac の中のモデルに一度に要約させる発言数の上限


def insight_payload(board: Board, light: bool = False) -> str:
    """AI に渡す材料。light は Mac の中のモデル向けで、直近に動いた話題だけに絞って短くする
    （長いと読み切れず、時間もかかって文字起こしの邪魔になるため）。"""
    clip = (lambda x: x if len(x) <= 100 else x[:100] + "…") if light else (lambda x: x)
    line = lambda u: f'{u["speaker"]}: {clip(u["text"])}'
    per = 5 if light else 10
    chosen = board.topics
    if light:
        ids = list(dict.fromkeys(u["topic"] for u in reversed(board.utts[-40:])))[:6]
        chosen = [board.topics[i] for i in sorted(ids)]
    topics = [{"id": t["id"], "現在の名前": t["label"], "発言数": len(t["utts"]),
               f"直近の発言（最大{per}件）": [line(board.utts[i]) for i in t["utts"][-per:]]}
              for t in chosen]
    recent = [f'[話題{u["topic"]}] {line(u)}' for u in board.utts[-(10 if light else 15):]]
    a, b = digest_range(board, LIGHT_DIGEST if light else DIGEST_MAX)
    return json.dumps({"これまでの要約": board.overall[-6:] if light else board.overall,
                       "これまでのタスク": board.tasks[-10:] if light else board.tasks,
                       "話題": topics, "直近の流れ": recent, "要約する発言": [line(u) for u in board.utts[a : b + 1]]},
                      ensure_ascii=False, indent=None if light else 1)


LOCAL_MIN_INTERVAL = float(os.environ.get("KAIWA_LLM_INTERVAL", "30"))  # Mac の中のモデルに頼む間隔の下限（秒）
LOCAL_RETRY = 60.0  # 失敗したときに次を試すまでの秒数
LOCAL_HINT = """

出力は次の形の JSON だけにしてください。説明や前置きは書かないでください。
{"topics": [{"id": 0, "label": "…", "summary": "…"}], "now": "…", "overall": ["…"], "recent": "…", "direction": "…",
 "phase": "深めている", "decided": ["…"], "open": ["…"], "tasks": [{"who": "…", "what": "…", "due": ""}],
 "speakers": [{"name": "…", "stance": "…"}]}"""
PHASES = INSIGHT_SCHEMA["properties"]["phase"]["enum"]


class Fatal(Exception):
    """やり直しても直らない失敗（認証エラーなど）。"""


def apply_insight(board: Board, data: dict, a: int, b: int, first: dict | None) -> None:
    """AI の返事を地図に反映する。小さなモデルは項目を落とすことがあるので、あるものだけ使う。"""
    strs = lambda v: [x.strip() for x in (v if isinstance(v, list) else []) if isinstance(x, str) and x.strip()]
    for t in data.get("topics") or []:
        if isinstance(t, dict) and isinstance(t.get("id"), int) and 0 <= t["id"] < len(board.topics):
            if t.get("label"):
                board.topics[t["id"]]["label"] = str(t["label"])
            if t.get("summary"):
                board.topics[t["id"]]["summary"] = str(t["summary"])
    board.now = str(data.get("now") or board.now)
    board.direction = str(data.get("direction") or board.direction)
    if data.get("phase") in PHASES:
        board.phase = data["phase"]
    if "decided" in data:
        board.decided = strs(data["decided"])
    if "open" in data:
        board.open = strs(data["open"])
    if isinstance(data.get("tasks"), list):
        board.tasks = [{"who": str(t.get("who") or ""), "what": str(t["what"]).strip(), "due": str(t.get("due") or "")}
                       for t in data["tasks"] if isinstance(t, dict) and str(t.get("what") or "").strip()]
    board.overall = strs(data.get("overall")) or board.overall
    if isinstance(data.get("speakers"), list):
        board.stances = {str(x["name"]): str(x["stance"]) for x in data["speakers"]
                         if isinstance(x, dict) and x.get("name") and x.get("stance")}
    # 直近の要約：発言がたまるまでは同じ区間を書き直し、たまったら確定して次の区間へ
    recent = str(data.get("recent") or "").strip()
    if first is not None and recent and a < len(board.utts) and board.utts[a] is first:
        board.pending = {"from": a, "to": b, "text": recent}
        if b - a + 1 >= DIGEST_UTTS or board.utts[b]["t"] - first["t"] > DIGEST_SECONDS:
            board.digests.append(board.pending)
            board.pending = None


async def insight_loop(board: Board, dirty: asyncio.Event, publish, args):
    """意味づけ（話題名・要約・タスクなど）を AI に頼む。--llm なら Mac の中のモデル、そうでなければ Claude。"""
    board.status["ai"] = False
    light = False  # Mac の中のモデルのときは、材料を短くし、間隔も空ける
    if args.llm is not None:
        import llm

        found = [(n, b, ms) for n, b, ms in await asyncio.to_thread(llm.detect, args.llm or None) if ms]
        if not found:
            board.status["claude"] = "ローカルLLMが見つかりません"
            print("[llm] 接続先かモデルが見つかりません。python llm.py --check で確かめてください。")
            return
        name, base, ms = found[0]
        model = args.llm_model or ms[0]
        label = f"ローカルLLM（{model}）"
        print(f"[llm] {name} の {model} を使います（会話の内容は Mac の外に出ません）。")

        light = True

        async def ask(payload: str):
            return await asyncio.to_thread(llm.chat, base, model, INSIGHT_SYSTEM + LOCAL_HINT, payload, INSIGHT_SCHEMA,
                                           native=name == "Ollama")
    elif args.local:
        board.status["claude"] = "オフ（ローカルのみ）"
        return
    else:
        try:
            import anthropic

            client = anthropic.AsyncAnthropic()
        except Exception as e:
            board.status["claude"] = "未接続（認証情報なし）"
            print(f"[claude] 使えません: {e}")
            return
        label = CLAUDE_MODEL

        async def ask(payload: str):
            try:
                resp = await client.messages.create(
                    model=CLAUDE_MODEL,
                    max_tokens=8000,
                    system=INSIGHT_SYSTEM,
                    messages=[{"role": "user", "content": payload}],
                    output_config={"effort": "low", "format": {"type": "json_schema", "schema": INSIGHT_SCHEMA}},
                )
            except (anthropic.AuthenticationError, anthropic.PermissionDeniedError, TypeError) as e:
                raise Fatal(f"認証エラー: {e}")
            if resp.stop_reason in ("refusal", "max_tokens"):
                print(f"[claude] 応答が途中で止まりました: {resp.stop_reason}")
                return None
            return json.loads(next(b.text for b in resp.content if b.type == "text"))

    board.status["claude"], board.status["ai"] = label, True
    while True:
        await dirty.wait()
        dirty.clear()
        if not board.utts:
            continue
        a, b = digest_range(board, LIGHT_DIGEST if light else DIGEST_MAX)
        first = board.utts[a] if a <= b else None  # すべて要約済みなら None
        started, wait = time.time(), INSIGHT_INTERVAL
        try:
            data = await ask(insight_payload(board, light))
            if data is not None:
                apply_insight(board, data, a, b, first)
                board.status["claude"] = label
                await publish()
        except Fatal as e:
            board.status["claude"], board.status["ai"] = "未接続（APIキーを確認）", False
            print(f"[ai] 停止します: {e}")
            await publish()
            return
        except Exception as e:  # 一時的な失敗は次の周期でやり直す
            board.status["claude"] = "一時的に失敗（再試行します）"
            print(f"[ai] {type(e).__name__}: {e}")
            dirty.set()
            wait = LOCAL_RETRY if light else INSIGHT_INTERVAL
            await publish()
        if light:  # 文字起こしと同じ Mac で動くので、要約にかかった時間の2倍は休ませる（文字起こしを優先）
            took = time.time() - started
            wait = max(wait, LOCAL_MIN_INTERVAL, min(2 * took, 180))
            print(f"[llm] 要約に {took:.0f} 秒かかりました。次の要約まで {wait:.0f} 秒あけます。")
        await asyncio.sleep(wait)


# ---------- サーバー ----------

def build_app(args) -> FastAPI:
    board = Board(Embedder(args.embed), args.threshold)
    clients: set[WebSocket] = set()
    dirty = asyncio.Event()
    glossary_path = Path(args.glossary) if args.glossary else ROOT / "glossary.txt"
    board.status["glossary"] = glossary_path.read_text(encoding="utf-8") if glossary_path.exists() else ""
    control_path = ROOT / "mic.json"  # マイク感度（画面から変えると文字起こし側がすぐ読み直す）
    level_clients: set[WebSocket] = set()

    def set_sensitivity(n) -> None:
        n = min(5, max(0, int(n)))
        control_path.write_text(json.dumps({"sensitivity": n}), encoding="utf-8")
        board.status["sensitivity"] = n

    log_dir = ROOT / "logs"
    if not args.no_log:
        log_dir.mkdir(exist_ok=True)
    log_path = log_dir / time.strftime("%Y%m%d-%H%M%S.jsonl")

    merged = False
    if args.resume is not None:  # 前回の発言ログを読み直して地図を作り直し、続きを書く
        srcs = [Path(x) for x in args.resume] or [x for x in [max(log_dir.glob("*.jsonl"), default=None)] if x]
        srcs = [x for x in srcs if x.exists()]
        if not srcs:
            print("[resume] 読み込める発言ログが見つかりません。新しく始めます。")
        for src in srcs:
            for line in src.read_text(encoding="utf-8").splitlines():
                try:
                    row = json.loads(line)
                    if row.get("reset"):
                        board.reset()
                    elif str(row.get("text", "")).strip():
                        board.add(str(row.get("speaker") or board.current_speaker), row["text"].strip(), row.get("t"))
                except (ValueError, AttributeError):
                    continue  # 途中で切れた行などは飛ばす
        if len(srcs) == 1:  # 1つなら同じログに続きを書く
            log_path = srcs[0]
            if not args.no_log and log_path.stat().st_size and not log_path.read_bytes().endswith(b"\n"):
                with log_path.open("a", encoding="utf-8") as f:  # 切れた行に続きがくっつかないようにする
                    f.write("\n")
        elif srcs and not args.no_log:  # 複数をつなげたときは、まとめた新しいログを作って続きを書く（次からは --resume だけで戻せる）
            merged = True
            with log_path.open("w", encoding="utf-8") as f:
                for u in board.utts:
                    f.write(json.dumps(u, ensure_ascii=False) + "\n")
        if srcs:
            dirty.set()
            print(f"[resume] {'、'.join(x.name for x in srcs)} から {len(board.utts)} 件の発言を読み込みました。")

    def write_text(utts):
        """文字起こしを、発言のたびにテキストファイルへ書き足す（1行に1発言。時刻・話者つき）。"""
        with log_path.with_suffix(".txt").open("a", encoding="utf-8") as f:
            for u in utts:
                f.write(f'[{time.strftime("%H:%M:%S", time.localtime(u["t"]))}] {u["speaker"]}: {u["text"]}\n')

    if args.resume is not None and not args.no_log and board.utts and (merged or not log_path.with_suffix(".txt").exists()):
        write_text(board.utts)  # テキスト保存に対応する前のログから復元したとき

    async def publish():
        msg = json.dumps(board.snapshot(), ensure_ascii=False)
        for ws in list(clients):
            try:
                await ws.send_text(msg)
            except Exception:
                clients.discard(ws)

    async def ingest(speaker: str, text: str):
        text = text.strip()
        if not text:
            return
        utt = board.add(speaker or board.current_speaker, text)
        if not args.no_log:
            with log_path.open("a", encoding="utf-8") as f:
                f.write(json.dumps(utt, ensure_ascii=False) + "\n")
            write_text([utt])
        dirty.set()
        await publish()

    async def demo():
        await asyncio.sleep(2)
        for raw in (ROOT / "sample" / "demo.txt").read_text(encoding="utf-8").splitlines():
            if ":" in raw:
                name, text = raw.split(":", 1)
                await ingest(name.strip(), text)
                await asyncio.sleep(args.demo_speed)

    procs: list = []

    async def mic():
        """文字起こしを別プロセスで動かす。落ちてもこのサーバーは動き続け、別の方式を試す。"""
        engines = ["mlx", "faster"] if args.stt == "auto" else [args.stt]
        saved = 0
        try:
            saved = json.loads(control_path.read_text(encoding="utf-8"))["sensitivity"]
        except (OSError, ValueError, KeyError, TypeError):
            pass
        set_sensitivity(saved if args.sensitivity is None else args.sensitivity)
        for engine in engines:
            cmd = [sys.executable, "-u", str(ROOT / "stt.py"), "--engine", engine, "--model", args.whisper,
                   "--glossary", str(glossary_path), "--control", str(control_path)]
            cmd += ["--input", args.device or ""]
            if args.system:  # 相手側の音声（Mac から出る音）を別の入力として聞く
                cmd += ["--input", f"{args.system}={args.system_name}"]
            board.status["source"] = f"マイク準備中（{engine}）…"
            await publish()
            proc = await asyncio.create_subprocess_exec(*cmd, stdout=asyncio.subprocess.PIPE)
            procs.append(proc)
            ready = False
            async for raw in proc.stdout:
                line = raw.decode("utf-8", "replace").strip()
                if not line.startswith("{"):
                    continue
                try:
                    m = json.loads(line)
                except ValueError:
                    continue
                if m.get("status") == "ready":
                    ready = True
                    board.status["source"] = f"マイク（{engine}）"
                    await publish()
                elif m.get("text"):
                    await ingest(m.get("who", ""), m["text"])
                elif "levels" in m and level_clients:  # 音の大きさは、頼まれた画面にだけ軽い知らせとして送る
                    msg = json.dumps({"type": "level", "levels": m["levels"], "busy": bool(m.get("busy"))}, ensure_ascii=False)
                    for ws in list(level_clients):
                        try:
                            await ws.send_text(msg)
                        except Exception:
                            level_clients.discard(ws)
            code = await proc.wait()
            print(f"[mic] 文字起こし（{engine}）が終了しました（終了コード {code}）")
            if ready:
                break  # いったん動いてから止まった場合は、同じことを繰り返さない
        board.status["source"] = "文字起こし停止（テキスト入力は使えます）"
        await publish()

    @asynccontextmanager
    async def lifespan(app):
        tasks = [asyncio.create_task(insight_loop(board, dirty, publish, args))]
        if args.demo:
            board.status["source"] = "サンプル再生"
            tasks.append(asyncio.create_task(demo()))
        elif args.no_mic:
            board.status["source"] = "テキスト入力"
        else:
            tasks.append(asyncio.create_task(mic()))
        yield
        for t in tasks:
            t.cancel()
        if procs:
            procs[-1].terminate() if procs[-1].returncode is None else None

    app = FastAPI(lifespan=lifespan)

    @app.get("/")
    async def index():
        return FileResponse(ROOT / "static" / "index.html")

    @app.websocket("/ws")
    async def ws_endpoint(ws: WebSocket):
        # ほかのWebサイトのページからこのサーバーへ接続して発言を読まれないよう、接続元を確かめる
        origin = ws.headers.get("origin")
        if origin and origin not in (f"http://localhost:{args.port}", f"http://127.0.0.1:{args.port}"):
            await ws.close(code=1008)
            return
        await ws.accept()
        clients.add(ws)
        await ws.send_text(json.dumps(board.snapshot(), ensure_ascii=False))
        try:
            while True:
                m = json.loads(await ws.receive_text())
                if m.get("type") == "text":
                    await ingest(m.get("speaker", ""), m.get("text", ""))
                elif m.get("type") == "speaker" and m.get("name", "").strip():
                    board.current_speaker = m["name"].strip()
                    if board.current_speaker not in board.extra_speakers:
                        board.extra_speakers.append(board.current_speaker)
                    await publish()
                elif m.get("type") == "levels":
                    level_clients.add(ws)
                elif m.get("type") == "mic" and "sensitivity" in board.status:
                    try:
                        set_sensitivity(m.get("sensitivity"))
                    except (TypeError, ValueError):
                        continue
                    await publish()
                elif m.get("type") == "glossary":  # 文字起こしの手がかりにする用語（次の発話から反映）
                    board.status["glossary"] = str(m.get("text", ""))[:2000]
                    glossary_path.write_text(board.status["glossary"], encoding="utf-8")
                    await publish()
                elif m.get("type") == "reset":
                    board.reset()
                    if not args.no_log and log_path.exists():  # --resume で消した分が戻らないよう印を残す
                        with log_path.open("a", encoding="utf-8") as f:
                            f.write('{"reset": true}\n')
                    await publish()
        except WebSocketDisconnect:
            clients.discard(ws)
            level_clients.discard(ws)

    app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")
    return app


if __name__ == "__main__":
    p = argparse.ArgumentParser(description="会話マップ")
    p.add_argument("--demo", action="store_true", help="サンプル会話を再生する（マイク不要）")
    p.add_argument("--demo-speed", type=float, default=2.5, help="サンプル再生の発言間隔（秒）")
    p.add_argument("--no-mic", action="store_true", help="マイクを使わずテキスト入力だけで動かす")
    p.add_argument("--embed", choices=["model", "hash"], default="model", help="hash は簡易版（モデル不要）")
    p.add_argument("--threshold", type=float, default=None, help="同じ話題とみなす類似度（大きいほど話題が細かく分かれる）")
    p.add_argument("--whisper", default="mlx-community/whisper-large-v3-turbo", help="文字起こしモデル")
    p.add_argument("--stt", choices=["auto", "mlx", "faster"], default="auto",
                   help="文字起こしの方式。auto は mlx を試し、だめなら faster（CPU）に切り替える")
    p.add_argument("--device", default=None, help="入力デバイス名または番号（既定はシステムの既定マイク）")
    p.add_argument("--local", action="store_true", help="Claude に何も送らず、Mac の中だけで動かす")
    p.add_argument("--llm", nargs="?", const="", default=None, metavar="URL",
                   help="要約などを Mac の中のモデル（Ollama / LM Studio）に頼む。URL 省略時は自動で探す")
    p.add_argument("--llm-model", default=None, help="--llm で使うモデル名（省略時は最初に見つかったもの）")
    p.add_argument("--no-log", action="store_true", help="発言ログをファイルに保存しない")
    p.add_argument("--resume", nargs="*", default=None, metavar="LOG",
                   help="前回の発言ログから地図を復元して続ける（ファイル省略時は logs/ の最新。複数並べると順につなげる）")
    p.add_argument("--sensitivity", type=int, choices=[0, 1, 2, 3, 4, 5], default=None,
                   help="マイク感度（0=自動、1=低い 〜 5=最高）。既定は自動。画面からも変えられる")
    p.add_argument("--system", default=None,
                   help="相手側の音声を拾う入力デバイス（例: BlackHole）。イヤホン利用時のオンライン会議向け")
    p.add_argument("--glossary", default=None, help="用語ファイル（既定は kaiwa-map/glossary.txt。画面からも編集できる）")
    p.add_argument("--system-name", default="相手", help="--system の入力に付ける話者名")
    p.add_argument("--port", type=int, default=8765)
    args = p.parse_args()
    print(f"\n  ブラウザで開く → http://localhost:{args.port}\n")
    uvicorn.run(build_app(args), host="127.0.0.1", port=args.port, log_level="warning")
