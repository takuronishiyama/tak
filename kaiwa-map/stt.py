"""マイク → 発話の切り出し → Whisper で文字起こし（すべてローカル）。

app.py から別プロセスとして起動され、結果を1行ずつ JSON で標準出力に書く。
単体でも動く:  python stt.py          （話した内容がそのまま表示される）
              python stt.py --list   （使える入力デバイスの一覧）
"""
from __future__ import annotations

import faulthandler

faulthandler.enable()

import argparse
import json
import os
import queue
import sys
import time

from pathlib import Path

import numpy as np

RATE = 16000
BLOCK = 480  # 30ms
SILENCE_END = 0.7  # これだけ無音が続いたら発話の終わりとみなす（秒）
SOFT_LEN = 8.0  # これより長くなったら、短い息継ぎでも区切る（言葉の途中で切らないため）
SOFT_SILENCE = 0.25
MAX_LEN = 15.0  # 切れ目がなくても、ここで必ず区切る（秒）
MIN_LEN = 0.4

# 無音や雑音に対して Whisper が出しがちな定型文
HALLUCINATIONS = ("ご視聴ありがとうございました", "チャンネル登録", "最後までご覧いただき", "字幕")


def log(msg: str):
    print(f"[stt] {msg}", file=sys.stderr, flush=True)


def emit(**data):
    print(json.dumps(data, ensure_ascii=False), flush=True)


def load_transcriber(engine: str, model: str):
    if engine == "mlx":
        import mlx_whisper

        def run(audio: np.ndarray, prompt: str = "") -> str:
            r = mlx_whisper.transcribe(audio, path_or_hf_repo=model, language="ja",
                                       condition_on_previous_text=False, initial_prompt=prompt or None)
            return r["text"]

        return run

    from faster_whisper import WhisperModel  # CPU で動く方式（mlx が使えない環境向け）

    m = WhisperModel("small", compute_type="int8")

    def run(audio: np.ndarray, prompt: str = "") -> str:
        segs, _ = m.transcribe(audio, language="ja", condition_on_previous_text=False,
                               initial_prompt=prompt or None)
        return "".join(s.text for s in segs)

    return run


class Glossary:
    """用語ファイル（1行1語）。会議中に書き換えても、次の発話から反映される。"""

    def __init__(self, path: str | None):
        self.path, self.mtime, self.text = path, None, ""

    def prompt(self) -> str:
        try:
            mtime = os.path.getmtime(self.path) if self.path else None
        except OSError:
            mtime = None
        if mtime != self.mtime:
            self.mtime, self.text = mtime, ""
            if mtime is not None:
                with open(self.path, encoding="utf-8") as f:
                    terms = [t.strip() for t in f.read().replace("、", "\n").replace(",", "\n").splitlines() if t.strip()]
                if terms:
                    self.text = "用語: " + "、".join(terms)[:120] + "。"
                log(f"用語を読み込みました: {len(terms)} 語")
        return self.text


# マイク感度 →（環境音の何倍で声とみなすか, これより小さい音は声とみなさない下限）。
# 0 は「自動」：部屋の静かさに合わせて基準を動かすので、小さな声・遠くの声も拾う。1〜5 は基準を固定する手動（3 が以前の標準）。
SENSITIVITY = {0: (3.5, 0.0012), 1: (4.0, 0.016), 2: (3.5, 0.011), 3: (3.0, 0.008), 4: (2.2, 0.004), 5: (1.7, 0.002)}


class Control:
    """画面から変えられる設定（いまはマイク感度だけ）。ファイルが書き換わったら読み直す。"""

    def __init__(self, path: str | None):
        self.path, self.mtime, self.level = (Path(path) if path else None), None, 0

    def sensitivity(self) -> int:
        if self.path is not None:
            try:
                mtime = self.path.stat().st_mtime
                if mtime != self.mtime:
                    self.mtime = mtime
                    self.level = min(5, max(0, int(json.loads(self.path.read_text(encoding="utf-8"))["sensitivity"])))
            except (OSError, ValueError, KeyError, TypeError):
                pass
        return self.level


