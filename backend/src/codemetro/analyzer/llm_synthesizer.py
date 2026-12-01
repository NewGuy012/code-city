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
from dataclasses import dataclass
from typing import Any

from codemetro.analyzer.semantic import RepoDocsContext
from codemetro.fs_utils import is_sensitive_file, truncate_text
from codemetro.models import TransitLine
from codemetro.storage.llm_cache import PROMPT_VERSION, LlmSummaryCache, hash_text, make_cache_key

DEFAULT_LLAMACPP_URL = "http://127.0.0.1:8080"
DEFAULT_OPENAI_MODEL = "gpt-4o-mini"
DEFAULT_GEMINI_MODEL = "gemini-2.5-flash"
_PROBE_TTL_SECONDS = 20.0
_MAX_LLM_RESPONSE_BYTES = 2 * 1024 * 1024

_PROBE_LOCK = threading.Lock()
_PROBE_CACHE: dict[str, tuple[float, bool, str | None]] = {}


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(
        self,
        req: urllib.request.Request,
        fp: Any,
        code: int,
        msg: str,
        headers: Any,
        newurl: str,
    ) -> urllib.request.Request | None:
        return None


_NO_REDIRECT_OPENER = urllib.request.build_opener(_NoRedirectHandler())


@dataclass(frozen=True, slots=True)
class _ProviderSpec:
    name: str
    model: str
    base_url: str = ""
    api_key: str | None = None
    timeout: float = 25.0


def reset_probe_cache() -> None:
    """Reset cached local LLM health probe state (useful in tests)."""
    with _PROBE_LOCK:
        _PROBE_CACHE.clear()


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
    return raw if raw in {"auto", "llamacpp", "openai_compat", "gemini", "off"} else "auto"


def _http_url_env(name: str, default: str | None = None) -> str | None:
    raw = os.environ.get(name, default or "").strip().rstrip("/")
    if not raw:
        return default
    parsed = urllib.parse.urlsplit(raw)
    if parsed.scheme not in {"http", "https"} or not parsed.netloc:
        return default
    return raw


def _str_env(*names: str, default: str = "") -> str:
    for name in names:
        val = os.environ.get(name, "").strip()
        if val:
            return val
    return default


def _timeout_env(name: str, default: float = 25.0) -> float:
    try:
        return max(2.0, float(os.environ.get(name, str(default))))
    except ValueError:
        return default


def _is_local_url(url: str) -> bool:
    host = (urllib.parse.urlsplit(url).hostname or "").lower()
    return host in {"127.0.0.1", "localhost", "::1"}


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
        with _NO_REDIRECT_OPENER.open(req, timeout=timeout) as resp:
            raw_bytes = resp.read(_MAX_LLM_RESPONSE_BYTES + 1)
            if len(raw_bytes) > _MAX_LLM_RESPONSE_BYTES:
                return 0, None
            raw = raw_bytes.decode("utf-8", errors="replace")
            return resp.status, json.loads(raw) if raw.strip() else {}
    except urllib.error.HTTPError as exc:
        try:
            raw = exc.read(65536).decode("utf-8", errors="replace")
            return exc.code, json.loads(raw) if raw.strip() else None
        except Exception:
            return exc.code, None
    except Exception:
        return 0, None


def probe_llamacpp(*, force: bool = False) -> tuple[bool, str | None]:
    """Check if local `llama.cpp` `llama-server` is reachable and discover its active model."""
    base_url = _http_url_env("CODEMETRO_LLAMACPP_URL", DEFAULT_LLAMACPP_URL) or DEFAULT_LLAMACPP_URL
    now = time.monotonic()
    if not force:
        with _PROBE_LOCK:
            cached = _PROBE_CACHE.get(base_url)
            if cached and (now - cached[0]) < _PROBE_TTL_SECONDS:
                return cached[1], cached[2]

    override_model = _str_env("CODEMETRO_LLAMACPP_MODEL") or None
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


def _resolve_providers(*, allow_cloud: bool) -> list[_ProviderSpec]:
    mode = _env_provider_mode()
    if mode == "off":
        return []
    specs: list[_ProviderSpec] = []
    if mode in {"auto", "llamacpp"}:
        ready, model_name = probe_llamacpp()
        if ready and model_name:
            specs.append(
                _ProviderSpec(
                    name="llamacpp",
                    model=model_name,
                    base_url=_http_url_env("CODEMETRO_LLAMACPP_URL", DEFAULT_LLAMACPP_URL)
                    or DEFAULT_LLAMACPP_URL,
                    timeout=_timeout_env("CODEMETRO_LLAMACPP_TIMEOUT"),
                )
            )
    openai_url = _http_url_env("CODEMETRO_OPENAI_BASE_URL")
    if (
        openai_url
        and mode in {"auto", "openai_compat"}
        and (allow_cloud or _is_local_url(openai_url))
    ):
        specs.append(
            _ProviderSpec(
                name="openai_compat",
                model=_str_env("CODEMETRO_OPENAI_MODEL", default=DEFAULT_OPENAI_MODEL),
                base_url=openai_url,
                api_key=_str_env("CODEMETRO_OPENAI_API_KEY") or None,
                timeout=_timeout_env("CODEMETRO_LLM_TIMEOUT"),
            )
        )
    gemini_key = _str_env("CODEMETRO_GEMINI_API_KEY", "GEMINI_API_KEY", "GOOGLE_API_KEY")
    if allow_cloud and mode in {"auto", "gemini"} and gemini_key:
        specs.append(
            _ProviderSpec(
                name="gemini",
                model=_str_env("CODEMETRO_GEMINI_MODEL", default=DEFAULT_GEMINI_MODEL),
                api_key=gemini_key,
                timeout=_timeout_env("CODEMETRO_LLM_TIMEOUT"),
            )
        )
    return specs


