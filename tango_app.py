#!/usr/bin/env python3
"""Tango — native macOS app wrapper.

Runs the local Tango/Tango server and shows the UI in a real native
window (WKWebView via pywebview) — its own window, its own Dock icon, no
browser. Closing the window stops the server it started.
"""
import os
import sys
import time
import signal
import subprocess
import urllib.request
import urllib.error

REPO = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get("TANGO_PORT", "7860"))
URL = f"http://127.0.0.1:{PORT}"

_server = None


def _server_up() -> bool:
    """True if something answers HTTP on the port (any status, incl. 302/401)."""
    try:
        urllib.request.urlopen(URL, timeout=1.5)
        return True
    except urllib.error.HTTPError:
        return True          # 401/403/etc. = server is alive
    except Exception:
        return False


def _start_server():
    global _server
    if _server_up():
        return                # reuse an already-running instance
    py = os.path.join(REPO, "venv", "bin", "python")
    if not os.path.exists(py):
        py = sys.executable
    _server = subprocess.Popen(
        [py, "-m", "uvicorn", "app:app", "--host", "127.0.0.1", "--port", str(PORT)],
        cwd=REPO,
    )
    # wait up to ~120s (first run loads an embedding model)
    for _ in range(120):
        if _server_up():
            return
        if _server.poll() is not None:
            raise RuntimeError("server exited during startup")
        time.sleep(1)
    raise RuntimeError("server did not become ready in time")


def _stop_server():
    if _server and _server.poll() is None:
        try:
            _server.terminate()
            _server.wait(timeout=8)
        except Exception:
            try:
                _server.kill()
            except Exception:
                pass


def main():
    import webview
    _start_server()
    webview.create_window(
        "Tango",
        URL,
        width=1320,
        height=880,
        min_size=(900, 600),
    )
    try:
        webview.start()       # blocks until the window is closed
    finally:
        _stop_server()


if __name__ == "__main__":
    # clean shutdown if the process is signalled
    signal.signal(signal.SIGTERM, lambda *a: (_stop_server(), sys.exit(0)))
    try:
        main()
    except Exception as e:
        # surface startup failures in a mac dialog
        try:
            subprocess.run([
                "/usr/bin/osascript", "-e",
                f'display dialog "Tango failed to start:\\n\\n{e}" with title "Tango" buttons {{"OK"}} default button 1 with icon stop'
            ])
        except Exception:
            print("Tango failed to start:", e, file=sys.stderr)
        _stop_server()
        sys.exit(1)