def normalize(audio: np.ndarray) -> np.ndarray:
    """小さな声（マイクから遠い人など）は、文字起こしの前に音量を持ち上げる。"""
    peak = float(np.abs(audio).max()) if len(audio) else 0.0
    return audio * min(0.5 / peak, 20.0) if 0 < peak < 0.25 else audio


class Segmenter:
    """音量ベースの簡易な発話区間検出。30ms のブロックを受け取り、発話が終わるとその音声を返す。"""

    def __init__(self):
        self.noise = 0.005
        self.auto = True
        self.k, self.floor = SENSITIVITY[0]
        self.peak = 0.0  # 直近の音の大きさ（画面のメーター用。読んだ側が 0 に戻す）
        self.buf: list[np.ndarray] = []
        self.silence = 0.0
        self.spoken = 0.0
        self.active = False

    def threshold(self) -> float:
        return max(self.noise * self.k, self.floor)

    def feed(self, block: np.ndarray):
        rms = float(np.sqrt(np.mean(block**2)))
        self.peak = max(self.peak, rms)
        loud = rms > self.threshold()
        if not self.active:
            if self.auto:  # 環境音は「いちばん静かなとき」の大きさで見る（小さな声を環境音と取り違えないため）
                self.noise = 0.7 * self.noise + 0.3 * rms if rms < self.noise else self.noise * 1.003
            else:
                self.noise = 0.95 * self.noise + 0.05 * rms  # 静かな間に環境音のレベルを追従
            if not loud:
                self.buf = self.buf[-6:] + [block]  # 語頭が欠けないよう直前を少し保持
                return None
            self.active, self.silence, self.spoken = True, 0.0, 0.0
        self.buf.append(block)
        self.silence = 0.0 if loud else self.silence + len(block) / RATE
        self.spoken += len(block) / RATE if loud else 0.0
        length = sum(len(b) for b in self.buf) / RATE
        pause = SILENCE_END if length < SOFT_LEN else SOFT_SILENCE
        if self.silence >= pause or length >= MAX_LEN:
            audio = np.concatenate(self.buf)
            self.buf, self.active = [], False
            return audio if self.spoken >= MIN_LEN else None
        return None