def describe_llm_status() -> dict[str, Any]:
    """Return non-secret LLM runtime status (`llama.cpp` -> `openai_compat` -> `gemini`)."""
    providers = _resolve_providers(allow_cloud=True)
    if not providers:
        return {"llm_enabled": False, "llm_provider": None, "llm_model": None}
    primary = providers[0]
    return {"llm_enabled": True, "llm_provider": primary.name, "llm_model": primary.model}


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
    headers = {"Authorization": f"Bearer {api_key}"} if api_key else {}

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
            url, method="POST", payload=base_payload, headers=headers, timeout=timeout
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
    timeout: float = 25.0,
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
        timeout=timeout,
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


def _invoke_provider(
    spec: _ProviderSpec,
    system_prompt: str,
    user_prompt: str,
) -> dict[str, Any] | None:
    if spec.name == "gemini":
        if not spec.api_key:
            return None
        return _call_gemini_json(
            system_prompt,
            user_prompt,
            api_key=spec.api_key,
            model_name=spec.model,
            timeout=spec.timeout,
        )
    return _call_openai_compat_json(
        spec.base_url,
        system_prompt,
        user_prompt,
        spec.model,
        api_key=spec.api_key,
        timeout=spec.timeout,
    )


def _apply_journey_payload(
    overview: str,
    lines: list[TransitLine],
    payload: dict[str, Any],
) -> str:
    """Validate and apply grounded LLM narrative updates without altering AST anchors."""
    new_overview = truncate_text(payload.get("overview"), 420)
    raw_lines = payload.get("lines")
    line_updates = raw_lines if isinstance(raw_lines, dict) else {}

    for line in lines:
        upd = line_updates.get(line.id)
        if not isinstance(upd, dict):
            continue
        lname = truncate_text(upd.get("name"), 64)
        lsum = truncate_text(upd.get("summary"), 220)
        ltrig = truncate_text(upd.get("trigger"), 80)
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

            st_title = truncate_text(supd.get("title"), 64)
            st_in = truncate_text(supd.get("input_summary"), 96)
            st_does = truncate_text(supd.get("transform_summary"), 120)
            st_out = truncate_text(supd.get("output_summary"), 110)
            st_narr = truncate_text(supd.get("narrative"), 340)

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

    return new_overview if len(new_overview) >= 24 else overview


def enrich_journeys_with_llm(
    *,
    repo_slug: str,
    overview: str,
    lines: list[TransitLine],
    docs_ctx: RepoDocsContext,
    cache: LlmSummaryCache | None = None,
) -> tuple[str, str, str | None]:
    """Enrich repo overview and Transit Line stop narratives using 1 grounded LLM JSON call."""
    if not lines:
        return overview, "ast", None
    allow_cloud = not any(is_sensitive_file(st.file_path) for ln in lines for st in ln.stops)
    providers = _resolve_providers(allow_cloud=allow_cloud)
    if not providers and _env_provider_mode() == "off":
        return overview, "ast", None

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
    context_hash = hash_text(f"{PROMPT_VERSION}|{docs_ctx.readme_excerpt[:800]}")

    if cache is not None:
        for spec in providers:
            ck = make_cache_key(
                kind="journeys",
                provider=spec.name,
                model=spec.model,
                content_hash=content_hash,
                context_hash=context_hash,
            )
            hit = cache.get(ck)
            if hit is not None:
                return _apply_journey_payload(overview, lines, hit[2]), hit[0], hit[1]

    system_prompt = (
        "You write crisp codebase onboarding walkthroughs for engineers using CodeMetro. "
        "Explain each Transit Line and its station stops accurately from the provided AST facts "
        "and code excerpts. Do not invent file paths or symbol IDs. Return strictly valid JSON."
    )
    user_payload = {
        "repository": repo_slug,
        "readme_excerpt": docs_ctx.readme_excerpt[:1200],
        "baseline_overview": overview,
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

    user_prompt = json.dumps(user_payload)
    for spec in providers:
        llm_json = _invoke_provider(spec, system_prompt, user_prompt)
        if llm_json is None:
            continue
        if cache is not None:
            ck = make_cache_key(
                kind="journeys",
                provider=spec.name,
                model=spec.model,
                content_hash=content_hash,
                context_hash=context_hash,
            )
            cache.put(
                ck,
                kind="journeys",
                provider=spec.name,
                model=spec.model,
                content_hash=content_hash,
                context_hash=context_hash,
                repo_slug=repo_slug,
                target_key="__journeys__",
                payload=llm_json,
            )
        return _apply_journey_payload(overview, lines, llm_json), spec.name, spec.model

    if cache is not None:
        pref = ("llamacpp", "openai_compat", "gemini") if allow_cloud else ("llamacpp",)
        any_hit = cache.get_any_for_content(
            "journeys", content_hash, context_hash, preferred_providers=pref
        )
        if any_hit is not None:
            return _apply_journey_payload(overview, lines, any_hit[2]), any_hit[0], any_hit[1]
    return overview, "ast", None
