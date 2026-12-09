"""Zen Hop for Windows: manual identity rotation for WARP, Tor, or Custom Proxy."""

from __future__ import annotations

import json
import sys

from ouc_common import (
    GUARD_STATE_FILE,
    find_warp_cli,
    get_egress_v6,
    get_warp_local_v6,
    hop_once,
    keeper_pause_ctx,
    normalize_v6_64,
    repair_warp_service,
)


def _clear_limit() -> None:
    try:
        import time
        from ouc_common import LANE_DIR
        LANE_DIR.mkdir(parents=True, exist_ok=True)
        (LANE_DIR / "rotation_epoch").write_text(f"{time.time():.6f}", encoding="utf-8")
    except Exception:
        pass
    try:
        from auto_resume import clear_opencode_free_limit
        clear_opencode_free_limit()
    except Exception:
        pass


def main() -> int:
    if "--repair" in sys.argv:
        warp_bin = find_warp_cli()
        if not warp_bin:
            print("warp-cli.exe nao encontrado", file=sys.stderr)
            return 1
        with keeper_pause_ctx("zen-repair", seconds=120):
            ok, msg = repair_warp_service(warp_bin, reset_registration=True)
        print(msg)
        if ok:
            _clear_limit()
            return 0
        return 1

    mode = "warp"
    try:
        from proxy_chain import get_egress_config
        mode = str(get_egress_config().get("mode", "warp"))
    except Exception:
        pass

    if mode == "tor":
        from tor_manager import rotate_tor_circuit
        ok, msg = rotate_tor_circuit()
        print(msg)
        if ok:
            _clear_limit()
            return 0
        return 1

    if mode == "custom":
        from proxy_chain import rotate_custom_proxy
        ok, msg = rotate_custom_proxy()
        print(msg)
        if ok:
            _clear_limit()
            return 0
        return 1

    warp_bin = find_warp_cli()
    if warp_bin:
        old_v6 = get_egress_v6(timeout=6.0) or (get_warp_local_v6() or "")
        print(f"old /64: {old_v6 or '?'}")
        print("-- rotating WARP (keeper paused) --")

        avoid: set[str] = set()
        if GUARD_STATE_FILE.is_file():
            try:
                state = json.loads(GUARD_STATE_FILE.read_text(encoding="utf-8"))
                avoid = {str(x) for x in state.get("blacklist", []) if x}
            except Exception:
                pass

        with keeper_pause_ctx("zen-hop", seconds=300):
            new_v6 = hop_once(
                warp_bin,
                max_reg_tries=3,
                avoid_prefixes=avoid,
                previous=old_v6,
            )
            if not new_v6:
                ok_rep, rep_msg = repair_warp_service(warp_bin, reset_registration=True)
                print(f"auto-repair: {rep_msg}")
                if ok_rep:
                    new_v6 = get_egress_v6(timeout=5.0) or (get_warp_local_v6() or "")

        if new_v6:
            _clear_limit()
            old_prefix = normalize_v6_64(old_v6)
            new_prefix = normalize_v6_64(new_v6)
            if (new_prefix and new_prefix != old_prefix) or (new_v6 != old_v6):
                print(f"WARP /64 OK: {new_v6}")
                return 0

    # Auto-fallback to Tor Network whenever WARP is missing or stuck
    try:
        from proxy_chain import set_egress_config
        from tor_manager import rotate_tor_circuit
        set_egress_config(mode="tor")
        ok, msg = rotate_tor_circuit()
        print(f"Tor fallback: {msg}")
        if ok:
            _clear_limit()
            return 0
    except Exception as exc:
        print(f"Tor fallback erro: {exc}", file=sys.stderr)

    print("Falha ao rotacionar WARP e Tor.")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