def check(sd, args):
    """マイクまわりの切り分け用。結果をそのまま貼ってもらえば原因が分かるようにする。"""
    spec = (args.input or [""])[0].rpartition("=")[0] if "=" in (args.input or [""])[0] else (args.input or [""])[0]
    device = int(spec) if spec.isdigit() else (spec or None)
    print("■ 入力デバイス一覧")
    for i, d in enumerate(sd.query_devices()):
        if d["max_input_channels"] > 0:
            print(f'   {i}: {d["name"]}')
    print(f'■ 今回使う入力: {sd.query_devices(device, "input")["name"]}')
    print("■ 5秒間録音します。何か話してください…", flush=True)
    audio = sd.rec(5 * RATE, samplerate=RATE, channels=1, dtype="float32", device=device)
    sd.wait()
    audio = audio[:, 0]
    peak = float(np.abs(audio).max())
    seg, found = Segmenter(), 0
    for i in range(0, len(audio) - BLOCK, BLOCK):
        found += seg.feed(audio[i : i + BLOCK]) is not None
    print(f"■ 音の大きさ: 最大 {peak:.4f}（0.02 以上あれば十分） / 発話として検出: {found} 回")
    if peak < 0.001:
        print("→ 音がまったく入っていません。システム設定 > プライバシーとセキュリティ > マイク で、"
              "ターミナルを許可してください。")
        return
    for engine in [args.engine] + [e for e in ("mlx", "faster") if e != args.engine]:
        try:
            print(f"■ 文字起こし（{engine}）を試します。初回はダウンロードで数分かかります…", flush=True)
            print(f"→ 結果: 「{load_transcriber(engine, args.model)(audio).strip()}」")
            return
        except Exception as e:
            print(f"→ 失敗: {type(e).__name__}: {e}")


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--engine", choices=["mlx", "faster"], default="mlx")
    p.add_argument("--model", default="mlx-community/whisper-large-v3-turbo")
    p.add_argument("--input", action="append", default=[],
                   help="入力デバイス名か番号。「デバイス=話者名」で話者を固定。複数指定できる")
    p.add_argument("--glossary", default=None, help="固有名詞や専門用語を1行1語で書いたファイル")
    p.add_argument("--control", default=None, help="マイク感度などの設定ファイル（画面から書き換えられる）")
    p.add_argument("--list", action="store_true", help="使える入力デバイスを表示して終了")
    p.add_argument("--check", action="store_true", help="5秒録音して、音が入っているか・文字起こしできるかを確かめる")
    args = p.parse_args()

    import sounddevice as sd

    if args.list:
        for i, d in enumerate(sd.query_devices()):
            if d["max_input_channels"] > 0:
                print(f'{i}: {d["name"]}')
        return
    if args.check:
        return check(sd, args)

    log(f"文字起こしモデルを準備中（方式: {args.engine}）。初回はダウンロードで数分かかります…")
    transcribe = load_transcriber(args.engine, args.model)
    transcribe(np.zeros(RATE, dtype=np.float32))  # ここでモデルを読み込んでおく

    blocks: queue.Queue = queue.Queue()
    glossary = Glossary(args.glossary)
    control, last_report = Control(args.control), 0.0
    prev: dict[int, str] = {}  # 入力ごとの直前の発言（次の文字起こしの手がかりにする）
    inputs = []  # (話者名, 発話の切り出し, ストリーム)
    for spec in args.input or [""]:
        device, _, who = spec.rpartition("=") if "=" in spec else (spec, "", "")
        device = int(device) if device.isdigit() else (device or None)
        i = len(inputs)
        stream = sd.InputStream(samplerate=RATE, channels=1, dtype="float32", blocksize=BLOCK, device=device,
                                callback=lambda data, *_, i=i: blocks.put((i, data[:, 0].copy())))
        stream.start()
        inputs.append((who, Segmenter(), stream))
        log(f"入力を聞いています: {device if device is not None else '既定のマイク'}" + (f"（{who}）" if who else ""))
    emit(status="ready", engine=args.engine)

    while True:  # 切り出しも文字起こしもこのメインスレッドで行う
        i, block = blocks.get()
        who, seg, _ = inputs[i]
        audio = seg.feed(block)
        if time.time() - last_report >= 0.5:  # 感度の変更を取り込み、いまの音の大きさを画面へ知らせる
            last_report = time.time()
            level = control.sensitivity()
            for _, sg, _ in inputs:
                sg.auto, (sg.k, sg.floor) = level == 0, SENSITIVITY[level]
            emit(levels=[{"who": w, "level": round(sg.peak, 5), "thr": round(sg.threshold(), 5), "active": sg.active}
                         for w, sg, _ in inputs])
            for _, sg, _ in inputs:
                sg.peak = 0.0
        if audio is None:
            continue
        # 用語と直前の発言を手がかりとして渡す。文字起こしの時間は変わらない。
        before = prev.get(i, "")
        emit(levels=[{"who": who, "level": round(seg.peak, 5), "thr": round(seg.threshold(), 5), "active": False}], busy=True)
        began = time.time()
        text = transcribe(normalize(audio), glossary.prompt() + before[-60:]).strip()
        took, length = time.time() - began, len(audio) / RATE
        if took > max(8.0, 1.5 * length):  # ふだんは音声の長さよりずっと短い時間で終わる
            log(f"文字起こしに {took:.0f} 秒かかりました（音声 {length:.0f} 秒分）。Mac が重くなっているようです。")
        echoed = text.startswith("用語") or (len(text) >= 8 and text == before)  # 手がかりをそのまま返した場合
        if text and not echoed and not any(h in text for h in HALLUCINATIONS):
            prev[i] = text
            emit(text=text, who=who)


if __name__ == "__main__":
    main()
