"""Cached LLM narrative enrichment (llama.cpp -> OpenAI-compat -> Gemini -> AST)."""

from __future__ import annotations

import json
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any

from codemetro.analyzer.semantic import RepoDocsContext
from codemetro.fs_utils import is_sensitive_file
from codemetro.models import TransitLine
from codemetro.storage.llm_cache import LlmSummaryCache, hash_text, make_cache_key

DEFAULT_LLAMACPP_URL = "http://127.0.0.1:8080"
DEFAULT_OPENAI_MODEL = "gpt-4o-mini"
DEFAULT_GEMINI_MODEL = "gemini-2.5-flash"
_PROBE_TTL_SECONDS = 20.0

_PROBE_LOCK = threading.Lock()
_PROBE_CACHE: dict[str, tuple[float, bool, str | None]] = {}


def reset_probe_cache() -> None:
    """Reset cached local LLM health probe state (useful in tests)."""
    with _PROBE_LOCK:
        _PROBE_CACHE.clear()


def _cap(text: str, limit: int) -> str:
    cleaned = " ".join(str(text or "").split()).strip()
    if len(cleaned) <= limit:
        return cleaned
    cut = cleaned[:limit].rsplit(" ", 1)[0].rstrip(",;:")
    return f"{cut}..." if cut else cleaned[:limit]


def _extract_json_object(raw_text: str) -> dict[str, Any] | None:
    """Parse JSON object from model output, tolerating fenced markdown blocks."""
    txt = raw_text.strip()
    if txt.startswith("```"):
        txt = re.sub(r"^```(?:json)?\s*", "", txt)
        txt = re.sub(r"\s*```$", "", txt)
    try:
        parsed = json.loads(txt)
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        pass
    start = txt.find("{")
    end = txt.rfind("}")
    if start >= 0 and end > start:
        try:
            parsed = json.loads(txt[start : end + 1])
            return parsed if isinstance(parsed, dict) else None
        except Exception:
            return None
    return None


def _env_provider_mode() -> str:
    raw = os.environ.get("CODEMETRO_LLM_PROVIDER", "auto").strip().lower()
    if raw in {"auto", "llamacpp", "openai_compat", "gemini", "off"}:
        return raw
    return "auto"


def _llamacpp_url() -> str:
    raw = os.environ.get("CODEMETRO_LLAMACPP_URL", DEFAULT_LLAMACPP_URL).strip().rstrip("/")
    parsed = urllib.parse.urlsplit(raw)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return DEFAULT_LLAMACPP_URL
    return raw


def _openai_base_url() -> str | None:
    raw = os.environ.get("CODEMETRO_OPENAI_BASE_URL", "").strip().rstrip("/")
    if not raw:
        return None
    parsed = urllib.parse.urlsplit(raw)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return None
    return raw


def _openai_api_key() -> str | None:
    return os.environ.get("CODEMETRO_OPENAI_API_KEY", "").strip() or None


def _openai_model() -> str:
    return (
        os.environ.get("CODEMETRO_OPENAI_MODEL", DEFAULT_OPENAI_MODEL).strip()
        or DEFAULT_OPENAI_MODEL
    )


def _is_local_url(url: str) -> bool:
    host = (urllib.parse.urlsplit(url).hostname or "").lower()
    return host in {"127.0.0.1", "localhost", "::1"}


def _gemini_api_key() -> str | None:
    for key_name in ("CODEMETRO_GEMINI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY"):
        val = os.environ.get(key_name, "").strip()
        if val:
            return val
    return None


def _gemini_model() -> str:
    return (
        os.environ.get("CODEMETRO_GEMINI_MODEL", DEFAULT_GEMINI_MODEL).strip()
        or DEFAULT_GEMINI_MODEL
    )


def _llamacpp_timeout() -> float:
    try:
        return max(2.0, float(os.environ.get("CODEMETRO_LLAMACPP_TIMEOUT", "25")))
    except ValueError:
        return 25.0


