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
import queue
import sys

import numpy as np

RATE = 16000
BLOCK = 480  # 30ms
SILENCE_END = 0.7  # これだけ無音が続いたら発話の終わりとみなす（秒）
MAX_LEN = 12.0  # 長い発話はここで区切る（秒）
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

        def run(audio: np.ndarray) -> str:
            r = mlx_whisper.transcribe(audio, path_or_hf_repo=model, language="ja",
                                       condition_on_previous_text=False)
            return r["text"]

        return run

    from faster_whisper import WhisperModel  # CPU で動く方式（mlx が使えない環境向け）

    m = WhisperModel("small", compute_type="int8")

    def run(audio: np.ndarray) -> str:
        segs, _ = m.transcribe(audio, language="ja", condition_on_previous_text=False)
        return "".join(s.text for s in segs)

    return run


class Segmenter:
    """音量ベースの簡易な発話区間検出。30ms のブロックを受け取り、発話が終わるとその音声を返す。"""

    def __init__(self):
        self.noise = 0.005
        self.buf: list[np.ndarray] = []
        self.silence = 0.0
        self.spoken = 0.0
        self.active = False

    def feed(self, block: np.ndarray):
        rms = float(np.sqrt(np.mean(block**2)))
        loud = rms > max(self.noise * 3.0, 0.008)
        if not self.active:
            self.noise = 0.95 * self.noise + 0.05 * rms  # 静かな間に環境音のレベルを追従
            if not loud:
                self.buf = self.buf[-6:] + [block]  # 語頭が欠けないよう直前を少し保持
                return None
            self.active, self.silence, self.spoken = True, 0.0, 0.0
        self.buf.append(block)
        self.silence = 0.0 if loud else self.silence + len(block) / RATE
        self.spoken += len(block) / RATE if loud else 0.0
        length = sum(len(b) for b in self.buf) / RATE
        if self.silence >= SILENCE_END or length >= MAX_LEN:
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
        if audio is None:
            continue
        text = transcribe(audio).strip()
        if text and not any(h in text for h in HALLUCINATIONS):
            emit(text=text, who=who)


if __name__ == "__main__":
    main()
