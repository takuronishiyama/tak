"""Mac の中で動いている要約用のモデル（ローカルLLM）につなぐ。

Ollama と LM Studio に対応（どちらも同じ形式の窓口を持っているので、それを使う）。
通信先は同じ Mac の中（127.0.0.1）だけで、会話の内容は外に出ない。

  python llm.py --check     見つかった接続先とモデルを表示し、短い文で要約を試す
"""
from __future__ import annotations

import argparse
import json
import re
import time
import urllib.error
import urllib.request

CANDIDATES = [("Ollama", "http://127.0.0.1:11434/v1"), ("LM Studio", "http://127.0.0.1:1234/v1")]
SKIP = ("embed", "bge", "nomic", "whisper", "rerank", "minilm", "e5-")  # 要約には使えない種類のモデル
_opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # 同じ Mac の中への通信なので、プロキシを通さない
_format_start: dict[tuple[str, str], int] = {}  # 接続先ごとに、通った出力指定の方式を覚えておく


def _request(url: str, body: dict | None = None, timeout: float = 5.0) -> dict:
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"})
    with _opener.open(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8"))


def models(base: str) -> list[str]:
    ids = [str(m.get("id", "")) for m in _request(base + "/models").get("data", [])]
    return [i for i in ids if i and not any(s in i.lower() for s in SKIP)]


def detect(url: str | None = None) -> list[tuple[str, str, list[str]]]:
    """動いている接続先と、そこで使えるモデルの一覧。"""
    found = []
    for name, base in [("指定の接続先", url.rstrip("/"))] if url else CANDIDATES:
        try:
            found.append((name, base, models(base)))
        except Exception:
            pass
    return found


def extract_json(text: str) -> dict:
    text = re.sub(r"<think>.*?</think>", "", text, flags=re.S)  # 考え中の文を出すモデルがある
    i, j = text.find("{"), text.rfind("}")
    if i < 0 or j <= i:
        raise ValueError("返事に JSON が見つかりません")
    data = json.loads(text[i : j + 1])
    if not isinstance(data, dict):
        raise ValueError("返事の形が違います")
    return data


NUM_CTX = 8192      # 一度に読める長さ。Ollama の既定は短く、会議の材料が途中で切れてしまうので広げる
NUM_PREDICT = 1500  # 返事の長さの上限


def chat(base: str, model: str, system: str, user: str, schema: dict, timeout: float = 300.0, native: bool = False) -> dict:
    """モデルに尋ねて、JSON の返事を受け取る。出力の形の指定は、通る方式を順に試す。"""
    messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
    if native and not _format_start.get((base, "native-off")):  # Ollama は専用の窓口を使う（読める長さを指定できる）
        try:
            data = _request(base.rsplit("/v1", 1)[0] + "/api/chat",
                            {"model": model, "messages": messages, "stream": False, "format": schema, "keep_alive": "30m",
                             "options": {"temperature": 0.2, "num_ctx": NUM_CTX, "num_predict": NUM_PREDICT}}, timeout)
            return extract_json(data["message"].get("content") or "")
        except urllib.error.HTTPError as e:
            if e.code not in (400, 404, 405, 501):
                raise
            _format_start[(base, "native-off")] = 1  # 専用の窓口が使えない版 → 以後は共通の窓口で
        except (ValueError, KeyError) as e:
            raise RuntimeError(f"モデルから使える返事が得られませんでした: {e}")
    body = {"model": model, "temperature": 0.2, "stream": False, "max_tokens": NUM_PREDICT, "messages": messages}
    formats = [{"type": "json_schema", "json_schema": {"name": "insight", "strict": True, "schema": schema}},
               {"type": "json_object"}, None]
    start, last = _format_start.get((base, model), 0), None
    for k in range(start, len(formats)):
        try:
            extra = {"response_format": formats[k]} if formats[k] else {}
            data = _request(base + "/chat/completions", {**body, **extra}, timeout)
            out = extract_json(data["choices"][0]["message"].get("content") or "")
            _format_start[(base, model)] = k
            return out
        except urllib.error.HTTPError as e:
            if e.code not in (400, 404, 422, 500, 501):
                raise
            last = e  # その方式に対応していない → 次の方式へ
        except (ValueError, KeyError, IndexError) as e:
            last = e
    raise RuntimeError(f"モデルから使える返事が得られませんでした: {last}")


def check(args) -> None:
    found = detect(args.url)
    if not found:
        print("ローカルLLM の接続先が見つかりませんでした。")
        print("  Ollama を使う場合: Ollama のアプリを起動する（またはターミナルで ollama serve）")
        print("  LM Studio を使う場合: アプリの「Developer」でサーバーを開始する")
        return
    for name, base, ms in found:
        print(f"{name}（{base}）")
        for m in ms:
            print(f"  - {m}")
        if not ms:
            print("  （要約に使えるモデルが入っていません）")
    usable = [(n, b, ms) for n, b, ms in found if ms]
    if not usable:
        return
    name, base, ms = usable[0]
    model = args.model or ms[0]
    print(f"\n{name} の {model} で要約を試します（初回はモデルの読み込みで時間がかかります）…")
    schema = {"type": "object", "properties": {"summary": {"type": "string"}, "tasks": {"type": "array", "items": {"type": "string"}}},
              "required": ["summary", "tasks"], "additionalProperties": False}
    sample = ("西山: 会場は去年と同じ駅前広場でいいですか。\n田中: 駅前広場は狭いので、今年は中央公園にしたいです。\n"
              "佐藤: 中央公園は駅から遠いので案内が必要です。空きは私が明日確認します。")
    t0 = time.time()
    try:
        out = chat(base, model, "会議の発言を読み、summary に1文の要約、tasks にやることを日本語で入れた JSON だけを返してください。"
                   '形: {"summary": "…", "tasks": ["…"]}', sample, schema, native=name == "Ollama")
    except Exception as e:
        print(f"失敗しました: {type(e).__name__}: {e}")
        return
    print(f"かかった時間: {time.time() - t0:.1f} 秒")
    print(f"要約: {out.get('summary')}")
    print(f"タスク: {out.get('tasks')}")
    print(f"\n使うには: python app.py --local --llm --llm-model \"{model}\" （ほかのオプションはいつもどおり）")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description="ローカルLLM の確認")
    p.add_argument("--check", action="store_true", help="接続先とモデルを表示して、要約を試す")
    p.add_argument("--url", default=None, help="接続先（例: http://127.0.0.1:1234/v1）。省略すると Ollama と LM Studio を探す")
    p.add_argument("--model", default=None, help="試すモデル名")
    check(p.parse_args())