def _remote_timeout() -> float:
    try:
        return max(2.0, float(os.environ.get("CODEMETRO_LLM_TIMEOUT", "25")))
    except ValueError:
        return 25.0


def _http_json(
    url: str,
    *,
    method: str = "GET",
    payload: dict[str, Any] | None = None,
    headers: dict[str, str] | None = None,
    timeout: float = 10.0,
) -> tuple[int, dict[str, Any] | None]:
    req_headers = {"Accept": "application/json", **(headers or {})}
    body_bytes: bytes | None = None
    if payload is not None:
        req_headers["Content-Type"] = "application/json"
        body_bytes = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(url, data=body_bytes, headers=req_headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", errors="replace")
            return resp.status, json.loads(raw) if raw.strip() else {}
    except urllib.error.HTTPError as exc:
        try:
            raw = exc.read().decode("utf-8", errors="replace")
            return exc.code, json.loads(raw) if raw.strip() else None
        except Exception:
            return exc.code, None
    except Exception:
        return 0, None


def probe_llamacpp(*, force: bool = False) -> tuple[bool, str | None]:
    """Check if local `llama.cpp` `llama-server` is reachable and discover its active model."""
    base_url = _llamacpp_url()
    now = time.monotonic()
    if not force:
        with _PROBE_LOCK:
            cached = _PROBE_CACHE.get(base_url)
            if cached and (now - cached[0]) < _PROBE_TTL_SECONDS:
                return cached[1], cached[2]

    override_model = os.environ.get("CODEMETRO_LLAMACPP_MODEL", "").strip() or None
    health_status, health_data = _http_json(f"{base_url}/health", timeout=0.8)
    ready = health_status == 200 and (
        not isinstance(health_data, dict)
        or health_data.get("status", "ok") in {"ok", "ready", "healthy"}
    )

    discovered_model = override_model
    if ready or health_status == 404:
        models_status, models_data = _http_json(f"{base_url}/v1/models", timeout=0.8)
        if models_status == 200 and isinstance(models_data, dict):
            ready = True
            if not discovered_model:
                data_list = models_data.get("data")
                if isinstance(data_list, list) and data_list:
                    first = data_list[0]
                    if isinstance(first, dict) and first.get("id"):
                        discovered_model = str(first["id"])

    if ready and not discovered_model:
        discovered_model = "local-llamacpp"

    with _PROBE_LOCK:
        _PROBE_CACHE[base_url] = (now, ready, discovered_model if ready else None)
    return ready, (discovered_model if ready else None)


def describe_llm_status() -> dict[str, Any]:
    """Return non-secret LLM runtime status (`llama.cpp` -> `openai_compat` -> `gemini`)."""
    mode = _env_provider_mode()
    if mode == "off":
        return {
            "llm_enabled": False,
            "llm_provider": None,
            "llm_model": None,
            "llm_fallback_provider": None,
        }

    llama_ready, llama_model = (False, None)
    if mode in {"auto", "llamacpp"}:
        llama_ready, llama_model = probe_llamacpp()

    openai_url = _openai_base_url() if mode in {"auto", "openai_compat"} else None
    openai_model = _openai_model() if openai_url else None
    has_gemini = mode in {"auto", "gemini"} and bool(_gemini_api_key())
    gemini_model = _gemini_model() if has_gemini else None

    if llama_ready:
        fallback = "openai_compat" if openai_url else ("gemini" if has_gemini else None)
        return {
            "llm_enabled": True,
            "llm_provider": "llamacpp",
            "llm_model": llama_model,
            "llm_fallback_provider": fallback,
        }
    if openai_url:
        return {
            "llm_enabled": True,
            "llm_provider": "openai_compat",
            "llm_model": openai_model,
            "llm_fallback_provider": "gemini" if has_gemini else None,
        }
    if has_gemini:
        return {
            "llm_enabled": True,
            "llm_provider": "gemini",
            "llm_model": gemini_model,
            "llm_fallback_provider": None,
        }
    return {
        "llm_enabled": False,
        "llm_provider": None,
        "llm_model": None,
        "llm_fallback_provider": None,
    }


def _call_openai_compat_json(
    base_url: str,
    system_prompt: str,
    user_prompt: str,
    model_name: str,
    *,
    api_key: str | None = None,
    timeout: float = 25.0,
) -> dict[str, Any] | None:
    endpoint = base_url if base_url.endswith("/v1") else f"{base_url}/v1"
    url = f"{endpoint}/chat/completions"
    headers: dict[str, str] = {}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    base_payload: dict[str, Any] = {
        "model": model_name,
        "messages": [
            {"role": "system", "content": system_prompt},
            {"role": "user", "content": user_prompt},
        ],
        "temperature": 0.2,
        "max_tokens": 1800,
    }
    status, data = _http_json(
        url,
        method="POST",
        payload={**base_payload, "response_format": {"type": "json_object"}},
        headers=headers,
        timeout=timeout,
    )
    if status == 400:
        status, data = _http_json(
            url,
            method="POST",
            payload=base_payload,
            headers=headers,
            timeout=timeout,
        )
    if status != 200 or not isinstance(data, dict):
        return None
    choices = data.get("choices")
    if not isinstance(choices, list) or not choices:
        return None
    msg = choices[0].get("message") if isinstance(choices[0], dict) else None
    content = msg.get("content") if isinstance(msg, dict) else None
    return _extract_json_object(str(content)) if content else None


def _call_gemini_json(
    system_prompt: str,
    user_prompt: str,
    *,
    api_key: str,
    model_name: str,
) -> dict[str, Any] | None:
    safe_model = urllib.parse.quote(model_name, safe=".-_")
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{safe_model}:generateContent"
    payload = {
        "systemInstruction": {"parts": [{"text": system_prompt}]},
        "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
        "generationConfig": {
            "temperature": 0.2,
            "maxOutputTokens": 1800,
            "responseMimeType": "application/json",
        },
    }
    status, data = _http_json(
        url,
        method="POST",
        payload=payload,
        headers={"x-goog-api-key": api_key},
        timeout=_remote_timeout(),
    )
    if status != 200 or not isinstance(data, dict):
        return None
    candidates = data.get("candidates")
    if not isinstance(candidates, list) or not candidates:
        return None
    content = candidates[0].get("content") if isinstance(candidates[0], dict) else None
    parts = content.get("parts") if isinstance(content, dict) else None
    if not isinstance(parts, list) or not parts:
        return None
    text = parts[0].get("text") if isinstance(parts[0], dict) else None
    return _extract_json_object(str(text)) if text else None


def _provider_candidates(*, allow_cloud: bool) -> list[tuple[str, str]]:
    mode = _env_provider_mode()
    if mode == "off":
        return []
    out: list[tuple[str, str]] = []
    if mode in {"auto", "llamacpp"}:
        ready, mname = probe_llamacpp()
        if ready and mname:
            out.append(("llamacpp", mname))
    openai_url = _openai_base_url()
    if (
        openai_url
        and mode in {"auto", "openai_compat"}
        and (allow_cloud or _is_local_url(openai_url))
    ):
        out.append(("openai_compat", _openai_model()))
    if allow_cloud and mode in {"auto", "gemini"} and _gemini_api_key():
        out.append(("gemini", _gemini_model()))
    return out


def _invoke_ordered_llm(
    system_prompt: str,
    user_prompt: str,
    *,
    allow_cloud: bool = True,
) -> tuple[str, str, dict[str, Any]] | None:
    mode = _env_provider_mode()
    if mode == "off":
        return None

    if mode in {"auto", "llamacpp"}:
        ready, model_name = probe_llamacpp()
        if ready and model_name:
            res = _call_openai_compat_json(
                _llamacpp_url(),
                system_prompt,
                user_prompt,
                model_name,
                timeout=_llamacpp_timeout(),
            )
            if res is not None:
                return ("llamacpp", model_name, res)

    openai_url = _openai_base_url()
    if (
        openai_url
        and mode in {"auto", "openai_compat"}
        and (allow_cloud or _is_local_url(openai_url))
    ):
        model_name = _openai_model()
        res = _call_openai_compat_json(
            openai_url,
            system_prompt,
            user_prompt,
            model_name,
            api_key=_openai_api_key(),
            timeout=_remote_timeout(),
        )
        if res is not None:
            return ("openai_compat", model_name, res)

    if allow_cloud and mode in {"auto", "gemini"}:
        api_key = _gemini_api_key()
        if api_key:
            model_name = _gemini_model()
            res = _call_gemini_json(
                system_prompt,
                user_prompt,
                api_key=api_key,
                model_name=model_name,
            )
            if res is not None:
                return ("gemini", model_name, res)

    return None


def _apply_journey_payload(
    overview: str,
    arch_summary: str,
    lines: list[TransitLine],
    payload: dict[str, Any],
) -> tuple[str, str, str, str | None]:
    """Validate and apply grounded LLM narrative updates without altering AST anchors."""
    new_overview = _cap(str(payload.get("overview") or ""), 420)
    new_arch = _cap(str(payload.get("architecture_summary") or ""), 380)

    raw_lines = payload.get("lines")
    line_updates = raw_lines if isinstance(raw_lines, dict) else {}

    for line in lines:
        upd = line_updates.get(line.id)
        if not isinstance(upd, dict):
            continue
        lname = _cap(str(upd.get("name") or ""), 64)
        lsum = _cap(str(upd.get("summary") or ""), 220)
        ltrig = _cap(str(upd.get("trigger") or ""), 80)
        if len(lname) >= 4:
            line.name = lname
        if len(lsum) >= 12:
            line.summary = lsum
        if len(ltrig) >= 3:
            line.trigger = ltrig

        raw_stops = upd.get("stops")
        stop_updates = raw_stops if isinstance(raw_stops, dict) else {}
        for stop in line.stops:
            supd = stop_updates.get(stop.id)
            if not isinstance(supd, dict):
                continue
            # Reject hallucinated anchor mismatches if LLM echoes file_path or symbol_id
            echoed_file = supd.get("file_path")
            if echoed_file is not None and str(echoed_file) != stop.file_path:
                continue
            echoed_sym = supd.get("symbol_id")
            if (
                echoed_sym is not None
                and stop.symbol_id is not None
                and str(echoed_sym) != stop.symbol_id
            ):
                continue

            st_title = _cap(str(supd.get("title") or ""), 64)
            st_in = _cap(str(supd.get("input_summary") or ""), 96)
            st_does = _cap(str(supd.get("transform_summary") or ""), 120)
            st_out = _cap(str(supd.get("output_summary") or ""), 110)
            st_narr = _cap(str(supd.get("narrative") or ""), 340)

            if len(st_title) >= 3:
                stop.title = st_title
            if len(st_in) >= 3:
                stop.input_summary = st_in
            if len(st_does) >= 8:
                stop.transform_summary = st_does
            if len(st_out) >= 4:
                stop.output_summary = st_out
            if len(st_narr) >= 16:
                stop.narrative = st_narr

    return (
        new_overview if len(new_overview) >= 24 else overview,
        new_arch if len(new_arch) >= 20 else arch_summary,
        "ast",
        None,
    )


def enrich_journeys_with_llm(
    *,
    repo_slug: str,
    overview: str,
    arch_summary: str,
    lines: list[TransitLine],
    docs_ctx: RepoDocsContext,
    cache: LlmSummaryCache | None = None,
) -> tuple[str, str, str, str | None]:
    """Enrich repo overview and Transit Line stop narratives using 1 grounded LLM JSON call."""
    if _env_provider_mode() == "off" or not lines:
        return overview, arch_summary, "ast", None

    has_sensitive = any(is_sensitive_file(st.file_path) for ln in lines for st in ln.stops)
    allow_cloud = not has_sensitive

    digest_payload = {
        "repo": repo_slug,
        "lines": [
            {
                "id": ln.id,
                "stops": [
                    {
                        "id": st.id,
                        "file": st.file_path,
                        "sym": st.symbol_name,
                        "role": st.role,
                        "edge": st.edge_to_next,
                    }
                    for st in ln.stops
                ],
            }
            for ln in lines
        ],
    }
    content_hash = hash_text(json.dumps(digest_payload, sort_keys=True))
    context_hash = hash_text(docs_ctx.readme_excerpt[:800])

    candidates = _provider_candidates(allow_cloud=allow_cloud)
    if cache is not None:
        for prov, model in candidates:
            ck = make_cache_key(
                kind="journeys",
                provider=prov,
                model=model,
                content_hash=content_hash,
                context_hash=context_hash,
            )
            hit = cache.get(ck)
            if hit is not None:
                ov, ar, _, _ = _apply_journey_payload(overview, arch_summary, lines, hit[2])
                return ov, ar, hit[0], hit[1]

    system_prompt = (
        "You write crisp codebase onboarding walkthroughs for engineers using CodeMetro. "
        "Explain each Transit Line and its station stops accurately from the provided AST facts "
        "and code excerpts. Do not invent file paths or symbol IDs. Return strictly valid JSON."
    )
    user_payload = {
        "repository": repo_slug,
        "readme_excerpt": docs_ctx.readme_excerpt[:1200],
        "baseline_overview": overview,
        "baseline_architecture": arch_summary,
        "transit_lines": [
            {
                "id": ln.id,
                "code": ln.code,
                "name": ln.name,
                "trigger": ln.trigger,
                "stops": [
                    {
                        "id": st.id,
                        "file_path": st.file_path,
                        "symbol_id": st.symbol_id,
                        "symbol_name": st.symbol_name,
                        "role": st.role,
                        "in": st.input_summary,
                        "does": st.transform_summary,
                        "out": st.output_summary,
                        "code_excerpt": (
                            st.snippet.code[:900]
                            if (st.snippet is not None and not is_sensitive_file(st.file_path))
                            else ""
                        ),
                    }
                    for st in ln.stops
                ],
            }
            for ln in lines
        ],
        "required_json_schema": {
            "overview": "2-3 concise sentences summarizing what this codebase does",
            "architecture_summary": "2 sentences explaining how the Transit Lines fit together",
            "lines": {
                "<line.id>": {
                    "name": "Short human-friendly line name (<= 56 chars)",
                    "trigger": "What triggers this flow",
                    "summary": "1 sentence summarizing end-to-end flow",
                    "stops": {
                        "<stop.id>": {
                            "title": "Short readable station name",
                            "input_summary": "Concise input",
                            "transform_summary": "Concise action/transform",
                            "output_summary": "Concise output",
                            "narrative": "1-2 clear sentences grounded in the code excerpt",
                        }
                    },
                }
            },
        },
    }

    result = _invoke_ordered_llm(system_prompt, json.dumps(user_payload), allow_cloud=allow_cloud)
    if result is None:
        if cache is not None:
            pref = ("llamacpp", "openai_compat", "gemini") if allow_cloud else ("llamacpp",)
            any_hit = cache.get_any_for_content(
                "journeys", content_hash, context_hash, preferred_providers=pref
            )
            if any_hit is not None:
                ov, ar, _, _ = _apply_journey_payload(overview, arch_summary, lines, any_hit[2])
                return ov, ar, any_hit[0], any_hit[1]
        return overview, arch_summary, "ast", None

    prov, model, llm_json = result
    if cache is not None:
        ck = make_cache_key(
            kind="journeys",
            provider=prov,
            model=model,
            content_hash=content_hash,
            context_hash=context_hash,
        )
        cache.put(
            ck,
            kind="journeys",
            provider=prov,
            model=model,
            content_hash=content_hash,
            context_hash=context_hash,
            repo_slug=repo_slug,
            target_key="__journeys__",
            payload=llm_json,
        )

    ov, ar, _, _ = _apply_journey_payload(overview, arch_summary, lines, llm_json)
    return ov, ar, prov, model
